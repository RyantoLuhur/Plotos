import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';

/* -------------------------------------------------------------------------
   Plotos Modal Frame — premium fantasy overlay
   Loads plotos_modal_frame.glb into its own transparent WebGL layer and
   adds a restrained "living" layer: soft inner-edge glow, gold shimmer,
   gem/star light, ambient lavender bloom and sparse drifting dust.
   The central aperture is never drawn over — only the border is lit.
   ------------------------------------------------------------------------- */

const FRAME_URL = './assets/plotos_modal_frame.glb';

// Clear opening of the frame (world units), from the Inner_Trim geometry.
// z = 0 is the aperture plane.
const APERTURE = {
  left: -1.06,
  right: 1.06,
  bottom: 0.29,
  top: 1.67,
};
// Outer frame bounds, used to fit the camera so the whole frame is visible.
const FRAME_HALF_W = 1.52;
const FRAME_HALF_H = 1.12;
const FRAME_CY = 1.1;
// Fraction of the stage the frame fills (slightly inside the edges).
const FRAME_FILL = 0.97;

function makeGlowTexture() {
  const size = 128;
  const c = document.createElement('canvas');
  c.width = c.height = size;
  const ctx = c.getContext('2d');
  const g = ctx.createRadialGradient(size / 2, size / 2, 0, size / 2, size / 2, size / 2);
  g.addColorStop(0, 'rgba(255,255,255,1)');
  g.addColorStop(0.18, 'rgba(255,255,255,0.72)');
  g.addColorStop(0.45, 'rgba(255,255,255,0.20)');
  g.addColorStop(1, 'rgba(255,255,255,0)');
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, size, size);
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

