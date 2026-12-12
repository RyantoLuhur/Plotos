# Plotos - Product Requirements Document

**Version:** 7.5 (Career Coach card, requirement evidence states, career agent API, LLM-normalized cross-user search cache + repeat-run reuse; verified 12 Dec 2026) | **Competition:** XMUM AI Agent Innovation Competition 2026 | **Submission deadline:** 16 Dec 2026 | **Final:** 20 Dec 2026

> This revision describes the **actual current repository**, not an older target design. It was checked against the React/Vite frontend, FastAPI routes, LangGraph nodes, search services, SQLAlchemy models, tests, deployment files, and the Three.js campus on **12 Dec 2026**. Features that were removed (notably the user-facing **Check Curriculum** mode) are no longer presented as current product scope. **v7.3** ships Explore Dimension 6 (**D6: Challenges & Trade-offs / "The reality behind the role"**) with a 3-layer freshness-aware cache (L1 7d search, L2 7d per-URL extract, L3 7d/6h versioned payload cache), strict Python evidence/numeric/Tier-4 validation, isolated error handling so D1–D5 never break, and `<ExploreD6Section />` UI. **v7.4** ships the explorable 3D campus at `/world` with a celestial dream sky, game-style fullscreen, floating teleport control, portal-to-product navigation, and refresh-safe Hub assessment state. **v7.5** ships the in-product Career Coach card, per-requirement evidence states (`matched`, `unconfirmed`, `missing`), the backend `POST /api/agent/ask` career agent, and an LLM-normalized cross-user search cache with repeat-run reuse.

### v7.5 implementation baseline (12 Dec 2026)

The repo is a **React 19 + TypeScript + Vite 6 + Tailwind CSS v4** frontend and a **FastAPI + SQLAlchemy 2 + LangGraph** backend. The live flow is a single **5-step Find Job assessment** with an optional curriculum upload. There is no longer a separate 3-step Check Curriculum intake.

| Area | Current codebase status |
| --- | --- |
| Frontend | React 19, TypeScript, Vite 6, Tailwind v4. Custom History API router in `App.tsx`; `/account` is a separate entry in `main.tsx`. Live routes call `/api` directly; SSE client (`client.ts`) avoids retry loops on `4xx` responses. Shared `<TabLoadingSkeleton />` locks interactive controls during processing across `IntakePage`, `ConfirmPage`, `RankedJobsPage`, `GapsPage`, `RoadmapPage`, and `ExplorePage`. Auth token is stored in `localStorage`; assessment state is mirrored best-effort to `sessionStorage` (`plotos:liveAssessment`, schema `version: 3`). `npm run dev:dummy` boots an offline design snapshot (`VITE_ENABLE_LIVE_API=false`, `designSnapshot.ts`). The `/world` route embeds the Three.js campus (`TES3D`) in an iframe and communicates with the host over `postMessage`. |
| Routes | `/` landing, `/explore` (live or `?demo=true`), `/upload` / `/live` intake, `/confirm`, `/jobs`, `/gaps`, `/roadmap`, `/account`, `/world`, `/sharewall`. Vite emits static HTML fallbacks for all deep-link routes. |
| 3D World (TES3D) | `TES3D/index.html` + `src/main.js` build a floating archipelago (spawn plaza, workspace/academy, explore pavilion, sky spa, Plotos Hub, share wall) connected by cloud bridges. Avatar movement: top/orbit/first-person WASD, sprint and jump. Buildings and holo-screens open with `T`; teleport lists 10 destinations; the octopus NPC (`P`) runs static branching dialogue. The Share Wall is the in-world social layer: students publish a compact career profile (headline, university, major, skills, portfolio/LinkedIn, achievement) and browse peers. Real-time multiplayer presence is planned, not shipped. `npm run sync:world` copies the world into `frontend/public/campus` and runs automatically before dev/build. |
| World sky & performance | One custom GLSL sky dome renders the base gradient, nebula/cyan folds, two faint galaxies, three star layers, constellation lines, aurora ribbons, a full moon with halo, layered drifting clouds, and rare shooting stars/comets. Quality tiers (`low`/`medium`/`high`) are detected from device cores/memory/pointer and further downgrade automatically when measured FPS drops below 42. DPR is capped per tier (1.25/1.6/2.0); low quality freezes aurora and skips extra star layers. |
| Backend | FastAPI + Pydantic v2 + SQLAlchemy 2. Route modules: accounts/auth, health, explore, uploads, users, runs, jobs, roadmaps, agent. Auth middleware resolves Bearer tokens, owns-user/run/job/roadmap checks, and `X-Explore-Token` capability checks. Auth is **enabled by default** (`requires_auth` is true unless `PLOTOS_AUTH_ENABLED=false`). |
| LLM | Production/Render config uses **DeepSeek** (`deepseek-flash`, base URL `https://api.deepseek.com`, thinking disabled, native JSON mode). Repository default `llm_provider=none` keeps offline tests deterministic. Extraction model is also `deepseek-flash`. PDF text is parsed locally with `pypdf`; no raw PDF is stored by upload routes. |
| Search | **SerpApi Deep Search** is the primary live-job path when `PLOTOS_SERPAPI_API_KEY` is configured. Supported engines: **Google Jobs**, **Glassdoor Jobs**, **Indeed Jobs** (United States only), and **Upwork Jobs** (freelance mode). LLM query planning resolves `gl`, up to two title variants, and up to two location expansions. Deep Search has a 24-hour DB bundle cache, credit ledger, monthly budget tiers, stale-cache fallback, and a per-engine circuit breaker. **v7.5** adds a normalized search identity (`sha256(canonical_role \| canonical_location \| search_mode \| schema_version)`) whose LLM role/location normalization is cached 30 days in `SerpApiCache.search_norm`; the deterministic fallback runs when the LLM is unavailable. Public postings are shared across users, while matches, gaps, coverage, and coaching are recomputed per profile. An identical search with an unchanged profile fingerprint returns the recent completed run within 30 minutes (`PLOTOS_RUN_REUSE_TTL_MINUTES`, default `30`); `reassess` never reuses. If SerpApi is unavailable, the backend falls back to **Tavily live search**, then a stale SerpApi cache/saved run, then an explicit empty/unavailable state. The static 19-row fixture is only used when `PLOTOS_ALLOW_DEMO_FIXTURE=true`. |
| Career Coach & agent | Deterministic coaching is derived from the stored run and shown in `<CareerCoachCard />` on `/jobs` and `/gaps`. Each job requirement carries an evidence status (`matched`, `unconfirmed`, `missing`) with course/evidence text, shared by the job card, the gap page, and the “Why this match” drawer. `POST /api/agent/ask` answers questions about an existing run (job, gaps, roadmap) from stored data only: a deterministic reply is the default, and LLM phrasing is validated against the same allowlist. The in-product conversational Otty console remains deferred. |
| Posting verification | SerpApi API postings are stored as `Verified active` and contribute requirements from description/highlights/platform skill tags (up to 15 requirements). Tavily results are opened individually; search/category pages, inaccessible pages, and unverifiable snippets are excluded. |
| Assessment | Fixed LangGraph graph: `plan -> profile -> market -> curriculum -> validator -> coach -> finalize`, with one conditional retry to `market` or `curriculum`. Python computes match scores, demand, coverage, priority, ranking, and hour totals. Target role and location are entered in Step 3. Roadmaps are generated strictly on demand for one selected job + one skill. |
| Curriculum | Optional in Find Job mode. When supplied, courses are extracted to title + year (plus optional description/outcomes/source page), confirmed in Step 2, and mapped to job requirements. The old **Check Curriculum** UI/intake is removed. `assessment.ranked_jobs()` still has an internal curriculum-only scoring fallback (user has courses but no confirmed skills) for API-level compatibility, but it is not an exposed 3-step product path. |
| Skill roadmap (v7.1) | Before the first generation, `/roadmap` opens a **Roadmap Intake Sheet** (chips, four optional questions, free-only toggle, Skip/Generate). `learningStyle` + `freeOnly` persist per user (`users.learner_preferences_json`); `goal`, `learningStyle`, `hoursPerWeek`, `targetDate`, `focusNote`, `freeOnly` persist per roadmap (`roadmaps.learner_context_json`). Goal shapes the capstone; `freeOnly` yields zero paid links; a sanitized 140-char `focusNote` is passed as data only. Every generation also runs a separate structured LLM **coach rationale** (`summary`, `whyThisPlan`, `doFirst`, `postpone`), shown collapsed with **View more** and saved as multiline `changeNote`. Saving runs an LLM **similar-roadmap check** across saved roadmaps (different jobs included) and returns `409 code: "similar_roadmap"` with **Overwrite existing** / **Keep both**. |
| Ranked Jobs UI | `RankedJobsPage.tsx` includes **Standard Deep Search vs Freelance (Upwork)** search modes, saved-jobs toggle, skill/attribute tag filters (skill, source engine, work mode, job type), searchable tag list, animated score rings, FLIP-style card movement when filters reorder results, View Transitions for the drawer, and keyboard navigation (`↑/↓/j/k`, `Enter`, `Esc`). The old What-If skill simulator is no longer present. |
| Job detail | Responsive slide-over `JobDetailDrawer`: right drawer `sm:max-w-[560px]` on desktop, full-screen on mobile. Sticky header, salary, source/engine, score, grouped requirements, ordered qualifications/responsibilities/benefits, apply options, full description, save toggle, and sticky footer with “Analyze skill gaps” and “View original”. |
| Workspace (`/account`) | Email/password accounts (`accounts` table, PBKDF2-HMAC-SHA256, 600,000 iterations). Register/login/logout endpoints (`seed-demo` guarded against production). Workspace `/library` loads saved jobs with `Interested / Applied / Interview`, saved roadmaps (with N+1 query eliminated), progress summaries, proofs, a deterministic `Next step`, editable profile/skills, recent Explore/Assessment history, and **delete saved roadmap** with confirmation. |
| Capstone Reviewer | Available from a saved roadmap in `/roadmap` (Prove node) and `/account`. User answers three project questions and supplies a public URL and/or PDF/text/code file (max 5 MB, parsed in memory). URL evidence uses Tavily Extract. LLM output is treated as untrusted data; Python verifies verbatim quotes, retries once on bad quotes, then downgrades those items. Exactly three improvement tips are required. Level updates happen only after explicit user confirmation. |
| Explore (F14) | Quick mode only: free-text occupation + location -> optional one clarification round (up to 8 options + custom specialization input) -> sourced `D1-D6` profile over SSE (`explore_max_concurrency` default `3`, Render sets `5`). `D3` recomputes live skill demand from up to 20 postings with generic-term filtering. `D6` (**Challenges & Trade-offs**) adds workplace challenges, career trade-offs, risks & responsibilities, and non-deterministic career-fit insights backed by a 3-layer cache (7d search, 7d per-URL extract, 7d/6h versioned D6 payload cache) and isolated error handling. Offline demo: `/explore?demo=true` (IP Lawyer, Beijing). No `/deepen` endpoint exists. |
| Data & concurrency | SQLite default with WAL + 30 s busy timeout + `PRAGMA foreign_keys=ON`, or PostgreSQL via `PLOTOS_DATABASE_URL`. Pure Python stdlib handles demand/math (`pandas` removed). Alembic has four linear migrations plus additive `init_db()` compatibility. New tables include `accounts`, `serpapi_cache`, `serpapi_credit_ledger`, and `requirement_extraction_cache`. SQLite cost counters persist atomically to `runtime_data_dir/cost_counters.json`; Explore uses atomic L1/L2/L3 JSON file caches under `runtime_data_dir/explore/`; PostgreSQL uses `agent_memory`. |
| Runtime | In-process SSE `RunRegistry`, `InMemorySaver` LangGraph checkpoints, in-process rate limiter, and process-local cost counters. Single instance / single worker until a shared broker is added. `max_concurrent_runs=2`; run events retry transient SQLite locks non-fatally. |
| Automated tests | Latest local run: **174 passed, 0 failed** across **19 test files** (12 Dec 2026). `test_search_cache.py` adds 7 tests covering normalization, cross-user cache reuse, profile fingerprinting, and endpoint-level repeat-run reuse. `test_agent_chat.py` covers the deterministic agent path and allowlist validation. Frontend `npm run build` (`tsc -b && vite build`) passes cleanly (64 modules). Playwright specs exist for job search and Explore. |
| Hosting | Frontend: **Vercel** (`vercel.json`, Vite build plus SPA route HTML fallback). Backend: **Render** web service (`render.yaml`). `render.yaml` configures LLM, Tavily, and `PLOTOS_SERPAPI_API_KEY` env vars (`sync: false` for secrets). Set `VITE_API_URL` and `PLOTOS_CORS_ORIGINS` for split deployment. |
| Security & ops | Passwords are PBKDF2-hashed; Bearer/capability tokens are stored hashed in DB and returned once. Upload routes enforce `%PDF-` magic-byte validation and 5 MB size cap in memory. Rate limits (with trusted-proxy IP handling) protect public uploads, registration/login, Explore, and capstone routes. Budget cap is `RM150` (`usdToRm=4.7`) with `/api/cost`; SerpApi also has a separate 250-credit monthly guard. |

