"""
Action items extracted from emails, shared by /assistant/timeline and /widget.
MongoDB only: no Google API or AI calls.
"""

from datetime import datetime, timedelta, timezone

from dateutil import parser as dateutil_parser

from app.core.database import get_database
from app.services.widget_push_service import schedule_notify


def extract_name_from_email(email_address: str) -> str:
    """'john.doe@gmail.com' -> 'John Doe'."""
    if not email_address or "@" not in email_address:
        return email_address or "Unknown"
    local_part = email_address.split("@")[0]
    return local_part.replace(".", " ").replace("_", " ").replace("-", " ").title()


def _aware(dt: datetime) -> datetime:
    """Mongo returns naive UTC datetimes unless tz_aware is set."""
    return dt.replace(tzinfo=timezone.utc) if dt.tzinfo is None else dt


_RELATIVE_DAYS = {"today": 0, "eod": 0, "end of day": 0, "tonight": 0, "tomorrow": 1}


def parse_deadline(text, received_at: datetime | None) -> datetime | None:
    """
    Turn the LLM's free-text deadline ("Friday", "Nov 3", "EOD", None) into a datetime.
    Missing parts default to the email's received date at 23:59 UTC. Returns None if unparseable.
    """
    if not text or not isinstance(text, str):
        return None
    base = _aware(received_at or datetime.now(timezone.utc)).replace(
        hour=23, minute=59, second=0, microsecond=0
    )
    lowered = text.strip().lower()
    for word, days in _RELATIVE_DAYS.items():
        if lowered.startswith(word):
            return base + timedelta(days=days)
    # ponytail: dateutil fuzzy parsing, no NLP; "in 2 weeks" may misread. Store ISO deadlines at extraction to remove this.
    try:
        parsed = dateutil_parser.parse(text, fuzzy=True, default=base.replace(hour=0, minute=0, tzinfo=None))
    except (ValueError, OverflowError):
        return None
    if parsed.hour == 0 and parsed.minute == 0:  # no time given: end of that day
        parsed = parsed.replace(hour=23, minute=59)
    return _aware(parsed)


async def get_action_items(user_id: str, days: int = 14, db=None) -> list[dict]:
    """Action items from the user's processed emails in the last `days`, newest email first."""
    db = db if db is not None else get_database()

    status_doc = await db.action_statuses.find_one({"user_id": user_id})
    statuses = status_doc.get("statuses", {}) if status_doc else {}

    since = datetime.now(timezone.utc) - timedelta(days=days)
    cursor = db.emails.find({
        "user_id": user_id,
        "is_processed": True,
        "action_items": {"$exists": True, "$not": {"$size": 0}},
        "received_at": {"$gte": since},
    }).sort("received_at", -1)

    items = []
    async for email in cursor:
        sender_name = email.get("sender_name", "")
        if not sender_name or not sender_name.strip():
            # The stored field is sender_email; "sender" never existed, so the fallback was always "Unknown".
            sender_name = extract_name_from_email(email.get("sender_email", ""))
        received_at = email.get("received_at")

        for idx, item in enumerate(email.get("action_items", [])):
            action_id = f"{email['_id']}_{idx}"
            if isinstance(item, dict):
                text = item.get("action") or item.get("task") or str(item)
                source_quote = item.get("source_quote", "")
                item_type = item.get("type", "other")
                priority = item.get("priority", "medium")
                deadline = item.get("deadline")
            else:
                text, source_quote, item_type, priority, deadline = str(item), "", "other", "medium", None

            items.append({
                "id": action_id,
                "type": item_type,
                "text": text,
                "status": statuses.get(action_id, "pending"),
                "source_sender": sender_name,
                "source_subject": email.get("subject", ""),
                "received_at": received_at.isoformat() if hasattr(received_at, "isoformat") else received_at,
                "source_quote": source_quote,
                "priority": priority,
                "deadline": deadline,
            })
    return items


async def set_action_status(user_id: str, action_id: str, status: str, db=None) -> None:
    db = db if db is not None else get_database()
    await db.action_statuses.update_one(
        {"user_id": user_id},
        {"$set": {f"statuses.{action_id}": status}},
        upsert=True,
    )
    schedule_notify(user_id)
