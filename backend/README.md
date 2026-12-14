# Plotos — Backend

FastAPI + Pydantic v2 + SQLAlchemy 2.0 backend for the Plotos competition MVP.
SQLite by default (Postgres-ready), CORS for the Vite dev server, and an SSE stream the
UI uses to show each agent working.

Deterministic scoring and analysis can run offline; uploaded PDF extraction uses Gemini:

- CV and curriculum PDF bytes are sent directly to Gemini for structured extraction. Set
  `PLOTOS_LLM_PROVIDER=google_genai` and `PLOTOS_LLM_API_KEY`. PDFs are processed
  for the request and are not persisted by the upload endpoint.
- Job discovery uses Tavily live search when configured, then a cached successful run;
  the bundled 19-row fixture is only a static demo fallback and is never presented as live.
  A custom role with no matching saved sample returns an explicit empty result.
- Scoring, demand, gap priority, curriculum coverage and roadmap totals are computed
  in Python. Learning links come from YouTube + web search when a key is configured,
  ranked and capped at five per node, with a curated fallback offline.
- Orchestration uses a fixed LangGraph graph (PRD §8.5) with Profile Analyst, Market
  Intelligence, Evidence Validator and Career Coach nodes. LLM agents are optional; with
  `PLOTOS_LLM_PROVIDER=none` every node still runs using deterministic analysis.

## Quickstart

```powershell
cd D:/Job/backend
python -m venv .venv
.\.venv\Scripts\python.exe -m pip install -r requirements-dev.txt
Copy-Item .env.example .env          # optional; everything has a default
.\.venv\Scripts\python.exe -m uvicorn app.main:app --reload --port 8000
```

- Swagger UI: <http://127.0.0.1:8000/docs>
- Health: <http://127.0.0.1:8000/api/health>
- SQLite file: `backend/plotos.db` (created on first start)

Tests:

```powershell
cd D:/Job/backend
.\.venv\Scripts\python.exe -m pytest -q
```

Smoke tests against a running server:

```powershell
# health -> user -> run -> SSE
.\.venv\Scripts\python.exe scripts\smoke.py

# full MVP flow: upload -> confirm -> assess -> jobs -> gaps -> roadmap
# -> mark -> undo -> find-more -> reassess
.\.venv\Scripts\python.exe scripts\smoke_flow.py
```

## Endpoints

| Method | Path | Purpose |
| --- | --- | --- |
| GET | `/api/health` | Liveness + database check |
| GET | `/api/cost` | Process-wide search, YouTube/web API & model call counts vs. RM150 budget |
| POST | `/api/uploads/cv` | Upload a text-based CV PDF (≤ 5 MB) and get a parsed draft |
| POST | `/api/uploads/curriculum` | Upload a curriculum PDF (titles + years) |
| POST | `/api/users` | Create a user/profile with skills, projects, courses |
| GET | `/api/users/{user_id}` | Fetch profile with skills/projects/courses |
| PATCH | `/api/users/{user_id}` | Edit profile fields (study status, year, role family, ...) |
| PUT | `/api/users/{user_id}/skills` | Replace the confirmed skill list |
| PUT | `/api/users/{user_id}/courses` | Replace the curriculum rows (title + year) |
| PUT | `/api/users/{user_id}/projects` | Replace the project list |
| POST | `/api/users/{user_id}/confirm` | Confirm profile and/or curriculum before analysis |
| DELETE | `/api/users/{user_id}/cv` | Delete CV-derived data after session or on request (`scope=cv` or `all`), keeping courses |
| POST | `/api/users/{user_id}/target-job` | Select the target job (`{"jobId": ...}`) |
| POST | `/api/users/{user_id}/target-role` | Save a free target role + location, then start the assessment (set `startAssessment: false` to only save) |
| POST | `/api/users/{user_id}/reassess` | Re-run discovery for the saved role/location and flag new postings |
| POST | `/api/runs` | Start a `full_assessment` or `reassess` run (accepts `targetRole` / `locationPreference`) |
| GET | `/api/runs/{run_id}` | Run status, result (incl. `cost` block) and persisted events |
| GET | `/api/runs/{run_id}/events` | SSE stream of agent progress |
| GET | `/api/runs/{run_id}/jobs` | Ranked jobs for a run |
| GET | `/api/jobs?runId=...` | Ranked jobs (query form) |
| GET | `/api/jobs/{job_id}` | Job detail incl. requirements |
| GET | `/api/jobs/{job_id}/gaps` | Gaps with `gapId`, priority, demand and curriculum coverage |
| POST | `/api/jobs/{job_id}/roadmap` | Draft one skill roadmap (writes nothing) |
| POST | `/api/jobs/{job_id}/roadmap/save` | Save the draft; `409` unless `replace: true` |
| GET | `/api/jobs/{job_id}/roadmap?skill=...` | Saved roadmap for that user + job + skill |
| GET | `/api/roadmaps/{roadmap_id}` | Roadmap with phases and tasks |
| PATCH | `/api/roadmaps/{rm_id}/tasks/{task_id}` | Mark task, add note/evidence link, undo |
| POST | `/api/roadmaps/{rm_id}/tasks/{task_id}/find-more` | One extra set of links per task |

