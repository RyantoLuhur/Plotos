# TES3D — Plotos 3D Career Academy

A Three.js scene that blends several floating islands into one explorable
archipelago: the spawn plaza, career academy, explore pavilion, sky spa, and
the PLOTOS floating hub. A small pink octopus NPC floats beside the spawn.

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
│  ├─ octopus-npc.js     Floating octopus companion
│  └─ style.css          UI styling
├─ assets/               All 3D models (.glb)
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

## Controls

- **Orbit** — drag to orbit, scroll to zoom, right-drag to pan.
- **First Person / Top WASD** — `W A S D` (or arrow keys) to walk, `Shift` or `Q` to sprint, `Space` to jump.
- **Screens** — walk up to any holo screen; a **Press T** prompt appears and `T` opens it (no cursor click needed). Press `R` (or `Esc`) to quit the open screen.
- **Buildings** — walk to a building entrance; the same **Press T** prompt enters its Plotos route (Academy, Explore, or Hub).
- **NPC** — walk up to Otty the octopus; a **Press P** prompt appears and `P` opens the branching chat.
- **Chat** — `Enter` opens the composer, `Enter` again sends.
