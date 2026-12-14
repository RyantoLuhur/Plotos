"""Posting reuse and whole-run reuse for assessment runs.

Postings are public search data, so a recent completed run for the same
canonical role/location can donate its listings. Matches stay personal and are
always recomputed from the requesting user's profile.
"""

from __future__ import annotations

from datetime import datetime, timedelta, timezone

import pytest

from app.db.base import SessionLocal
from app.db.models import (
    AnalysisRun,
    JobListing,
    JobMatch,
    JobRequirement,
    User,
    UserSkill,
)
from app.services import assessment
from app.services.query_normalize import (
    canonicalize_search,
    profile_fingerprint,
    search_fingerprint,
)
from app.services.run_start import _find_reusable_run


@pytest.fixture(autouse=True)
def _schema(client) -> None:
    """Create the app schema before touching SessionLocal directly."""


def _search_key(role: str, location: str = "Worldwide", mode: str = "standard") -> str:
    canonical = canonicalize_search(role, location, search_mode=mode)
    return search_fingerprint(canonical, mode)


def _make_user(name: str, *, role: str, location: str = "Worldwide") -> str:
    with SessionLocal() as db:
        user = User(
            name=name,
            target_role=role,
            location_preference=location,
            role_family="ai-ml",
            study_status="studying",
            current_year="Year 3",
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
        return user.id


def _seed_donor(
    user_id: str,
    key: str,
    *,
    fetched_at: datetime,
    urls: tuple[str, ...] = ("https://example.com/jobs/one",),
) -> str:
    with SessionLocal() as db:
        run = AnalysisRun(
            user_id=user_id,
            kind="full_assessment",
            status="completed",
            result={
                "searchKey": key,
                "dataFetchedAt": fetched_at.isoformat(),
                "provider": "SerpApi Deep Search",
                "searchedAt": fetched_at.date().isoformat(),
                "searchLocation": "Worldwide",
                "query": "ai engineer",
                "searchMode": "standard",
                "roleFamily": "ai-ml",
            },
            completed_at=fetched_at,
        )
        db.add(run)
        db.flush()
        for index, url in enumerate(urls, start=1):
            job = JobListing(
                run_id=run.id,
                company=f"Company {index}",
                title=f"AI Engineer {index}",
                role_family="ai-ml",
                original_url=url,
                retrieval_status="Verified active",
                source="SerpApi",
            )
            db.add(job)
            db.flush()
            db.add(
                JobRequirement(
                    job_id=job.id, skill_name="Python", requirement_type="required"
                )
            )
            db.add(
                JobRequirement(
                    job_id=job.id, skill_name="Kubernetes", requirement_type="required"
                )
            )
        db.commit()
        return run.id


def _queued_run(user_id: str, *, kind: str = "full_assessment") -> str:
    with SessionLocal() as db:
        run = AnalysisRun(
            user_id=user_id,
            kind=kind,
            status="queued",
            result={"searchMode": "standard"},
        )
        db.add(run)
        db.commit()
        return run.id


def _block_discovery(monkeypatch: pytest.MonkeyPatch) -> dict[str, int]:
    calls = {"count": 0}

    async def _boom(*_args, **_kwargs):
        calls["count"] += 1
        raise AssertionError("discover_postings must not run when postings are reused")

    monkeypatch.setattr("app.services.search.discover_postings", _boom)
    return calls


def _fake_discovery(monkeypatch: pytest.MonkeyPatch, key: str) -> dict[str, int]:
    from app.services.search import DiscoveryResult

    calls = {"count": 0}

    async def _fake(*_args, **_kwargs):
        calls["count"] += 1
        return DiscoveryResult(
            postings=[],
            provider="Fixture",
            by_fixture=True,
            searched_at="2026-12-12",
            location="Worldwide",
            search_key=key,
            canonical={},
        )

    monkeypatch.setattr("app.services.search.discover_postings", _fake)
    return calls


def test_postings_are_reused_for_another_user(monkeypatch: pytest.MonkeyPatch) -> None:
    role = "Reuse Tester One"
    key = _search_key(role)
    donor_user = _make_user("Donor One", role=role)
    donor_run = _seed_donor(
        donor_user,
        key,
        fetched_at=datetime.now(timezone.utc),
        urls=("https://example.com/jobs/one", "https://example.com/jobs/two"),
    )
    target_user = _make_user("Recipient One", role=role)
    run_id = _queued_run(target_user)
    calls = _block_discovery(monkeypatch)

    result = assessment.run_assessment(run_id)

    assert calls["count"] == 0
    assert result["reusedPostings"] is True
    assert result["reusedPostingsFrom"] == donor_run
    assert result["provider"].endswith("(reused)")
    assert result["jobCount"] == 2

    with SessionLocal() as db:
        jobs = (
            db.query(JobListing)
            .filter(JobListing.run_id == run_id)
            .order_by(JobListing.original_url)
            .all()
        )
        assert [job.original_url for job in jobs] == [
            "https://example.com/jobs/one",
            "https://example.com/jobs/two",
        ]
        assert all(job.id not in {j.id for j in _donor_jobs(db, donor_run)} for job in jobs)
        assert sum(len(job.requirements) for job in jobs) == 4
        matches = db.query(JobMatch).filter(JobMatch.user_id == target_user).all()
        assert len(matches) == 2
        assert all(match.match_score > 0 for match in matches)
        donor = db.get(AnalysisRun, donor_run)
        cloned = db.get(AnalysisRun, run_id)
        assert cloned.result["dataFetchedAt"] == donor.result["dataFetchedAt"]


def _donor_jobs(db, donor_run: str) -> list[JobListing]:
    return db.query(JobListing).filter(JobListing.run_id == donor_run).all()


def test_expired_postings_are_not_reused(monkeypatch: pytest.MonkeyPatch) -> None:
    role = "Reuse Tester Two"
    key = _search_key(role)
    donor_user = _make_user("Donor Two", role=role)
    _seed_donor(
        donor_user, key, fetched_at=datetime.now(timezone.utc) - timedelta(hours=48)
    )
    target_user = _make_user("Recipient Two", role=role)
    run_id = _queued_run(target_user)
    calls = _fake_discovery(monkeypatch, key)

    result = assessment.run_assessment(run_id)

    assert calls["count"] == 1
    assert result["reusedPostings"] is False


def test_donor_without_listings_is_skipped(monkeypatch: pytest.MonkeyPatch) -> None:
    role = "Reuse Tester Three"
    key = _search_key(role)
    donor_user = _make_user("Donor Three", role=role)
    with SessionLocal() as db:
        db.add(
            AnalysisRun(
                user_id=donor_user,
                kind="full_assessment",
                status="completed",
                result={
                    "searchKey": key,
                    "dataFetchedAt": datetime.now(timezone.utc).isoformat(),
                    "searchMode": "standard",
                    "roleFamily": "ai-ml",
                },
                completed_at=datetime.now(timezone.utc),
            )
        )
        db.commit()
    target_user = _make_user("Recipient Three", role=role)
    run_id = _queued_run(target_user)
    calls = _fake_discovery(monkeypatch, key)

    result = assessment.run_assessment(run_id)

    assert calls["count"] == 1
    assert result["reusedPostings"] is False


def test_reassess_run_never_reuses_postings(monkeypatch: pytest.MonkeyPatch) -> None:
    role = "Reuse Tester Six"
    key = _search_key(role)
    donor_user = _make_user("Donor Six", role=role)
    _seed_donor(donor_user, key, fetched_at=datetime.now(timezone.utc))
    target_user = _make_user("Recipient Six", role=role)
    run_id = _queued_run(target_user, kind="reassess")
    calls = _fake_discovery(monkeypatch, key)

    result = assessment.run_assessment(run_id)

    assert calls["count"] == 1
    assert result["reusedPostings"] is False


def test_completed_run_is_reused_for_the_same_user() -> None:
    role = "Reuse Tester Four"
    key = _search_key(role)
    user_id = _make_user("Repeat User", role=role)
    with SessionLocal() as db:
        user = db.get(User, user_id)
        completed_at = datetime.now(timezone.utc) - timedelta(hours=2)
        run = AnalysisRun(
            user_id=user.id,
            kind="full_assessment",
            status="completed",
            result={
                "searchKey": key,
                "searchMode": "standard",
                "profileFingerprint": profile_fingerprint(user),
                "dataFetchedAt": completed_at.isoformat(),
            },
            completed_at=completed_at,
        )
        db.add(run)
        db.flush()
        db.add(
            JobListing(
                run_id=run.id,
                company="Company",
                title="AI Engineer",
                role_family="ai-ml",
                original_url="https://example.com/jobs/repeat",
                retrieval_status="Verified active",
            )
        )
        db.commit()
        run_id = run.id

        reusable = _find_reusable_run(db, user, search_mode="standard")
        assert reusable is not None
        assert reusable.id == run_id
        assert reusable.result["reused"] is True


def test_stale_fetch_time_blocks_whole_run_reuse() -> None:
    role = "Reuse Tester Five"
    key = _search_key(role)
    user_id = _make_user("Stale User", role=role)
    with SessionLocal() as db:
        user = db.get(User, user_id)
        now = datetime.now(timezone.utc)
        run = AnalysisRun(
            user_id=user.id,
            kind="full_assessment",
            status="completed",
            result={
                "searchKey": key,
                "searchMode": "standard",
                "profileFingerprint": profile_fingerprint(user),
                # Data itself is 48 h old even though the row completed now.
                "dataFetchedAt": (now - timedelta(hours=48)).isoformat(),
            },
            completed_at=now,
        )
        db.add(run)
        db.flush()
        db.add(
            JobListing(
                run_id=run.id,
                company="Company",
                title="AI Engineer",
                role_family="ai-ml",
                original_url="https://example.com/jobs/stale",
                retrieval_status="Verified active",
            )
        )
        db.commit()

        assert _find_reusable_run(db, user, search_mode="standard") is None