### Upload limits

- PDF only, text-based (scanned/image-only PDFs are rejected with a clear message).
- Maximum 5 MB (`PLOTOS_MAX_UPLOAD_BYTES`).
- Curriculum rows need only `courseName` + `year`; descriptions/outcomes are optional.

### Confirmation gate

`POST /api/runs` with `kind=full_assessment` returns `409` until the profile is confirmed:

```json
{ "detail": "Confirm the profile first (POST /api/users/{id}/confirm)." }
```

`{"profile": true, "curriculum": true}` sets both confirmation timestamps; at least one
skill is required to confirm the profile.

### JSON contract

Requests accept **snake_case or camelCase**; responses are camelCase to match the React
types (`evidenceType`, `courseName`, `runId`, `matchScore`, ...).

```json
POST /api/users
{
  "name": "Aisyah",
  "studyStatus": "studying",
  "currentYear": "Year 3",
  "targetRole": "Junior AI Engineer",
  "roleFamily": "ai-ml",
  "skills": [
    { "name": "Python", "level": "Intermediate", "evidenceType": "Project evidence" },
    { "skillName": "SQL", "level": "Beginner", "evidenceType": "CV mention" }
  ],
  "courses": [
    { "courseName": "Principles of Database Systems", "year": "Year 3" },
    { "courseName": "MLOps & Model Deployment", "year": "Year 4" }
  ]
}
```

### Task marking

| UI choice | Stored status | Effect |
| --- | --- | --- |
| `already_know` | `completed_self_reported` | Removed from active hours |
| `not_sure` | `in_progress` | Stays active |
| `need_study` | `not_started` | Stays active |

Send `evidenceLink` with `status: "completed_evidence_linked"` to record project proof;
these skills are promoted to high-confidence on the next `reassess`. Every update rewrites
the roadmap summary, remaining hours and a human-readable `changeNote`. Undo is just
another PATCH with the previous marking.

### Find more

One refresh per task. A second call returns `409 Conflict`. Links come from the same
YouTube + web search used by the roadmap, capped at five and de-duplicated against
links already on the task.

### Per-skill roadmap drafts and version history

Generating a draft writes nothing. Saving creates or replaces exactly one roadmap per
user + job + skill; a second save without `replace: true` returns `409`. When a saved
roadmap is replaced, the previous row is kept with `saved = false` so the Coach can
explain what changed. Drafts and saved tasks carry the `gapId` they came from, plus a
`prerequisiteGapId` when a foundation topic is also a selected gap. Passing
`hoursPerWeek` / `targetDate` adds a deterministic `fitNote` (prioritise or defer).

### Cost accounting

Each run result includes a `cost` block with the search provider, number of new search
calls, search cost and the configured LLM rates. Cached and fallback runs make no new
search call, so their search cost is zero. Rates come from
`PLOTOS_SEARCH_COST_PER_CALL_USD`, `PLOTOS_LLM_INPUT_COST_PER_1K_USD` and
`PLOTOS_LLM_OUTPUT_COST_PER_1K_USD`.

## Deterministic Python tools

