from fastapi import APIRouter, Depends
from sqlalchemy import text
from sqlalchemy.orm import Session

from app import __version__
from app.core.config import Settings, get_settings
from app.db.base import get_db
from app.services.cost import budget_status
from app.services.fairness import PROTECTED_ATTRIBUTES
from app.services.search import allowed_domains

router = APIRouter(tags=["health"])


@router.api_route("/health", methods=["GET", "HEAD"])
def health(
    db: Session = Depends(get_db),
    settings: Settings = Depends(get_settings),
) -> dict[str, str]:
    db_ok = True
    try:
        db.execute(text("SELECT 1"))
    except Exception:  # noqa: BLE001 - health must not throw
        db_ok = False

    return {
        "status": "ok" if db_ok else "degraded",
        "app": settings.app_name,
        "version": __version__,
        "environment": settings.environment,
        "database": "up" if db_ok else "down",
    }


@router.get("/cost")
def cost_status() -> dict:
    """Current process-wide call counts and estimated RM150 budget status."""
    return budget_status()


@router.get("/compliance")
def compliance_disclosure(settings: Settings = Depends(get_settings)) -> dict:
    """PNC policy, model/tool disclosure and fair-scoring guarantees (PRD §10)."""
    return {
        "pncPolicy": {
            "cvRetention": "Uploaded CV PDFs are processed in memory and not persisted; CV-derived profile data can be deleted on request via DELETE /api/users/{userId}/cv.",
            "curriculumPolicy": "Only public or user-authorised curriculum documents are accepted; only extracted course metadata and sourcePage are stored.",
            "jobDataPolicy": "No standing job dataset is collected; live postings come from permitted sources at request time plus one cached/saved-run fallback.",
        },
        "disclosure": {
            "llmProvider": settings.llm_provider,
            "llmModel": settings.llm_model,
            "extractionModel": settings.extraction_model,
            "searchProvider": settings.search_provider,
            "allowedDomains": allowed_domains(settings),
            "respectRobots": settings.search_respect_robots,
            "allowDemoFixture": settings.allow_demo_fixture,
        },
        "fairness": {
            "skillsOnlyScoring": True,
            "excludedProtectedAttributes": sorted(PROTECTED_ATTRIBUTES),
        },
    }