## 1. What Changed in v5.0 - v7.5

| Version | Key changes |
| --- | --- |
| v5.0 | Merged Curriculum Agent into **Profile Analyst**; defined agent personas/tools/memory; added Reassess (F11); Validator 1-retry loop; live permitted search + 19-row offline fixture only; open role families; international market scope; React + TypeScript frontend. |
| v5.2 | Switched agent framework from Google ADK to **LangChain + LangGraph**. Orchestrator implemented as a code workflow graph. |
| v5.3 | Universal scope: any discipline, any location/worldwide/remote; LinkedIn & Glassdoor first-class permitted sources. |
| v5.4 | On-demand per-skill roadmap generation from Gap view; LLM hour estimates labelled `llm_estimate`; draft save/discard. |
| v5.6 | Added **F14 Career Deep Dive** (Explore): sourced 5-dimension profile (`D1-D5`), Tavily Search/Extract, grounding rules, no roadmap/match score inside Explore. |
| v6.0 | Rebranded UI to **Plotos**. Migrated default LLM to **DeepSeek (`deepseek-flash`, non-thinking)** + local `pypdf` + lean extraction schemas. Added 2-mode assessment and primary job search. Bounded-parallel Explore + token-gated Explore + atomic SQLite cost persistence. |
| v6.1 | Added email/password `/account` workspace (`PBKDF2-SHA256`, saved jobs with status, saved roadmaps, history) + **Capstone Reviewer**. |
| v6.2 | Universal 3-step SerpApi Google Jobs fallback + automatic SerpApi -> Tavily fallback. Full SerpApi metadata plumbing (`company_logo_url`, `details_json`, highlights, apply options, 4000-char description). Slide-over `JobDetailDrawer`. Offline `dev:dummy`. |
| **v7.0** | **Removed the user-facing Check Curriculum mode** (curriculum is now optional inside the single 5-step assessment). Added **SerpApi 4-engine Deep Search** with LLM query planning, budget tiers, credit ledger, circuit breaker, stale cache, and Upwork freelance mode. All live API postings are treated as verified active; Tavily results are still individually opened and filtered. Added skill/attribute **tag filters**, saved-only view, saved jobs in Ranked Jobs, revised roadmap **skill tree**, workspace roadmap deletion, and account auth polish. |
| **v7.1** | Added the personalized **Roadmap Intake Sheet** (`learnerContext`: goal, learning style, hours, target date, focus note, free-only) with skip-to-v7.0 behaviour and remembered user preferences. Added a structured LLM **coach rationale** on every roadmap (`summary` / `whyThisPlan` / `doFirst` / `postpone`, **View more / Show less**). Added an LLM **similar-roadmap check** on save across different jobs, returning `409 similar_roadmap` with **Overwrite existing** or **Keep both**. |
| **v7.2** | Added `<TabLoadingSkeleton />` processing locks across all interactive tabs (`IntakePage`, `ConfirmPage`, `RankedJobsPage`, `GapsPage`, `RoadmapPage`, `ExplorePage`). Expanded Explore clarification to up to 8 specialization options + custom role input. Hardened backend: fixed `rate_limit.py` proxy bypass, enforced `%PDF-` magic-byte & size validation in `uploads.py`, guarded `seed-demo` in production, eliminated `/library` N+1 queries, enabled SQLite `PRAGMA foreign_keys=ON`, removed `pandas` dependency and 7 dead frontend files, fixed SSE `4xx` retry loop in `client.ts`, and added `test_explore.py`. |
| **v7.3** | Shipped **Explore Dimension 6 (D6: Challenges & Trade-offs / "The reality behind the role")** natively inside `/explore` (`D1–D6`, `coverage.total = 6`) via `explore_d6.py`, `ExploreD6Section.tsx`, and `explore_graph.py`. Added 3-category cards (`Workplace Challenges`, `Career Trade-offs`, `Risks & Responsibilities`) + balanced non-deterministic `Career Fit Insights` (`May Thrive` / `May Find Challenging`), evidence statuses (`SUPPORTED`, `LIMITED_EVIDENCE`, `CONFLICTING_EVIDENCE`, `INSUFFICIENT_EVIDENCE`), strict URL/V1–V4/banned-diagnostic validation, and a 3-layer cache (7d search, 7d per-URL extract, 7d/6h versioned D6 payload cache). |
| **v7.4** | Shipped the **3D World** at `/world`: Three.js floating campus embedded in an iframe, portal navigation into `/account`, `/explore`, `/sharewall`, and the Hub assessment. Added a **celestial dream sky** (full moon, nebula, galaxies, three star layers, faint constellations, slow aurora, layered clouds, rare shooting stars/comets) with low/medium/high adaptive quality. Added **game-style fullscreen** that hides the navbar and keeps a floating teleport control available. Hardened **Hub session integrity**: in-app step navigation still resumes, but a browser refresh clears the live assessment and sends `/confirm`, `/jobs`, `/gaps` back to `/upload`. |
| **v7.5** | Shipped the in-product **Career Coach card** and unified **requirement evidence states** (`matched`, `unconfirmed`, `missing`) across the job card, gap page, and “Why this match” drawer. Added the backend **`POST /api/agent/ask`** career agent: deterministic answers from stored run data first, optional LLM phrasing validated against the same allowlist, no mutation. Added **LLM-normalized, cross-user search identity** with a 30-day `search_norm` cache, deterministic fallback, and per-profile recomputation. Added **repeat-run reuse** for an identical search key and unchanged profile fingerprint within 30 minutes; `reassess` never reuses. Backend suite grew to **174 tests / 19 files**. |

## 2. Product Summary

Plotos is a universal multi-agent career & curriculum intelligence platform for university students, fresh graduates, and educators across **all majors and geographies**. It is role-agnostic and supports internships, entry-level roles, and freelance work worldwide or remote.

Current product paths:
1. **Find Job (5-step):** Upload CV (+ optional curriculum) -> confirm profile/courses -> live ranked postings + market snapshot -> skill gaps -> on-demand per-skill roadmap and capstone review. A **Career Coach** card summarizes the run, and each requirement shows its evidence state.
2. **Explore (F14):** Enter any occupation + location -> sourced 6-dimension career profile -> bridge to job search or profile assessment.
3. **My workspace (`/account`):** Save jobs, track application status, keep roadmaps, log progress and evidence, run capstone reviews, and resume history.
4. **3D World (`/world`):** Explore the floating Plotos campus as an avatar, meet peers through the Share Wall social board, then enter Workspace, Explore, or the Plotos Hub assessment through in-world portals. Supports game-style fullscreen, in-world teleport, and a celestial dream sky. Real-time multiplayer presence is the next milestone.

The **career agent API** (`POST /api/agent/ask`) is backend-only in v7.5; the in-product conversational console is deferred.

**Tagline:** Understand the market. Identify your gaps. Build your future.
**Theme fit:** Education, Teaching & Research Support; Information Management & Retrieval.

## 3. Problem Statement

Students preparing for internships/first jobs face five problems:
1. **Unclear employer demand:** job-ad skill lists are scattered and inconsistent.
2. **No objective baseline:** CV keywords do not prove proficiency.
3. **No learning priority:** students study low-demand tools first.
4. **Hidden curriculum-to-industry gap:** unclear which job skills a degree covers now, schedules later, or omits.
5. **Untraceable AI advice:** generic chatbots give unverified claims without sample size or sources.

**Boundary:** Accepts **any target role** in **any location**, including non-tech and cross-discipline roles. The demo includes AI Engineer, Chemical Engineer, and IP Lawyer examples without hardcoded taxonomy limits.
**Validation plan:** Interview XMUM Career Services and 5-10 students; record 3-5 findings for pitch slides.

## 4. Target Users

