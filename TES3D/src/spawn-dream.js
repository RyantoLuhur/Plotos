import * as THREE from 'three';

/**
 * Spawn Dream — cinematic arrival + ambient atmosphere for the new Plotos
 * spawn pavilion.
 *
 * Everything here is visual-only: it lays a thin shader glow over the existing
 * floor, adds a handful of GPU particle systems, animates the pavilion's own
 * lantern/crystal materials, and fires a one-shot arrival wave. No geometry or
 * materials from the pavilion are replaced, and no per-frame objects are
 * created.
 */

const QUALITY_PRESETS = {
  low: {
    ambient: 52,
    firefly: 5,
    mist: 0,
    arrival: 34,
    floorBoost: 0.82,
    mistOpacity: 0,
  },
  medium: {
    ambient: 105,
    firefly: 11,
    mist: 9,
    arrival: 54,
    floorBoost: 0.92,
    mistOpacity: 0.032,
  },
  high: {
    ambient: 170,
    firefly: 18,
    mist: 14,
    arrival: 80,
    floorBoost: 1.0,
    mistOpacity: 0.045,
  },
};

const ARRIVAL_DURATION = 2.7; // seconds

const C = {
  cyan: new THREE.Color(0x8ff4ff),
  lavender: new THREE.Color(0xc9b0ff),
  white: new THREE.Color(0xf4f7ff),
  gold: new THREE.Color(0xffe1a3),
};

function rand(min, max) {
  return min + (max - min) * Math.random();
}

function makeAmbient(count, floorY, radius, height) {
  const positions = new Float32Array(count * 3);
  const colors = new Float32Array(count * 3);
  const seeds = new Float32Array(count);
  const speeds = new Float32Array(count);
  const sizes = new Float32Array(count);
  const sways = new Float32Array(count);

  for (let i = 0; i < count; i++) {
    // Distribute in a soft outer disc so the character, logo and dais keep a
    // clear breathing space instead of being veiled by foreground motes.
    const a = rand(0, Math.PI * 2);
    const r = radius * (0.22 + 0.78 * Math.sqrt(Math.random()));
    positions[i * 3] = Math.cos(a) * r;
    positions[i * 3 + 1] = rand(0.25, height * 0.85);
    positions[i * 3 + 2] = Math.sin(a) * r;

    const roll = Math.random();
    const col = roll > 0.93 ? C.gold : roll > 0.62 ? C.lavender : roll > 0.3 ? C.cyan : C.white;
    colors[i * 3] = col.r;
    colors[i * 3 + 1] = col.g;
    colors[i * 3 + 2] = col.b;

    seeds[i] = Math.random();
    speeds[i] = rand(0.035, 0.085);
    // Most motes are fine stardust; a small tail stays larger for depth.
    sizes[i] = Math.random() > 0.94 ? rand(4.5, 7.5) : rand(1.2, 3.2);
    sways[i] = rand(0.08, 0.42);
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  geo.setAttribute('aColor', new THREE.BufferAttribute(colors, 3));
  geo.setAttribute('aSeed', new THREE.BufferAttribute(seeds, 1));
  geo.setAttribute('aSpeed', new THREE.BufferAttribute(speeds, 1));
  geo.setAttribute('aSize', new THREE.BufferAttribute(sizes, 1));
  geo.setAttribute('aSway', new THREE.BufferAttribute(sways, 1));

  const mat = new THREE.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    depthTest: true,
    blending: THREE.AdditiveBlending,
    uniforms: {
      uTime: { value: 0 },
      uPixelRatio: { value: Math.min(window.devicePixelRatio || 1, 2) },
      uFloor: { value: floorY },
      uHeight: { value: height },
      uOpacity: { value: 0.58 },
    },
    vertexShader: /* glsl */ `
      attribute vec3 aColor;
      attribute float aSeed;
      attribute float aSpeed;
      attribute float aSize;
      attribute float aSway;
      uniform float uTime;
      uniform float uPixelRatio;
      uniform float uFloor;
      uniform float uHeight;
      varying vec3 vColor;
      varying float vAlpha;
      void main() {
        float t = fract(uTime * aSpeed + aSeed);
        vec3 p = position;
        p.y = uFloor + mod(position.y + t * uHeight * 0.7, uHeight);
        p.x += sin(uTime * 0.32 + aSeed * 6.283 + position.z * 0.55) * aSway;
        p.z += cos(uTime * 0.26 + aSeed * 6.283 + position.x * 0.5) * aSway * 0.85;
        vec4 mv = modelViewMatrix * vec4(p, 1.0);
        gl_PointSize = clamp(aSize * uPixelRatio * (34.0 / max(-mv.z, 0.1)), 1.0, 14.0);
        float fade = smoothstep(0.0, 0.14, t) * (1.0 - smoothstep(0.7, 1.0, t));
        vAlpha = fade;
        vColor = aColor;
        gl_Position = projectionMatrix * mv;
      }
    `,
    fragmentShader: /* glsl */ `
      uniform float uOpacity;
      varying vec3 vColor;
      varying float vAlpha;
      void main() {
        vec2 d = gl_PointCoord - 0.5;
        float r = clamp(length(d) * 2.0, 0.0, 1.0);
        float core = 1.0 - smoothstep(0.0, 1.0, r);
        float glow = pow(core, 2.4);
        if (glow < 0.01) discard;
        gl_FragColor = vec4(vColor * (0.8 + glow * 0.45), glow * vAlpha * uOpacity);
      }
    `,
  });

  return new THREE.Points(geo, mat);
}

