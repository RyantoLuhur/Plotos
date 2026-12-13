"""Fast first answer for /jobs/{id}/gaps.

``provisional=True`` must skip the LLM curriculum mapping and must not persist
any course mapping, so the full call that follows still runs the LLM once.
"""

from __future__ import annotations

from datetime import datetime, timezone

import pytest

from app.db.base import SessionLocal
from app.db.models import Course, CurriculumMapping, JobListing
from app.services import assessment
from tests.test_job_reuse import _make_user, _queued_run, _search_key, _seed_donor


@pytest.fixture(autouse=True)
def _schema(client) -> None:
    """Create the app schema before touching SessionLocal directly."""


def _job_for_user_with_course(role: str) -> tuple[str, str]:
    key = _search_key(role)
    donor_user = _make_user(f"Donor {role}", role=role)
    _seed_donor(donor_user, key, fetched_at=datetime.now(timezone.utc))
    user_id = _make_user(f"Learner {role}", role=role)
    run_id = _queued_run(user_id)
    with SessionLocal() as db:
        db.add(Course(user_id=user_id, name="Introduction to Kubernetes", year="Year 2"))
        db.commit()
    assessment.run_assessment(run_id)
    with SessionLocal() as db:
        job = db.query(JobListing).filter(JobListing.run_id == run_id).first()
        assert job is not None
        return job.id, user_id


def _mapping_count(job_id: str) -> int:
    with SessionLocal() as db:
        job = db.get(JobListing, job_id)
        ids = [req.id for req in job.requirements]
        return db.query(CurriculumMapping).filter(CurriculumMapping.requirement_id.in_(ids)).count()


def test_provisional_skips_llm_and_persists_no_mappings(monkeypatch: pytest.MonkeyPatch) -> None:
    job_id, _ = _job_for_user_with_course("Provisional Tester One")
    settings = assessment.get_settings()
    monkeypatch.setattr(settings, "llm_provider", "deepseek")
    monkeypatch.setattr(settings, "llm_api_key", "fake")
    calls = {"count": 0}

    def _fake_llm(requirements, courses):
        calls["count"] += 1
        return {}

    monkeypatch.setattr("app.services.llm_coverage.map_requirements_to_courses", _fake_llm)
    before = _mapping_count(job_id)

    fast = assessment.compute_gaps(job_id, provisional=True)

    assert fast is not None
    assert fast["coverage_provisional"] is True
    assert calls["count"] == 0
    assert _mapping_count(job_id) == before

    full = assessment.compute_gaps(job_id)

    assert full is not None
    assert full["coverage_provisional"] is False
    assert calls["count"] == 1  # the LLM mapping still ran after the fast call


def test_provisional_flag_is_false_when_llm_is_off() -> None:
    job_id, _ = _job_for_user_with_course("Provisional Tester Two")
    # Tests run with LLM_PROVIDER=none, so the fast and full answers coincide.
    fast = assessment.compute_gaps(job_id, provisional=True)
    assert fast is not None
    assert fast["coverage_provisional"] is False
