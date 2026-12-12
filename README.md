# Plotos — Multi-Agent Career & Curriculum Intelligence






> Understand the market. Identify your gaps. Build your future.

Plotos is a career-intelligence platform for students, fresh graduates, and educators across **all majors and regions**. It combines a single **5-step Find Job assessment**, a sourced **Career Deep Dive (Explore)** experience, a personalized **workspace**, and an explorable **3D campus** called the Plotos World.

Built for the **XMUM AI Agent Innovation Competition 2026**.

---
<table>
  <tr>
    <td width="50%" align="center">
      <img src="https://github.com/user-attachments/assets/76a19dec-8f29-4526-9bf0-0cb5aa7cd054" alt="Plotos landing page" width="100%" />
      <br />
      <sub><em>Landing: understand the market, identify your gaps.</em></sub>
    </td>
    <td width="50%" align="center">
      <img src="https://github.com/user-attachments/assets/edbad4b1-bbe4-4c3b-9cc0-14f8b9412849" alt="Plotos 3D World campus" width="100%" />
      <br />
      <sub><em>Plotos 3D World: each building is a portal into the product.</em></sub>
    </td>
  </tr>
</table>
## Highlights

- **Find Job (5 steps)** — CV upload (+ optional curriculum) → confirm profile → live ranked jobs + market snapshot → skill gaps → on-demand skill roadmap + capstone review.
- **Career Coach & evidence** — a coach card on `/jobs` and `/gaps` summarizes priorities from the stored run, and every job requirement shows whether it is matched, unconfirmed/needs proof, or missing. The same proof state is used by the job card, gap page, and “Why this match” drawer.
- **Career agent API** — `POST /api/agent/ask` answers questions about an existing run (job, gaps, roadmap) from stored data only; deterministic replies first, LLM phrasing validated against the same allowlist. The in-product conversational console is deferred.
- **Explore (F14)** — enter any occupation and location, then get a sourced D1–D6 career profile including challenges and trade-offs.
- **Workspace (`/account`)** — saved jobs and statuses, saved roadmaps, progress/proofs, capstone reviews, and history.
- **3D World (`/world`)** — a Three.js floating campus with avatar exploration, portals into the product, game-style fullscreen, in-world teleport, and a celestial dream sky. Its **Share Wall** is a social layer where students post a compact career profile and find peers with similar goals.
- **Multi-agent backend** — LangGraph workflow with Profile Analyst, Market Intelligence, Career Coach, and Evidence Validator; all scoring and math stay deterministic in Python.
- **Efficient repeat searches** — the search key is LLM-normalized (`role + location + mode + schema`), cached for 30 days and shared across users. Postings are public; matches, gaps, and coaching are always recomputed per profile. An identical search within 30 minutes returns the completed run instead of rerunning the pipeline.
- **Refresh-safe Hub** — in-app navigation resumes assessment progress; a browser refresh starts the Hub assessment clean instead of resurrecting a stale step.

---

## Architecture

```
┌──────────────────────────────┐        ┌───────────────────────────────┐
│  React 19 + Vite 6 frontend  │  /api  │  FastAPI + LangGraph backend  │
│  - landing / assessment      │ ─────► │  - runs, jobs, gaps, roadmap  │
│  - explore / workspace       │  SSE   │  - profiles, accounts, auth   │
│  - /world (iframe)           │        │  - SerpApi / Tavily / DeepSeek │
└──────────────┬───────────────┘        └───────────────────────────────┘
               │ postMessage
┌──────────────▼───────────────┐
│  TES3D (Three.js campus)     │
│  - floating islands/bridges  │
│  - avatar, teleport, portals │
│  - GLSL celestial sky        │
└──────────────────────────────┘
```

- **Frontend:** React 19, TypeScript 5.7, Vite 6, Tailwind CSS v4.
- **3D World:** Three.js 0.170, custom GLSL sky, GLB assets, adaptive quality.
- **Backend:** FastAPI, Pydantic v2, SQLAlchemy 2, LangGraph, `pypdf`.
- **LLM:** DeepSeek (`deepseek-flash`) by default; `none` keeps everything deterministic/offline.
- **Search:** SerpApi Deep Search with Tavily fallback; LLM-normalized cross-user cache, 24-hour bundle cache, 30-minute run reuse, and budget guards.
- **Data:** SQLite (WAL) by default, PostgreSQL-ready.

---

## Repository layout