function makeFireflies(count, floorY, radius) {
  const positions = new Float32Array(count * 3);
  const colors = new Float32Array(count * 3);
  const seeds = new Float32Array(count);
  const speeds = new Float32Array(count);
  const sizes = new Float32Array(count);

  for (let i = 0; i < count; i++) {
    const a = rand(0, Math.PI * 2);
    // Keep the swarm near the planted rim, where trees and lanterns live.
    const r = rand(radius * 0.62, radius * 1.02);
    positions[i * 3] = Math.cos(a) * r;
    positions[i * 3 + 1] = floorY + rand(0.4, 3.0);
    positions[i * 3 + 2] = Math.sin(a) * r;

    const col = Math.random() > 0.45 ? C.gold : C.cyan;
    colors[i * 3] = col.r;
    colors[i * 3 + 1] = col.g;
    colors[i * 3 + 2] = col.b;

    seeds[i] = Math.random();
    speeds[i] = rand(0.5, 1.15);
    sizes[i] = rand(1.8, 4.2);
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  geo.setAttribute('aColor', new THREE.BufferAttribute(colors, 3));
  geo.setAttribute('aSeed', new THREE.BufferAttribute(seeds, 1));
  geo.setAttribute('aSpeed', new THREE.BufferAttribute(speeds, 1));
  geo.setAttribute('aSize', new THREE.BufferAttribute(sizes, 1));

  const mat = new THREE.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    uniforms: {
      uTime: { value: 0 },
      uPixelRatio: { value: Math.min(window.devicePixelRatio || 1, 2) },
    },
    vertexShader: /* glsl */ `
      attribute vec3 aColor;
      attribute float aSeed;
      attribute float aSpeed;
      attribute float aSize;
      uniform float uTime;
      uniform float uPixelRatio;
      varying vec3 vColor;
      varying float vAlpha;
      void main() {
        float t = uTime * aSpeed + aSeed * 6.283;
        vec3 p = position;
        p.x += sin(t * 0.55) * 0.75 + sin(t * 1.37) * 0.18;
        p.z += cos(t * 0.49) * 0.7 + cos(t * 1.61) * 0.16;
        p.y += sin(t * 0.71) * 0.35;
        vec4 mv = modelViewMatrix * vec4(p, 1.0);
        gl_PointSize = clamp(aSize * uPixelRatio * (44.0 / max(-mv.z, 0.1)), 1.0, 11.0);
        float blink = pow(0.5 + 0.5 * sin(uTime * 1.5 + aSeed * 19.0), 3.0);
        vAlpha = 0.18 + blink * 0.55;
        vColor = aColor;
        gl_Position = projectionMatrix * mv;
      }
    `,
    fragmentShader: /* glsl */ `
      varying vec3 vColor;
      varying float vAlpha;
      void main() {
        vec2 d = gl_PointCoord - 0.5;
        float r = clamp(length(d) * 2.0, 0.0, 1.0);
        float glow = pow(1.0 - smoothstep(0.0, 1.0, r), 2.4);
        if (glow < 0.01) discard;
        gl_FragColor = vec4(vColor * (1.0 + glow * 0.55), glow * vAlpha * 0.75);
      }
    `,
  });

  return new THREE.Points(geo, mat);
}

