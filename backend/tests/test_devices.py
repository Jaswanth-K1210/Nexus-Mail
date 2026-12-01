import pytest
from bson import ObjectId
from fastapi.dependencies.models import Dependant
from fastapi.routing import APIRoute
from httpx import ASGITransport, AsyncClient
from mongomock_motor import AsyncMongoMockClient

import app.core.database as database
from app.core.security import create_access_token
from app.main import app
from app.routes.middleware import get_current_user, hash_device_token

USER_ID = str(ObjectId())
JWT = {"Authorization": f"Bearer {create_access_token({'sub': USER_ID, 'email': 'u@test'})}"}
WIDGET_ROUTES = {("GET", "/api/widget"), ("POST", "/api/widget/tasks/{action_id}/done")}


@pytest.fixture
async def db(monkeypatch):
    db = AsyncMongoMockClient()["nexus_test"]
    await db.users.insert_one({"_id": ObjectId(USER_ID), "widget_private": False})
    monkeypatch.setattr(database, "_database", db)
    return db


@pytest.fixture
async def client(db):
    async with AsyncClient(transport=ASGITransport(app=app), base_url="http://test") as ac:
        yield ac


async def register(client) -> dict:
    res = await client.post("/api/devices", json={"platform": "android", "fcm_token": "fcm-1"}, headers=JWT)
    assert res.status_code == 201
    return res.json()


def device(token):
    return {"Authorization": f"Device {token}"}


async def test_issue_stores_only_hash(client, db):
    dev = await register(client)
    stored = await db.devices.find_one({"_id": ObjectId(dev["id"])})
    assert stored["token_hash"] == hash_device_token(dev["token"])
    assert dev["token"] not in str(stored)
    assert stored["user_id"] == USER_ID and stored["revoked"] is False

    listed = (await client.get("/api/devices", headers=JWT)).json()["devices"]
    assert [d["id"] for d in listed] == [dev["id"]]
    assert "token" not in listed[0] and "token_hash" not in listed[0]


async def test_register_requires_jwt_and_valid_platform(client, db):
    assert (await client.post("/api/devices", json={"platform": "android"})).status_code in (401, 403)
    res = await client.post("/api/devices", json={"platform": "windows"}, headers=JWT)
    assert res.status_code == 422


async def test_device_token_reads_widget_and_updates_last_seen(client, db):
    dev = await register(client)
    res = await client.get("/api/widget", headers=device(dev["token"]))
    assert res.status_code == 200
    assert set(res.json()) == {"generated_at", "important", "categories", "tasks"}
    stored = await db.devices.find_one({"_id": ObjectId(dev["id"])})
    assert stored["last_seen_at"] is not None

    res = await client.post(f"/api/widget/tasks/{'a' * 24}_0/done", headers=device(dev["token"]))
    assert res.status_code == 200


async def test_jwt_still_works_on_widget(client, db):
    assert (await client.get("/api/widget", headers=JWT)).status_code == 200


async def test_bad_and_revoked_tokens_rejected(client, db):
    assert (await client.get("/api/widget", headers=device("nope"))).status_code == 401
    assert (await client.get("/api/widget")).status_code == 401

    dev = await register(client)
    res = await client.delete(f"/api/devices/{dev['id']}", headers=JWT)
    assert res.status_code == 200
    assert (await client.get("/api/widget", headers=device(dev["token"]))).status_code == 401


async def test_cannot_revoke_someone_elses_device(client, db):
    other = await db.devices.insert_one({"user_id": str(ObjectId()), "token_hash": "x", "revoked": False,
                                         "platform": "ios", "created_at": None})
    assert (await client.delete(f"/api/devices/{other.inserted_id}", headers=JWT)).status_code == 404
    assert (await client.delete("/api/devices/not-an-id", headers=JWT)).status_code == 404
    assert (await db.devices.find_one({"_id": other.inserted_id}))["revoked"] is False


async def test_widget_settings_jwt_only(client, db):
    dev = await register(client)
    assert (await client.patch("/api/widget/settings", json={"widget_private": True},
                               headers=device(dev["token"]))).status_code in (401, 403)
    assert (await client.get("/api/widget/settings", headers=device(dev["token"]))).status_code in (401, 403)

    res = await client.patch("/api/widget/settings", json={"widget_private": True}, headers=JWT)
    assert res.json() == {"widget_private": True}
    assert (await client.get("/api/widget/settings", headers=JWT)).json() == {"widget_private": True}
    assert (await db.users.find_one({"_id": ObjectId(USER_ID)}))["widget_private"] is True


def _uses_current_user(dep: Dependant) -> bool:
    return any(d.call is get_current_user or _uses_current_user(d) for d in dep.dependencies)


async def test_device_token_rejected_on_every_other_authed_route(client, db):
    dev = await register(client)
    checked = 0
    for route in app.routes:
        if not isinstance(route, APIRoute) or not _uses_current_user(route.dependant):
            continue
        path = route.path_format
        for method in route.methods - {"HEAD", "OPTIONS"}:
            if (method, path) in WIDGET_ROUTES:
                continue
            url = path
            for name in route.param_convertors:
                url = url.replace("{" + name + "}", "a" * 24)
            res = await client.request(method, url, headers=device(dev["token"]))
            assert res.status_code in (401, 403), f"{method} {path} -> {res.status_code}"
            checked += 1
    assert checked > 50  # sanity: the walk actually found the app's authed routes


async def test_update_fcm_token(client, db):
    dev = await register(client)
    res = await client.patch(f"/api/devices/{dev['id']}", json={"fcm_token": "fcm-2"}, headers=JWT)
    assert res.status_code == 200
    assert (await db.devices.find_one({"_id": ObjectId(dev["id"])}))["fcm_token"] == "fcm-2"

    await client.delete(f"/api/devices/{dev['id']}", headers=JWT)
    res = await client.patch(f"/api/devices/{dev['id']}", json={"fcm_token": "fcm-3"}, headers=JWT)
    assert res.status_code == 404  # revoked devices can't be revived with a new push token
