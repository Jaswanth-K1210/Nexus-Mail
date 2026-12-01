"""
Nexus Mail — Gmail Routes
Email sync, status, and email listing endpoints.
"""

from fastapi import APIRouter, Depends, HTTPException, status, Request
from app.routes.middleware import get_current_user
from app.services.gmail_service import GmailService
from app.ai_worker.pipeline import ProcessingPipeline
from app.core.rate_limit import limiter
import structlog

logger = structlog.get_logger(__name__)

router = APIRouter(prefix="/gmail", tags=["Gmail"])


def _oid(value: str):
    """Parse a Mongo ObjectId from a path param; a malformed id is a 404, not a 500."""
    from bson import ObjectId
    from bson.errors import InvalidId
    try:
        return ObjectId(value)
    except (InvalidId, TypeError):
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Email not found")
gmail_service = GmailService()
pipeline = ProcessingPipeline()


@router.get("/status")
@limiter.limit("60/minute")
async def gmail_status(request: Request, user: dict = Depends(get_current_user)):
    """
    Get Gmail sync status + pending meeting alerts.
    Per v3.1 spec section 7.1 — extension polls this every 60 seconds.
    """
    try:
        result = await gmail_service.get_sync_status(user["user_id"])
        return result
    except Exception as e:
        logger.error("Failed to get Gmail status", user_id=user["user_id"], error=str(e))
        raise HTTPException(
            status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
            detail="Failed to retrieve Gmail status. Please try again later.",
        )


@router.post("/sync")
@limiter.limit("5/minute")
async def sync_gmail(request: Request, user: dict = Depends(get_current_user)):
    """Trigger a Gmail sync for the current user."""
    try:
        result = await gmail_service.sync_emails(user["user_id"])
        return result
    except ValueError as e:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail=str(e),
        )
    except Exception as e:
        logger.error("Gmail sync failed", user_id=user["user_id"], error=str(e))
        raise HTTPException(
            status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
            detail="Failed to sync emails. Please try again later.",
        )


@router.post("/process")
# The frontend calls /process repeatedly (10 emails per pass) until the queue is
# empty. At 5/minute the sixth pass got a 429 and the UI told users to reconnect
# Google. 30/minute leaves room for a full 300-email backfill.
@limiter.limit("30/minute")
async def process_emails(request: Request, user: dict = Depends(get_current_user)):
    """
    Process unprocessed emails through the AI pipeline.
    Runs all 6 tasks on each unprocessed email.
    """
    try:
        result = await pipeline.process_unprocessed_emails(user["user_id"])
        return result
    except Exception as e:
        logger.error("AI processing failed", user_id=user["user_id"], error=str(e))
        raise HTTPException(
            status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
            detail="Failed to process emails through AI. Please try again later.",
        )


@router.post("/reprocess")
@limiter.limit("2/minute")
async def reprocess_emails(request: Request, user: dict = Depends(get_current_user)):
    """
    Reset recent emails to unprocessed and run the AI pipeline again.
    Used when a user changes their role/context to reclassify their inbox.
    """
    from app.core.database import get_database
    db = get_database()
    
    try:
        # Reset the 50 most recent emails
        cursor = db.emails.find({"user_id": user["user_id"]}).sort("received_at", -1).limit(50)
        email_ids = [doc["_id"] async for doc in cursor]

        if hasattr(db.emails, "update_many"):
            if email_ids:
                await db.emails.update_many(
                    {"_id": {"$in": email_ids}},
                    {"$set": {"is_processed": False}}
                )
        
        # Process them with the new context
        result = await pipeline.process_unprocessed_emails(user["user_id"], limit=50)
        return {"status": "reprocessed", "count": len(email_ids), "result": result}
    except Exception as e:
        logger.error("Reprocessing failed", user_id=user["user_id"], error=str(e))
        raise HTTPException(
            status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
            detail="Failed to reprocess emails. Please try again later.",
        )


