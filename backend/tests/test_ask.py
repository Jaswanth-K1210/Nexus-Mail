import json
import re
import zlib
from datetime import datetime

import numpy as np
import pytest
from bson import ObjectId
from httpx import ASGITransport, AsyncClient
from mongomock_motor import AsyncMongoMockClient
from structlog.testing import capture_logs

from app.core.rate_limit import limiter
from app.main import app
from app.routes import ask_routes
from app.routes.middleware import get_current_user
from app.services import rag_service

USER_A, USER_B = str(ObjectId()), str(ObjectId())
A_FLIGHT, A_RENT, B_FLIGHT = str(ObjectId()), str(ObjectId()), str(ObjectId())
QUESTION = "What time does my flight to New York depart?"


class FakeEmbedder:
    """Hashed bag of words: texts sharing words get high cosine, unrelated texts get ~0."""

    model_name, query_prefix = "fake", ""

    def embed(self, texts):
        out = np.zeros((len(texts), rag_service.DIMENSIONS), dtype=np.float32)
        for i, text in enumerate(texts):
            for word in re.findall(r"[a-z0-9]+", text.lower()):
                out[i, zlib.crc32(word.encode()) % rag_service.DIMENSIONS] += 1
        return out / np.maximum(np.linalg.norm(out, axis=1, keepdims=True), 1e-9)


class BrokenEmbedder:
    model_name, query_prefix = "broken", ""

    def embed(self, texts):
        raise RuntimeError("model file missing")


def email(_id, user_id, subject, body, sender="Airline <noreply@air.example>"):
    name, addr = sender.split(" <")
    return {"_id": ObjectId(_id), "user_id": user_id, "subject": subject, "sender_name": name,
            "sender_email": addr.rstrip(">"), "body_text": body, "received_at": datetime(2026, 11, 20, 9, 0)}


class LLM:
    """Stands in for ai_provider.complete; records every prompt it is sent."""

    def __init__(self, reply=None, error=None):
        self.reply, self.error, self.prompts = reply, error, []

    async def __call__(self, **kwargs):
        self.prompts.append(kwargs["user_prompt"])
        if self.error:
            raise self.error
        return json.dumps(self.reply) if isinstance(self.reply, dict) else self.reply


@pytest.fixture
async def db(monkeypatch):
    monkeypatch.setattr(rag_service, "_embedder", FakeEmbedder())
    monkeypatch.setattr(rag_service, "use_atlas", lambda: False)
    db = AsyncMongoMockClient()["nexus_test"]
    for doc in [
        email(A_FLIGHT, USER_A, "Flight confirmation FA482",
              "Your flight to New York departs at 7:05am from SFO. Seat 14C. Confirmation ABX93K. " * 3),
        email(A_RENT, USER_A, "Lease renewal", "Your rent goes up to $2,520 from February 1. Please sign by Dec 20.",
              sender="Elena Rossi <elena@mail.example>"),
        email(B_FLIGHT, USER_B, "Flight confirmation ZZ999",
              "Your flight to New York departs at 9:00pm from Boston. Seat 2A. Secret code BRAVO-SECRET."),
    ]:
        await db.emails.insert_one(doc)
        await rag_service.index_email(db, doc)
    return db


@pytest.fixture
async def client(db, monkeypatch):
    monkeypatch.setattr(ask_routes, "get_database", lambda: db)
    limiter.reset()
    app.dependency_overrides[get_current_user] = lambda: {"user_id": USER_A, "email": "a@test"}
    async with AsyncClient(transport=ASGITransport(app=app), base_url="http://test") as ac:
        yield ac
    app.dependency_overrides.clear()


def use_llm(monkeypatch, llm):
    monkeypatch.setattr(rag_service.ai_provider, "complete", llm)
    return llm


async def test_grounded_answer_with_citation(client, monkeypatch):
    use_llm(monkeypatch, LLM({"found": True, "answer": "It departs at 7:05am.", "cited_email_ids": [A_FLIGHT]}))
    res = await client.post("/api/ask", json={"question": QUESTION})
    assert res.status_code == 200
    data = res.json()
    assert data["grounded"] is True and data["answer"] == "It departs at 7:05am."
    [cite] = data["citations"]
    assert cite["email_id"] == A_FLIGHT
    assert cite["subject"] == "Flight confirmation FA482"
    assert cite["sender"] == "Airline <noreply@air.example>"
    assert cite["date"].startswith("2026-11-20")
    assert cite["snippet"].startswith("Your flight to New York")


async def test_user_never_sees_another_users_emails(client, db, monkeypatch):
    # User B's email is a near-identical match, and the LLM tries to cite it anyway.
    llm = use_llm(monkeypatch, LLM({"found": True, "answer": "9:00pm", "cited_email_ids": [B_FLIGHT]}))
    res = await client.post("/api/ask", json={"question": "flight to New York from Boston seat 2A secret code"})

    assert res.json()["grounded"] is False and res.json()["citations"] == []
    assert B_FLIGHT not in llm.prompts[0] and "BRAVO-SECRET" not in llm.prompts[0]

    hits = await rag_service.search(db, USER_A, rag_service._embedder.embed(["BRAVO-SECRET Boston"])[0], k=50)
    assert hits and {h["email_id"] for h in hits} <= {A_FLIGHT, A_RENT}
    assert {h["user_id"] for h in hits} == {USER_A}

    vs = rag_service.atlas_pipeline(USER_A, [0.0] * rag_service.DIMENSIONS, 5)[0]["$vectorSearch"]
    assert vs["filter"] == {"user_id": USER_A}


