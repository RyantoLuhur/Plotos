"""Anonymous per-user capability tokens and resource ownership checks."""

from __future__ import annotations

import hashlib
import secrets

from sqlalchemy import select

from app.db.base import SessionLocal
from app.db.models import AnalysisRun, ExploreRun, JobMatch, Roadmap, User


def create_access_token() -> tuple[str, str]:
    token = secrets.token_urlsafe(32)
    return token, hashlib.sha256(token.encode("utf-8")).hexdigest()


def token_digest(token: str) -> str:
    return hashlib.sha256(token.encode("utf-8")).hexdigest()


def resolve_user_id(token: str) -> str | None:
    with SessionLocal() as db:
        return db.scalar(
            select(User.id).where(User.auth_token_hash == token_digest(token))
        )


def owns_user(user_id: str, owner_id: str) -> bool:
    return user_id == owner_id


def owns_run(run_id: str, user_id: str) -> bool:
    with SessionLocal() as db:
        return db.scalar(
            select(AnalysisRun.id).where(
                AnalysisRun.id == run_id, AnalysisRun.user_id == user_id
            )
        ) is not None


def owns_job(job_id: str, user_id: str) -> bool:
    with SessionLocal() as db:
        return db.scalar(
            select(JobMatch.id).where(
                JobMatch.job_id == job_id, JobMatch.user_id == user_id
            )
        ) is not None


def owns_roadmap(roadmap_id: str, user_id: str) -> bool:
    with SessionLocal() as db:
        return db.scalar(
            select(Roadmap.id).where(
                Roadmap.id == roadmap_id, Roadmap.user_id == user_id
            )
        ) is not None


def owns_explore(
    explore_id: str,
    *,
    token: str | None = None,
    user_id: str | None = None,
) -> bool:
    """Return True if ``token`` matches the ExploreRun capability hash or ``user_id`` owns it."""
    if not token and not user_id:
        return False
    with SessionLocal() as db:
        row = db.execute(
            select(ExploreRun.owner_token_hash, ExploreRun.user_id).where(
                ExploreRun.id == explore_id
            )
        ).first()
        if row is None:
            return False
        owner_token_hash, owner_user_id = row
        if token and owner_token_hash and owner_token_hash == token_digest(token):
            return True
        if user_id and owner_user_id and owner_user_id == user_id:
            return True
        return False
