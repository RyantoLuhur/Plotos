from collections.abc import Generator
from typing import Any
from pathlib import Path

from sqlalchemy import create_engine, event, inspect, text
from sqlalchemy.orm import DeclarativeBase, Session, sessionmaker

from app.core.config import get_settings


class Base(DeclarativeBase):
    pass


def _normalize_database_url(url: str) -> str:
    cleaned = url.strip()
    if cleaned.startswith("postgres://"):
        return "postgresql+psycopg://" + cleaned[len("postgres://") :]
    if cleaned.startswith("postgresql://"):
        return "postgresql+psycopg://" + cleaned[len("postgresql://") :]
    return cleaned


settings = get_settings()
_database_url = _normalize_database_url(settings.database_url)

_connect_args: dict[str, Any] = (
    {"check_same_thread": False, "timeout": 30} if settings.is_sqlite else {}
)

engine = create_engine(
    _database_url,
    connect_args=_connect_args,
    pool_pre_ping=True,
)

if settings.is_sqlite:
    @event.listens_for(engine, "connect")
    def _configure_sqlite(dbapi_connection: Any, _connection_record: Any) -> None:
        cursor = dbapi_connection.cursor()
        cursor.execute("PRAGMA foreign_keys=ON")
        cursor.execute("PRAGMA busy_timeout=30000")
        if not settings.database_url.rstrip("/").endswith(":memory:"):
            cursor.execute("PRAGMA journal_mode=WAL")
        cursor.close()

SessionLocal = sessionmaker(
    bind=engine,
    autoflush=False,
    autocommit=False,
    expire_on_commit=False,
)


def get_db() -> Generator[Session, None, None]:
    db = SessionLocal()
    try:
        yield db
    finally:
        db.close()


# Small additive migrations for the demo SQLite database. create_all() creates
# missing tables but never adds columns to an existing one.
_ADDITIVE_COLUMNS: dict[str, list[tuple[str, str]]] = {
    "users": [
        ("location_preference", "VARCHAR(160)"),
        ("auth_token_hash", "VARCHAR(64)"),
        ("learner_preferences_json", "JSON"),
    ],
    "job_matches": [
        ("saved", "BOOLEAN NOT NULL DEFAULT FALSE"),
        ("application_status", "VARCHAR(24) NOT NULL DEFAULT 'interested'"),
    ],
    "job_listings": [
        ("search_location", "VARCHAR(160)"),
        ("company_logo_url", "VARCHAR(700)"),
        ("details_json", "JSON"),
    ],
    "roadmaps": [
        ("skill_name", "VARCHAR(120)"),
        ("gap_id", "VARCHAR(32)"),
        ("saved", "BOOLEAN NOT NULL DEFAULT TRUE"),
        ("model", "VARCHAR(120)"),
        ("estimate_source", "VARCHAR(32) NOT NULL DEFAULT 'llm_estimate'"),
        ("phase_data", "JSON NOT NULL DEFAULT '[]'"),
        ("capstone_review_json", "JSON"),
        ("learner_context_json", "JSON"),
    ],
    "roadmap_tasks": [
        ("topic", "TEXT NOT NULL DEFAULT ''"),
        ("exercise", "TEXT NOT NULL DEFAULT ''"),
        ("gap_id", "VARCHAR(32)"),
        ("prerequisite_gap_id", "VARCHAR(32)"),
        ("estimate_source", "VARCHAR(32) NOT NULL DEFAULT 'llm_estimate'"),
    ],
    "learning_links": [
        ("source", "VARCHAR(40)"),
        ("duration", "VARCHAR(32)"),
    ],
}


def _ensure_columns() -> None:
    inspector = inspect(engine)
    existing_tables = set(inspector.get_table_names())
    with engine.begin() as connection:
        for table, columns in _ADDITIVE_COLUMNS.items():
            if table not in existing_tables:
                continue
            present = {column["name"] for column in inspector.get_columns(table)}
            for name, definition in columns:
                if name in present:
                    continue
                connection.execute(
                    text(f'ALTER TABLE {table} ADD COLUMN "{name}" {definition}')
                )
        if "roadmaps" in existing_tables:
            saved_true = "saved IS TRUE" if engine.dialect.name == "postgresql" else "saved = 1"
            saved_false = "FALSE" if engine.dialect.name == "postgresql" else "0"
            connection.execute(
                text(
                    "WITH ranked AS ("
                    "SELECT id, ROW_NUMBER() OVER ("
                    "PARTITION BY user_id, job_id, skill_name "
                    "ORDER BY version DESC, updated_at DESC, id DESC"
                    f") AS position FROM roadmaps WHERE {saved_true} AND skill_name IS NOT NULL) "
                    f"UPDATE roadmaps SET saved={saved_false}, "
                    "change_note='Marked as an older duplicate during schema upgrade' "
                    "WHERE id IN (SELECT id FROM ranked WHERE position > 1)"
                )
            )
            connection.execute(
                text(
                    "CREATE INDEX IF NOT EXISTS ix_roadmaps_user_job_skill "
                    "ON roadmaps (user_id, job_id, skill_name)"
                )
            )
            predicate = saved_true
            connection.execute(
                text(
                    "CREATE UNIQUE INDEX IF NOT EXISTS uq_saved_roadmap_user_job_skill "
                    f"ON roadmaps (user_id, job_id, skill_name) WHERE {predicate}"
                )
            )
        if "users" in existing_tables:
            unique_constraints = inspector.get_unique_constraints("users")
            has_token_constraint = any(
                set(item.get("column_names") or []) == {"auth_token_hash"}
                for item in unique_constraints
            )
            index_names = {item["name"] for item in inspector.get_indexes("users")}
            if not has_token_constraint and "uq_users_auth_token_hash" not in index_names:
                connection.execute(
                    text(
                        "CREATE UNIQUE INDEX uq_users_auth_token_hash "
                        "ON users (auth_token_hash)"
                    )
                )
        if "analysis_runs" in existing_tables:
            connection.execute(
                text(
                    "WITH ranked AS ("
                    "SELECT id, ROW_NUMBER() OVER ("
                    "PARTITION BY user_id, kind ORDER BY created_at DESC, id DESC"
                    ") AS position FROM analysis_runs "
                    "WHERE status IN ('queued', 'running')) "
                    "UPDATE analysis_runs SET status='failed', "
                    "error='Superseded duplicate active run during schema upgrade', "
                    "completed_at=CURRENT_TIMESTAMP, updated_at=CURRENT_TIMESTAMP "
                    "WHERE id IN (SELECT id FROM ranked WHERE position > 1)"
                )
            )
            connection.execute(
                text(
                    "CREATE UNIQUE INDEX IF NOT EXISTS uq_active_run_user_kind "
                    "ON analysis_runs (user_id, kind) "
                    "WHERE status IN ('queued', 'running')"
                )
            )


def init_db() -> None:
    # Importing the models registers every table on Base.metadata.
    from app.db import models  # noqa: F401
    import logging

    # Skip alembic for now due to startup hangs
    # Just create tables that don't exist
    logging.info("Creating database tables")
    _ensure_columns()
    Base.metadata.create_all(bind=engine)
    logging.info("Database initialized")
