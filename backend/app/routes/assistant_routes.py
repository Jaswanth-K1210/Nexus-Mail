import re
from fastapi import APIRouter, Depends, HTTPException, status
from pydantic import BaseModel
from app.routes.middleware import get_current_user
from app.core.database import get_database
from app.services.meeting_service import MeetingService
from app.services.action_items_service import get_action_items, set_action_status
import structlog

logger = structlog.get_logger(__name__)

_ACTION_ID_RE = re.compile(r"[A-Za-z0-9_-]{1,200}")

router = APIRouter(prefix="/assistant", tags=["Assistant"])
meeting_service = MeetingService()


class UpdateActionStatusRequest(BaseModel):
    action_id: str
    status: str  # "pending", "done", "cancelled", "rescheduled", "resolved"


@router.get("/timeline")
async def get_specialist_timeline(user: dict = Depends(get_current_user)):
    """
    Returns a unified timeline of upcoming meetings, appointments, deadlines, and actionable tasks.
    Aggregates data from Google Calendar and AI-extracted email action items.
    """
    db = get_database()
    user_id = user["user_id"]

    try:
        # 1. Fetch Google Calendar events (expanded scope). A calendar failure
        # (missing scope, Google down) used to 500 the whole timeline and hide the
        # email tasks too; degrade to no events instead.
        try:
            events = await meeting_service.get_upcoming_events(user_id, max_results=30)
        except Exception as e:
            logger.warning("Calendar fetch failed for timeline", user_id=user_id, error=str(e))
            events = []

        # 2. Action items from recent emails (+ statuses)
        action_items = await get_action_items(user_id)
        status_doc = await db.action_statuses.find_one({"user_id": user_id})
        statuses = status_doc.get("statuses", {}) if status_doc else {}

        # 4. Inject local statuses into calendar events
        for event in events:
            event_key = f"event_{event['id']}"
            local_status = statuses.get(event_key)
            event["local_status"] = local_status or "pending"

        return {
            "calendar_events": events,
            "action_items": action_items
        }
    except Exception as e:
        logger.error("Assistant timeline generation failed", user_id=user["user_id"], error=str(e))
        raise HTTPException(
            status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
            detail="Failed to generate assistant timeline. Please try again later.",
        )


@router.post("/timeline/resolve")
async def update_action_status(body: UpdateActionStatusRequest, user: dict = Depends(get_current_user)):
    """Update the status of an action item (pending, done, cancelled, rescheduled, resolved)."""
    user_id = user["user_id"]

    # "pending" lets the UI undo a completed task (it was rejected before).
    valid_statuses = {"pending", "done", "cancelled", "rescheduled", "resolved"}
    if body.status not in valid_statuses:
        raise HTTPException(status_code=400, detail=f"Invalid status. Must be one of: {sorted(valid_statuses)}")
    # action_id becomes part of the Mongo field path statuses.{action_id}; "." or "$"
    # would let a client write arbitrary fields. Validate before touching the DB.
    if not _ACTION_ID_RE.fullmatch(body.action_id):
        raise HTTPException(status_code=400, detail="Invalid action_id")

    await set_action_status(user_id, body.action_id, body.status)

    return {"status": body.status, "action_id": body.action_id}