@router.get("/emails")
async def list_emails(
    category: str | None = None,
    limit: int = 100,
    skip: int = 0,
    user: dict = Depends(get_current_user),
):
    """
    List processed emails with optional category filter.
    Returns AI-enriched email data.
    """
    from app.core.database import get_database
    db = get_database()

    limit = max(1, min(limit, 200))
    skip = max(0, skip)
    query = {"user_id": user["user_id"], "is_processed": True, "archived": {"$ne": True}}
    if category:
        query["category"] = category

    cursor = db.emails.find(
        query,
        {
            "body_text": 0,
            "body_html": 0,
        },
    ).sort("received_at", -1).skip(skip).limit(limit)

    emails = []
    async for email in cursor:
        email["_id"] = str(email["_id"])
        emails.append(email)

    total = await db.emails.count_documents(query)

    return {"emails": emails, "total": total, "limit": limit, "skip": skip}


@router.get("/emails/{email_id}")
async def get_email(email_id: str, user: dict = Depends(get_current_user)):
    """Get a single email with full details. Marks it as read in DB and Gmail."""
    from bson import ObjectId
    from app.core.database import get_database

    db = get_database()

    email = await db.emails.find_one({
        "_id": _oid(email_id),
        "user_id": user["user_id"],
    })

    if not email:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="Email not found",
        )

    # Mark as read on Gmail + DB when the user opens the email
    if not email.get("is_read"):
        await db.emails.update_one(
            {"_id": ObjectId(email_id)},
            {"$set": {"is_read": True}},
        )
        email["is_read"] = True

        # Mark as read on Gmail directly (remove UNREAD label)
        gmail_id = email.get("gmail_id")
        if gmail_id:
            try:
                gmail_svc = GmailService()
                await gmail_svc.mark_as_read_on_gmail(user["user_id"], gmail_id)
            except Exception as e:
                logger.warning("Gmail mark-as-read failed on open", gmail_id=gmail_id, error=str(e))

    email["_id"] = str(email["_id"])
    return email


@router.post("/emails/{email_id}/archive")
async def archive_email(email_id: str, user: dict = Depends(get_current_user)):
    """Archive an email: hide it in Nexus and remove the INBOX label in Gmail."""
    from app.core.database import get_database

    db = get_database()
    email = await db.emails.find_one(
        {"_id": _oid(email_id), "user_id": user["user_id"]}, {"gmail_id": 1}
    )
    if not email:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Email not found")

    await db.emails.update_one({"_id": email["_id"]}, {"$set": {"archived": True}})

    gmail_archived = False
    if email.get("gmail_id"):
        gmail_archived = await gmail_service.archive_on_gmail(user["user_id"], email["gmail_id"])

    return {"status": "archived", "gmail_archived": gmail_archived}


@router.put("/emails/{email_id}/category")
async def update_email_category(email_id: str, body: dict, user: dict = Depends(get_current_user)):
    """Manually reclassify an email's category."""
    from app.core.database import get_database

    db = get_database()

    valid_categories = {
        "important", "requires_response", "meeting_invitation",
        "newsletter", "promotional", "social", "transactional", "spam",
    }
    # Role-specific categories (e.g. "exam_notice" for students) are valid too;
    # the UI shows them, so rejecting them made "Not this category?" fail.
    from app.ai_worker.role_categories import ROLE_DEFINITIONS, get_role_categories
    for role_key in ROLE_DEFINITIONS:
        valid_categories.update(get_role_categories(role_key))
    new_category = (body.get("category") or "").strip()
    if new_category not in valid_categories:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Invalid category.",
        )

    result = await db.emails.update_one(
        {"_id": _oid(email_id), "user_id": user["user_id"]},
        {"$set": {"category": new_category, "category_overridden": True}},
    )

    if result.matched_count == 0:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="Email not found",
        )

    return {"status": "updated", "category": new_category}


@router.get("/threads/{thread_id}")
async def get_thread(thread_id: str, user: dict = Depends(get_current_user)):
    """Get all emails in a thread, ordered oldest to newest."""
    from app.core.database import get_database

    db = get_database()

    cursor = db.emails.find(
        {"user_id": user["user_id"], "thread_id": thread_id},
        {"body_html": 0},
    ).sort("received_at", 1)

    messages = []
    async for msg in cursor:
        msg["_id"] = str(msg["_id"])
        messages.append(msg)

    if not messages:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="Thread not found",
        )

    return {"thread_id": thread_id, "messages": messages, "count": len(messages)}
