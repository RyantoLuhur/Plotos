from functools import lru_cache
from pathlib import Path

from pydantic_settings import BaseSettings, SettingsConfigDict

BACKEND_DIR = Path(__file__).resolve().parents[2]


class Settings(BaseSettings):
    """Runtime configuration, loaded from environment variables or backend/.env."""

    model_config = SettingsConfigDict(
        env_file=BACKEND_DIR / ".env",
        env_file_encoding="utf-8",
        env_prefix="PLOTOS_",
        extra="ignore",
    )

    app_name: str = "Plotos API"
    environment: str = "development"
    auth_enabled: bool | None = None
    api_prefix: str = "/api"

    # SQLite by default. Swap the URL for Postgres without touching the models.
    database_url: str = f"sqlite:///{(BACKEND_DIR / 'plotos.db').as_posix()}"
    runtime_data_dir: Path = BACKEND_DIR / ".runtime"

    # Comma separated so it stays readable in .env files.
    cors_origins: str = "http://localhost:5173,http://127.0.0.1:5173"
    cors_origin_regex: str | None = r"^https://plotos(?:-[a-z0-9-]+)?\.vercel\.app$"

    # Optional live search. SerpApi Deep Search (4 engines) is preferred when
    # configured; otherwise Tavily is used; with no key the saved run is used.
    search_provider: str = "tavily"
    search_api_key: str | None = None
    serpapi_api_key: str | None = None
    serpapi_engines: str = "google_jobs,glassdoor_jobs,indeed_jobs"
    serpapi_strategy: str = "deep"
    serpapi_deep_target: int = 25
    serpapi_title_variants: int = 2
    serpapi_min_desc_chars: int = 300
    serpapi_google_max_pages: int = 2
    serpapi_max_pages: int = 1
    serpapi_fresh_days: int = 30
    serpapi_cache_ttl_hours: int = 24
    # How long a completed Explore run may be cloned for an identical canonical
    # role/location. 0 disables run-level reuse.
    explore_reuse_ttl_hours: int = 24
    serpapi_monthly_budget: int = 250
    serpapi_engine_timeout_s: float = 10.0
    serpapi_parallel_engines: str = "google_jobs,glassdoor_jobs"
    serpapi_freelance_enabled: bool = True
    serpapi_user_daily_miss_limit: int = 0
    # Only these domains may be queried/opened. LinkedIn and Glassdoor are
    # included, but they are accessed only through channels their terms allow
    # (official API, partner feed or search result pages) and are still subject
    # to the robots.txt check below.
    # Open discovery: when true, any http(s) job page is accepted; the LLM
    # relevance filter decides whether it belongs in the result set.
    search_allow_all_domains: bool = True
    search_allowed_domains: str = (
        "linkedin.com,glassdoor.com,jobstreet.com,jobstreet.com.my,"
        "my.jobstreet.com,jobstreet.com.sg,jobstreet.co.id,jobstreet.com.ph,"
        "adzuna.com,adzuna.com.my,adzuna.com.sg,adzuna.com.hk,"
        "jooble.org,my.jooble.org,indeed.com,indeed.com.my,indeed.com.sg,"
        "jobsdb.com,my.jobsdb.com,sg.jobsdb.com,hk.jobsdb.com,"
        "seek.com,seek.com.my,seek.com.au,foundit.com.my,foundit.in,"
        "naukri.com,monster.com,careerbuilder.com,dice.com,ziprecruiter.com,"
        "jora.com,trovit.com,jobrapido.com,kalibrr.id,loker.id,"
        "greenhouse.io,lever.co,workdayjobs.com,myworkdayjobs.com,"
        "smartrecruiters.com,ashbyhq.com,bamboohr.com,recruitee.com,"
        "teamtailor.com,workable.com,greenhouse.io,jobs.ashbyhq.com"
    )
    # Country, city, region, "worldwide" or "remote". No country is privileged.
    search_location: str = "worldwide"
    # Honour robots.txt before opening an original posting (PRD §7.3 & §10).
    search_respect_robots: bool = True
    # Offline demo fallback: disabled by default so live mode never presents the
    # static Malaysia fixture as live search results. Tests/offline demos enable it.
    allow_demo_fixture: bool = False
    search_cache_ttl_minutes: int = 360
    # Reuse a completed full assessment for the same canonical search and an
    # unchanged profile. 0 disables run-level reuse (searches still hit the
    # cross-user posting cache). Reassess runs are never reused.
    run_reuse_ttl_minutes: int = 1440
    # Reuse job listings (postings + requirements) from any completed run for
    # the same canonical search. Matches are still recomputed per user.
    assessment_postings_reuse_hours: int = 24
    search_max_results: int = 30
    search_fetch_timeout_seconds: float = 8.0
    search_user_agent: str = "Plotos/0.1 (competition MVP; contact: team@plotos.local)"
    # Soft budget for the whole job-search node. When it elapses, work stops
    # starting and whatever was collected is returned, flagged as partial.
    # 0 disables the budget (tests and offline fixtures).
    search_soft_deadline_seconds: float = 35.0

    # LangGraph agents. "none" keeps the pipeline fully deterministic (offline
    # demo). Set provider to deepseek, google_genai, or openai and supply a key
    # to enable the LLM agents; every number is still computed by Python tools.
    llm_provider: str = "none"
    llm_model: str = "deepseek-flash"
    # Extraction and routine mapping use a fast/cheap model (deepseek-flash).
    extraction_model: str = "deepseek-flash"
    llm_api_key: str | None = None
    # Optional custom base URL (defaults to https://api.deepseek.com for deepseek).
    llm_base_url: str | None = None
    # Disable DeepSeek thinking mode by default for lower latency and token cost.
    llm_thinking_enabled: bool = False
    llm_temperature: float = 0.2
    llm_timeout_seconds: float = 20.0
    # Batch extraction returns many structured items per call, so it needs a
    # longer read timeout and an explicit output cap to avoid truncated JSON.
    # Kept below the node's soft deadline so one slow batch cannot dominate.
    llm_extraction_timeout_seconds: float = 28.0
    llm_extraction_max_tokens: int = 8000
    llm_max_retries: int = 1
    llm_max_tool_rounds: int = 3
    # Supplementary narrative prose calls inside assessment graph nodes.
    # Disabled by default so Step 3 job search stays fast while core AI
    # (CV/curriculum parsing, query planning, relevance filter, requirement
    # extraction, curriculum coverage mapping, and roadmap generation) stays on.
    llm_agent_notes: bool = False

    # SSE scaffold pacing. Set to 0 in tests.
    pipeline_stage_delay: float = 0.0
    # Whole-pipeline slots (cheap steps: cache hits, parsing, matching).
    max_concurrent_runs: int = 4
    # Slots for live job discovery only (the slow, paid part of a run).
    max_concurrent_searches: int = 2
    explore_max_concurrency: int = 3
    public_rate_limit_per_minute: int = 30
    episodic_memory_limit: int = 50

    # Uploads
    max_upload_bytes: int = 5 * 1024 * 1024

    # Learning-link search. YouTube Data API supplies videos and either Google
    # Custom Search or Tavily supplies web results. With no key the curated
    # fallback is used, so the demo still works offline.
    youtube_api_key: str | None = None
    google_cse_api_key: str | None = None
    google_cse_id: str | None = None
    link_search_api_key: str | None = None  # falls back to search_api_key (Tavily)
    link_search_max_results: int = 10
    link_limit: int = 5
    link_search_timeout: float = 12.0
    link_cache_ttl_minutes: int = 720

    # Cost accounting. Rates are configuration, not hard-coded vendor prices.
    # Defaults reflect DeepSeek-V4.1-Flash peak cache-miss upper bounds
    # ($0.30 / 1M input, $1.20 / 1M output) for conservative RM150 budgeting.
    search_cost_per_call_usd: float = 0.008
    youtube_cost_per_call_usd: float = 0.0
    google_cse_cost_per_call_usd: float = 0.005
    web_link_cost_per_call_usd: float = 0.008
    llm_input_cost_per_1k_usd: float = 0.0003
    llm_output_cost_per_1k_usd: float = 0.0012
    # Competition reimbursement cap is RM150 per team.
    budget_rm: float = 150.0
    usd_to_rm: float = 4.70

    # Live link verification for learning resources. Off by default so the demo
    # works offline; the curated catalog records a last_checked date either way.
    check_links: bool = False
    link_check_timeout: float = 6.0

    @property
    def cors_origin_list(self) -> list[str]:
        return [origin.strip() for origin in self.cors_origins.split(",") if origin.strip()]

    @property
    def is_sqlite(self) -> bool:
        return self.database_url.startswith("sqlite")

    @property
    def requires_auth(self) -> bool:
        if self.auth_enabled is not None:
            return self.auth_enabled
        return True


@lru_cache
def get_settings() -> Settings:
    return Settings()
