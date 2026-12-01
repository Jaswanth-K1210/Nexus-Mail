"""
Nexus Mail — Auth Routes
Google OAuth flow + consent status.
"""

import html
import json
import secrets
from urllib.parse import urlencode

import structlog
from fastapi import APIRouter, HTTPException, Request, status, Depends, BackgroundTasks
from fastapi.responses import HTMLResponse, RedirectResponse
from pydantic import BaseModel

from app.core.config import get_settings
from app.core.redis_client import get_redis
from app.services.auth_service import AuthService
from app.models.schemas import AuthCallbackRequest
from app.routes.middleware import get_current_user
from app.core.security import create_access_token

router = APIRouter(prefix="/auth", tags=["Authentication"])
auth_service = AuthService()
logger = structlog.get_logger(__name__)


async def run_initial_sync(user_id: str):
    """Sync and process the newest emails right after sign-in (web or phone)."""
    from app.services.gmail_service import GmailService
    from app.ai_worker.pipeline import ProcessingPipeline
    try:
        logger.info("Starting immediate background sync after login", user_id=user_id)
        await GmailService().sync_emails(user_id)
        await ProcessingPipeline().process_unprocessed_emails(user_id, limit=20)
        logger.info("Immediate background sync complete", user_id=user_id)
    except Exception as e:
        logger.error("Failed immediate background sync", user_id=user_id, error=str(e))


@router.get("/google/url")
async def get_google_auth_url(state: str | None = None):
    """
    Get the Google OAuth consent URL.
    Frontend redirects user to this URL to begin sign-up.
    Optionally accepts a state parameter for CSRF protection.
    """
    try:
        url = auth_service.get_authorization_url(state=state)
        return {"auth_url": url}
    except Exception as e:
        from structlog import get_logger
        get_logger(__name__).error("Failed to generate auth URL", error=str(e))
        raise HTTPException(
            status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
            detail="Failed to generate authentication URL. Please try again.",
        )


@router.post("/google/callback")
async def google_callback(request: Request, body: AuthCallbackRequest, background_tasks: BackgroundTasks):
    """
    Handle Google OAuth callback.
    Per v3.1 spec: requires consent_given=True or returns 400.
    """
    try:
        # Extract IP and User Agent for consent recording
        ip_address = request.client.host if request.client else None
        user_agent = request.headers.get("user-agent")

        result = await auth_service.handle_callback(
            code=body.code,
            state=body.state,
            consent_given=body.consent_given,
            ip_address=ip_address or body.ip_address,
            user_agent=user_agent or body.user_agent,
        )

        background_tasks.add_task(run_initial_sync, result["user"]["id"])

        return result

    except ValueError as e:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail=str(e),
        )
    except Exception as e:
        from structlog import get_logger
        get_logger(__name__).error("OAuth callback failed", error=str(e))
        raise HTTPException(
            status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
            detail="Authentication failed. Please try again.",
        )

@router.get("/me")
async def get_me(user: dict = Depends(get_current_user)):
    """Return the current user's full profile."""
    return await auth_service.get_user_profile(user["user_id"])


@router.post("/refresh")
async def refresh_token(user: dict = Depends(get_current_user)):
    """Issue a fresh JWT if the current token is still valid."""
    new_token = create_access_token(
        data={"sub": user["user_id"], "email": user.get("email", "")}
    )
    return {"access_token": new_token, "token_type": "bearer"}


@router.get("/consent-status")
async def consent_status(user: dict = Depends(get_current_user)):
    """
    Check if the current user has a valid consent record.
    Per v3.1 spec section 3.3.
    """
    result = await auth_service.get_consent_status(user["user_id"])
    return result


# ─── Phone app sign-in bridge ───
# Google rejects custom-scheme redirects on a web OAuth client, so Google redirects to this backend
# (https), the backend signs the user in, then hands the app a one-time code over nexusmail://.
# The JWT never appears in a URL: on Android another app can register the same scheme.

APP_REDIRECT = "nexusmail://auth"
STATE_TTL = 600  # seconds the user has to finish Google sign-in
CODE_TTL = 60  # seconds the app has to exchange the one-time code


class MobileExchangeRequest(BaseModel):
    code: str


def _back_to_app(**params) -> HTMLResponse:
    """A page that opens the app. Plain 302s to custom schemes are flaky in Android Custom Tabs."""
    url = html.escape(f"{APP_REDIRECT}?{urlencode(params)}", quote=True)
    return HTMLResponse(
        f"""<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width">
<meta http-equiv="refresh" content="0;url={url}"><title>Nexus Mail</title>
<p style="font-family:system-ui;text-align:center;margin-top:30vh">
<a href="{url}">Return to Nexus Mail</a></p>""",
        headers={"Cache-Control": "no-store"},
    )


@router.get("/mobile/start")
async def mobile_start(consent: bool = False):
    """The app opens this in an auth browser after the user accepts the terms in the app."""
    redirect_uri = get_settings().google_mobile_redirect_uri
    if not redirect_uri:
        raise HTTPException(status_code=503, detail="Phone sign-in is not configured on this server")
    if not consent:
        raise HTTPException(status_code=400, detail="Terms and conditions acceptance required")
    state = secrets.token_urlsafe(32)
    await get_redis().set(f"mobile_oauth_state:{state}", json.dumps({"consent": True}), ex=STATE_TTL)
    return RedirectResponse(auth_service.get_authorization_url(state=state, redirect_uri=redirect_uri))


@router.get("/mobile/callback")
async def mobile_callback(
    request: Request,
    background_tasks: BackgroundTasks,
    code: str | None = None,
    state: str | None = None,
    error: str | None = None,
):
    if error:
        return _back_to_app(error=error[:64])
    saved = await get_redis().getdel(f"mobile_oauth_state:{state}") if state else None
    if not saved or not code:
        return _back_to_app(error="invalid_state")
    try:
        result = await auth_service.handle_callback(
            code=code,
            state=state,
            consent_given=json.loads(saved).get("consent", False),
            ip_address=request.client.host if request.client else None,
            user_agent=request.headers.get("user-agent"),
            redirect_uri=get_settings().google_mobile_redirect_uri,
        )
    except Exception as e:
        logger.error("Mobile OAuth callback failed", error=str(e))
        return _back_to_app(error="auth_failed")

    background_tasks.add_task(run_initial_sync, result["user"]["id"])
    one_time = secrets.token_urlsafe(32)
    await get_redis().set(f"mobile_auth_code:{one_time}", json.dumps(result), ex=CODE_TTL)
    return _back_to_app(code=one_time)


@router.post("/mobile/exchange")
async def mobile_exchange(body: MobileExchangeRequest):
    """Swap the one-time code for the sign-in result (JWT + user). Works once, within CODE_TTL."""
    saved = await get_redis().getdel(f"mobile_auth_code:{body.code}")
    if not saved:
        raise HTTPException(status_code=400, detail="Invalid or expired code")
    return json.loads(saved)