```
.
├─ frontend/              React app (Vite)
│  ├─ src/                pages, components, API client, world bridge
│  └─ public/campus/      generated copy of TES3D (gitignored)
├─ backend/               FastAPI + LangGraph service
│  ├─ app/                routes, agents, services, models
│  ├─ tests/              pytest suite
│  └─ scripts/            smoke and flow checks
├─ TES3D/                 3D campus source (Three.js)
│  ├─ index.html
│  ├─ src/                main scene, VFX, teleport, UI
│  └─ assets/             GLB models, textures, music
├─ PRD.md                 product requirements (v7.4)
├─ DEPLOYMENT.md          deployment notes
├─ render.yaml            Render backend blueprint
└─ vercel.json            Vercel frontend build + SPA rewrites
```

`npm run sync:world` copies `TES3D/` into `frontend/public/campus/`. It runs automatically before `dev` and `build`.

---

## Quick start

### Prerequisites

- Node.js **20–22** and npm
- Python **3.10+** (Render pins 3.12.8)
- Git

### 1. Backend

```powershell
cd backend
python -m venv .venv
.\.venv\Scripts\python.exe -m pip install -r requirements-dev.txt
Copy-Item .env.example .env
.\.venv\Scripts\python.exe -m uvicorn app.main:app --reload --port 8000
```

- API docs: <http://127.0.0.1:8000/docs>
- Health: <http://127.0.0.1:8000/api/health>

With `PLOTOS_LLM_PROVIDER=none` (the code default) and no search key, the pipeline still runs deterministically for offline development.

### 2. Frontend

```powershell
cd frontend
npm install
npm run dev
```

Open <http://localhost:5173>. Vite proxies `/api` to `http://127.0.0.1:8000`.

Offline snapshot mode (no backend, no API keys):

```powershell
npm run dev:dummy
```

### 3. 3D World
https://github.com/RyantoLuhur/tes3d
The world is served from `/world` and embedded from `/campus/index.html`.

```powershell
cd frontend
npm run sync:world   # manual sync if you edited TES3D/
npm run dev
```

Open <http://localhost:5173/world>.

---

## Routes

| Route | Purpose |
| --- | --- |
| `/` | Landing |
| `/upload` · `/live` | Step 1 — CV intake (+ optional curriculum) |
| `/confirm` | Step 2 — confirm profile/courses |
| `/jobs` | Step 3 — ranked jobs + market snapshot |
| `/gaps` | Step 4 — skill gap analyzer |
| `/roadmap` | Step 5 — on-demand skill roadmap + capstone |
| `/explore` | Career Deep Dive (D1–D6); `?demo=true` for offline demo |
| `/account` | Workspace: account, saved jobs, roadmaps, history |
| `/world` | 3D Plotos campus |
| `/sharewall` | Share Wall — peer career profiles and discovery |

---

## 3D World controls

| Action | Control |
| --- | --- |
| Move | `W A S D` / arrow keys |
| Sprint | `Shift` or `Q` |
| Jump | `Space` |
| Enter building / screen | Walk close, then press `T` |
| NPC dialogue | Walk to Otty, press `P` |
| Teleport | Navbar **Teleport** (or floating pill in fullscreen) |
| Fullscreen | Expand icon under the navbar; `Esc` exits |
| Camera modes | Top / Orbit / First-person icons at top-right |
| Day / night | Sun–moon toggle under the navbar |
| Mute music | Volume icon under the navbar |

The celestial sky (full moon, nebula, aurora, constellations, layered clouds) is shader-only and adds no extra draw calls. Quality tiers are detected per device and downgrade automatically if FPS drops below 42.

### Social layer

The **Share Wall** is the world's social surface: a career-profile board for name, headline, university, major, skills, portfolio/LinkedIn links, a short description, and one achievement. Students browse it in-world or at `/sharewall` to find peers with the same target role, tech stack, or project interests. It is currently single-player (profiles, not live avatars); real-time presence, proximity chat, and themed meetups are the next milestone.

---

## Configuration

### Frontend (`frontend/.env`)

| Variable | Description |
| --- | --- |
| `VITE_API_URL` | Optional separate API host. Leave empty when using the Vite proxy or same-domain deployment. |

### Backend (`backend/.env`)

| Variable | Description |
| --- | --- |
| `PLOTOS_ENVIRONMENT` | `development` / `production` |
| `PLOTOS_DATABASE_URL` | SQLite by default; PostgreSQL via `postgresql+psycopg://...` |
| `PLOTOS_CORS_ORIGINS` | Comma-separated allowed origins |
| `PLOTOS_LLM_PROVIDER` | `deepseek` (default), `google_genai`, `openai`, or `none` |
| `PLOTOS_LLM_API_KEY` | LLM API key |
| `PLOTOS_SERPAPI_API_KEY` | SerpApi Deep Search (Google/Glassdoor/Indeed/Upwork) |
| `PLOTOS_SEARCH_API_KEY` | Tavily Search/Extract fallback |
| `PLOTOS_YOUTUBE_API_KEY` | Optional learning-link search |
| `PLOTOS_GOOGLE_CSE_API_KEY` / `PLOTOS_GOOGLE_CSE_ID` | Optional Google CSE links |
| `PLOTOS_ALLOW_DEMO_FIXTURE` | Keep `false`; fixture is demo-only |
| `PLOTOS_RUN_REUSE_TTL_MINUTES` | Window for returning a completed run on an identical search with an unchanged profile (default `30`; `0` disables run reuse) |