async def test_low_similarity_refuses_without_calling_llm(client, monkeypatch):
    llm = use_llm(monkeypatch, LLM(error=AssertionError("LLM must not be called")))
    res = await client.post("/api/ask", json={"question": "quantum chromodynamics lecture notes"})
    assert res.status_code == 200
    assert res.json() == {"answer": rag_service.NOT_FOUND, "citations": [], "grounded": False}
    assert llm.prompts == []


@pytest.mark.parametrize("reply", [
    {"found": False, "answer": "Not in the emails.", "cited_email_ids": []},
    {"found": True, "answer": "7:05am", "cited_email_ids": []},
    {"found": True, "answer": "7:05am"},
    "not json at all",
])
async def test_refuses_when_llm_cites_nothing(client, monkeypatch, reply):
    use_llm(monkeypatch, LLM(reply))
    data = (await client.post("/api/ask", json={"question": QUESTION})).json()
    assert data == {"answer": rag_service.NOT_FOUND, "citations": [], "grounded": False}


async def test_citations_outside_retrieved_set_are_dropped(client, monkeypatch):
    fake = str(ObjectId())
    use_llm(monkeypatch, LLM({"found": True, "answer": "7:05am", "cited_email_ids": [fake, A_FLIGHT, A_FLIGHT, 42]}))
    data = (await client.post("/api/ask", json={"question": QUESTION})).json()
    assert data["grounded"] is True
    assert [c["email_id"] for c in data["citations"]] == [A_FLIGHT]

    use_llm(monkeypatch, LLM({"found": True, "answer": "7:05am", "cited_email_ids": [fake]}))
    data = (await client.post("/api/ask", json={"question": QUESTION})).json()
    assert data["grounded"] is False and data["citations"] == []


async def test_embedder_failure_is_clean_503(client, monkeypatch):
    monkeypatch.setattr(rag_service, "_embedder", BrokenEmbedder())
    res = await client.post("/api/ask", json={"question": QUESTION})
    assert res.status_code == 503
    assert res.json() == {"detail": "Inbox search is temporarily unavailable. Please try again shortly."}


async def test_llm_failure_is_clean_503(client, monkeypatch):
    use_llm(monkeypatch, LLM(error=RuntimeError("503 all providers down")))
    res = await client.post("/api/ask", json={"question": QUESTION})
    assert res.status_code == 503
    assert res.json() == {"detail": "The answer service is temporarily unavailable. Please try again shortly."}


@pytest.mark.parametrize("question", ["hi", "   hi   ", "x" * 501])
async def test_question_length_validated(client, question):
    assert (await client.post("/api/ask", json={"question": question})).status_code == 422


async def test_requires_auth(db):
    async with AsyncClient(transport=ASGITransport(app=app), base_url="http://test") as ac:
        res = await ac.post("/api/ask", json={"question": QUESTION})
    assert res.status_code in (401, 403)


async def test_rate_limited(client, monkeypatch):
    use_llm(monkeypatch, LLM({"found": False, "answer": "", "cited_email_ids": []}))
    codes = [(await client.post("/api/ask", json={"question": QUESTION})).status_code for _ in range(11)]
    assert codes[:10] == [200] * 10 and codes[10] == 429


async def test_logs_metrics_but_never_question_or_email_text(client, monkeypatch):
    use_llm(monkeypatch, LLM({"found": True, "answer": "7:05am", "cited_email_ids": [A_FLIGHT]}))
    with capture_logs() as logs:
        await client.post("/api/ask", json={"question": QUESTION})
    [entry] = [e for e in logs if e["event"] == "ask_inbox"]
    assert entry["question_len"] == len(QUESTION) and entry["citations"] == 1 and entry["grounded"] is True
    assert entry["top_score"] > 0 and isinstance(entry["latency_ms"], int)
    dumped = json.dumps(logs, default=str)
    assert "New York" not in dumped and "7:05" not in dumped and "ABX93K" not in dumped


async def test_query_prefix_only_applies_to_questions(db, monkeypatch):
    seen = []

    class Recording(FakeEmbedder):
        query_prefix = "QUERY: "

        def embed(self, texts):
            seen.extend(texts)
            return super().embed(texts)

    monkeypatch.setattr(rag_service, "_embedder", Recording())
    await rag_service.index_email(db, await db.emails.find_one({"_id": ObjectId(A_RENT)}))
    assert seen and not any(t.startswith("QUERY: ") for t in seen)
    seen.clear()
    monkeypatch.setattr(rag_service.ai_provider, "complete", LLM({"found": False}))
    await rag_service.answer_question(db, USER_A, QUESTION)
    assert seen == ["QUERY: " + QUESTION]


def test_long_bodies_are_chunked_with_overlap():
    words = [f"w{i}" for i in range(400)]
    chunks = rag_service.build_chunks({"body_text": " ".join(words)})
    assert len(chunks) == 3
    assert all(len(c.split()) <= rag_service.CHUNK_WORDS for c in chunks)
    assert chunks[1].split()[0] == f"w{rag_service.CHUNK_WORDS - rag_service.CHUNK_OVERLAP}"
    assert chunks[-1].split()[-1] == "w399"
    assert rag_service.build_chunks({"body_text": "short note here"}) == ["short note here"]


async def test_reindex_replaces_old_chunks(db):
    doc = await db.emails.find_one({"_id": ObjectId(A_RENT)})
    await rag_service.index_email(db, doc)
    assert await db.email_chunks.count_documents({"email_id": A_RENT}) == 1
