import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';

/* =====================================================================
   PLOTOS — Celestial Logo at the spawn sanctuary
   ---------------------------------------------------------------------
   Loads the approved plotos_logo_celestial.glb, lifts its materials with
   controlled pearl / lavender / icy / champagne values, floats it above the
   central star, and adds only lightweight shader details (halo breathing,
   energy ring, soft light column). Geometry and silhouette are untouched.

   Everything is one group + one small FX root. No per-frame allocations,
   no extra real-time lights, no post-processing.
   ===================================================================== */

const LOGO_URL = './assets/plotos_logo_celestial.glb';
const TAU = Math.PI * 2;

// The avatar is ~0.9 units tall, so the mark sits high enough to stay clear of
// the character while reading clearly from the default spawn camera.
const LOGO_SCALE = 0.42;       // 6.31 native width → ≈2.65 units
const LOGO_LIFT = 2.7;         // centre well above the avatar's head
const FLOAT_AMPLITUDE = 0.05;  // 5 cm
const FLOAT_PERIOD = 6;        // seconds
const RING_PERIOD = 45;        // seconds per orbit
const ENERGY_RADIUS = 2.2;

const PRESETS = {
  high: {
    halo: 1.0,
    sparkle: 1.0,
    stardust: 1.0,
    shards: 1.0,
    energy: 1.0,
    beam: 1.0,
    twinkle: true,
  },
  medium: {
    halo: 0.85,
    sparkle: 0.55,
    stardust: 0.6,
    shards: 0.6,
    energy: 0.65,
    beam: 0.75,
    twinkle: true,
  },
  low: {
    halo: 0.7,
    sparkle: 0,
    stardust: 0,
    shards: 0,
    energy: 0,
    beam: 0,
    twinkle: false,
  },
};

const reducedMotionQuery = typeof window !== 'undefined' && window.matchMedia
  ? window.matchMedia('(prefers-reduced-motion: reduce)')
  : null;

/* A tiny fake environment so the pearl and gold metals catch a controlled
   reflection without a PMREM / cube-camera pass. Equirectangular maps are
   converted by the renderer on demand and shared by every logo material. */
function makeEnvMap() {
  const c = document.createElement('canvas');
  c.width = 64;
  c.height = 32;
  const ctx = c.getContext('2d');
  const g = ctx.createLinearGradient(0, 0, 0, 32);
  g.addColorStop(0, '#17142e');
  g.addColorStop(0.42, '#93b6ff');
  g.addColorStop(0.55, '#fff1d4');
  g.addColorStop(0.72, '#b9a8ee');
  g.addColorStop(1, '#3a3060');
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, 64, 32);

  const warm = ctx.createRadialGradient(47, 13, 0, 47, 13, 17);
  warm.addColorStop(0, 'rgba(255,238,196,0.95)');
  warm.addColorStop(1, 'rgba(255,238,196,0)');
  ctx.fillStyle = warm;
  ctx.fillRect(0, 0, 64, 32);

  const tex = new THREE.CanvasTexture(c);
  tex.mapping = THREE.EquirectangularReflectionMapping;
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

function tuneStandard(mat, envMap, { roughness, metalness, emissive, intensity, envIntensity }) {
  if (!mat || !mat.isMeshStandardMaterial) return;
  mat.envMap = envMap;
  mat.envMapIntensity = envIntensity;
  mat.roughness = roughness;
  mat.metalness = metalness;
  mat.emissive.setHex(emissive);
  mat.emissiveIntensity = intensity;
  mat.needsUpdate = true;
}

/* Soft radial backdrop that separates the pearl wordmark from whatever sits
   behind it (the academy facade at spawn). One quad, normal blending, no glow
   surface: the centre is a deep violet wash that fades to nothing. */
