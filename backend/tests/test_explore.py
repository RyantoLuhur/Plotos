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
    assert ok_resp.json()["coverage"]["total"] == 6
    d4 = next(dim for dim in ok_resp.json()["dimensions"] if dim["id"] == "D4")
    assert [band["label"] for band in d4["range"]] == ["Entry-level", "Senior-level"]


def test_d6_validation_rejects_hallucinations_tier4_and_banned_diagnostics() -> None:
    from app.services import explore_d6

    search_results = [
        {
            "url": "https://acm.org/ai-engineering-reliability",
            "title": "Production AI Systems",
            "content": "Deployed ML models face data drift and latency debugging challenges across inference pipelines.",
        },
        {
            "url": "https://reddit.com/r/aicarrer/thread1",
            "title": "Forum post",
            "content": "90% of AI engineers face debugging work.",
        },
    ]
    pages = {
        "https://acm.org/ai-engineering-reliability": (
            "Production AI systems require continuous monitoring for data drift, latency spikes, "
            "and security vulnerabilities across complex model and data pipelines."
        ),
        "https://reddit.com/r/aicarrer/thread1": "Forum discussion mentions 90% debugging.",
    }
    raw_output = {
        "sources": [
            {
                "id": "src_acm",
                "title": "Production AI Systems",
                "url": "https://acm.org/ai-engineering-reliability",
                "supporting_excerpt": "continuous monitoring for data drift, latency spikes, and security vulnerabilities",
            },
            {
                "id": "src_forum",
                "title": "Forum post",
                "url": "https://reddit.com/r/aicarrer/thread1",
                "supporting_excerpt": "Forum discussion mentions 90% debugging",
            },
            {
                "id": "src_fake",
                "title": "Invented blog",
                "url": "https://hallucinated.example/fake",
                "supporting_excerpt": "All AI engineers burn out in 2 years.",
            },
        ],
        "challenges": [
            {
                "id": "c_valid",
                "title": "Complex Pipeline Debugging",
                "description": "Teams troubleshoot data drift and latency spikes across inference pipelines.",
                "why_it_occurs": "Models interact closely with live data pipelines.",
                "impact": "Requires systematic monitoring.",
                "source_ids": ["src_acm"],
            },
            {
                "id": "c_tier4_num",
                "title": "90% Debugging Time",
                "description": "90% of work involves debugging on forums.",
                "source_ids": ["src_forum"],
            },
            {
                "id": "c_fake_url",
                "title": "Fake Challenge",
                "description": "Comes from off-list URL.",
                "source_ids": ["src_fake"],
            },
            {
                "id": "c_banned",
                "title": "Burnout Probability",
                "description": "Your burnout probability is 75% in this role.",
                "source_ids": ["src_acm"],
            },
        ],
        "trade_offs": [
            {
                "id": "t_bad_num",
                "title": "Long Weekly Hours",
                "description": "Engineers work 85 hours weekly without pause.",
                "source_ids": ["src_acm"],
            }
        ],
        "risks_and_responsibilities": [
            {
                "id": "r_valid",
                "title": "Model Security & Drift",
                "description": "Engineers must monitor deployed pipelines for drift and security risks.",
                "implication": "Ongoing observability is critical.",
                "source_ids": ["src_acm"],
            }
        ],
        "career_fit": {
            "may_thrive": [
                {
                    "description": "May suit people who enjoy systematic debugging across complex software pipelines.",
                    "basis": ["c_valid"],
                },
                {
                    "description": "Dropped item citing removed ID.",
                    "basis": ["c_fake_url"],
                },
            ],
            "may_find_challenging": [
                {
                    "description": "Compatibility score is 20% for those preferring zero unpredictability.",
                    "basis": ["c_valid"],
                }
            ],
        },
    }

    payload = explore_d6.validate_d6_raw_output(
        role="AI Engineer",
        location="Worldwide",
        raw_output=raw_output,
        search_results=search_results,
        pages=pages,
    )

    assert len(payload.challenges) == 1
    assert payload.challenges[0].title == "Complex Pipeline Debugging"
    assert len(payload.trade_offs) == 0  # unsupported number dropped
    assert len(payload.risks_and_responsibilities) == 1
    assert len(payload.career_fit.may_thrive) == 1
    assert len(payload.career_fit.may_find_challenging) == 0  # banned compatibility score dropped
    assert all(src.url == "https://acm.org/ai-engineering-reliability" for src in payload.sources)
    assert payload.overall_evidence_status in {"SUPPORTED", "LIMITED_EVIDENCE"}