- **Primary (Find Job):** Final-year university students and fresh graduates worldwide across all majors targeting internships/entry-level roles.
- **Primary (Explore / early years):** Year 1-2 students without a complete CV who want to understand an occupation before committing.
- **Secondary (Institutional):** Career Services Offices and faculty benchmarking programme curricula and role readiness against current hiring requirements.

## 5. Differentiation

1. **Job-first live matching:** Ranks real, current postings against a confirmed profile or curriculum.
2. **Curriculum-to-industry alignment:** Classifies requirements into *Covered*, *Scheduled later*, *Not found in provided curriculum*, or *Unclear*.
3. **Evidence-first:** Every job, statistic, fact chip, and gap links to source URL, sample size `N`, and retrieval date. Source engine, evidence level, and platform tags are visible.
4. **Deterministic Python math + explicit estimate labels:** Scores, percentages, demand, ranking, priority, and hours are computed in Python; the Validator audits before display; LLM hour estimates are labelled `llm_estimate`.
5. **Deep Search quality controls:** Multi-engine discovery, deduplication with field backfill, cache reuse, per-engine circuit breakers, and credit-budget tiers prevent silent low-quality or over-budget results.

## 6. MVP Scope

### 6.1 Core flow (must work end-to-end)

- **Find Job (5-step):** Intake (CV required; curriculum optional; study status/year) -> Confirm profile/courses -> Ranked Jobs + Market Snapshot -> Skill Gaps -> On-demand per-skill Roadmap + progress/capstone.
- **Explore (F14):** Enter occupation + location -> optional one-round clarification -> 6-dimension sourced profile -> bridge to job search or assessment.
- **Workspace:** Account auth -> saved jobs/statuses, saved roadmaps, progress/proofs, history, profile editing, roadmap deletion, capstone review.
- **3D World:** Load `/world` -> spawn plaza -> explore or teleport -> browse the Share Wall to find peers -> open a building portal -> resume the matching product flow (Workspace, Explore, Share Wall, or Hub assessment).

### 6.2 Features

| # | Feature | Priority | Notes |
| --- | --- | --- | --- |
| F1 | Profile & CV upload (PDF) | Must | Required for Find Job (max 5 MB); editable skills, education, projects, experience. Upload validator rejects clearly unrelated documents. |
| F2 | Academic context & optional curriculum | Must | Study status (studying/graduated) + current year. Curriculum PDF optional; text-based PDF -> editable course table. |
| F3 | Profile Analyst | Must | Visible modes: `CV only`, `CV + curriculum`. Internal API fallback: curriculum-only scoring when a user has courses but no skills. Skill levels with evidence type; requirement-to-course mapping with 4 statuses. |
| F4 | Job discovery | Must | SerpApi Deep Search (Google Jobs, Glassdoor, Indeed US, Upwork freelance) with Tavily fallback. User location or worldwide/remote. Cache + stale fallback. |
| F5 | Job matching & ranking | Must | Deterministic match % (CV mode) or curriculum coverage % (internal curriculum-only fallback), sorted best first. |
| F6 | Market snapshot | Must | Per-role skill demand from current run postings with `N`, source, search date, cache indicator, and `N < 30` warning. |
| F7 | Career Gap Analyzer | Must | Current vs target level, High/Medium/Low priority, curriculum status; `scheduled` courses shown separately. |
| F8 | On-demand skill roadmap | Must | One selected gap: sequential `Learn`/`Build`/`Prove` steps, specific topic, 1 exercise, unique advice, LLM hour estimate, up to 5 Tavily links, 1 capstone `Prove` step last. Save/Discard draft. |
| F9 | Progress tracking | Must | Mark step done; self-reported vs evidence-linked project URL; workspace progress summary. |
| F10 | Evidence Validator | Must | Rule-first checks, 1 retry loop, confidence label, warnings for weak/stale evidence. |
| F11 | Reassess + new-posting check | Should | Re-runs search, flags new matching postings, updates roadmap from evidence-linked progress. |
| F12 | Historical trend comparison | Future | Multi-run longitudinal tracking. |
| F13 | Scheduled Early Warning | Future | Continuous background monitoring. |
| F14 | Career Deep Dive (Explore) | Should | Shipped Quick mode (`D1-D6`), parallel Tavily Search/Extract, grounding checks, `/explore?demo=true`. Deep mode remains future. |
| F15 | Capstone Reviewer | Must | Saved roadmap only; 3 project questions; URL/PDF/text evidence; untrusted-data isolation; quote verification with 1 retry; 3 tips; explicit confirmation before skill level update. |
| F16 | Personalized Workspace (`/account`) | Must | Email/password auth, saved jobs with statuses, saved roadmaps + delete, learning progress/proofs, editable profile, next step, recent history. |
| F17 | Search controls & tag filters | Must | Standard vs Freelance search mode; saved-only toggle; skill tags plus source/work-mode/job-type filters; searchable tag list; clear all. |
| F18 | 3D World & portals | Must | `/world` embeds the TES3D campus in an iframe. Five areas plus bridges and spawn plaza; buildings/holo-screens open product routes via `postMessage`. Graceful fallback when WebGL or assets fail. |
| F19 | Celestial dream sky | Should | Shader-only sky: full moon with halo, nebula and faint galaxies, three star layers, subtle constellations, slow aurora, layered drifting clouds, rare shooting stars/comets. Must not overpower buildings; zero extra draw calls. |
| F20 | Immersive controls | Should | Game-style fullscreen hides the navbar and fills the screen; a floating teleport pill remains available and aligned with the mute/time/fullscreen icons. Esc exits. |
| F21 | Assessment session integrity | Must | In-app step navigation resumes the Hub assessment; a browser refresh clears the live session and redirects `/confirm`, `/jobs`, `/gaps` to `/upload`. Step progress is session-only. |
| F22 | Share Wall social layer | Should | In-world and standalone (`/sharewall`) career-profile board: name, headline, university, major, skills, portfolio/LinkedIn links, description, achievement. Supports peer discovery; public posts require moderation/privacy controls before wider rollout. Real-time multiplayer presence is roadmap, not shipped. |
| F23 | Career Coach card & requirement evidence | Must | Deterministic coach card from the stored run on `/jobs` and `/gaps`. Every requirement shows `matched`, `unconfirmed` (needs proof), or `missing` with source evidence; the same state drives the job card, gap page, and “Why this match” drawer. |
| F24 | Career agent API | Should | `POST /api/agent/ask` answers from stored run data only; deterministic reply first, optional LLM phrasing validated against the allowlist; no mutation. Conversational UI deferred. |
| F25 | Normalized search cache & repeat-run reuse | Must | LLM-normalized `role + location + mode + schema` key cached 30 days, public postings shared across users, per-profile recomputation, and a 30-minute completed-run reuse window for identical searches. |

### 6.3 Out of scope

Auto-applying to jobs, recruiter messaging, interview simulation, exhaustive scraping, standing job dataset, automated skill testing, scanned/handwritten PDFs, and claiming a university “does not teach” a skill from a course title alone. Employer hiring tools, payments, subscriptions, and multi-instance distributed execution are also out of scope for this submission.

## 7. Functional Requirements

### 7.1 Profile, CV and academic context

- **Find Job mode:** CV PDF required (max 5 MB). Extract skills, education, projects, experience, target roles via `pypdf` + lean JSON schema. The upload validator rejects unrelated documents with HTTP 422.
- **Curriculum:** Optional PDF (max 5 MB). Extracted courses need only `courseName` + `year`; descriptions/outcomes/source page are optional.
- Skill evidence types: *CV mention*, *project evidence*, *self-assessed*, *assessment-verified* (future). CV-only skills default low confidence until confirmed or project-linked.
- User edits/adds/deletes any extracted item in Step 2 before scoring.
- Capture `study_status` (studying/graduated) and `current_year` (studying only). Without a curriculum, run CV-to-job matching only; never fabricate coverage.

### 7.2 Profile Analyst: CV and curriculum analysis

Visible modes:

| Mode | Input | Output |
| --- | --- | --- |
| CV only | CV | Skills with level + evidence type, experience, personal gaps |
| CV + curriculum | CV + curriculum + study year | All above + 4-status curriculum coverage per job requirement |
| Curriculum only (internal fallback) | Curriculum + study year, no confirmed skills | Deterministic `curriculum coverage %` per live job; not exposed as a separate UI intake |

**Curriculum handling:**
- Text-based PDF -> extract course name, description, learning outcomes, year/semester -> editable course table confirmed in Step 2.
- LLM maps job requirements to courses semantically; Python assigns status using course year vs `current_year` when set.

**Coverage statuses:**
1. **Covered:** Completed or current course has explicit supporting evidence.
2. **Scheduled for a later year:** Relevant course in a later year/semester (not urgent gap).
3. **Not found in the provided curriculum:** No relevant course evidence found.
4. **Unclear:** Broad title, missing details, or low mapping confidence.

**Rules:** Never say “university does not teach this” — say **“Not found in the provided curriculum”**. Show matched course, year/semester, explanation, and confidence. Course listing != mastery. Hide coverage statuses if no curriculum was uploaded.

### 7.3 Job discovery and market statistics

**SerpApi Deep Search (primary):**
- Engines: `google_jobs`, `glassdoor_jobs`, `indeed_jobs` (US locations only), `upwork_jobs` (freelance mode).
- Standard mode uses Google Jobs + Glassdoor, adds Indeed for US, and expands with up to two LLM-derived title variants and two location expansions when fresh unique results are below the deep target (`25`).
- Freelance mode calls Upwork Jobs and labels results as freelance/project work. The UI suggests switching when the target role contains “freelance”.
- Google Jobs uses `location` + `gl` + `hl=en` first, folds location into `q` on empty/400, then drops `gl` as a final fallback.
- Freshness window: 30 days. Older matching postings may be shown only when no fresh results exist and are marked `isOlder`.
- Cache: DB-backed bundle cache (`24 h` default), empty-result cache `6 h`, demo cache longer. Stale-while-error cache up to 7 days.
- **Normalized search identity (v7.5):** the search key is `sha256(canonical_role | canonical_location | search_mode | schema_version)`. The LLM normalizes role and location; that mapping is cached in `SerpApiCache` under the `search_norm` bucket for 30 days. When the LLM is unavailable, a deterministic normalization fallback is used. The key contains no user data, so two users searching the same role/location share the same public postings. Matching, gaps, curriculum coverage, and coaching are always recomputed from each profile.
- **Repeat-run reuse (v7.5):** for `full_assessment`, an identical search key plus an unchanged `profileFingerprint` (skills, courses, projects, education, study year) within `PLOTOS_RUN_REUSE_TTL_MINUTES` (default `30`, `0` disables) returns the recent completed run instead of rerunning the pipeline. `reassess` never reuses.
- Cost guard: 250 credits/month default. Tiers: `full` (<175 used), `light` (<225), `google_only` (<245), `disabled` (>=245). Every HTTP call is recorded in `serpapi_credit_ledger`.
- Reliability: per-engine 10 s timeout, one retry on 5xx/timeout only, and a circuit breaker after 3 consecutive failures for 10 minutes.
- Deduplication: canonical URL first, then normalized `(company, title, city)` with fuzzy title matching and salary compatibility. Winner keeps the richest evidence and backfills missing rating, salary, tags, thumbnail, highlights, work mode, dates, and apply options from duplicates.
- Evidence levels: `full` (description >= 300 chars or highlights), `partial` (snippet/tags), `minimal` (discarded). All stored API postings are `Verified active`.
- Requirements: structured highlights plus platform tags plus deterministic skill extraction from description/highlights, capped at 15.

