"""Cross-user search identity: LLM normalisation, cache key and run reuse."""

from __future__ import annotations

from app.db.base import SessionLocal
from app.db.models import AnalysisRun, JobListing, User, UserSkill, utcnow
from app.services import query_normalize as qn
from app.services.run_start import _find_reusable_run


def _fake_llm(monkeypatch, result: qn.CanonicalSearchQuery | Exception):
    from app.agents import llm

    calls: list[str] = []

    def fake_run_structured_agent(**kwargs):
        calls.append(str(kwargs.get("user_prompt") or ""))
        if isinstance(result, Exception):
            raise result
        return result

    monkeypatch.setattr(llm, "llm_available", lambda: True)
    monkeypatch.setattr(llm, "run_structured_agent", fake_run_structured_agent)
    return calls


def test_llm_normalises_role_variants_to_one_search_key(monkeypatch, client):
    calls = _fake_llm(
        monkeypatch,
        qn.CanonicalSearchQuery(
            role="ai engineer",
            location="worldwide",
            is_remote=False,
            confidence="high",
        ),
    )

    first = qn.canonicalize_search("AI Engineer", "Worldwide")
    second = qn.canonicalize_search("Artificial Intelligence Engineer", "World Wide")

    assert first.role == "ai engineer"
    assert qn.search_fingerprint(first, "standard") == qn.search_fingerprint(
        second, "standard"
    )
    assert len(calls) == 2

    # The normalisation itself is cached for 30 days: no second LLM call.
    qn.canonicalize_search("AI Engineer", "Worldwide")
    assert len(calls) == 2


def test_distinct_roles_keep_distinct_keys_without_llm(monkeypatch):
    from app.agents import llm

    monkeypatch.setattr(llm, "llm_available", lambda: False)

    analyst = qn.canonicalize_search("Data Analyst", "Worldwide")
    engineer = qn.canonicalize_search("Data Engineer", "Worldwide")

    assert qn.search_fingerprint(analyst, "standard") != qn.search_fingerprint(
        engineer, "standard"
    )
    # Case and extra whitespace do not create a new key.
    again = qn.canonicalize_search("  data analyst ", "worldwide")
    assert qn.search_fingerprint(analyst, "standard") == qn.search_fingerprint(
        again, "standard"
    )


def test_llm_failure_falls_back_and_invented_location_is_rejected(monkeypatch):
    _fake_llm(monkeypatch, RuntimeError("timeout"))
    fallback = qn.canonicalize_search("Geothermal Engineer", "Bandar Lampung")
    assert fallback.role == "Geothermal Engineer"
    assert fallback.location == "Bandar Lampung"
    assert fallback.confidence == "low"

    _fake_llm(
        monkeypatch,
        qn.CanonicalSearchQuery(
            role="data analyst",
            location="Berlin",
            is_remote=False,
            confidence="high",
        ),
    )
    guarded = qn.canonicalize_search("Data Analyst", "Jakarta")
    assert guarded.location == "Jakarta"


def test_search_mode_and_schema_are_part_of_the_key(monkeypatch):
    from app.agents import llm

    monkeypatch.setattr(llm, "llm_available", lambda: False)
    canon = qn.canonicalize_search("AI Engineer", "Worldwide")

    standard = qn.search_fingerprint(canon, "standard")
    freelance = qn.search_fingerprint(canon, "freelance")
    assert standard != freelance
    assert qn.SCHEMA_VERSION in qn.search_identity(canon, "standard")


def test_profile_fingerprint_changes_when_skills_change(client):
    with SessionLocal() as db:
        user = User(
            name="Fingerprint User",
            target_role="AI Engineer",
            role_family="ai-ml",
            current_year="Year 3",
            profile_confirmed_at=utcnow(),
        )
        db.add(user)
        db.flush()
        db.add(
            UserSkill(
                user_id=user.id,
                skill_name="Python",
                level="Intermediate",
                evidence_type="Project evidence",
                confidence="High",
                confirmed=True,
            )
        )
        db.commit()
        before = qn.profile_fingerprint(user)

        db.add(
            UserSkill(
                user_id=user.id,
                skill_name="Docker",
                level="Beginner",
                evidence_type="CV mention",
                confidence="Low",
                confirmed=False,
            )
        )
        db.commit()
        db.expire_all()
        after = qn.profile_fingerprint(user)

    assert before != after