def test_d6_caching_layers_ttl_and_invalid_cache_handling(tmp_path, monkeypatch: pytest.MonkeyPatch) -> None:
    from datetime import datetime, timedelta, timezone
    from app.services import explore_d6

    settings = get_settings()
    monkeypatch.setattr(settings, "runtime_data_dir", str(tmp_path))

    # L2 per-URL extract cache avoids repeated Tavily extract calls
    calls: list[list[str]] = []

    def fake_extract(urls: list[str], dimension: str = "D6") -> dict[str, str]:
        calls.append(urls)
        return {u: f"Extracted body for {u}" for u in urls}

    monkeypatch.setattr(explore_svc, "extract_pages", fake_extract)
    first = explore_d6.extract_pages_cached(["https://gov.my/safety"], dimension="D6")
    second = explore_d6.extract_pages_cached(["https://gov.my/safety"], dimension="D6")
    assert first == second
    assert len(calls) == 1

    # L3 payload cache hit + prompt version invalidation + 6h vs 7d TTL
    payload = explore_d6.D6RealityPayload(
        occupation="Chemical Engineer",
        location="Malaysia",
        overall_evidence_status="SUPPORTED",
        challenges=[],
        trade_offs=[],
        risks_and_responsibilities=[],
        sources=[],
    )
    explore_d6.write_d6_cache("Chemical Engineer", "Malaysia", payload, prompt_version="d6-v1")
    hit = explore_d6.read_d6_cache("  chemical   engineer ", "MALAYSIA", prompt_version="d6-v1")
    assert hit is not None
    assert hit.cached is True
    assert explore_d6.read_d6_cache("Chemical Engineer", "Malaysia", prompt_version="d6-v2") is None

    # Empty INSUFFICIENT_EVIDENCE uses shorter 6-hour TTL
    empty = explore_d6.D6RealityPayload(
        occupation="Obscure Role",
        location="Malaysia",
        overall_evidence_status="INSUFFICIENT_EVIDENCE",
    )
    explore_d6.write_d6_cache("Obscure Role", "Malaysia", empty)
    empty_key = explore_d6.d6_payload_cache_key("Obscure Role", "Malaysia")
    envelope = (tmp_path / "explore" / "d6" / f"{empty_key}.json").read_text(encoding="utf-8")
    import json
    parsed_env = json.loads(envelope)
    cached_at = datetime.fromisoformat(parsed_env["cached_at"])
    expires_at = datetime.fromisoformat(parsed_env["expires_at"])
    delta_hours = round((expires_at - cached_at).total_seconds() / 3600)
    assert delta_hours == 6
    assert datetime.now(timezone.utc) < expires_at + timedelta(seconds=1)


def test_d6_failure_does_not_break_d1_to_d5_or_api_profile(
    client, monkeypatch: pytest.MonkeyPatch
) -> None:
    import asyncio
    from app.agents import explore_graph
    from app.services import explore_d6

    init_db()
    settings = get_settings()
    monkeypatch.setattr(settings, "auth_enabled", True)

    monkeypatch.setattr(explore_svc, "plan_research", lambda *_args, **_kwargs: {})
    monkeypatch.setattr(explore_svc, "compute_demand", lambda *_args, **_kwargs: {"items": [], "n": 0})
    monkeypatch.setattr(
        explore_svc,
        "search_dimension",
        lambda _q, dim, _r, _l: [{"url": f"https://stats.gov.my/{dim}", "title": dim, "content": f"Source text for {dim}"}],
    )
    monkeypatch.setattr(explore_svc, "extract_pages", lambda urls, _d: {u: "Source text verified" for u in urls})
    monkeypatch.setattr(explore_svc, "extract_facts_from_sources", lambda *_args, **_kwargs: [])
    monkeypatch.setattr(explore_svc, "synthesise_text", lambda *_args, **_kwargs: "")
    monkeypatch.setattr(
        explore_d6,
        "research_d6",
        lambda **_kwargs: (_ for _ in ()).throw(RuntimeError("Simulated D6 outage")),
    )

    run_token, run_hash = create_access_token()
    with SessionLocal() as db:
        run = ExploreRun(
            owner_token_hash=run_hash,
            query="IP Lawyer",
            normalized_role="IP Lawyer",
            location="Malaysia",
            mode="quick",
            status="running",
        )
        db.add(run)
        db.commit()
        explore_id = run.id

    events: list[dict] = []
    result = asyncio.run(
        explore_graph.run_explore_pipeline(
            run_id=explore_id,
            role="IP Lawyer",
            location="Malaysia",
            specialization=None,
            emit=lambda _a, stage, status, _msg="", id=None, factCount=None: events.append(
                {"stage": stage, "status": status, "id": id, "factCount": factCount}
            ),
        )
    )
    assert "d6_error" in result

    with SessionLocal() as db:
        run = db.query(ExploreRun).filter_by(id=explore_id).first()
        assert run is not None
        run.status = "completed"
        run.result = result
        db.commit()

    resp = client.get(f"/api/explore/{explore_id}", headers={"X-Explore-Token": run_token})
    assert resp.status_code == 200
    body = resp.json()
    assert body["coverage"]["total"] == 6
    dims = {d["id"]: d for d in body["dimensions"]}
    assert dims["D6"]["status"] == "error"
    assert dims["D1"]["status"] == "ok"


