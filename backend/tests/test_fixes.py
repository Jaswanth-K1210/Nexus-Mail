"""Regression tests for the Gmail sync and Google auth fixes (docs/AGENT_TASKS.md, Prompt 1)."""
from datetime import datetime, timedelta, timezone
from unittest.mock import AsyncMock, MagicMock, patch

import pytest

from app.core.config import get_settings
from app.core.security import encrypt_token
from app.services.auth_service import AuthService
from app.services.gmail_service import GmailService


def _msg(headers, internal_ms="1764500000000", labels=None):
    return {
        "id": "abc",
        "threadId": "t1",
        "internalDate": internal_ms,
        "labelIds": labels if labels is not None else ["INBOX"],
        "payload": {"mimeType": "text/plain", "headers": headers, "body": {"data": ""}},
    }


def test_missing_date_header_falls_back_to_internal_date():
    doc = GmailService()._parse_gmail_message(_msg([{"name": "From", "value": "A <a@x.com>"}]), "u1")
    assert doc["received_at"] == datetime(2025, 11, 30, 10, 53, 20, tzinfo=timezone.utc)


def test_unparseable_date_header_falls_back_to_internal_date():
    doc = GmailService()._parse_gmail_message(_msg([{"name": "Date", "value": "garbage"}]), "u1")
    assert doc["received_at"] == datetime(2025, 11, 30, 10, 53, 20, tzinfo=timezone.utc)


def test_valid_date_header_is_timezone_aware_utc_comparable():
    doc = GmailService()._parse_gmail_message(
        _msg([{"name": "Date", "value": "Mon, 1 Dec 2025 09:30:00 +0530"}]), "u1"
    )
    assert doc["received_at"].tzinfo is not None
    assert doc["received_at"] == datetime(2025, 12, 1, 4, 0, tzinfo=timezone.utc)


def test_is_read_follows_unread_label():
    assert GmailService()._parse_gmail_message(_msg([]), "u1")["is_read"] is True
    unread = _msg([], labels=["INBOX", "UNREAD"])
    assert GmailService()._parse_gmail_message(unread, "u1")["is_read"] is False


def test_scopes_include_modify_for_mark_as_read():
    assert "https://www.googleapis.com/auth/gmail.modify" in get_settings().google_oauth_scopes


@pytest.mark.asyncio
async def test_credentials_get_expiry_so_they_refresh():
    expired_at = datetime.now(timezone.utc).replace(tzinfo=None) - timedelta(minutes=5)
    token_doc = {
        "user_id": "u1",
        "access_token": encrypt_token("old-access"),
        "refresh_token": encrypt_token("refresh"),
        "token_expiry": expired_at,
        "token_scopes": [],
    }
    db = MagicMock()
    db.google_tokens.find_one = AsyncMock(return_value=token_doc)
    db.google_tokens.update_one = AsyncMock()
    with patch("app.services.auth_service.get_database", return_value=db), \
         patch("google.oauth2.credentials.Credentials.refresh") as refresh:
        creds = await AuthService().get_user_credentials("u1")
    assert creds.expiry == expired_at
    refresh.assert_called_once()


@pytest.mark.asyncio
async def test_missing_refresh_token_is_none_not_a_crash():
    token_doc = {
        "user_id": "u1",
        "access_token": encrypt_token("access"),
        "token_expiry": datetime.now(timezone.utc).replace(tzinfo=None) + timedelta(hours=1),
        "token_scopes": [],
    }
    db = MagicMock()
    db.google_tokens.find_one = AsyncMock(return_value=token_doc)
    with patch("app.services.auth_service.get_database", return_value=db):
        creds = await AuthService().get_user_credentials("u1")
    assert creds.refresh_token is None


# ─── Prompt 3: API hardening ────────────────────────────────────────────────

@pytest.mark.asyncio
async def test_webhook_requires_token_when_configured(monkeypatch):
    from httpx import ASGITransport, AsyncClient
    from app.main import app

    monkeypatch.setattr(get_settings(), "gmail_webhook_token", "s3cret")
    async with AsyncClient(transport=ASGITransport(app=app), base_url="http://test") as ac:
        assert (await ac.post("/api/webhooks/gmail", json={"message": {}})).status_code == 403
        assert (await ac.post("/api/webhooks/gmail?token=wrong", json={"message": {}})).status_code == 403
        assert (await ac.post("/api/webhooks/gmail?token=s3cret", json={"message": {}})).status_code == 200


@pytest.mark.asyncio
@pytest.mark.parametrize("action_id,status_", [("x.$set", "done"), ("abc_1", "bogus")])
async def test_timeline_resolve_rejects_bad_input(action_id, status_):
    from httpx import ASGITransport, AsyncClient
    from app.main import app
    from app.routes.middleware import get_current_user

    app.dependency_overrides[get_current_user] = lambda: {"user_id": "u1", "email": "a@x.com"}
    try:
        async with AsyncClient(transport=ASGITransport(app=app), base_url="http://test") as ac:
            r = await ac.post("/api/assistant/timeline/resolve", json={"action_id": action_id, "status": status_})
        assert r.status_code == 400
    finally:
        app.dependency_overrides.clear()