**Fallbacks:**
- Tavily live search when SerpApi is unavailable/empty. Tavily results must resolve to individual job pages; search/category pages and inaccessible postings are excluded.
- Stale Deep Search cache (up to 7 days).
- Saved successful run for the same role/location scope.
- Static fixture only when `PLOTOS_ALLOW_DEMO_FIXTURE=true`; never presented as live.
- If all fail, a clean empty/unavailable state is returned.

**Stored posting fields:** title, company, `company_logo_url`, location, search location, experience level, `details_json` (`employmentType`, `workMode`, `salaryRange`, `salaryInfo`, `postedAgo`, `jobHighlights`, `applyOptions`), source, `sourceEngine`, `evidenceLevel`, `platformTags`, `retrievedAt`, `isOlder`, `4000`-char paragraph-preserved description, original URL, date found, posting date, and validation status.

**Market statistics:**
- Computed in Python from the current run’s valid postings: `skill_demand = mentions / total_valid_postings`. Skills are normalized and tagged required/preferred.
- Rendered in a sticky scrollable **Market Snapshot** (`max-h-[320px]`) showing `N`, source, search date, cache indicator, and a low-sample warning when `N < 30`.
- Clicking a skill filters job cards. Clicking a generated skill tag applies the same filter. Attribute filters cover source engine, work mode, and job type. Selected tags combine with AND logic; the tag list is searchable and expandable.

### 7.4 Job matching, ranking, and detail drawer

- **Match score:** Python computes from required/preferred skills, confirmed levels, and experience/education. Distinguishes *missing* vs *unconfirmed* skills. The unconfirmed-skill banner appears in CV mode.
- **Requirement evidence:** every requirement carries a status (`matched`, `unconfirmed` / needs proof, `missing`) plus evidence or course text. The job card, the gap page, and the “Why this match” drawer read the same state, so a skill covered by courses is not shown as missing. “Needs proof” prompts the user to confirm a skill or link a project.
- **Curriculum coverage:** Python computes deterministic coverage when courses are present, separating `Covered by courses`, `Scheduled later`, and `Not in curriculum`.
- **Ranking UI:** Distilled cards (max 3 truncated skill pills + `+N more`, single primary CTA), `AnimatedScore` SVG ring, saved-jobs bookmark, saved-only toggle, skill/attribute tag filters, FLIP-style movement when filters reorder the list, View Transitions drawer open, and keyboard navigation (`↑`/`↓`/`j`/`k`, `Enter`, `Esc`). Motion respects `prefers-reduced-motion`.
- **Search controls:** Standard Deep Search vs Freelance (Upwork) toggle; target role + location inputs; explicit loading/status/error states; cache or saved-run notices.
- **Slide-over `JobDetailDrawer`:** desktop right drawer (`sm:max-w-[560px]`) / mobile full-screen. Sticky header (logo, title, company, location, work/schedule type, source, salary), score + grouped skills, ordered `Qualifications -> Responsibilities -> Benefits`, collapsible full description, apply options, save toggle, and sticky footer (`Analyze skill gaps`, `View original posting`).
- Rank best-first. Label every score: **profile-to-requirement match, not hiring probability.**

### 7.5 Career Gap Analyzer

- Lists each skill for the selected job: current level, target level, gap size, priority, curriculum status (if provided), and evidence citation.
- `Priority = demand_frequency * required_weight * gap_size` (+ prerequisite adjustment) -> High / Medium / Low. Falls back to the job’s required/preferred flag when demand is unavailable.
- Show evidence citation, e.g. `78% of 41 postings, live search, worldwide, 5 Dec 2026`.
- Separate later-year courses as “coming in your curriculum”. Group technical gaps into `prove`, `learn`, and `scheduled`; show soft skills and credentials separately because they are not self-learnable via a technical roadmap.
- **Cross-page proof consistency (v7.5):** course-covered requirements are treated as matched, so the gap page and evidence drawer no longer label them as missing. A shared “needs proof” callout on `/jobs` surfaces a skill that is unconfirmed across multiple postings and offers **Confirm**.

### 7.6 Skill roadmap, advice and learning links

User-controlled plan for **one selected skill gap** (interactive Duolingo-style skill tree + step detail). PRD v7.1 adds a personalized **Roadmap Intake** and an LLM coach rationale; skipping the intake reproduces the v7.0 contract exactly.

**Trigger & scope:**
- Actionable gaps (`learn`, `unclear`, `prove`) show **Show roadmap** -> `/roadmap?jobId=<jobId>&skill=<skill>`. `scheduled` gaps stay muted/coming later.
- Never mixes skills; never auto-generates for all gaps.
- **Roadmap Intake Sheet** (mobile bottom sheet, desktop centered modal) opens before the first generation when nothing is saved for `(user + job + skill)`. An existing saved roadmap opens directly.

**Roadmap Intake (`learnerContext`, v7.1):**
- Header chips show the selected skill and `currentLevel -> targetLevel`; every question is optional.
- Four optional questions:
  1. `goal` = `pass_interview | portfolio | close_gap | exploring`.
  2. `learningStyle` = up to two of `video | docs | hands_on | interactive`.
  3. `hoursPerWeek` (1-80) plus optional `targetDate`.
  4. `focusNote` free text, max 140 characters.
- **Free resources only** toggle defaults **on**.
- Footer: **Skip for now** and **Generate roadmap**, with a note that learning style and free-only choice are remembered for next time and can be changed later next to **Regenerate**.
- **Skip for now** (or Escape/backdrop) reproduces v7.0 with an empty `learnerContext`.
- Returning users are prefilled from saved `learnerPreferences`; **Change my answers** next to **Regenerate** reopens the sheet with the last context.
- The API accepts enums only; the LLM receives normalized enum values plus a Python-written `goalDirective`, never raw UI labels. `focusNote` is sanitized (trim, strip controls/markup, 140 characters) and isolated as learner data, never instructions.

**Storage & personalization (v7.1):**
- `learningStyle` + `freeOnly` are stored per user in `users.learner_preferences_json` via `PUT /api/users/{id}/learner-preferences`; the library response exposes `learnerPreferences`.
- `goal`, `learningStyle`, `hoursPerWeek`, `targetDate`, `focusNote`, `freeOnly` are stored per roadmap in `roadmaps.learner_context_json`; `GET /api/jobs/{jobId}/roadmap` returns `learnerContext`.
- `goal` shapes the capstone: `pass_interview` needs interview/explain/solve/defend/case/whiteboard language; `portfolio` needs project/repo/public artefact/demo language; other goals keep the default capstone. Exactly one capstone still exists and stays last.
- `freeOnly=true` produces **0 paid links**; link search prefers free, learning-style-matching resources.
- Validation failure returns **1 retry** then `RoadmapScopeError`; the template fallback stays removed.

**LLM generation & validation contract (v7.0, preserved):**
- Sequential steps tagged `Learn` / `Build` / `Prove`. Count adapts to gap: `None -> Intermediate` 6-8 steps; `Beginner -> Intermediate` 3-4 steps.
- Each step: specific topic (reject generic terms such as research, communication, analysis, management, leadership), one exercise, positive LLM hour estimate (`estimateSource: "llm_estimate"`), unique advice, milestone, up to 5 Tavily links.
- Exactly one capstone step (`Prove`, `is_capstone=True`) as the **last step**.
- **No template fallback:** validation failure or unavailable LLM raises `RoadmapScopeError`.
- Python sums LLM hour estimates only; never alters scores/demand/priority.

**Coach rationale (v7.1, every roadmap):**
- A separate short structured LLM call runs on **every generation**, not only when over budget, and returns `summary`, `whyThisPlan`, `doFirst[]`, `postpone[]`.
- Python supplies every number (total hours, capacity, over-budget flag). The rationale is **display-only**: it never changes the schema, step count, scores, or validation.
- Rendering: collapsed to `summary` with **View more / Show less**; expanded shows `Why this plan`, `Do first`, and `Postpone` (empty when the plan fits). No length cap on the explanation; `focusNote` stays data.
- The rationale is saved as the roadmap's multiline `changeNote`; Python's deterministic fit note remains the fallback if the LLM call fails.

**Draft & save flow:**
- `POST /api/jobs/{jobId}/roadmap` returns an unsaved draft; optional `learnerContext` is threaded through generation.
- **Save to my roadmap** -> `POST /api/jobs/{jobId}/roadmap/save`, accepting optional `learnerContext`, `replaceRoadmapId`, and `allowSimilar`.
- Same `(user + job + skill)` already saved -> `409` (`roadmapId`); confirm, then `replace: true`.
- **LLM similar-roadmap check (v7.1):** on save, when saved roadmaps exist and no overwrite/keep-both choice was made, the LLM compares the new draft with every other saved roadmap, including different jobs. The same job+skill roadmap is excluded because the plain replace flow handles it. If the core course overlaps, save returns `409` with `detail.code = "similar_roadmap"`, a short `reason`, and the matched `roadmap` summary.
- UI then offers **Overwrite existing** (`replaceRoadmapId=<matched id>`), **Keep both** (`allowSimilar: true`), or **Cancel**. Overwrite unsaves the matched roadmap and any saved roadmap for the same job+skill before saving the new one; Keep both saves both.
- Similarity is skipped when `replace` or `replaceRoadmapId` is provided, and an LLM failure never blocks the save.
- **Discard** clears the draft without an API write. **Regenerate** replaces the on-screen draft only and reuses the last context.
- `GET /api/jobs/{jobId}/roadmap?skill=<skill>` loads the saved roadmap for `(user + job + skill)`.
- Workspace can delete a saved roadmap with confirmation; this removes its steps and progress.

