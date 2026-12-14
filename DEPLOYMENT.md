# Deployment

Plotos uses a split deployment:

- **Frontend:** Vercel, serving the static Vite build from `frontend/dist`.
- **Backend:** Render web service, running FastAPI from `backend/`.

The Vercel project and the Render service are configured independently. The
frontend talks to Render through `VITE_API_URL`; the backend allows the Vercel
origin through `PLOTOS_CORS_ORIGINS`.

## Vercel frontend

1. Import this repository into Vercel.
2. Keep the **Root Directory** at the repository root. The root `vercel.json`
   already defines:
   - install: `npm --prefix frontend ci`
   - build: `npm --prefix frontend run build`
   - output: `frontend/dist`
   - SPA fallback rewrite to `/index.html`
3. In **Settings -> Environment Variables**, set for Production (and Preview if
   needed):
   ```
   VITE_API_URL=https://<your-render-service>.onrender.com
   ```
   Use the Render origin only: no `/api`, no trailing slash.
4. Redeploy after changing `VITE_API_URL`; Vite inlines it at build time.
5. Confirm deep links work directly, e.g. `/upload`, `/explore`, `/account`,
   `/world`.

Do not point `VITE_API_URL` at the Vercel domain. The Vercel deployment is
static-only; `/api/*` lives on Render.

## Render backend

1. Create the service from `render.yaml` (Blueprint) or manually with:
   - Root directory: `backend`
   - Build: `pip install -r requirements.txt`
   - Start: `uvicorn app.main:app --host 0.0.0.0 --port $PORT`
   - Health check: `/api/health`
2. Set these secrets in the Render dashboard:
   - `PLOTOS_LLM_API_KEY` (DeepSeek)
   - `PLOTOS_SEARCH_API_KEY` (Tavily)
   - `PLOTOS_SERPAPI_API_KEY` (SerpApi)
   - optional: `PLOTOS_YOUTUBE_API_KEY`, `PLOTOS_GOOGLE_CSE_API_KEY`,
     `PLOTOS_GOOGLE_CSE_ID`
3. Set `PLOTOS_DATABASE_URL` to a durable database, for example:
   ```
   postgresql+psycopg://user:password@host:5432/plotos
   ```
4. Set `PLOTOS_CORS_ORIGINS` to the exact Vercel origin(s), comma separated:
   ```
   https://your-app.vercel.app
   ```
5. Keep **one instance and one worker**. Live SSE streams, the in-process task
   registry, caches, and cost counters are process-local.

### Render free-tier caveats

- The free web service sleeps after inactivity. The first request can take
  30-60 seconds; warm it before a demo.
- `PLOTOS_RUNTIME_DATA_DIR=/tmp/plotos-runtime` is ephemeral. SerpApi/Explore
  caches and the cost counter reset whenever the service restarts or redeploys.
- A durable database is required; otherwise SQLite data is lost on restart.

### Keep-alive

`.github/workflows/keep-alive.yml` pings the backend every 5 minutes. In the
GitHub repository settings, add an Actions variable:

```
RENDER_HEALTH_URL=https://<your-render-service>.onrender.com/api/health
```

Without that variable the workflow fails.

## Post-deploy verification

```bash
curl -i https://<render-service>.onrender.com/api/health
curl -i https://<render-service>.onrender.com/api/cost
```

Then check in the browser:

1. Frontend loads over HTTPS with no console CORS errors.
2. Upload the CV and curriculum PDFs.
3. Run the full assessment and open jobs/gaps/roadmap.
4. Run one Explore query.
5. Open the 3D World and verify its static assets load.
6. Confirm `/api/cost` is reachable from the deployed frontend session.

## Troubleshooting

- **401 on every API call:** the frontend is missing the user session token, or
  `VITE_API_URL` points to the wrong host.
- **CORS error:** `PLOTOS_CORS_ORIGINS` does not exactly match the Vercel
  origin (scheme and host must match; no trailing slash).
- **404 on deep links:** the root `vercel.json` rewrite is missing or the
  Vercel project root is not the repository root.
- **API unreachable after idle:** Render free tier is waking up; retry after
  the service is healthy.
- **Data disappears after deploy:** `PLOTOS_DATABASE_URL` is still SQLite or
  points at ephemeral storage.

## Multiplayer / realtime

The 3D campus keeps one in-process WebSocket room at `WS
/api/realtime/world` (`backend/app/api/routes/realtime.py`), so it needs the
single-worker backend described above. The socket is not an HTTP GET, and
Vercel's `/api` rewrite cannot carry WebSocket upgrades.

- Set `VITE_API_URL=https://<your-render-service>.onrender.com` on Vercel.
- `WorldPage` forwards it into the campus iframe as `?api=...`, so the socket
  opens directly to `wss://<service-host>/api/realtime/world`.
- Redeploy the frontend after changing it; Vite inlines the value at build
  time.
- The backend validates the WebSocket `Origin` header against
  `PLOTOS_CORS_ORIGINS` (plus the Vercel regex), so no separate allowlist is
  needed.
- Keep one instance and one worker. A second process would have its own room
  and visitors would not see each other.

Before entering `/world`, the visitor sets a display name in a modal. It is
stored in `localStorage["plotos:name"]` and passed to the world as `?name=`.
Links like `/world?name=Aisyah` skip the prompt.

The room is capped at 32 visitors. Pose updates are rate-limited per socket
(10 Hz while walking, 2 Hz idle from the client) and chat at roughly two
messages per second.