function makeMist(count, floorY, radius, opacity) {
  const positions = new Float32Array(count * 3);
  const seeds = new Float32Array(count);
  const speeds = new Float32Array(count);
  const sizes = new Float32Array(count);

  for (let i = 0; i < count; i++) {
    const a = rand(0, Math.PI * 2);
    const r = rand(radius * 0.7, radius * 1.25);
    positions[i * 3] = Math.cos(a) * r;
    positions[i * 3 + 1] = floorY + rand(0.1, 1.7);
    positions[i * 3 + 2] = Math.sin(a) * r;
    seeds[i] = Math.random();
    speeds[i] = rand(0.03, 0.07);
    sizes[i] = rand(58.0, 128.0);
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  geo.setAttribute('aSeed', new THREE.BufferAttribute(seeds, 1));
  geo.setAttribute('aSpeed', new THREE.BufferAttribute(speeds, 1));
  geo.setAttribute('aSize', new THREE.BufferAttribute(sizes, 1));

  const mat = new THREE.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    uniforms: {
      uTime: { value: 0 },
      uPixelRatio: { value: Math.min(window.devicePixelRatio || 1, 2) },
      uOpacity: { value: opacity },
      uColor: { value: C.lavender.clone() },
    },
    vertexShader: /* glsl */ `
      attribute float aSeed;
      attribute float aSpeed;
      attribute float aSize;
      uniform float uTime;
      uniform float uPixelRatio;
      varying float vAlpha;
      void main() {
        float t = uTime * aSpeed + aSeed * 6.283;
        vec3 p = position;
        p.x += sin(t * 0.4) * 1.35;
        p.z += cos(t * 0.33) * 1.2;
        p.y += sin(t * 0.52 + aSeed * 4.0) * 0.22;
        vec4 mv = modelViewMatrix * vec4(p, 1.0);
        gl_PointSize = clamp(aSize * uPixelRatio * (40.0 / max(-mv.z, 0.1)), 18.0, 220.0);
        float breathe = 0.55 + 0.45 * sin(uTime * 0.22 + aSeed * 12.0);
        vAlpha = breathe * smoothstep(0.0, 0.35, aSeed) * (1.0 - smoothstep(0.75, 1.0, aSeed));
        gl_Position = projectionMatrix * mv;
      }
    `,
    fragmentShader: /* glsl */ `
      uniform vec3 uColor;
      uniform float uOpacity;
      varying float vAlpha;
      void main() {
        vec2 d = gl_PointCoord - 0.5;
        float r = clamp(length(d) * 2.0, 0.0, 1.0);
        float soft = pow(1.0 - smoothstep(0.0, 1.0, r), 2.6);
        if (soft < 0.01) discard;
        gl_FragColor = vec4(uColor, soft * vAlpha * uOpacity);
      }
    `,
  });

  const points = new THREE.Points(geo, mat);
  points.renderOrder = 2;
  return points;
}

