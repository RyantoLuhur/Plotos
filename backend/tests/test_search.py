"""Job discovery tests: permitted sources, page opening, cache, fallback, status."""

from __future__ import annotations

import asyncio
import json
from datetime import date

import httpx
import pytest

from app.core.config import get_settings
from app.services import search
from app.tools import validate_job_posting


@pytest.fixture
def sandbox(tmp_path, monkeypatch):
    monkeypatch.setattr(search, "CACHE_DIR", tmp_path / "cache")
    monkeypatch.setattr(search, "LAST_RUN_FILE", tmp_path / "last_search_run.json")
    monkeypatch.setattr(search, "_ROBOTS_CACHE", {})
    settings = get_settings()
    monkeypatch.setattr(settings, "search_api_key", None, raising=False)
    monkeypatch.setattr(settings, "serpapi_api_key", None, raising=False)
    monkeypatch.setattr(settings, "search_cache_ttl_minutes", 60, raising=False)
    monkeypatch.setattr(settings, "allow_demo_fixture", False, raising=False)
    return tmp_path


def _posting(today: date = date(2026, 12, 3)) -> dict:
    return {
        "company": "Axiata Digital Labs",
        "title": "Junior ML Engineer",
        "roleFamily": "ai-ml",
        "location": "Kuala Lumpur",
        "source": "JobStreet (live search)",
        "dateFound": today.isoformat(),
        "originalUrl": "https://my.jobstreet.com/job/1",
        "validationStatus": "Verified active",
        "description": "Build and ship machine learning services with Python, SQL and Docker. You will expose inference endpoints and support production deployment.",
        "requirements": [{"skill": "Python", "type": "required"}],
    }


def test_allowed_domains_only():
    domains = ["my.jobstreet.com", "adzuna.com.my"]
    assert search.is_allowed_url("https://my.jobstreet.com/job/1", domains)
    assert search.is_allowed_url("https://www.adzuna.com.my/jobs/1", domains)
    assert not search.is_allowed_url("https://www.linkedin.com/jobs/view/1", domains)
    assert not search.is_allowed_url("https://www.glassdoor.com/job/1", domains)
    assert not search.is_allowed_url("javascript:alert(1)", domains)


def test_query_is_international_and_location_aware(sandbox, monkeypatch):
    settings = get_settings()
    monkeypatch.setattr(settings, "search_location", "worldwide", raising=False)
    worldwide = search.query_for("ai-ml")
    assert "Malaysia" not in worldwide
    assert "worldwide" not in worldwide.lower()

    monkeypatch.setattr(settings, "search_location", "Berlin, Germany", raising=False)
    located = search.query_for("marketing")
    assert located.startswith("marketing")
    assert "entry level" in located
    assert "Berlin, Germany" in located
    assert "Berlin, Germany" in located

    monkeypatch.setattr(settings, "search_location", "remote", raising=False)
    assert search.query_for("ux-design").endswith("remote")


def test_posting_from_html_uses_opened_page_jsonld():
    html = """
    <html><head>
      <title>Junior ML Engineer | JobStreet</title>
      <script type="application/ld+json">
      {
        "@context": "https://schema.org",
        "@type": "JobPosting",
        "title": "Junior Machine Learning Engineer",
        "datePosted": "2026-11-28",
        "validThrough": "2027-01-15",
        "hiringOrganization": {"@type": "Organization", "name": "Carsome Tech"},
        "jobLocation": {"@type": "Place", "address": {
          "@type": "PostalAddress", "addressLocality": "Petaling Jaya",
          "addressRegion": "Selangor", "addressCountry": "MY"}},
        "description": "<p>Requirements: Python, SQL, Docker and scikit-learn.</p>"
      }
      </script>
    </head><body></body></html>
    """
    posting = search.posting_from_html(
        "https://my.jobstreet.com/job/9", html, date(2026, 12, 3)
    )
    assert posting["title"] == "Junior Machine Learning Engineer"
    assert posting["company"] == "Carsome Tech"
    assert "Petaling Jaya" in posting["location"]
    assert posting["postingDate"] == "2026-11-28"
    assert posting["validationStatus"] == "Verified active"
    skills = {item["skill"] for item in posting["requirements"]}
    assert {"Python", "SQL", "Docker"} <= skills
    # The snippet is not used as the description when the page has one.
    assert "Requirements" in posting["description"]