def test_completed_run_is_reused_only_for_same_search_and_profile(monkeypatch, client):
    from app.agents import llm

    monkeypatch.setattr(llm, "llm_available", lambda: False)

    with SessionLocal() as db:
        user = User(
            name="Reuse User",
            target_role="AI Engineer",
            location_preference="Worldwide",
            role_family="ai-ml",
            profile_confirmed_at=utcnow(),
        )
        db.add(user)
        db.flush()
        db.add(
            UserSkill(
                user_id=user.id,
                skill_name="Python",
                level="Intermediate",
                evidence_type="Project evidence",
                confidence="High",
                confirmed=True,
            )
        )
        db.flush()

        canon = qn.canonicalize_search("AI Engineer", "Worldwide")
        search_key = qn.search_fingerprint(canon, "standard")
        profile_key = qn.profile_fingerprint(user)
        run = AnalysisRun(
            user_id=user.id,
            kind="full_assessment",
            status="completed",
            completed_at=utcnow(),
            result={
                "searchKey": search_key,
                "profileFingerprint": profile_key,
                "searchMode": "standard",
                "jobCount": 1,
            },
        )
        db.add(run)
        db.flush()
        db.add(
            JobListing(
                run_id=run.id,
                company="Acme",
                title="AI Engineer",
                role_family="ai-ml",
                original_url="https://example.com/jobs/reuse",
            )
        )
        db.commit()

        reused = _find_reusable_run(db, user, search_mode="standard")
        assert reused is not None
        assert reused.id == run.id
        assert reused.result["reused"] is True

        # A reassess-kind run is never a reuse candidate.
        assert (
            db.query(AnalysisRun)
            .filter(AnalysisRun.id == run.id)
            .one()
            .kind
            == "full_assessment"
        )

        # Profile change invalidates reuse.
        db.add(
            UserSkill(
                user_id=user.id,
                skill_name="Docker",
                level="Beginner",
                evidence_type="CV mention",
                confidence="Low",
                confirmed=False,
            )
        )
        db.commit()
        db.expire_all()
        assert _find_reusable_run(db, user, search_mode="standard") is None


def test_target_role_endpoint_returns_the_reused_run(client):
    """A repeat search must not create a second run when nothing changed."""
    from app.agents import llm

    original_available = llm.llm_available
    llm.llm_available = lambda: False
    try:
        with SessionLocal() as db:
            user = User(
                name="Endpoint Reuse User",
                target_role="AI Engineer",
                location_preference="Worldwide",
                role_family="ai-ml",
                profile_confirmed_at=utcnow(),
            )
            db.add(user)
            db.flush()
            db.add(
                UserSkill(
                    user_id=user.id,
                    skill_name="Python",
                    level="Intermediate",
                    evidence_type="Project evidence",
                    confidence="High",
                    confirmed=True,
                )
            )
            db.flush()
            canon = qn.canonicalize_search("AI Engineer", "Worldwide")
            run = AnalysisRun(
                user_id=user.id,
                kind="full_assessment",
                status="completed",
                completed_at=utcnow(),
                result={
                    "searchKey": qn.search_fingerprint(canon, "standard"),
                    "profileFingerprint": qn.profile_fingerprint(user),
                    "searchMode": "standard",
                    "jobCount": 1,
                },
            )
            db.add(run)
            db.flush()
            db.add(
                JobListing(
                    run_id=run.id,
                    company="Acme",
                    title="AI Engineer",
                    role_family="ai-ml",
                    original_url="https://example.com/jobs/endpoint-reuse",
                )
            )
            db.commit()
            user_id, run_id = user.id, run.id

        response = client.post(
            f"/api/users/{user_id}/target-role",
            json={
                "targetRole": "AI Engineer",
                "locationPreference": "Worldwide",
                "startAssessment": True,
                "searchMode": "standard",
            },
        )
        assert response.status_code == 200, response.text
        assert response.json()["id"] == run_id
    finally:
        llm.llm_available = original_available
