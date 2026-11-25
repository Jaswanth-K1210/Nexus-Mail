"""
Ask-your-inbox eval on a synthetic mailbox (eval/seed_emails.json, eval/questions.json).

    cd backend && python -m eval.rag_eval                  # MiniLM, LLM from .env / env vars
    python -m eval.rag_eval --embedder bge                 # BAAI/bge-small-en-v1.5
    AI_PROVIDER=ollama OLLAMA_MODEL=llama3.2 python -m eval.rag_eval
    python -m eval.rag_eval --no-llm                       # retrieval metrics only
    python -m eval.compare                                 # side-by-side table + eval/README.md

Runs the real embedder and the production rag_service code against an in-memory MongoDB with the
numpy (exact cosine) backend. Never touches the real database.
Writes eval/results/rag_eval_<embedder>.json and prints a table.
"""

import argparse
import asyncio
import hashlib
import json
import os
import statistics
import time
from datetime import datetime, timezone
from pathlib import Path

os.environ["RAG_VECTOR_BACKEND"] = "numpy"  # must be set before app settings load

from bson import ObjectId  # noqa: E402
from mongomock_motor import AsyncMongoMockClient  # noqa: E402

from app.ai_worker.ai_provider import ai_provider  # noqa: E402
from app.core.config import get_settings  # noqa: E402
from app.services import rag_service  # noqa: E402

HERE = Path(__file__).parent
USER_ID = "eval-user"


def email_id(key: str) -> str:
    """Realistic 24-hex ids (what the LLM must copy in production), stable across runs."""
    return hashlib.md5(key.encode()).hexdigest()[:24]


def ratio(hits: int, total: int) -> float | None:
    return round(hits / total, 3) if total else None


def score_analysis(rows: list[dict], app_threshold: float) -> dict:
    """Top-1 cosine per question, answerable vs unanswerable, and the best refusal threshold."""
    answerable = [r for r in rows if r["answerable"]]
    unanswerable = [r for r in rows if not r["answerable"]]
    a_scores = [r["top_score"] for r in answerable]
    u_scores = [r["top_score"] for r in unanswerable]
    hit_scores = [r["top_score"] for r in answerable if r["rank"]]

    def dist(xs):
        return {"min": min(xs), "median": round(statistics.median(xs), 4), "max": max(xs)}

    def at(t):
        """Refuse when top-1 < t. Hit rate counts answerable questions that are hits and not refused."""
        return {
            "value": t,
            "threshold_only_refusal_accuracy": ratio(sum(s < t for s in u_scores), len(u_scores)),
            "hit_rate_at_5_kept": ratio(sum(r["top_score"] >= t for r in answerable if r["rank"]), len(answerable)),
        }

    best = min(hit_scores)  # highest threshold that still keeps every retrieval hit
    lo, hi = max(min(a_scores), min(u_scores)), min(max(a_scores), max(u_scores))
    return {
        "top1_scores": {
            "answerable": {r["id"]: r["top_score"] for r in answerable},
            "unanswerable": {r["id"]: r["top_score"] for r in unanswerable},
        },
        "distribution": {"answerable": dist(a_scores), "unanswerable": dist(u_scores)},
        "overlap": {
            "score_range": [lo, hi] if lo <= hi else None,
            "unanswerable_scoring_at_or_above_lowest_answerable": sum(s >= min(a_scores) for s in u_scores),
            "answerable_scoring_at_or_below_highest_unanswerable": sum(s <= max(u_scores) for s in a_scores),
            "gap_lowest_hit_minus_highest_unanswerable": round(best - max(u_scores), 4),
        },
        "best_threshold": {
            "rule": "max refusal accuracy (refuse if top-1 < t) without lowering answerable hit rate at 5",
            **at(best),
        },
        "app_threshold": at(app_threshold),
    }