def test_posting_from_html_flags_expired_and_closed():
    expired_html = """
    <script type="application/ld+json">
    {"@type":"JobPosting","title":"ML Intern","validThrough":"2026-11-01",
     "hiringOrganization":{"name":"A"},"description":"Python"}
    </script>
    """
    expired = search.posting_from_html(
        "https://my.jobstreet.com/job/2", expired_html, date(2026, 12, 3)
    )
    assert expired["validationStatus"] == "Expired"

    closed_html = """
    <script type="application/ld+json">
    {"@type":"JobPosting","title":"ML Intern",
     "hiringOrganization":{"name":"A"},"description":"Python SQL"}
    </script>
    <p>This job is no longer accepting applications.</p>
    """
    closed = search.posting_from_html(
        "https://my.jobstreet.com/job/3", closed_html, date(2026, 12, 3)
    )
    assert closed["validationStatus"] == "Expired"


def test_robots_disallow_blocks_fetch(sandbox, monkeypatch):
    settings = get_settings()
    monkeypatch.setattr(settings, "search_respect_robots", True, raising=False)

    class FakeResponse:
        status_code = 200
        text = "User-agent: *\nDisallow: /job/\n"

    class FakeClient:
        async def get(self, *args, **kwargs):
            return FakeResponse()

    allowed, reason = asyncio.run(
        search.robots_allows(FakeClient(), "https://my.jobstreet.com/job/1", "UA")
    )
    assert allowed is False
    assert "robots.txt" in reason


def test_cache_roundtrip_and_ttl(sandbox):
    search.write_cache(
        "key-1",
        provider="Tavily live search",
        searched_at="2026-12-03",
        postings=[_posting()],
    )
    cached = search.read_cache("key-1", 60)
    assert cached is not None
    assert cached["postings"][0]["title"] == "Junior ML Engineer"
    assert search.read_cache("key-1", 0) is None


def test_fallback_uses_last_successful_run_with_its_date(sandbox):
    search.save_last_run(
        "data-analyst",
        provider="Tavily live search",
        searched_at="2026-12-02",
        location="worldwide",
        postings=[
            {
                **_posting(date(2026, 12, 2)),
                "title": "Saved DA posting",
                "roleFamily": "data-analyst",
            }
        ],
    )
    result = asyncio.run(search.discover_postings("data-analyst"))
    assert result.by_fixture is True
    assert result.provider == "Saved run (last successful search)"
    assert result.searched_at == "2026-12-02"
    assert result.postings[0]["title"] == "Saved DA posting"
    assert any("retrieved 2026-12-02" in warning for warning in result.warnings)


def test_custom_role_without_saved_sample_returns_explicit_empty_state(sandbox):
    result = search._fallback(
        "Product Analyst",
        "No search API key configured, so live search cannot run.",
        "2026-12-03",
        "Berlin",
    )
    assert result.postings == []
    assert any("No live search result" in warning for warning in result.warnings)
    assert any("Product Analyst" in warning for warning in result.warnings)


@pytest.mark.parametrize(
    ("values", "expected"),
    [
        (("AI", "AI Engineer"), "ai-ml"),
        (("AI Engineer",), "ai-ml"),
        (("Machine Learning Engineer",), "ai-ml"),
        (("Data Scientist",), "ai-ml"),
        (("Data Analyst",), "data-analyst"),
        (("UX Designer",), "ux-design"),
        (("Marketing Intern",), "marketing"),
        (("Financial Analyst",), "financial-analyst"),
    ],
)
def test_canonical_role_family_maps_free_text(values, expected):
    assert search.canonical_role_family(*values) == expected


