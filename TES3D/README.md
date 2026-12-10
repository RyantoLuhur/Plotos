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
│  ├─ map.js             SVG campus minimap + full-screen map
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

## Controls

- **First Person / Top WASD** — use the two icon buttons at the top-right (aligned with the volume / day-night icons); `W A S D` (or arrow keys) to walk, `Shift` or `Q` to sprint, `Space` to jump.
- **Day / Night** — click the sun/moon icon beside the volume button (under the navbar); the icon switches to a crescent moon at night and back to the sun during the day.
- **Screens** — walk up to any holo screen; a **Press T** prompt appears and `T` opens it (no cursor click needed). Press `R` (or `Esc`) to quit the open screen.
- **Buildings** — walk to a building entrance; the same **Press T** prompt enters its Plotos route (Academy, Explore, or Hub).
- **NPC** — walk up to Otty the octopus; a **Press P** prompt appears and `P` opens the branching chat.
- **Chat** — `Enter` opens the composer, `Enter` again sends.
- **Teleport** — the **Teleport** button in the navbar opens a list of destinations (Workspace, Explore Pavilion, Sky Spa, Plotos Hub, Spawn Plaza and the four bridges). Pick one and the avatar jumps straight there.
- **Music** — "After the Storm" loops automatically in the background. Browsers require one click/keypress before audio can start (autoplay policy). A small volume button under the navbar mutes/unmutes it (the icon is crossed out when muted).