function makeFloorEnergy(radius, floorY) {
  const geo = new THREE.PlaneGeometry(radius * 2, radius * 2, 1, 1);
  const mat = new THREE.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    depthTest: true,
    blending: THREE.AdditiveBlending,
    uniforms: {
      uTime: { value: 0 },
      uNight: { value: 0 },
      uIntensity: { value: 1 },
      uArrival: { value: 0 },
      uCyan: { value: C.cyan.clone() },
      uLavender: { value: C.lavender.clone() },
    },
    vertexShader: /* glsl */ `
      varying vec2 vUv;
      void main() {
        vUv = uv;
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
      }
    `,
    fragmentShader: /* glsl */ `
      varying vec2 vUv;
      uniform float uTime;
      uniform float uNight;
      uniform float uIntensity;
      uniform float uArrival;
      uniform vec3 uCyan;
      uniform vec3 uLavender;

      float band(float r, float at, float width) {
        return exp(-pow((r - at) / width, 2.0));
      }

      void main() {
        vec2 p = vUv * 2.0 - 1.0;
        float r = length(p);
        if (r > 1.0) discard;

        float edge = 1.0 - smoothstep(0.93, 1.0, r);
        float ang = atan(p.y, p.x);

        // Existing cyan rings: a slow light travels around each band.
        float rings = band(r, 0.48, 0.018) * (0.5 + 0.5 * sin(ang * 6.0 - uTime * 0.85 + r * 9.0))
                    + band(r, 0.61, 0.02) * (0.5 + 0.5 * sin(ang * 5.0 + uTime * 0.7))
                    + band(r, 0.735, 0.022) * (0.5 + 0.5 * sin(ang * 8.0 - uTime * 0.6))
                    + band(r, 0.93, 0.02) * (0.5 + 0.5 * sin(ang * 4.0 + uTime * 0.5));

        // One restrained cyan/lavender highlight sweeping around the floor.
        float arc = smoothstep(-0.2, 0.95, sin(ang - uTime * 0.42 + 0.7));
        float detail = band(r, 0.70, 0.007) * (0.18 + arc * 0.82);

        // Central star / dais: gentle radial breathing.
        float core = (1.0 - smoothstep(0.0, 0.19, r)) * (0.55 + 0.45 * sin(uTime * 0.9));
        float halo = band(r, 0.0, 0.22) * 0.35;

        // Occasional slow ripple sweeping out across the whole floor.
        float ripplePhase = fract(uTime / 9.0);
        float ripple = band(r, ripplePhase * 1.05, 0.03)
                     * (1.0 - smoothstep(0.55, 1.0, ripplePhase))
                     * (0.55 + 0.45 * sin(uTime * 1.2));

        float arrival = uArrival * (0.25 + 0.75 * (1.0 - smoothstep(0.0, 0.85, r)));

        float energy = (rings * 0.28 + detail * 0.34 + core * 0.42 + halo * 0.24 + ripple * 0.34 + arrival * 0.8) * edge;
        float alpha = energy * uIntensity * (0.13 + uNight * 0.08);
        vec3 col = mix(uCyan, uLavender, clamp(r * 0.85 + 0.15, 0.0, 1.0));
        col = mix(col, uCyan, detail * 0.32);
        col = mix(col, vec3(1.0), core * 0.22);
        gl_FragColor = vec4(col, alpha);
      }
    `,
  });
  const mesh = new THREE.Mesh(geo, mat);
  mesh.rotation.x = -Math.PI / 2;
  mesh.position.y = floorY + 0.022;
  mesh.renderOrder = 4;
  return mesh;
}

function makeArrivalWave(radius, floorY) {
  const geo = new THREE.PlaneGeometry(radius * 2.1, radius * 2.1, 1, 1);
  const mat = new THREE.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    depthTest: true,
    blending: THREE.AdditiveBlending,
    uniforms: {
      uProgress: { value: 1 },
      uActive: { value: 0 },
      uCyan: { value: C.cyan.clone() },
      uLavender: { value: C.lavender.clone() },
    },
    vertexShader: /* glsl */ `
      varying vec2 vUv;
      void main() {
        vUv = uv;
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
      }
    `,
    fragmentShader: /* glsl */ `
      varying vec2 vUv;
      uniform float uProgress;
      uniform float uActive;
      uniform vec3 uCyan;
      uniform vec3 uLavender;

      void main() {
        vec2 p = vUv * 2.0 - 1.0;
        float r = length(p);
        if (r > 1.1) discard;
        float front = uProgress * 1.02;
        float ring = exp(-pow((r - front) / 0.045, 2.0));
        float trail = exp(-pow((r - front + 0.09) / 0.14, 2.0));
        float center = (1.0 - smoothstep(0.0, 0.3, r)) * (1.0 - smoothstep(0.0, 0.45, uProgress));
        float edge = 1.0 - smoothstep(0.97, 1.08, r);
        float energy = (ring * 0.85 + trail * 0.28 + center * 0.55) * edge;
        float fade = (1.0 - smoothstep(0.62, 1.0, uProgress));
        vec3 col = mix(uCyan, uLavender, clamp(r * 0.9 + uProgress * 0.25, 0.0, 1.0));
        gl_FragColor = vec4(col, energy * fade * uActive);
      }
    `,
  });
  const mesh = new THREE.Mesh(geo, mat);
  mesh.rotation.x = -Math.PI / 2;
  mesh.position.y = floorY + 0.028;
  mesh.renderOrder = 6;
  mesh.visible = false;
  return mesh;
}

