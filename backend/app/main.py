from contextlib import asynccontextmanager
import asyncio
import logging

from fastapi import Depends, FastAPI, Request
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import JSONResponse
from fastapi.responses import JSONResponse
from sqlalchemy import update
from sqlalchemy.orm import Session

from app import __version__
from app.api.router import api_router
from app.api.routes.health import health as api_health
from app.core.config import Settings, get_settings
from app.core.auth import (
    owns_explore,
    owns_job,
    owns_roadmap,
    owns_run,
    owns_user,
    resolve_user_id,
)
from app.db.base import SessionLocal, get_db, init_db
from app.db.models import AnalysisRun, ExploreRun, utcnow
from app.services import cost

logging.basicConfig(
    level=logging.INFO,
    format="%(asctime)s %(levelname)s %(name)s %(message)s",
)


@asynccontextmanager
async def lifespan(_: FastAPI):
    # Init DB on startup
    try:
        init_db()
    except Exception as e:
        logging.error(f"Database init error: {e}")
    
    # Mark interrupted runs as failed
    try:
        with SessionLocal() as db:
            db.execute(
                update(AnalysisRun)
                .where(AnalysisRun.status.in_(["queued", "running"]))
                .values(
                    status="failed",
                    error="Backend restarted before this run completed.",
                    updated_at=utcnow(),
                    completed_at=utcnow(),
                )
            )
            db.execute(
                update(ExploreRun)
                .where(ExploreRun.status.in_(["queued", "running"]))
                .values(
                    status="failed",
                    error="Backend restarted before this explore run completed.",
                    updated_at=utcnow(),
                    finished_at=utcnow(),
                )
            )
            db.commit()
    except Exception as e:
        logging.error(f"Mark failed runs error: {e}")

    cost.load_persisted()

    # OPT-023: bound expired cache tables on startup and then periodically.
    purge_task = None
    try:
        from app.db.maintenance import purge_expired, purge_periodically

        purge_expired()
        purge_task = asyncio.create_task(purge_periodically())
    except Exception as e:
        logging.error(f"Retention purge init error: {e}")

    yield

    if purge_task is not None:
        purge_task.cancel()


def create_app() -> FastAPI:
    settings = get_settings()

    app = FastAPI(
        title=settings.app_name,
        version=__version__,
        description=(
            "Evidence-first career intelligence API: profile, curriculum coverage, "
            "ranked postings, gaps and roadmap."
        ),
        lifespan=lifespan,
    )

    @app.middleware("http")
    async def enforce_user_ownership(request, call_next):
        current_settings = get_settings()
        prefix = current_settings.api_prefix.rstrip("/")
        path = request.url.path
        if (
            not current_settings.requires_auth
            or request.method == "OPTIONS"
            or not path.startswith(prefix + "/")
            or path == f"{prefix}/health"
            or (path in {f"{prefix}/auth/register", f"{prefix}/auth/login"} and request.method == "POST")
            or path.startswith(f"{prefix}/uploads/")
            or path.startswith(f"{prefix}/sharewall")
            or (path == f"{prefix}/users" and request.method == "POST")
            or (path == f"{prefix}/explore" and request.method == "POST")
            or (path == f"{prefix}/jobs/search-raw" and request.method == "POST")
        ):
            return await call_next(request)

        parts = path[len(prefix) :].strip("/").split("/")
        authorization = request.headers.get("Authorization", "")
        scheme, _, bearer_token = authorization.partition(" ")
        bearer_token = bearer_token.strip() if scheme.lower() == "bearer" else ""

        if parts[0] == "explore" and len(parts) > 1:
            explore_token = request.headers.get("X-Explore-Token", "").strip()
            user_id = resolve_user_id(bearer_token) if bearer_token else None
            candidate_token = explore_token or bearer_token
            if not candidate_token and user_id is None:
                return JSONResponse(
                    {"detail": "A valid explore or user access token is required."},
                    status_code=401,
                )
            if not owns_explore(parts[1], token=candidate_token or None, user_id=user_id):
                return JSONResponse(
                    {"detail": "This explore run does not belong to the current session."},
                    status_code=403,
                )
            if user_id is not None:
                request.state.user_id = user_id
            return await call_next(request)

        if not bearer_token:
            return JSONResponse(
                {"detail": "A valid user access token is required."}, status_code=401
            )

        user_id = resolve_user_id(bearer_token)
        if user_id is None:
            return JSONResponse(
                {"detail": "Invalid or expired user access token."}, status_code=401
            )
        request.state.user_id = user_id

        allowed = True
        if parts[0] == "users" and len(parts) > 1:
            allowed = owns_user(parts[1], user_id)
        elif parts[0] == "runs" and len(parts) > 1:
            allowed = owns_run(parts[1], user_id)
        elif parts[0] == "jobs":
            if len(parts) == 1:
                run_id = request.query_params.get("runId")
                allowed = owns_run(run_id, user_id) if run_id else False
            else:
                allowed = owns_job(parts[1], user_id)
        elif parts[0] == "roadmaps" and len(parts) > 1:
            allowed = owns_roadmap(parts[1], user_id)

        if not allowed:
            return JSONResponse(
                {"detail": "This resource does not belong to the current user."},
                status_code=403,
            )
        return await call_next(request)

    has_explicit_prod_origin = any(
        "localhost" not in origin and "127.0.0.1" not in origin
        for origin in settings.cors_origin_list
    )
    cors_regex = (
        None
        if settings.environment.strip().lower() == "production" and has_explicit_prod_origin
        else settings.cors_origin_regex
    )
    app.add_middleware(
        CORSMiddleware,
        allow_origins=settings.cors_origin_list,
        allow_origin_regex=cors_regex,
        allow_credentials=False,
        allow_methods=["GET", "POST", "PUT", "PATCH", "DELETE", "OPTIONS"],
        allow_headers=["Authorization", "Content-Type", "Last-Event-ID", "X-Explore-Token"],
        expose_headers=["Content-Type", "Last-Event-ID"],
    )

    app.include_router(api_router, prefix=settings.api_prefix)

    @app.exception_handler(Exception)
    async def unhandled_exception_handler(request: Request, exc: Exception) -> JSONResponse:
        logging.exception("Unhandled error on %s %s", request.method, request.url.path)
        return JSONResponse(
            status_code=500,
            content={"detail": f"Internal server error ({type(exc).__name__})."},
        )

    @app.get("/", tags=["meta"])
    def root() -> dict[str, str]:
        return {
            "name": settings.app_name,
            "version": __version__,
            "docs": "/docs",
            "health": f"{settings.api_prefix}/health",
        }

    @app.api_route("/health", methods=["GET", "HEAD"], include_in_schema=False)
    def root_health(
        db: Session = Depends(get_db),
        current_settings: Settings = Depends(get_settings),
    ) -> dict[str, str]:
        return api_health(db=db, settings=current_settings)

    return app


app = create_app()
