"""Compliance and cost tests: CV deletion, job retention, fairness, sources, estimates, RM150 budget."""

from __future__ import annotations

import os
import tempfile
from pathlib import Path
from types import SimpleNamespace

_TMP_DIR = Path(tempfile.mkdtemp(prefix="plotos-compliance-"))
os.environ["PLOTOS_DATABASE_URL"] = f"sqlite:///{(_TMP_DIR / 'compliance.db').as_posix()}"
os.environ["PLOTOS_PIPELINE_STAGE_DELAY"] = "0"
os.environ["PLOTOS_ALLOW_DEMO_FIXTURE"] = "true"

from sqlalchemy import select  # noqa: E402

from app.api.routes.health import compliance_disclosure, cost_status  # noqa: E402
from app.core.config import get_settings  # noqa: E402
from app.api.routes.users import create_user, delete_cv_data, get_user  # noqa: E402
from app.db.base import SessionLocal, init_db  # noqa: E402
from app.db.models import AnalysisRun, JobListing  # noqa: E402
from app.schemas.roadmaps import SkillRoadmapDraft  # noqa: E402
from app.schemas.users import CourseIn, SkillIn, UserCreate  # noqa: E402
from app.services import cost  # noqa: E402
from app.services.assessment import run_assessment  # noqa: E402
from app.services.fairness import protected_attributes_in  # noqa: E402
from app.services.links import _is_http_url  # noqa: E402
from app.services.match import MatchResult, score_requirements  # noqa: E402
from app.services.search import is_allowed_url, is_search_result_page  # noqa: E402


def _create_sample_user(db, name: str):
    payload = UserCreate(
        name=name,
        study_status="studying",
        current_year="Year 3",
        target_role="Junior AI Engineer",
        role_family="ai-ml",
        skills=[
            SkillIn(
                skill_name="Python",
                level="Intermediate",
                evidence_type="Project evidence",
                confirmed=True,
            ),
            SkillIn(
                skill_name="SQL",
                level="Beginner",
                evidence_type="CV mention",
                confirmed=False,
            ),
        ],
        courses=[CourseIn(name="Principles of Database Systems", year="Year 3")],
    )
    return create_user(payload, db)


def test_cv_delete_removes_cv_data_and_keeps_courses():
    init_db()
    with SessionLocal() as db:
        user = _create_sample_user(db, "CV Delete Student")
        res = delete_cv_data(user.id, scope="cv", db=db)
        assert res.cv_stored is False
        assert "SQL" in res.removed_skills
        assert "Python" not in res.removed_skills
        assert res.kept_courses == 1

        refreshed = get_user(user.id, db)
        assert {s.skill_name for s in refreshed.skills} == {"Python"}
        assert len(refreshed.courses) == 1


def test_cv_delete_all_clears_profile_but_keeps_courses():
    init_db()
    with SessionLocal() as db:
        user = _create_sample_user(db, "CV Delete All Student")
        res = delete_cv_data(user.id, scope="all", db=db)
        assert res.cv_stored is False
        assert res.kept_courses == 1
        refreshed = get_user(user.id, db)
        assert refreshed.skills == []
        assert refreshed.profile_confirmed_at is None
        assert len(refreshed.courses) == 1


def test_job_listings_keep_only_latest_run_and_protected_jobs():
    init_db()
    with SessionLocal() as db:
        user = _create_sample_user(db, "Retention Student")
        run1 = AnalysisRun(user_id=user.id, kind="full_assessment", status="running")
        db.add(run1)
        db.commit()
        db.refresh(run1)
        run_assessment(run1.id)

        run2 = AnalysisRun(user_id=user.id, kind="reassess", status="running")
        db.add(run2)
        db.commit()
        db.refresh(run2)
        run_assessment(run2.id)

        stale = db.scalars(select(JobListing).where(JobListing.run_id == run1.id)).all()
        latest = db.scalars(select(JobListing).where(JobListing.run_id == run2.id)).all()
        assert stale == []
        assert len(latest) > 0

        # Protect a selected target job across a third run.
        protected_job = latest[0]
        user.selected_job_id = protected_job.id
        # Model the completed state a real pipeline reaches before a later
        # reassessment can create another active run of the same kind.
        run2.status = "completed"
        db.commit()

        run3 = AnalysisRun(user_id=user.id, kind="reassess", status="running")
        db.add(run3)
        db.commit()
        db.refresh(run3)
        run_assessment(run3.id)

        assert db.get(JobListing, protected_job.id) is not None


