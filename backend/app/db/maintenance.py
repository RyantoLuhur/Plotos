"""Periodic data-retention cleanup (OPT-023).

Removes expired cache rows so the SQLite/Postgres tables stay bounded. Called
from the FastAPI lifespan on startup and then on a slow background interval.
"""

from __future__ import annotations

import asyncio
import logging
from datetime import datetime, timezone

from sqlalchemy import delete, or_

from app.db.base import SessionLocal
from app.db.models import RequirementExtractionCache, SerpApiCache

logger = logging.getLogger(__name__)

_PURGE_INTERVAL_SECONDS = 6 * 60 * 60


def purge_expired() -> int:
    """Delete expired SerpApi / requirement-extraction cache rows."""
    now = datetime.now(timezone.utc)
    removed = 0
    with SessionLocal() as db:
        for model in (SerpApiCache, RequirementExtractionCache):
            try:
                result = db.execute(
                    delete(model).where(
                        or_(model.expires_at.is_(None), model.expires_at < now)
                    )
                )
                removed += int(result.rowcount or 0)
            except Exception as exc:  # noqa: BLE001 - retention is best-effort
                logger.warning("Retention purge failed for %s: %s", model.__name__, exc)
        db.commit()
    if removed:
        logger.info("Retention purge removed %s expired cache row(s)", removed)
    return removed


async def purge_periodically(stop: asyncio.Event | None = None) -> None:
    """Run :func:`purge_expired` every few hours until ``stop`` is set."""
    while True:
        try:
            await asyncio.to_thread(purge_expired)
        except Exception as exc:  # noqa: BLE001
            logger.warning("Background retention purge error: %s", exc)
        try:
            if stop is None:
                await asyncio.sleep(_PURGE_INTERVAL_SECONDS)
            else:
                await asyncio.wait_for(stop.wait(), timeout=_PURGE_INTERVAL_SECONDS)
                if stop.is_set():
                    return
        except asyncio.TimeoutError:
            continue
        except asyncio.CancelledError:
            return
