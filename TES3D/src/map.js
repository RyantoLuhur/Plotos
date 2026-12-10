/* -------------------------------------------------------------------------
   Plotos campus map — a tiny SVG minimap plus a full-screen "perbesar peta"
   view. Zero dependencies, no canvas, no per-frame React work. The avatar dot
   only moves while the map is visible; R always closes the large map first.
   ------------------------------------------------------------------------- */

const MAP_SCALE = 4;
const MAP_CENTER = 160;
const MAP_RADIUS = 27.8;

function text(value) {
  return String(value).replace(/[<>&"]/g, (c) => (
    { '<': '&lt;', '>': '&gt;', '&': '&amp;', '"': '&quot;' }[c]
  ));
}

export function createMap({ spots, getPlayer }) {
  const panel = document.getElementById('map-panel');
  const overlay = document.getElementById('map-overlay');
  if (!panel || !overlay) return null;

  const miniStage = panel.querySelector('.map-stage');
  const bigStage = overlay.querySelector('.map-stage');
  const expandBtn = document.getElementById('map-expand');
  const openBtn = document.getElementById('btn-map');
  const panelClose = document.getElementById('map-close');
  const overlayClose = document.getElementById('map-overlay-close');

  const toMap = (x, z) => [MAP_CENTER + x * MAP_SCALE, MAP_CENTER + z * MAP_SCALE];

  function markup(big) {
    const out = [
      '<svg viewBox="0 0 320 320" role="img" aria-label="Plotos campus map">',
      '<rect width="320" height="320" rx="18" fill="rgba(9,19,45,0.82)"/>',
    ];

    if (big) {
      for (let i = 40; i < 320; i += 40) {
        out.push(`<line x1="${i}" y1="0" x2="${i}" y2="320" stroke="rgba(220,212,239,0.08)"/>`);
        out.push(`<line x1="0" y1="${i}" x2="320" y2="${i}" stroke="rgba(220,212,239,0.08)"/>`);
      }
    }

    const [sx, sy] = toMap(0, 0);
    for (const s of spots) {
      if (s.key === 'spawn') continue;
      const [x, y] = toMap(s.x, s.z);
      out.push(
        `<line x1="${sx}" y1="${sy}" x2="${x}" y2="${y}" stroke="rgba(220,212,239,0.32)" stroke-width="3" stroke-linecap="round"/>`,
        `<line x1="${sx}" y1="${sy}" x2="${x}" y2="${y}" stroke="rgba(112,220,255,0.3)" stroke-width="1" stroke-dasharray="2 6"/>`
      );
    }

    for (const s of spots) {
      const [x, y] = toMap(s.x, s.z);
      const r = s.kind === 'workspace' ? MAP_RADIUS + 2 : MAP_RADIUS;
      const fill = s.kind === 'workspace'
        ? 'rgba(112,85,168,0.28)'
        : s.kind === 'spawn'
          ? 'rgba(212,175,103,0.14)'
          : 'rgba(112,220,255,0.09)';
      const stroke = s.kind === 'workspace'
        ? 'rgba(220,212,239,0.85)'
        : 'rgba(112,220,255,0.6)';
      out.push(
        `<circle cx="${x}" cy="${y}" r="${r}" fill="${fill}" stroke="${stroke}" stroke-width="1.5"/>`,
        `<circle cx="${x}" cy="${y}" r="${r * 0.6}" fill="none" stroke="rgba(220,212,239,0.22)" stroke-dasharray="3 6"/>`,
        `<circle cx="${x}" cy="${y}" r="3" fill="${s.kind === 'workspace' ? '#dcd4ef' : '#70dcff'}"/>`,
        `<text x="${x}" y="${y + r + 13}" text-anchor="middle" font-family="Inter, sans-serif" font-size="${big ? 11 : 10}" font-weight="600" fill="rgba(243,238,255,0.92)">${text(s.label)}</text>`
      );
    }

    out.push(
      '<g class="map-avatar">',
      '<circle r="9" fill="rgba(112,220,255,0.22)"/>',
      '<circle r="4" fill="#ffffff" stroke="#70dcff" stroke-width="2"/>',
      '</g>',
      '</svg>'
    );
    return out.join('');
  }

  const avatars = [];
  if (miniStage) {
    miniStage.innerHTML = markup(false);
    avatars.push(miniStage.querySelector('.map-avatar'));
  }
  if (bigStage) {
    bigStage.innerHTML = markup(true);
    avatars.push(bigStage.querySelector('.map-avatar'));
  }

  const panelOpen = () => !panel.classList.contains('hidden');
  const bigOpen = () => !overlay.classList.contains('hidden');
  const isOpen = () => panelOpen() || bigOpen();

  function moveAvatar() {
    if (!isOpen() || !getPlayer) return;
    const p = getPlayer();
    if (!p) return;
    const [x, y] = toMap(p.x, p.z);
    const t = `translate(${x.toFixed(1)} ${y.toFixed(1)})`;
    for (const a of avatars) if (a) a.setAttribute('transform', t);
  }

  function openPanel() {
    panel.classList.remove('hidden');
    panel.setAttribute('aria-hidden', 'false');
    moveAvatar();
  }

  function closePanel() {
    panel.classList.add('hidden');
    panel.setAttribute('aria-hidden', 'true');
  }

  function openBig() {
    closePanel();
    overlay.classList.remove('hidden');
    overlay.setAttribute('aria-hidden', 'false');
    moveAvatar();
    overlayClose?.focus({ preventScroll: true });
  }

  function closeBig() {
    overlay.classList.add('hidden');
    overlay.setAttribute('aria-hidden', 'true');
  }

  function toggle() {
    if (bigOpen()) return closeBig();
    // Phones get the full-screen map directly; the minimap panel is hidden.
    if (window.matchMedia?.('(max-width: 900px)').matches) return openBig();
    if (panelOpen()) return closePanel();
    openPanel();
  }

  function onKey(e) {
    if (e.target && (e.target.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(e.target.tagName))) return;
    const k = e.key.toLowerCase();
    if (k === 'r') {
      if (bigOpen()) {
        e.preventDefault();
        e.stopPropagation();
        closeBig();
      } else if (panelOpen()) {
        e.preventDefault();
        e.stopPropagation();
        closePanel();
      }
      return;
    }
    if (k === 'm') {
      e.preventDefault();
      toggle();
      return;
    }
    if (e.key === 'Escape' && isOpen()) {
      e.preventDefault();
      closeBig();
      closePanel();
    }
  }

  const onClickOpen = () => toggle();
  const onClickExpand = () => openBig();
  const onClickOverlayClose = () => closeBig();
  const onClickPanelClose = () => closePanel();
  const onClickOverlayBg = (e) => {
    if (e.target === overlay) closeBig();
  };

  openBtn?.addEventListener('click', onClickOpen);
  expandBtn?.addEventListener('click', onClickExpand);
  overlayClose?.addEventListener('click', onClickOverlayClose);
  panelClose?.addEventListener('click', onClickPanelClose);
  overlay.addEventListener('click', onClickOverlayBg);
  window.addEventListener('keydown', onKey);

  return {
    update: moveAvatar,
    isOpen,
    open: openPanel,
    openBig,
    close() {
      closeBig();
      closePanel();
    },
    dispose() {
      openBtn?.removeEventListener('click', onClickOpen);
      expandBtn?.removeEventListener('click', onClickExpand);
      overlayClose?.removeEventListener('click', onClickOverlayClose);
      panelClose?.removeEventListener('click', onClickPanelClose);
      overlay.removeEventListener('click', onClickOverlayBg);
      window.removeEventListener('keydown', onKey);
    },
  };
}