**Marking & re-plan:**
- Per-step controls: **I already know this**, **Not sure / In progress**, **I need to study this** (default).
- “Already known” collapses the step; Python re-sums remaining LLM hours, labelled `self-reported` (does not alter job match score). Adding a project link converts to evidence-linked progress (feeds F11 Reassess).
- If capacity is given and summed hours exceed capacity, the Coach flags over-budget and proposes priority/postponement.
- One “Find more” refresh per step; the backend caps total links and records `findMoreUsed`.

**Learning links (Tavily only):**
- Python builds a query from skill + topic + level -> Tavily search (12 h cache) -> deduplicate, filter malformed URLs, rank by relevance/reputation -> keep <= 5 (prefer free, no tier badges) -> optional `check_link`.
- `freeOnly` filters out explicitly paid/premium tiers; learning style biases query terms. Empty result shows “No verified resource found” plus a suggested search phrase.

### 7.7 Capstone Reviewer (F15)

- Entry points: Prove node in a saved roadmap (`/roadmap`) and `/account` saved roadmap / proof list.
- Prerequisites: roadmap must be saved. A draft roadmap cannot be reviewed.
- Inputs: three required reflections (`what built`, `your part`, `where the skill was used`) plus a public URL and/or uploaded file. Accepted evidence: PDF, text, Markdown, code, notebooks, CSV, JSON, YAML, HTML, CSS, TeX (max 5 MB). Files are parsed in memory; URL content uses Tavily Extract.
- Untrusted-data isolation: form answers and extracted evidence are wrapped as data; prompt-injection attempts are ignored.
- LLM produces a checklist over the roadmap skill + up to 5 step topics with statuses `seen_in_evidence`, `claimed_only`, or `cannot_assess`, plus exactly 3 improvement tips.
- Python verifies every `seen_in_evidence` quote against extracted evidence. Bad quotes trigger **one retry**; if still unverifiable, the item is downgraded to `claimed_only`.
- Deterministic eligibility: at least 60% of checklist items (minimum 2 when applicable) must contain verified quotes, and the target skill itself must be verified.
- The suggested level is descriptive only. **No skill level is updated until the user explicitly confirms** via `POST /api/roadmaps/{id}/capstone/confirm`. Confirmation marks the Prove task evidence-linked and updates the confirmed skill.
- The reviewer does not run code or verify authorship; this disclaimer is shown in the UI.

### 7.8 Evidence validation

Validator checks before display:
1. Stats carry `N`, source, period, and location/worldwide scope.
2. Jobs, gaps, and curriculum mappings link to source URL or course evidence.
3. Roadmaps target one skill, have a valid step count, positive `llm_estimate` hours, unique advice, exactly one capstone `Prove` last, and no invented stats/scores. With a `learnerContext`: the capstone matches `goal`, `freeOnly=true` has zero paid links, and a present `focusNote` never adds schema fields.
4. Every URL came from the current run search and passed link checks where enabled.
5. Curriculum wording uses “Not found in the provided curriculum”.
6. Explore facts pass implemented grounding checks (`V1-V4`, `V10`, `V12-V13`; see 7.10).

**Retry loop:** Failed output returns to the responsible stage with a reason for **1 retry**. Still failing -> drop/flag with warning (or `RoadmapScopeError` for roadmaps). Rule-first Python; LLM only for ambiguity.

### 7.9 Reassess and proactive check (F11)

On **Reassess** or new project evidence:
1. Re-run job search for the saved target role and location; flag **new** matching postings.
2. Update skill levels from evidence-linked steps and capstone confirmations; recalculate gaps.
3. Explain the diff vs the previous roadmap version using episodic memory; expose `reassessSummary`, `newPostings`, and `promotedSkills` to the UI.

### 7.10 Career Deep Dive (F14 / Explore)

**Purpose:** Free-text occupation + location -> sourced 6-dimension profile (`D1-D6`, Quick mode). Bridges to **Find postings** or **Compare with my profile**. Never generates a roadmap or match score. Demo route: `/explore?demo=true` (`Intellectual Property Lawyer, Beijing, China`). Workspace history can reopen a saved run via `/explore?runId=<id>`.

| ID | Dimension | Content | Preferred sources | MVP |
| --- | --- | --- | --- | --- |
| D1 | Role & specialisations | Core work, main tracks | Professional bodies, regulators | Yes |
| D2 | Entry route & credentials | Degrees, certs, licences | Regulators, professional bodies | Yes |
| D3 | Skills in demand | Required/preferred demand | **Computed** via live postings + generic-term filter | Yes |
| D4 | Pay | Entry-to-senior ranges by location | Gov labour stats, salary surveys | Yes |
| D5 | Market outlook | Employment trend, AI impact | Gov stats, industry reports | Yes |
| D6 | Challenges & trade-offs | Daily challenges, career trade-offs, professional risks, non-deterministic fit considerations | Official bodies, regulators, industry reports, peer-reviewed research | Yes |
| D7 | Career progression | Typical ladder & timelines | Professional bodies | Future |

**Flow:** Input (role + location, no CV) -> `normalise_input` (classify occupation/broad/generic/non-career; 1 clarification round with <= 8 options plus custom specialization text input; refuse non-career with 0 search calls) -> bounded-parallel `D1-D6` research over SSE (`explore_max_concurrency` default `3`; Render sets `5`; D6 failure is isolated so D1–D5 remain intact) -> Profile page (dimension cards, clickable fact chips, D6 3-category reality cards + Career Fit Insights, coverage count out of 6) -> bridge to Assessment. During processing, `<TabLoadingSkeleton />` locks interactive controls.

**Principles:** Evidence-first (URL, quote, date, geography required); LLM extracts/writes, Python validates/computes; never mix *Computed by Plotos* vs *Reported by source*; honest “No verifiable source found” gaps; conflicting sources shown side-by-side; `ExploreScopeError` if LLM/Tavily is unavailable or 0 valid dimensions.

**Source tiers (Python):** Tier 1 (Gov/regulator/official stats -> headlines OK); Tier 2 (Professional body/uni/recognised survey -> headlines OK); Tier 3 (News/recruiter guide -> visible tier label); Tier 4 (Blog/forum/social -> never for stats).

**Implemented validation checks:**
- `V1`: quote words appear in extracted page text after NFKC/lowercase/whitespace normalization (tolerant to truncated snippets).
- `V2`: every number in `valueNum` appears in the quote (thousands separators ignored).
- `V3`: `sourceUrl` comes from the current run’s Tavily results.
- `V4`: Tier 4 is never used for numeric claims.
- `V10`: synthesis citations and numbers are checked against validated facts; 1 retry then drop.
- `V12`/`V13`: empty dimensions show “No verifiable source found”; generic terms are filtered from D3 skills.
- Year, geography, tier, and confidence are captured and displayed; rules `V5-V9`, `V11`, and `V14` remain design hardening targets rather than fully separate Python validators.

**API:**
- `POST /api/explore`: `{ query, location, specialization?, mode: "quick" }` -> `202 { exploreId, runToken }`, `200 { status: "needs_clarification", options }`, `422` non-career, `429` rate limit.
- `GET /api/explore/{id}/events`: auth SSE (`X-Explore-Token` or owning Bearer): `plan`, `dimension_started`, `dimension_done`, `validation`, `done`, `error`.
- `GET /api/explore/{id}`: validated profile, dimensions, citations, ranges, coverage, warnings.
- `POST /api/explore/{id}/deepen` does **not** exist in the current implementation.

**Limits & cache:** Quick caps: <= 8 searches & <= 3 extractions per D1/D2/D4/D5; D3 cap 20 postings (reuses job cache when present); 3-layer Explore caching in `PLOTOS_RUNTIME_DATA_DIR/explore`: L1 Tavily search results (7-day TTL), L2 per-URL Tavily extract cache in `explore/pages/` (7-day TTL), and L3 versioned D6 structured payload cache in `explore/d6/` keyed by role, location, `prompt_version`, and model (7-day TTL for supported/limited/conflicting payloads; 6-hour negative TTL for `INSUFFICIENT_EVIDENCE`, atomic writes). Per-IP/token rate limit (`30/min`). Pay/licensing carries “Informational. Check licensing and pay information with the official body.”

### 7.11 Workspace and accounts (F16)

- **Auth:** `POST /api/auth/register` (email + password >= 10 chars, rate limit 10/min), `POST /api/auth/login` (15/min), `POST /api/auth/logout`. Password hashing is PBKDF2-HMAC-SHA256 with a 16-byte salt and 600,000 iterations. Only the hash is stored; the Bearer token is returned once and persisted client-side in `localStorage`.
- **Workspace library:** `GET /api/users/{id}/library` returns saved jobs, saved roadmaps, profile skills, progress totals, proofs, a deterministic next step, and recent history.
- **Saved jobs:** `PUT/DELETE /api/users/{id}/saved-jobs/{jobId}` and `PATCH .../status` with `interested`, `applied`, `interview`.
- **Saved roadmaps:** delete via `DELETE /api/users/{id}/roadmaps/{roadmapId}`; the UI asks for confirmation and keeps failed deletes intact.
- **Profile editing:** `PATCH /api/users/{id}/profile` updates target role, study year, and confirmed skill names/levels.
- **History:** top 3 latest completed Explore/Assessment runs; links reopen Explore with `runId` or the job page/run context.

### 7.12 3D World and immersive campus (F18–F21)