Every number the product shows is computed in Python — no LLM produces a score,
percentage, priority or duration. The public tool names live in `app/tools`:

| Tool | Responsibility |
| --- | --- |
| `parse_cv` | Extract text from a text PDF and return a reviewable CV draft |
| `parse_curriculum` | Extract course titles + years from a curriculum PDF |
| `extract_job_requirements` | Normalise + de-duplicate a posting's requirements |
| `normalize_skills` | Canonicalise skill aliases and drop duplicates |
| `deduplicate_job_listings` | Drop duplicates by canonical URL then company/title/location |
| `validate_job_posting` | Deterministically mark active vs expired/unverifiable |
| `calculate_job_match` | Weighted required/preferred coverage score (0–100) |
| `rank_job_matches` | Active first, then score, newest date, title |
| `analyze_skill_demand` | Pandas groupby: share of postings mentioning each skill |
| `check_sample_size` | "Low sample size" warning + confidence when N < 30 |
| `compute_gap_priority` | demand × required-weight × level-gap |
| `classify_coverage` | 4 statuses: Covered / Scheduled later / Unclear / Not found |
| `check_link` | HTTP reachability check for learning links |
| `update_progress` | Apply marking/status and recompute roadmap totals |

`app/tools/deterministic.py` is the single source; services delegate to it so the
pipeline, API and tests all exercise the same maths.

## LangGraph agents

The orchestrator is a deterministic LangGraph state machine — **not** an LLM and not
`langgraph-supervisor`. Agents are nodes in one fixed flow:

```text
START -> plan -> profile -> market -> [curriculum if courses] -> validator
      -> [retry once -> market] -> coach -> finalize -> END
```

| Node | Role | Tools | Output schema |
| --- | --- | --- | --- |
| `plan` | Orchestrator: mode, branch setup | — | state only |
| `profile` | Profile Analyst (CV-only or CV+curriculum) | `curriculum_coverage` | `ProfileAnalysisOutput` |
| `market` | Market Intelligence | search, extract, dedupe, match, demand | `MarketIntelligenceOutput` |
| `curriculum` | Requirement → course-title mapping | `curriculum_coverage` | `ProfileAnalysisOutput` |
| `validator` | Evidence Validator (Python rules first) | — (LLM only when ambiguous) | `EvidenceValidationOutput` |
| `coach` | Career Coach | `learning_links`, `curriculum_coverage` | `CareerCoachOutput` |
| `finalize` | Persist status, memory, warnings | — | state only |

- Personas and shared "never invent a number" rules: `app/agents/prompts.py`.
- LLM wiring and a bounded tool loop: `app/agents/llm.py`.
- Every agent schema is advisory and has no score/percentage/duration field. Python
  remains authoritative and writes the real numbers.
