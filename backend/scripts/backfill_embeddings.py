"""
Embed emails that were stored before "Ask your inbox" existed (or whose embed failed at ingest).

    cd backend && python -m scripts.backfill_embeddings [--user USER_ID] [--reindex]

On Atlas it also creates the vector index from scripts/atlas_vector_index.json if it is missing.
"""

import argparse
import asyncio
import json
from pathlib import Path

from pymongo.errors import OperationFailure
from pymongo.operations import SearchIndexModel

from app.core.database import close_mongo_connection, connect_to_mongo, get_database
from app.services.rag_service import ATLAS_INDEX, index_email, use_atlas

INDEX_FILE = Path(__file__).with_name("atlas_vector_index.json")


async def ensure_atlas_index(db) -> None:
    existing = [i["name"] async for i in db.email_chunks.list_search_indexes()]
    if ATLAS_INDEX in existing:
        return
    spec = json.loads(INDEX_FILE.read_text())
    await db.email_chunks.create_search_index(SearchIndexModel(spec["definition"], name=spec["name"], type=spec["type"]))
    print(f"Created Atlas vector index '{ATLAS_INDEX}' (takes a minute to become queryable).")


async def main(user_id: str | None, reindex: bool) -> None:
    await connect_to_mongo()
    db = get_database()
    try:
        if use_atlas():
            try:
                await ensure_atlas_index(db)
            except OperationFailure as e:
                print(f"Could not create the Atlas index automatically ({e}). Create it by hand: see README.")

        query = {"user_id": user_id} if user_id else {}
        done = set() if reindex else set(await db.email_chunks.distinct("email_id", query))
        projection = {"user_id": 1, "subject": 1, "sender_name": 1, "sender_email": 1,
                      "body_text": 1, "body_html": 1, "snippet": 1, "received_at": 1}
        embedded = failed = 0
        async for email in db.emails.find(query, projection):
            if str(email["_id"]) in done:
                continue
            try:
                await index_email(db, email)
                embedded += 1
            except Exception as e:
                failed += 1
                print(f"failed {email['_id']}: {type(e).__name__}")
            if embedded and embedded % 100 == 0:
                print(f"{embedded} emails embedded...")
        print(f"Done: {embedded} emails embedded, {len(done)} already had vectors, {failed} failed.")
    finally:
        await close_mongo_connection()


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("--user", help="only this user_id")
    parser.add_argument("--reindex", action="store_true", help="re-embed emails that already have vectors")
    args = parser.parse_args()
    asyncio.run(main(args.user, args.reindex))