def test_result_sources_cannot_scrape_google_or_youtube():
    assert is_search_result_page("https://www.google.com/search?q=junior+ai")
    assert is_search_result_page("https://www.youtube.com/results?search_query=sql")
    assert not is_allowed_url("https://www.google.com/search?q=junior+ai")
    assert not is_allowed_url("https://www.youtube.com/results?search_query=sql")
    assert not _is_http_url("https://www.google.com/search?q=sql")
    assert not _is_http_url("https://www.youtube.com/results?search_query=sql")
    assert is_allowed_url("https://www.linkedin.com/jobs/view/123")


def test_protected_attributes_never_change_the_score():
    requirements = [
        {"skill": "Python", "type": "required", "gender": "female", "age": 22},
        {"skill": "SQL", "type": "preferred", "nationality": "Malaysian"},
    ]
    plain = [
        {"skill_name": "Python", "level": "Intermediate", "confidence": "High"},
        {"skill_name": "SQL", "level": "Beginner", "confidence": "High"},
    ]
    protected = [
        {
            "skill_name": "Python",
            "level": "Intermediate",
            "confidence": "High",
            "gender": "male",
            "age": 55,
            "nationality": "Any",
        },
        {
            "skill_name": "SQL",
            "level": "Beginner",
            "confidence": "High",
            "gender": "female",
            "age": 18,
            "nationality": "Other",
        },
    ]

    class Skill(SimpleNamespace):
        pass

    r1 = score_requirements(requirements, [Skill(**s) for s in plain])
    r2 = score_requirements(requirements, [Skill(**s) for s in protected])
    assert isinstance(r1, MatchResult)
    assert r1.score == r2.score
    assert protected_attributes_in({"gender": "x", "age": 20, "skill": "SQL"}) == [
        "age",
        "gender",
    ]


def test_estimate_labels_and_rm150_budget_accounting(monkeypatch):
    assert "estimate" in SkillRoadmapDraft.model_fields["estimate_source"].default
    assert "not measured or guaranteed" in SkillRoadmapDraft.model_fields["estimate_disclaimer"].default.lower()

    cost.reset()
    cost.record_search()
    cost.record_youtube()
    cost.record_google()
    cost.record_web_search()
    cost.record_model(input_tokens=1000, output_tokens=500)

    status = cost_status()
    assert status["searchCalls"] == 1
    assert status["youtubeCalls"] == 1
    assert status["googleCalls"] == 1
    assert status["webSearchCalls"] == 1
    assert status["modelCalls"] == 1
    assert status["budgetRm"] == 150.0
    assert status["overBudget"] is False

    fake = SimpleNamespace(
        search_cost_per_call_usd=0.008,
        youtube_cost_per_call_usd=0.0,
        google_cse_cost_per_call_usd=0.005,
        web_link_cost_per_call_usd=0.008,
        llm_input_cost_per_1k_usd=0.0,
        llm_output_cost_per_1k_usd=0.0,
        budget_rm=0.01,
        usd_to_rm=4.70,
    )
    monkeypatch.setattr(cost, "get_settings", lambda: fake)
    assert cost.budget_exceeded() is True
    assert cost.budget_status()["overBudget"] is True
    cost.reset()


def test_cv_delete_all_clears_education_and_compliance_disclosure():
    init_db()
    with SessionLocal() as db:
        payload = UserCreate(
            name="Education Clear Student",
            education="BSc Computer Science",
            study_status="studying",
            current_year="Year 3",
            skills=[SkillIn(skill_name="Python", level="Intermediate", confirmed=True)],
            courses=[CourseIn(name="Databases", year="Year 3", source_page="curriculum.pdf (2p)")],
        )
        user = create_user(payload, db)
        assert user.education == "BSc Computer Science"
        assert user.courses[0].source_page == "curriculum.pdf (2p)"

        delete_cv_data(user.id, scope="all", db=db)
        refreshed = get_user(user.id, db)
        assert refreshed.education is None
        assert len(refreshed.courses) == 1

    disclosure = compliance_disclosure(get_settings())
    assert disclosure["fairness"]["skillsOnlyScoring"] is True
    assert "gender" in disclosure["fairness"]["excludedProtectedAttributes"]
    assert disclosure["disclosure"]["respectRobots"] is True


def test_cost_counters_persist_and_restore_across_restarts():
    init_db()
    cost.load_persisted()
    cost.reset()
    cost.record_search(3)
    cost.record_model(input_tokens=400, output_tokens=150)

    # Simulate an in-process restart by zeroing RAM without clearing the DB row.
    with cost._lock:
        cost._counters = cost.CostCounters()
    assert cost.snapshot().search_calls == 0

    restored = cost.load_persisted()
    assert restored.search_calls == 3
    assert restored.model_calls == 1
    assert restored.model_input_tokens == 400
    assert restored.model_output_tokens == 150
    cost.reset()


