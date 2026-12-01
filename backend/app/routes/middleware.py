"""
Nexus Mail — Auth Middleware
JWT-based authentication dependency for FastAPI routes.
"""

import hashlib
from datetime import datetime, timezone

from fastapi import Depends, Header, HTTPException, status
from fastapi.security import HTTPBearer, HTTPAuthorizationCredentials
from app.core.security import verify_access_token
from app.core.database import get_database

security = HTTPBearer()


async def get_current_user(
    credentials: HTTPAuthorizationCredentials = Depends(security),
) -> dict:
    """
    FastAPI dependency that extracts and verifies the JWT token.
    Returns the user payload (sub, email) or raises 401.
    """
    token = credentials.credentials
    payload = verify_access_token(token)

    if payload is None:
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Invalid or expired token",
            headers={"WWW-Authenticate": "Bearer"},
        )

    return {
        "user_id": payload.get("sub"),
        "email": payload.get("email"),
    }


def hash_device_token(token: str) -> str:
    return hashlib.sha256(token.encode()).hexdigest()


async def get_widget_user(authorization: str | None = Header(None)) -> dict:
    """
    Auth for the widget routes only: accepts "Device <token>" (from POST /api/devices) or a normal JWT.
    Every other route uses get_current_user, whose HTTPBearer rejects the Device scheme.
    """
    scheme, _, token = (authorization or "").partition(" ")
    token = token.strip()
    if scheme.lower() == "bearer" and token:
        return await get_current_user(HTTPAuthorizationCredentials(scheme="Bearer", credentials=token))
    if scheme.lower() == "device" and token:
        device = await get_database().devices.find_one_and_update(
            {"token_hash": hash_device_token(token), "revoked": False},
            {"$set": {"last_seen_at": datetime.now(timezone.utc)}},
            projection={"user_id": 1},
        )
        if device:
            return {"user_id": device["user_id"], "email": None, "device_id": str(device["_id"])}
    raise HTTPException(
        status_code=status.HTTP_401_UNAUTHORIZED,
        detail="Invalid or revoked device token",
        headers={"WWW-Authenticate": "Device"},
    )