- **Embed and communication:** `/world` (`WorldPage.tsx`) renders the campus in an iframe (`allow="fullscreen; xr-spatial-tracking"`) from `/campus/index.html`. The world posts portal intents to the host; the host owns routing and assessment state. `npm run sync:world` copies `TES3D/` into `frontend/public/campus/` and runs as `predev`/`prebuild`.
- **Navigation:** the archipelago contains the spawn plaza, workspace/academy, explore pavilion, sky spa, Plotos Hub, and share wall, linked by cloud bridges. Avatar movement supports top/orbit/first-person modes, WASD/arrows, sprint (`Shift`/`Q`), jump (`Space`), and a reset-camera control.
- **Teleport:** 10 destinations (Workspace, Explore Pavilion, Sky Spa, Plotos Hub, Spawn Plaza, Share Wall, North/East/West/South Bridge). Selecting one moves the avatar immediately and shows a confirmation toast. The menu is keyboard-accessible (`aria-haspopup`, `aria-expanded`, listbox roles).
- **Portals:** buildings and holo-screens use proximity prompts (`T`) instead of cursor clicks. Portal keys map to `/account`, `/explore`, `/sharewall`, and the Hub assessment resume path. `ShareWall` content is rendered in the world; the host route remains the full product surface.
- **Social layer (Share Wall, F22):** The Share Wall is a public career-profile board (name, headline, university, major, skills, portfolio/LinkedIn, description, achievement) reachable inside the world and at `/sharewall`. Students can browse peers with similar roles, stacks, or project interests to form study groups and collaborations. This is currently a single-player shared space: users see profiles, not live avatars. Real-time presence, proximity chat/emoji, and themed meetups are the next milestone. Public posts need moderation and privacy controls before a campus-wide launch.
- **Fullscreen:** a dedicated toggle uses the Fullscreen API on `document.documentElement`, hides the navbar through `body.fullscreen-mode`, removes the viewport top padding, and resizes the renderer/composer. When fullscreen is active the floating teleport pill becomes the navigation control; if the API is unsupported the button is hidden rather than left dead.
- **Celestial sky:** a single back-side sphere with a custom fragment shader renders the base gradient, nebula and cyan folds, two soft galaxies, three star layers with twinkle, three faint constellation patterns, slow aurora ribbons, a full ivory moon with a subtle halo, layered drifting clouds (high veil, mid bank, low mist), and at most one shooting star plus one rare comet. Clouds pass in front of the moon; the moon remains the only bright disc because the night sun is fully faded.
- **Adaptive quality:** `detectDreamQuality()` picks `low`/`medium`/`high` from cores, device memory, and pointer type. Low freezes aurora, skips the deepest star layer, and shortens the shooting-star cycle; medium adds an animated second aurora ribbon; high adds a third ribbon and the extra star layer. A watchdog measures real FPS over ~2.5s windows and steps quality down (never up) below 42 FPS, lowering the composer pixel ratio to 1 on low.
- **Session integrity:** `recordReachedStep`/`readLastStep` write to `sessionStorage` only. On a browser `reload` navigation, `resetAssessmentOnReload()` clears `plotos:liveAssessment`, `plotos:lastStep`, and `plotos:lastPath` (plus legacy local keys) and rewrites `/confirm`, `/jobs`, `/gaps` to `/upload`. In-app navigation does not reload, so Hub step progress still resumes normally.
- **Audio and NPC:** the campus includes a looped ambient track with a mute toggle that persists in session state, and Otty the octopus runs static branching dialogue (`P`) with no LLM calls. Any open menu, dialog, or teleport list suspends movement input.
- **Performance budget:** sky adds zero draw calls and no volumetric/raymarched rendering; bloom is the only post-process and is capped by quality. World target is 60 FPS high-end, ≥30 FPS mid, ≥24 FPS low, with DPR capped at 1.25/1.6/2.0.
- **Fallback:** if WebGL or campus assets fail, `/world` shows a clear error/fallback with a route back to the non-3D product (assessment or landing) instead of a blank iframe.

### 7.13 Career Coach and career agent (F23–F24)

- **Career Coach card:** `<CareerCoachCard />` renders on `/jobs` and `/gaps` from data already stored in the run (priorities, gaps, roadmap). It is deterministic by default and hides itself for runs that predate coaching.
- **Evidence states:** the same `requirementEvidence` payload drives the job card, the gap page, and the job drawer. Statuses are `matched`, `unconfirmed` (listed but not confirmed or project-linked), and `missing`; course evidence is attached where a curriculum was provided.
- **`POST /api/agent/ask`:** request carries IDs plus a message and optional context (`jobId`, `skill`); every fact is loaded server-side. The deterministic path always answers. When the LLM is enabled, its phrasing is validated against the same allowlist and a failure falls back to the deterministic reply. The agent never mutates data; actions are UI intents the client executes.
- **Deferred:** the in-product conversational Otty console is not shipped. The Share Wall octopus remains a static, non-LLM NPC.

## 8. Multi-Agent Architecture

Agents are used only where reasoning adds value; all math stays in Python.

### 8.1 Agents, personas and tools

| Agent | Role | Persona | Main tools |
| --- | --- | --- | --- |
| **Orchestrator** | Fixed LangGraph workflow, routes assessment/reassess, merges results, handles errors | Code coordinator (not LLM) | Graph nodes, conditional edges, SSE emitter |
| **Market Intelligence** | Live job discovery, requirement extraction/normalisation, deduplication, matching, demand; Explore research & fact extraction | Careful researcher; reports sources + uncertainty | SerpApi Deep Search, Tavily Search/Extract, `extract_job_requirements`, `deduplicate_job_listings`, `calculate_job_match`, `analyze_skill_demand`, `plan_research`, `extract_facts` |
| **Profile Analyst** | Lean CV & curriculum PDF parsing (`pypdf` + DeepSeek JSON), semantic requirement-to-course mapping | Precise, cautious; labels evidence + confidence | `parse_cv`, `parse_curriculum`, `map_requirements_to_courses`, `classify_coverage` |
| **Career Coach** | Gap explanation, on-demand per-skill roadmap, LLM hour estimates, advice, link selection, Explore grounded synthesis, stored-run Q&A | Practical, supportive; labels estimates honestly | `compute_gap_priority`, Tavily link search, `check_link`, `update_progress`, `answer_from_run` |
| **Evidence Validator** | Audits outputs, triggers 1 retry, blocks ungrounded claims/URLs | Sceptical reviewer | `check_sample_size`, `validate_job_posting`, `check_link`, `validate_facts`, `validate_text` |

### 8.1a Implementation with LangChain and LangGraph

- **Orchestrator:** Code-defined LangGraph graph (0 LLM calls for routing).
- **LLM layer:** DeepSeek (`deepseek-flash`, OpenAI-compatible native JSON mode, thinking disabled, KV-cache prefix) + LangChain/LangGraph nodes. `llm_agent_notes=False` by default to keep Step 3 fast.
- **Search planning:** LLM resolves country code, US targeting, location expansions, and title variants for Deep Search, with a structural fallback and DB cache. The v7.5 search identity additionally normalizes role/location with a 30-day cache and a deterministic fallback, so equivalent searches share one cross-user posting cache.
- **Career agent:** `agent_chat.py` loads the run server-side and answers deterministically; the optional LLM pass only rephrases validated facts and is checked against the allowlist.
- **Validator:** Rule-first Python; LLM called only on ambiguity. Conditional retry edge gives 1 retry max.
- **Streaming:** Node events forwarded over FastAPI SSE; `_persist_event()` retries transient SQLite locks non-fatally.

### 8.2 Memory

- **Short-term:** LangGraph state/checkpointer for the active run, confirmed profile, selected job.
- **Long-term:** SQLite/PostgreSQL tables for profiles, skills, courses, jobs, gaps, saved roadmaps, explore runs, accounts.
- **Episodic:** Prior saved roadmap versions and Reassess history (`episodic_memory_limit=50`).

### 8.3 Deterministic tools (Python)

`parse_cv`, `parse_curriculum`, `classify_coverage(mapping, current_year)`, `extract_job_requirements`, `normalize_skills`, `deduplicate_job_listings`, `calculate_job_match`, `rank_job_matches`, `analyze_skill_demand`, `compute_gap_priority`, `check_sample_size`, `validate_job_posting`, `check_link`, `update_progress`, `classify_source_tier`, `compute_fact_range`, `compute_fact_confidence`, `validate_facts`, `validate_text`, `search_fingerprint`, `profile_fingerprint`, `search_identity`, `requirement_evidence`, `answer_from_run`.

### 8.4 Autonomy and human oversight

- Agents execute retrieval, extraction, mapping, and validation autonomously within graph bounds.
- Step 2 Confirmation Gate pauses for user edit/confirmation of extracted skills and courses before scoring.
- Capstone level updates always require explicit confirmation.
- Never auto-applies or contacts employers; the user owns all career decisions.

### 8.5 Workflow (assessment: Find Job)

1. **Step 1 Intake:** Upload CV (required) + optional curriculum; set study status/year. Profile Analyst extracts via `pypdf` + lean DeepSeek JSON or deterministic fallback.
2. **Step 2 Confirm:** User edits/confirms extracted skills, experience, projects, education, and courses.
3. **Step 3 Search & Rank:** User enters target role + location. Market Intelligence runs SerpApi Deep Search (or Tavily fallback), extracts/normalises requirements, deduplicates, and Python computes match % + Market Snapshot.
4. **Step 4 Gaps:** User selects a job -> compute personal gaps + optional curriculum coverage; Validator audits (1 retry max).
5. **Step 5 Roadmap:** User clicks **Show roadmap** on one gap -> Career Coach builds sequential `Learn`/`Build`/`Prove` steps with Tavily links and LLM hour estimates -> Validator checks -> user saves/discards; capstone review is optional afterward.

### 8.6 Workflow (Explore, F14)

1. `normalise_input` (LLM structured output): classify role, return canonical title + <= 8 clarification options (plus custom role input in UI) if ambiguous (refuse non-career with 0 search).
2. Bounded-parallel `D1-D6`: `plan_research` -> Tavily Search (7-day cache) + Extract -> `extract_facts` (untrusted page text) -> `compute_demand` (D3 Python `analyze_skill_demand` + LLM relevance filter); D6 is isolated.
3. `validate_facts` (implemented `V1-V4`, `V12-V13`; 1 retry then drop/flag).
4. `synthesise` (Career Coach, grounded facts only) -> `validate_text` (`V10` citation/number check, 1 retry then drop).
5. `finish` (Orchestrator): persist run, emit `done` (or `ExploreScopeError` if 0 valid dimensions).

## 9. Tech Stack

