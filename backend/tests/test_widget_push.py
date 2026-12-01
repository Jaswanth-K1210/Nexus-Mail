import json

import httpx
import pytest
from bson import ObjectId
from mongomock_motor import AsyncMongoMockClient

import app.core.database as database
from app.services import action_items_service, widget_push_service as push

USER_ID = str(ObjectId())


class FakeRedis:
    """Just enough of SET NX EX for the debounce."""
    def __init__(self):
        self.keys = {}

    async def set(self, key, value, nx=False, ex=None):
        if nx and key in self.keys:
            return None
        self.keys[key] = (value, ex)
        return True


class FakeCreds:
    valid = True
    token = "access-token"
    project_id = "nexus-test"


@pytest.fixture
async def env(monkeypatch):
    db = AsyncMongoMockClient()["nexus_test"]
    monkeypatch.setattr(database, "_database", db)
    redis = FakeRedis()
    monkeypatch.setattr(push, "get_redis", lambda: redis)
    monkeypatch.setattr(push, "_get_credentials", lambda: FakeCreds())

    sent = []
    responses = {}  # fcm_token -> httpx.Response

    def handler(request: httpx.Request):
        body = json.loads(request.content)
        sent.append((str(request.url), request.headers["authorization"], body["message"]))
        return responses.get(body["message"]["token"], httpx.Response(200, json={"name": "ok"}))

    real_client = httpx.AsyncClient
    monkeypatch.setattr(push.httpx, "AsyncClient",
                        lambda **kw: real_client(transport=httpx.MockTransport(handler), **kw))

    await db.devices.insert_many([
        {"user_id": USER_ID, "revoked": False, "fcm_token": "live"},
        {"user_id": USER_ID, "revoked": False, "fcm_token": "dead"},
        {"user_id": USER_ID, "revoked": True, "fcm_token": "revoked"},
        {"user_id": USER_ID, "revoked": False, "fcm_token": None},
        {"user_id": str(ObjectId()), "revoked": False, "fcm_token": "someone-else"},
    ])
    return {"db": db, "redis": redis, "sent": sent, "responses": responses}


async def test_sends_data_only_message_to_live_devices(env):
    await push.notify_user(USER_ID)
    tokens = sorted(m["token"] for _, _, m in env["sent"])
    assert tokens == ["dead", "live"]
    url, auth, message = env["sent"][0]
    assert url == "https://fcm.googleapis.com/v1/projects/nexus-test/messages:send"
    assert auth == "Bearer access-token"
    assert message["data"] == {"type": "widget_refresh"}
    assert "notification" not in message  # data-only: no email content, no visible alert


async def test_debounce_one_push_per_user_per_window(env):
    await push.notify_user(USER_ID)
    await push.notify_user(USER_ID)
    assert len(env["sent"]) == 2  # two devices, first call only
    assert env["redis"].keys[f"widget_push:{USER_ID}"][1] == push.DEBOUNCE_SECONDS

    env["redis"].keys.clear()  # window expired
    await push.notify_user(USER_ID)
    assert len(env["sent"]) == 4


async def test_unregistered_token_is_removed(env):
    env["responses"]["dead"] = httpx.Response(404, json={"error": {
        "status": "NOT_FOUND",
        "details": [{"@type": "type.googleapis.com/google.firebase.fcm.v1.FcmError", "errorCode": "UNREGISTERED"}],
    }})
    env["responses"]["live"] = httpx.Response(500, json={"error": {"status": "INTERNAL"}})
    await push.notify_user(USER_ID)
    assert await env["db"].devices.find_one({"fcm_token": "dead"}) is None
    assert await env["db"].devices.find_one({"fcm_token": "live"}) is not None  # other errors keep the token


async def test_unconfigured_skips_quietly(env, monkeypatch):
    monkeypatch.setattr(push, "_get_credentials", lambda: None)
    await push.notify_user(USER_ID)
    assert env["sent"] == [] and env["redis"].keys == {}


async def test_redis_down_fails_open(env, monkeypatch):
    def boom():
        raise RuntimeError("Redis not initialized")
    monkeypatch.setattr(push, "get_redis", boom)
    await push.notify_user(USER_ID)
    assert len(env["sent"]) == 2


def test_threshold(monkeypatch):
    calls = []
    monkeypatch.setattr(push, "schedule_notify", calls.append)
    assert push.notify_if_important("u", 70) is True
    assert push.notify_if_important("u", 69) is False
    assert push.notify_if_important("u", None) is False
    assert calls == ["u"]


async def test_action_status_change_triggers_push(env, monkeypatch):
    calls = []
    monkeypatch.setattr(action_items_service, "schedule_notify", calls.append)
    await action_items_service.set_action_status(USER_ID, f"{'a' * 24}_0", "done")
    assert calls == [USER_ID]
