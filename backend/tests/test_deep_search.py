"""Unit tests for Plotos 4-engine SerpApi Deep Search mappers, dedupe, cache, and budget guard."""

from __future__ import annotations

import os
from datetime import date, timedelta
import unittest
from unittest.mock import patch

from sqlalchemy import create_engine
from sqlalchemy.orm import sessionmaker

os.environ.setdefault("PLOTOS_DATABASE_URL", "sqlite:///:memory:")
os.environ.setdefault("PLOTOS_LLM_PROVIDER", "none")

from app.core.config import Settings
from app.db.base import Base
from app.db.models import SerpApiCache, utcnow
from app.services import deep_search
from app.services.serpapi_engines import (
    FetchedPosting,
    classify_evidence,
    dedupe_fetched_postings,
    fetched_to_posting_dict,
    filter_postings,
    is_us_location,
    map_glassdoor_job,
    map_google_job,
    map_indeed_job,
    map_upwork_job,
)

TODAY = date(2026, 12, 6)
RETRIEVED_AT = "2026-12-06T03:00:00+00:00"


class SerpApiEngineMapperTests(unittest.TestCase):
    def test_google_job_maps_full_evidence_and_highlights(self) -> None:
        item = {
            "title": "Barista",
            "company_name": "Starbucks",
            "location": "Austin, TX",
            "via": "via Starbucks Careers",
            "description": (
                "Prepare handcrafted espresso beverages, uphold coffee quality standards, "
                "maintain clean equipment, support POS register operations, greet guests warmly, "
                "and collaborate across morning shift teams in a fast-paced specialty coffee bar "
                "environment while following food safety procedures and inventory rotation standards."
            ),
            "job_highlights": [
                {
                    "title": "Qualifications",
                    "items": [
                        "Ability to learn espresso calibration and POS workflows",
                        "Strong customer service and team reliability",
                    ],
                }
            ],
            "detected_extensions": {
                "posted_at": "3 days ago",
                "schedule_type": "Part-time",
                "salary": "$16-$18 an hour",
            },
            "apply_options": [
                {"title": "Apply on Starbucks", "link": "https://careers.starbucks.com/job/123?utm_source=google"}
            ],
        }

        posting = map_google_job(item, TODAY, RETRIEVED_AT, "Austin, TX")
        self.assertIsNotNone(posting)
        assert posting is not None
        self.assertEqual(posting.source_engine, "google_jobs")
        self.assertEqual(posting.evidence_level, "full")
        self.assertEqual(posting.company, "Starbucks")
        self.assertEqual(posting.city, "austin")
        self.assertEqual(posting.posted_at, (TODAY - timedelta(days=3)).isoformat())
        self.assertEqual(len(posting.highlights), 1)
        self.assertIsNotNone(posting.salary)
        assert posting.salary is not None
        self.assertEqual(posting.salary.period, "hourly")

    def test_glassdoor_job_preserves_hourly_period_and_platform_tags(self) -> None:
        item = {
            "title": "Software Engineer Intern",
            "company_name": "Intuit",
            "location": "Mountain View, CA",
            "company_rating": "4.2",
            "salary": "$38 - $45/hr",
            "salary_range": {"min": 38, "max": 45, "period": "hourly", "currency": "USD"},
            "skills": ["Python", "SQL", "FastAPI", "React"],
            "snippet": "Work on TurboTax backend services with Python and SQL pipelines.",
            "days_since_posted": 5,
            "link": "https://www.glassdoor.com/job-listing/intuit-123",
        }

        posting = map_glassdoor_job(item, TODAY, RETRIEVED_AT, "Mountain View, CA")
        self.assertIsNotNone(posting)
        assert posting is not None
        self.assertEqual(posting.source_engine, "glassdoor_jobs")
        self.assertEqual(posting.evidence_level, "partial")
        self.assertEqual(posting.company_rating, 4.2)
        self.assertEqual(posting.platform_tags, ["Python", "SQL", "FastAPI", "React"])
        self.assertEqual(posting.posted_at, (TODAY - timedelta(days=5)).isoformat())
        self.assertIsNotNone(posting.salary)
        assert posting.salary is not None
        self.assertEqual(posting.salary.period, "hourly")
        self.assertEqual(posting.salary.min, 38.0)
        self.assertEqual(posting.salary.max, 45.0)

        as_dict = fetched_to_posting_dict(posting, TODAY)
        self.assertEqual(as_dict["validationStatus"], "Verified active")
        req_skills = {r["skill"] for r in as_dict["requirements"]}
        self.assertTrue({"Python", "SQL", "FastAPI", "React"}.issubset(req_skills))

    def test_indeed_first_full_description_drops_sponsored_flags_uncertain_salary_and_old(self) -> None:
        sponsored_item = {
            "title": "Sponsored Role",
            "company_name": "Ad Corp",
            "location": "Dallas, TX",
            "sponsored": True,
            "description": "Sponsored role description " * 20,
        }
        self.assertIsNone(map_indeed_job(sponsored_item, TODAY, RETRIEVED_AT))

        hilton_first = {
            "title": "Front Desk Agent",
            "company_name": "Hilton",
            "location": "Austin, TX",
            "description": (
                "Welcome arriving hotel guests, handle check-in and check-out workflows, manage "
                "room assignments in OnQ PMS, resolve billing inquiries, coordinate housekeeping "
                "priorities, and deliver hospitable service throughout peak evening shifts across "
                "all guest touchpoints, group block check-ins, VIP amenities, and loyalty requests."
            ),
            "posted_at": "2 days ago",
            "salary": "$18 - $21 an hour",
            "salary_range": {"min": 18, "max": 21, "period": "hourly", "currency": "USD"},
            "link": "https://www.indeed.com/viewjob?jk=abc123",
        }
        p1 = map_indeed_job(hilton_first, TODAY, RETRIEVED_AT)
        self.assertIsNotNone(p1)
        assert p1 is not None
        self.assertEqual(p1.evidence_level, "full")

        hershey_driver = {
            "title": "CDL Delivery Driver",
            "company_name": "Hershey",
            "location": "Hershey, PA",
            "description": "Deliver regional confectionery routes with tractor-trailer equipment and unload pallets safely. " * 4,
            "salary": "$0.62 per mile",
            "salary_range": {"min": 16.25, "max": 18.5, "period": "hourly", "currency": "USD"},
            "posted_at": "30+ days ago",
            "posted_date": "2025-04-23",
            "link": "https://www.indeed.com/viewjob?jk=hershey1",
        }
        p2 = map_indeed_job(hershey_driver, TODAY, RETRIEVED_AT)
        self.assertIsNotNone(p2)
        assert p2 is not None
        self.assertIsNotNone(p2.salary)
        assert p2.salary is not None
        self.assertTrue(p2.salary.uncertain)
        self.assertEqual(p2.salary.raw, "")
        self.assertIsNone(p2.salary.min)
        self.assertIsNone(p2.salary.max)

        kept, older = filter_postings([p2], "Delivery Driver", TODAY, fresh_days=30)
        self.assertEqual(len(kept), 0)
        self.assertEqual(len(older), 1)
        self.assertTrue(older[0].is_older)

    def test_upwork_job_marks_project_budget_and_client_metadata(self) -> None:
        item = {
            "title": "Build FastAPI Backend Endpoint",
            "description": (
                "Need an experienced Python FastAPI developer to build an async PostgreSQL REST "
                "service with OpenAPI schema validation, pytest test suite, and deployment config "
                "for our analytics microservice and CI/CD pipeline."
            ),
            "budget": 15.0,
            "job_type": "Fixed price",
            "experience_level": "Intermediate",
            "skills": ["Python", "FastAPI", "PostgreSQL"],
            "posted_at": "1 day ago",
            "link": "https://www.upwork.com/jobs/~01abcdef",
        }
        posting = map_upwork_job(item, TODAY, RETRIEVED_AT)
        self.assertIsNotNone(posting)
        assert posting is not None
        self.assertEqual(posting.source_engine, "upwork_jobs")
        self.assertIsNotNone(posting.salary)
        assert posting.salary is not None
        self.assertTrue(posting.salary.is_project_budget)
        self.assertEqual(posting.salary.period, "fixed")
        self.assertEqual(posting.salary.min, 15.0)
        self.assertEqual(posting.salary.max, 15.0)

        hourly_item = {
            "title": "React Frontend Freelancer",
            "description": "Short bugfix task",
            "hourly_budget": {"min": 25, "max": 40},
            "job_type": "Hourly",
            "link": "https://www.upwork.com/jobs/~02hourly",
        }
        hourly_posting = map_upwork_job(hourly_item, TODAY, RETRIEVED_AT)
        self.assertIsNotNone(hourly_posting)
        assert hourly_posting is not None
        assert hourly_posting.salary is not None
        self.assertTrue(hourly_posting.salary.is_project_budget)
        self.assertEqual(hourly_posting.salary.period, "hourly")
        self.assertEqual(hourly_posting.salary.min, 25.0)
        self.assertEqual(hourly_posting.salary.max, 40.0)


