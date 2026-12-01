"""
Home-screen widget API: one precomputed payload with Important, Categories and Tasks.
MongoDB reads only: no Google API and no AI calls, so it stays fast and cheap to poll.
"""

import re
from datetime import datetime, timedelta, timezone

from bson import ObjectId
from bson.errors import InvalidId
from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel

from app.core.database import get_database
from app.routes.middleware import get_current_user, get_widget_user
from app.services.action_items_service import (
    _aware,
    extract_name_from_email,
    get_action_items,
    parse_deadline,
    set_action_status,
)

router = APIRouter(prefix="/widget", tags=["Widget"])

IMPORTANT_LIMIT = 4
TASK_LIMIT = 6
SUMMARY_MAX = 80
PRIORITY_RANK = {"high": 0, "medium": 1, "low": 2}
NEEDS_REPLY_CATEGORIES = {"requires_response", "important"}  # same rule as ReplyTrackerService.get_needs_reply
ACTION_ID_RE = re.compile(r"^[0-9a-f]{24}_\d+$")


def category_label(key: str | None) -> str:
    # ponytail: humanized key, not the web app's per-role lanes; port roleCategories.ts if the widget must group by lane
    return (key or "other").replace("_", " ").title()


def _summary(text: str | None) -> str:
    text = (text or "").strip()
    return text if len(text) <= SUMMARY_MAX else text[: SUMMARY_MAX - 1].rstrip() + "…"


def _due_label(deadline: datetime, now: datetime) -> str:
    return "Overdue" if deadline < now else f"Due {deadline.strftime('%a')}"


def _reason(email: dict, due: datetime | None, meeting_at: datetime | None, now: datetime) -> str:
    """First matching rule wins. All inputs are already stored; nothing calls a model."""
    if due is not None:
        return _due_label(due, now)
    if (
        email.get("category") in NEEDS_REPLY_CATEGORIES
        and not email.get("replied")
        and not email.get("reply_dismissed")
    ):
        return "Needs reply"
    if meeting_at is not None:
        return f"Meeting {meeting_at.strftime('%a')}"
    # response_urgency is not persisted on emails; triage severity (1-5) is the stored urgency signal
    try:
        if int(email.get("severity") or 0) >= 4:
            return "Urgent"
    except (TypeError, ValueError):
        pass
    return "Important"


def _task_rows(items: list[dict], now: datetime) -> tuple[list[dict], dict[str, datetime]]:
    """Pending tasks sorted by deadline (unparsed last) then priority, plus each email's nearest deadline."""
    rows, nearest = [], {}
    for item in items:
        if item["status"] != "pending":
            continue
        received = item.get("received_at")
        received_dt = datetime.fromisoformat(received) if isinstance(received, str) else received
        due = parse_deadline(item.get("deadline"), received_dt)
        email_id = item["id"].rsplit("_", 1)[0]
        if due is not None and (email_id not in nearest or due < nearest[email_id]):
            nearest[email_id] = due
        rows.append((due, item))

    rows.sort(key=lambda r: (r[0] is None, r[0] or now, PRIORITY_RANK.get(r[1].get("priority"), 1)))
    tasks = [
        {
            "id": item["id"],
            "task": item["text"],
            "deadline": due.date().isoformat() if due else None,
            "deadline_text": item.get("deadline"),
            "priority": item.get("priority", "medium"),
            "link": f"nexusmail://task/{item['id']}",
        }
        for due, item in rows[:TASK_LIMIT]
    ]
    return tasks, nearest


async def _is_private(db, user_id: str) -> bool:
    try:
        user = await db.users.find_one({"_id": ObjectId(user_id)}, {"widget_private": 1})
    except InvalidId:
        return False
    return bool(user and user.get("widget_private"))


async def build_tasks(db, user_id: str, now: datetime) -> list[dict]:
    tasks, _ = _task_rows(await get_action_items(user_id, db=db), now)
    return tasks