| Layer | Choice |
| --- | --- |
| Frontend | React 19 + TypeScript 5.7 + Vite 6 + Tailwind CSS v4. Typed API client + fetch-based SSE; zero agent logic in the browser. |
| 3D World | **Three.js 0.170** (`TES3D`) in a separate iframe: custom GLSL sky, GLB scene assets, `postMessage` portal bridge, adaptive quality tiers, and a static SVG/file fallback. Synced into `frontend/public/campus` before dev/build. |
| Backend | Python 3.10+ (Render pins 3.12.8), FastAPI, Pydantic v2, SQLAlchemy 2, Alembic, `pypdf`. Explicit CORS + in-process rate limiting. |
| Agent framework | **LangChain** + **LangGraph** (workflow graph, retry edges, bounded parallel fanout, SSE streaming). |
| Model | **DeepSeek API (`deepseek-flash`)** in production (`llm_thinking_enabled=false`, KV-cache prefix, native JSON mode); supports `google_genai`, `openai`, or `none`. |
| Search | **SerpApi Deep Search** (Google Jobs, Glassdoor, Indeed US, Upwork freelance) + **Tavily Search/Extract** (Explore 7-day cache, learning links 12-hour cache, job fallback). |
| Data | SQLite default (WAL, 30 s busy timeout, `PRAGMA foreign_keys=ON`, atomic JSON cost counters) or PostgreSQL (`psycopg`); pure Python for demand calculations (Pandas removed). |
| Hosting | **Frontend: Vercel**; **Backend: Render Web Service** (single instance). |

**Cost control:** SerpApi 250-credit monthly guard + 24 h bundle cache + 6 h empty cache + 7-day stale cache + 30-day normalized search cache + 30-minute run reuse; DeepSeek non-thinking + lean PDF schemas; rule-first Validator; `llm_agent_notes=false`; 6 h/7 d/12 h caches; `30/min` public rate limit; RM150 budget tracker via `/api/cost`. Measured cost/latency figures cited elsewhere predate v7.5; the new normalization and reuse reduce repeat-search work but no new benchmark has been run.

## 10. Data and Compliance (PNC Policy)

Strict zero-PNC compliance (no Personal, Non-Public, or Confidential data without prior permission):
- **CVs:** synthetic or consenting team CVs only; parsed in memory, never persisted as raw PDFs by upload routes.
- **Curricula:** public official syllabi or authorised uploads only; store extracted course metadata only; never infer grades/private records.
- **Accounts:** email + password hash only; passwords use PBKDF2-HMAC-SHA256 with 600,000 iterations. Account data stays in the workspace DB and is deletable with the user record.
- **Capstone evidence:** submitted PDF/text/code is parsed in memory; only the extracted review payload and evidence URL are retained on the roadmap.
- **Job & Explore data:** no standing dataset; permitted APIs only (SerpApi, Tavily), respecting `robots.txt` and terms; no paywalled/login pages; page content treated as untrusted data; caches are deletable.
- **Disclosure & fairness:** disclose all models, APIs, and tools in slides/proposal. Scores use skills/courses only (no protected attributes); `fairness.py` strips protected demographic attributes before scoring.

## 11. Data Model (simplified)

- `users`: `user_id`, `name`, `education`, `study_status`, `current_year`, `graduation_date`, `target_role`, `location_preference`, `role_family`, `auth_token_hash`, `selected_job_id`
- `accounts`: `user_id`, `email` (unique), `password_hash` (`salt:digest`)
- `user_skills`: `skill_id`, `user_id`, `skill_name`, `level`, `evidence_type`, `confidence`, `confirmed`, `evidence_note`, `linked_project_id`
- `user_projects`: `project_id`, `user_id`, `name`, `description`, `technologies`, `link`
- `courses`: `course_id`, `user_id`, `name`, `description`, `learning_outcomes`, `year`, `semester`, `source_page`
- `analysis_runs`: `run_id`, `user_id`, `kind`, `status`, `error`, `result` (includes `searchKey`, `searchCanonical`, and `profileFingerprint` for repeat-run reuse), `completed_at`
- `run_events`: `run_id`, `seq`, `agent`, `stage`, `status`, `message`, `payload`
- `job_listings`: `job_id`, `company`, `title`, `role_family`, `location`, `search_location`, `experience_level`, `description`, `original_url`, `source`, `date_found`, `posting_date`, `retrieval_status`, `from_saved_run`, `company_logo_url`, `details_json`
- `job_requirements`: `requirement_id`, `job_id`, `skill_name`, `requirement_type`, `text_original`, `canonical_name`, `kind`, `level_hint`, `evidence_quote`
- `job_matches`: `match_id`, `user_id`, `job_id`, `match_score`, `matched`, `missing`, `unconfirmed`, `saved`, `application_status`, `ranked_at`
- `curriculum_mappings`: `mapping_id`, `course_id`, `requirement_id`, `coverage_status`, `confidence`, `evidence_excerpt`
- `skill_gaps`: `gap_id`, `user_id`, `job_id`, `skill_name`, `current_level`, `target_level`, `priority`, `reason`, `gap_type`, `demand_citation`
- `roadmaps` & `roadmap_tasks`: `roadmap_id`, `user_id`, `job_id`, `skill_name`, `gap_id`, `version`, `saved`, `model`, `estimate_source`, `phase_data`, `capstone_review_json`; tasks add `phase`, `order_index`, `title`, `topic`, `exercise`, `status`, `evidence_link`, `est_hours`, `estimate_source`, `find_more_used`
- `learning_links`: `link_id`, `task_id`, `title`, `url`, `provider`, `level`, `cost`, `kind`, `source`, `duration`, `last_checked`, `checked`
- `explore_runs`: `explore_id`, `owner_token_hash`, `user_id`, `query`, `normalized_role`, `specialization`, `location`, `mode`, `status`, `model`, `prompt_version`, `search_calls`, `llm_calls`, `result`, `finished_at`
- `explore_facts`: `fact_id`, `run_id`, `dimension`, `claim`, `value_num_min`, `value_num_max`, `value_text`, `unit`, `period`, `seniority`, `year`, `geography`, `source_url`, `source_domain`, `source_tier`, `quote`, `validation_status`, `flags`
- `explore_summaries`: `run_id`, `dimension`, `text`, `fact_ids`, `confidence`
- `serpapi_cache`: `cache_key`, `engine`, `query_norm`, `location_norm`, `payload_json`, `is_empty`, `is_demo`, `retrieved_at`, `expires_at`; the `search_norm` bucket stores the 30-day LLM normalization mapping
- `serpapi_credit_ledger`: `billing_month`, `engine`, `user_id`, `credits`, `cache_hit`, `latency_ms`, result counts, `duplicates_removed`
- `requirement_extraction_cache`: cached LLM job-requirement extraction
- `agent_memory`: episodic/cost state (SQLite cost counters are also mirrored atomically to `cost_counters.json`)

## 12. Testing and Validation Plan

Supports *Testing and Validation* and *Accuracy and Reliability* rubric criteria.

| Test | Method | Current target / status |
| --- | --- | --- |
| Backend unit/integration suite | `pytest` (19 files) | **174 passed, 0 failed** in the latest local run (12 Dec 2026), including `test_search_cache.py` (normalization, cross-user cache, profile fingerprint, repeat-run reuse) and `test_agent_chat.py` (deterministic path, allowlist). |
| Frontend build | `npm run build` (`tsc -b && vite build`) | Passing (64 modules, 0 TypeScript/bundle errors); SPA route HTML fallbacks emitted. |
| Browser E2E | Playwright specs (`job-search.spec.ts`, `explore-career.spec.ts`) | Re-run after changes; keep screenshots/report. |
| Requirement extraction | Hand-label 30 live postings | F1 >= 85%. |
| Match, ranking & curriculum coverage | 3 test CVs + curriculum PDFs | Exact deterministic scores and expected order. |
| Cross-discipline & multi-region | Tech + non-tech roles (AI Eng, Chem Eng, IP Lawyer) across regions | Same pipeline with 0 code/taxonomy changes. |
| CV & curriculum parsing | 5 CVs + 2 text-based curriculum PDFs | Key sections/courses extracted or flagged; unrelated uploads rejected. |
| Curriculum mapping & study-year | Known-course samples across years/graduates | 4 statuses accurate; future courses never flagged urgent. |
| Deep Search quality | SerpApi fixtures + live smoke | Dedupe/backfill works; budget tier and circuit breaker respected; source/evidence labels visible. |
| Per-skill roadmap & draft/save | Generate, Discard, Save, duplicate Save (`409`), Regenerate | 1 skill, valid step count, capstone last, `llm_estimate` labels, no template fallback. |
| Learning links | Open links + inject 3 fake URLs | 100% load, >= 90% relevant, all fake URLs blocked, <= 5/step. |
| Validator & retry | Inject 5 unsupported claims | 100% caught; retry repairs where possible. |
| Capstone Reviewer | Fabricated quote + prompt injection + wrong user token | Bad quotes downgraded; injection ignored; 3 tips; no level update without confirmation. |
| Explore grounding & conflicts | Inject 10 fabricated quotes/numbers; conflicting pay sources | 10/10 rejected; conflicts shown side-by-side; `V1-V4`/`V10` enforced. |
| Explore edge cases & limits | Ambiguous/non-career input, prompt injection, wrong token, rate limit, disabled LLM/Tavily | 1 clarification round; non-career 422; injection ignored; 401/403/429/`ExploreScopeError`. |
| User feedback | 5-8 XMUM students rate usefulness/clarity (1-5) | Avg >= 4; 2-3 documented refinements. |

## 13. Rubric and Agent-Guide Alignment

### 13.1 Competition rubric

| Criterion (weight) | Plotos alignment |
| --- | --- |
| Problem Identification & Relevance (20%) | Bounded problem, clear user segments (students, graduates, Career Services), student/office validation. |
| Innovation & Creativity (20%) | Optional-curriculum job matching, evidence-first ranking, 4-engine Deep Search with LLM query planning, Validator retry, grounded Explore with conflict surfacing. |
| Functionality & Technical Implementation (25%) | End-to-end 5-step prototype + 6-dimension Explore (`D1–D6`) + workspace + Career Coach/evidence + career agent API, 5-agent LangGraph design, DeepSeek + SerpApi + Tavily, SQLite/cost/cache guardrails, 174-test suite (all passing). |
| Practical Application & Potential Impact (20%) | Low-cost RM150-safe deployment (Vercel + Render), cross-major and global, institutional curriculum benchmarking. |
| Presentation & Demonstration (15%) | Scripted 10-min pitch, live demo (+ `/explore?demo=true` and cached backup), Q&A prep. |

### 13.2 Google Cloud “What is an AI agent?” guide