class DedupeAndFilteringTests(unittest.TestCase):
    def test_ramp_company_subset_merges_and_backfills(self) -> None:
        glassdoor_partial = FetchedPosting(
            title="Junior Data Analyst",
            company="Ramp Financial",
            company_norm="ramp financial",
            location="New York, NY",
            city="new york",
            description="Analyze card spend trends with SQL.",
            source_engine="glassdoor_jobs",
            source_url="https://glassdoor.com/ramp-1",
            retrieved_at=RETRIEVED_AT,
            company_rating=4.6,
            platform_tags=["SQL", "Looker"],
            evidence_level="partial",
        )
        google_full = FetchedPosting(
            title="Junior Data Analyst",
            company="Ramp",
            company_norm="ramp",
            location="New York, NY",
            city="new york",
            description="A" * 350,
            highlights=[{"title": "Requirements", "items": ["SQL", "dbt"]}],
            source_engine="google_jobs",
            source_url="https://jobs.ramp.com/123?utm_source=google",
            retrieved_at=RETRIEVED_AT,
            evidence_level="full",
        )

        deduped, removed = dedupe_fetched_postings([glassdoor_partial, google_full])
        self.assertEqual(removed, 1)
        self.assertEqual(len(deduped), 1)
        winner = deduped[0]
        self.assertEqual(winner.evidence_level, "full")
        self.assertEqual(winner.company_rating, 4.6)
        self.assertEqual(winner.platform_tags, ["SQL", "Looker"])

    def test_uncle_giuseppes_different_cities_do_not_merge(self) -> None:
        levittown = FetchedPosting(
            title="Store Clerk",
            company="Uncle Giuseppe's Marketplace",
            company_norm="uncle giuseppes marketplace",
            location="Levittown, NY",
            city="levittown",
            description="B" * 350,
            source_engine="google_jobs",
            source_url="https://example.com/1",
            retrieved_at=RETRIEVED_AT,
            evidence_level="full",
        )
        bohemia = FetchedPosting(
            title="Store Clerk",
            company="Uncle Giuseppe's",
            company_norm="uncle giuseppes",
            location="Bohemia, NY",
            city="bohemia",
            description="C" * 350,
            source_engine="indeed_jobs",
            source_url="https://example.com/2",
            retrieved_at=RETRIEVED_AT,
            evidence_level="full",
        )

        deduped, removed = dedupe_fetched_postings([levittown, bohemia])
        self.assertEqual(removed, 0)
        self.assertEqual(len(deduped), 2)

    def test_canonical_url_and_title_similarity_dedupe(self) -> None:
        p1 = FetchedPosting(
            title="Backend Software Engineer",
            company="Acme Labs",
            company_norm="acme labs",
            location="Austin, TX",
            city="austin",
            description="D" * 350,
            apply_url="https://boards.greenhouse.io/acme/jobs/42?utm_campaign=summer&gh_src=abc",
            source_engine="google_jobs",
            source_url="https://google.com/jobs/1",
            retrieved_at=RETRIEVED_AT,
            evidence_level="full",
        )
        p2 = FetchedPosting(
            title="Backend Software Engineers",
            company="Acme Labs Inc.",
            company_norm="acme labs",
            location="Austin, TX",
            city="austin",
            description="Short snippet",
            apply_url="https://boards.greenhouse.io/acme/jobs/42",
            source_engine="glassdoor_jobs",
            source_url="https://glassdoor.com/jobs/99",
            retrieved_at=RETRIEVED_AT,
            evidence_level="partial",
        )
        deduped, removed = dedupe_fetched_postings([p1, p2])
        self.assertEqual(removed, 1)
        self.assertEqual(len(deduped), 1)

    def test_classify_evidence_and_filter_postings(self) -> None:
        self.assertEqual(classify_evidence("short", [], ["SQL"]), "partial")
        self.assertEqual(classify_evidence("tiny", [], []), "minimal")
        self.assertEqual(classify_evidence("x" * 320, [], []), "full")

        fresh = FetchedPosting(
            title="Data Analyst",
            company="FinCo",
            company_norm="finco",
            location="Jakarta, Indonesia",
            city="jakarta",
            description="x" * 320,
            posted_at=(TODAY - timedelta(days=5)).isoformat(),
            source_engine="google_jobs",
            source_url="https://example.com/fresh",
            retrieved_at=RETRIEVED_AT,
            evidence_level="full",
        )
        old = FetchedPosting(
            title="Data Analyst",
            company="LegacyCo",
            company_norm="legacyco",
            location="Jakarta, Indonesia",
            city="jakarta",
            description="x" * 320,
            posted_at=(TODAY - timedelta(days=45)).isoformat(),
            source_engine="glassdoor_jobs",
            source_url="https://example.com/old",
            retrieved_at=RETRIEVED_AT,
            evidence_level="full",
            is_older=True,
        )
        minimal = FetchedPosting(
            title="Data Analyst",
            company="ThinCo",
            company_norm="thinco",
            location="Jakarta, Indonesia",
            city="jakarta",
            description="Too short",
            source_engine="indeed_jobs",
            source_url="https://example.com/thin",
            retrieved_at=RETRIEVED_AT,
            evidence_level="minimal",
        )

        kept, older = filter_postings([fresh, old, minimal], "Data Analyst", TODAY, fresh_days=30)
        self.assertEqual(len(kept), 1)
        self.assertEqual(kept[0].company, "FinCo")
        self.assertEqual(len(older), 1)
        self.assertEqual(older[0].company, "LegacyCo")


