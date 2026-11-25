"""Nexus Mail — POST /api/ask: answer a question from the current user's own emails."""

import time
from datetime import datetime
from typing import Annotated

import structlog
from fastapi import APIRouter, Depends, HTTPException, Request, status
from pydantic import BaseModel, StringConstraints

from app.core.database import get_database
from app.core.rate_limit import limiter
from app.routes.middleware import get_current_user
from app.services import rag_service

logger = structlog.get_logger(__name__)

router = APIRouter(tags=["Ask"])


class AskRequest(BaseModel):
    question: Annotated[str, StringConstraints(strip_whitespace=True, min_length=3, max_length=500)]


class Citation(BaseModel):
    email_id: str
    subject: str
    sender: str
    date: datetime | None
    snippet: str


class AskResponse(BaseModel):
    answer: str
    citations: list[Citation]
    grounded: bool


@router.post("/ask", response_model=AskResponse)
@limiter.limit("10/minute")
async def ask_inbox(request: Request, body: AskRequest, user: dict = Depends(get_current_user)):
    started = time.perf_counter()
    # Never log the question or any email text: lengths, scores and counts only.
    log = logger.bind(user_id=user["user_id"], question_len=len(body.question))
    try:
        result = await rag_service.answer_question(get_database(), user["user_id"], body.question)
    except rag_service.EmbeddingUnavailable as e:
        log.error("ask_inbox_unavailable", stage="embedding", error=str(e))
        raise HTTPException(status.HTTP_503_SERVICE_UNAVAILABLE, "Inbox search is temporarily unavailable. Please try again shortly.")
    except rag_service.LLMUnavailable as e:
        log.error("ask_inbox_unavailable", stage="llm", error=str(e))
        raise HTTPException(status.HTTP_503_SERVICE_UNAVAILABLE, "The answer service is temporarily unavailable. Please try again shortly.")

    log.info(
        "ask_inbox",
        top_score=round(result["top_score"], 4),
        citations=len(result["citations"]),
        grounded=result["grounded"],
        latency_ms=round((time.perf_counter() - started) * 1000),
    )
    return AskResponse(answer=result["answer"], citations=result["citations"], grounded=result["grounded"])