function makeArrivalParticles(count, radius, floorY) {
  const positions = new Float32Array(count * 3);
  const seeds = new Float32Array(count);
  const sizes = new Float32Array(count);
  const colors = new Float32Array(count * 3);

  for (let i = 0; i < count; i++) {
    const a = rand(0, Math.PI * 2);
    const r = Math.sqrt(Math.random()) * radius * 0.55;
    positions[i * 3] = Math.cos(a) * r;
    positions[i * 3 + 1] = floorY + rand(0.05, 0.35);
    positions[i * 3 + 2] = Math.sin(a) * r;
    seeds[i] = Math.random();
    sizes[i] = rand(2.4, 5.4);
    const col = Math.random() > 0.5 ? C.cyan : C.lavender;
    colors[i * 3] = col.r;
    colors[i * 3 + 1] = col.g;
    colors[i * 3 + 2] = col.b;
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  geo.setAttribute('aSeed', new THREE.BufferAttribute(seeds, 1));
  geo.setAttribute('aSize', new THREE.BufferAttribute(sizes, 1));
  geo.setAttribute('aColor', new THREE.BufferAttribute(colors, 3));

  const mat = new THREE.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    uniforms: {
      uProgress: { value: 1 },
      uActive: { value: 0 },
      uPixelRatio: { value: Math.min(window.devicePixelRatio || 1, 2) },
    },
    vertexShader: /* glsl */ `
      attribute float aSeed;
      attribute float aSize;
      attribute vec3 aColor;
      uniform float uProgress;
      uniform float uActive;
      uniform float uPixelRatio;
      varying vec3 vColor;
      varying float vAlpha;
      void main() {
        float t = fract(aSeed + uProgress * (0.7 + aSeed * 0.7));
        vec3 p = position;
        float rise = uProgress * (2.2 + aSeed * 2.6);
        p.y += rise;
        p.x += position.x * uProgress * 0.6 + sin(t * 6.283 + aSeed * 8.0) * 0.12;
        p.z += position.z * uProgress * 0.6 + cos(t * 6.283 + aSeed * 8.0) * 0.12;
        vec4 mv = modelViewMatrix * vec4(p, 1.0);
        gl_PointSize = clamp(aSize * uPixelRatio * (52.0 / max(-mv.z, 0.1)), 1.0, 12.0);
        float fade = smoothstep(0.0, 0.1, t) * (1.0 - smoothstep(0.55, 1.0, t));
        vAlpha = fade * (1.0 - smoothstep(0.55, 1.0, uProgress)) * uActive;
        vColor = aColor;
        gl_Position = projectionMatrix * mv;
      }
    `,
    fragmentShader: /* glsl */ `
      varying vec3 vColor;
      varying float vAlpha;
      void main() {
        vec2 d = gl_PointCoord - 0.5;
        float r = clamp(length(d) * 2.0, 0.0, 1.0);
        float glow = pow(1.0 - smoothstep(0.0, 1.0, r), 2.2);
        if (glow < 0.01) discard;
        gl_FragColor = vec4(vColor * (1.0 + glow * 0.6), glow * vAlpha * 0.8);
      }
    `,
  });

  const points = new THREE.Points(geo, mat);
  points.renderOrder = 7;
  points.visible = false;
  return points;
}

