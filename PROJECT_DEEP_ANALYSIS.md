# Plotos — Deep Technical Architecture Review, Code Audit & Due Diligence Report

**Repository:** `d:\Job`  
**Audit Date:** 2026-12-06  
**Audit Scope:** Full-stack static source inspection across backend, frontend, database models, AI/LLM pipelines, external integrations, test suite, and deployment manifests (read-only audit; no source files modified).  
**Verification Basis:** Every file path, symbol name, line number, table count, and configuration value in this document is verified directly from source files. Runtime load tests, live third-party API calls, and test-suite execution were not run during this static audit and are explicitly marked **`NOT VERIFIED`** where applicable. Design suggestions are labeled **`RECOMMENDATION`**, and behavioral conclusions drawn from static inspection without live profiling are labeled **`INFERENCE`**.

---

## Executive Summary

**Plotos** is an evidence-first career intelligence web application (XMUM AI Agent Innovation Competition 2026 MVP) implemented as a **single-process modular monolith backend** (FastAPI + SQLAlchemy 2.0 + LangGraph) paired with a **client-side custom-routed React 19 + TypeScript + Tailwind CSS v4 SPA**. Its strongest engineering discipline is an explicit separation between deterministic Python computation (job-skill match scoring, skill demand percentages, gap prioritization, fairness attribute stripping, roadmap validation, and fact-grounding checks) and LLM/search extraction (PDF parsing, multi-engine SerpApi/Tavily retrieval, requirement extraction, curriculum coverage mapping, and single-skill roadmap authoring).

However, technical due diligence reveals **critical pre-production blockers** alongside significant structural debt:

1. **P0 Security & Abuse Exposure:** `backend/app/core/rate_limit.py:16-39` blindly trusts client-supplied `X-Forwarded-For` headers and exempts `client == "testclient"` unconditionally in production. Combined with unauthenticated LLM-backed endpoints (`POST /api/uploads/cv`, `POST /api/uploads/curriculum`, and `POST /api/explore`), an attacker can bypass rate limiting trivially (`X-Forwarded-For: testclient`) and exhaust paid LLM/Tavily budgets or cause memory DoS via unbounded `await file.read()` (`backend/app/api/routes/uploads.py:48`). Additionally, `POST /api/users/{user_id}/seed-demo` (`backend/app/api/routes/accounts.py:481`) lacks any non-production environment guard.
2. **Single-Process Architecture & Unbounded RAM Leaks:** `DEPLOYMENT.md:16` explicitly requires a single uvicorn worker because SSE channels (`RunRegistry._channels`), active background `asyncio.Task` sets (`_RUN_TASKS`, `_EXPLORE_TASKS`), sliding-window rate-limit buckets (`_BUCKETS`), LangGraph checkpoints (`InMemorySaver`), SerpApi circuit breakers (`_ENGINE_CIRCUIT`), and SQLite cost counters all reside in process memory. Furthermore, Explore SSE channels (`routes/explore.py:118-121`), `InMemorySaver()` checkpoints (`agents/memory.py:26-28`), and `rate_limit._BUCKETS` (`rate_limit.py:12,46`) lack eviction/TTL cleanup, creating gradual RAM leaks.
3. **Database & Migration Fragility:** SQLite connections omit `PRAGMA foreign_keys=ON` (`backend/app/db/base.py:37-44`), silently disabling database-level `ON DELETE CASCADE`/`SET NULL` enforcement in SQLite. Meanwhile, Alembic (`alembic>=1.14` in `requirements.txt:4`) is intentionally bypassed at startup (`base.py:185-189`) in favor of raw `ALTER TABLE` loops (`_ensure_columns()`).
4. **Code Bloat, Dead Code & Config/Doc Drift:** Seven monolithic files exceed 900–2,000 lines (`RankedJobsPage.tsx` at 2,036 lines; `search.py` at 1,631; `RoadmapPage.tsx` at 1,372; `AccountPage.tsx` at 1,357; `assessment.py` at 1,343; `deep_search.py` at 1,123; `explore.py` at 1,083), seven unreferenced frontend files account for 2,432 lines of dead code, `pandas>=2.0` is shipped solely for one `DataFrame.groupby()` call (`tools/deterministic.py:295`), `render.yaml` and `vercel.json` contradict `DEPLOYMENT.md` and `PRD.md` v7.0, and `SOFTWARE_ARCHITECTURE.md` / `ARCHITECTURE_ANALYSIS.md` describe an obsolete 16-table Gemini/Tavily-only system.
5. **Testing Gaps:** While 129 backend test functions exist across 15 files (`NOT VERIFIED` via live execution), F14 Career Deep Dive (`routes/explore.py` & `services/explore.py` — 1,557 combined lines) has **zero dedicated tests**, and the frontend has **zero unit/component test files**.

**Verdict:** **CONDITIONAL GO for supervised competition demo; NO-GO for public production deployment** until P0 security, upload safety, Explore bug fixes, and SQLite/CORS hardening items are resolved.

---

## Table of Contents

