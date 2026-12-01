"""
Widget refresh pushes: a data-only FCM message {"type": "widget_refresh"} that tells the phone
to re-fetch /api/widget. It never carries email content.

Uses the FCM HTTP v1 API with google-auth + httpx (both already dependencies) instead of
firebase-admin, which would pull in Firestore, Cloud Storage and gRPC for one HTTP call.
"""

import asyncio
import json

import httpx
import structlog
from google.auth.transport.requests import Request as GoogleAuthRequest
from google.oauth2 import service_account

from app.core.config import get_settings
from app.core.database import get_database
from app.core.redis_client import get_redis

logger = structlog.get_logger(__name__)

FCM_SCOPE = "https://www.googleapis.com/auth/firebase.messaging"
DEBOUNCE_SECONDS = 120
PUSH_PRIORITY_THRESHOLD = 70  # emails scoring at or above this refresh the widget

_credentials = None
_warned_unconfigured = False
_pending: set[asyncio.Task] = set()  # keep fire-and-forget tasks alive until done


def _get_credentials():
    global _credentials, _warned_unconfigured
    raw = get_settings().firebase_credentials_json
    if not raw:
        if not _warned_unconfigured:
            logger.info("FIREBASE_CREDENTIALS_JSON not set; widget refresh pushes are disabled")
            _warned_unconfigured = True
        return None
    if _credentials is None:
        _credentials = service_account.Credentials.from_service_account_info(json.loads(raw), scopes=[FCM_SCOPE])
    return _credentials


async def _allowed_by_debounce(user_id: str) -> bool:
    """At most one push per user per DEBOUNCE_SECONDS. Fails open if Redis is unavailable."""
    try:
        return bool(await get_redis().set(f"widget_push:{user_id}", "1", nx=True, ex=DEBOUNCE_SECONDS))
    except Exception as e:
        logger.warning("Widget push debounce unavailable", error=str(e))
        return True


def _message(fcm_token: str) -> dict:
    return {
        "token": fcm_token,
        "data": {"type": "widget_refresh"},
        "android": {"priority": "high"},
        "apns": {
            "headers": {"apns-push-type": "background", "apns-priority": "5"},
            "payload": {"aps": {"content-available": 1}},
        },
    }


def _is_unregistered(res: httpx.Response) -> bool:
    if res.status_code not in (400, 404):
        return False
    try:
        details = res.json().get("error", {}).get("details", [])
    except ValueError:
        return False
    return any(d.get("errorCode") == "UNREGISTERED" for d in details)


async def notify_user(user_id: str) -> None:
    """Send widget_refresh to each of the user's live devices. Never raises."""
    try:
        creds = _get_credentials()
        if creds is None or not await _allowed_by_debounce(user_id):
            return

        db = get_database()
        devices = [
            d async for d in db.devices.find(
                {"user_id": user_id, "revoked": False, "fcm_token": {"$nin": [None, ""]}},
                {"fcm_token": 1},
            )
        ]
        if not devices:
            return

        if not creds.valid:
            await asyncio.to_thread(creds.refresh, GoogleAuthRequest())
        url = f"https://fcm.googleapis.com/v1/projects/{creds.project_id}/messages:send"
        headers = {"Authorization": f"Bearer {creds.token}"}

        async with httpx.AsyncClient(timeout=10) as client:
            for device in devices:
                res = await client.post(url, headers=headers, json={"message": _message(device["fcm_token"])})
                if _is_unregistered(res):
                    await db.devices.update_one({"_id": device["_id"]}, {"$set": {"fcm_token": None}})
                elif res.status_code >= 400:
                    logger.warning("Widget push failed", status=res.status_code, body=res.text[:200])
    except Exception as e:
        logger.warning("Widget push error", user_id=user_id, error=str(e))


def notify_if_important(user_id: str, priority_score) -> bool:
    """Called after the pipeline stores an email; pushes only for scores at or above the threshold."""
    if (priority_score or 0) >= PUSH_PRIORITY_THRESHOLD:
        schedule_notify(user_id)
        return True
    return False


def schedule_notify(user_id: str) -> None:
    """Fire-and-forget notify_user so callers (pipeline, request handlers) don't wait on FCM."""
    try:
        task = asyncio.get_running_loop().create_task(notify_user(user_id))
    except RuntimeError:  # no running loop
        return
    _pending.add(task)
    task.add_done_callback(_pending.discard)