class BudgetCircuitCacheAndOrchestratorTests(unittest.TestCase):
    def setUp(self) -> None:
        self.engine = create_engine("sqlite:///:memory:", future=True)
        Base.metadata.create_all(bind=self.engine)
        self.TestingSession = sessionmaker(bind=self.engine, autoflush=False, autocommit=False)
        self.session_patch = patch.object(deep_search, "SessionLocal", self.TestingSession)
        self.session_patch.start()
        deep_search.reset_circuit_breakers()
        deep_search.reset_query_plan_cache()

    def tearDown(self) -> None:
        self.session_patch.stop()
        deep_search.reset_circuit_breakers()
        deep_search.reset_query_plan_cache()
        self.engine.dispose()

    def test_budget_tiers_and_us_location(self) -> None:
        self.assertEqual(deep_search.get_budget_tier(0, 250), "full")
        self.assertEqual(deep_search.get_budget_tier(174, 250), "full")
        self.assertEqual(deep_search.get_budget_tier(175, 250), "light")
        self.assertEqual(deep_search.get_budget_tier(224, 250), "light")
        self.assertEqual(deep_search.get_budget_tier(225, 250), "google_only")
        self.assertEqual(deep_search.get_budget_tier(244, 250), "google_only")
        self.assertEqual(deep_search.get_budget_tier(245, 250), "disabled")
        self.assertEqual(deep_search.get_budget_tier(250, 250), "disabled")

        self.assertTrue(is_us_location("Austin, TX"))
        self.assertTrue(is_us_location("United States"))
        self.assertFalse(is_us_location("Jakarta, Indonesia"))

    def test_circuit_breaker_opens_on_three_failures_and_resets_on_success(self) -> None:
        self.assertFalse(deep_search.is_engine_circuit_open("google_jobs", now_ts=100.0))
        self.assertFalse(deep_search.record_engine_failure("google_jobs", now_ts=101.0))
        self.assertFalse(deep_search.record_engine_failure("google_jobs", now_ts=102.0))
        self.assertTrue(deep_search.record_engine_failure("google_jobs", now_ts=103.0))
        self.assertTrue(deep_search.is_engine_circuit_open("google_jobs", now_ts=120.0))
        # Expired after 10 min cooldown (600s)
        self.assertFalse(deep_search.is_engine_circuit_open("google_jobs", now_ts=800.0))

        deep_search.record_engine_failure("indeed_jobs", now_ts=200.0)
        deep_search.record_engine_success("indeed_jobs")
        self.assertFalse(deep_search.record_engine_failure("indeed_jobs", now_ts=201.0))

    def test_global_cache_and_stale_while_error(self) -> None:
        key = deep_search.build_cache_key("deep_bundle", "Backend Engineer", "Austin, TX")
        payload = {
            "postings": [{"title": "Backend Engineer", "company": "Acme"}],
            "olderPostings": [],
            "provider": "Deep Search (SerpApi)",
            "telemetry": {"enginesCalled": ["google_jobs"], "creditsUsed": 3},
        }
        deep_search.write_serpapi_cache(
            key,
            engine="deep_bundle",
            query="Backend Engineer",
            location="Austin, TX",
            payload=payload,
            is_demo=False,
            ttl_hours=24,
        )
        fresh = deep_search.read_serpapi_cache(key)
        self.assertIsNotNone(fresh)
        assert fresh is not None
        self.assertEqual(len(fresh["postings"]), 1)

        # Force cache expiration while remaining within 7-day stale window
        with self.TestingSession() as db:
            row = db.query(SerpApiCache).filter(SerpApiCache.cache_key == key).one()
            row.expires_at = utcnow() - timedelta(hours=2)
            row.retrieved_at = utcnow() - timedelta(days=2)
            db.commit()

        self.assertIsNone(deep_search.read_serpapi_cache(key))
        stale = deep_search.read_stale_serpapi_cache("Backend Engineer", "Austin, TX")
        self.assertIsNotNone(stale)
        assert stale is not None
        self.assertTrue(stale["stale"])

    def test_run_deep_search_orchestrates_parallel_engines_and_cache_hit(self) -> None:
        def fake_call_serpapi_raw(engine: str, params: dict, *, settings: Settings, user_id: str | None = None):
            if engine == "google_jobs":
                if not params.get("next_page_token"):
                    return {
                        "jobs_results": [
                            {
                                "title": "Data Analyst",
                                "company_name": "Ramp",
                                "location": "Austin, TX",
                                "description": (
                                    "Analyze SQL data warehouses, build Looker dashboards, write dbt "
                                    "models, partner with finance stakeholders, automate reporting "
                                    "pipelines, monitor KPIs, and ship accurate operational metrics "
                                    "weekly across finance, risk, compliance, accounting reconciliation, "
                                    "cohort profitability analysis, and treasury domains."
                                ),
                                "detected_extensions": {"posted_at": "2 days ago"},
                                "apply_options": [{"link": "https://ramp.com/jobs/data-1"}],
                            }
                        ],
                        "serpapi_pagination": {"next_page_token": "tok_p2"},
                    }
                return {
                    "jobs_results": [
                        {
                            "title": "Data Analyst II",
                            "company_name": "Toast",
                            "location": "Austin, TX",
                            "description": (
                                "Build analytics tables in Snowflake, maintain BI dashboards, and "
                                "support restaurant merchant reporting across North America while "
                                "collaborating with product managers, finance leaders, and data "
                                "engineering teams on metric governance, ETL validation, SQL tuning, "
                                "cohort retention tracking, and experiment analysis."
                            ),
                            "detected_extensions": {"posted_at": "4 days ago"},
                            "apply_options": [{"link": "https://toasttab.com/jobs/2"}],
                        }
                    ]
                }
            if engine == "glassdoor_jobs":
                return {
                    "jobs_results": [
                        {
                            "title": "Data Analyst",
                            "company_name": "Ramp Financial",
                            "location": "Austin, TX",
                            "company_rating": "4.5",
                            "skills": ["SQL", "Looker"],
                            "snippet": "Analyze SQL data warehouses and Looker KPIs.",
                            "days_since_posted": 2,
                            "link": "https://glassdoor.com/jobs/ramp-1",
                        },
                        {
                            "title": "Product Data Analyst",
                            "company_name": "Atlassian",
                            "location": "Austin, TX",
                            "company_rating": "4.3",
                            "skills": ["SQL", "Python"],
                            "snippet": "Analyze SQL product KPIs across Jira teams.",
                            "days_since_posted": 6,
                            "link": "https://glassdoor.com/jobs/atlassian-1",
                        },
                    ]
                }
            if engine == "indeed_jobs":
                return {
                    "jobs_results": [
                        {
                            "title": "Junior Data Analyst",
                            "company_name": "Visa",
                            "location": "Austin, TX",
                            "description": (
                                "Query payment transaction datasets with SQL and Python, prepare "
                                "weekly compliance reports, validate merchant settlement trends, "
                                "audit chargeback anomaly patterns, reconcile daily clearing feeds, "
                                "maintain Tableau executive scorecards, document data lineage rules, "
                                "and build automated QA checks across distributed payment rails "
                                "under senior analytics mentorship."
                            ),
                            "posted_at": "1 day ago",
                            "link": "https://indeed.com/viewjob?jk=visa1",
                        }
                    ]
                }
            return {"jobs_results": []}

        settings = Settings(
            serpapi_api_key="test-key",
            serpapi_strategy="deep",
            serpapi_deep_target=2,  # stops cleanly without burning extra variant calls
            serpapi_google_max_pages=2,
            serpapi_monthly_budget=250,
            serpapi_user_daily_miss_limit=5,
        )

        with patch.object(deep_search, "_call_serpapi_raw", side_effect=fake_call_serpapi_raw):
            res = deep_search.run_deep_search(
                "Data Analyst",
                "Austin, TX",
                search_mode="standard",
                user_id="user-1",
                settings=settings,
                today=TODAY,
            )

        self.assertFalse(res.cached)
        self.assertGreaterEqual(res.telemetry["creditsUsed"], 4)  # 2 Google + 1 Glassdoor + 1 Indeed
        self.assertEqual(res.telemetry["duplicatesRemoved"], 1)  # Ramp Financial merged into Ramp
        self.assertEqual(res.telemetry["countsByEvidence"]["full"], 3)
        self.assertEqual(res.telemetry["countsByEvidence"]["partial"], 1)
        self.assertIn("google_jobs", res.telemetry["enginesCalled"])
        self.assertIn("glassdoor_jobs", res.telemetry["enginesCalled"])
        self.assertIn("indeed_jobs", res.telemetry["enginesCalled"])

        # Second identical query should hit global DB cache with 0 SerpApi calls
        with patch.object(deep_search, "_call_serpapi_raw", side_effect=AssertionError("Should hit cache")):
            cached_res = deep_search.run_deep_search(
                "data   analyst",
                "austin, tx",
                search_mode="standard",
                user_id="user-2",
                settings=settings,
                today=TODAY,
            )
        self.assertTrue(cached_res.cached)
        self.assertEqual(cached_res.telemetry["creditsUsed"], 0)
        self.assertEqual(len(cached_res.postings), len(res.postings))

    def test_resolve_query_plan_dynamic_llm_and_structural_fallback(self) -> None:
        # 1. When LLM is disabled ("none"), structural fallback works with zero hardcoded lists
        no_llm_settings = Settings(llm_provider="none", llm_api_key=None)
        fb_plan = deep_search.resolve_query_plan(
            "Geothermal Reservoir Engineer",
            "Bandar Lampung, Indonesia",
            settings=no_llm_settings,
        )
        self.assertIsNone(fb_plan.gl)
        self.assertFalse(fb_plan.is_us)
        self.assertEqual(fb_plan.location_expansions, ["Indonesia"])
        self.assertEqual(fb_plan.title_variants, [])

        # 2. When LLM is enabled, resolve_query_plan uses LLM output dynamically and caches it
        from app.services import llm_requirements

        llm_settings = Settings(llm_provider="deepseek", llm_api_key="fake-llm-key")
        mocked_plan = deep_search.SearchQueryPlan(
            gl="ID",
            is_us=False,
            location_expansions=["Bandar Lampung", "Lampung", "Indonesia", "Worldwide"],
            title_variants=["Geothermal Reservoir Engineer", "Geothermal Engineer", "Reservoir Engineer"],
        )
        with patch.object(llm_requirements, "_generate", return_value=mocked_plan) as gen_mock:
            dyn_plan = deep_search.resolve_query_plan(
                "Geothermal Reservoir Engineer",
                "Bandar Lampung",
                settings=llm_settings,
            )
            self.assertEqual(gen_mock.call_count, 1)
            self.assertEqual(dyn_plan.gl, "id")
            self.assertFalse(dyn_plan.is_us)
            self.assertEqual(dyn_plan.location_expansions, ["Lampung", "Indonesia"])
            self.assertEqual(dyn_plan.title_variants, ["Geothermal Engineer", "Reservoir Engineer"])

            # Second call hits memory/DB cache without another LLM call
            cached_plan = deep_search.resolve_query_plan(
                "geothermal reservoir engineer",
                "bandar lampung",
                settings=llm_settings,
            )
            self.assertEqual(gen_mock.call_count, 1)
            self.assertEqual(cached_plan, dyn_plan)

    def test_run_deep_search_uses_llm_plan_for_gl_and_low_result_expansion(self) -> None:
        from app.services import llm_requirements

        observed_calls: list[tuple[str, dict]] = []

        def fake_call_serpapi_raw(engine: str, params: dict, *, settings: Settings, user_id: str | None = None):
            observed_calls.append((engine, dict(params)))
            if engine == "google_jobs" and params.get("location") == "Indonesia":
                return {
                    "jobs_results": [
                        {
                            "title": "Geothermal Engineer",
                            "company_name": "Star Energy Geothermal",
                            "location": "Jakarta, Indonesia",
                            "description": "G" * 350,
                            "detected_extensions": {"posted_at": "1 day ago"},
                            "apply_options": [{"link": "https://starenergy.co.id/jobs/geo-1"}],
                        }
                    ]
                }
            return {"jobs_results": []}

        llm_settings = Settings(
            serpapi_api_key="test-key",
            llm_provider="deepseek",
            llm_api_key="fake-llm-key",
            serpapi_strategy="deep",
            serpapi_deep_target=5,
            serpapi_google_max_pages=1,
            serpapi_monthly_budget=250,
            serpapi_user_daily_miss_limit=5,
        )
        llm_plan = deep_search.SearchQueryPlan(
            gl="id",
            is_us=False,
            location_expansions=["Indonesia"],
            title_variants=["Geothermal Engineer"],
        )

        with patch.object(llm_requirements, "_generate", return_value=llm_plan), patch.object(
            deep_search, "_call_serpapi_raw", side_effect=fake_call_serpapi_raw
        ):
            res = deep_search.run_deep_search(
                "Geothermal Reservoir Engineer",
                "Bandar Lampung",
                search_mode="standard",
                user_id="user-id-1",
                settings=llm_settings,
                today=TODAY,
            )

        google_calls = [params for eng, params in observed_calls if eng == "google_jobs"]
        self.assertTrue(any(p.get("gl") == "id" and p.get("location") == "Bandar Lampung" for p in google_calls))
        self.assertTrue(any(p.get("gl") == "id" and p.get("location") == "Indonesia" for p in google_calls))
        self.assertTrue(any(p.get("q") == "Geothermal Engineer" for p in google_calls))
        self.assertEqual(res.telemetry["queryPlan"]["gl"], "id")
        self.assertEqual(len(res.postings), 1)
        self.assertEqual(res.postings[0]["company"], "Star Energy Geothermal")


if __name__ == "__main__":
    unittest.main()