def test_deepseek_provider_defaults_and_non_thinking_mode(monkeypatch):
    from app.agents import llm as llm_mod

    fake_settings = SimpleNamespace(
        llm_provider="deepseek",
        llm_model="deepseek-flash",
        extraction_model="deepseek-flash",
        llm_api_key="sk-test-placeholder",
        llm_base_url=None,
        llm_thinking_enabled=False,
        llm_temperature=0.2,
        llm_timeout_seconds=20.0,
        llm_max_retries=1,
        budget_rm=150.0,
        usd_to_rm=4.70,
        search_cost_per_call_usd=0.008,
        youtube_cost_per_call_usd=0.0,
        google_cse_cost_per_call_usd=0.005,
        web_link_cost_per_call_usd=0.008,
        llm_input_cost_per_1k_usd=0.0003,
        llm_output_cost_per_1k_usd=0.0012,
    )
    monkeypatch.setattr(llm_mod, "get_settings", lambda: fake_settings)
    monkeypatch.setattr(cost, "get_settings", lambda: fake_settings)
    cost.reset()

    assert llm_mod.llm_available() is True
    assert llm_mod._deepseek_extra_body(task="extraction") == {"thinking": {"type": "disabled"}}
    assert llm_mod._deepseek_extra_body(task="coaching") == {"thinking": {"type": "disabled"}}

    model = llm_mod.get_chat_model(task="extraction")
    assert model is not None
    assert model.model_name == "deepseek-flash"
    assert str(model.openai_api_base).rstrip("/") == "https://api.deepseek.com"
    assert model.extra_body == {"thinking": {"type": "disabled"}}


def test_curriculum_only_ranked_jobs_computes_curriculum_coverage():
    from app.db.models import Course, CurriculumMapping, JobMatch, JobRequirement, User, utcnow
    from app.services.assessment import ranked_jobs
    from app.services.coverage import COVERED, SCHEDULED

    init_db()
    with SessionLocal() as db:
        user = User(
            name="Curriculum Audit",
            study_status="studying",
            current_year="Year 3",
            target_role="Junior AI Engineer",
            role_family="ai-ml",
            curriculum_confirmed_at=utcnow(),
        )
        db.add(user)
        db.flush()

        c1 = Course(user_id=user.id, name="Programming in Python", year="Year 1")
        c2 = Course(user_id=user.id, name="Cloud Deployment", year="Year 4")
        db.add_all([c1, c2])
        db.flush()

        run = AnalysisRun(
            user_id=user.id,
            kind="full_assessment",
            status="completed",
            result={"demand": [{"skill": "Python", "demandPct": 100}, {"skill": "Docker", "demandPct": 50}]},
        )
        db.add(run)
        db.flush()

        job = JobListing(
            company="Acme",
            title="Junior AI Engineer",
            role_family="ai-ml",
            run_id=run.id,
            original_url="https://example.com/jobs/1",
            source="Test",
            retrieval_status="Verified active",
        )
        db.add(job)
        db.flush()

        r1 = JobRequirement(job_id=job.id, skill_name="Python", requirement_type="required")
        r2 = JobRequirement(job_id=job.id, skill_name="Cloud Deployment", requirement_type="required")
        r3 = JobRequirement(job_id=job.id, skill_name="Docker", requirement_type="required")
        db.add_all([r1, r2, r3])
        db.flush()

        db.add_all([
            CurriculumMapping(course_id=c1.id, requirement_id=r1.id, coverage_status=COVERED, confidence="High"),
            CurriculumMapping(course_id=c2.id, requirement_id=r2.id, coverage_status=SCHEDULED, confidence="Medium"),
        ])
        db.add(JobMatch(user_id=user.id, job_id=job.id, match_score=0, matched=[], missing=["Python", "Cloud Deployment", "Docker"], unconfirmed=[]))
        db.commit()
        run_id = run.id

    jobs, result = ranked_jobs(run_id)
    assert result is not None and result.get("curriculumOnly") is True
    assert len(jobs) == 1
    # (1.0 covered + 0.5 scheduled + 0.0 missing) / 3 = 50%
    assert jobs[0]["match_score"] == 50
    assert jobs[0]["matched_skills"] == ["Python"]
    assert jobs[0]["unconfirmed_skills"] == ["Cloud Deployment"]
    assert jobs[0]["missing_skills"] == ["Docker"]
    demand_map = {item["skill"]: item["status"] for item in result["demand"]}
    assert demand_map["Python"] == "matched"
    assert demand_map["Docker"] == "missing"