See `backend/.env.example` for the full list, budgets, caches, and rate limits.

---

## Scripts

### Frontend

| Command | Description |
| --- | --- |
| `npm run dev` | Sync world + Vite dev server |
| `npm run dev:dummy` | Offline snapshot mode |
| `npm run build` | Type-check + production build |
| `npm run preview` | Preview production build |
| `npm run sync:world` | Copy `TES3D/` → `frontend/public/campus/` |
| `npm run test:e2e` | Playwright regression suite |

### Backend

| Command | Description |
| --- | --- |
| `uvicorn app.main:app --reload --port 8000` | Dev API server |
| `pytest -q` | Test suite |
| `python scripts/smoke.py` | Health/user/run/SSE smoke test |
| `python scripts/smoke_flow.py` | Full assessment flow |

---

## Deployment

- **Frontend:** Vercel (`vercel.json`) builds `frontend/` with Vite and emits static HTML fallbacks for deep links.
- **Backend:** Render web service (`render.yaml`) runs `uvicorn app.main:app` from `backend/`.
- Set `VITE_API_URL` and `PLOTOS_CORS_ORIGINS` when frontend and API are on different hosts.
- Secrets (`PLOTOS_LLM_API_KEY`, `PLOTOS_SERPAPI_API_KEY`, `PLOTOS_SEARCH_API_KEY`) are `sync: false` in `render.yaml`; set them in the Render dashboard.

More detail in `DEPLOYMENT.md`.

---

## Search caching & repeat runs

- **Normalized key:** `sha256(canonical_role | canonical_location | search_mode | schema_version)`. The role and location are normalized by the LLM, cached in `SerpApiCache` (`search_norm`, 30 days), with a deterministic fallback when the LLM is unavailable.
- **Shared postings, personal results:** the key contains no user data. Two users searching the same role/location reuse the same public postings, but matching, gaps, curriculum coverage, and coaching are recomputed from each profile.
- **Run reuse:** an identical search with an unchanged profile fingerprint (skills, courses, projects, education, study year) returns the recent completed run within 30 minutes. Reassess never reuses.
- **Cost behaviour:** the first search for a new query runs SerpApi + the full pipeline. Later searches reuse the 24-hour SerpApi bundle (0 credits) and, within the reuse window, skip the pipeline entirely.
- **Honest limits:** after the reuse window the pipeline still runs (matches are personal); Render free-tier cold starts and an ephemeral database can still dominate latency.

---

## Performance & quality

- Target: **60 FPS** high-end, **≥30 FPS** mid, **≥24 FPS** low.
- DPR caps: low `1.25`, medium `1.6`, high `2.0`.
- Low quality freezes aurora, shortens shooting-star frequency, and skips the deepest star layer.
- A runtime watchdog measures FPS over ~2.5s windows and only steps quality down, never up, to avoid oscillation.
- Sky is a single shader dome: no volumetric clouds, no raymarching, no extra sky draw calls.

---

## Data & privacy

- CVs and curricula are parsed in memory; raw PDFs are not persisted by upload routes.
- Passwords use PBKDF2-HMAC-SHA256 (600,000 iterations); only hashes are stored.
- Tokens are stored hashed; account data is deletable with the user record.
- Search and Explore results include source, date, and evidence status.

---

## Documentation

- `PRD.md` — product requirements, current implementation baseline, and feature status
- `Plotos_Proposal_XMUM_2026.tex` — competition proposal and technical report (source; not compiled here)
- `DEPLOYMENT.md` — deployment checklist and environment setup
- `DESIGN.md` — visual and UX direction
- `TES3D/README.md` — 3D world source notes

---

## Status

Current baseline: **v7.5** (12 Dec 2026). Backend suite: **174 tests passing** across 19 files. The in-product Career Coach card, requirement evidence states, normalized cross-user search cache, and repeat-run reuse are live; the conversational Otty console is still deferred. Feature freeze for the competition submission is in effect; only critical fixes after this point. Real-time multiplayer presence is planned as the next 3D World milestone and is not part of the current build.

Built with care for XMUM AI Agent Innovation Competition 2026.