function makeBackdropTexture() {
  const size = 128;
  const c = document.createElement('canvas');
  c.width = c.height = size;
  const ctx = c.getContext('2d');
  const g = ctx.createRadialGradient(size / 2, size / 2, 0, size / 2, size / 2, size / 2);
  g.addColorStop(0, 'rgba(32, 22, 68, 0.62)');
  g.addColorStop(0.45, 'rgba(36, 26, 76, 0.4)');
  g.addColorStop(0.78, 'rgba(42, 32, 86, 0.12)');
  g.addColorStop(1, 'rgba(42, 32, 86, 0)');
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, size, size);
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

function makeEnergyRing(radius) {
  const geo = new THREE.RingGeometry(radius - 0.07, radius + 0.005, 72, 1);
  const mat = new THREE.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    side: THREE.DoubleSide,
    blending: THREE.AdditiveBlending,
    uniforms: {
      uTime: { value: 0 },
      uIntensity: { value: 1 },
      uLavender: { value: new THREE.Color(0xc9b0ff) },
      uCyan: { value: new THREE.Color(0x9fe8ff) },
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
      uniform float uIntensity;
      uniform vec3 uLavender;
      uniform vec3 uCyan;
      varying vec2 vUv;

      void main() {
        float ang = atan(vUv.y - 0.5, vUv.x - 0.5);
        float drift = 0.5 + 0.5 * sin(ang * 2.0 - uTime * 0.55);
        float sparkle = pow(drift, 6.0);
        float breathe = 0.72 + 0.28 * sin(uTime * 0.42);
        vec3 col = mix(uCyan, uLavender, drift);
        gl_FragColor = vec4(col, (0.1 + sparkle * 0.5) * breathe * uIntensity);
      }
    `,
  });
  const mesh = new THREE.Mesh(geo, mat);
  mesh.rotation.x = -Math.PI / 2;
  mesh.renderOrder = 5;
  return mesh;
}

function makeLightColumn(height) {
  const geo = new THREE.CylinderGeometry(0.05, 0.05, height, 8, 1, true);
  const mat = new THREE.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    side: THREE.DoubleSide,
    blending: THREE.AdditiveBlending,
    uniforms: {
      uTime: { value: 0 },
      uOpacity: { value: 0.07 },
      uTint: { value: new THREE.Color(0xc9c2ff) },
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
      uniform vec3 uTint;
      varying vec2 vUv;
      void main() {
        float rise = 1.0 - vUv.y;
        float gradient = smoothstep(0.0, 0.28, rise) * (1.0 - smoothstep(0.62, 1.0, rise));
        float shimmer = 0.82 + 0.18 * sin(vUv.y * 18.0 - uTime * 0.9);
        gl_FragColor = vec4(uTint, gradient * shimmer * uOpacity);
      }
    `,
  });
  const mesh = new THREE.Mesh(geo, mat);
  mesh.renderOrder = 4;
  return mesh;
}

