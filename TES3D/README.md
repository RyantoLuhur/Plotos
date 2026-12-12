# TES3D — Plotos 3D Workspace

A Three.js scene that blends several floating islands into one explorable
archipelago: the spawn plaza, the Plotos workspace, explore pavilion, sky spa,
and the PLOTOS floating hub. A small pink octopus NPC floats beside the spawn.

## Folder layout

```
TES3D/
├─ index.html            Entry page (served at /)
├─ src/                  Application code
│  ├─ main.js            Scene, world assembly, controls, avatar, animate loop
│  ├─ modal.js           Fantasy modal frame layer
│  ├─ vfx.js             Shared fantasy VFX
│  ├─ spa-vfx.js         Sky Spa water/steam VFX
│  ├─ hub-vfx.js         PLOTOS floating hub VFX
│  ├─ workspace-vfx.js   Workspace motes, rings, proximity + sparkle pools
│  ├─ map.js             (removed) replaced by the teleport menu
│  ├─ teleport-menu.js   Navbar teleport dropdown + fullscreen twin
│  ├─ multiplayer.js     Shared world presence + chat over WebSocket
│  ├─ chat-log.js        Chat history column (session transcript)
│  ├─ octopus-npc.js     Floating octopus companion
│  ├─ npc-dialog.js      Choice-based dialogue overlay (no LLM)
│  ├─ npc-dialog-data.js Static branching dialogue content
│  ├─ audio.js           Looped background music (auto-play)
│  └─ style.css          UI styling
├─ assets/               All 3D models (.glb, including workspace.glb)
├─ After the Storm.mp3   Background music track
└─ docs/
   └─ PRD.md             Product/feature notes
```

## Run locally

Serve the repository root over HTTP (ES modules and `.glb` files will not load
from `file://`), then open `http://localhost:8080/`.

For example, with Node:

```bash
npx serve .
# or
python -m http.server 8080
```

Assets are referenced relative to `index.html`, so keep `index.html` at the
repository root.

## Shared world (multiplayer)

Visitors see each other walking around — the same celestial_girl character as
the local player, with a name tag and an idle/walk cycle — and
can chat; bubbles appear above the speaker.

- The server endpoint is FastAPI's WebSocket `WS /api/realtime/world`
  (`backend/app/api/routes/realtime.py`). One in-process room, no database,
  capped at 32 visitors with per-socket pose/chat rate limits.
- Poses are sent at 10 Hz while walking and 2 Hz while idle; the server drops
  bursts that exceed roughly 20 poses or 2 chats per second.
- By default the campus connects to `/api/realtime/world` on its own origin,
  which works through the Vite dev proxy. Production needs the API origin
  (`WorldPage` passes `?api=` from `VITE_API_URL`) because a Vercel rewrite
  cannot carry WebSocket upgrades.
- Serving TES3D standalone (for example on port 8099)? Point it at the backend:
  `index.html?api=http://127.0.0.1:8000`. Add `?name=Your+Name` to choose a
  display name (otherwise one is generated and stored in `localStorage`).
- Click the **Chat** button (or the floating button on narrow screens; in
  fullscreen it sits just left of the first-person view icon) to open the
  history column. It keeps every message for the session — including the
  ones whose bubble already faded — with speaker, time and unread count.
- Click the name button in the navbar (next to the online badge) to rename
  your character. Peers see the new name tag immediately; the name is saved
  in `localStorage`.
- If the backend is unreachable the campus stays single-player: no errors, no
  badge, local chat and everything else keeps working.

Start the backend from `backend/` with
`./.venv/bin/python -m uvicorn app.main:app --host 127.0.0.1 --port 8000`
(the Vite proxy forwards `/api` to it).

### Try it with two visitors

With the backend running, start the web app:

```bash
cd frontend
npm run dev          # predev copies TES3D -> public/campus
```

Open `http://localhost:5173/world` in two browsers (or one normal window plus
one incognito window), and give each a name:

- `http://localhost:5173/world?name=Alice`
- `http://localhost:5173/world?name=Bob`

Both should show an **N online** badge, each other's avatar and name tag,
synced movement, and chat bubbles. Nothing else is required — the campus
reaches the socket through the Vite `/api` proxy.

## Controls

- **First Person / Top WASD** — use the two icon buttons at the top-right (aligned with the volume / day-night icons); `W A S D` (or arrow keys) to walk, `Shift` or `Q` to sprint, `Space` to jump.
- **Day / Night** — click the sun/moon icon beside the volume button (under the navbar); the icon switches to a crescent moon at night and back to the sun during the day.
- **Screens** — walk up to any holo screen; a **Press T** prompt appears and `T` opens it (no cursor click needed). Press `R` (or `Esc`) to quit the open screen.
- **Buildings** — walk to a building entrance; the same **Press T** prompt enters its Plotos route (Academy, Explore, or Hub).
- **NPC** — walk up to Otty the octopus; a **Press P** prompt appears and `P` opens the branching chat.
- **Chat** — `Enter` opens the composer, `Enter` again sends. The **Chat** navbar button opens the history column, which also has its own input; history lives for the session (nothing is stored on disk).
- **Teleport** — the **Teleport** button in the navbar opens a list of destinations (Workspace, Explore Pavilion, Sky Spa, Plotos Hub, Spawn Plaza and the four bridges). Pick one and the avatar jumps straight there.
- **Music** — "After the Storm" loops automatically in the background. Browsers require one click/keypress before audio can start (autoplay policy). A small volume button under the navbar mutes/unmutes it (the icon is crossed out when muted).