async def build_widget(db, user_id: str, now: datetime | None = None) -> dict:
    now = now or datetime.now(timezone.utc)
    private = await _is_private(db, user_id)

    tasks, nearest_due = _task_rows(await get_action_items(user_id, db=db), now)
    soon = now + timedelta(hours=72)

    cursor = db.emails.find(
        {
            "user_id": user_id,
            "is_read": False,
            "is_processed": True,
            "received_at": {"$gte": now - timedelta(days=7)},
        },
        {"sender_name": 1, "sender_email": 1, "sender": 1, "ai_summary": 1, "category": 1,
         "severity": 1, "replied": 1, "reply_dismissed": 1, "priority_score": 1},
    ).sort("priority_score", -1).limit(IMPORTANT_LIMIT)
    emails = [e async for e in cursor]
    ids = [str(e["_id"]) for e in emails]

    meetings = {}
    async for alert in db.meeting_alerts.find(
        {"user_id": user_id, "status": "pending", "email_id": {"$in": ids}},
        {"email_id": 1, "proposed_datetime": 1},
    ):
        if alert.get("proposed_datetime"):
            meetings[alert["email_id"]] = _aware(alert["proposed_datetime"])

    important = []
    for e in emails:
        eid = str(e["_id"])
        due = nearest_due.get(eid)
        due = due if due is not None and due <= soon else None
        label = category_label(e.get("category"))
        sender = e.get("sender_name") or extract_name_from_email(e.get("sender_email") or e.get("sender", ""))
        important.append({
            "id": eid,
            "sender": None if private else sender,
            "summary": label if private else _summary(e.get("ai_summary")),
            "reason": _reason(e, due, meetings.get(eid), now),
            "link": f"nexusmail://email/{eid}",
        })

    categories = [
        {"key": row["_id"], "label": category_label(row["_id"]), "unread": row["unread"]}
        async for row in db.emails.aggregate([
            {"$match": {"user_id": user_id, "is_read": False, "is_processed": True, "category": {"$ne": None}}},
            {"$group": {"_id": "$category", "unread": {"$sum": 1}}},
            {"$sort": {"unread": -1, "_id": 1}},
        ])
    ]

    return {
        "generated_at": now.isoformat(),
        "important": important,
        "categories": categories,
        "tasks": tasks,
    }


@router.get("")
async def get_widget(user: dict = Depends(get_widget_user)):
    return await build_widget(get_database(), user["user_id"])


@router.post("/tasks/{action_id}/done")
async def mark_task_done(action_id: str, user: dict = Depends(get_widget_user)):
    # action_id becomes part of a Mongo field path; only allow <email_id>_<index>
    if not ACTION_ID_RE.match(action_id):
        raise HTTPException(status_code=400, detail="Invalid task id")
    db = get_database()
    await set_action_status(user["user_id"], action_id, "done", db=db)
    return {"tasks": await build_tasks(db, user["user_id"], datetime.now(timezone.utc))}


class WidgetSettings(BaseModel):
    widget_private: bool


def _user_oid(user: dict) -> ObjectId:
    try:
        return ObjectId(user["user_id"])
    except (InvalidId, TypeError):
        raise HTTPException(status_code=404, detail="User not found")


# Settings take a JWT only: a device token must not be able to turn private mode off.
@router.get("/settings")
async def get_widget_settings(user: dict = Depends(get_current_user)):
    return {"widget_private": await _is_private(get_database(), user["user_id"])}


@router.patch("/settings")
async def update_widget_settings(body: WidgetSettings, user: dict = Depends(get_current_user)):
    result = await get_database().users.update_one(
        {"_id": _user_oid(user)}, {"$set": {"widget_private": body.widget_private}}
    )
    if result.matched_count == 0:
        raise HTTPException(status_code=404, detail="User not found")
    return {"widget_private": body.widget_private}
