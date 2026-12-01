from datetime import datetime, timedelta, timezone

import pytest
from bson import ObjectId
from httpx import ASGITransport, AsyncClient
from mongomock_motor import AsyncMongoMockClient

from app.main import app
from app.routes import widget_routes
from app.routes.middleware import get_current_user, get_widget_user
from app.services.action_items_service import get_action_items, parse_deadline
from app.routes.widget_routes import build_widget

USER_ID = str(ObjectId())
NOW = datetime.now(timezone.utc).replace(microsecond=0)


def email(score, *, hours_ago=1, is_read=False, category="newsletter", **extra):
    return {
        "_id": ObjectId(),
        "user_id": USER_ID,
        "is_processed": True,
        "is_read": is_read,
        "priority_score": score,
        "received_at": (NOW - timedelta(hours=hours_ago)).replace(tzinfo=None),  # Mongo stores naive UTC
        "sender_name": f"Sender {score}",
        "subject": f"Subject {score}",
        "ai_summary": f"Summary {score}",
        "category": category,
        "severity": 2,
        **extra,
    }


@pytest.fixture
async def db():
    db = AsyncMongoMockClient()["nexus_test"]
    e_due = email(90, ai_summary="x" * 200, action_items=[
        {"task": "Send report", "priority": "high", "deadline": "tomorrow"},
        {"task": "Book room", "priority": "low", "deadline": "sometime soon"},
    ])
    e_reply = email(80, category="requires_response", action_items=[
        {"task": "Answer recruiter", "priority": "high", "deadline": None},
    ])
    e_meet = email(70)
    e_urgent = email(60, severity=5)
    e_fifth = email(50)
    e_read = email(99, is_read=True)
    e_old = email(95, hours_ago=24 * 10)
    await db.emails.insert_many([e_due, e_reply, e_meet, e_urgent, e_fifth, e_read, e_old])
    meeting_at = NOW + timedelta(days=2)
    await db.meeting_alerts.insert_one({
        "user_id": USER_ID, "email_id": str(e_meet["_id"]), "status": "pending",
        "proposed_datetime": meeting_at.replace(tzinfo=None),
    })
    await db.users.insert_one({"_id": ObjectId(USER_ID), "widget_private": False})
    db.ids = {"due": e_due["_id"], "reply": e_reply["_id"], "meet": e_meet["_id"], "urgent": e_urgent["_id"]}
    db.meeting_at = meeting_at
    return db


@pytest.fixture
async def client(db, monkeypatch):
    monkeypatch.setattr(widget_routes, "get_database", lambda: db)
    app.dependency_overrides[get_current_user] = lambda: {"user_id": USER_ID, "email": "u@test"}
    app.dependency_overrides[get_widget_user] = lambda: {"user_id": USER_ID, "email": "u@test"}
    async with AsyncClient(transport=ASGITransport(app=app), base_url="http://test") as ac:
        yield ac
    app.dependency_overrides.clear()


def test_parse_deadline():
    received = datetime(2026, 11, 2, 9, 30)  # a Monday, naive like Mongo
    assert parse_deadline("Friday", received) == datetime(2026, 11, 6, 23, 59, tzinfo=timezone.utc)
    assert parse_deadline("Nov 3", received).date().isoformat() == "2026-11-03"
    assert parse_deadline("Submit by 2026-11-10 5pm", received) == datetime(2026, 11, 10, 17, 0, tzinfo=timezone.utc)
    assert parse_deadline("tomorrow", received).date().isoformat() == "2026-11-03"
    assert parse_deadline("EOD", received).date().isoformat() == "2026-11-02"
    assert parse_deadline("whenever works", received) is None
    assert parse_deadline(None, received) is None
    assert parse_deadline("", received) is None


async def test_payload_shape_ranking_and_reasons(db):
    data = await build_widget(db, USER_ID, NOW)
    assert set(data) == {"generated_at", "important", "categories", "tasks"}

    important = data["important"]
    assert [e["id"] for e in important] == [str(db.ids[k]) for k in ("due", "reply", "meet", "urgent")]
    tomorrow = (NOW - timedelta(hours=1) + timedelta(days=1)).strftime("%a")
    assert [e["reason"] for e in important] == [
        f"Due {tomorrow}", "Needs reply", f"Meeting {db.meeting_at.strftime('%a')}", "Urgent",
    ]
    assert len(important[0]["summary"]) == 80 and important[0]["summary"].endswith("…")
    assert important[0]["sender"] == "Sender 90"
    assert important[0]["link"] == f"nexusmail://email/{db.ids['due']}"

    counts = {c["key"]: c["unread"] for c in data["categories"]}
    assert counts == {"newsletter": 5, "requires_response": 1}  # read email excluded, old unread included
    assert data["categories"][0]["label"] == "Newsletter"


async def test_tasks_sorted_by_deadline_then_priority(db):
    tasks = (await build_widget(db, USER_ID, NOW))["tasks"]
    # dated first, then undated by priority high > low
    assert [t["task"] for t in tasks] == ["Send report", "Answer recruiter", "Book room"]
    assert tasks[1]["deadline"] is None and tasks[2]["deadline"] is None
    assert tasks[0]["deadline_text"] == "tomorrow" and tasks[0]["deadline"] is not None


async def test_private_mode_redacts(db):
    await db.users.update_one({"_id": ObjectId(USER_ID)}, {"$set": {"widget_private": True}})
    important = (await build_widget(db, USER_ID, NOW))["important"]
    assert all(e["sender"] is None for e in important)
    assert important[1]["summary"] == "Requires Response"


async def test_task_done_endpoint(client, db):
    res = await client.get("/api/widget")
    assert res.status_code == 200
    task_id = res.json()["tasks"][0]["id"]

    res = await client.post(f"/api/widget/tasks/{task_id}/done")
    assert res.status_code == 200
    assert task_id not in [t["id"] for t in res.json()["tasks"]]
    status_doc = await db.action_statuses.find_one({"user_id": USER_ID})
    assert status_doc["statuses"][task_id] == "done"


async def test_task_done_rejects_bad_id(client):
    res = await client.post("/api/widget/tasks/abc.$set/done")
    assert res.status_code == 400


async def test_timeline_items_keep_their_shape(db):
    items = await get_action_items(USER_ID, db=db)
    assert len(items) == 3
    old_keys = {"id", "type", "text", "status", "source_sender", "source_subject", "received_at", "source_quote"}
    assert all(old_keys <= set(i) for i in items)
    send = next(i for i in items if i["text"] == "Send report")
    assert send["id"] == f"{db.ids['due']}_0" and send["status"] == "pending"
    assert send["priority"] == "high" and send["deadline"] == "tomorrow"