def test_l1_search_dimension_normalizes_keys_and_never_caches_empty(
    tmp_path, monkeypatch: pytest.MonkeyPatch
) -> None:
    settings = get_settings()
    monkeypatch.setattr(settings, "runtime_data_dir", str(tmp_path))

    responses: list[list[dict]] = [
        [],
        [{"url": "https://gov.my/a", "title": "Data Analyst Guide", "content": "SQL and Python"}],
        [{"url": "https://gov.my/bi", "title": "BI Analyst Guide", "content": "Power BI"}],
    ]
    calls: list[str] = []

    def fake_tavily_search(search_query: str, max_results: int = 6):
        calls.append(search_query)
        return responses.pop(0)

    monkeypatch.setattr(explore_svc, "tavily_search", fake_tavily_search)

    # Empty result must NOT be cached
    assert explore_svc.search_dimension("q", "D1", "Data Analyst", "Malaysia") == []
    first = explore_svc.search_dimension("q", "D1", "Data Analyst", "Malaysia")
    assert len(first) == 1
    assert len(calls) == 2

    # Whitespace/case normalization hits L1 cache
    cached = explore_svc.search_dimension("q", "d1", "  data   analyst ", "MALAYSIA")
    assert cached == first
    assert len(calls) == 2

    # Distinct specialization uses a distinct cache key
    spec_res = explore_svc.search_dimension(
        "q", "D1", "Data Analyst", "Malaysia", specialization="BI Analyst"
    )
    assert spec_res[0]["url"] == "https://gov.my/bi"
    assert len(calls) == 3


def test_failed_tavily_call_is_not_billed_and_pauses_searches(
    tmp_path, monkeypatch: pytest.MonkeyPatch
) -> None:
    import httpx

    from app.services import cost

    settings = get_settings()
    monkeypatch.setattr(settings, "runtime_data_dir", str(tmp_path))
    monkeypatch.setattr(settings, "search_api_key", "test-key")
    monkeypatch.setattr(explore_svc, "_search_blocked_until", 0.0)
    monkeypatch.setattr(explore_svc, "_search_blocked_reason", "")
    cost.reset()

    calls: list[str] = []

    class _QuotaClient:
        def post(self, url: str, json=None):  # noqa: A002 - httpx signature
            calls.append(url)
            return httpx.Response(432, request=httpx.Request("POST", url))

    monkeypatch.setattr(
        explore_svc, "get_httpx_client", lambda *_args, **_kwargs: _QuotaClient()
    )

    assert explore_svc.tavily_search("first query") == []
    # A rejected call is not charged by Tavily, so it must not be billed here.
    assert cost.snapshot().search_calls == 0
    assert len(calls) == 1

    # The account-wide quota failure is remembered: the next dimension (and the
    # next warm run) fails fast without hitting the provider or billing.
    assert explore_svc.tavily_search("second query") == []
    assert explore_svc.extract_pages(["https://example.com/a"], "D1") == {}
    assert cost.snapshot().search_calls == 0
    assert len(calls) == 1

    # Once the pause expires a successful call is billed exactly once.
    monkeypatch.setattr(explore_svc, "_search_blocked_until", 0.0)

    class _OkClient:
        def post(self, url: str, json=None):  # noqa: A002 - httpx signature
            request = httpx.Request("POST", url)
            return httpx.Response(
                200,
                json={"results": [{"title": "t", "url": "https://x", "content": "c"}]},
                request=request,
            )

    monkeypatch.setattr(
        explore_svc, "get_httpx_client", lambda *_args, **_kwargs: _OkClient()
    )
    results = explore_svc.tavily_search("recovered query")
    assert results[0]["url"] == "https://x"
    assert cost.snapshot().search_calls == 1