export function createModalFrame({ trigger, canOpen, isScreenHit } = {}) {
  const overlay = document.createElement('div');
  overlay.className = 'modal-overlay';
  overlay.setAttribute('aria-hidden', 'true');
  overlay.innerHTML = `
    <div class="modal-backdrop" data-close></div>
    <div class="modal-stage" role="dialog" aria-modal="true" aria-label="Fantasy frame">
      <canvas class="modal-canvas"></canvas>
      <button type="button" class="modal-close" data-modal-close aria-label="Close dialog">
        <span aria-hidden="true">&times;</span>
      </button>
      <div class="modal-content">
        <div class="modal-webapp">
          <div class="modal-webapp-bar">
            <span class="modal-webapp-dot"></span>
            <span class="modal-webapp-dot"></span>
            <span class="modal-webapp-dot"></span>
            <span class="modal-webapp-title">Plotos</span>
          </div>
          <div class="modal-webapp-body"></div>
        </div>
      </div>
    </div>
  `;
  document.body.appendChild(overlay);

  const stage = overlay.querySelector('.modal-stage');
  const canvas = overlay.querySelector('.modal-canvas');
  const body = overlay.querySelector('.modal-webapp-body');

  // One persistent iframe per building, created lazily on first open and never
  // removed while another building is shown. Hidden frames keep running, so an
  // Explore stream or a Hub intake survives switching buildings or closing.
  const frames = new Map();

  // Each building opens its own Plotos page inside the frame. Standalone TES3D
  // leaves the frame blank rather than loading the 3D page again.
  function pageSrc(pageUrl) {
    if (window.parent === window) return 'about:blank';
    return pageUrl || '/';
  }

  // Hub resumes across its own steps (/confirm, /jobs, ...). Those belong to the
  // same building session, so they share one frame and the map never grows past
  // the four buildings. ponytail: canonical key, split per step only if Hub ever
  // needs two parallel sessions.
  const HUB_PATHS = ['/upload', '/live', '/confirm', '/jobs', '/gaps', '/roadmap'];
  function frameKey(src) {
    let path = '';
    try {
      path = new URL(src, window.location.href).pathname || '/';
    } catch {
      path = src;
    }
    return HUB_PATHS.includes(path) ? '/upload' : path;
  }

  function onPageKeyDown(e) {
    if (e.key === 'Escape') close();
  }

  // True while the frame has work in flight. Re-navigating it would abort the
  // stream, so the drift fix below leaves it alone. Same-origin, so both the
  // shared inbox and the page's own busy markers are readable.
  function frameBusy(frame, key) {
    if (!frame) return false;
    try {
      const portal = key === '/explore' ? 'explore' : key === '/upload' ? 'hub' : '';
      if (portal) {
        const stored = JSON.parse(sessionStorage.getItem('plotos:inbox:v1') ?? '[]');
        if (
          Array.isArray(stored) &&
          stored.some((item) => item && item.portal === portal && item.status === 'running')
        ) {
          return true;
        }
      }
      if (frame.contentWindow?.document?.querySelector('[aria-busy="true"]')) return true;
    } catch {
      // Cross-origin or blocked: assume idle so the building can recover.
    }
    return false;
  }

  function createFrame(key, src) {
    const frame = document.createElement('iframe');
    frame.className = 'modal-webapp-frame';
    frame.title = 'Plotos website';
    frame.setAttribute('referrerpolicy', 'same-origin');
    frame.dataset.src = src;
    frame.addEventListener('load', () => {
      try {
        frame.contentWindow?.addEventListener('keydown', onPageKeyDown);
      } catch {
        // Cross-origin page: the close button still works.
      }
    });
    body.appendChild(frame);
    frame.src = src;
    frames.set(key, frame);
    return frame;
  }

  // --- Renderer / scene -------------------------------------------------
  const renderer = new THREE.WebGLRenderer({
    canvas,
    antialias: true,
    alpha: true,
    powerPreference: 'high-performance',
  });
  renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
  renderer.setClearColor(0x000000, 0);
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 0.92;
  renderer.outputColorSpace = THREE.SRGBColorSpace;

  const scene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera(28, 1, 0.1, 60);

  const pmrem = new THREE.PMREMGenerator(renderer);
  scene.environment = pmrem.fromScene(new RoomEnvironment(), 0.04).texture;
  scene.environmentIntensity = 0.36;

  // --- Lighting: premium, calm, lavender + champagne --------------------
  scene.add(new THREE.AmbientLight(0xc9b8ff, 0.42));

  const keyLight = new THREE.DirectionalLight(0xfff2dd, 1.25);
  keyLight.position.set(3.4, 4.6, 5.2);
  scene.add(keyLight);

  const fillLight = new THREE.DirectionalLight(0xd6c6ff, 0.6);
  fillLight.position.set(-4.2, 1.6, 3.8);
  scene.add(fillLight);

  const rimLight = new THREE.DirectionalLight(0xffe3b0, 0.7);
  rimLight.position.set(-0.5, 2.6, -5.5);
  scene.add(rimLight);

  const gemLight = new THREE.PointLight(0x9b6bff, 0, 2.6, 2);
  gemLight.position.set(0, 0.16, 0.5);
  scene.add(gemLight);

  const starLight = new THREE.PointLight(0xffd489, 0, 3.2, 2);
  starLight.position.set(0, 2.02, 0.5);
  scene.add(starLight);

  // --- Sprite glows -----------------------------------------------------
  const glowTex = makeGlowTexture();

  function makeSprite(color, scale) {
    const mat = new THREE.SpriteMaterial({
      map: glowTex,
      color,
      transparent: true,
      opacity: 0,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    });
    const sprite = new THREE.Sprite(mat);
    sprite.scale.set(scale, scale, 1);
    return sprite;
  }

  const gemGlow = makeSprite(0x9d72ff, 0.62);
  gemGlow.position.set(0, 0.15, 0.44);
  scene.add(gemGlow);

  const starGlow = makeSprite(0xffd489, 0.78);
  starGlow.position.set(0, 2.01, 0.5);
  scene.add(starGlow);

  // --- Soft inner-edge glow (rect ring shader, additive) ----------------
  const edgeGlowMat = new THREE.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    uniforms: {
      uTime: { value: 0 },
      uOpacity: { value: 0 },
      uHalf: { value: new THREE.Vector2(1.1, 0.735) },
    },
    vertexShader: /* glsl */ `
      varying vec2 vUv;
      void main() {
        vUv = uv;
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
      }
    `,
    fragmentShader: /* glsl */ `
      uniform float uTime;
      uniform float uOpacity;
      uniform vec2 uHalf;
      varying vec2 vUv;

      void main() {
        vec2 p = (vUv - 0.5) * vec2(3.6, 2.8);
        vec2 q = p - vec2(0.0, -0.12);
        // signed distance to the rectangular aperture, softly rounded
        vec2 d2 = abs(q) - uHalf + 0.045;
        float dist = length(max(d2, 0.0)) - 0.045;
        float band = exp(-abs(dist) * 15.0);
        // suppress the far outside so the glow hugs the inner trim
        band *= smoothstep(0.42, 0.12, abs(dist));
        float breathe = 0.72 + 0.28 * sin(uTime * 0.75 + p.y * 2.4 + p.x * 1.7);
        vec3 warm = vec3(1.0, 0.95, 0.86);
        vec3 lav = vec3(0.80, 0.74, 1.0);
        vec3 col = mix(warm, lav, smoothstep(-1.0, 1.0, sin(uTime * 0.35 + p.x * 0.9)));
        gl_FragColor = vec4(col, band * breathe * uOpacity * 0.34);
      }
    `,
  });
  const edgeGlow = new THREE.Mesh(new THREE.PlaneGeometry(3.6, 2.8), edgeGlowMat);
  edgeGlow.position.set(0, 1.1, 0.42);
  scene.add(edgeGlow);

  // --- Sparse drifting dust around the border ---------------------------
  const DUST_COUNT = 46;
  const positions = new Float32Array(DUST_COUNT * 3);
  const seeds = new Float32Array(DUST_COUNT);
  const speeds = new Float32Array(DUST_COUNT);
  const hues = new Float32Array(DUST_COUNT);
  for (let i = 0; i < DUST_COUNT; i++) {
    let x = 0;
    let y = 0;
    let guard = 0;
    do {
      x = (Math.random() * 2 - 1) * 1.72;
      y = -0.08 + Math.random() * 2.35;
      guard++;
    } while (Math.abs(x) < 1.2 && y > 0.16 && y < 1.82 && guard < 20);
    positions[i * 3 + 0] = x;
    positions[i * 3 + 1] = y;
    positions[i * 3 + 2] = 0.28 + Math.random() * 0.3;
    seeds[i] = Math.random();
    speeds[i] = 0.5 + Math.random() * 0.9;
    hues[i] = Math.random();
  }
  const dustGeo = new THREE.BufferGeometry();
  dustGeo.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  dustGeo.setAttribute('aSeed', new THREE.BufferAttribute(seeds, 1));
  dustGeo.setAttribute('aSpeed', new THREE.BufferAttribute(speeds, 1));
  dustGeo.setAttribute('aHue', new THREE.BufferAttribute(hues, 1));

  const dustMat = new THREE.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    uniforms: {
      uTime: { value: 0 },
      uOpacity: { value: 0 },
      uPixelRatio: { value: Math.min(window.devicePixelRatio || 1, 2) },
    },
    vertexShader: /* glsl */ `
      attribute float aSeed;
      attribute float aSpeed;
      attribute float aHue;
      uniform float uTime;
      uniform float uPixelRatio;
      varying float vAlpha;
      varying float vHue;

      void main() {
        vec3 p = position;
        p.x += sin(uTime * 0.18 * aSpeed + aSeed * 6.283) * 0.055;
        p.y += cos(uTime * 0.14 * aSpeed + aSeed * 6.283) * 0.07;
        p.z += sin(uTime * 0.1 * aSpeed + aSeed * 9.0) * 0.04;
        vec4 mv = modelViewMatrix * vec4(p, 1.0);
        gl_Position = projectionMatrix * mv;
        gl_PointSize = (2.2 + 2.6 * fract(aSeed * 7.31)) * uPixelRatio * (5.2 / max(-mv.z, 0.5));
        vAlpha = 0.35 + 0.65 * (0.5 + 0.5 * sin(uTime * 0.55 * aSpeed + aSeed * 12.0));
        vHue = aHue;
      }
    `,
    fragmentShader: /* glsl */ `
      uniform float uOpacity;
      varying float vAlpha;
      varying float vHue;

      void main() {
        float d = length(gl_PointCoord - vec2(0.5));
        float a = smoothstep(0.5, 0.02, d);
        vec3 warm = vec3(1.0, 0.93, 0.76);
        vec3 lav = vec3(0.82, 0.77, 1.0);
        vec3 col = mix(warm, lav, step(0.55, vHue));
        gl_FragColor = vec4(col, a * vAlpha * uOpacity * 0.42);
      }
    `,
  });
  const dust = new THREE.Points(dustGeo, dustMat);
  scene.add(dust);

  // --- Load + dress the GLB ---------------------------------------------
  const frameGroup = new THREE.Group();
  scene.add(frameGroup);

  const shimmerTime = { value: 0 };
  const goldMats = [];
  const gemMats = [];
  let frameReady = false;

  function attachGoldShimmer(mat, strength) {
    mat.onBeforeCompile = (shader) => {
      shader.uniforms.uShimmerTime = shimmerTime;
      shader.vertexShader =
        'varying vec3 vShimPos;\n' +
        shader.vertexShader.replace(
          '#include <begin_vertex>',
          '#include <begin_vertex>\n  vShimPos = position;'
        );
      shader.fragmentShader =
        'varying vec3 vShimPos;\nuniform float uShimmerTime;\n' +
        shader.fragmentShader.replace(
          '#include <emissivemap_fragment>',
          `#include <emissivemap_fragment>
           float shim = sin(vShimPos.y * 2.7 + vShimPos.x * 1.15 - uShimmerTime * 0.8);
           shim = smoothstep(0.90, 0.998, shim);
           totalEmissiveRadiance += vec3(1.0, 0.82, 0.44) * shim * ${strength.toFixed(3)};`
        );
    };
    mat.customProgramCacheKey = () => `modalGoldShimmer${strength}`;
  }

  new GLTFLoader().load(
    FRAME_URL,
    (gltf) => {
      const root = gltf.scene;
      root.traverse((child) => {
        if (!child.isMesh) return;
        child.castShadow = false;
        child.receiveShadow = false;

        const source = child.material;
        const mat = source.clone();
        const name = source.name || '';
        mat.envMapIntensity = 1.15;

        if (name === 'M_Gold') {
          mat.metalness = 0.92;
          mat.roughness = 0.3;
          mat.emissive = new THREE.Color(0xffb75a);
          mat.emissiveIntensity = 0.05;
          attachGoldShimmer(mat, 0.32);
          goldMats.push(mat);
        } else if (name === 'M_GlowGold') {
          mat.metalness = 0.6;
          mat.roughness = 0.26;
          mat.emissive = new THREE.Color(0xffc46b);
          mat.emissiveIntensity = 0.42;
          attachGoldShimmer(mat, 0.28);
          goldMats.push(mat);
        } else if (name === 'M_Gem') {
          mat.roughness = 0.12;
          mat.metalness = 0.18;
          mat.emissive = new THREE.Color(0x8a5cff);
          mat.emissiveIntensity = 1.15;
          mat.transparent = true;
          mat.opacity = 0.96;
          gemMats.push(mat);
        } else if (name === 'M_Lavender' || name === 'M_LavenderLight') {
          mat.emissive = new THREE.Color(0x8f7dff);
          mat.emissiveIntensity = 0.06;
        } else if (name === 'M_Ivory') {
          mat.emissive = new THREE.Color(0xc7b6ff);
          mat.emissiveIntensity = 0.035;
        }

        child.material = mat;
      });

      frameGroup.add(root);
      frameReady = true;
      resize();
      // Warm up shader programs and the first draw while the overlay is hidden
      // so the opening animation stays smooth instead of hitching.
      renderer.compile(scene, camera);
      renderer.render(scene, camera);
    },
    undefined,
    (err) => {
      console.warn('plotos_modal_frame.glb failed to load:', err);
    }
  );

  // --- Layout / responsive fit ------------------------------------------
  const content = overlay.querySelector('.modal-content');

  function projectToStage(x, y, z) {
    const v = new THREE.Vector3(x, y, z).project(camera);
    return {
      x: (v.x * 0.5 + 0.5) * stage.clientWidth,
      y: (-v.y * 0.5 + 0.5) * stage.clientHeight,
    };
  }

  // Pin the HTML page exactly onto the frame's aperture so it never covers
  // the columns, and grows/shrinks with the frame.
  function layoutContent() {
    if (!content) return;
    const bl = projectToStage(APERTURE.left, APERTURE.bottom, 0);
    const tr = projectToStage(APERTURE.right, APERTURE.top, 0);
    content.style.left = `${bl.x}px`;
    content.style.top = `${tr.y}px`;
    content.style.width = `${Math.max(tr.x - bl.x, 1)}px`;
    content.style.height = `${Math.max(bl.y - tr.y, 1)}px`;
  }

  function resize() {
    const w = Math.max(stage.clientWidth, 1);
    const h = Math.max(stage.clientHeight, 1);
    renderer.setSize(w, h, false);
    camera.aspect = w / h;

    // Fit the whole frame to the stage, as large as it can be without
    // clipping the finials.
    const vFov = THREE.MathUtils.degToRad(camera.fov);
    const tanHalf = Math.tan(vFov * 0.5);
    const fitH = FRAME_HALF_H / (tanHalf * FRAME_FILL);
    const fitW = FRAME_HALF_W / (tanHalf * camera.aspect * FRAME_FILL);
    const dist = Math.max(fitH, fitW) + 0.04;
    camera.position.set(0, FRAME_CY, dist);
    camera.lookAt(0, FRAME_CY, 0);
    camera.updateProjectionMatrix();

    layoutContent();
  }

  const ro = new ResizeObserver(resize);
  ro.observe(stage);
  resize();

  // --- Open / close state ------------------------------------------------
  let isOpen = false;
  let presence = 0;
  let target = 0;
  let closeTimer = 0;
  let lastTime = 0;
  let elapsed = 0;
  let running = true;
  let rafId = 0;

  function setOpen(open) {
    isOpen = open;
    target = open ? 1 : 0;
    // OPT-016: the render loop sleeps while the modal is closed; opening it
    // wakes the loop so we never tick a hidden WebGL scene at 60fps forever.
    if (open) scheduleTick();

    if (open) {
      clearTimeout(closeTimer);
      overlay.classList.add('is-visible');
      // force reflow so the CSS entrance transition always plays
      void overlay.offsetWidth;
      overlay.classList.add('is-open');
      overlay.setAttribute('aria-hidden', 'false');
      if (document.pointerLockElement) document.exitPointerLock?.();
    } else {
      overlay.classList.remove('is-open');
      overlay.setAttribute('aria-hidden', 'true');
      clearTimeout(closeTimer);
      closeTimer = setTimeout(() => {
        if (!isOpen) overlay.classList.remove('is-visible');
      }, 720);
    }
  }

  function open(pageUrl) {
    const src = pageSrc(pageUrl);

    let targetPath = '';
    try {
      targetPath = new URL(src, window.location.href).pathname;
    } catch {
      targetPath = '';
    }

    const key = frameKey(src);
    let frame = frames.get(key);
    const created = !frame;
    if (!frame) frame = createFrame(key, src);

    // Only the opened building is visible; the rest keep running hidden.
    frames.forEach((candidate, frameId) =>
      candidate.classList.toggle('is-active', frameId === key)
    );

    // The embedded app has its own Back/Home links. If a visitor follows one,
    // the iframe stays on that page even after the modal closes. Re-navigate to
    // the building's page instead of reusing the drifted frame — but only when
    // that frame is idle, otherwise a running stream would be torn down.
    let currentPath = '';
    try {
      currentPath = frame.contentWindow?.location?.pathname || '';
    } catch {
      currentPath = '';
    }
    const drifted = Boolean(targetPath) && Boolean(currentPath) && currentPath !== targetPath;
    if (!created && (frame.dataset.src !== src || drifted) && !frameBusy(frame, key)) {
      frame.dataset.src = src;
      frame.src = src;
    }
    setOpen(true);
  }

  function close() {
    // Hide the overlay only; persistent iframes keep their state and streams.
    setOpen(false);
  }

  // --- Input -------------------------------------------------------------
  let downPoint = null;

  function onTriggerPointerDown(e) {
    downPoint = { x: e.clientX, y: e.clientY, t: performance.now() };
  }

  function onTriggerClick(e) {
    if (document.pointerLockElement) return; // exploring in first person
    if (canOpen && !canOpen()) return;
    if (downPoint) {
      const moved = Math.hypot(e.clientX - downPoint.x, e.clientY - downPoint.y);
      const held = performance.now() - downPoint.t;
      if (moved > 7 || held > 700) return; // it was an orbit drag, not a click
    }
    // Only the in-world hologram screens open the modal.
    if (isScreenHit && !isScreenHit(e)) return;
    open();
  }

  if (trigger) {
    trigger.addEventListener('pointerdown', onTriggerPointerDown);
    trigger.addEventListener('click', onTriggerClick);
  }

  overlay.querySelector('[data-close]').addEventListener('click', close);
  overlay.querySelector('[data-modal-close]').addEventListener('click', close);
  stage.addEventListener('click', (e) => e.stopPropagation());

  window.addEventListener('keydown', (e) => {
    if (!isOpen) return;
    // Escape still works as a keyboard fallback; the on-screen X is the
    // primary way to quit (opened with the proximity "Press T" prompt).
    if (e.key === 'Escape') close();
  });

  // The embedded page's own "Back" button asks the world to close the modal.
  window.addEventListener('message', (e) => {
    if (e.data?.type !== 'plotos:close-modal') return;
    const fromChild = Array.from(frames.values()).some((f) => f.contentWindow === e.source);
    if (!fromChild) return;
    close();
  });

  // --- Animation loop ----------------------------------------------------
  function scheduleTick() {
    if (!running || rafId) return;
    rafId = requestAnimationFrame(tick);
  }

  function tick(now) {
    rafId = 0;
    if (!running) return;

    const t = now * 0.001;
    const dt = lastTime ? Math.min(t - lastTime, 0.05) : 0.016;
    lastTime = t;
    elapsed += dt;

    // Smooth presence eases both entrance and exit.
    const k = 1 - Math.pow(0.0016, dt);
    presence += (target - presence) * k;
    if (Math.abs(presence - target) < 0.002) presence = target;

    if (!isOpen && presence <= 0.001) return;

    // Keep the frame fixed so the HTML aperture stays perfectly aligned.
    // The entrance motion is handled by the stage's CSS transform instead.
    frameGroup.scale.setScalar(1);
    frameGroup.rotation.y = 0;
    frameGroup.position.y = 0;

    shimmerTime.value = elapsed;
    edgeGlowMat.uniforms.uTime.value = elapsed;
    edgeGlowMat.uniforms.uOpacity.value = presence;
    dustMat.uniforms.uTime.value = elapsed;
    dustMat.uniforms.uOpacity.value = presence;
    dustMat.uniforms.uPixelRatio.value = Math.min(window.devicePixelRatio || 1, 2);

    // Gentle breathing glow on gold accents + gemstone + central star.
    gemLight.intensity = presence * (0.5 + 0.16 * Math.sin(elapsed * 1.0));
    starLight.intensity = presence * (0.4 + 0.16 * Math.sin(elapsed * 0.6 + 1.2));
    gemGlow.material.opacity = presence * (0.24 + 0.08 * Math.sin(elapsed * 1.0));
    starGlow.material.opacity = presence * (0.2 + 0.08 * Math.sin(elapsed * 0.6 + 1.2));
    gemMats.forEach((m) => {
      m.emissiveIntensity = 1.0 + 0.3 * Math.sin(elapsed * 1.0);
    });
    goldMats.forEach((m, i) => {
      // M_GlowGold keeps a stronger constant warmth; M_Gold stays quiet.
      m.emissiveIntensity = (i % 2 === 0 ? 0.045 : 0.38) + 0.03 * Math.sin(elapsed * 0.7 + i);
    });

    if (frameReady) renderer.render(scene, camera);

    // Keep ticking only while the modal is open or still fading out.
    scheduleTick();
  }

  scheduleTick();

  return {
    open,
    close,
    isOpen() {
      return isOpen;
    },
    get element() {
      return overlay;
    },
    dispose() {
      running = false;
      ro.disconnect();
      if (trigger) {
        trigger.removeEventListener('pointerdown', onTriggerPointerDown);
        trigger.removeEventListener('click', onTriggerClick);
      }
      renderer.dispose();
      glowTex.dispose();
      dustGeo.dispose();
      dustMat.dispose();
      edgeGlowMat.dispose();
      pmrem.dispose();
      frames.forEach((frame) => frame.remove());
      frames.clear();
      overlay.remove();
    },
  };
}
