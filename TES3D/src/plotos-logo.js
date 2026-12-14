import * as THREE from 'three';

/* One canonical brand mark for the whole 3D world. The PNG is the cropped,
   transparent version of the Plotos radar mark, so every logo — page header,
   workspace screen, hub hologram — renders the exact same artwork. */

const LOGO_URL = './assets/plotos-mark.png';

let logoPromise = null;
const createdTextures = [];

function track(texture) {
  createdTextures.push(texture);
  return texture;
}

function loadLogo() {
  if (!logoPromise) {
    logoPromise = new THREE.TextureLoader().loadAsync(LOGO_URL).catch((err) => {
      console.warn('plotos-mark.png failed to load:', err);
      return null;
    });
  }
  return logoPromise;
}

function panelTexture(img) {
  const W = 1024;
  const H = 576;
  const c = document.createElement('canvas');
  c.width = W;
  c.height = H;
  const ctx = c.getContext('2d');

  const bg = ctx.createLinearGradient(0, 0, 0, H);
  bg.addColorStop(0, '#d5e9fb');
  bg.addColorStop(1, '#f1f8ff');
  ctx.fillStyle = bg;
  ctx.fillRect(0, 0, W, H);

  ctx.strokeStyle = '#8fbfe8';
  ctx.lineWidth = 10;
  ctx.strokeRect(5, 5, W - 10, H - 10);

  const markH = 300;
  const markW = (img.width / img.height) * markH;
  ctx.drawImage(img, (W - markW) / 2, 62, markW, markH);

  ctx.fillStyle = '#141f35';
  ctx.textAlign = 'center';
  ctx.font = '700 92px Inter, system-ui, sans-serif';
  ctx.fillText('PLOTOS', W / 2, 452);
  ctx.font = '600 36px Inter, system-ui, sans-serif';
  ctx.fillText('CAPSTONE PROJECT EXHIBITION', W / 2, 512);

  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.flipY = false;
  return track(tex);
}

function iconTexture(img) {
  // glTF UVs point at the top-left origin, so keep a square canvas with the
  // mark at about the same share of the hologram as the original texture.
  const size = 1024;
  const c = document.createElement('canvas');
  c.width = c.height = size;
  const ctx = c.getContext('2d');
  const w = size * 0.8;
  const h = (img.height / img.width) * w;
  ctx.drawImage(img, (size - w) / 2, (size - h) / 2, w, h);
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 4;
  tex.flipY = false;
  return track(tex);
}

/**
 * Dispose every CanvasTexture created by this module (OPT-021). The world is
 * built once, but the assets still need an explicit teardown on full unload.
 */
export function disposePlotosLogos() {
  for (const tex of createdTextures) {
    try {
      tex.dispose();
    } catch {
      /* already disposed */
    }
  }
  createdTextures.length = 0;
  if (logoPromise) {
    logoPromise.then((tex) => tex?.dispose?.()).catch(() => {});
    logoPromise = null;
  }
}

export async function applyPlotosLogos({ workspaceRoot, hubRoot }) {
  const tex = await loadLogo();
  const img = tex?.image;
  if (!img) return;

  const panel = panelTexture(img);
  workspaceRoot?.traverse((child) => {
    if (!child.isMesh) return;
    if (!/MainScreen_display/i.test(child.name)) return;
    const mats = Array.isArray(child.material) ? child.material : [child.material];
    for (const m of mats) {
      if (!m) continue;
      m.map = panel;
      m.emissiveMap = panel;
      m.color?.set(0xffffff);
      m.emissive?.set(0xffffff);
      m.emissiveIntensity = 0.55;
      m.transparent = false;
      m.needsUpdate = true;
    }
  });

  const icon = iconTexture(img);
  hubRoot?.traverse((child) => {
    if (!child.isMesh) return;
    const mats = Array.isArray(child.material) ? child.material : [child.material];
    for (const m of mats) {
      if (!m || !/logo_radar/i.test(m.name || '')) continue;
      m.map = icon;
      m.emissiveMap = icon;
      m.color?.set(0xffffff);
      m.emissive?.set(0xffffff);
      m.emissiveIntensity = 0.9;
      m.transparent = true;
      m.alphaTest = 0.05;
      m.depthWrite = false;
      m.needsUpdate = true;
    }
  });
}