def test_l2_extract_pages_cached_shared_between_d15_and_d6(
    tmp_path, monkeypatch: pytest.MonkeyPatch
) -> None:
    from app.services import explore_d6

    settings = get_settings()
    monkeypatch.setattr(settings, "runtime_data_dir", str(tmp_path))

    calls: list[list[str]] = []

    def fake_extract(urls: list[str], _dimension: str = "D1") -> dict[str, str]:
        calls.append(list(urls))
        out = {}
        for u in urls:
            out[u] = "Verified shared page body" if "shared" in u else ""
        return out

    monkeypatch.setattr(explore_svc, "extract_pages", fake_extract)

    res1 = explore_svc.extract_pages_cached(
        ["https://gov.my/shared", "https://gov.my/empty"], "D1"
    )
    assert res1 == {"https://gov.my/shared": "Verified shared page body"}
    assert len(calls) == 1

    # D6 shares the exact same L2 page cache without calling extract_pages again
    res2 = explore_d6.extract_pages_cached(["https://gov.my/shared"], dimension="D6")
    assert res2 == {"https://gov.my/shared": "Verified shared page body"}
    assert len(calls) == 1

    # Empty page text was not cached, so requesting it again retries extract_pages
    res3 = explore_svc.extract_pages_cached(["https://gov.my/empty"], "D1")
    assert res3 == {}
    assert len(calls) == 2