- **Retry:** the validator can request exactly one retry. `retry` increments the counter,
  `market` re-runs (purging the previous run's listings for idempotency), then the
  validator re-checks. After that, issues are warnings only; no score changes.
- **Validator checklist (rule-first):** every statistic carries N, source, period and
  search scope; every job/gap/mapping has a source; curriculum wording stays exact;
  per-skill roadmaps are checked for one skill, 3–4 phases, positive labelled hours,
  unchanged priority/demand and search-returned links. Unsupported statistics are
  removed; the result exposes `validator.confidence`, `validator.issues` and
  `validator.claimsRemoved`. Roadmap drafts expose `confidence`, `warnings` and a
  per-task `resourceNote` ("No verified resource found") with `suggestedSearch`.
- **Errors:** each node catches its own exception, emits a `failed` event and routes to
  `finalize`, so one failing agent does not crash the run.
- **Memory:** short-term state uses the LangGraph `InMemorySaver` checkpointer keyed by
  `run_id` and deletes it after completion; long-term (`latest_focus`) and episodic memory
  are persisted in `agent_memory`. Episodic rows are capped per user (default 50).
- **Logging:** application logs include run id, node and exception type, not CV contents,
  prompts, provider keys or raw exception text.
- **Accounts:** Open `/account` to register with email and password, sign in, and reopen saved jobs and roadmaps. Registering from an active anonymous assessment attaches that profile to the account. Signing in starts a new session and invalidates the previous token.
- **Sessions:** the API returns an anonymous capability token once at profile creation;
  only its hash is stored. The frontend keeps the raw token in session storage. Existing
  pre-auth profiles have no recoverable token and need a fresh profile to use protected routes.

Enable LLM agents:

```powershell
# backend/.env
PLOTOS_LLM_PROVIDER=google_genai
PLOTOS_LLM_MODEL=gemini-3.8-flash
PLOTOS_EXTRACTION_MODEL=gemini-3.1-flash-lite
PLOTOS_LLM_API_KEY=...
```

`openai` is also supported (install `langchain-openai`). Any LLM error silently falls back
to the deterministic result for that node.

## Job discovery and scoring

Discovery follows PRD §7.3. A search snippet is only used to find candidate URLs; the
backend then opens each original posting.

- **Permitted sources only.** `PLOTOS_SEARCH_ALLOWED_DOMAINS` is an allowlist
  (default: LinkedIn, Glassdoor, JobStreet, Adzuna, Jooble). LinkedIn and Glassdoor are
  first-class sources, accessed only through channels their terms allow; robots.txt is
  still enforced for every URL.
- **International by default.** `PLOTOS_SEARCH_LOCATION` accepts a country, city,
  region, `worldwide` or `remote`. No country is privileged. Role families are open labels,
  so any discipline or user-defined role can be searched.
- **robots.txt respected.** If robots.txt disallows the page (or cannot be read), the
  posting is stored as `Inaccessible` and never fetched. Toggle with
  `PLOTOS_SEARCH_RESPECT_ROBOTS`.
- **Original posting opened.** The fetcher reads the page and extracts JSON-LD
  `JobPosting` (or page text fallback): title, company, location, posting date,
  description excerpt and requirements. Fetches are polite (allowlist, robots,
  concurrency 4, timeout, custom user agent).
- **Status:** `Verified active` only when the page was opened and requirements were
  extracted. Otherwise `Expired` (past `validThrough` or closed wording),
  `Inaccessible` (HTTP/robots/redirect/fetch failure) or
  `Unverifiable / Snippet only`. Non-verified postings are shown but excluded from
  demand and ranked below active ones. A live run that opens pages but verifies none is
  still returned with those statuses, not silently replaced.
- **Stored fields:** company, title, location, experience level, description/excerpt,
  original URL, source, date found, posting date (if known) and retrieval status.
- **Cache per query.** Successful live results are cached under
  `PLOTOS_RUNTIME_DATA_DIR/search/` (default `backend/.runtime/search`) for
  `PLOTOS_SEARCH_CACHE_TTL_MINUTES` (default 360).
  A cache hit is labelled "cached" and keeps the original search date and location.
- **Demo fallback.** The last successful live run per role family is saved to
  `PLOTOS_RUNTIME_DATA_DIR/last_search_run.json` with its retrieval date and search location.
  If live search fails (or no key is set), the API serves that saved run and labels the
  date and location; if the current location differs, the warning says so explicitly.
  On a fresh checkout the seeded fixture (9 AI/ML, 5 Data Analyst, 3 Marketing,
  2 UX Design, including one expired listing) is used only for an exact family match,
  and every returned item is labelled a static sample, not a live or verified listing.
- Role family or user-defined target role changes the query, postings and demand sample.
- Match score = weighted required/preferred coverage (`required` = 1.0, `preferred` = 0.5;
  low-confidence skills earn 40%). Active postings rank above expired/unverifiable ones.
- Demand = share of **valid** postings mentioning a skill. Fewer than 30 valid postings
  triggers the low-sample warning; expired postings are excluded from demand.
- Gap priority = demand × requirement weight × level gap; `High ≥ 0.45`, `Medium ≥ 0.25`.

## Learning links (PRD 7.6)

- **Sources:** YouTube Data API for videos, plus Google Custom Search or Tavily
  for web results. Search pages are never scraped, and no URL is invented.
- **Ranking:** Python deduplicates and filters malformed/irrelevant URLs, then
  ranks by keyword relevance, provider reputation and source type. There are no
  tier labels.
- **Limit:** at most 5 relevant links per node, mixing YouTube and web results
  when both exist. Fewer are returned when fewer real results exist.
- **Cache:** ranked results are cached per search phrase under
  `PLOTOS_RUNTIME_DATA_DIR/links/` (default `backend/.runtime/links`) for
  `PLOTOS_LINK_CACHE_TTL_MINUTES` (default 720).
- **Fallback:** with no search key, a short official-link catalog is used and
  labelled as the fallback. `PLOTOS_CHECK_LINKS=true` adds an HTTP reachability
  check; failures are dropped.

## Curriculum coverage wording

Coverage uses course **titles + years** only (no descriptions required):

- No matching title → `Not found in the provided curriculum` ("not found in this upload").
- Course later than the student's year → `Scheduled for a later year`.
- Title names the skill → `Covered` (Medium confidence).
- Related but indirect title → `Unclear` (Low confidence).

## SSE stream

```text
id: 3
event: progress
data: {"seq":3,"runId":"...","agent":"profile_analyst","stage":"curriculum","status":"running","message":"...","payload":{},"at":"2026-12-03T..."}

...
event: done
data: {}
```

- Reconnect with `Last-Event-ID`; the channel replays only newer events.
- `: keep-alive` comment every 15 seconds.
- Events persist to `run_events`, so `/api/runs/{run_id}` survives refresh/restart.

The registry is in-process, so run the API as a single worker for the demo. Redis or
Postgres `LISTEN/NOTIFY` is the upgrade path if you scale out.

## Configuration

`.env` (all optional):

| Variable | Default | Purpose |
| --- | --- | --- |
| `PLOTOS_DATABASE_URL` | `sqlite:///backend/plotos.db` | Use `postgresql+psycopg://...` for Postgres |
| `PLOTOS_RUNTIME_DATA_DIR` | `backend/.runtime` | Search cache, link cache and saved-run JSON location; set to `/var/data/runtime` on Render |
| `PLOTOS_AUTH_ENABLED` | on by default | Override capability-token protection |
| `PLOTOS_EPISODIC_MEMORY_LIMIT` | `50` | Maximum episodic memories retained per user |
| `PLOTOS_SEARCH_API_KEY` | empty | Tavily key; empty = saved successful run, then matching static sample or clear empty state |
| `PLOTOS_SEARCH_ALLOWED_DOMAINS` | LinkedIn/Glassdoor/JobStreet/Adzuna/Jooble | Comma-separated allowlist of fetchable domains |
| `PLOTOS_SEARCH_LOCATION` | `worldwide` | Country, city, region, `worldwide` or `remote` |
| `PLOTOS_SEARCH_RESPECT_ROBOTS` | `true` | Skip URLs disallowed by robots.txt |
| `PLOTOS_SEARCH_CACHE_TTL_MINUTES` | `360` | Per-query live search cache lifetime |
| `PLOTOS_SEARCH_MAX_RESULTS` | `20` | Max search results opened per query |
| `PLOTOS_SEARCH_FETCH_TIMEOUT_SECONDS` | `15` | Per-page fetch timeout |
| `PLOTOS_YOUTUBE_API_KEY` | empty | YouTube Data API key for learning videos |
| `PLOTOS_GOOGLE_CSE_API_KEY` | empty | Google Custom Search key for web links |
| `PLOTOS_GOOGLE_CSE_ID` | empty | Google Programmable Search engine id |
| `PLOTOS_LINK_SEARCH_API_KEY` | empty | Tavily key for web links; falls back to `SEARCH_API_KEY` |
| `PLOTOS_LINK_LIMIT` | `5` | Maximum relevant links per roadmap node |
| `PLOTOS_LINK_CACHE_TTL_MINUTES` | `720` | Per-query learning-link cache lifetime |
| `PLOTOS_LLM_PROVIDER` | `none` | `none` (deterministic) or `google_genai` / `openai` |
| `PLOTOS_LLM_MODEL` | `gemini-3.8-flash` | Chat model name for the configured provider |
| `PLOTOS_EXTRACTION_MODEL` | `gemini-3.1-flash-lite` | Model for Market Intelligence extraction and structuring |
| `PLOTOS_LLM_API_KEY` | empty | Provider API key; agents stay deterministic when empty |
| `PLOTOS_LLM_TEMPERATURE` | `0.2` | Chat model temperature |
| `PLOTOS_LLM_MAX_TOOL_ROUNDS` | `3` | Bound on the agent tool loop |
| `PLOTOS_CHECK_LINKS` | `false` | Live-check learning links before returning them |
| `PLOTOS_MAX_UPLOAD_BYTES` | `5242880` | 5 MB upload limit |
| `PLOTOS_PIPELINE_STAGE_DELAY` | `0.0` | Optional SSE pacing (tests set 0) |

Schema changes are managed by Alembic (`migrations/`). Startup upgrades a fresh
database; it stamps a pre-Alembic schema, applies known additive compatibility
columns, deduplicates legacy active runs/saved roadmaps, then ensures missing tables.
Back up the persistent database before deploying a schema change.

## Database tables

PRD §11 tables: `users`, `user_skills`, `user_projects`, `courses`, `job_listings`,
`job_requirements`, `job_matches`, `curriculum_mappings`, `skill_gaps`, `roadmaps`,
`roadmap_tasks`, `learning_links`.

Supporting tables/columns: `analysis_runs`, `run_events`, `agent_memory`; `users.role_family`,
`users.selected_job_id`, `users.profile_confirmed_at`, `users.curriculum_confirmed_at`;
`job_listings.run_id`; `analysis_runs.result`; `roadmaps.change_note/total_hours`;
`roadmap_tasks.est_hours/find_more_used`.

Postgres:

```powershell
# .env
PLOTOS_DATABASE_URL=postgresql+psycopg://user:pass@localhost:5432/plotos
```

Install `psycopg[binary]` and restart; models need no changes. `create_all` is used for
now — swap in Alembic migrations once the schema stabilises. If you change columns,
delete `backend/plotos.db` so `create_all` recreates it.

## Layout

```text
backend/
  app/
    main.py                app factory, CORS, lifespan -> create tables
    core/config.py         pydantic-settings (.env, upload/link/search/LLM flags)
    core/events.py         in-process RunRegistry + SSE framing
    db/base.py             engine, SessionLocal, get_db, init_db
    db/models.py           every PRD §11 table + run/event/memory tables
    schemas/               Pydantic contracts (camelCase responses)
    tools/deterministic.py deterministic Python tools (parsing, scoring, stats, coverage)
    agents/
      graph.py             fixed §8.5 LangGraph state machine + conditional retry
      nodes.py             plan/profile/market/curriculum/validator/retry/coach/finalize
      prompts.py           agent personas and shared no-invented-numbers rules
      schemas.py           advisory Pydantic output contracts
      tools.py             LangChain tool wrappers over deterministic functions
      llm.py               chat-model factory + bounded tool loop (optional)
      memory.py            InMemory checkpointer + DB long-term/episodic memory
      state.py             AgentState + custom stream writer
    api/routes/            health, uploads, users, runs, jobs, roadmaps
    services/
      pdf.py               pypdf extraction + CV/curriculum heuristics
      search.py            permitted live discovery, page opening, cache, saved fallback
      skills.py            canonical skills + level math
      match.py             scoring, demand, gap priority
      coverage.py          title+year curriculum coverage
      roadmap.py           phases, prerequisites, recalculation
      links.py             YouTube + web learning-link search, ranking, cache, fallback
      assessment.py        DB orchestration: runs, jobs, gaps, roadmap persistence
      pipeline.py          LangGraph stream -> SSE/run_events bridge
    data/demo_postings.json  static offline demo fixture (19 sample rows)
  tests/test_api.py
  tests/test_tools.py
  tests/test_graph.py
  tests/test_search.py
  scripts/smoke.py
  scripts/smoke_flow.py
```

## Not implemented yet

- Live LLM calls need a provider key; without one the agents use deterministic analysis.
  Parsing is heuristic, so the user must review and confirm every field.
- No auth; user ids are opaque strings.
- No Alembic migrations; `create_all` only creates missing tables.
- Short-term checkpoints are in-process (`InMemorySaver`); run one worker for the demo.
  Long-term/episodic memory is already durable in `agent_memory`.
