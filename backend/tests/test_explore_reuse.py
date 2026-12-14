"""Run-level reuse for F14 Career Deep Dive.

A repeat search for the same canonical role/location must clone a recent
completed run instead of paying for search, extraction and synthesis again.
"""

from __future__ import annotations

from datetime import datetime, timedelta, timezone

import pytest
from fastapi.testclient import TestClient

from app.api.routes import explore as explore_routes
from app.core.auth import create_access_token
from app.core.config import get_settings
from app.db.base import SessionLocal
from app.db.models import ExploreFact, ExploreRun
from app.services import explore as explore_svc


def _seed_run(
    key: str,
    *,
    role: str = "AI Engineer",
    location: str = "Worldwide",
    finished_at: datetime | None = None,
    dimensions: int = 3,
) -> str:
    _, digest = create_access_token()
    fetched = finished_at or datetime.now(timezone.utc)
    with SessionLocal() as db:
        run = ExploreRun(
            owner_token_hash=digest,
            query=role,
            normalized_role=role,
            location=location,
            mode="quick",
            status="completed",
            prompt_version=explore_svc.EXPLORE_REUSE_PROMPT_VERSION,
            result={
                "searchKey": key,
                "dataFetchedAt": fetched.isoformat(),
                "skill_demand": {"items": [{"skill": "python", "count": 3}]},
            },
            finished_at=fetched,
        )
        db.add(run)
        db.flush()
        for dimension in ["D1", "D2", "D3", "D4"][:dimensions]:
            db.add(
                ExploreFact(
                    run_id=run.id,
                    fact_id=f"{dimension}1",
                    dimension=dimension,
                    claim=f"{dimension} claim",
                    geography="Worldwide",
                    source_url="https://example.com/a",
                    source_domain="example.com",
                    source_tier=1,
                    quote=f"{dimension} quote",
                    retrieved_at="2026-12-12",
                )
            )
        db.commit()
        return run.id


def _no_pipeline(monkeypatch: pytest.MonkeyPatch) -> None:
    async def _skip(_explore_id: str) -> None:
        return None

    monkeypatch.setattr(explore_routes, "_run_explore_graph", _skip)


def _fake_classifier(monkeypatch: pytest.MonkeyPatch) -> None:
    def _classify(query: str) -> dict:
        return {
            "classification": "occupation",
            "canonical_title": query,
            "specializations": [],
        }

    monkeypatch.setattr(explore_svc, "normalise_input", _classify)


def test_identical_search_clones_completed_run(client: TestClient) -> None:
    key = explore_svc.explore_reuse_key("AI Engineer", "Worldwide", mode="quick")
    source = _seed_run(key)

    response = client.post(
        "/api/explore", json={"query": "AI Engineer", "location": "Worldwide"}
    )

    assert response.status_code == 202
    body = response.json()
    assert body["reused"] is True
    assert body["exploreId"] != source

    profile = client.get(
        f"/api/explore/{body['exploreId']}",
        headers={"X-Explore-Token": body["runToken"]},
    )
    assert profile.status_code == 200
    assert profile.json()["role"] == "AI Engineer"

    with SessionLocal() as db:
        clone = db.get(ExploreRun, body["exploreId"])
        assert clone is not None
        assert clone.status == "completed"
        assert clone.result["reusedFrom"] == source
        assert clone.result["searchKey"] == key
        origin = db.get(ExploreRun, source)
        assert clone.result["dataFetchedAt"] == origin.result["dataFetchedAt"]
        assert db.query(ExploreFact).filter_by(run_id=clone.id).count() == 3


def test_different_location_starts_a_new_run(
    client: TestClient, monkeypatch: pytest.MonkeyPatch
) -> None:
    key = explore_svc.explore_reuse_key("Data Analyst", "Worldwide", mode="quick")
    _seed_run(key, role="Data Analyst")
    _no_pipeline(monkeypatch)
    _fake_classifier(monkeypatch)

    response = client.post(
        "/api/explore", json={"query": "Data Analyst", "location": "Malaysia"}
    )

    assert response.status_code == 202
    assert response.json()["reused"] is False


def test_expired_run_is_not_reused(
    client: TestClient, monkeypatch: pytest.MonkeyPatch
) -> None:
    key = explore_svc.explore_reuse_key("Nuclear Engineer", "Worldwide", mode="quick")
    _seed_run(
        key,
        role="Nuclear Engineer",
        finished_at=datetime.now(timezone.utc) - timedelta(hours=48),
    )
    _no_pipeline(monkeypatch)
    _fake_classifier(monkeypatch)

    response = client.post(
        "/api/explore", json={"query": "Nuclear Engineer", "location": "Worldwide"}
    )

    assert response.status_code == 202
    assert response.json()["reused"] is False


def test_run_without_enough_dimensions_is_not_reused(
    client: TestClient, monkeypatch: pytest.MonkeyPatch
) -> None:
    key = explore_svc.explore_reuse_key("Wardrobe Stylist", "Worldwide", mode="quick")
    _seed_run(key, role="Wardrobe Stylist", dimensions=1)
    _no_pipeline(monkeypatch)
    _fake_classifier(monkeypatch)

    response = client.post(
        "/api/explore", json={"query": "Wardrobe Stylist", "location": "Worldwide"}
    )

    assert response.status_code == 202
    assert response.json()["reused"] is False


def test_reuse_does_not_slide_the_freshness_window(
    client: TestClient, monkeypatch: pytest.MonkeyPatch
) -> None:
    key = explore_svc.explore_reuse_key("Neurosurgeon", "Worldwide", mode="quick")
    source = _seed_run(key, role="Neurosurgeon")
    stale = (datetime.now(timezone.utc) - timedelta(hours=48)).isoformat()
    with SessionLocal() as db:
        run = db.get(ExploreRun, source)
        run.result = {**run.result, "dataFetchedAt": stale}
        db.commit()
    _no_pipeline(monkeypatch)
    _fake_classifier(monkeypatch)

    response = client.post(
        "/api/explore", json={"query": "Neurosurgeon", "location": "Worldwide"}
    )

    assert response.status_code == 202
    assert response.json()["reused"] is False


def test_reuse_can_be_disabled(
    client: TestClient, monkeypatch: pytest.MonkeyPatch
) -> None:
    key = explore_svc.explore_reuse_key("Office Boy", "Worldwide", mode="quick")
    _seed_run(key, role="Office Boy")
    _no_pipeline(monkeypatch)
    _fake_classifier(monkeypatch)
    settings = get_settings()
    monkeypatch.setattr(settings, "explore_reuse_ttl_hours", 0)

    response = client.post(
        "/api/explore", json={"query": "Office Boy", "location": "Worldwide"}
    )

    assert response.status_code == 202
    assert response.json()["reused"] is False