def test_l3_dimension_cache_ttl_versioning_and_pipeline_reuse(
    tmp_path, monkeypatch: pytest.MonkeyPatch
) -> None:
    import asyncio
    import json
    from datetime import datetime
    from app.agents import explore_graph
    from app.db.models import ExploreSummary
    from app.services import explore_d6

    init_db()
    settings = get_settings()
    monkeypatch.setattr(settings, "runtime_data_dir", str(tmp_path))

    sample_fact = explore_svc.Fact(
        fact_id="D11",
        dimension="D1",
        claim="Analysts clean datasets and build dashboards.",
        geography="Malaysia",
        source_url="https://stats.gov.my/d1",
        source_domain="stats.gov.my",
        source_tier=1,
        quote="Analysts clean datasets and build dashboards.",
        retrieved_at="2026-12-07",
    )

    # Versioning, model separation, and role==specialization normalization
    explore_svc.write_dimension_cache(
        "Accountant", "Malaysia", "D1", [sample_fact], "Accountants handle reporting.",
        prompt_version="d15-v1", model_name="deepseek-flash",
    )
    hit = explore_svc.read_dimension_cache(
        "  accountant ", "MALAYSIA", "d1",
        specialization="Accountant", prompt_version="d15-v1", model_name="deepseek-flash",
    )
    assert hit is not None and hit[1] == "Accountants handle reporting."
    assert (
        explore_svc.read_dimension_cache(
            "Accountant", "Malaysia", "D1", prompt_version="d15-v2", model_name="deepseek-flash"
        )
        is None
    )
    assert (
        explore_svc.read_dimension_cache(
            "Accountant", "Malaysia", "D1", prompt_version="d15-v1", model_name="gpt-4o"
        )
        is None
    )

    # Empty dimension uses 6-hour negative TTL
    explore_svc.write_dimension_cache("Obscure", "Malaysia", "D1", [], "")
    empty_key = explore_svc.dimension_cache_key("Obscure", "Malaysia", "D1")
    env = json.loads((tmp_path / "explore" / "dimensions" / f"{empty_key}.json").read_text(encoding="utf-8"))
    delta_h = round(
        (datetime.fromisoformat(env["expires_at"]) - datetime.fromisoformat(env["cached_at"])).total_seconds()
        / 3600
    )
    assert delta_h == explore_svc.DIMENSION_EMPTY_CACHE_TTL_HOURS

    # End-to-end pipeline reuse across 2 ExploreRun executions
    counts = {"plan": 0, "search": 0, "extract": 0, "facts": 0, "synth": 0, "d6": 0, "demand": 0}

    monkeypatch.setattr(
        explore_svc,
        "plan_research",
        lambda role, dims, loc: counts.__setitem__("plan", counts["plan"] + 1)
        or {d: [f"{role} {d}"] for d in dims},
    )

    def fake_demand(*_args, **_kwargs):
        counts["demand"] += 1
        return {"items": [{"skill": "sql", "demandPct": 80, "listingCount": 4, "count": 4, "percentage": 80}], "n": 5}

    monkeypatch.setattr(explore_svc, "compute_demand", fake_demand)
    monkeypatch.setattr(
        explore_svc,
        "search_dimension",
        lambda _q, dim, _r, _l, *_a: counts.__setitem__("search", counts["search"] + 1)
        or [{"url": f"https://stats.gov.my/{dim}", "title": dim, "content": f"Verified quote for {dim}"}],
    )
    monkeypatch.setattr(
        explore_svc,
        "extract_pages",
        lambda urls, _d: counts.__setitem__("extract", counts["extract"] + 1)
        or {u: f"Verified quote for {u.rsplit('/', 1)[-1]}" for u in urls},
    )
    monkeypatch.setattr(
        explore_svc,
        "extract_facts_from_sources",
        lambda _r, _l, dim, _res, _p: counts.__setitem__("facts", counts["facts"] + 1)
        or [
            explore_svc.Fact(
                fact_id=f"{dim}1",
                dimension=dim,
                claim=f"Claim for {dim}",
                geography="Malaysia",
                source_url=f"https://stats.gov.my/{dim}",
                source_domain="stats.gov.my",
                source_tier=1,
                quote=f"Verified quote for {dim}",
                retrieved_at="2026-12-07",
            )
        ],
    )
    monkeypatch.setattr(
        explore_svc,
        "synthesise_text",
        lambda facts, dim: counts.__setitem__("synth", counts["synth"] + 1)
        or f"Summary for {dim} based on [{facts[0].fact_id}].",
    )
    monkeypatch.setattr(explore_svc, "validate_text", lambda text, _facts: (text, []))

    def fake_d6(role: str, location: str, queries=None):
        counts["d6"] += 1
        payload = explore_d6.D6RealityPayload(
            occupation=role,
            location=location,
            overall_evidence_status="SUPPORTED",
        )
        explore_d6.write_d6_cache(role, location, payload)
        return payload, [], "D6 summary"

    monkeypatch.setattr(explore_d6, "research_d6", fake_d6)

    run_ids: list[str] = []
    with SessionLocal() as db:
        for _ in range(2):
            _, tok_hash = create_access_token()
            r = ExploreRun(
                owner_token_hash=tok_hash,
                query="Data Engineer",
                normalized_role="Data Engineer",
                location="Malaysia",
                mode="quick",
                status="running",
            )
            db.add(r)
            db.flush()
            run_ids.append(r.id)
        db.commit()

    asyncio.run(
        explore_graph.run_explore_pipeline(
            run_id=run_ids[0],
            role="Data Engineer",
            location="Malaysia",
            specialization=None,
            emit=lambda *_a, **_kw: None,
        )
    )
    assert counts == {"plan": 1, "search": 5, "extract": 5, "facts": 5, "synth": 5, "d6": 1, "demand": 1}

    # Second execution must reuse L3 caches for D1-D6 and skip plan_research, search, extract, LLM
    asyncio.run(
        explore_graph.run_explore_pipeline(
            run_id=run_ids[1],
            role="Data Engineer",
            location="Malaysia",
            specialization=None,
            emit=lambda *_a, **_kw: None,
        )
    )
    assert counts["plan"] == 1
    assert counts["search"] == 5
    assert counts["extract"] == 5
    assert counts["facts"] == 5
    assert counts["synth"] == 5

    # DB rows for run 2 must still be persisted identically
    with SessionLocal() as db:
        facts_1 = {(f.dimension, f.claim) for f in db.query(ExploreFact).filter_by(run_id=run_ids[0]).all()}
        facts_2 = {(f.dimension, f.claim) for f in db.query(ExploreFact).filter_by(run_id=run_ids[1]).all()}
        sums_1 = {(s.dimension, s.text) for s in db.query(ExploreSummary).filter_by(run_id=run_ids[0]).all()}
        sums_2 = {(s.dimension, s.text) for s in db.query(ExploreSummary).filter_by(run_id=run_ids[1]).all()}
        assert facts_1 == facts_2 and len(facts_2) == 5
        assert sums_1 == sums_2 and len(sums_2) == 6


def test_compute_demand_uses_l3_cache(
    tmp_path, monkeypatch: pytest.MonkeyPatch
) -> None:
    from app.services import search as search_svc

    settings = get_settings()
    monkeypatch.setattr(settings, "runtime_data_dir", str(tmp_path))

    discover_calls = 0

    async def fake_discover_postings(*_args, **_kwargs):
        nonlocal discover_calls
        discover_calls += 1
        return SimpleNamespace(
            provider="serpapi",
            searched_at="2026-12-07",
            postings=[
                {
                    "validationStatus": "Verified active",
                    "requirements": [{"skill": "Python"}, {"skill": "SQL"}],
                }
            ],
        )

    monkeypatch.setattr(search_svc, "discover_postings", fake_discover_postings)

    first = explore_svc.compute_demand("Data Analyst", "Malaysia")
    second = explore_svc.compute_demand("  data   analyst ", "MALAYSIA")
    assert discover_calls == 1
    assert first == second
    assert len(first["items"]) == 2