def test_free_text_ai_role_still_uses_canonical_family_in_fallback(sandbox, monkeypatch):
    settings = get_settings()
    monkeypatch.setattr(settings, "search_api_key", None, raising=False)
    monkeypatch.setattr(settings, "serpapi_api_key", None, raising=False)
    monkeypatch.setattr(search, "load_last_run", lambda _role: None)
    result = asyncio.run(search.discover_postings("AI", "America", query_label="AI Engineer"))
    assert result.by_fixture is False
    assert result.postings == []
    assert any("role family 'ai-ml'" in warning for warning in result.warnings)


def test_live_search_caches_and_saves_last_run(sandbox, monkeypatch):
    settings = get_settings()
    monkeypatch.setattr(settings, "search_api_key", "test-key", raising=False)

    async def fake_live(_settings, _role_family, today, _location=None, _label=None, queries=None):
        return [_posting(today)]

    monkeypatch.setattr(search, "_live_discovery", fake_live)

    first = asyncio.run(search.discover_postings("ai-ml"))
    assert first.by_fixture is False
    assert first.cached is False
    assert first.provider == "Tavily live search"

    second = asyncio.run(search.discover_postings("ai-ml"))
    assert second.cached is True
    assert "cached" in second.provider
    assert second.searched_at == date.today().isoformat()

    saved = search.load_last_run("ai-ml")
    assert saved is not None
    assert saved["searchedAt"] == date.today().isoformat()
    assert saved["postings"][0]["title"] == "Junior ML Engineer"


def test_live_discovery_opens_pages_before_the_client_closes(sandbox, monkeypatch):
    settings = get_settings()
    monkeypatch.setattr(settings, "search_allowed_domains", "example.com", raising=False)
    monkeypatch.setattr(settings, "search_respect_robots", False, raising=False)
    monkeypatch.setattr(settings, "search_fetch_timeout_seconds", 5, raising=False)

    async def fake_search(_settings, *_args, **_kwargs):
        return [{"url": "https://example.com/job/123", "title": "Junior AI Engineer"}]

    html = """
    <script type="application/ld+json">
    {"@type":"JobPosting","title":"Junior AI Engineer",
     "hiringOrganization":{"name":"Example Co"},
     "description":"Build and ship Python services. Use SQL, Docker and FastAPI to support machine learning deployment across the platform team."}
    </script>
    """
    handler = lambda _request: httpx.Response(200, text=html)
    real_client = httpx.AsyncClient

    def client_factory(*args, **kwargs):
        kwargs["transport"] = httpx.MockTransport(handler)
        return real_client(*args, **kwargs)

    monkeypatch.setattr(search, "_tavily_search", fake_search)
    monkeypatch.setattr(search.httpx, "AsyncClient", client_factory)

    results = asyncio.run(search._live_discovery(settings, "ai-ml", date(2026, 12, 4)))
    assert len(results) == 1
    assert results[0]["title"] == "Junior AI Engineer"
    assert results[0]["validationStatus"] == "Verified active"
    assert results[0]["requirements"]


def test_live_search_keeps_expired_postings_instead_of_falling_back(sandbox, monkeypatch):
    settings = get_settings()
    monkeypatch.setattr(settings, "search_api_key", "test-key", raising=False)

    async def fake_live(_settings, _role_family, today, _location=None, _label=None, queries=None):
        return [{**_posting(today), "validationStatus": "Expired"}]

    monkeypatch.setattr(search, "_live_discovery", fake_live)
    result = asyncio.run(search.discover_postings("ai-ml"))

    assert result.by_fixture is False
    assert result.provider == "Tavily live search"
    assert result.postings[0]["validationStatus"] == "Expired"
    assert any("0 of 1" in warning for warning in result.warnings)
    assert search.load_last_run("ai-ml") is not None


