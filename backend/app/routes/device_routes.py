"""
Phone devices for the home-screen widget. Each device gets a revocable token that can only
read /api/widget and mark widget tasks done (see middleware.get_widget_user).
"""

import secrets
from datetime import datetime, timezone
from typing import Literal

from bson import ObjectId
from bson.errors import InvalidId
from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel, Field

from app.core.database import get_database
from app.routes.middleware import get_current_user, hash_device_token

router = APIRouter(prefix="/devices", tags=["Devices"])


class DeviceCreate(BaseModel):
    platform: Literal["ios", "android"]
    fcm_token: str | None = Field(None, max_length=4096)


def _public(doc: dict) -> dict:
    return {
        "id": str(doc["_id"]),
        "platform": doc["platform"],
        "created_at": doc["created_at"],
        "last_seen_at": doc.get("last_seen_at"),
        "revoked": doc.get("revoked", False),
    }


@router.post("", status_code=201)
async def register_device(body: DeviceCreate, user: dict = Depends(get_current_user)):
    """Returns the device token once; only its sha256 is stored."""
    token = secrets.token_urlsafe(32)
    doc = {
        "user_id": user["user_id"],
        "token_hash": hash_device_token(token),
        "platform": body.platform,
        "fcm_token": body.fcm_token,
        "created_at": datetime.now(timezone.utc),
        "last_seen_at": None,
        "revoked": False,
    }
    result = await get_database().devices.insert_one(doc)
    doc["_id"] = result.inserted_id
    return {**_public(doc), "token": token}


@router.get("")
async def list_devices(user: dict = Depends(get_current_user)):
    cursor = get_database().devices.find({"user_id": user["user_id"]}).sort("created_at", -1)
    return {"devices": [_public(d) async for d in cursor]}


@router.delete("/{device_id}")
async def revoke_device(device_id: str, user: dict = Depends(get_current_user)):
    try:
        oid = ObjectId(device_id)
    except InvalidId:
        raise HTTPException(status_code=404, detail="Device not found")
    result = await get_database().devices.update_one(
        {"_id": oid, "user_id": user["user_id"]},
        {"$set": {"revoked": True, "fcm_token": None}},
    )
    if result.matched_count == 0:
        raise HTTPException(status_code=404, detail="Device not found")
    return {"id": device_id, "revoked": True}


class DeviceUpdate(BaseModel):
    fcm_token: str | None = Field(None, max_length=4096)


@router.patch("/{device_id}")
async def update_device(device_id: str, body: DeviceUpdate, user: dict = Depends(get_current_user)):
    """The app calls this when FCM rotates the push token."""
    try:
        oid = ObjectId(device_id)
    except InvalidId:
        raise HTTPException(status_code=404, detail="Device not found")
    result = await get_database().devices.update_one(
        {"_id": oid, "user_id": user["user_id"], "revoked": False},
        {"$set": {"fcm_token": body.fcm_token}},
    )
    if result.matched_count == 0:
        raise HTTPException(status_code=404, detail="Device not found")
    return {"id": device_id, "fcm_token_set": body.fcm_token is not None}
