"""Regression tests for F14 Career Deep Dive (explore service & API)."""

from __future__ import annotations

from types import SimpleNamespace

import pytest

from app.core.auth import create_access_token
from app.core.config import get_settings
from app.db.base import SessionLocal, init_db
from app.db.models import ExploreFact, ExploreRun
from app.services import explore as explore_svc


def test_validate_fact_rules_v1_through_v4() -> None:
    page = "Data Analysts earn MYR 4500 to MYR 7000 per month in Kuala Lumpur."
    urls = {"https://stats.gov.my/wages"}

    valid = explore_svc.Fact(
        fact_id="D41",
        dimension="D4",
        claim="Entry analysts earn MYR 4,500-7,000 monthly.",
        value_num=[4500, 7000],
        unit="MYR",
        period="monthly",
        geography="Malaysia",
        source_url="https://stats.gov.my/wages",
        source_domain="stats.gov.my",
        source_tier=1,
        quote="Data Analysts earn MYR 4500 to MYR 7000 per month",
        retrieved_at="2026-12-06",
    )
    ok, flags = explore_svc.validate_fact(valid, page, urls)
    assert ok is True
    assert flags == []

    # V2: invented value not in quote
    bad_num = explore_svc.Fact(**{**valid.__dict__, "value_num": [99000, 120000]})
    ok_num, flags_num = explore_svc.validate_fact(bad_num, page, urls)
    assert ok_num is False
    assert any(flag.startswith("V2:") for flag in flags_num)

    # V3: off-list source URL
    bad_url = explore_svc.Fact(**{**valid.__dict__, "source_url": "https://evil.example/fake"})
    ok_url, flags_url = explore_svc.validate_fact(bad_url, page, urls)
    assert ok_url is False
    assert any(flag.startswith("V3:") for flag in flags_url)

    # V4: Tier 4 rejected for numeric claims
    bad_tier = explore_svc.Fact(**{**valid.__dict__, "source_tier": 4})
    ok_tier, flags_tier = explore_svc.validate_fact(bad_tier, page, urls)
    assert ok_tier is False
    assert any(flag.startswith("V4:") for flag in flags_tier)


def test_compute_demand_counts_generic_terms_omitted(monkeypatch: pytest.MonkeyPatch) -> None:
    from app.services import search as search_svc

    async def fake_discover_postings(*_args, **_kwargs):
        return SimpleNamespace(
            provider="serpapi",
            searched_at="2026-12-06",
            postings=[
                {
                    "validationStatus": "Verified active",
                    "requirements": [
                        {"skill": "Python"},
                        {"skill": "Communication"},
                        {"skill": "Leadership"},
                    ],
                },
                {
                    "validationStatus": "Verified active",
                    "requirements": [
                        {"skill": "SQL"},
                        {"skill": "Communication"},
                    ],
                },
            ],
        )

    monkeypatch.setattr(search_svc, "discover_postings", fake_discover_postings)
    demand = explore_svc.compute_demand("Data Analyst", "Malaysia")
    assert demand["n"] == 2
    assert demand["genericOmitted"] == 2
    skills = {item["skill"] for item in demand["items"]}
    assert skills == {"python", "sql"}


def test_explore_endpoints_validation_ownership_and_pay_bands(
    client, monkeypatch: pytest.MonkeyPatch
) -> None:
    init_db()
    settings = get_settings()
    monkeypatch.setattr(settings, "auth_enabled", True)

    assert client.post("/api/explore", json={"query": "", "location": "KL"}).status_code == 422
    assert (
        client.post("/api/explore", json={"query": "Data", "location": "KL", "mode": "deep"}).status_code
        == 422
    )

    monkeypatch.setattr(settings, "environment", "production")

    def boom(_query: str):
        raise RuntimeError("internal secret path")

    monkeypatch.setattr(explore_svc, "normalise_input", boom)
    err_resp = client.post("/api/explore", json={"query": "Data Analyst", "location": "Malaysia"})
    assert err_resp.status_code == 500
    assert "internal secret path" not in err_resp.json()["detail"]

    run_token, run_hash = create_access_token()
    with SessionLocal() as db:
        run = ExploreRun(
            owner_token_hash=run_hash,
            query="Data Analyst",
            normalized_role="Data Analyst",
            location="Malaysia",
            mode="quick",
            status="completed",
        )
        db.add(run)
        db.flush()
        db.add(
            ExploreFact(
                run_id=run.id,
                fact_id="D41",
                dimension="D4",
                claim="Entry analysts earn MYR 4000-5000",
                value_num_min=4000,
                value_num_max=5000,
                unit="MYR",
                seniority="entry",
                geography="Malaysia",
                source_url="https://stats.gov.my/a",
                source_domain="stats.gov.my",
                source_tier=1,
                quote="Entry analysts earn MYR 4000-5000",
                retrieved_at="2026-12-06",
            )
        )
        db.add(
            ExploreFact(
                run_id=run.id,
                fact_id="D42",
                dimension="D4",
                claim="Senior analysts earn MYR 9000-12000",
                value_num_min=9000,
                value_num_max=12000,
                unit="MYR",
                seniority="senior",
                geography="Malaysia",
                source_url="https://stats.gov.my/b",
                source_domain="stats.gov.my",
                source_tier=1,
                quote="Senior analysts earn MYR 9000-12000",
                retrieved_at="2026-12-06",
            )
        )
        db.commit()
        explore_id = run.id

    assert client.get(f"/api/explore/{explore_id}").status_code == 401
    assert (
        client.get(f"/api/explore/{explore_id}", headers={"X-Explore-Token": "wrong"}).status_code
        == 403
    )
    ok_resp = client.get(
        f"/api/explore/{explore_id}", headers={"X-Explore-Token": run_token}
    )
    assert ok_resp.status_code == 200
    d4 = next(dim for dim in ok_resp.json()["dimensions"] if dim["id"] == "D4")
    assert [band["label"] for band in d4["range"]] == ["Entry-level", "Senior-level"]