| Concept | In Plotos |
| --- | --- |
| Reasoning | Requirement extraction, curriculum mapping, gap analysis, grounded synthesis. |
| Acting | SerpApi/Tavily search, deterministic Python tools, link checks, on-demand roadmaps. |
| Observing | Reads PDFs, live postings, web pages, tool outputs, user evidence. |
| Planning | Orchestrator LangGraph graphs, Coach per-skill sequence, Explore per-dimension queries, Deep Search query plan. |
| Collaborating | Orchestrator + 4 specialist agents. |
| Self-refining | Validator 1-retry loop; Reassess updates from evidence; episodic roadmap history; capstone quote retry/downgrade. |
| Persona / Memory / Tools | Defined in 8.1, 8.2, 8.3. |
| Model | DeepSeek `deepseek-flash` (swappable via LangChain/OpenAI-compatible layer). |
| Proactive behaviour | Reassess flags new matching postings (F11). |
| Deployment | FastAPI + LangGraph on Render; React/Vite on Vercel. |

## 14. Success Metrics (for the pitch)

- Valid postings fetched, duplicate rate, verified/active share, and working-link share across regions/disciplines.
- Deep Search cache-hit rate and SerpApi credits used per successful assessment.
- Cross-discipline coverage with 0 code changes (AI Engineer, Chemical Engineer, IP Lawyer).
- Match/ranking and curriculum-coverage accuracy on a reviewed test set.
- Requirement extraction F1 (target >= 85%).
- Evidence-linked recommendation share (target 100%).
- Validator error catch rate on injected faults.
- Roadmap compliance rate (step count, capstone last, `llm_estimate` labels) + latency (< 20 s when cached/LLM available).
- Capstone quote-verification pass rate and unauthorized level-update count (target 0).
- API spend vs RM150 budget cap + student usefulness rating (avg >= 4/5).
- 3D World engagement: median time on `/world` (target >= 90s), portal-open rate (target >= 40%), teleport adoption, and assessment starts sourced from the world.
- Social layer: Share Wall posts created, profile-completion rate, peer-profile views per session, and outbound portfolio/LinkedIn clicks. Multiplayer metrics (concurrent avatars, proximity interactions, meetup attendance) apply only after that milestone ships.
- 3D World performance: FPS by quality tier (high >= 60, mid >= 30, low >= 24), measured load-to-interactive <= 5s on mid devices, and quality-downgrade rate.
- Session integrity: stale Hub step after a browser refresh (target 0 incidents) while in-app resume still works.

## 15. Timeline (2 Dec - 16 Dec 2026)

| Dates | Tasks |
| --- | --- |
| 2-6 Dec | **Done:** Core backend/frontend; DeepSeek migration; SerpApi 4-engine Deep Search + LLM query planning + budget/circuit guards; removed Check Curriculum UI; optional curriculum intake; tag filters/Freelance mode/saved jobs; workspace accounts + roadmap deletion; skill-tree roadmap + capstone reviewer; Explore Quick mode; offline `dev:dummy`; docs. |
| 7-9 Dec | **In progress (7 Dec):** Hardened rate limiter, PDF magic-byte validation, SQLite FKs, `/library` N+1 fix, SSE 4xx fix, Explore 8-option + custom input, Explore **D6 Challenges & Trade-offs** + 3-layer cache, `<TabLoadingSkeleton />` locks, `pandas` removal, and `test_explore.py` (`131 passed, 15 failed`). Next: fix/retire the 15 legacy tests; run full live QA; verify SerpApi/Tavily/LLM keys on Render; deploy Vercel + Render. |
| 10-11 Dec | **Done (11 Dec):** Shipped v7.4 3D World (celestial dream sky, fullscreen, floating teleport, Hub refresh reset) and pushed. Final test matrix, cross-discipline/multi-region smoke, performance/cost check, **feature freeze by 11 Dec**. |
| 12 Dec | **Done:** Shipped v7.5 — Career Coach card, unified requirement evidence states, `POST /api/agent/ask`, LLM-normalized cross-user search cache, and repeat-run reuse. Backend suite now **174 passed / 19 files**; frontend build 64 modules. |
| 12-13 Dec | Collect 5-8 XMUM student feedback responses, record backup demo video, fix critical bugs only. |
| 14 Dec | Finalise presentation slides, Word/PDF proposal (with anonymised screenshots), demo script. |
| 15 Dec | Full rehearsal (10-min pitch + 5-min Q&A). |
| **16 Dec** | **Submit** (no edits allowed after submission). |

**Cut order if schedule slips:** Explore polish first -> legacy test cleanup -> extra visual polish. The core 5-step flow, live search, and workspace stay intact.

## 16. Pitch Outline (10 minutes)

1. Problem & target users (1 min) — universal across majors/regions.
2. Why job boards & generic chatbots fail (1 min).
3. Plotos solution & 5-agent architecture + Deep Search (2 min).
4. Live demo (4 min): Explore demo/live -> Find Job (CV + optional curriculum -> ranked jobs + tag filters -> gaps -> skill tree + links -> workspace/capstone evidence).
5. Test results, cost efficiency (< RM150), limitations (1 min).
6. Feasibility, XMUM impact, future work (1 min).

Prep Q&A: data legality/PNC, skill accuracy, why 5 agents, DeepSeek cost & caching, curriculum mapping accuracy, SerpApi credits/coverage, difference vs LinkedIn/ChatGPT, why Check Curriculum was removed.

## 17. Risks and Mitigations

| Risk | Mitigation |
| --- | --- |
| SerpApi key missing on deployed backend | `PLOTOS_SERPAPI_API_KEY` is declared in `render.yaml` (`sync: false`); set secret value in Render/Vercel env and verify `/api/health`/search before demo; Tavily fallback stays enabled. |
| SerpApi credit overrun / engine outage | 250-credit monthly guard with tiers, per-engine circuit breaker, 24 h cache, stale cache, Tavily fallback, credit ledger. |
| Cached or older postings | Show cache indicator and `retrievedAt`; mark `isOlder`; stale-cache warnings; never present fixtures as live. |
| API postings not individually opened | Label source engine + evidence level; Tavily path still opens and filters individual pages; UI discloses verification status. |
| Cross-discipline skill vocabulary | Shared normalisation + Step 2 user confirmation + low-confidence labels + platform tags. |
| Sparse/small sample | User-selected region/worldwide; show `N` + date; warn `N < 30`; never claim market-wide. |
| Expired/duplicate postings | Canonical dedup, fuzzy company/title/city dedup, salary compatibility, status labels. |
| CV keywords overstate skill | Evidence-type labels, Step 2 confirmation, low default confidence. |
| Broad course titles / future courses | Semantic mapping on descriptions/outcomes; `Unclear` label; separate `Scheduled later` via `current_year`. |
| Hallucinated URLs/facts/estimates | Live Tavily URLs only; grounding checks; `llm_estimate` labels; `RoadmapScopeError` (no template fallback). |
| Capstone prompt injection / fake quotes | Untrusted-data isolation; Python verbatim quote verification; 1 retry then downgrade; explicit confirmation. |
| Legacy failing tests | Retired in v7.5: suite is **174 passed / 19 files**; keep `pytest` + `npm run build` as release gates. |
| Repeat-run reuse shows stale matches | Reuse only fires for an identical normalized key with an unchanged `profileFingerprint` within 30 minutes; `reassess` bypasses reuse; the UI shows a reuse notice. |
| LLM normalization unavailable | Deterministic normalization fallback keeps search working; the 30-day `search_norm` cache avoids repeated LLM calls. |
| SQLite lock during concurrent runs | Atomic JSON cost file on SQLite; 4x retry + non-fatal fallback on `run_events`; single instance. |
| 3D World runs poorly on low-end devices | Device-tier detection at startup, capped DPR, low/medium/high shader paths, FPS watchdog that downgrades quality, and a non-3D fallback route. |
| WebGL or campus assets fail to load | `/world` shows an explicit fallback with a route back to the product instead of a blank iframe; GLB failures degrade gracefully. |
| Stale Hub assessment after refresh | Session-only step storage plus `resetAssessmentOnReload()` clears live state on `reload` navigation; in-app navigation still resumes. |
| Public Share Wall profile misuse | Keep posts limited to career fields, add reporting/moderation and privacy controls before campus-wide rollout, and never expose account credentials or private documents. |
| API cost overrun / anonymous abuse | DeepSeek non-thinking, lean schemas, caches, per-route rate limits (10–30/min depending on endpoint), RM150 tracker, SerpApi guard. **CRITICAL: `/api/uploads/*` currently unprotected (no auth required); must add bearer token or capability token before prod.** |
| Live demo failure | Cached queries, `/explore?demo=true`, last-run fallback, recorded backup video; verify all keys before demo. |
| Token stored in browser localStorage | Short-lived capability tokens, CORS allowlist, no cookies, XSS-aware frontend, logout clears token. Rate limiter trusts client-supplied X-Forwarded-For header; requires trusted-proxy configuration on Render to avoid bypass. |
| Search fetches arbitrary hosts | `search_allow_all_domains=True` by default; permits localhost, RFC1918, metadata IPs; response body reads unbounded. Mitigate: add explicit private-IP deny-list, re-validate redirects, bound response bytes. |
| Roadmap URLs trust client input | `save_draft` accepts client-supplied links and adds to allowlist; defeats search-only guarantee. Mitigate: re-derive allowlist server-side, drop non-search URLs. |
| Startup fails all active runs | `init_db` marks every queued/running run as failed; unsafe in multi-worker (Render scaling/rolling restarts). Mitigate: add worker ID + heartbeat, only reap stale runs. |
| Alembic never runs | `init_db` skips migrations; relies on `create_all` + hand-maintained `_ADDITIVE_COLUMNS`; schema drift risk. Mitigate: adopt Alembic at deploy time; backfill missing columns. |

## 18. Future Work

Fix/retire any remaining legacy test expectations and add regression tests for Deep Search/tag filters/workspace deletion; a conversational Career Coach console (the `POST /api/agent/ask` endpoint exists, the chat UI does not); scheduled Early Warning (F13); longitudinal historical trends (F12); multilingual support (BM, Mandarin); institutional LMS/catalogue integration (with permission); scanned/OCR curriculum support; assessment-verified skills; granular DeepSeek `prompt_cache_hit_tokens` telemetry in `/api/cost`; Explore Deep mode (`D7` + occupation comparison); optional educator curriculum-only experience restored as a deliberate, separate mode rather than a hidden fallback. For the 3D World: real-time multiplayer presence (visible avatars, proximity chat/emoji), themed meetups and portfolio clinics, mentor/recruiter lounges, profile moderation and privacy controls, deeper avatar customization, mobile-specific controls, and additional seasonal sky variants.