export function createCelestialLogo({
  scene,
  camera,
  deckY = 2.35,
  centerX = 0,
  centerZ = 0,
  quality = 'high',
  getNight = () => 0,
}) {
  const group = new THREE.Group();
  group.name = 'PlotosCelestialLogo';
  group.position.set(centerX, deckY + LOGO_LIFT, centerZ);
  group.scale.setScalar(LOGO_SCALE);
  scene.add(group);

  // Portrait screens see a much narrower horizontal FOV. Fit the mark to the
  // viewport so the wordmark stays whole and readable instead of cropping.
  let appliedScale = LOGO_SCALE;
  function fitScale() {
    const aspect = camera.aspect || 1;
    const fit = Math.min(1, Math.max(0.68, 0.45 + aspect * 0.38));
    const next = LOGO_SCALE * fit;
    if (next !== appliedScale) {
      appliedScale = next;
      group.scale.setScalar(next);
    }
  }
  fitScale();

  const fx = new THREE.Group();
  fx.name = 'PlotosCelestialLogoFx';
  scene.add(fx);

  const envMap = makeEnvMap();
  const backdropTex = makeBackdropTexture();
  const backdropMat = new THREE.MeshBasicMaterial({
    map: backdropTex,
    transparent: true,
    depthWrite: false,
    opacity: 0.82,
  });
  const backdrop = new THREE.Mesh(new THREE.PlaneGeometry(10, 5.4), backdropMat);
  backdrop.position.z = -1.6;
  backdrop.renderOrder = -1;
  group.add(backdrop);

  const energyRing = makeEnergyRing(ENERGY_RADIUS);
  energyRing.position.set(centerX, deckY + 0.032, centerZ);
  fx.add(energyRing);

  const columnHeight = LOGO_LIFT - 0.25;
  const lightColumn = makeLightColumn(columnHeight);
  lightColumn.position.set(centerX, deckY + columnHeight * 0.5, centerZ - 0.45);
  fx.add(lightColumn);

  let presetName = PRESETS[quality] ? quality : 'high';
  let preset = PRESETS[presetName];
  let disposed = false;
  let ready = false;
  let localTime = 0;
  let yaw = 0;
  let targetYaw = 0;

  const state = {
    ring: null,
    crystals: null,
    shards: null,
    halo: null,
    stars: null,
    sparkles: null,
    stardust: null,
    starMats: [],
    crystalMats: [],
    haloMats: [],
    sparkleMats: [],
    stardustMats: [],
    starBase: 1.15,
    crystalBase: 0.7,
    haloBase: 0.3,
    sparkleBase: 0.95,
  };

  const ownedMaterials = [];

  function collectMaterials(object) {
    if (!object) return [];
    const out = [];
    object.traverse((child) => {
      if (!child.isMesh || !child.material) return;
      const list = Array.isArray(child.material) ? child.material : [child.material];
      for (let i = 0; i < list.length; i++) {
        if (list[i]) out.push(list[i]);
      }
    });
    return out;
  }

  function enhance(model) {
    // Walk every mesh: the wordmark is a multi-primitive node, so material
    // refinement is driven by authored material names rather than node names.
    // Clones isolate the twinkle of decorative meshes from the stars they
    // originally shared a material with.
    model.traverse((child) => {
      if (!child.isMesh) return;
      const mats = Array.isArray(child.material) ? child.material : [child.material];
      const isSparkle = /Sparkles/i.test(child.name || '');
      const isShard = /Shards/i.test(child.name || '');
      const next = mats.map((mat) => {
        if (!mat) return mat;
        const m = mat.clone();
        ownedMaterials.push(m);
        const name = `${mat.name || ''}`;

        if (/Letter_Face/i.test(name)) {
          tuneStandard(m, envMap, {
            roughness: 0.22, metalness: 0.12, emissive: 0xa08cff, intensity: 0.3, envIntensity: 0.8,
          });
        } else if (/Letter_Side/i.test(name)) {
          tuneStandard(m, envMap, {
            roughness: 0.42, metalness: 0.18, emissive: 0x7d6bc4, intensity: 0.18, envIntensity: 0.55,
          });
        } else if (/Orbit/i.test(name)) {
          tuneStandard(m, envMap, {
            roughness: 0.24, metalness: 0.88, emissive: 0xc9a15a, intensity: 0.16, envIntensity: 1.25,
          });
        } else if (/Stars/i.test(name)) {
          tuneStandard(m, envMap, {
            roughness: 0.28, metalness: 0.18,
            emissive: isSparkle ? 0xffe9c6 : 0xffe3b8,
            intensity: isSparkle ? 0.95 : 1.15,
            envIntensity: 0.8,
          });
          if (isSparkle) state.sparkleBase = m.emissiveIntensity;
          else state.starBase = m.emissiveIntensity;
        } else if (/Crystals/i.test(name)) {
          tuneStandard(m, envMap, {
            roughness: isShard ? 0.2 : 0.16, metalness: 0.22,
            emissive: isShard ? 0x8fd0ff : 0x86c8ff,
            intensity: isShard ? 0.5 : 0.7,
            envIntensity: isShard ? 0.8 : 0.95,
          });
          if (!isShard) state.crystalBase = m.emissiveIntensity;
        } else if (/Halo/i.test(name)) {
          if (m.isMeshBasicMaterial) {
            m.color.setHex(0xbfd4ff);
            m.transparent = true;
            m.depthWrite = false;
            m.side = THREE.DoubleSide;
            m.blending = THREE.AdditiveBlending;
            m.opacity = state.haloBase;
            m.needsUpdate = true;
          }
        } else if (/Stardust/i.test(name)) {
          if (m.isMeshBasicMaterial) {
            m.transparent = true;
            m.depthWrite = false;
            m.blending = THREE.AdditiveBlending;
            m.color.setHex(0xdcebff);
            m.opacity = 0.7;
            m.needsUpdate = true;
          }
        }
        return m;
      });
      child.material = Array.isArray(child.material) ? next : next[0];
    });

    state.ring = model.getObjectByName('OrbitRing');
    state.crystals = model.getObjectByName('Crystals');
    state.shards = model.getObjectByName('Shards_Small');
    state.halo = model.getObjectByName('Halo');
    state.stars = model.getObjectByName('Stars');
    state.sparkles = model.getObjectByName('Sparkles_Small');
    state.stardust = model.getObjectByName('Stardust');

    // Cache the material lists once so the frame loop allocates nothing.
    state.starMats = collectMaterials(state.stars);
    state.crystalMats = collectMaterials(state.crystals);
    state.haloMats = collectMaterials(state.halo);
    state.sparkleMats = collectMaterials(state.sparkles);
    state.stardustMats = collectMaterials(state.stardust);
  }

  const loader = new GLTFLoader();
  loader.load(
    LOGO_URL,
    (gltf) => {
      if (disposed) {
        gltf.scene.traverse((child) => {
          if (!child.isMesh) return;
          child.geometry?.dispose();
          const mats = Array.isArray(child.material) ? child.material : [child.material];
          for (let i = 0; i < mats.length; i++) mats[i]?.dispose();
        });
        return;
      }
      const model = gltf.scene;
      model.name = 'PlotosCelestialLogoModel';
      enhance(model);
      group.add(model);
      ready = true;
      lastPerf = typeof performance !== 'undefined' ? performance.now() : 0;
      applyPreset(presetName);
    },
    undefined,
    (err) => {
      console.warn('plotos_logo_celestial.glb failed to load:', err);
    }
  );

  function applyPreset(name) {
    if (!PRESETS[name]) return;
    presetName = name;
    preset = PRESETS[name];

    if (state.halo) state.halo.visible = preset.halo > 0;
    if (state.sparkles) state.sparkles.visible = preset.sparkle > 0;
    if (state.stardust) state.stardust.visible = preset.stardust > 0;
    if (state.shards) state.shards.visible = preset.shards > 0;
    energyRing.visible = preset.energy > 0;
    lightColumn.visible = preset.beam > 0;

    for (let i = 0; i < state.sparkleMats.length; i++) {
      state.sparkleMats[i].opacity = preset.sparkle;
    }
    for (let i = 0; i < state.stardustMats.length; i++) {
      state.stardustMats[i].opacity = 0.7 * preset.stardust;
    }
  }

  let perfAccum = 0;
  let perfFrames = 0;
  let strikes = 0;
  let lastPerf = typeof performance !== 'undefined' ? performance.now() : 0;

  function update(time, dt) {
    if (!ready || disposed) return;
    fitScale();
    const delta = Math.min(dt || 0.016, 0.05);
    localTime += delta;

    const reduce = reducedMotionQuery?.matches ?? false;
    const night = Math.min(1, Math.max(0, getNight()));

    // Main wordmark: 6-second sine float. Reduced motion keeps it parked.
    const floatY = reduce ? 0 : Math.sin((localTime / FLOAT_PERIOD) * TAU) * FLOAT_AMPLITUDE;
    group.position.y = deckY + LOGO_LIFT + floatY;

    // Face the visitor with a gentle yaw only; the logo still reads as a
    // monument rather than a screen because it does not tilt.
    if (!reduce) {
      targetYaw = Math.atan2(camera.position.x - group.position.x, camera.position.z - group.position.z);
      const k = 1 - Math.pow(0.02, delta);
      yaw += (targetYaw - yaw) * k;
      group.rotation.y = yaw;
    }

    if (state.ring && !reduce) {
      state.ring.rotation.y = (localTime / RING_PERIOD) * TAU;
    }

    if (state.crystals && !reduce) {
      state.crystals.position.y = Math.sin(localTime * 0.55) * 0.03;
      state.crystals.rotation.z = Math.sin(localTime * 0.4 + 1.1) * 0.035;
    }
    if (state.shards && !reduce) {
      state.shards.position.y = Math.sin(localTime * 0.48 + 2.2) * 0.035;
      state.shards.rotation.z = Math.sin(localTime * 0.33 + 0.4) * 0.03;
    }

    if (state.stars) {
      const shimmer = reduce ? 1 : 0.9 + 0.12 * Math.sin(localTime * 0.7);
      const level = state.starBase * shimmer * (0.9 + night * 0.35);
      for (let i = 0; i < state.starMats.length; i++) {
        state.starMats[i].emissiveIntensity = level;
      }
    }

    if (state.crystals) {
      const breathe = reduce ? 1 : 0.9 + 0.1 * Math.sin(localTime * 0.9 + 0.6);
      const level = state.crystalBase * breathe * (0.9 + night * 0.4);
      for (let i = 0; i < state.crystalMats.length; i++) {
        state.crystalMats[i].emissiveIntensity = level;
      }
    }

    if (state.halo) {
      const breathe = reduce ? 1 : 0.86 + 0.14 * Math.sin(localTime * 0.5);
      const level = state.haloBase * breathe * preset.halo;
      for (let i = 0; i < state.haloMats.length; i++) {
        state.haloMats[i].opacity = level;
      }
    }
    backdropMat.opacity = (reduce ? 0.82 : 0.74 + 0.06 * Math.sin(localTime * 0.5 + 1.2));

    if (state.sparkles && preset.twinkle) {
      const twinkle = reduce ? 1 : 0.62 + 0.38 * Math.sin(localTime * 1.05 + 0.8);
      const level = state.sparkleBase * twinkle * preset.sparkle;
      for (let i = 0; i < state.sparkleMats.length; i++) {
        state.sparkleMats[i].emissiveIntensity = level;
      }
    }

    // Energy ring + soft column are shader-only; no light objects.
    energyRing.material.uniforms.uTime.value = localTime;
    energyRing.material.uniforms.uIntensity.value = preset.energy * (0.85 + night * 0.3);
    lightColumn.material.uniforms.uTime.value = localTime;
    lightColumn.material.uniforms.uOpacity.value = 0.07 * preset.beam;

    // One-way adaptive step-down, measured rather than guessed. Pauses while
    // the tab is hidden and resets the window on return so a background tab
    // cannot trigger a false downgrade.
    if (typeof performance !== 'undefined') {
      const now = performance.now();
      const elapsed = (now - lastPerf) / 1000;
      lastPerf = now;
      if (document.hidden) {
        perfAccum = 0;
        perfFrames = 0;
      } else {
        perfAccum += elapsed;
        perfFrames++;
        if (perfAccum >= 2.2) {
          const fps = perfFrames / perfAccum;
          if (fps < 42 && presetName !== 'low') {
            strikes++;
            if (strikes >= 2) {
              applyPreset(presetName === 'high' ? 'medium' : 'low');
              strikes = 0;
            }
          } else {
            strikes = 0;
          }
          perfAccum = 0;
          perfFrames = 0;
        }
      }
    }
  }

  function dispose() {
    disposed = true;
    scene.remove(group);
    scene.remove(fx);
    group.traverse((child) => {
      if (child.isMesh) child.geometry?.dispose();
    });
    ownedMaterials.forEach((mat) => mat.dispose());
    ownedMaterials.length = 0;
    energyRing.geometry.dispose();
    energyRing.material.dispose();
    lightColumn.geometry.dispose();
    lightColumn.material.dispose();
    backdropMat.dispose();
    backdropTex.dispose();
    envMap.dispose();
  }

  return {
    group,
    update,
    setQuality: applyPreset,
    dispose,
    get quality() {
      return presetName;
    },
  };
}