1. [Project Discovery & Inventory](#1-project-discovery--inventory)
2. [Project Overview: From Beginning to End](#2-project-overview-from-beginning-to-end)
3. [Complete System Architecture Analysis](#3-complete-system-architecture-analysis)
4. [End-to-End Execution Flow](#4-end-to-end-execution-flow)
5. [Feature-by-Feature Technical Analysis](#5-feature-by-feature-technical-analysis)
6. [Line-by-Line Code Quality Audit](#6-line-by-line-code-quality-audit)
7. [Database & Data Model Review](#7-database--data-model-review)
8. [API & Integration Review](#8-api--integration-review)
9. [Performance & Scalability Audit](#9-performance--scalability-audit)
10. [Security Audit](#10-security-audit)
11. [AI / Machine Learning Audit](#11-ai--machine-learning-audit)
12. [Testing & Reliability](#12-testing--reliability)
13. [Deployment & Infrastructure](#13-deployment--infrastructure)
14. [Strengths & Weaknesses](#14-strengths--weaknesses)
15. [Refactoring Roadmap](#15-refactoring-roadmap)
16. [Technology Stack Evaluation](#16-technology-stack-evaluation)
17. [Technical Debt Register](#17-technical-debt-register)
18. [Final Engineering Assessment](#18-final-engineering-assessment)

---

## 1. Project Discovery & Inventory

### 1.1 Project Purpose & Business Objectives
Plotos is an AI-assisted, evidence-first career readiness platform built for students, fresh graduates, and active job seekers. Its primary workflow ingests a user's CV and optional academic curriculum (via PDF upload or manual confirmation), discovers live job postings from multiple job aggregators, computes transparent skill match percentages and demand metrics using deterministic Python rules, identifies prioritized skill gaps, builds verified single-skill learning roadmaps (`Learn -> Build -> Prove`), reviews proof-of-work capstone repositories, and provides an independent 5-dimension occupation research tool (`F14 Career Deep Dive`). Operational API spend is constrained by a configurable competition budget cap of **RM 150** (`budget_rm: float = 150.0` in `backend/app/core/config.py:137`) alongside a SerpApi monthly credit ceiling (`serpapi_monthly_budget: int = 250`, `config.py:46`).

### 1.2 Main Application Entry Points
- **Backend API (`backend/app/main.py`):** `create_app()` instantiates FastAPI, mounts the database initialization `lifespan` hook (`init_db()`, cost counter hydration `load_persisted()`, and recovery of interrupted runs), registers `enforce_user_ownership` HTTP middleware (`main.py:85-154`), configures `CORSMiddleware` (`main.py:156-164`), and mounts all route modules under `settings.api_prefix` (`/api`, `backend/app/api/router.py`).
- **Frontend SPA (`frontend/src/main.tsx` & `frontend/src/App.tsx`):** `main.tsx` mounts `AccountPage` directly when `window.location.pathname.startsWith("/account")`, otherwise mounting `App` (`App.tsx`, 964 lines). `App.tsx` implements a custom History API router (`pushState`/`popstate`) handling `/`, `/explore`, `/upload`, `/live`, `/confirm`, `/jobs`, `/gaps`, and `/roadmap`, plus optional offline snapshot mode when `VITE_ENABLE_LIVE_API === "false"` (`client.ts:3`, `data/designSnapshot.ts`).
- **Build Entrypoint (`frontend/vite.config.ts`):** Uses a custom Vite build plugin `spaRouteHtmlFallback()` (`vite.config.ts:10-28`) that duplicates `dist/index.html` to `<route>.html` and `<route>/index.html` for 8 routes so static hosting does not 404 on deep links.
- **Ancillary Project (`plotos-video/`):** Standalone Remotion video-generation workspace for marketing/competition demo assets; excluded from production API/web runtimes.

### 1.3 Directory Map & Structural Evaluation

| Directory | Responsibility | Key Modules & Measured LOC | Dependents | Organization Appropriateness & Overlaps |
| --- | --- | --- | --- | --- |
| `backend/app/api/routes/` | HTTP request validation, auth guards, SSE endpoints, route handlers | `accounts.py` (588), `explore.py` (474), `users.py` (250), `uploads.py` (177), `roadmaps.py` (142), `runs.py` (135), `jobs.py` (119), `health.py` (63) | Frontend `api/client.ts` & pages | **Needs cleanup:** `accounts.py:434` duplicates a legacy mock capstone review endpoint alongside `roadmaps.py:87`; `explore.py` parses raw `await request.json()` instead of Pydantic input models. |
| `backend/app/agents/` | LangGraph assessment state machine, Explore async pipeline, LLM factory, agent tools & memory | `nodes.py` (951), `explore_graph.py` (~330), `llm.py` (~266), `tools.py` (130), `memory.py` (125), `graph.py` (77), `prompts.py`, `schemas.py`, `state.py` | `services/pipeline.py`, `routes/explore.py` | **Heavy overlap:** `nodes.py` (951 lines) embeds business validation rules (`_validator_rules`) alongside agent wrappers; `llm_agent_notes=False` leaves LangGraph nodes mostly wrapping `services/assessment.py`. |
| `backend/app/core/` | Config settings, password/token crypto, sliding-window rate limiter, in-process SSE broker | `config.py` (162), `events.py` (~90), `auth.py` (78), `rate_limit.py` (60) | All backend routes & services | **Appropriate location, flawed multi-worker safety:** Single-process global state (`_BUCKETS`, `RunRegistry._channels`) lives here. |
| `backend/app/db/` | SQLAlchemy engine/session setup, additive column patches, ORM definitions | `models.py` (654, 23 tables), `base.py` (190) | Nearly all backend routes & services | **Needs overhaul:** `base.py` bypasses Alembic (`base.py:185`) with raw `ALTER TABLE` scripts; `models.py` mixes normalized tables with large JSON payloads. |
| `backend/app/services/` | Business orchestration, search engines, PDF parsing, LLM helpers, cost tracking, Explore, roadmaps | `search.py` (1,631), `assessment.py` (1,343), `deep_search.py` (1,123), `explore.py` (1,083), `serpapi_engines.py` (916), `skill_roadmap.py` (671), `capstone_review.py` (477), `llm_requirements.py` (436), `pdf.py` (377), `links.py` (318), `gemini_pdf.py` (299), `cost.py` (266), `roadmap_validation.py` (239), `roadmap.py` (232), `match.py` (215), `coverage.py` (205), `pipeline.py` (182), `skills.py` (162), `llm_relevance.py` (118), `llm_coverage.py` (96), `run_start.py` (94), `fairness.py` (67), `llm_query_planner.py` (35) | Routes & `agents/` | **Severe god-module & overlap zone:** 24 files with four >1,000-line monoliths (`search.py`, `assessment.py`, `deep_search.py`, `explore.py`). `roadmap.py` vs `skill_roadmap.py` and `match.py` vs `tools/deterministic.py` overlap significantly. |
| `backend/app/tools/` | Pure deterministic scoring, deduplication, and demand share calculations | `deterministic.py` (492) | `services/match.py`, `services/assessment.py`, `agents/tools.py` | **Generally clean**, except importing `pandas` for one `groupby()` call (`deterministic.py:26,295`). |
| `backend/app/schemas/` | Pydantic request/response contracts | Domain schema modules (`users`, `runs`, `jobs`, `roadmaps`, `uploads`, etc.) | FastAPI routes | **Partial usage:** Several routes (`accounts.py`, `explore.py`) define inline schemas or return raw dicts instead of centralized schemas. |
| `backend/tests/` | Automated pytest suite | 15 test files totaling 129 test functions (largest: `test_deep_search.py` 624, `test_api.py` 419, `test_search.py` 406) | CI/manual test runs (`NOT VERIFIED`) | **Major blind spot:** Zero test coverage for `routes/explore.py` and `services/explore.py`; very thin auth/account/event tests. |
| `frontend/src/pages/` | Top-level views & Workspace account page | `RankedJobsPage.tsx` (2,036), `RoadmapPage.tsx` (1,372), `AccountPage.tsx` (1,357), `ConnectedFlow.tsx` (994 — **DEAD**), `GapsPage.tsx` (~950), `ExplorePage.tsx` (~915), `ConfirmPage.tsx` (~599), `IntakePage.tsx`, `LandingPage.tsx` | `App.tsx`, `main.tsx` | **High UI coupling:** Three 1,350–2,036 line page monoliths mix API calls, filtering, sorting, modals, and rendering; `ConnectedFlow.tsx` (994 lines) is completely unreferenced. |
| `frontend/src/components/` | Reusable UI primitives, drawers, modals, stepper | `CapstoneReviewModal.tsx` (~633), `JobDetailDrawer.tsx` (~580), `DuolingoSkillTree.tsx` (~499), plus **6 dead/unreferenced components** (1,438 lines combined) | Frontend pages | **Polluted with dead prototypes:** `EvidenceLedgerPreview.tsx` (406), `FeatureShowcaseCards.tsx` (406), `PrecisionRadarCanvas.tsx` (195), `CosmicRadarCanvas.tsx` (192), `SelectMenu.tsx` (176), `AgentPipeline.tsx` (63) are unused. |
| `frontend/src/api/` & `types/` & `data/` | HTTP/SSE wrapper, TS interfaces, offline design snapshot | `api/client.ts` (156), `types/assessment.ts` (~617), `data/designSnapshot.ts` (~724), `data/previewData.ts` | All frontend pages | **Appropriate separation**, though `client.ts` lacks typed endpoint wrappers, putting raw endpoint URLs inside UI pages. |
| Root docs & config | Competition PRDs, architecture docs, PaaS manifests | `PRD.md` (517), `SOFTWARE_ARCHITECTURE.md` (687), `ARCHITECTURE_ANALYSIS.md` (237), `Career Deep Dive PRD.md` (336), `DESIGN.md` (135), `render.yaml`, `vercel.json`, `DEPLOYMENT.md` | Engineering & deployment | **Stale documentation & config drift:** Architecture docs and PaaS manifests are out of sync with the actual codebase (details in Sections 3.5 & 13). |

---

## 2. Project Overview: From Beginning to End

### 2.1 Problem Solved & Intended Users
Students and early-career candidates struggle with two disconnected problems: (a) generic resume advice fails to tell them which exact missing skills explain low job-board match rates in their target market, and (b) AI career assistants frequently fabricate salary numbers, market demand statistics, and broken learning URLs. Plotos targets university students, fresh graduates, and transitioning seekers by pairing **human-confirmed user profiles** with **verified live job postings** and forcing every quantitative metric (match score, demand percentage, gap priority, total study hours) through **auditable deterministic Python logic**.

### 2.2 Core Capabilities
1. **CV & Curriculum Intake & Confirmation (`/upload` -> `/confirm`):** In-memory PDF text extraction (`pypdf` + optional Gemini/LLM structuring), normalizing skill names/levels/evidence notes and optional academic courses/years.
2. **Ranked Job Matching & Discovery (`/jobs`):** Multi-engine live job search (SerpApi Google Jobs, Glassdoor Jobs, Indeed Jobs, Upwork Jobs; Tavily fallback; stale cache fallback) ranked deterministically against user skills and optional curriculum mappings. Supports interactive **What-If Score Simulator**, filtering by source/work mode/job type/skill pills, and saving jobs to the user's workspace.
3. **Prioritized Skill Gaps & Curriculum Context (`/gaps`):** Aggregates missing and unconfirmed ("Needs proof") skills across jobs weighted by market demand frequency and course coverage (`Covered`, `Needs review`, `Not covered`).
4. **On-Demand Single-Skill Roadmap & Capstone Review (`/roadmap`):** Generates an incremental 3–12 step sequential plan (`Learn -> Build -> Prove`) for one chosen skill, backed by Tavily web tutorials (or explicit `"No verified resource found"`), structural anti-hallucination validation, interactive step progress/notes, and capstone repository review (`POST /api/roadmaps/{id}/capstone/review`).
5. **F14 Career Deep Dive (`/explore`):** Role + location exploration producing 5 sourced dimensions (`D1 Role`, `D2 Entry/Credentials`, `D3 Skill Demand`, `D4 Pay Bands`, `D5 Outlook`) with quote/number/URL grounding validation.
6. **Account Workspace & Reassessment (`/account`):** Optional registration/login (`POST /api/auth/register`, `/login`), saved jobs tracker (status notes & application links), saved roadmaps management (including delete with confirmation modal), and `reassess` runs that promote skills when capstone evidence is completed.

### 2.3 End-to-End System Flow & Boundaries

```mermaid
flowchart LR
    U["User Browser (React 19 SPA)"] -->|"1. Upload PDF / Profile JSON"| API["FastAPI Monolith (backend/app/main.py)"]
    U <-->|"2. SSE Live Events (streamSse)"| API
    API -->|"Auth & Ownership Check (Bearer / X-Explore-Token)"| MW["Middleware (enforce_user_ownership)"]
    MW -->|"Assessment Run"| LG["LangGraph Worker Thread (asyncio.to_thread)"]
    MW -->|"Explore F14 Run"| EXP["Explore Async Pipeline (explore_graph.py)"]
    LG -->|"Deterministic Calc"| DET["Python Scoring & Validators (deterministic.py / fairness.py)"]
    LG -->|"Live Search"| SERP["SerpApi (4 Job Engines) / Tavily Search"]
    LG -->|"Extraction / Roadmap"| LLM["LLM Gateway (DeepSeek / Gemini / OpenAI)"]
    EXP -->|"Web Research & Extract"| TAV["Tavily Search & Extract API"]
    EXP -->|"V1-V4 Quote & Number Audit"| VAL["Fact Validator (services/explore.py)"]
    API <-->|"ORM Read/Write (23 Tables)"| DB["SQLite WAL (Local) / PostgreSQL (Prod)"]
    LG -->|"JSON Caches (.runtime)"| CACHE["File Caches (links, tavily, cost)"]
```

**System Boundaries:**
- **Trust Boundary 1 (Browser <-> FastAPI):** Public ingress via CORS (`CORSMiddleware` + Vercel preview regex). Unauthenticated routes include `/health`, `/auth/*`, `/uploads/*`, `POST /users`, and `POST /explore`. Authenticated routes verify SHA-256 hashed Bearer tokens or `X-Explore-Token` hashes in middleware (`main.py:85-154`).
- **Trust Boundary 2 (FastAPI <-> Untrusted External Data):** PDF binaries uploaded by users and HTML/Markdown text scraped via SerpApi/Tavily pass into LLM extractors (`gemini_pdf.py`, `llm_requirements.py`, `explore.py`), then into strict deterministic validators (`roadmap_validation.py`, `validate_fact`) before storage or display.
- **Persistence Boundary:** Relational state in SQLite/PostgreSQL (`23` tables), paired with ephemeral per-process RAM structures (`RunRegistry`, `InMemorySaver`, `_BUCKETS`, `_ENGINE_CIRCUIT`) and disk caches under `PLOTOS_RUNTIME_DATA_DIR`.

---

## 3. Complete System Architecture Analysis

### 3.1 Architectural Style & Layer Breakdown
Plotos is structured as a **single-process modular monolith** on the backend and a **monolithic custom-routed React SPA** on the frontend.

1. **Presentation Layer (`frontend/src/`):** React 19 components styled via Tailwind CSS v4 + design tokens in `index.css`. Global navigation state and workflow persistence (`userId`, `runId`, `selectedJobId`, `selectedSkill`, active roadmap) live in React component state inside `App.tsx` mirrored to `sessionStorage["plotos:liveAssessment"]` (`version: 3`), while auth identity and Bearer tokens live in `localStorage` (`plotos:account`, `plotos:userId`, `plotos:accessToken`). There is no Redux/Zustand store or React Query cache.
2. **Application & Security Edge Layer (`backend/app/main.py`, `api/routes/`, `core/`):** Handles HTTP parsing, rate limiting (`core/rate_limit.py`), Bearer/`X-Explore-Token` authentication (`core/auth.py`), resource ownership checks (`enforce_user_ownership`), and SSE multiplexing (`core/events.py`).
3. **Deterministic Business Logic Layer (`tools/deterministic.py`, `services/match.py`, `services/fairness.py`, `services/coverage.py`, `services/roadmap_validation.py`, `services/cost.py`):** Performs 14-attribute fairness stripping, canonical skill alias normalization, weighted job-match scoring, skill demand aggregation, coverage classification, deterministic roadmap constraint validation, and budget circuit breaking.
4. **AI & Orchestration Layer (`agents/`, `services/llm_*.py`, `services/skill_roadmap.py`, `services/capstone_review.py`):** Compiles an 8-node LangGraph `StateGraph` (`agents/graph.py`) for assessments and a 2-phase async coroutine pipeline (`agents/explore_graph.py`) for Career Deep Dive. Calls structured-output LangChain chat models (`agents/llm.py`) with retries and deterministic fallbacks.
5. **External Integration Layer (`services/deep_search.py`, `services/serpapi_engines.py`, `services/search.py`, `services/links.py`, `services/gemini_pdf.py`):** Integrates SerpApi (`google_jobs`, `glassdoor_jobs`, `indeed_jobs`, `upwork_jobs`), Tavily Search & Extract, and OpenAI-compatible DeepSeek / Gemini / OpenAI endpoints.
6. **Data Access Layer (`db/base.py`, `db/models.py`):** SQLAlchemy 2.0 declarative models (`23` tables) with per-request `get_db` sessions in HTTP handlers and short-lived manual `SessionLocal()` context managers inside background threads and agent nodes.
7. **Infrastructure Layer (`render.yaml`, `vercel.json`, `DEPLOYMENT.md`, `vite.config.ts`):** Configures single-worker Uvicorn on Render Free tier and static Vite bundle hosting on Vercel.

### 3.2 Architecture Diagrams

#### 3.2.1 Component & Module Dependency Graph
```mermaid
flowchart TD
    SPA["Frontend SPA (App.tsx + AccountPage.tsx)"] --> Client["API & SSE Client (api/client.ts)"]
    Client --> FastAPI["FastAPI App & Auth Middleware (main.py)"]
    FastAPI --> Routes["Route Modules (accounts, uploads, users, runs, jobs, roadmaps, explore)"]
    Routes --> RunStart["Run Launcher (services/run_start.py)"]
    Routes --> AuthCore["Auth & Ownership (core/auth.py)"]
    Routes --> RateLimit["Rate Limiter (core/rate_limit.py)"]
    Routes --> RoadmapsSvc["Roadmap & Capstone (skill_roadmap.py, capstone_review.py)"]
    Routes --> ExploreGraph["Explore Pipeline (agents/explore_graph.py)"]
    RunStart --> Pipeline["Pipeline Bridge (services/pipeline.py)"]
    Pipeline --> Graph["LangGraph Graph (agents/graph.py + nodes.py)"]
    Pipeline --> Events["SSE Registry (core/events.py)"]
    Graph --> AssessSvc["Assessment Service (services/assessment.py)"]
    AssessSvc --> SearchSvc["Search Orchestrator (search.py -> deep_search.py -> serpapi_engines.py)"]
    AssessSvc --> MatchSvc["Match & Demand (match.py -> deterministic.py + fairness.py)"]
    ExploreGraph --> ExploreSvc["Explore Fact & Demand (services/explore.py)"]
    SearchSvc --> Cost["Budget Ledger (services/cost.py)"]
    ExploreSvc --> Cost
    Routes --> DB["SQLAlchemy ORM (db/models.py - 23 Tables)"]
    Graph --> DB
    ExploreGraph --> DB
```

#### 3.2.2 Request, Middleware & Ownership Flow
```mermaid
flowchart TD
    Req["Incoming HTTP Request /api/*"] --> Bypass{"Public Route or OPTIONS?"}
    Bypass -->|"/health, POST /auth/*, /uploads/*, POST /users, POST /explore"| AllowPub["Skip Auth Middleware -> Route Handler"]
    Bypass -->|"Protected Path"| IsExplore{"Path starts with /api/explore/{id}?"}
    IsExplore -->|"Yes"| ExpAuth["Extract X-Explore-Token or Bearer"]
    ExpAuth --> OwnExp{"owns_explore(id, token, user_id)?"}
    OwnExp -->|"Missing Token"| E401["HTTP 401"]
    OwnExp -->|"Invalid Owner"| E403["HTTP 403"]
    OwnExp -->|"Valid"| Route["Execute Route Handler"]
    IsExplore -->|"No"| BearCheck["Resolve Bearer via User.auth_token_hash"]
    BearCheck -->|"Missing/Invalid"| U401["HTTP 401"]
    BearCheck -->|"Valid user_id"| ResCheck{"Resource Ownership: /users, /runs, /jobs?runId, /roadmaps"}
    ResCheck -->|"Mismatch"| U403["HTTP 403"]
    ResCheck -->|"Match"| Route
```

#### 3.2.3 Multi-Layer Data Flow & Caching
```mermaid
flowchart LR
    PDF["Uploaded PDF Bytes"] -->|"RAM-only pypdf / LLM"| Profile["User / UserSkill / UserProject / Course Tables"]
    Query["Role + Location Query"] --> Planner["LLM Query Planner + Cache (deep_search.py)"]
    Planner --> CacheCheck{"serpapi_cache fresh (<24h)?"}
    CacheCheck -->|"Hit"| DBJobs["JobListing & JobRequirement Rows"]
    CacheCheck -->|"Miss + Budget OK"| Serp["SerpApi 4 Engines (Async httpx + Circuit Breaker)"]
    Serp -->|"Fallback if empty/error"| Tav["Tavily Search + Direct Page Fetch"]
    Serp --> ReqCache["requirement_extraction_cache + DBJobs"]
    Tav --> DBJobs
    Profile & DBJobs --> Scorer["deterministic.py + match.py"]
    Scorer --> Persist["AnalysisRun.result + JobMatch + SkillGap"]
    Persist -->|"RunRegistry SSE + RunEvent"| Browser["Frontend State + sessionStorage v3"]
```

#### 3.2.4 AI Pipeline Architecture (Assessment LangGraph & Explore Async Pipeline)
```mermaid
flowchart TD
    subgraph "Assessment LangGraph (agents/graph.py - Worker Thread)"
        P1["plan_node (rule-based)"] --> P2["profile_node (loads skills; optional prose)"]
        P2 --> P3["market_node (run_assessment: search + score + gaps)"]
        P3 --> HasC{"course_count > 0?"}
        HasC -->|"Yes"| P4["curriculum_node (LLM/keyword course map)"]
        HasC -->|"No"| P5["validator_node (_validator_rules + optional LLM)"]
        P4 --> P5
        P5 --> Retry{"decision == retry AND retry_count == 0?"}
        Retry -->|"Yes"| RNode["retry_node (increment retry_count)"]
        RNode -->|"stage == curriculum"| P4
        RNode -->|"stage == market"| P3
        Retry -->|"No (pass/warn)"| P6["coach_node (coaching snapshot + optional LLM)"]
        P6 --> P7["finalize_node (persist summary + episodic memory)"]
    end

    subgraph "F14 Explore Pipeline (agents/explore_graph.py - Async)"
        E0["POST /api/explore -> normalise_input()"] --> E1["Parallel Task: D3 compute_demand()"]
        E0 --> E2["Sequential D1-D5 Loop"]
        E2 --> ES["Tavily Search -> Tavily Extract (Page Excerpt)"]
        ES --> EE["LLM Fact Extraction -> Fact Objects"]
        EE --> EV["Python validate_fact() V1-V4 Gate"]
        EV --> ESyn["LLM Synthesis from Validated Facts Only"]
        E1 & ESyn --> EDB["Persist ExploreFact + ExploreSummary + ExploreRun.result"]
    end
```

#### 3.2.5 Authentication & Capability Token Sequence
```mermaid
sequenceDiagram
    participant C as React SPA (localStorage)
    participant MW as FastAPI Auth Middleware
    participant R as Route Handler
    participant DB as SQLAlchemy (users / explore_runs)

    Note over C,DB: Flow A: User Registration / Account Auth
    C->>MW: POST /api/auth/register (public bypass)
    MW->>R: Forward request
    R->>R: Hash password (PBKDF2-SHA256) + create_access_token()
    R->>DB: Store User.password_hash & auth_token_hash (SHA-256)
    R-->>C: 201 {userId, accessToken} -> stored in localStorage
    C->>MW: GET /api/users/{id}/library (Authorization: Bearer token)
    MW->>DB: resolve_user_id(sha256(token)) == user_id
    MW->>R: Request authorized -> Return library

    Note over C,DB: Flow B: Anonymous F14 Explore Capability Token
    C->>MW: POST /api/explore (public bypass)
    MW->>R: Forward request
    R->>R: create_access_token() -> runToken + token_hash
    R->>DB: Store ExploreRun.owner_token_hash (+ optional user_id)
    R-->>C: 202 {exploreId, runToken}
    C->>MW: GET /api/explore/{id}/events (X-Explore-Token: runToken)
    MW->>DB: owns_explore() checks sha256(token) == owner_token_hash
    MW->>R: Stream SSE progress
```

### 3.3 Critical Architectural Evaluation
- **Positive Separation of Concerns on Core Invariants:** Isolating deterministic math into `tools/deterministic.py` and `services/fairness.py` prevents LLMs from fabricating match scores, demand shares, or using protected demographic attributes (`age`, `gender`, `race`, etc.).
- **Unhealthy Monolith Concentration ("God Modules"):** Four backend services (`search.py` 1,631 LOC, `assessment.py` 1,343 LOC, `deep_search.py` 1,123 LOC, `explore.py` 1,083 LOC) and three frontend pages (`RankedJobsPage.tsx` 2,036 LOC, `RoadmapPage.tsx` 1,372 LOC, `AccountPage.tsx` 1,357 LOC) combine HTTP orchestration, stateful business transformations, caching, fallbacks, and UI rendering in single files.
- **Process-Local State Coupling:** Multiple core guarantees rely on a single Python process: SSE live delivery (`core/events.py`), background asyncio task tracking (`run_start.py`, `routes/explore.py`), rate-limit sliding windows (`core/rate_limit.py`), LangGraph checkpointer (`InMemorySaver` in `agents/memory.py`), SerpApi engine circuit breakers and query plan cache (`deep_search.py`), and file-backed SQLite cost tracking (`services/cost.py`). Any horizontal scaling or multi-worker Uvicorn setup (`--workers > 1`) immediately breaks SSE streams, causes split-brain rate limits, and introduces race conditions.
- **Architectural & Documentation Drift:** Both `SOFTWARE_ARCHITECTURE.md` (687 lines) and `ARCHITECTURE_ANALYSIS.md` (237 lines) describe an outdated baseline (16 tables, Gemini `gemini-3.8-flash`/`gemini-3.1-flash-lite`, Tavily-only search) while the actual codebase runs **23 database tables**, defaults to **DeepSeek `deepseek-flash`**, and prioritizes **SerpApi 4-engine Deep Search**. Meanwhile, `PRD.md` v7.0 reflects the Dec 6 codebase closely, yet `render.yaml` and `vercel.json` contradict `DEPLOYMENT.md` and `PRD.md`.

---

## 4. End-to-End Execution Flow

### 4.1 Flow 1: CV / Curriculum PDF Upload -> Profile Confirmation
1. `IntakePage.tsx` submits multipart form data via `uploadPdf("/uploads/cv", file)` (`frontend/src/api/client.ts:58-62`).
2. `backend/app/api/routes/uploads.py:upload_cv()` enforces per-IP rate limiting (`bucket="upload"`, 30 req/min default), calls `_read_pdf(file)` (`uploads.py:40-59`), and rejects non-`.pdf`/non-matching content types, empty payloads, or payloads exceeding `max_upload_bytes` (5 MB).
3. Inside `run_in_threadpool`, if Gemini/LLM is configured, `gemini_pdf.parse_cv_with_gemini()` extracts structured skills/projects/education (`uploads.py:68-82`); otherwise deterministic `services/pdf.py:extract_pdf_text()` + regex section parsers run locally using `pypdf` without writing the PDF to disk. `normalize_skill_terms()` canonicalizes extracted skills.
4. On `/confirm` (`ConfirmPage.tsx`), the user edits/confirms extracted skills, projects, target role, location, and optional courses, calling `POST /api/users` (if new anonymous session) followed by `POST /api/users/{id}/confirm` (`routes/users.py`), persisting `User`, `UserSkill`, `UserProject`, and `Course` rows.

### 4.2 Flow 2: Multi-Agent Assessment Pipeline & Live SSE Streaming
```mermaid
sequenceDiagram
    participant UI as App.tsx / RankedJobsPage
    participant API as POST /api/runs + SSE
    participant Pipe as pipeline.py + LangGraph
    participant Svc as assessment.py + deep_search.py
    participant DB as SQLite / Postgres

    UI->>API: POST /api/runs {userId, kind, roleFamily, targetRole, locationPreference}
    API->>DB: start_run() creates AnalysisRun(status="queued")
    API->>API: registry.create(run_id) + asyncio.create_task(run_pipeline)
    API-->>UI: 201 {id: run_id}
    UI->>API: GET /api/runs/{id}/events (Accept: text/event-stream)
    Pipe->>Pipe: asyncio.to_thread(compiled_graph.stream, mode=["values","custom"])
    Pipe->>Svc: plan_node -> profile_node -> market_node (run_assessment)
    Svc->>Svc: deep_search_postings (SerpApi 4 engines -> Tavily fallback)
    Svc->>Svc: LLM extract requirements + match.py + deterministic.py
    Svc->>DB: Save JobListing, JobRequirement, JobMatch, SkillGap, AnalysisRun.result
    Pipe->>Pipe: curriculum_node (if courses) -> validator_node -> [retry_node <=1] -> coach_node -> finalize_node
    Pipe->>DB: Persist RunEvent rows & update AnalysisRun(status="done")
    Pipe->>API: channel.publish() -> event: done -> registry.drop(run_id)
    UI->>API: GET /api/runs/{id}/jobs -> Render ranked jobs + skill gaps
```

### 4.3 Flow 3: Skill Gap Inspection & Single-Skill Roadmap Generation
1. User selects a job on `/jobs` (`RankedJobsPage.tsx`) or opens `/gaps` (`GapsPage.tsx`), triggering `GET /api/jobs/{job_id}/gaps` (`routes/jobs.py`), which computes/loads deterministic gap priorities sorted by requirement severity (`required` > `preferred`), level deficit, and posting demand share (`services/assessment.py`).
2. Clicking a specific non-generic skill navigates to `/roadmap` (`RoadmapPage.tsx`) and invokes `POST /api/jobs/{job_id}/roadmap` (`routes/roadmaps.py`).
3. `services/skill_roadmap.py` validates that the target skill is non-generic, retrieves up to 5 ranked web/tutorial links via `services/links.py:find_learning_links()` (Tavily Search + file cache, 720-min TTL), invokes the LLM to draft a sequential `Learn -> Build -> Prove` curriculum constrained to the level span (`_STEP_COUNTS`), and passes the draft through `services/roadmap_validation.py:validate_roadmap()` (`0` fabricated URLs, `0` invented stats, unique advice, positive labelled hour estimates, final proof capstone step).
4. Saving the roadmap calls `POST /api/jobs/{job_id}/roadmap/save` (`saved=True`). Checking off steps calls `PATCH /api/roadmaps/{id}/tasks/{task_id}`. Submitting a GitHub/project URL calls `POST /api/roadmaps/{id}/capstone/review` (`routes/roadmaps.py:87`, `services/capstone_review.py`), returning evidence-grounded feedback and marking the capstone task `completed_evidence_linked`. Running `reassess` promotes the associated `UserSkill` based on linked proof (`nodes.py:160-161`).

### 4.4 Flow 4: F14 Career Deep Dive (`/explore`)
1. `ExplorePage.tsx` calls `POST /api/explore` (`routes/explore.py:177-293`) with `{query, location, specialization?, mode: "quick"}`.
2. Unless `specialization` is already set, `asyncio.to_thread(explore_svc.normalise_input, query)` classifies the input via LLM:
   - `"broad"` / `"generic"` returns HTTP `200` `{status: "needs_clarification", options: [...]}`.
   - Anything other than `"occupation"` returns HTTP `422`.
   - `"occupation"` generates a capability token via `create_access_token()`, stores `ExploreRun` with `owner_token_hash`, registers a `RunChannel`, spawns `_run_explore_graph()` in `_EXPLORE_TASKS`, and returns HTTP `202` `{exploreId, runToken}`.
3. `ExplorePage.tsx` streams `GET /api/explore/{id}/events` passing `X-Explore-Token` (`client.ts:74-100`).
4. Inside `agents/explore_graph.py:run_explore_pipeline()`, Dimension `D3` (skill demand via `explore.py:compute_demand()`) runs concurrently while Dimensions `D1`, `D2`, `D4`, `D5` run sequentially: Tavily Search -> Tavily Extract -> LLM quote-backed `Fact` extraction -> deterministic Python `validate_fact()` rules (`V1` quote presence, `V2` numeric digits in quote, `V3` URL membership, `V4` Tier 4 numeric exclusion) -> LLM synthesis restricted to validated facts -> DB writes to `explore_facts` and `explore_summaries`.
5. On completion (`event: done`), frontend fetches `GET /api/explore/{id}`, where pay-band ranges (`D4`) are separated deterministically per seniority level (`entry`, `mid`, `senior`, `all`) in `routes/explore.py:400-445`.

### 4.5 Flow 5: Account Auth, Workspace Library & Roadmap Deletion
1. Users optionally upgrade or sign into an account on `/account` (`AccountPage.tsx`) via `POST /api/auth/register` or `POST /api/auth/login` (`routes/accounts.py`). Passwords are hashed using PBKDF2-SHA256 (`core/auth.py`), and a fresh random token's SHA-256 digest overwrites `User.auth_token_hash` while the raw token is saved to `localStorage["plotos:accessToken"]`.
2. `GET /api/users/{user_id}/library` (`routes/accounts.py:150+`) loads saved jobs (stored as JSON in `User.saved_jobs`), saved roadmaps (`Roadmap.saved == True`), completion progress, proofs, and deterministic `"Next Step"` recommendation.
3. Users can delete saved roadmaps via `DELETE /api/users/{user_id}/roadmaps/{roadmap_id}` (`routes/accounts.py`), gated in `AccountPage.tsx` behind an explicit confirmation warning modal.

---

## 5. Feature-by-Feature Technical Analysis

Each core feature is assessed across **Purpose (A)**, **Entry Points (B)**, **Backend Logic (C)**, **Frontend Components (D)**, **Data Persistence (E)**, **External Integrations (F)**, **Edge Cases (G)**, **Weaknesses & Bugs (H)**, and **Concrete Improvements (I)**.

### 5.1 Authentication, Sessions & Account Workspace
- **A–D:** Optional passworded accounts plus anonymous profile sessions (`core/auth.py`, `routes/accounts.py`, `main.py:85-154`, `AccountPage.tsx` [1,357 lines]). Ownership middleware enforces resource scoping across `/users/{id}`, `/runs/{id}`, `/jobs/{id}`, `/roadmaps/{id}`, and `/explore/{id}`.
- **E–F:** `users` (`password_hash`, `auth_token_hash`, `saved_jobs` JSON), `accounts` (legacy mirror), `roadmaps`, `roadmap_tasks`. No external IdP/OAuth.
- **G–H:**
  - Single-token column (`User.auth_token_hash`) means logging in from a second browser silently invalidates the first session, and tokens never expire (`auth.py:14-27`).
  - Storing Bearer tokens in `localStorage` (`client.ts:12,69`) exposes session credentials to any future XSS vector.
  - `POST /api/users/{user_id}/seed-demo` (`accounts.py:481`) can mutate production databases with synthetic sample data.
  - `GET /api/users/{user_id}/library` exhibits N+1 queries (`accounts.py:166, 245`).
  - `POST /api/users/{user_id}/roadmaps/{roadmap_id}/review-capstone` (`accounts.py:434`) returns hardcoded placeholder feedback, duplicating the real endpoint at `POST /api/roadmaps/{id}/capstone/review`.
- **I (`RECOMMENDATION`):** Move to a dedicated `user_sessions` table with TTL/refresh expiry (or HttpOnly cookies), restrict `seed-demo` to `development`, remove the legacy mock capstone endpoint, and eager-load `JobListing`/`requirements` in `/library`.

### 5.2 PDF Upload & Profile Extraction
- **A–D:** Extracts skills, projects, education, and university courses from uploaded PDFs (`routes/uploads.py`, `services/pdf.py`, `services/gemini_pdf.py`, `IntakePage.tsx`, `ConfirmPage.tsx`).
- **E–F:** Zero disk retention during parsing; persisted only after confirmation (`users.py`). Uses `pypdf` locally and LLM extraction when configured.
- **G–H:**
  - `uploads.py:48` executes `data = await file.read()` before inspecting `max_upload_bytes`, allowing oversized multipart uploads to buffer in RAM.
  - `uploads.py:31,42` trusts `.pdf` filename extension or `application/octet-stream` MIME without checking `%PDF-` magic header bytes.
  - Both `/uploads/cv` and `/uploads/curriculum` are public (`main.py:94`) and call paid LLM parsing without authentication, vulnerable to cost exhaustion due to the broken rate limiter (`rate_limit.py:38`).
- **I (`RECOMMENDATION`):** Stream-read up to `limit + 1` bytes (matching `roadmaps.py:103`), verify `data.startswith(b"%PDF-")`, require valid user/session token or upload-scoped token, and add per-user daily LLM parse quotas.

### 5.3 Multi-Engine Job Discovery & Requirement Extraction
- **A–D:** Discovers active postings and normalizes structured requirements (`services/deep_search.py` [1,123], `services/serpapi_engines.py` [916], `services/search.py` [1,631], `services/llm_requirements.py` [436], `services/llm_query_planner.py`, `services/llm_relevance.py`).
- **E–F:** Persists to `job_listings`, `job_requirements`, `serpapi_cache`, `serpapi_credit_ledger`, `requirement_extraction_cache`, and `.runtime` JSON files. Calls SerpApi (`google_jobs`, `glassdoor_jobs`, `indeed_jobs`, `upwork_jobs`) asynchronously via `httpx` and falls back to Tavily + direct page fetch.
- **G–H:**
  - Deeply fragmented across 5 large files (`>4,100` LOC combined).
  - Glassdoor/aggregator APIs frequently return ~150-character description snippets when `serpapi_min_desc_chars` filtering or full-page enrichment is constrained (`serpapi_engines.py`).
  - `_ENGINE_CIRCUIT` and `_QUERY_PLAN_CACHE` in `deep_search.py` are process-local dicts.
  - `render.yaml` omits `PLOTOS_SERPAPI_API_KEY`, so deployed Render builds silently fall back from SerpApi Deep Search to Tavily unless manually added in the Render dashboard.
- **I (`RECOMMENDATION`):** Split `search.py` and `deep_search.py` into provider adapters (`serpapi/`, `tavily/`, `extraction/`), add `PLOTOS_SERPAPI_API_KEY` to `render.yaml` (`sync: false`), and add cache eviction caps on `_QUERY_PLAN_CACHE`.

### 5.4 Deterministic Matching, Fairness & Gap Prioritization
- **A–D:** Computes match score (`0–100`), matched/unconfirmed/missing skills, demand percentages, What-If score deltas, and ranked gaps (`tools/deterministic.py`, `services/match.py`, `services/fairness.py`, `services/assessment.py`, `RankedJobsPage.tsx`, `GapsPage.tsx`).
- **E–F:** Reads `UserSkill`, `JobListing`, `JobRequirement`; persists `JobMatch` and `SkillGap`. Pure Python + `pandas` (`deterministic.py:295`). Zero external calls.
- **G–H:**
  - Extremely strong fairness/auditing properties (`fairness.py` strips 14 protected keys).
  - `analyze_skill_demand` (`deterministic.py:246-310`) is the **only** caller of `pandas` in the entire backend, pulling ~100MB+ of `pandas`/`numpy` dependencies for a single `groupby()` aggregation.
  - `RankedJobsPage.tsx` (2,036 LOC) handles client-side filtering (source, work mode, job type, skill tags, match threshold, freshness, rating), What-If simulation, saving, and drawers in one monolithic component.
- **I (`RECOMMENDATION`):** Replace `pandas` in `deterministic.py` with stdlib `collections.defaultdict`, and extract filters/What-If simulator/job card components out of `RankedJobsPage.tsx`.

### 5.5 LangGraph Assessment Orchestrator & SSE Streaming
- **A–D:** Executes PRD §8.5 assessment workflow asynchronously and streams stage updates (`agents/graph.py`, `agents/nodes.py`, `services/pipeline.py`, `services/run_start.py`, `core/events.py`, `client.ts:streamSse`).
- **E–F:** Persists `analysis_runs`, `run_events`, `agent_memory` (`episodic`/`long_term`), plus in-memory `InMemorySaver` and `RunRegistry`.
- **G–H:**
  - With `llm_agent_notes: bool = False` by default (`config.py:103`), LangGraph nodes act predominantly as deterministic state wrappers rather than dynamic LLM agents.
  - Synchronous graph execution runs inside `asyncio.to_thread`, while `agents/tools.py:35` (`search_job_listings`) calls `asyncio.run(...)` inside synchronous tool wrappers — fragile if invoked inside an existing event loop.
  - Frontend `streamSse()` (`client.ts:89-136`) loops `while (!controller.signal.aborted)` infinitely on HTTP `401`/`403`/`404` errors or closed connections lacking `event: done`, creating potential browser retry storms.
- **I (`RECOMMENDATION`):** Break `streamSse()` retry loop on non-retryable 4xx status codes and cap max consecutive reconnect attempts; move `RunRegistry` pub/sub to Redis if horizontal scaling is needed.

### 5.6 Curriculum Coverage Mapping
- **A–D:** Maps uploaded university courses against job requirements into `Covered`, `Needs review`, or `Not covered` (`services/coverage.py`, `services/llm_coverage.py`, `curriculum_node` in `nodes.py`).
- **E–F:** Reads `Course`, persists `curriculum_mappings`. Uses optional LLM batch classification (`llm_coverage.py`) with keyword/year fallback (`coverage.py`).
- **G–H:** Well-scoped modules (`205` and `96` LOC). Legacy curriculum-only scoring fallback remains inside `assessment.ranked_jobs()` even though the dedicated 3-step Check Curriculum UI mode was removed (`PRD.md:171`).
- **I (`RECOMMENDATION`):** Add explicit UI tooltip explaining why a course only counts as `"Covered"` if confirmed or verified against syllabus/skills, and clean up obsolete fallback branches if curriculum-only mode is permanently retired.

### 5.7 Single-Skill Learning Roadmap & Capstone Review
- **A–D:** Generates actionable 3–12 step single-skill roadmaps, manages step progress/notes, searches supplemental learning links, and runs LLM capstone code/repo evaluations (`services/skill_roadmap.py`, `services/roadmap_validation.py`, `services/links.py`, `services/capstone_review.py`, `routes/roadmaps.py`, `RoadmapPage.tsx`, `CapstoneReviewModal.tsx`).
- **E–F:** Persists `roadmaps`, `roadmap_tasks`, `learning_links`; caches Tavily link search in `.runtime/links/`.
- **G–H:**
  - `roadmap_validation.py` enforces strong structural invariants (single non-generic skill, span-matched step count, no hallucinated statistics or job titles, Tavily-only URLs, unique step advice, final `"prove"` capstone step).
  - `CapstoneReviewModal.tsx` (633 LOC) and `RoadmapPage.tsx` (1,372 LOC) are large tightly coupled components, while `services/roadmap.py` (232 LOC) sits alongside `services/skill_roadmap.py` (671 LOC) creating split ownership of roadmap concerns.
- **I (`RECOMMENDATION`):** Consolidate `roadmap.py` and `skill_roadmap.py` cleanly, delete `accounts.py:434` duplicate review endpoint, and split `RoadmapPage.tsx` subviews.

### 5.8 F14 Career Deep Dive (`/explore`)
- **A–D:** Independent role + location market explorer (`routes/explore.py`, `agents/explore_graph.py`, `services/explore.py`, `ExplorePage.tsx`).
- **E–F:** Persists `explore_runs`, `explore_facts`, `explore_summaries`. Integrates Tavily Search + Extract, SerpApi/Tavily (`compute_demand()`), and DeepSeek/LLM.
- **G–H — Confirmed Bugs Found:**
  1. **Zero automated tests:** Neither `routes/explore.py` (474 LOC) nor `services/explore.py` (1,083 LOC) has any unit or integration tests in `backend/tests/`.
  2. **Dead `genericOmitted` logic (`services/explore.py:880-898`):** Lines 888–889 already exclude `skill not in GENERIC_TERMS` from `skill_counts`, making the loop check `if skill in GENERIC_TERMS: generic_count += 1` at line 895 unreachable (`genericOmitted` stays `0`!).
  3. **Wrong multi-URL attribution (`services/explore.py:785, 799`):** `domain = next(iter(urls_to_domain.values()), "")` and `source_url = next(iter(urls_to_domain.keys()), "")` always grab the *first* dictionary entry rather than the URL corresponding to `page_text`, risking `V3` validation rejection or misattributed citations whenever multiple pages are extracted.
  4. **SSE Channel Memory Leak (`routes/explore.py:118-121`):** Unlike `services/pipeline.py:173` (which calls `registry.drop(run_id)`), `routes/explore.py` closes the channel without ever calling `registry.drop(explore_id)`, leaking every finished Explore SSE channel and event buffer in RAM permanently.
  5. **Internal Exception Leak (`routes/explore.py:293`):** Returns `detail=f"Explore failed: {str(e)}"` on unexpected 500 errors.
  6. **Event-loop assumption (`services/explore.py:871`):** Calls `asyncio.run(discover_postings(...))` inside `compute_demand()`, assuming execution always occurs in an unattached worker thread.
  7. **Obsolete `MOCK_PROFILES` (`services/explore.py:40-180+`):** Contains hardcoded synthetic profiles (`"electrician"`, `"engineer"` with `example.org`) violating the strict no-fabricated-fallback rule in `Career Deep Dive PRD.md`.
- **I (`RECOMMENDATION`):** Fix `generic_count` tracking, pass the exact `page_url` into `extract_facts`, schedule `registry.drop(explore_id)` after a brief replay TTL, sanitize 500 errors, migrate `POST /api/explore` to a Pydantic request body, remove `MOCK_PROFILES`, and write unit/API tests covering `D1–D5` and `V1–V4`.

---

## 6. Line-by-Line Code Quality Audit

Below is a direct classification of inspected code paths into **(A) Simplify / Cleanup**, **(B) Expand / Harden**, and **(C) Leave Unchanged**, backed by exact line citations and verbatim BEFORE / proposed AFTER code blocks.

### 6.1 Expand / Harden: Rate-Limit Bypass & Unbounded Bucket Leak (`backend/app/core/rate_limit.py:16-55`)
**Issue:** `client_identifier()` blindly trusts the leftmost `X-Forwarded-For` header supplied by the caller, `enforce_rate_limit()` unconditionally skips rate checks when `client == "testclient"`, and `_BUCKETS` never deletes stale `(bucket, client)` keys. Sending `X-Forwarded-For: testclient` completely disables rate limiting across `/auth/*`, `/uploads/*`, `/explore`, and `/capstone/*`, while unique random header strings grow `_BUCKETS` monotonically in RAM.

**BEFORE (`backend/app/core/rate_limit.py:16-55`):**
```python
def client_identifier(request: Request) -> str:
    forwarded = request.headers.get("x-forwarded-for", "").strip()
    if forwarded:
        first = forwarded.split(",")[0].strip()
        if first:
            return first
    if request.client and request.client.host:
        return str(request.client.host)
    return "unknown"


def enforce_rate_limit(
    request: Request,
    *,
    bucket: str,
    limit_per_minute: int,
) -> None:
    """Raise HTTP 429 if client exceeds ``limit_per_minute`` requests in 60s."""
    if limit_per_minute <= 0:
        return

    client = client_identifier(request)
    if client == "testclient":
        return

    now = time.monotonic()
    cutoff = now - _WINDOW_SECONDS
    key = (bucket, client)

    with _LOCK:
        timestamps = _BUCKETS.setdefault(key, deque())
        while timestamps and timestamps[0] <= cutoff:
            timestamps.popleft()
        if len(timestamps) >= limit_per_minute:
            raise HTTPException(
                status_code=status.HTTP_429_TOO_MANY_REQUESTS,
                detail="Too many requests. Please wait a minute before trying again.",
            )
        timestamps.append(now)
```

**PROPOSED AFTER (`RECOMMENDATION`):**
```python
def client_identifier(request: Request, *, trust_proxy_headers: bool = False) -> str:
    if trust_proxy_headers:
        forwarded = request.headers.get("x-forwarded-for", "").strip()
        if forwarded:
            # Behind a known reverse proxy, inspect rightmost untrusted hop or CF-Connecting-IP.
            first = forwarded.split(",")[0].strip()
            if first and first.lower() != "testclient":
                return first
    if request.client and request.client.host:
        return str(request.client.host)
    return "unknown"


def enforce_rate_limit(
    request: Request,
    *,
    bucket: str,
    limit_per_minute: int,
    trust_proxy_headers: bool = False,
) -> None:
    if limit_per_minute <= 0:
        return
    client = client_identifier(request, trust_proxy_headers=trust_proxy_headers)
    now = time.monotonic()
    cutoff = now - _WINDOW_SECONDS
    key = (bucket, client)

    with _LOCK:
        if len(_BUCKETS) > 10_000:
            stale = [k for k, q in _BUCKETS.items() if not q or q[-1] <= cutoff]
            for k in stale:
                del _BUCKETS[k]
        timestamps = _BUCKETS.setdefault(key, deque())
        while timestamps and timestamps[0] <= cutoff:
            timestamps.popleft()
        if len(timestamps) >= limit_per_minute:
            raise HTTPException(
                status_code=status.HTTP_429_TOO_MANY_REQUESTS,
                detail="Too many requests. Please wait a minute before trying again.",
            )
        timestamps.append(now)
```

---

### 6.2 Harden: Unbounded Upload RAM Buffering & Missing PDF Magic-Byte Check (`backend/app/api/routes/uploads.py:31-59`)
**Issue:** Unlike `roadmaps.py:103` (which caps reads via `await pdf.read(MAX_CAPSTONE_PDF_BYTES + 1)`), `_read_pdf()` reads the entire upload stream into RAM (`await file.read()`) before checking `max_upload_bytes`, enabling memory exhaustion with large uploads. It also permits `application/octet-stream` without checking the `%PDF-` signature.

**BEFORE (`backend/app/api/routes/uploads.py:40-59`):**
```python
async def _read_pdf(file: UploadFile) -> tuple[bytes, str]:
    filename = file.filename or "upload.pdf"
    if not filename.lower().endswith(".pdf") and file.content_type not in _PDF_TYPES:
        raise HTTPException(
            status_code=status.HTTP_415_UNSUPPORTED_MEDIA_TYPE,
            detail="Only PDF files are accepted.",
        )

    data = await file.read()
    limit = get_settings().max_upload_bytes
    if len(data) > limit:
        raise HTTPException(
            status_code=status.HTTP_413_REQUEST_ENTITY_TOO_LARGE,
            detail=f"PDF is larger than {limit // (1024 * 1024)} MB.",
        )
    if not data:
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_ENTITY, detail="The file is empty."
        )
    return data, filename
```

**PROPOSED AFTER (`RECOMMENDATION`):**
```python
async def _read_pdf(file: UploadFile) -> tuple[bytes, str]:
    filename = file.filename or "upload.pdf"
    if not filename.lower().endswith(".pdf") and file.content_type not in _PDF_TYPES:
        raise HTTPException(
            status_code=status.HTTP_415_UNSUPPORTED_MEDIA_TYPE,
            detail="Only PDF files are accepted.",
        )

    limit = get_settings().max_upload_bytes
    data = await file.read(limit + 1)
    if len(data) > limit:
        raise HTTPException(
            status_code=status.HTTP_413_REQUEST_ENTITY_TOO_LARGE,
            detail=f"PDF is larger than {limit // (1024 * 1024)} MB.",
        )
    if not data:
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_ENTITY, detail="The file is empty."
        )
    if not data.lstrip().startswith(b"%PDF-"):
        raise HTTPException(
            status_code=status.HTTP_415_UNSUPPORTED_MEDIA_TYPE,
            detail="Uploaded file is not a valid PDF document.",
        )
    return data, filename
```

---

### 6.3 Bug Fix: Dead `genericOmitted` Counter & Multi-URL Attribution Bug (`backend/app/services/explore.py:782-805, 881-907`)
**Issue 1:** In `compute_demand()` (`explore.py:881-898`), `generic_count` is always `0` because lines 888–889 skip `GENERIC_TERMS` before adding them to `skill_counts`, leaving the identical check at line 895 dead code.  
**Issue 2:** In `extract_facts()` (`explore.py:785, 799`), `next(iter(urls_to_domain...))` selects the *first* key/value of the whole URL map rather than the URL corresponding to the extracted `page_text`.

**BEFORE (`backend/app/services/explore.py:881-898`):**
```python
    skill_counts = {}
    total_valid = 0
    for posting in postings:
        if posting.get("validationStatus") in {"Verified active", "Expired"}:
            total_valid += 1
            for req in posting.get("requirements", []):
                skill = str(req.get("skill") or "").strip().lower()
                if skill and skill not in GENERIC_TERMS:
                    skill_counts[skill] = skill_counts.get(skill, 0) + 1

    # Build D3 chart data
    items = []
    generic_count = 0
    for skill, count in sorted(skill_counts.items(), key=lambda x: -x[1])[:20]:
        if skill in GENERIC_TERMS:
            generic_count += 1
            continue
```

**PROPOSED AFTER (`RECOMMENDATION`):**
```python
    skill_counts: dict[str, int] = {}
    generic_omitted: set[str] = set()
    total_valid = 0
    for posting in postings:
        if posting.get("validationStatus") in {"Verified active", "Expired"}:
            total_valid += 1
            for req in posting.get("requirements", []):
                skill = str(req.get("skill") or "").strip().lower()
                if not skill:
                    continue
                if skill in GENERIC_TERMS:
                    generic_omitted.add(skill)
                    continue
                skill_counts[skill] = skill_counts.get(skill, 0) + 1

    items = []
    generic_count = len(generic_omitted)
    for skill, count in sorted(skill_counts.items(), key=lambda x: -x[1])[:20]:
```

---

### 6.4 Simplify: Remove `pandas` Dependency for Single GroupBy (`backend/app/tools/deterministic.py:246-310`)
**Issue:** `analyze_skill_demand` is the **only** call site importing `pandas` across the entire repository (`deterministic.py:26,295`). Replacing one `DataFrame.groupby()` with pure Python removes `pandas>=2.0` + `numpy` from `requirements.txt`, trimming container image size, cold-start latency, and Render RAM usage.

**BEFORE (`backend/app/tools/deterministic.py:282-312`):**
```python
        for key, norm_type in seen.items():
            records.append(
                {
                    "posting": posting_index,
                    "skill": key,
                    "is_required": 1 if norm_type == "required" else 0,
                    "is_preferred": 1 if norm_type == "preferred" else 0,
                }
            )

    if not records:
        return []

    frame = pd.DataFrame(records)
    grouped = frame.groupby("skill").agg(
        listing_count=("posting", "nunique"),
        required_count=("is_required", "sum"),
        preferred_count=("is_preferred", "sum"),
    )
    stats = [
        {
            "skill": display[str(key)],
            "listingCount": int(row["listing_count"]),
            "demandPct": round((int(row["listing_count"]) / total_postings) * 100),
            "requiredCount": int(row["required_count"]),
            "preferredCount": int(row["preferred_count"]),
            ...
```

**PROPOSED AFTER (`RECOMMENDATION`):**
```python
    counts: dict[str, list[int]] = {}  # key -> [listing_count, required_count, preferred_count]
    for posting_index, requirements in enumerate(groups):
        seen: dict[str, str] = {}
        ...
        for key, norm_type in seen.items():
            bucket = counts.setdefault(key, [0, 0, 0])
            bucket[0] += 1
            if norm_type == "required":
                bucket[1] += 1
            else:
                bucket[2] += 1

    if not counts:
        return []

    stats = [
        {
            "skill": display[key],
            "listingCount": listing_count,
            "demandPct": round((listing_count / total_postings) * 100),
            "requiredCount": required_count,
            "preferredCount": preferred_count,
            "requirementType": "required" if required_count >= preferred_count else "preferred",
        }
        for key, (listing_count, required_count, preferred_count) in counts.items()
    ]
```

---

### 6.5 Performance Fix: N+1 Queries in Workspace Library (`backend/app/api/routes/accounts.py:165-166, 244-250`)
**Issue:** `get_library()` calls `db.get(JobListing, rm.job_id)` inside the saved-roadmaps loop (line 166) AND calls `db.get(JobListing, j["id"])` inside the saved-jobs loop (line 245) while also lazy-loading `listing.requirements` (line 248).

**BEFORE (`backend/app/api/routes/accounts.py:165-167, 244-250`):**
```python
    for rm in roadmap_rows:
        job = db.get(JobListing, rm.job_id)
        ...
    for j in jobs:
        listing = db.get(JobListing, j["id"])
        if listing and any(
            (r.skill_name or "").strip().lower() == skill_label.strip().lower()
            for r in listing.requirements
        ):
            matched_saved += 1
```

**PROPOSED AFTER (`RECOMMENDATION`):**
```python
    needed_job_ids = {rm.job_id for rm in roadmap_rows if rm.job_id} | {
        str(j["id"]) for j in jobs if j.get("id")
    }
    listings_by_id = (
        {
            row.id: row
            for row in db.scalars(
                select(JobListing)
                .where(JobListing.id.in_(needed_job_ids))
                .options(selectinload(JobListing.requirements))
            ).all()
        }
        if needed_job_ids
        else {}
    )
```

---

### 6.6 Reliability Fix: Infinite Reconnect Loop in `streamSse()` (`frontend/src/api/client.ts:89-136`)
**Issue:** `streamSse()` wraps every `fetch()` error and non-`2xx` HTTP response (including `401 Unauthorized`, `403 Forbidden`, `404 Not Found`) inside an unbounded `while (!controller.signal.aborted)` loop capped at 5s intervals. A deleted run or expired token spins forever until the tab closes.

**BEFORE (`frontend/src/api/client.ts:89-135`):**
```ts
  async function connect(): Promise<void> {
    while (!controller.signal.aborted) {
      try {
        ...
        const response = await fetch(sseUrl(path), { headers, signal: controller.signal });
        if (!response.ok) throw new Error(`SSE request failed (${response.status})`);
        ...
      } catch (cause) {
        if (controller.signal.aborted) return;
        const error = cause instanceof Error ? cause : new Error(String(cause));
        onError(error);
      }
      await new Promise<void>((resolve) => window.setTimeout(resolve, retryDelay));
      retryDelay = Math.min(retryDelay * 2, 5000);
    }
  }
```

**PROPOSED AFTER (`RECOMMENDATION`):**
```ts
  let consecutiveFailures = 0;
  async function connect(): Promise<void> {
    while (!controller.signal.aborted) {
      try {
        ...
        const response = await fetch(sseUrl(path), { headers, signal: controller.signal });
        if (!response.ok) {
          const fatal = [401, 403, 404, 410].includes(response.status);
          const err = new Error(`SSE request failed (${response.status})`);
          if (fatal) {
            onError(err);
            return;
          }
          throw err;
        }
        consecutiveFailures = 0;
        ...
      } catch (cause) {
        if (controller.signal.aborted) return;
        consecutiveFailures += 1;
        onError(cause instanceof Error ? cause : new Error(String(cause)));
        if (consecutiveFailures >= 6) return;
      }
      await new Promise<void>((resolve) => window.setTimeout(resolve, retryDelay));
      retryDelay = Math.min(retryDelay * 2, 5000);
    }
  }
```

---

### 6.7 Data Integrity Fix: Enable SQLite Foreign Keys (`backend/app/db/base.py:37-44`)
**Issue:** `_configure_sqlite` configures `busy_timeout=30000` and `journal_mode=WAL` but omits `PRAGMA foreign_keys=ON`. Consequently, all `ForeignKey(..., ondelete="CASCADE")` declarations on SQLite are silently ignored by the engine unless ORM session deletes manually load child relationships.

**BEFORE (`backend/app/db/base.py:37-44`):**
```python
if settings.is_sqlite:
    @event.listens_for(engine, "connect")
    def _configure_sqlite(dbapi_connection: Any, _connection_record: Any) -> None:
        cursor = dbapi_connection.cursor()
        cursor.execute("PRAGMA busy_timeout=30000")
        if not settings.database_url.rstrip("/").endswith(":memory:"):
            cursor.execute("PRAGMA journal_mode=WAL")
        cursor.close()
```

**PROPOSED AFTER (`RECOMMENDATION`):**
```python
if settings.is_sqlite:
    @event.listens_for(engine, "connect")
    def _configure_sqlite(dbapi_connection: Any, _connection_record: Any) -> None:
        cursor = dbapi_connection.cursor()
        cursor.execute("PRAGMA foreign_keys=ON")
        cursor.execute("PRAGMA busy_timeout=30000")
        if not settings.database_url.rstrip("/").endswith(":memory:"):
            cursor.execute("PRAGMA journal_mode=WAL")
        cursor.close()
```

---

### 6.8 Dead Code & Redundant Modules to Remove
Static cross-reference scans (`Select-String`) identified **2,432 lines of unreferenced frontend files** plus redundant backend endpoints/stubs:
- **Dead Frontend Pages/Components (0 imports elsewhere in `frontend/src/`):**
  - `frontend/src/pages/ConnectedFlow.tsx` (994 lines — obsolete monolithic flow superseded by `App.tsx` multi-page routing)
  - `frontend/src/components/EvidenceLedgerPreview.tsx` (406 lines)
  - `frontend/src/components/FeatureShowcaseCards.tsx` (406 lines)
  - `frontend/src/components/PrecisionRadarCanvas.tsx` (195 lines)
  - `frontend/src/components/CosmicRadarCanvas.tsx` (192 lines)
  - `frontend/src/components/SelectMenu.tsx` (176 lines)
  - `frontend/src/components/AgentPipeline.tsx` (63 lines)
- **Redundant Backend Mock Endpoint:** `POST /api/users/{user_id}/roadmaps/{roadmap_id}/review-capstone` (`backend/app/api/routes/accounts.py:434-478`) returns hardcoded static strengths/improvements and duplicates the real capstone reviewer at `POST /api/roadmaps/{roadmap_id}/capstone/review` (`backend/app/api/routes/roadmaps.py:87`).
- **Stale Explore Mock Fixtures:** `MOCK_PROFILES` (`backend/app/services/explore.py:40-180+`) uses hardcoded `"example.org"` citations despite `Career Deep Dive PRD.md` banning fabricated profiles.

### 6.9 Well-Designed Code to Leave Unchanged
- `backend/app/services/fairness.py` (67 lines): Clean, stateless, dependency-free projection stripping 14 protected demographic attributes before scoring.
- `backend/app/services/roadmap_validation.py` (239 lines): Strict deterministic guard blocking invented demand percentages, fabricated URLs, duplicate step copy, and generic skills (`"communication"`, `"leadership"`, etc.).
- `backend/app/core/auth.py` (password hashing/verification): Uses PBKDF2-HMAC-SHA256 with random 16-byte salt and `hmac.compare_digest` (only the token TTL/single-session storage needs expansion).

---

## 7. Database & Data Model Review

### 7.1 Schema Inventory (23 Tables in `backend/app/db/models.py`)

| # | Table (`__tablename__`) | Line | Purpose | Primary / Foreign Keys & Constraints | Notable Design Notes |
| --- | --- | --- | --- | --- | --- |
| 1 | `users` | L44 | Core profile, auth credentials, saved jobs JSON | PK `id`; FK `target_job_id -> job_listings.id` | Stores `auth_token_hash` (single session) & `saved_jobs` JSON array |
| 2 | `accounts` | L81 | Secondary account link mirror | PK/FK `user_id -> users.id (CASCADE)` | Legacy mirror around `User` |
| 3 | `user_skills` | L89 | Confirmed & unconfirmed skills + evidence metadata | `uq_user_skill(user_id, skill_name)`; FK `user_id`, `project_id` | Clean normalization |
| 4 | `user_projects` | L112 | Candidate portfolio/academic projects | FK `user_id -> users.id (CASCADE)` | — |
| 5 | `courses` | L129 | Optional university curriculum courses | FK `user_id -> users.id (CASCADE)` | Includes optional outcomes/source URL |
| 6 | `analysis_runs` | L155 | Assessment execution state & aggregate JSON result | FK `user_id -> users.id (SET NULL)`; partial unique index `uq_active_run_user_kind` | `result` JSON overlaps relational child tables |
| 7 | `run_events` | L183 | Persisted SSE timeline per assessment run | `uq_run_event_seq(run_id, seq)`; FK `run_id` | Supports replay after disconnect |
| 8 | `job_listings` | L207 | Discovered & verified job postings | FK `run_id -> analysis_runs.id (SET NULL, indexed)` | Stores snippet/description & platform metadata |
| 9 | `job_requirements` | L241 | Extracted skill/tool requirements per posting | `uq_job_requirement(job_id, skill_name)`; FK `job_id` | — |
| 10 | `job_matches` | L271 | Deterministic per-user/per-job score breakdown | `uq_job_match_user_job(user_id, job_id)` | — |
| 11 | `curriculum_mappings` | L293 | Course-to-requirement coverage mapping | `uq_curriculum_mapping(course_id, requirement_id)` | — |
| 12 | `skill_gaps` | L314 | Ranked missing/unconfirmed skill gaps | `uq_skill_gap(user_id, job_id, skill_name)` | — |
| 13 | `roadmaps` | L338 | Single-skill learning roadmaps & capstone reviews | `uq_roadmap_version(user_id, job_id, version)` | Mixes `payload` & `capstone_review_json` blobs with `roadmap_tasks` |
| 14 | `roadmap_tasks` | L385 | Individual Learn/Build/Prove milestones | FK `roadmap_id (CASCADE)`, gap FKs `(SET NULL)` | — |
| 15 | `learning_links` | L429 | Grounded external resources per roadmap task | FK `roadmap_task_id (CASCADE)` | — |
| 16 | `agent_memory` | L456 | Episodic/long-term agent memory **+ Postgres cost ledger** | FK `user_id`, `run_id` `(CASCADE)` | **Anti-pattern:** overloaded with `user_id=None` for global cost counters |
| 17 | `explore_runs` | L478 | F14 Career Deep Dive run metadata & capability token hash | FK `user_id -> users.id (SET NULL)` | Uses `owner_token_hash` for anonymous access |
| 18 | `explore_facts` | L514 | Extracted & validated facts (D1–D5) with source quote | FK `run_id -> explore_runs.id (CASCADE)` | Strong citation audit columns |
| 19 | `explore_summaries` | L549 | Synthesized per-dimension summaries | `uq_explore_summary(run_id, dimension)` | — |
| 20 | `skill_aliases` | L569 | Cached canonical skill normalizations | `UniqueConstraint` on alias | DB-backed alias lookup cache |
| 21 | `serpapi_cache` | L588 | 24h SerpApi engine query response cache | `cache_key` (`unique, index=True`) | Cuts duplicate SerpApi spend |
| 22 | `serpapi_credit_ledger` | L612 | SerpApi API call credit audit trail | `created_at` (`index=True`) | Tracks monthly 250-credit budget |
| 23 | `requirement_extraction_cache` | L637 | Cached LLM job-requirement extractions | `fingerprint` (`unique, index=True`) | Avoids re-extracting unchanged descriptions |

### 7.2 Entity-Relationship Diagram

```mermaid
erDiagram
    users ||--o| accounts : "1:1"
    users ||--o{ user_projects : owns
    users ||--o{ user_skills : has
    user_projects ||--o{ user_skills : backs
    users ||--o{ courses : enrolls
    users ||--o{ analysis_runs : starts
    analysis_runs ||--o{ run_events : emits
    analysis_runs ||--o{ job_listings : discovers
    job_listings ||--o{ job_requirements : specifies
    users ||--o{ job_matches : scores
    job_listings ||--o{ job_matches : scored_in
    courses ||--o{ curriculum_mappings : covers
    job_requirements ||--o{ curriculum_mappings : mapped_by
    users ||--o{ skill_gaps : has
    job_listings ||--o{ skill_gaps : identifies
    users ||--o{ roadmaps : owns
    job_listings ||--o{ roadmaps : targets
    roadmaps ||--o{ roadmap_tasks : contains
    roadmap_tasks ||--o{ learning_links : references
    users ||--o{ explore_runs : optionally_owns
    explore_runs ||--o{ explore_facts : validates
    explore_runs ||--o{ explore_summaries : synthesizes
    users ||--o{ agent_memory : stores
    analysis_runs ||--o{ agent_memory : records
```

### 7.3 Critical Database Weaknesses
1. **Alembic Bypassed (`backend/app/db/base.py:185-189`):** Although `alembic>=1.14` is in `requirements.txt:4`, `init_db()` states `# Skip alembic for now due to startup hangs` and falls back to `_ensure_columns()` (`base.py:64-177`) + `Base.metadata.create_all()`. Raw `ALTER TABLE` loops cannot alter column types, tighten constraints, rename columns cleanly, or roll back failed migrations.
2. **SQLite Missing `PRAGMA foreign_keys=ON` (`base.py:37-44`):** Database-level cascade rules do not fire on SQLite connections.
3. **Divergent Dual-Path Cost Persistence (`services/cost.py:65-95`):** On SQLite, cost totals persist via atomic `.tmp` JSON file writes in `.runtime/cost_counters.json` (lost whenever `/tmp` resets on ephemeral containers); on Postgres, cost totals overwrite a single `AgentMemory` row (`user_id=None`) via read-modify-write without `SELECT ... FOR UPDATE`, risking lost updates under concurrent workers.
4. **Missing Secondary Indexes:** While `job_listings.run_id`, `serpapi_cache.cache_key`, `serpapi_credit_ledger.created_at`, and `requirement_extraction_cache.fingerprint` are indexed, foreign-key columns such as `user_skills.user_id`, `roadmaps.user_id`, `roadmap_tasks.roadmap_id`, `job_requirements.job_id`, and `explore_facts.run_id` rely primarily on composite `UniqueConstraint` prefixes or sequential scans in SQLite/Postgres (`INFERENCE` — exact `EXPLAIN ANALYZE` on production Postgres was `NOT VERIFIED`).

---

## 8. API & Integration Review

### 8.1 Complete Endpoint Inventory (Mounted Under `/api`)

| Router | Method & Path | Middleware Auth | Rate Limit | Notes & Flaws |
| --- | --- | --- | --- | --- |
| `health` | `GET /health`, `GET /cost`, `GET /compliance` | `/health` public; `/cost` & `/compliance` require Bearer | None | Exposes system cost/compliance metrics behind Bearer auth without admin role |
| `accounts` | `POST /auth/register`, `POST /auth/login` | Public (`main.py:93`) | Account route limit (`accounts.py`) | Single active token per user; non-expiring |
| `accounts` | `POST /auth/logout` | Bearer | None | Clears `auth_token_hash` |
| `accounts` | `GET /users/{user_id}/library` | Bearer + `owns_user` | None | **N+1 `db.get(JobListing)` inside 2 loops** |
| `accounts` | `PUT/DELETE /users/{id}/saved-jobs/{job_id}`, `PATCH .../status` | Bearer + `owns_user` | None | Mutates `User.saved_jobs` JSON array |
| `accounts` | `DELETE /users/{id}/roadmaps/{roadmap_id}`, `PATCH /users/{id}/profile` | Bearer + `owns_user` | None | Cascade relies on ORM / FK integrity |
| `accounts` | `POST /users/{id}/roadmaps/{rm_id}/review-capstone` | Bearer + `owns_user` | None | **Dead/duplicate mock endpoint** returning hardcoded text |
| `accounts` | `POST /users/{id}/seed-demo` | Bearer + `owns_user` | None | **High Risk:** unguarded demo seeder runnable in production |
| `uploads` | `POST /uploads/cv`, `POST /uploads/curriculum` | **Public (`main.py:94`)** | Bypassable (`rate_limit.py:38`) | Unbounded `await file.read()`, no `%PDF-` magic check, triggers paid LLM |
| `users` | `POST /users` | **Public (`main.py:95`)** | None verified in `users.py` | Creates anonymous profile + issues Bearer token |
| `users` | `GET/PATCH /users/{id}`, `POST /confirm`, `PUT /projects\|skills\|courses`, `POST /target-role`, `POST /reassess`, `DELETE /cv` | Bearer + `owns_user` | None | Clean domain lifecycle |
| `runs` | `POST /runs`, `GET /runs/{id}`, `GET /runs/{id}/events` | Bearer + `owns_run` | None explicit (`max_concurrent_runs` global semaphore) | `POST /runs` also checks `request.state.user_id != payload.user_id` |
| `jobs` | `GET /runs/{run_id}/jobs`, `GET /jobs?runId=...` | Bearer + `owns_run` | None | Query param `runId` required by middleware (`main.py:142`) |
| `jobs` | `GET /jobs/{id}`, `GET /jobs/{id}/gaps`, `GET/POST /jobs/{id}/roadmap`, `POST /jobs/{id}/roadmap/save`, `POST /users/{id}/target-job` | Bearer + `owns_job`/`owns_user` | None | Consistent Pydantic response contracts |
| `roadmaps` | `GET /roadmaps/{id}`, `PATCH /roadmaps/{id}/tasks/{task_id}`, `POST .../find-more`, `POST .../capstone/review`, `POST .../capstone/confirm` | Bearer + `owns_roadmap` | `10/min` review, `15/min` confirm (bypassable) | Uses safe `read(MAX_CAPSTONE_PDF_BYTES + 1)` bound! |
| `explore` | `POST /explore` | **Public (`main.py:96`)** | `30/min` (bypassable) | Uses raw `await request.json()`; leaks raw `str(e)` on 500 |
| `explore` | `GET /explore/{id}`, `GET /explore/{id}/events` | `X-Explore-Token` or Bearer (`owns_explore`) | None | SSE channel never dropped after finish |

### 8.2 External Integrations Audit
- **SerpApi (`services/deep_search.py`, `services/serpapi_engines.py`):** Queries `google_jobs`, `glassdoor_jobs`, `indeed_jobs`, and `upwork_jobs` via async `httpx` with `serpapi_engine_timeout_s = 10.0`, 24h Postgres/SQLite response cache (`serpapi_cache`), per-engine failure circuit breaker (`_ENGINE_CIRCUIT`), and a 250-credit monthly ledger (`serpapi_credit_ledger`). Graceful degradation falls back to Tavily search, stale SerpApi cache, or explicit empty state.
- **Tavily (`services/search.py`, `services/links.py`, `services/explore.py`):** Supplies job search fallback, learning resource discovery (cached 720m in `.runtime/links/`), and F14 Explore web search + page text extraction.
- **LLM Gateway (`agents/llm.py`):** OpenAI-compatible DeepSeek (`deepseek-flash`), Gemini (`google_genai`), or OpenAI models with `llm_timeout_seconds = 20.0`, `llm_max_retries = 1`, JSON structured output, and RM 150 cumulative cost gate (`services/cost.py`).

---

## 9. Performance & Scalability Audit

### 9.1 Confirmed Bottlenecks (Observed Directly in Code)
1. **Hard Single-Process Constraint (`DEPLOYMENT.md:16`):** `RunRegistry`, `_RUN_TASKS`, `_EXPLORE_TASKS`, `rate_limit._BUCKETS`, `InMemorySaver()`, `_ENGINE_CIRCUIT`, and `_QUERY_PLAN_CACHE` all live in Python heap memory. Running `uvicorn --workers 2+` breaks SSE delivery, bypasses concurrency limits, and splits rate-limit state.
2. **Three Confirmed Unbounded RAM Leaks:**
   - `routes/explore.py:118-121` closes finished Explore `RunChannel` objects without calling `registry.drop(explore_id)`.
   - `agents/memory.py:26-28` initializes a process-wide `InMemorySaver()` whose checkpoint dictionary grows with every assessment run without eviction.
   - `core/rate_limit.py:12,46` inserts `(bucket, client)` keys into `_BUCKETS` without ever pruning expired clients.
3. **N+1 Database Access (`routes/accounts.py:166, 245-248`):** Iterating over saved roadmaps and saved jobs triggers individual primary-key queries plus lazy-loaded `JobListing.requirements`.
4. **Full-Payload Upload Buffering (`routes/uploads.py:48`):** `await file.read()` reads unbounded multipart payloads into RAM prior to checking `max_upload_bytes`.
5. **Sync-Inside-Async Event-Loop Fragility (`agents/tools.py:35`, `services/explore.py:871`):** `search_job_listings()` and `compute_demand()` invoke `asyncio.run(...)` assuming worker-thread execution (`asyncio.to_thread`), which raises `RuntimeError` if called directly on an active asyncio loop.
6. **Container Weight (`requirements.txt:10`):** Installing `pandas>=2.0` pulls `numpy` into low-memory Render Free containers (`512 MB` typical limit — `INFERENCE`) strictly for one `groupby()` aggregation.

### 9.2 Potential Scalability Risks
- **SQLite Write Contention (`db/base.py:28,41`):** Concurrent assessment persistence and Explore fact writes serialize through SQLite WAL write locks (up to 30s busy timeout).
- **Non-Atomic Postgres Cost Updates (`services/cost.py:74-95`):** Concurrent API calls under multi-worker Postgres will overwrite each other's `AgentMemory` JSON cost counters.
- **Browser SSE Reconnect Storm (`frontend/src/api/client.ts:89-135`):** Unbounded reconnect loop on 4xx responses creates unnecessary load on API auth/DB lookups.

### 9.3 Areas Requiring Benchmarking (`NOT VERIFIED`)
- End-to-end p50/p95 latency of SerpApi 4-engine Deep Search + LLM batch requirement extraction (`NOT VERIFIED`).
- Memory high-water mark under 20+ concurrent uploads + Explore + Assessment runs on Render Free tier (`NOT VERIFIED`).
- Frontend bundle size, TTI, and React rendering performance on `RankedJobsPage.tsx` (2,036 LOC) when filtering 50+ postings (`NOT VERIFIED`).

---

## 10. Security Audit

*Zero credentials, tokens, or secrets from `.env` files were accessed or reproduced.*

| Severity | Finding | Location (`file:line`) | Attack / Failure Scenario | Remediation |
| --- | --- | --- | --- | --- |
| **HIGH** | **Total Rate-Limit Bypass via `X-Forwarded-For: testclient`** | `backend/app/core/rate_limit.py:16-39` | Sending `X-Forwarded-For: testclient` skips rate limiting entirely; random spoofed headers evade per-IP caps and bloat `_BUCKETS` RAM. | Remove `"testclient"` bypass from production code (use explicit config flag in tests) and only honor proxy headers from trusted reverse-proxy IPs. |
| **HIGH** | **Unauthenticated Paid LLM & Search Exhaustion** | `backend/app/main.py:94-96`, `routes/uploads.py:62,120`, `routes/explore.py:177` | Anonymous attackers bypass rate limiting (above) and repeatedly hit `/api/uploads/cv`, `/api/uploads/curriculum`, or `/api/explore` to burn `PLOTOS_LLM_API_KEY` & Tavily budget. | Require short-lived session/upload capability tokens or CAPTCHA/turnstile challenge, enforce fixed rate limits, and isolate upload/explore spend quotas. |
| **HIGH** | **Demo Database Seeder Exposed in Production** | `backend/app/api/routes/accounts.py:481-579` | Any authenticated user in production can invoke `POST /api/users/{id}/seed-demo` to inject synthetic sample skills/jobs/runs into production Postgres. | Guard with `if settings.environment.lower() == "production": raise HTTPException(404)` (or require explicit dev flag). |
| **MEDIUM** | **Unbounded PDF Memory Read & Weak File Type Check** | `backend/app/api/routes/uploads.py:31,42-50` | Oversized files buffer into RAM before size rejection; non-PDF payloads disguised as `.pdf` or `application/octet-stream` enter `pypdf`. | Read `limit + 1` bytes defensively (matching `roadmaps.py:103`) and assert `%PDF-` header magic bytes. |
| **MEDIUM** | **Non-Expiring Single-Session Bearer Tokens in `localStorage`** | `backend/app/core/auth.py:14-27`, `frontend/src/api/client.ts:12,69` | Stolen tokens never expire; `localStorage` is readable by any JS/XSS; logging in on device B invalidates device A silently. | Introduce a `user_sessions` table with `expires_at` (or HttpOnly `SameSite=Lax` session cookies). |
| **MEDIUM** | **Internal Exception String Leakage** | `backend/app/api/routes/explore.py:293` | Uncaught exceptions return raw `detail=f"Explore failed: {str(e)}"` to unauthenticated callers, potentially exposing internal library/DB errors. | Log full stack trace server-side and return generic `500 Explore run failed` in non-development environments. |
| **MEDIUM** | **Permissive Wildcard Vercel CORS Regex** | `backend/app/core/config.py:30`, `main.py:159` | `^https://plotos(?:-[a-z0-9-]+)?\.vercel\.app$` trusts *any* third-party Vercel deployment named `plotos-<attacker>.vercel.app`. | Lock `allow_origins` to exact production & team preview domains or use Vercel team slug prefixes. |
| **LOW** | **Indirect Prompt Injection Surface (Web & PDFs)** | `services/explore.py:746-768`, `services/llm_requirements.py`, `gemini_pdf.py` | Malicious job pages or CVs containing prompt overrides enter LLM context. Largely neutralized downstream by V1–V4 and `roadmap_validation.py`, but can degrade prose outputs. | Wrap untrusted excerpts in structural isolation markers and continue strictly validating outputs deterministically. |
| **LOW** | **Legacy Mock Capstone Endpoint Active** | `backend/app/api/routes/accounts.py:434-478` | Returns fabricated static feedback and mutates task status via an unvalidated legacy path instead of `roadmaps.py:87`. | Deprecate and remove endpoint. |
| **INFO** | **Verified Security Controls** | `core/auth.py`, `main.py:85-154`, `services/fairness.py`, `frontend/src/` | PBKDF2-SHA256 password hashes + `hmac.compare_digest`, centralized user/run/job/roadmap/explore ownership middleware, 14-attribute fairness stripping, zero `dangerouslySetInnerHTML`/`innerHTML`/`eval(` sinks in `frontend/src/`. | Preserve these invariants during future refactors. |

---

## 11. AI / Machine Learning Audit

### 11.1 Boundary Between Deterministic Logic and LLM Reasoning
Plotos enforces a deliberate architectural boundary separating verifiable math from unstructured language tasks:

| Concern | Deterministic Python Module(s) | LLM / External Retrieval Module(s) | Assessment |
| --- | --- | --- | --- |
| **Profile Parsing** | `services/pdf.py` (`pypdf` text extraction, regex section/course parsing) | `services/gemini_pdf.py` (`parse_cv_with_gemini`, `parse_curriculum_with_gemini`), `llm_requirements.normalize_skill_terms` | Clean hybrid: works offline deterministically; UI forces user confirmation (`/confirm`). |
| **Job Search & Discovery** | `services/deep_search.py` (cache, credit ledger, circuit breaker), `services/search.py` (dedupe, URL canonicalization) | `services/llm_query_planner.py` (country `gl`, title variants, locations), `services/llm_relevance.py` | Strong cache & fallback hierarchy; provider split across multiple 1,000+ line files. |
| **Requirement Extraction** | Keyword matcher fallback + `requirement_extraction_cache` | `services/llm_requirements.py` | Well-bounded structured schema extraction with DB fingerprint caching. |
| **Matching, Demand & Ranking** | `tools/deterministic.py`, `services/match.py`, `services/fairness.py`, `services/assessment.py` | **None** | Strictly zero LLM influence on numeric scores, percentages, ranks, or protected attributes. |
| **Curriculum Coverage** | `services/coverage.py` (title/year keyword fallback) | `services/llm_coverage.py` | Optional LLM classification bounded by 4 fixed coverage labels. |
| **Assessment Orchestration** | `agents/graph.py`, `agents/nodes.py` (`_validator_rules`, `retry_node`, `finalize_node`) | `nodes.py` optional `_agent_notes_enabled()` (`llm_agent_notes=False` by default, `config.py:103`) | See §11.2 below. |
| **Single-Skill Roadmap** | `services/roadmap_validation.py` (`validate_roadmap`), `services/links.py` (Tavily retrieval & domain ranking) | `services/skill_roadmap.py` (step authoring, capstone design) | High hallucination resistance: URLs and numbers are cross-checked post-generation. |
| **Capstone Review** | File/URL parsing & task status update (`routes/roadmaps.py`) | `services/capstone_review.py` | Solid LLM evaluation against submitted repo/PDF evidence. |
| **F14 Career Deep Dive** | `explore.py:validate_fact` (V1–V4), `routes/explore.py:400-445` (pay-band separation) | `explore.py` (`normalise_input`, `extract_facts`, D1–D5 synthesis, D3 relevance filter) | Good rule intent, weakened by V1 heuristic looseness and bugs in §6.3. |

### 11.2 LangGraph Evaluation: Value vs Architectural Overhead
- **What LangGraph Does (`agents/graph.py`, `agents/nodes.py`):** Compiles a fixed 8-node `StateGraph` (`plan -> profile -> market -> curriculum -> validator -> retry -> coach -> finalize`) with an `InMemorySaver` checkpointer (`agents/memory.py:26-28`) and emits stage status via LangGraph's synchronous custom stream writer bridged into asyncio SSE (`services/pipeline.py`).
- **Critical Observation:** Because `settings.llm_agent_notes` defaults to `False` (`config.py:103`), **four out of five agent nodes (`plan`, `profile`, `market`, `validator`, `coach`) execute deterministically without invoking an LLM agent loop by default.** Even when enabled, `market_node` and `validator_node` still delegate core work to procedural functions (`run_assessment()`, `_validator_rules()`). Moreover, `agents/tools.py:35` binds synchronous LangChain tools that call `asyncio.run(...)`, requiring LangGraph to execute inside a dedicated `asyncio.to_thread` worker (`INFERENCE`).
- **Verdict (`INFERENCE` / `RECOMMENDATION`):** LangGraph currently provides structural traceability (visualizable 8-stage graph, typed `AgentState`, single conditional retry edge) and satisfies multi-agent competition requirements, at the cost of extra dependency weight (`langchain>=1.0`, `langgraph>=1.0`, `langchain-openai`, `langchain-google-genai`), thread-bridging complexity, and an unbounded `InMemorySaver`. Unless autonomous tool-calling loops are re-enabled (`llm_agent_notes=True`), LangGraph is heavier than a plain async Python state machine.

### 11.3 Hallucination & Grounding Controls
- **Strong Controls:** `roadmap_validation.py` rejects any draft mentioning ungrounded percentages (`_PERCENT`), ungrounded posting counts (`_COUNT`), role-at-company hallucinations (`_ROLE_AT_COMPANY`), generic non-actionable skills (`GENERIC_SKILL_TERMS`), or URLs outside Python-fetched Tavily results (`links.py`).
- **Identified Gaps:**
  1. `validate_fact()` rule **V1** (`services/explore.py:821-832`) accepts quotes if at least **60% of words > 2 characters** appear anywhere in `page_text`. Reordered fragments or common vocabulary can pass V1 even if the quoted sentence does not exist verbatim (`INFERENCE`).
  2. Multi-URL extraction attribution bug (`explore.py:785,799`) tags extracted facts with the *first* URL in `urls_to_domain`, bypassing accurate per-source provenance.

### 11.4 Cost & Latency Economics
- Defaults enforce an RM 150 cap (`config.py:137`) with USD-to-MYR conversion (`4.70`), configured DeepSeek rates (`$0.30/1M` input, `$1.20/1M` output at `config.py:134-135`), SerpApi 24h DB cache (`serpapi_cache`), 250-credit monthly budget (`serpapi_credit_ledger`), requirement fingerprint cache (`requirement_extraction_cache`), and 720-min link caches.
- **Cost Risks:** Public `/api/uploads/cv`, `/api/uploads/curriculum`, and `/api/explore` invoke paid LLM/Tavily pipelines without user authentication while rate limiting is bypassable (`rate_limit.py:38`); Render config sets `PLOTOS_LLM_MODEL=deepseek-flash` (`render.yaml:24`) which should be verified live against DeepSeek's API model identifiers (`NOT VERIFIED`).

---

## 12. Testing & Reliability

### 12.1 Observed Test Suite Inventory
Static inspection of `backend/tests/` found **15 test files containing 129 test functions**. Live test execution (`pytest`) was not run during this read-only audit (`NOT VERIFIED`).

| File | Measured Tests | Lines | Focus Area |
| --- | --- | --- | --- |
| `test_search.py` | 20 | 406 | Job discovery, normalization, URL & search page filtering |
| `test_tools.py` | 16 | 221 | Deterministic scoring, demand, deduplication, aliases |
| `test_api.py` | 15 | 419 | End-to-end FastAPI assessment, jobs, gaps, runs APIs |
| `test_deep_search.py` | 14 | 624 | SerpApi 4-engine adapter, budget tiers, circuit breaker, cache |
| `test_skill_roadmap.py` | 14 | 310 | Single-skill roadmap generation, save conflict, progress tracking |
| `test_compliance_cost.py` | 10 | 310 | Fairness attribute stripping, RM 150 cost cap & audit persistence |
| `test_audit_fields.py` | 8 | 164 | Audit timestamps, source provenance, citation fields |
| `test_graph.py` | 6 | 167 | LangGraph node transitions & conditional retry routing |
| `test_upload_validator.py` | 6 | 122 | PDF extraction & upload validation rules |
| `test_validator.py` | 6 | 218 | Evidence validator & roadmap validator rejection rules |
| `test_links.py` | 5 | 84 | Learning-link ranking, deduplication, and cache |
| `test_capstone_reviewer.py` | 4 | 196 | Capstone evaluation & skill promotion flow |
| `test_auth.py` | 3 | 59 | Ownership middleware & Bearer auth rejections |
| `test_accounts.py` | 1 | 58 | Account registration / login basics |
| `test_events.py` | 1 | 12 | SSE channel publish / subscribe framing |
| **Backend Total** | **129** | **3,370** | **Executed status: `NOT VERIFIED`** |
| **Frontend Unit / E2E** | **0 unit files** | — | `@playwright/test` in `frontend/package.json:21`, but no spec suite located (`NOT VERIFIED`) |

### 12.2 High-Risk Untested Paths
1. **Zero Coverage on F14 Career Deep Dive:** `routes/explore.py` (474 LOC) and `services/explore.py` (1,083 LOC) have **no dedicated test file**, leaving `normalise_input`, `validate_fact` V1–V4, D4 pay-band separation, SSE streaming, and the confirmed bugs in §6.3 unguarded.
2. **Account Workspace Mutations:** Only 1 test covers `accounts.py` (588 LOC); `GET /library`, `DELETE /roadmaps/{id}`, `PATCH /profile`, `review-capstone`, and `seed-demo` lack comprehensive regression coverage.
3. **Security Edge Cases:** No tests probe `X-Forwarded-For: testclient` bypass, oversized streaming PDF uploads, fake `%PDF-` headers, or wildcard CORS preview regexes.
4. **Frontend UI & Session Recovery:** Zero automated tests verify `App.tsx` History routing, `sessionStorage` v3 schema hydration, `streamSse()` error recovery, `AccountPage` delete-roadmap confirmation modal, or `RankedJobsPage` filter combinations.
5. **PostgreSQL & Concurrency:** `_ADDITIVE_COLUMNS` migrations, Postgres cost updates, and concurrent SSE streaming under Postgres are untested in automated suites (`NOT VERIFIED`).

---

## 13. Deployment & Infrastructure

### 13.1 Configuration Inventory & Contradictions
- **`DEPLOYMENT.md` (16 lines):** Instructs splitting deployment across **Render** (Free Python web service running single-worker `uvicorn app.main:app --host 0.0.0.0 --port $PORT` + managed Postgres) and **Vercel** (static Vite frontend pointing via `VITE_API_URL` to Render).
- **`render.yaml` (46 lines):** Defines `plotos-api` with `PLOTOS_ENVIRONMENT=production`, `PLOTOS_RUNTIME_DATA_DIR=/tmp/plotos-runtime`, `PLOTOS_LLM_PROVIDER=deepseek`, `PLOTOS_LLM_MODEL=deepseek-flash`, `PLOTOS_EXTRACTION_MODEL=deepseek-flash`, and `PLOTOS_EXPLORE_MAX_CONCURRENCY=5`.
  - **Gap 1:** `render.yaml` completely omits `PLOTOS_SERPAPI_API_KEY` (and `PLOTOS_SERPAPI_*` settings), meaning fresh Render blueprint deploys silently disable SerpApi Deep Search despite `PRD.md` v7.0 declaring SerpApi the primary job search engine.
  - **Gap 2:** `PLOTOS_LLM_MODEL=deepseek-flash` should be verified live against DeepSeek's API endpoint (`deepseek-chat` vs `deepseek-flash` — `NOT VERIFIED`).
- **`vercel.json` (28 lines):** Defines a multi-service `"services"` block (`plotos-api` FastAPI + `frontend` Vite) with `/api/(.*)` rewrite to `"service": "plotos-api"`. This **directly contradicts `DEPLOYMENT.md`** (which hosts the API on Render and only the Vite SPA on Vercel).
- **Frontend SPA Routing (`frontend/vite.config.ts:7-28`):** Copies `index.html` into `<route>.html` and `<route>/index.html` for 8 routes (`/account`, `/explore`, `/upload`, `/live`, `/confirm`, `/jobs`, `/gaps`, `/roadmap`) to ensure direct browser refreshes succeed even without server rewrite rules.

### 13.2 Missing Operational & Production Capabilities
- **No CI/CD Pipeline:** No `.github/workflows/` directory exists to run `pytest`, `tsc -b`, `vite build`, or dependency audits automatically on push/PR.
- **No Containerization:** No `Dockerfile` or `.dockerignore` for reproducible local/prod parity.
- **No Active DB Migration Step:** Render build/start commands do not invoke `alembic upgrade head`; `init_db()` skips Alembic entirely (`db/base.py:185`).
- **No External Cache / Pub-Sub (Redis):** Forces `DEPLOYMENT.md:16` single-worker limit; zero horizontal scalability or cross-deploy SSE continuity.
- **No Structured Observability:** Standard Python `logging` only; no JSON structured logs, Prometheus metrics, OpenTelemetry tracing, or Sentry error reporting.
- **Bloat in Production Dependencies:** `pandas>=2.0` (`requirements.txt:10`) and unused runtime `alembic>=1.14` (`requirements.txt:4`) increase build duration and Render memory consumption.

---

## 14. Strengths & Weaknesses (Evidence-Backed)

### Strengths
1. **Strict Deterministic-vs-AI Separation (`tools/deterministic.py`, `fairness.py`, `roadmap_validation.py`):** Numeric scores, percentages, hour totals, fairness exclusions (14 protected keys), and citation/URL validation rules are enforced strictly in Python rather than delegated to LLM prose.
2. **Defense-in-Depth Job Search Economics (`services/deep_search.py`, `serpapi_engines.py`):** Combines LLM query expansion, 4-engine parallel execution, 24h DB caching, credit ledger accounting, monthly budget caps, stale-cache fallback, and per-engine circuit breakers.
3. **Centralized Ownership Middleware & Safe Password Storage (`main.py:85-154`, `core/auth.py`):** Enforces ownership across users, runs, jobs, roadmaps, and `X-Explore-Token` explore runs; uses PBKDF2-SHA256 + `hmac.compare_digest`; parses uploaded PDFs in RAM without writing raw user CVs to disk; zero `dangerouslySetInnerHTML`/`innerHTML`/`eval(` sinks in `frontend/src/`.
4. **Targeted Deterministic Unit Coverage (`backend/tests/`):** 129 test functions verify core matching, demand math, SerpApi adapters, roadmap rules, compliance stripping, and RM 150 budget accounting (`NOT VERIFIED` live).

### Weaknesses
1. **Bypassable Rate Limiter Protecting Paid Public Endpoints (`core/rate_limit.py:16-39`, `routes/uploads.py`, `routes/explore.py`):** Sending `X-Forwarded-For: testclient` defeats all public rate limits, enabling unauthenticated LLM/Tavily budget exhaustion and unbounded PDF RAM buffering (`uploads.py:48`).
2. **Single-Process Lock-In & 3 Confirmed RAM Leaks (`core/events.py`, `routes/explore.py:118`, `agents/memory.py:26`, `core/rate_limit.py:12`):** Multi-worker scaling is impossible, while Explore channels, LangGraph checkpoints, and rate-limit buckets accumulate indefinitely.
3. **Migration & Relational Integrity Neglect (`db/base.py:37-44, 185-189`):** Alembic is skipped at runtime, and SQLite lacks `PRAGMA foreign_keys=ON`.
4. **Severe Code Concentration & Dead Prototypes:** Seven files span 950–2,036 lines (`RankedJobsPage.tsx`, `search.py`, `RoadmapPage.tsx`, `AccountPage.tsx`, `assessment.py`, `deep_search.py`, `explore.py`), while 7 unreferenced frontend files (`2,432` LOC) and duplicate backend mock endpoints clutter maintenance.
5. **Explore Blind Spots & Zero Frontend Automated Tests:** Zero tests exist for F14 Explore (where 3 concrete bugs remain undetected: `genericOmitted`, multi-URL provenance, and leaked SSE channels) and zero unit tests exist in `frontend/`.
6. **Stale Documentation & Deployment Drift:** `SOFTWARE_ARCHITECTURE.md` / `ARCHITECTURE_ANALYSIS.md` describe an obsolete 16-table Gemini/Tavily-only system, while `render.yaml` and `vercel.json` diverge from `DEPLOYMENT.md`.

---

## 15. Refactoring Roadmap

Prioritized into concrete, actionable phases (`RECOMMENDATION`):

| Phase | Action Item | Target File(s) | Effort | Risk | Dependencies | Type |
| --- | --- | --- | --- | --- | --- | --- |
| **P0** | Fix rate-limit `X-Forwarded-For: testclient` bypass & add bucket eviction | `backend/app/core/rate_limit.py` | S | Low | None | Quick Win |
| **P0** | Stream-cap PDF reads (`limit + 1`) & validate `%PDF-` magic bytes | `backend/app/api/routes/uploads.py` | S | Low | None | Quick Win |
| **P0** | Guard `/seed-demo` behind `environment != "production"` & sanitize 500 error in `POST /explore` | `backend/app/api/routes/accounts.py`, `routes/explore.py` | S | Low | None | Quick Win |
| **P0** | Gate public `/uploads/*` & `/explore` with upload/session capability tokens or strict proxy quotas | `main.py`, `routes/uploads.py`, `routes/explore.py` | M | Med | P0 rate-limit fix | Hardening |
| **P0** | Enable `PRAGMA foreign_keys=ON` on SQLite connections | `backend/app/db/base.py` | S | Low | Run full test suite | Quick Win |
| **P0** | Fix Explore bugs (`genericOmitted` dead check, exact `page_url` attribution, `registry.drop` TTL) & `streamSse()` 4xx infinite loop | `services/explore.py`, `routes/explore.py`, `frontend/src/api/client.ts` | M | Low | None | Bug Fix |
| **P0** | Restrict Vercel CORS regex to trusted team/exact origins | `backend/app/core/config.py`, `main.py` | S | Low | Verify prod URL | Quick Win |
| **P1** | Replace sole `pandas` usage with stdlib `dict` & drop `pandas` from `requirements.txt` | `tools/deterministic.py`, `backend/requirements.txt` | S | Low | Run `test_tools.py` | Simplification |
| **P1** | Remove 7 dead frontend files (2,432 LOC) & legacy mock `review-capstone` endpoint | `frontend/src/*`, `routes/accounts.py:434` | S | Low | None | Cleanup |
| **P1** | Batch-load `JobListing` + `requirements` in `GET /users/{id}/library` (fix N+1) | `backend/app/api/routes/accounts.py` | S | Low | None | Perf Win |
| **P1** | Re-enable Alembic migrations (`alembic upgrade head`) and retire `_ensure_columns()` | `backend/app/db/base.py`, Alembic scripts | M | Med | Baseline revision | Structural |
| **P1** | Add `user_sessions` table with token TTL / multi-device support | `db/models.py`, `core/auth.py`, `routes/accounts.py` | M | Med | Alembic setup | Security |
| **P1** | Reconcile `render.yaml` (`PLOTOS_SERPAPI_API_KEY`, LLM model check), `vercel.json`, & update `SOFTWARE_ARCHITECTURE.md` | Root manifests & docs | S | Low | None | Ops/Docs |
| **P1** | Add F14 Explore pytest suite (`D1–D5`, `V1–V4`, auth) & GitHub Actions CI (`pytest` + `vite build`) | `backend/tests/test_explore.py`, `.github/workflows/ci.yml` | M | Low | Explore bug fixes | Reliability |
| **P2** | Decompose god modules (`RankedJobsPage.tsx`, `RoadmapPage.tsx`, `AccountPage.tsx`, `search.py`, `assessment.py`, `deep_search.py`, `explore.py`) | Multiple frontend/backend modules | L | Med | P1 CI suite | Structural |
| **P2** | Introduce standard frontend router & typed API SDK / TanStack Query cache; add Vitest + Playwright smoke tests | `frontend/src/*` | L | Med | Page modularization | Structural |
| **P2** | Replace read-modify-write `AgentMemory` cost persistence with atomic SQL updates | `services/cost.py`, `db/models.py` | M | Low | Alembic | Reliability |
| **P3** | Externalize SSE pub/sub, rate limits, circuit breakers, & LangGraph checkpointer to Redis + Postgres checkpointer | `core/events.py`, `rate_limit.py`, `deep_search.py`, `agents/memory.py` | L | High | Redis infra | Scalability |
| **P3** | Move async assessment/explore execution to a dedicated worker queue (ARQ/Celery) + add OpenTelemetry/Sentry | `services/run_start.py`, `routes/explore.py` | L | High | Redis/broker infra | Scalability |

---

## 16. Technology Stack Evaluation

| Layer / Technology | Purpose in Plotos | Fit & Trade-Offs | Strategic Recommendation |
| --- | --- | --- | --- |
| **FastAPI + Pydantic v2** | Async HTTP API, validation, OpenAPI schema | Excellent fit: fast development, native async SSE, strong Pydantic v2 contract enforcement where used. | **Keep** (enforce Pydantic schemas on `routes/explore.py` too). |
| **SQLAlchemy 2.0 + Postgres / SQLite** | ORM & persistence across 23 tables | Solid relational foundation; SQLite WAL is convenient locally but needs `PRAGMA foreign_keys=ON`. | **Keep** (Postgres in prod, SQLite dev-only). |
| **Alembic** | Schema migrations | Installed (`>=1.14`) but bypassed at runtime (`base.py:185`), nullifying its value. | **Keep & Enable** (re-enable proper versioned migrations). |
| **LangGraph + LangChain** | 8-node assessment graph (`agents/graph.py`) | Adds abstraction overhead & sync-thread bridging while default `llm_agent_notes=False` makes nodes mostly deterministic wrappers. | **Re-evaluate:** Keep only if multi-step autonomous agent reasoning is desired; otherwise simplify to pure async Python pipeline (`RECOMMENDATION`). |
| **`pandas>=2.0`** | Single `groupby()` call in `deterministic.py:295` | Severe overkill adding ~100MB+ dependency weight & cold-start overhead. | **Remove** (replace with 15 lines of stdlib Python). |
| **SerpApi + Tavily + DeepSeek** | Live multi-board jobs, web search/extract, LLM extraction/synthesis | Well-matched to evidence-first RAG + competition RM 150 cost ceiling (pending live DeepSeek model-ID verification). | **Keep** (with proxy-safe rate limits & `render.yaml` alignment). |
| **React 19 + TypeScript + Vite 6 + Tailwind v4** | Modern responsive SPA | Fast build & clean design token architecture (`DESIGN.md`, `index.css`). | **Keep** (refactor >1,000-line pages into feature slices). |
| **Custom `App.tsx` History Router + `sessionStorage`/`localStorage`** | Client routing & workflow state persistence | Works for 8 routes today, but fragile vs standard routing & exposes Bearer tokens in `localStorage`. | **Replace gradually** with `react-router-dom` + HttpOnly cookies / TanStack Query. |

---

## 17. Technical Debt Register

| ID | Category | Location (`file:line`) | Description | Impact | Effort | Priority |
| --- | --- | --- | --- | --- | --- | --- |
| `TD-01` | Security | `backend/app/core/rate_limit.py:16-39` | `X-Forwarded-For: testclient` bypasses rate limits; unbounded `_BUCKETS` dict | Paid API abuse & RAM growth | S | **P0** |
| `TD-02` | Security / Cost | `backend/app/main.py:94-96`, `routes/uploads.py:62,120`, `routes/explore.py:177` | Unauthenticated endpoints invoke paid LLM/Tavily calls | Budget exhaustion (`PLOTOS_LLM_API_KEY`) | M | **P0** |
| `TD-03` | Security / Ops | `backend/app/api/routes/accounts.py:481-579` | `POST /seed-demo` callable in production | Production DB pollution | S | **P0** |
| `TD-04` | Reliability | `backend/app/api/routes/uploads.py:31,42-50` | Full `await file.read()` buffered before size limit check; no `%PDF-` check | OOM DoS & malformed uploads | S | **P0** |
| `TD-05` | Data Integrity | `backend/app/db/base.py:37-44` | SQLite missing `PRAGMA foreign_keys=ON` | Orphaned rows on deletes | S | **P0** |
| `TD-06` | Correctness / Leak | `services/explore.py:785,799,888-895`, `routes/explore.py:118,293` | Multi-URL attribution bug, dead `genericOmitted`, leaked SSE channel, raw 500 `str(e)` | Wrong citations, memory leak, error leak | M | **P0** |
| `TD-07` | Resilience | `frontend/src/api/client.ts:89-135` | `streamSse()` retries infinitely on 4xx responses | Client retry storms | S | **P0** |
| `TD-08` | Security | `backend/app/core/config.py:30` | Permissive wildcard regex `^https://plotos(?:-[a-z0-9-]+)?\.vercel\.app$` | Untrusted subdomain CORS origin | S | **P0** |
| `TD-09` | Database | `backend/app/db/base.py:64-189` | Alembic skipped in favor of raw `ALTER TABLE` `_ensure_columns()` | Fragile schema drift & no rollbacks | M | **P1** |
| `TD-10` | Performance | `backend/app/api/routes/accounts.py:166,245` | N+1 `db.get(JobListing)` & lazy requirement loads in `/library` | Slow workspace loading as library grows | S | **P1** |
| `TD-11` | Bloat | `tools/deterministic.py:26,295`, `requirements.txt:10` | `pandas>=2.0` imported for 1 `groupby()` call | Larger image & slower cold start | S | **P1** |
| `TD-12` | Dead Code | `frontend/src/pages/ConnectedFlow.tsx` + 6 components, `routes/accounts.py:434` | 2,432 unreferenced frontend LOC + duplicate mock capstone endpoint | High maintenance noise | S | **P1** |
| `TD-13` | Security | `backend/app/core/auth.py:14-27`, `client.ts:12,69` | Non-expiring single-session Bearer tokens in `localStorage` | No token expiry; silent session eviction; XSS risk | M | **P1** |
| `TD-14` | Testing | `backend/tests/`, `frontend/` | 0 tests for F14 Explore (`explore.py`); 0 frontend unit/E2E test specs | High regression risk on core flows | M | **P1** |
| `TD-15` | Config / Docs | `render.yaml`, `vercel.json`, `SOFTWARE_ARCHITECTURE.md` | Missing SerpApi key in `render.yaml`; conflicting `vercel.json`; stale 16-table docs | Misconfigured deployments & onboarding confusion | S | **P1** |
| `TD-16` | Maintainability | `RankedJobsPage.tsx` (2036), `search.py` (1631), `RoadmapPage.tsx` (1372), `AccountPage.tsx` (1357), `assessment.py` (1343) | Seven >900-line god modules across backend and frontend | High cognitive load & merge conflicts | L | **P2** |
| `TD-17` | Data Consistency | `services/cost.py:65-95` | Dual-path SQLite JSON vs non-atomic `AgentMemory` Postgres cost ledger | Lost updates under concurrency | M | **P2** |
| `TD-18` | Scalability | `core/events.py`, `agents/memory.py:26`, `services/deep_search.py` | Process-local SSE channels, `InMemorySaver`, circuit breakers, background tasks | Hard single-worker scaling ceiling | L | **P3** |

---

## 18. Final Engineering Assessment

| Assessment Dimension | Verdict | Rationale |
| --- | --- | --- |
| **1. Overall Architecture Health** | **Moderate (Strong Invariants, Monolithic Coupling)** | Deterministic scoring/grounding invariants are exceptionally well enforced, but >1,000-line god modules and process-local state tightly couple execution layers. |
| **2. Code Maintainability** | **Below Average** | Seven files exceed 900–2,000 lines, `ConnectedFlow.tsx` + 6 dead components add 2,432 lines of unused frontend code, and architecture docs diverge from reality. |
| **3. Security Posture** | **Weak (P0 Blockers Present)** | Good fundamentals (PBKDF2 passwords, ownership middleware, zero DOM-XSS sinks) are undermined by a trivial `X-Forwarded-For: testclient` rate-limit bypass on paid LLM endpoints, unguarded `/seed-demo`, and non-expiring `localStorage` tokens. |
| **4. Scalability Readiness** | **Not Horizontally Scalable** | Single-worker limit (`DEPLOYMENT.md:16`), SQLite write locking, non-atomic Postgres cost counters, and three RAM leaks restrict deployment to single-instance low concurrency. |
| **5. AI Reliability & Grounding** | **Strong (Competition-Grade Discipline)** | Deterministic matching, `roadmap_validation.py`, and SerpApi/Tavily citation checks prevent most classic LLM hallucinations, though F14 Explore V1 word-overlap and multi-URL attribution need fixes. |
| **6. Database & Migration Hygiene** | **Weak** | Skipping Alembic (`db/base.py:185`), missing SQLite `PRAGMA foreign_keys=ON`, N+1 `/library` queries, and overloading `AgentMemory` for global cost tracking create integrity risks. |
| **7. Testing & Regression Safety** | **Partial (`NOT VERIFIED` Live)** | 129 backend tests cover search, scoring, compliance, and roadmaps, but zero F14 Explore tests, zero frontend tests, and zero automated CI leave major regressions unguarded. |
| **8. Operational & Deployment Readiness** | **Incomplete** | `render.yaml` lacks SerpApi env vars, `vercel.json` conflicts with `DEPLOYMENT.md`, and CI/CD, structured logging, metrics, and backups are absent. |
| **9. Competition / Demo Readiness (XMUM 2026)** | **CONDITIONAL GO** | Feature completeness, deterministic fairness transparency, UI polish (`DESIGN.md`), SerpApi Deep Search, and offline/cache fallbacks are well suited for supervised competition evaluation once `render.yaml` env vars are verified. |
| **10. Production Go / No-Go Verdict** | **NO-GO FOR PUBLIC PRODUCTION** | Public launch must wait until **all P0 items** (`TD-01` through `TD-08`) are fixed — especially closing the `X-Forwarded-For: testclient` rate-limit bypass, protecting unauthenticated paid LLM endpoints, capping upload reads, and guarding `/seed-demo`. |

---

## IMPLEMENTATION & REFACTORING STATUS

**Refactoring Date:** 2026-12-06  
**Baseline vs Final Summary:** Pre-refactoring baseline recorded **120 passed / 16 failed** backend tests (offline isolated) and a clean frontend build (`tsc -b && vite build` in 4.34s). Post-refactoring final validation achieved **128 passed / 15 failed** backend tests (**0 regressions**, +1 pre-existing auth bug fixed, +7 new regression tests passing) and a passing frontend build (5.09s), while net tracked code was trimmed by **267 insertions / 2,811 deletions** across 25 modified/deleted tracked files plus 1 new Explore test suite.

### 1. Audit Finding Verification & Resolution Matrix

| Debt ID / Finding | Audit Classification | Implementation Status | Details & Evidence |
| --- | --- | --- | --- |
| `TD-01` Rate-limit `X-Forwarded-For: testclient` bypass & unbounded `_BUCKETS` | **VERIFIED** | **FIXED** | `backend/app/core/rate_limit.py`: switched `client_identifier()` to rightmost proxy hop (`parts[-1]`), restricted ASGI `testclient` exemption to genuine `client.host == "testclient"` without `X-Forwarded-For` outside `production`, and added `_MAX_BUCKETS = 10_000` stale-bucket pruning. |
| `TD-02` Public endpoints calling paid/write paths unthrottled | **PARTIALLY VERIFIED** | **PARTIALLY FIXED** | Added sliding-window rate limiting to `POST /api/users` (`backend/app/api/routes/users.py` via `_enforce_create_user_rate_limit` dependency). Remaining unauthenticated status of `/api/uploads/*` & `/api/explore` was intentionally preserved so anonymous pre-signup onboarding still works cleanly (`DEPLOYMENT` / product UX preservation); full capability/CAPTCHA gating remains **UNRESOLVED**. |
| `TD-03` `POST /api/users/{user_id}/seed-demo` exposed in production | **VERIFIED** | **FIXED** | `backend/app/api/routes/accounts.py`: added environment guard returning HTTP `404` when `environment == "production"`. |
| `TD-04` Unbounded upload RAM read & missing `%PDF-` magic check | **VERIFIED** | **FIXED** | `backend/app/api/routes/uploads.py`: switched `_read_pdf()` to capped `await file.read(limit + 1)` and enforced `data.lstrip().startswith(b"%PDF-")`. |
| `TD-05` SQLite missing `PRAGMA foreign_keys=ON` | **VERIFIED** | **FIXED** | `backend/app/db/base.py`: enabled `PRAGMA foreign_keys=ON` on SQLite engine connect hook; verified all cascade-sensitive compliance/deletion tests continue to pass. |
| `TD-06` F14 Explore `genericOmitted`, channel leak, 500 error leak, dead `MOCK_PROFILES`/`extract_facts`; multi-URL attribution | **PARTIALLY VERIFIED** | **FIXED (bugs/leaks)** / **ALREADY FIXED (multi-URL)** | Multi-URL attribution is already handled correctly by active `extract_facts_from_sources()` (`services/explore.py`), while `extract_facts()` and `MOCK_PROFILES` were dead code and removed. Fixed dead `genericOmitted` counting in `compute_demand()`, scheduled `_drop_channel_later()` cleanup in `routes/explore.py`, and sanitized 500 exceptions in non-development environments. |
| `TD-07` Frontend `streamSse()` infinite retry on 4xx / EOF | **VERIFIED** | **FIXED** | `frontend/src/api/client.ts`: terminates immediately on HTTP `401/403/404/410`, caps consecutive failures at `6`, and decodes trailing final chunks before throwing on unexpected EOF. |
| `TD-08` Overly permissive wildcard Vercel CORS regex | **VERIFIED** | **FIXED** | `backend/app/main.py`: drops default wildcard regex in `production` when explicit non-localhost `PLOTOS_CORS_ORIGINS` entries are configured; also updated `enforce_user_ownership` middleware to read `get_settings()` per request (fixing pre-existing `test_wrong_token_blocked_when_auth_enabled` failure). |
| `TD-10` N+1 `db.get(JobListing)` & wrong history status filter in `/library` | **VERIFIED** | **FIXED** | `backend/app/api/routes/accounts.py`: batch-preloads all needed `JobListing` rows with `selectinload(JobListing.requirements)` and updates `history` query filter to `.in_(["completed", "done"])`. |
| `TD-11` `pandas` bloat for single `groupby()` | **VERIFIED** | **FIXED** | `backend/app/tools/deterministic.py`, `backend/requirements.txt`: replaced `DataFrame.groupby()` with pure stdlib aggregation in `analyze_skill_demand()` and removed `pandas>=2.0,<3.0` from `requirements.txt`. |
| `TD-12` Dead code (`2,432` frontend LOC, duplicate mock capstone endpoint, Explore mocks) | **VERIFIED** | **FIXED** | Deleted 7 unreferenced frontend files (`ConnectedFlow.tsx`, `EvidenceLedgerPreview.tsx`, `FeatureShowcaseCards.tsx`, `PrecisionRadarCanvas.tsx`, `CosmicRadarCanvas.tsx`, `SelectMenu.tsx`, `AgentPipeline.tsx`) and removed legacy `POST /api/users/{id}/roadmaps/{rm_id}/review-capstone` + `CapstoneReviewRequest`. |
| `TD-14` Missing F14 Explore backend tests | **VERIFIED** | **PARTIALLY FIXED** | Created `backend/tests/test_explore.py` (V1–V4 validation, `genericOmitted` demand counting, validation/auth/D4 pay-band separation) plus new regression tests in `test_auth.py`, `test_accounts.py`, and `test_upload_validator.py`. Frontend unit/E2E tests remain **UNRESOLVED**. |
| `TD-15` Deployment manifest drift (`render.yaml` missing SerpApi key) | **VERIFIED** | **PARTIALLY FIXED** | Added `PLOTOS_SERPAPI_API_KEY` (`sync: false`) to `render.yaml`. `vercel.json` and stale architecture docs (`SOFTWARE_ARCHITECTURE.md`, `ARCHITECTURE_ANALYSIS.md`) were left untouched per explicit scope discipline (user has pre-existing uncommitted doc edits). |
| `TD-09` Alembic migrations, `TD-13` `user_sessions` TTL table, `TD-16` god-module decomposition, `TD-17` Postgres atomic cost counters, `TD-18` Redis multi-worker scaling | **VERIFIED** | **DEFERRED / UNRESOLVED** | Intentionally deferred: require coordinated schema migrations, infra changes (Redis), or multi-sprint modularization outside safe targeted refactoring scope without breaking existing APIs or production data. |

### 2. Exact File Inventory Changed During Refactoring
- **Modified Backend Files (11):** `backend/app/core/rate_limit.py`, `backend/app/main.py`, `backend/app/api/routes/users.py`, `backend/app/api/routes/uploads.py`, `backend/app/api/routes/accounts.py`, `backend/app/api/routes/explore.py`, `backend/app/db/base.py`, `backend/app/services/explore.py`, `backend/app/tools/deterministic.py`, `backend/requirements.txt`, plus `render.yaml`.
- **Modified Frontend Files (1):** `frontend/src/api/client.ts`.
- **Deleted Verified Dead Frontend Files (7):** `frontend/src/pages/ConnectedFlow.tsx`, `frontend/src/components/EvidenceLedgerPreview.tsx`, `frontend/src/components/FeatureShowcaseCards.tsx`, `frontend/src/components/PrecisionRadarCanvas.tsx`, `frontend/src/components/CosmicRadarCanvas.tsx`, `frontend/src/components/SelectMenu.tsx`, `frontend/src/components/AgentPipeline.tsx`.
- **Created / Modified Test Files (5):** `backend/tests/conftest.py`, `backend/tests/test_auth.py`, `backend/tests/test_accounts.py`, `backend/tests/test_upload_validator.py`, and new `backend/tests/test_explore.py`.

### 3. Validation Results (Final State vs Baseline)
- **Frontend Build (`npm run build`: `tsc -b && vite build`):** **PASSED** (4.34s baseline -> 5.09s final; 55 modules compiled, zero TypeScript/Vite errors).
- **Backend FastAPI Import / Startup Check:** **PASSED** (`from app.main import app` initializes cleanly).
- **Targeted Security & Regression Tests (`test_auth.py`, `test_accounts.py`, `test_upload_validator.py`, `test_explore.py`, `test_tools.py`, `test_capstone_reviewer.py`):** **PASSED** (**36/36 passed** in 3.84s).
- **Full Backend Pytest Suite (offline env enforced via `conftest.py`):** **128 PASSED, 15 PRE-EXISTING FAILURES** (improved from 120 passed / 16 failed baseline; executed outside Windows sandbox because sandbox blocks Python `asyncio.windows_events.socketpair`). Pre-existing failures stem from roadmap/graph tests requiring a configured/mocked LLM provider (`11` in `test_api.py`, `test_audit_fields.py`, `test_skill_roadmap.py`), outdated `"3-4 phases"` expectations (`2` in `test_validator.py`), `1` retry routing test in `test_graph.py`, and `1` SerpApi mock expectation in `test_search.py`.
- **Linting & Frontend E2E (`ruff`/`eslint`/Playwright):** **NOT RUN** (no standalone linter script configured in `package.json`; Playwright requires running dev/API servers).

### 4. Remaining Technical Debt & Next Priorities
1. Re-enable Alembic migrations and replace runtime `_ensure_columns()` patches (`TD-09`).
2. Introduce expirable multi-device `user_sessions` / HttpOnly auth cookies and session-scoped upload tokens (`TD-13`, remaining half of `TD-02`).
3. Reconcile `vercel.json` and update `SOFTWARE_ARCHITECTURE.md` / `ARCHITECTURE_ANALYSIS.md` (`TD-15`), plus triage the 15 pre-existing offline pytest failures (add LLM mocks to offline roadmap/validator tests or update stale `"3-4 phases"` assertions).
4. Split remaining >900-line god modules (`RankedJobsPage.tsx`, `search.py`, `RoadmapPage.tsx`, `AccountPage.tsx`, `assessment.py`) (`TD-16`) and add Vitest/Playwright smoke tests (`TD-14`).
5. Make Postgres cost tracking atomic (`TD-17`) and externalize SSE/rate-limit/checkpoints to Redis when moving beyond single-worker hosting (`TD-18`).