export function createSpawnDream({
  scene,
  spawnRoot,
  deckY = 2.35,
  quality = 'high',
  getNight = () => 0,
  lampLights = [],
}) {
  const group = new THREE.Group();
  group.name = 'SpawnDream';
  scene.add(group);

  // Derive the real world footprint from the pavilion itself so it stays
  // correct if the asset is resized later.
  spawnRoot.updateMatrixWorld(true);
  const floorNode = spawnRoot.getObjectByName('Plotos_floor_periwinkle');
  const floorBox = new THREE.Box3().setFromObject(floorNode || spawnRoot);
  const floorSize = floorBox.getSize(new THREE.Vector3());
  const floorCenter = floorBox.getCenter(new THREE.Vector3());
  const floorRadius = Math.max(floorSize.x, floorSize.z) * 0.5;
  const centerX = floorCenter.x;
  const centerZ = floorCenter.z;

  const maxPreset = QUALITY_PRESETS.high;
  const disposables = [];
  const materials = [];

  const ambient = makeAmbient(maxPreset.ambient, deckY + 0.15, floorRadius * 0.95, 5.6);
  ambient.name = 'SpawnDreamAmbient';
  ambient.frustumCulled = false;
  ambient.position.set(centerX, 0, centerZ);
  group.add(ambient);
  disposables.push(ambient.geometry);
  materials.push(ambient.material);

  const fireflies = makeFireflies(maxPreset.firefly, deckY, floorRadius);
  fireflies.name = 'SpawnDreamFireflies';
  fireflies.frustumCulled = false;
  fireflies.position.set(centerX, 0, centerZ);
  group.add(fireflies);
  disposables.push(fireflies.geometry);
  materials.push(fireflies.material);

  const mist = makeMist(maxPreset.mist, deckY, floorRadius, maxPreset.mistOpacity);
  mist.name = 'SpawnDreamMist';
  mist.frustumCulled = false;
  mist.position.set(centerX, 0, centerZ);
  group.add(mist);
  disposables.push(mist.geometry);
  materials.push(mist.material);

  const floorEnergy = makeFloorEnergy(floorRadius, deckY);
  floorEnergy.position.set(centerX, deckY + 0.022, centerZ);
  group.add(floorEnergy);
  disposables.push(floorEnergy.geometry);
  materials.push(floorEnergy.material);

  const arrivalWave = makeArrivalWave(floorRadius, deckY);
  arrivalWave.position.set(centerX, deckY + 0.028, centerZ);
  group.add(arrivalWave);
  disposables.push(arrivalWave.geometry);
  materials.push(arrivalWave.material);

  const arrivalParticles = makeArrivalParticles(maxPreset.arrival, floorRadius, deckY);
  arrivalParticles.position.set(centerX, 0, centerZ);
  group.add(arrivalParticles);
  disposables.push(arrivalParticles.geometry);
  materials.push(arrivalParticles.material);

  // --- Animate the pavilion's own lantern / crystal / accent materials -----
  // (Geometry and colours are untouched; only emissive intensity breathes.)
  const lanternMats = [];
  const accentMats = [];
  const seen = new Set();
  spawnRoot.traverse((child) => {
    if (!child.isMesh) return;
    const mats = Array.isArray(child.material) ? child.material : [child.material];
    mats.forEach((mat) => {
      if (!mat || seen.has(mat.uuid)) return;
      seen.add(mat.uuid);
      const name = mat.name || '';
      if (/lantern|lamp_glow/i.test(name)) {
        mat.emissive.setHex(0xffd27a);
        lanternMats.push({ mat, base: Math.max(mat.emissiveIntensity || 0, 1.5), phase: Math.random() * 6.283 });
      } else if (/glow_cyan|line_light|crystal/i.test(name)) {
        if (/glow_cyan|line_light/i.test(name)) mat.emissive.setHex(0xbfefff);
        accentMats.push({ mat, base: Math.max(mat.emissiveIntensity || 0, 0.8), phase: Math.random() * 6.283 });
      }
    });
  });

  // Capture the spawn rim lamps so their warmth can flicker with the lanterns.
  const lights = (lampLights || []).map((light) => ({ light, phase: Math.random() * 6.283 }));

  let presetName = QUALITY_PRESETS[quality] ? quality : 'high';
  let preset = QUALITY_PRESETS[presetName];
  let localTime = 0;
  let arrivalTime = -1;
  let floorBoost = 0;
  let strikes = 0;
  let perfAccum = 0;
  let perfFrames = 0;
  let lastPerf = typeof performance !== 'undefined' ? performance.now() : 0;

  function applyPreset(name, { auto = false } = {}) {
    if (!QUALITY_PRESETS[name]) return;
    presetName = name;
    preset = QUALITY_PRESETS[name];

    ambient.geometry.setDrawRange(0, preset.ambient);
    fireflies.geometry.setDrawRange(0, preset.firefly);
    arrivalParticles.geometry.setDrawRange(0, preset.arrival);

    mist.visible = preset.mist > 0;
    mist.geometry.setDrawRange(0, Math.max(preset.mist, 0));
    mist.material.uniforms.uOpacity.value = preset.mistOpacity;

    floorEnergy.material.uniforms.uIntensity.value = preset.floorBoost;
    ambient.material.uniforms.uOpacity.value =
      name === 'low' ? 0.42 : name === 'medium' ? 0.5 : 0.58;

    // Auto-downgrade must be a one-way, quiet transition; never rebuilds.
    if (auto) {
      // Lower layers stay gentle rather than snapping to zero.
      ambient.material.uniforms.uOpacity.value -= 0.04;
    }
  }

  function playArrival() {
    arrivalTime = 0;
    arrivalWave.visible = true;
    arrivalWave.material.uniforms.uActive.value = 1;
    arrivalWave.material.uniforms.uProgress.value = 0;
    arrivalParticles.visible = true;
    arrivalParticles.material.uniforms.uActive.value = 1;
    arrivalParticles.material.uniforms.uProgress.value = 0;
  }

  function update(time, dt) {
    const delta = Math.min(dt || 0.016, 0.05);
    localTime += delta;
    const night = Math.min(1, Math.max(0, getNight()));

    ambient.material.uniforms.uTime.value = localTime;
    fireflies.material.uniforms.uTime.value = localTime;
    mist.material.uniforms.uTime.value = localTime;
    floorEnergy.material.uniforms.uTime.value = localTime;
    floorEnergy.material.uniforms.uNight.value = night;

    // Arrival: 2.7s one-shot, then everything hides again.
    if (arrivalTime >= 0) {
      arrivalTime += delta;
      const p = Math.min(arrivalTime / ARRIVAL_DURATION, 1);
      arrivalWave.material.uniforms.uProgress.value = p;
      arrivalParticles.material.uniforms.uProgress.value = p;
      // Let the floor catch a little extra light during the welcome.
      floorBoost = Math.sin(Math.min(p, 1) * Math.PI) * 0.9;
      if (p >= 1) {
        arrivalTime = -1;
        arrivalWave.visible = false;
        arrivalWave.material.uniforms.uActive.value = 0;
        arrivalParticles.visible = false;
        arrivalParticles.material.uniforms.uActive.value = 0;
        floorBoost = 0;
      }
    }
    floorEnergy.material.uniforms.uArrival.value = floorBoost;

    // Lanterns: slow warm breathing with a tiny faster shimmer.
    lanternMats.forEach(({ mat, base, phase }) => {
      const flicker = 0.9
        + 0.09 * Math.sin(localTime * 1.6 + phase)
        + 0.035 * Math.sin(localTime * 4.7 + phase * 2.3);
      mat.emissiveIntensity = base * flicker * (0.82 + night * 0.5);
    });

    // Cyan lines / crystals: faint pulse, slightly stronger after dusk.
    accentMats.forEach(({ mat, base, phase }) => {
      const breathe = 0.82 + 0.18 * Math.sin(localTime * 0.7 + phase);
      mat.emissiveIntensity = base * breathe * (0.8 + night * 0.55);
    });

    // Warm rim lights flicker with the lanterns (intensity is otherwise set
    // by setTimeOfDay; this adds a gentle organic shimmer on top).
    lights.forEach(({ light, phase }) => {
      const flicker = 0.82 + 0.1 * Math.sin(localTime * 1.7 + phase) + 0.045 * Math.sin(localTime * 5.1 + phase);
      light.intensity = night * 2.4 * flicker;
    });

    // Adaptive quality: if the device struggles, quietly step down once.
    if (typeof performance !== 'undefined' && !document.hidden) {
      const now = performance.now();
      const elapsed = (now - lastPerf) / 1000;
      lastPerf = now;
      perfAccum += elapsed;
      perfFrames++;
      if (perfAccum >= 2.2) {
        const fps = perfFrames / perfAccum;
        if (fps < 42 && presetName !== 'low') {
          strikes++;
          if (strikes >= 2) {
            applyPreset(presetName === 'high' ? 'medium' : 'low', { auto: true });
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

  function dispose() {
    scene.remove(group);
    disposables.forEach((geo) => geo.dispose());
    materials.forEach((mat) => mat.dispose());
    materials.length = 0;
    lanternMats.length = 0;
    accentMats.length = 0;
    lights.length = 0;
  }

  applyPreset(presetName);

  return {
    group,
    floorRadius,
    quality: presetName,
    update,
    playArrival,
    setQuality: applyPreset,
    dispose,
  };
}