async def run(use_llm: bool) -> dict:
    emails = json.loads((HERE / "seed_emails.json").read_text())
    questions = json.loads((HERE / "questions.json").read_text())
    db = AsyncMongoMockClient()["rag_eval"]
    for e in emails:
        doc = {
            "_id": ObjectId(email_id(e["key"])), "user_id": USER_ID, "subject": e["subject"],
            "sender_name": e["sender_name"], "sender_email": e["sender_email"], "body_text": e["body"],
            "received_at": datetime.fromisoformat(e["received_at"]),
        }
        await db.emails.insert_one(doc)
        await rag_service.index_email(db, doc)

    key_of = {email_id(e["key"]): e["key"] for e in emails}  # report e01-style keys, not hex ids
    rows = []
    for q in questions:
        gold = {email_id(k) for k in q["answer_keys"]}
        vector = (await rag_service.embed([q["question"]], query=True))[0]
        hits = await rag_service.search(db, USER_ID, vector)
        retrieved = list(dict.fromkeys(h["email_id"] for h in hits))
        rank = next((i + 1 for i, eid in enumerate(retrieved) if eid in gold), None)
        row = {
            "id": q["id"], "answerable": bool(gold), "gold": q["answer_keys"],
            "retrieved": [key_of[eid] for eid in retrieved], "rank": rank,
            "top_score": round(hits[0]["score"], 4) if hits else None,
        }
        if use_llm:
            started = time.perf_counter()
            try:
                result = await rag_service.answer_question(db, USER_ID, q["question"])
                cited = [c["email_id"] for c in result["citations"]]
                row.update(grounded=result["grounded"], cited=[key_of[eid] for eid in cited],
                           cited_correct=bool(cited) and set(cited) <= gold)
            except rag_service.LLMUnavailable as e:
                row.update(grounded=None, error=str(e))
            row["latency_s"] = round(time.perf_counter() - started, 2)
        rows.append(row)
        print(f"  {q['id']} rank={rank} grounded={row.get('grounded')}", flush=True)

    answerable = [r for r in rows if r["answerable"]]
    unanswerable = [r for r in rows if not r["answerable"]]
    metrics = {
        "hit_rate_at_5": ratio(sum(r["rank"] is not None for r in answerable), len(answerable)),
        "mrr_at_5": round(sum(1 / r["rank"] for r in answerable if r["rank"]) / len(answerable), 3),
    }
    if use_llm:
        answered = [r for r in answerable if r["grounded"]]
        metrics.update(
            answer_rate=ratio(len(answered), len(answerable)),
            citation_accuracy=ratio(sum(r["cited_correct"] for r in answered), len(answered)),
            refusal_accuracy=ratio(sum(r["grounded"] is False for r in unanswerable), len(unanswerable)),
            llm_errors=sum("error" in r for r in rows),
        )

    settings = get_settings()
    return {
        "generated_at": datetime.now(timezone.utc).isoformat(timespec="seconds"),
        "dataset": {"emails": len(emails), "questions": len(questions),
                    "answerable": len(answerable), "unanswerable": len(unanswerable)},
        "config": {
            "embedding_model": rag_service._embedder.model_name,
            "query_prefix": rag_service._embedder.query_prefix,
            "vector_backend": "numpy exact cosine",
            "top_k_chunks": rag_service.TOP_K,
            "min_score": settings.rag_min_score,
            "llm": f"{settings.ai_provider}/{ai_provider._get_model(settings.ai_provider)}" if use_llm else None,
        },
        "definitions": {
            "hit_rate_at_5": "answerable questions with a correct email among the top-5 retrieved chunks",
            "mrr_at_5": "mean of 1/rank of the first correct email (retrieved emails in chunk order), 0 if absent",
            "answer_rate": "answerable questions that got a grounded answer",
            "citation_accuracy": "grounded answers whose cited ids are all correct ones",
            "refusal_accuracy": "unanswerable questions that returned grounded=false",
        },
        "metrics": metrics,
        "scores": score_analysis(rows, settings.rag_min_score),
        "per_question": rows,
    }


def main() -> None:
    parser = argparse.ArgumentParser()
    parser.add_argument("--embedder", choices=sorted(rag_service.EMBEDDERS), default="minilm")
    parser.add_argument("--no-llm", action="store_true", help="retrieval metrics only")
    args = parser.parse_args()

    rag_service._embedder = rag_service.EMBEDDERS[args.embedder]
    report = asyncio.run(run(use_llm=not args.no_llm))
    out = HERE / "results" / f"rag_eval_{args.embedder}.json"
    out.parent.mkdir(exist_ok=True)
    out.write_text(json.dumps(report, indent=2) + "\n")

    print(f"\n{'metric':<20}{'value':>8}")
    print("-" * 28)
    for name, value in report["metrics"].items():
        print(f"{name:<20}{'n/a' if value is None else value:>8}")
    scores = report["scores"]
    print(f"\n{'top-1 cosine':<14}{'min':>8}{'median':>8}{'max':>8}")
    for group, d in scores["distribution"].items():
        print(f"{group:<14}{d['min']:>8}{d['median']:>8}{d['max']:>8}")
    print(f"overlap: {scores['overlap']}")
    print(f"best threshold: {scores['best_threshold']}")
    print(f"app threshold:  {scores['app_threshold']}")
    print(f"\nconfig: {report['config']}\nwrote {out}")


if __name__ == "__main__":
    main()
