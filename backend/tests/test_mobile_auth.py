import json
from urllib.parse import parse_qs, urlparse

import pytest
from httpx import ASGITransport, AsyncClient

from app.main import app
from app.routes import auth_routes

MOBILE_URI = "https://api.test/api/auth/mobile/callback"
RESULT = {"access_token": "jwt-123", "token_type": "bearer", "user": {"id": "u1", "email": "a@b.c"}}


class FakeRedis:
    def __init__(self):
        self.store = {}

    async def set(self, key, value, ex=None, nx=False):
        self.store[key] = (value, ex)
        return True

    async def getdel(self, key):
        item = self.store.pop(key, None)
        return item[0] if item else None


@pytest.fixture
async def env(monkeypatch):
    redis = FakeRedis()
    monkeypatch.setattr(auth_routes, "get_redis", lambda: redis)
    settings = auth_routes.get_settings()
    monkeypatch.setattr(settings, "google_mobile_redirect_uri", MOBILE_URI)

    calls = {}

    def fake_url(state=None, redirect_uri=None):
        calls["url"] = {"state": state, "redirect_uri": redirect_uri}
        return f"https://accounts.google.com/o/oauth2/auth?state={state}"

    async def fake_callback(**kwargs):
        calls["callback"] = kwargs
        if kwargs["code"] == "bad":
            raise RuntimeError("google said no")
        return RESULT

    async def no_sync(user_id):
        calls["sync"] = user_id

    monkeypatch.setattr(auth_routes.auth_service, "get_authorization_url", fake_url)
    monkeypatch.setattr(auth_routes.auth_service, "handle_callback", fake_callback)
    monkeypatch.setattr(auth_routes, "run_initial_sync", no_sync)

    async with AsyncClient(transport=ASGITransport(app=app), base_url="http://test") as client:
        yield client, redis, calls


def app_link(res) -> dict:
    """Pull the nexusmail:// link out of the bridge page."""
    assert res.status_code == 200 and res.headers["cache-control"] == "no-store"
    start = res.text.index("nexusmail://auth?")
    link = res.text[start:res.text.index('"', start)].replace("&amp;", "&")
    return {k: v[0] for k, v in parse_qs(urlparse(link).query).items()}


async def sign_in(client, calls) -> str:
    res = await client.get("/api/auth/mobile/start", params={"consent": "true"})
    assert res.status_code == 307
    assert calls["url"]["redirect_uri"] == MOBILE_URI
    return calls["url"]["state"]


async def test_full_flow_and_code_works_once(env):
    client, redis, calls = env
    state = await sign_in(client, calls)

    params = app_link(await client.get("/api/auth/mobile/callback", params={"code": "g-code", "state": state}))
    assert set(params) == {"code"}
    assert "jwt-123" not in str(params)  # never in the URL
    assert calls["callback"]["redirect_uri"] == MOBILE_URI
    assert calls["callback"]["consent_given"] is True
    assert calls["sync"] == "u1"
    assert redis.store[f"mobile_auth_code:{params['code']}"][1] == auth_routes.CODE_TTL

    res = await client.post("/api/auth/mobile/exchange", json={"code": params["code"]})
    assert res.status_code == 200 and res.json() == RESULT
    res = await client.post("/api/auth/mobile/exchange", json={"code": params["code"]})
    assert res.status_code == 400


async def test_start_requires_consent_and_config(env, monkeypatch):
    client, _, _ = env
    assert (await client.get("/api/auth/mobile/start")).status_code == 400
    monkeypatch.setattr(auth_routes.get_settings(), "google_mobile_redirect_uri", "")
    assert (await client.get("/api/auth/mobile/start", params={"consent": "true"})).status_code == 503


async def test_bad_or_reused_state_rejected(env):
    client, _, calls = env
    assert app_link(await client.get("/api/auth/mobile/callback",
                                     params={"code": "x", "state": "forged"})) == {"error": "invalid_state"}
    assert "callback" not in calls

    state = await sign_in(client, calls)
    await client.get("/api/auth/mobile/callback", params={"code": "g-code", "state": state})
    again = await client.get("/api/auth/mobile/callback", params={"code": "g-code", "state": state})
    assert app_link(again) == {"error": "invalid_state"}


async def test_google_error_and_failed_exchange(env):
    client, redis, calls = env
    assert app_link(await client.get("/api/auth/mobile/callback",
                                     params={"error": "access_denied"})) == {"error": "access_denied"}
    state = await sign_in(client, calls)
    params = app_link(await client.get("/api/auth/mobile/callback", params={"code": "bad", "state": state}))
    assert params == {"error": "auth_failed"}
    assert not any(k.startswith("mobile_auth_code:") for k in redis.store)


async def test_expired_code(env):
    client, _, _ = env
    res = await client.post("/api/auth/mobile/exchange", json={"code": "never-issued"})
    assert res.status_code == 400