def test_fallback_labels_the_saved_run_location_and_date(sandbox, monkeypatch):
    settings = get_settings()
    monkeypatch.setattr(settings, "search_api_key", None, raising=False)
    monkeypatch.setattr(settings, "serpapi_api_key", None, raising=False)
    monkeypatch.setattr(settings, "search_location", "remote", raising=False)
    search.save_last_run(
        "marketing",
        provider="Tavily live search",
        searched_at="2026-12-02",
        location="Berlin, Germany",
        postings=[{**_posting(), "roleFamily": "marketing"}],
    )

    result = asyncio.run(search.discover_postings("marketing"))
    warning = " ".join(result.warnings)
    assert result.by_fixture is False
    assert result.postings == []
    assert "Berlin, Germany" in warning
    assert "not the requested scope remote" in warning
    assert result.location == "remote"


def test_live_failure_with_only_demo_fixture_shows_explicit_empty_state(sandbox, monkeypatch):
    settings = get_settings()
    monkeypatch.setattr(settings, "search_api_key", "test-key", raising=False)

    async def failing_live(_settings, _role_family, _today, _location=None, _label=None, queries=None):
        raise RuntimeError("network down")

    monkeypatch.setattr(search, "_live_discovery", failing_live)
    monkeypatch.setattr(search, "load_last_run", lambda _role: None)
    result = asyncio.run(search.discover_postings("ai-ml"))
    assert result.by_fixture is False
    assert result.postings == []
    assert any("Live search failed" in warning for warning in result.warnings)
    assert any("No live search result" in warning or "Saved results were excluded" in warning for warning in result.warnings)


def test_open_posting_fetches_the_original_page(sandbox, monkeypatch):
    settings = get_settings()
    monkeypatch.setattr(settings, "search_allowed_domains", "example.com", raising=False)
    monkeypatch.setattr(settings, "search_respect_robots", True, raising=False)

    html = """
    <script type="application/ld+json">
    {"@type":"JobPosting","title":"Data Analyst Intern",
     "hiringOrganization":{"name":"Example Co"},
     "description":"Python, SQL and Power BI"}
    </script>
    """

    def handler(request: httpx.Request) -> httpx.Response:
        if request.url.path == "/robots.txt":
            return httpx.Response(200, text="User-agent: *\nAllow: /\n")
        return httpx.Response(200, text=html)

    async def run_open() -> dict:
        transport = httpx.MockTransport(handler)
        async with httpx.AsyncClient(transport=transport) as client:
            return await search._open_posting(
                client,
                {"url": "https://example.com/job/1", "title": "Data Analyst | Site", "content": "snippet"},
                date(2026, 12, 3),
            )

    posting = asyncio.run(run_open())
    assert posting["title"] == "Data Analyst Intern"
    assert posting["company"] == "Example Co"
    assert posting["validationStatus"] == "Verified active"
    assert {item["skill"] for item in posting["requirements"]} >= {"Python", "SQL"}


def test_open_posting_http_404_is_expired(sandbox, monkeypatch):
    settings = get_settings()
    monkeypatch.setattr(settings, "search_allowed_domains", "example.com", raising=False)
    monkeypatch.setattr(settings, "search_respect_robots", True, raising=False)

    def handler(request: httpx.Request) -> httpx.Response:
        if request.url.path == "/robots.txt":
            return httpx.Response(200, text="User-agent: *\nAllow: /\n")
        return httpx.Response(404, text="gone")

    async def run_open() -> dict:
        transport = httpx.MockTransport(handler)
        async with httpx.AsyncClient(transport=transport) as client:
            return await search._open_posting(
                client,
                {"url": "https://example.com/job/1", "title": "Gone"},
                date(2026, 12, 3),
            )

    posting = asyncio.run(run_open())
    assert posting["validationStatus"] == "Expired / Not found"
    assert validate_job_posting(posting)["valid"] is False


def test_validation_statuses_are_distinct():
    base = {
        "company": "A",
        "title": "ML",
        "originalUrl": "https://example.com/1",
        "requirements": [{"skill": "Python"}],
    }
    assert validate_job_posting({**base, "validationStatus": "Expired"})["status"] == "Expired"
    assert (
        validate_job_posting({**base, "validationStatus": "Inaccessible"})["status"]
        == "Inaccessible"
    )
    assert (
        validate_job_posting(
            {**base, "validationStatus": "Unverifiable / Page opened, no requirements"}
        )["status"]
        == "Unverifiable / Snippet only"
    )


def test_demo_fixture_fallback_respects_explicit_role_families_when_enabled(sandbox, monkeypatch):
    settings = get_settings()
    assert settings.search_respect_robots is True
    monkeypatch.setattr(settings, "allow_demo_fixture", True, raising=False)

    ai_result = asyncio.run(search.discover_postings("ai-ml", "worldwide"))
    assert ai_result.is_static_fixture is True
    assert ai_result.postings
    assert "static sample" in " ".join(ai_result.warnings).lower()

    custom_result = asyncio.run(search.discover_postings("underwater-welder", "worldwide"))
    assert custom_result.postings == []
    assert custom_result.is_static_fixture is False


def test_serpapi_google_jobs_parses_structured_postings(sandbox, monkeypatch):
    settings = get_settings()
    monkeypatch.setattr(settings, "serpapi_api_key", "test-serpapi-key", raising=False)
    monkeypatch.setattr(settings, "serpapi_max_pages", 1, raising=False)
    # This test parses a single standard Google Jobs page; force the strategy so
    # a local .env cannot switch discovery to Deep Search.
    monkeypatch.setattr(settings, "serpapi_strategy", "standard", raising=False)

    payload = {
        "jobs_results": [
            {
                "title": "Sous Chef",
                "company_name": "Grand Hotel Jakarta",
                "location": "Jakarta, Indonesia",
                "via": "via JobStreet",
                "detected_extensions": {
                    "posted_at": "3 days ago",
                    "schedule_type": "Full-time",
                },
                "description": "Lead kitchen operations, food safety HACCP compliance, and menu development.",
                "job_highlights": [
                    {
                        "title": "Qualifications",
                        "items": [
                            "Culinary diploma or equivalent",
                            "Food safety and HACCP knowledge",
                        ],
                    }
                ],
                "apply_options": [
                    {"title": "JobStreet", "link": "https://id.jobstreet.com/job/999111"}
                ],
            }
        ]
    }
    captured_params: dict[str, str] = {}

    def handler(request: httpx.Request) -> httpx.Response:
        captured_params.update(dict(request.url.params))
        return httpx.Response(200, json=payload)

    real_client = httpx.AsyncClient

    def client_factory(*args, **kwargs):
        kwargs["transport"] = httpx.MockTransport(handler)
        return real_client(*args, **kwargs)

    monkeypatch.setattr(search.httpx, "AsyncClient", client_factory)

    result = asyncio.run(search.discover_postings("chef", "Indonesia", query_label="Chef"))
    assert result.provider == "Google Jobs (SerpApi)"
    assert result.by_fixture is False
    assert captured_params["engine"] == "google_jobs"
    assert captured_params["q"] == "Chef"
    assert captured_params["location"] == "Indonesia"
    assert captured_params["gl"] == "id"
    assert len(result.postings) == 1
    job = result.postings[0]
    assert job["title"] == "Sous Chef"
    assert job["company"] == "Grand Hotel Jakarta"
    assert job["source"] == "JobStreet (Google Jobs)"
    assert job["originalUrl"] == "https://id.jobstreet.com/job/999111"
    assert job["validationStatus"] == "Verified active"
    assert job["requirements"]
