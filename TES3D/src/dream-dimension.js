import * as THREE from 'three';

/**
 * Dream Dimension — atmospheric enhancement for the existing Plotos world.
 *
 * Adds the empty space *below and around* the floating islands:
 *   - deep layered nebula/cloud decks (lightweight procedural shaders)
 *   - instanced glowing crystals + rim-lit floating rocks
 *   - hanging energy roots, glowing waterfalls, energy streams
 *   - layered drift particles / distant sparkles
 *   - slow expanding rings and coloured under-lighting
 *
 * Everything lives in one disposable group. No shadows are cast from these
 * objects, no raymarching is used, and repeated geometry is instanced.
 */

const QUALITY_PRESETS = {
  low: {
    cloudLayers: 3,
    crystals: 7,
    rocks: 12,
    roots: 3,
    waterfalls: 2,
    streams: 2,
    rings: 1,
    motes: 150,
    sparkles: 55,
    maxPixelRatio: 1.25,
    fbmOctaves: 2,
  },
  medium: {
    cloudLayers: 4,
    crystals: 11,
    rocks: 18,
    roots: 4,
    waterfalls: 3,
    streams: 2,
    rings: 2,
    motes: 280,
    sparkles: 90,
    maxPixelRatio: 1.6,
    fbmOctaves: 3,
  },
  high: {
    cloudLayers: 5,
    crystals: 16,
    rocks: 26,
    roots: 6,
    waterfalls: 4,
    streams: 3,
    rings: 2,
    motes: 420,
    sparkles: 140,
    maxPixelRatio: 2.0,
    fbmOctaves: 3,
  },
};

export function detectDreamQuality() {
  if (typeof window === 'undefined') return 'high';
  const coarse = window.matchMedia?.('(pointer: coarse)').matches ?? false;
  const cores = navigator.hardwareConcurrency || 4;
  const mem = navigator.deviceMemory || 4;
  if (cores <= 4 || mem <= 3 || (coarse && cores <= 6)) return 'low';
  if (cores <= 8 || mem <= 6 || coarse) return 'medium';
  return 'high';
}

const NOISE_GLSL = /* glsl */ `
  float dHash(vec2 p) {
    p = fract(p * vec2(123.34, 456.21));
    p += dot(p, p + 45.32);
    return fract(p.x * p.y);
  }
  float dNoise(vec2 p) {
    vec2 i = floor(p);
    vec2 f = fract(p);
    vec2 u = f * f * (3.0 - 2.0 * f);
    float a = dHash(i);
    float b = dHash(i + vec2(1.0, 0.0));
    float c = dHash(i + vec2(0.0, 1.0));
    float d = dHash(i + vec2(1.0, 1.0));
    return mix(mix(a, b, u.x), mix(c, d, u.x), u.y);
  }
  float dFbm(vec2 p, int octaves) {
    float v = 0.0;
    float a = 0.5;
    for (int i = 0; i < 4; i++) {
      if (i >= octaves) break;
      v += a * dNoise(p);
      p = p * 2.03 + vec2(17.1, 9.7);
      a *= 0.5;
    }
    return v;
  }
`;

function mulberry32(seed) {
  let a = seed >>> 0;
  return function random() {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function range(random, min, max) {
  return min + (max - min) * random();
}

export function createDreamDimension({
  scene,
  camera,
  renderer,
  center = new THREE.Vector3(0, 0, 0),
  radius = 46,
  deckY = 2.35,
  islands = [],
  getNight = () => 0,
  quality,
} = {}) {
  const preset = QUALITY_PRESETS[quality] || QUALITY_PRESETS.high;
  // The latest art direction keeps the dream space clean: no floating crystal
  // shards, no global halo rings and no line-like energy streaks. The endless
  // cloud sea, soft per-island halos, particles and coloured under-light stay.
  const SHOW_CRYSTALS = false;
  const SHOW_RINGS = false;
  const SHOW_ROOTS = false;
  const SHOW_WATERFALLS = false;
  const SHOW_STREAMS = false;
  const reduceMotion = typeof window !== 'undefined' &&
    window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
  const motionScale = reduceMotion ? 0.35 : 1;
  const pixelRatio = renderer
    ? Math.min(window.devicePixelRatio || 1, preset.maxPixelRatio)
    : 1;

  const group = new THREE.Group();
  group.name = 'DreamDimension';
  scene.add(group);

  const random = mulberry32(0x5eed1a3);
  const timeUniforms = [];
  const nightUniforms = [];
  const disposables = [];
  const materials = new Set();
  const meshes = [];
  const lights = [];

  let localTime = 0;
  let night = Math.max(0, Math.min(1, getNight() || 0));

  const trackMaterial = (mat) => {
    materials.add(mat);
    if (mat.uniforms?.uTime) timeUniforms.push(mat.uniforms.uTime);
    if (mat.uniforms?.uNight) nightUniforms.push(mat.uniforms.uNight);
    return mat;
  };

  const track = (object) => {
    meshes.push(object);
    return object;
  };

  const addMesh = (mesh) => {
    group.add(track(mesh));
    return mesh;
  };

  // -------------------------------------------------------------------
  // 1. Endless sea of dream clouds (2D shader layers only)
  // -------------------------------------------------------------------
  // Broad horizontal shader planes stack into a continuous cloud ocean below
  // the islands. No cloud models, no volumetrics: each layer is a single quad
  // with a lightweight FBM shader, so the whole sea costs 3–5 draw calls.
  const cloudPalette = [
    { a: 0x928ac9, b: 0xd8d3f4, c: 0xffffff, haze: 0xcac7e8, y: deckY - 5.0, opacity: 0.56, density: 0.0, size: 300, seed: 0.0 },
    { a: 0x827cc0, b: 0xccc8ef, c: 0xf5f2ff, haze: 0xbcb9df, y: deckY - 12.0, opacity: 0.5, density: 0.25, size: 340, seed: 3.7 },
    { a: 0x6f6cad, b: 0xb7b8e6, c: 0xeaf0ff, haze: 0xacacd2, y: deckY - 21.0, opacity: 0.44, density: 0.5, size: 380, seed: 7.9 },
    { a: 0x5b5a92, b: 0x9d9fd6, c: 0xdbe6ff, haze: 0x9a9cc8, y: deckY - 32.0, opacity: 0.38, density: 0.8, size: 400, seed: 12.4 },
    { a: 0x474772, b: 0x8286bf, c: 0xc6d4f8, haze: 0x8a8db9, y: deckY - 46.0, opacity: 0.32, density: 1.15, size: 400, seed: 17.2 },
    { a: 0x35355b, b: 0x676da6, c: 0xaec2ec, haze: 0x797ea9, y: deckY - 62.0, opacity: 0.26, density: 1.45, size: 400, seed: 23.6 },
  ];

  const cloudGeometry = new THREE.PlaneGeometry(1, 1, 1, 1);
  disposables.push(cloudGeometry);

  for (let i = 0; i < preset.cloudLayers; i++) {
    const cfg = cloudPalette[i];
    const material = trackMaterial(
      new THREE.ShaderMaterial({
        transparent: true,
        depthWrite: false,
        depthTest: true,
        side: THREE.DoubleSide,
        blending: THREE.NormalBlending,
        uniforms: {
          uTime: { value: 0 },
          uNight: { value: night },
          uOpacity: { value: cfg.opacity },
          uThreshold: { value: 0.3 + cfg.density * 0.05 },
          uSeed: { value: cfg.seed },
          uOctaves: { value: preset.fbmOctaves },
          uColorA: { value: new THREE.Color(cfg.a) },
          uColorB: { value: new THREE.Color(cfg.b) },
          uColorC: { value: new THREE.Color(cfg.c) },
          uHaze: { value: new THREE.Color(cfg.haze) },
        },
        vertexShader: /* glsl */ `
          varying vec3 vWorld;
          varying float vDepth;
          void main() {
            vec4 wp = modelMatrix * vec4(position, 1.0);
            vWorld = wp.xyz;
            vec4 mv = viewMatrix * wp;
            vDepth = -mv.z;
            gl_Position = projectionMatrix * mv;
          }
        `,
        fragmentShader: /* glsl */ `
          ${NOISE_GLSL}
          uniform float uTime;
          uniform float uNight;
          uniform float uOpacity;
          uniform float uThreshold;
          uniform float uSeed;
          uniform int uOctaves;
          uniform vec3 uColorA;
          uniform vec3 uColorB;
          uniform vec3 uColorC;
          uniform vec3 uHaze;
          varying vec3 vWorld;
          varying float vDepth;

          void main() {
            // World-space sampling keeps every layer at the same cloud scale,
            // and all layers share one slow ambient wind for coherent drift.
            vec2 base = vWorld.xz * 0.013 + vec2(uSeed * 13.0, uSeed * 7.0);
            vec2 drift = vec2(uTime * 0.010, uTime * 0.0052);

            // Domain-warped FBM gives soft, wispy, organic cloud shapes.
            float warpA = dFbm(base * 0.7 + drift, uOctaves);
            float warpB = dFbm(base * 0.7 + drift + vec2(7.3, 3.1), uOctaves);
            vec2 q = base + vec2(warpA, warpB) * 1.35;
            float n1 = dFbm(q + drift, uOctaves);
            float n2 = dFbm(q * 2.35 - drift * 1.35, uOctaves);
            float n = n1 * 0.68 + n2 * 0.32;

            float cloud = smoothstep(uThreshold, uThreshold + 0.34, n);
            float wisp = smoothstep(0.58, 0.92, n2) * 0.3;

            // Pale luminous cloud body: lavender shadows, white highlights.
            vec3 col = mix(uColorA, uColorB, smoothstep(0.28, 0.78, n));
            col = mix(col, uColorC, smoothstep(0.6, 0.95, n) * 0.6);

            // Blend toward the atmospheric haze with distance so the sea meets
            // the horizon without a visible plane edge.
            float haze = smoothstep(70.0, 265.0, vDepth);
            col = mix(col, uHaze, haze * 0.55);
            // Night keeps the sea dreamy but a touch moodier and more violet.
            col *= mix(1.0, 0.87, uNight);
            col = mix(col, col * vec3(0.88, 0.84, 1.10), uNight * 0.5);

            float alpha = (cloud * 0.82 + wisp) * uOpacity;
            alpha *= mix(1.0, 0.62, haze);
            if (alpha < 0.004) discard;
            gl_FragColor = vec4(col, alpha);
          }
        `,
      }),
    );
    const mesh = new THREE.Mesh(cloudGeometry, material);
    mesh.rotation.x = -Math.PI / 2;
    mesh.rotation.z = range(random, 0, Math.PI * 2);
    mesh.position.set(center.x, cfg.y, center.z);
    mesh.scale.set(cfg.size, cfg.size, 1);
    mesh.renderOrder = i;
    mesh.frustumCulled = false;
    addMesh(mesh);
  }

  // -------------------------------------------------------------------
  // 2. Instanced glowing crystals
  // -------------------------------------------------------------------
  const crystalGeo = new THREE.OctahedronGeometry(1, 0);
  disposables.push(crystalGeo);

  const crystalCount = SHOW_CRYSTALS ? preset.crystals : 0;
  const crystalSeeds = new Float32Array(crystalCount);
  const crystalPositions = [];
  const crystalCoreMat = trackMaterial(
    new THREE.ShaderMaterial({
      side: THREE.FrontSide,
      uniforms: {
        uTime: { value: 0 },
        uNight: { value: night },
        uCore: { value: new THREE.Color(0x4a2f9e) },
        uEdge: { value: new THREE.Color(0x9fd8ff) },
        uGlow: { value: new THREE.Color(0x9b7bff) },
      },
      vertexShader: /* glsl */ `
        attribute float aSeed;
        varying vec3 vNormalW;
        varying vec3 vWorldPos;
        varying vec3 vLocal;
        varying float vSeed;
        varying float vDepth;
        void main() {
          vec4 wp = modelMatrix * instanceMatrix * vec4(position, 1.0);
          vWorldPos = wp.xyz;
          vLocal = position;
          vNormalW = normalize(mat3(modelMatrix) * mat3(instanceMatrix) * normal);
          vSeed = aSeed;
          vec4 mv = viewMatrix * wp;
          vDepth = -mv.z;
          gl_Position = projectionMatrix * mv;
        }
      `,
      fragmentShader: /* glsl */ `
        uniform float uTime;
        uniform float uNight;
        uniform vec3 uCore;
        uniform vec3 uEdge;
        uniform vec3 uGlow;
        varying vec3 vNormalW;
        varying vec3 vWorldPos;
        varying vec3 vLocal;
        varying float vSeed;
        varying float vDepth;

        void main() {
          vec3 viewDir = normalize(cameraPosition - vWorldPos);
          float fres = pow(1.0 - clamp(dot(normalize(vNormalW), viewDir), 0.0, 1.0), 2.0);
          float pulse = 0.76 + 0.24 * sin(uTime * 0.55 + vSeed * 6.2831);
          float band = 0.68 + 0.32 * sin(vLocal.y * 3.2 + uTime * 0.8 + vSeed * 10.0);
          vec3 col = mix(uCore, uEdge, fres * 0.85) * pulse * band;
          col += uGlow * fres * 0.7;
          col *= 1.0 + uNight * 0.55;
          float fade = 1.0 - smoothstep(150.0, 230.0, vDepth);
          gl_FragColor = vec4(col * fade, 1.0);
        }
      `,
    }),
  );

  const crystalHaloMat = trackMaterial(
    new THREE.ShaderMaterial({
      transparent: true,
      depthWrite: false,
      side: THREE.BackSide,
      blending: THREE.AdditiveBlending,
      uniforms: {
        uTime: { value: 0 },
        uNight: { value: night },
        uColor: { value: new THREE.Color(0x9b8cff) },
      },
      vertexShader: /* glsl */ `
        attribute float aSeed;
        varying float vSeed;
        varying float vDepth;
        varying vec3 vNormalW;
        varying vec3 vWorldPos;
        void main() {
          vec3 p = position + normal * 0.22;
          vec4 wp = modelMatrix * instanceMatrix * vec4(p, 1.0);
          vWorldPos = wp.xyz;
          vNormalW = normalize(mat3(modelMatrix) * mat3(instanceMatrix) * normal);
          vSeed = aSeed;
          vec4 mv = viewMatrix * wp;
          vDepth = -mv.z;
          gl_Position = projectionMatrix * mv;
        }
      `,
      fragmentShader: /* glsl */ `
        uniform float uTime;
        uniform float uNight;
        uniform vec3 uColor;
        varying float vSeed;
        varying float vDepth;
        varying vec3 vNormalW;
        varying vec3 vWorldPos;
        void main() {
          vec3 viewDir = normalize(cameraPosition - vWorldPos);
          float fres = pow(1.0 - clamp(dot(normalize(vNormalW), viewDir), 0.0, 1.0), 2.6);
          float pulse = 0.55 + 0.45 * sin(uTime * 0.5 + vSeed * 6.2831);
          float fade = 1.0 - smoothstep(120.0, 210.0, vDepth);
          float alpha = fres * pulse * 0.34 * fade * (0.65 + uNight * 0.6);
          gl_FragColor = vec4(uColor, alpha);
        }
      `,
    }),
  );

  const crystalMesh = new THREE.InstancedMesh(crystalGeo, crystalCoreMat, crystalCount);
  const crystalHalo = new THREE.InstancedMesh(crystalGeo, crystalHaloMat, crystalCount);
  crystalMesh.frustumCulled = false;
  crystalHalo.frustumCulled = false;
  crystalHalo.renderOrder = 3;

  const dummy = new THREE.Object3D();
  for (let i = 0; i < crystalCount; i++) {
    const angle = (i / crystalCount) * Math.PI * 2 + range(random, -0.28, 0.28);
    const ringRadius = range(random, radius * 0.55, radius * 1.45);
    const x = center.x + Math.cos(angle) * ringRadius;
    const z = center.z + Math.sin(angle) * ringRadius;
    const y = range(random, deckY - 34, deckY - 6);
    const scale = range(random, 0.65, 2.4) * (i < 3 ? 1.5 : 1);
    crystalPositions.push(new THREE.Vector3(x, y, z));

    dummy.position.set(x, y, z);
    dummy.rotation.set(range(random, -0.4, 0.4), range(random, 0, Math.PI), range(random, -0.25, 0.25));
    dummy.scale.set(scale * range(random, 0.6, 1.0), scale * range(random, 1.4, 2.6), scale * range(random, 0.6, 1.0));
    dummy.updateMatrix();
    crystalMesh.setMatrixAt(i, dummy.matrix);
    crystalHalo.setMatrixAt(i, dummy.matrix);
    crystalSeeds[i] = random();
  }
  if (crystalCount > 0) {
    crystalGeo.setAttribute('aSeed', new THREE.InstancedBufferAttribute(crystalSeeds, 1));
    crystalMesh.instanceMatrix.needsUpdate = true;
    crystalHalo.instanceMatrix.needsUpdate = true;
    addMesh(crystalMesh);
    addMesh(crystalHalo);
  }

  // -------------------------------------------------------------------
  // 3. Instanced floating rocks with glowing rims
  // -------------------------------------------------------------------
  const rockGeo = new THREE.DodecahedronGeometry(1, 0);
  disposables.push(rockGeo);
  const rockCount = preset.rocks;
  const rockSeeds = new Float32Array(rockCount);
  const rockMat = trackMaterial(
    new THREE.ShaderMaterial({
      side: THREE.FrontSide,
      uniforms: {
        uTime: { value: 0 },
        uNight: { value: night },
        uBase: { value: new THREE.Color(0x231a3d) },
        uRim: { value: new THREE.Color(0x7f6bd8) },
      },
      vertexShader: /* glsl */ `
        attribute float aSeed;
        varying vec3 vNormalW;
        varying vec3 vWorldPos;
        varying float vSeed;
        varying float vDepth;
        void main() {
          vec4 wp = modelMatrix * instanceMatrix * vec4(position, 1.0);
          vWorldPos = wp.xyz;
          vNormalW = normalize(mat3(modelMatrix) * mat3(instanceMatrix) * normal);
          vSeed = aSeed;
          vec4 mv = viewMatrix * wp;
          vDepth = -mv.z;
          gl_Position = projectionMatrix * mv;
        }
      `,
      fragmentShader: /* glsl */ `
        uniform float uTime;
        uniform float uNight;
        uniform vec3 uBase;
        uniform vec3 uRim;
        varying vec3 vNormalW;
        varying vec3 vWorldPos;
        varying float vSeed;
        varying float vDepth;
        void main() {
          vec3 n = normalize(vNormalW);
          vec3 viewDir = normalize(cameraPosition - vWorldPos);
          float top = clamp(n.y * 0.5 + 0.5, 0.0, 1.0);
          float rim = pow(1.0 - clamp(dot(n, viewDir), 0.0, 1.0), 2.2);
          float pulse = 0.65 + 0.35 * sin(uTime * 0.38 + vSeed * 6.2831);
          vec3 col = mix(uBase, uBase * 2.1, top);
          col += uRim * rim * pulse * 0.5;
          col *= 0.9 + uNight * 0.3;
          float fade = 1.0 - smoothstep(150.0, 235.0, vDepth);
          gl_FragColor = vec4(col * fade, 1.0);
        }
      `,
    }),
  );
  const rockMesh = new THREE.InstancedMesh(rockGeo, rockMat, rockCount);
  rockMesh.frustumCulled = false;
  for (let i = 0; i < rockCount; i++) {
    const angle = range(random, 0, Math.PI * 2);
    const ringRadius = range(random, radius * 0.38, radius * 1.55);
    const scale = range(random, 0.16, 0.62);
    dummy.position.set(
      center.x + Math.cos(angle) * ringRadius,
      range(random, deckY - 28, deckY - 3.5),
      center.z + Math.sin(angle) * ringRadius,
    );
    dummy.rotation.set(range(random, 0, Math.PI), range(random, 0, Math.PI), range(random, 0, Math.PI));
    dummy.scale.set(scale * range(random, 0.8, 1.4), scale * range(random, 0.6, 1.1), scale * range(random, 0.8, 1.4));
    dummy.updateMatrix();
    rockMesh.setMatrixAt(i, dummy.matrix);
    rockSeeds[i] = random();
  }
  rockGeo.setAttribute('aSeed', new THREE.InstancedBufferAttribute(rockSeeds, 1));
  rockMesh.instanceMatrix.needsUpdate = true;
  addMesh(rockMesh);

  // -------------------------------------------------------------------
  // 4. Hanging magical roots under selected islands
  // -------------------------------------------------------------------
  const rootMatCache = [];
  const rootAnchors = islands.length
    ? islands
    : [
        { x: center.x, z: center.z, r: 7 },
        { x: center.x, z: center.z - 26, r: 7 },
        { x: center.x + 26, z: center.z, r: 7 },
      ];

  for (let i = 0; i < (SHOW_ROOTS ? Math.min(preset.roots, rootAnchors.length) : 0); i++) {
    const anchor = rootAnchors[i];
    const angle = range(random, 0, Math.PI * 2);
    const startX = anchor.x + Math.cos(angle) * (anchor.r || 7) * 0.4;
    const startZ = anchor.z + Math.sin(angle) * (anchor.r || 7) * 0.4;
    const startY = deckY - 3.2;
    const length = range(random, 7, 14);
    const drift = range(random, 2.5, 6);

    const points = [
      new THREE.Vector3(startX, startY, startZ),
      new THREE.Vector3(startX + Math.cos(angle) * drift * 0.4, startY - length * 0.35, startZ + Math.sin(angle) * drift * 0.4),
      new THREE.Vector3(startX + Math.cos(angle) * drift, startY - length * 0.72, startZ + Math.sin(angle) * drift),
      new THREE.Vector3(startX + Math.cos(angle) * drift * 1.35, startY - length, startZ + Math.sin(angle) * drift * 1.35),
    ];
    const curve = new THREE.CatmullRomCurve3(points, false, 'catmullrom', 0.5);
    const tubeGeo = new THREE.TubeGeometry(curve, 14, range(random, 0.06, 0.12), 5, false);
    disposables.push(tubeGeo);
    const seed = range(random, 0, 1);
    const material = trackMaterial(
      new THREE.ShaderMaterial({
        transparent: true,
        depthWrite: false,
        side: THREE.DoubleSide,
        blending: THREE.AdditiveBlending,
        uniforms: {
          uTime: { value: 0 },
          uNight: { value: night },
          uSeed: { value: seed },
          uColorA: { value: new THREE.Color(0x5f7bff) },
          uColorB: { value: new THREE.Color(0x6ff2ff) },
        },
        vertexShader: /* glsl */ `
          uniform float uTime;
          uniform float uSeed;
          varying vec2 vUv;
          varying float vDepth;
          void main() {
            vUv = uv;
            vec3 p = position;
            float sway = sin(uTime * 0.32 + uSeed * 6.2831 + uv.y * 4.0);
            p.x += sway * uv.y * 0.45;
            p.z += cos(uTime * 0.27 + uSeed * 4.0 + uv.y * 3.0) * uv.y * 0.3;
            vec4 mv = modelViewMatrix * vec4(p, 1.0);
            vDepth = -mv.z;
            gl_Position = projectionMatrix * mv;
          }
        `,
        fragmentShader: /* glsl */ `
          uniform float uTime;
          uniform float uNight;
          uniform float uSeed;
          uniform vec3 uColorA;
          uniform vec3 uColorB;
          varying vec2 vUv;
          varying float vDepth;
          void main() {
            float flow = 0.5 + 0.5 * sin(vUv.y * 9.0 - uTime * 0.9 + uSeed * 6.2831);
            float tipFade = 1.0 - smoothstep(0.55, 1.0, vUv.y);
            vec3 col = mix(uColorA, uColorB, flow);
            float alpha = (0.16 + flow * 0.3) * tipFade * (0.7 + uNight * 0.5);
            alpha *= 1.0 - smoothstep(120.0, 220.0, vDepth);
            if (alpha < 0.002) discard;
            gl_FragColor = vec4(col, alpha);
          }
        `,
      }),
    );
    rootMatCache.push(material);
    addMesh(new THREE.Mesh(tubeGeo, material));
  }

  // -------------------------------------------------------------------
  // 5. Glowing waterfalls
  // -------------------------------------------------------------------
  const waterfallGeo = new THREE.PlaneGeometry(1, 1, 1, 6);
  disposables.push(waterfallGeo);
  const fallAnchors = SHOW_WATERFALLS ? rootAnchors.slice(0, preset.waterfalls) : [];
  fallAnchors.forEach((anchor, index) => {
    const angle = (index / Math.max(1, fallAnchors.length)) * Math.PI * 2 + 0.6;
    const edge = (anchor.r || 7) * 0.82;
    const x = anchor.x + Math.cos(angle) * edge;
    const z = anchor.z + Math.sin(angle) * edge;
    const width = range(random, 1.1, 2.2);
    const height = range(random, 9, 15);
    const topY = deckY - 0.4;
    const seed = range(random, 0, 1);
    const material = trackMaterial(
      new THREE.ShaderMaterial({
        transparent: true,
        depthWrite: false,
        side: THREE.DoubleSide,
        blending: THREE.AdditiveBlending,
        uniforms: {
          uTime: { value: 0 },
          uNight: { value: night },
          uSeed: { value: seed },
          uColorA: { value: new THREE.Color(0x7fb8ff) },
          uColorB: { value: new THREE.Color(0x8ff6ff) },
        },
        vertexShader: /* glsl */ `
          varying vec2 vUv;
          varying float vDepth;
          void main() {
            vUv = uv;
            vec4 mv = modelViewMatrix * vec4(position, 1.0);
            vDepth = -mv.z;
            gl_Position = projectionMatrix * mv;
          }
        `,
        fragmentShader: /* glsl */ `
          ${NOISE_GLSL}
          uniform float uTime;
          uniform float uNight;
          uniform float uSeed;
          uniform vec3 uColorA;
          uniform vec3 uColorB;
          varying vec2 vUv;
          varying float vDepth;
          void main() {
            float streak = dNoise(vec2(vUv.x * 9.0 + uSeed * 12.0, vUv.y * 4.0 - uTime * 0.42));
            float streak2 = dNoise(vec2(vUv.x * 19.0 - uSeed * 8.0, vUv.y * 7.5 - uTime * 0.65));
            float flow = smoothstep(0.42, 0.82, streak * 0.6 + streak2 * 0.4);
            float edge = 1.0 - smoothstep(0.18, 0.5, abs(vUv.x - 0.5));
            float top = smoothstep(0.0, 0.12, vUv.y);
            float tip = 1.0 - smoothstep(0.62, 1.0, vUv.y);
            vec3 col = mix(uColorA, uColorB, streak2);
            float alpha = flow * edge * top * tip * 0.55 * (0.7 + uNight * 0.5);
            alpha *= 1.0 - smoothstep(90.0, 190.0, vDepth);
            if (alpha < 0.002) discard;
            gl_FragColor = vec4(col, alpha);
          }
        `,
      }),
    );

    // Two crossed ribbons keep the waterfall readable while orbiting.
    for (let pass = 0; pass < 2; pass++) {
      const mesh = new THREE.Mesh(waterfallGeo, material.clone());
      trackMaterial(mesh.material);
      mesh.scale.set(width, height, 1);
      mesh.position.set(x, topY - height * 0.5, z);
      mesh.rotation.y = angle + Math.PI / 2 + (pass * Math.PI) / 2;
      mesh.renderOrder = 4;
      addMesh(mesh);
    }
  });

  // -------------------------------------------------------------------
  // 6. Energy streams between distant objects
  // -------------------------------------------------------------------
  const streamCount = SHOW_STREAMS
    ? Math.min(preset.streams, Math.max(0, crystalPositions.length - 1))
    : 0;
  for (let i = 0; i < streamCount; i++) {
    const from = crystalPositions[i];
    const to = crystalPositions[(i + 3) % crystalPositions.length];
    if (!from || !to) continue;
    const mid = from.clone().lerp(to, 0.5);
    mid.y += range(random, 2, 6);
    mid.x += range(random, -5, 5);
    const curve = new THREE.CatmullRomCurve3([from, mid, to], false, 'catmullrom', 0.4);
    const tubeGeo = new THREE.TubeGeometry(curve, 20, 0.035, 4, false);
    disposables.push(tubeGeo);
    const material = trackMaterial(
      new THREE.ShaderMaterial({
        transparent: true,
        depthWrite: false,
        blending: THREE.AdditiveBlending,
        uniforms: {
          uTime: { value: 0 },
          uNight: { value: night },
          uSeed: { value: range(random, 0, 1) },
          uColor: { value: new THREE.Color(0x9ad8ff) },
        },
        vertexShader: /* glsl */ `
          varying vec2 vUv;
          varying float vDepth;
          void main() {
            vUv = uv;
            vec4 mv = modelViewMatrix * vec4(position, 1.0);
            vDepth = -mv.z;
            gl_Position = projectionMatrix * mv;
          }
        `,
        fragmentShader: /* glsl */ `
          uniform float uTime;
          uniform float uNight;
          uniform float uSeed;
          uniform vec3 uColor;
          varying vec2 vUv;
          varying float vDepth;
          void main() {
            float pulse = pow(0.5 + 0.5 * sin((vUv.y * 4.0 - uTime * 0.22 + uSeed) * 6.2831), 7.0);
            float alpha = (0.06 + pulse * 0.42) * (0.65 + uNight * 0.5);
            alpha *= 1.0 - smoothstep(110.0, 210.0, vDepth);
            if (alpha < 0.002) discard;
            gl_FragColor = vec4(uColor, alpha);
          }
        `,
      }),
    );
    addMesh(new THREE.Mesh(tubeGeo, material));
  }

  // -------------------------------------------------------------------
  // 7. Slow expanding rings beneath the world
  // -------------------------------------------------------------------
  const ringGeo = new THREE.PlaneGeometry(1, 1);
  disposables.push(ringGeo);
  const ringConfigs = [
    { size: radius * 2.4, y: deckY - 6.5, opacity: 0.5, seed: 0.0 },
    { size: radius * 3.1, y: deckY - 17.0, opacity: 0.34, seed: 0.5 },
  ];
  const ringCount = SHOW_RINGS ? preset.rings : 0;
  for (let i = 0; i < ringCount; i++) {
    const cfg = ringConfigs[i];
    const material = trackMaterial(
      new THREE.ShaderMaterial({
        transparent: true,
        depthWrite: false,
        side: THREE.DoubleSide,
        blending: THREE.AdditiveBlending,
        uniforms: {
          uTime: { value: 0 },
          uNight: { value: night },
          uSeed: { value: cfg.seed },
          uOpacity: { value: cfg.opacity },
          uColorA: { value: new THREE.Color(0x7b6cff) },
          uColorB: { value: new THREE.Color(0x74e6ff) },
        },
        vertexShader: /* glsl */ `
          varying vec2 vUv;
          varying float vDepth;
          void main() {
            vUv = uv;
            vec4 mv = modelViewMatrix * vec4(position, 1.0);
            vDepth = -mv.z;
            gl_Position = projectionMatrix * mv;
          }
        `,
        fragmentShader: /* glsl */ `
          uniform float uTime;
          uniform float uNight;
          uniform float uSeed;
          uniform float uOpacity;
          uniform vec3 uColorA;
          uniform vec3 uColorB;
          varying vec2 vUv;
          varying float vDepth;
          void main() {
            vec2 p = vUv - 0.5;
            float r = length(p) * 2.0;
            float cycle = fract(uTime * 0.026 + uSeed);
            float radius = 0.5 + cycle * 0.46;
            float ring = exp(-pow((r - radius) / 0.022, 2.0));
            float ring2 = exp(-pow((r - radius * 0.82) / 0.014, 2.0)) * 0.6;
            float alpha = (ring + ring2) * (1.0 - cycle) * uOpacity * (0.65 + uNight * 0.5);
            alpha *= 1.0 - smoothstep(160.0, 260.0, vDepth);
            if (alpha < 0.002) discard;
            vec3 col = mix(uColorA, uColorB, cycle);
            gl_FragColor = vec4(col, alpha);
          }
        `,
      }),
    );
    const mesh = new THREE.Mesh(ringGeo, material);
    mesh.rotation.x = -Math.PI / 2;
    mesh.position.set(center.x, cfg.y, center.z);
    mesh.scale.set(cfg.size, cfg.size, 1);
    mesh.renderOrder = 2;
    mesh.frustumCulled = false;
    addMesh(mesh);
  }

  // -------------------------------------------------------------------
  // 7b. Soft halo aura beneath every island (line-free, additive glow)
  // -------------------------------------------------------------------
  // The latest art direction removed every hard ring/outline, but the islands
  // should still sit inside a soft magical halo. These are broad gaussian
  // glows with no thin bands, so they read as light rather than as lines.
  const haloGeo = new THREE.PlaneGeometry(1, 1);
  disposables.push(haloGeo);
  const haloMat = trackMaterial(
    new THREE.ShaderMaterial({
      transparent: true,
      depthWrite: false,
      depthTest: true,
      side: THREE.DoubleSide,
      blending: THREE.AdditiveBlending,
      uniforms: {
        uTime: { value: 0 },
        uNight: { value: night },
        uColorA: { value: new THREE.Color(0xa99bff) },
        uColorB: { value: new THREE.Color(0x7fd8ff) },
        uColorC: { value: new THREE.Color(0x9c86e8) },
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
        uniform float uNight;
        uniform vec3 uColorA;
        uniform vec3 uColorB;
        uniform vec3 uColorC;
        varying vec2 vUv;
        void main() {
          vec2 p = (vUv - 0.5) * 2.0;
          float r = length(p);
          float pulse = 0.85 + 0.15 * sin(uTime * 0.7);
          // Three overlapping wide gaussians: bright soft core, a broad spill
          // just outside the island silhouette, and a very wide ambient wash.
          float core = exp(-pow(r / 0.50, 2.0)) * 0.18;
          float spill = exp(-pow((r - 0.62) / 0.24, 2.0)) * 0.28;
          float wash = exp(-pow(r / 0.90, 2.0)) * 0.06;
          float alpha = (core + spill + wash) * pulse * (0.80 + uNight * 0.25);
          alpha *= 1.0 - smoothstep(0.82, 1.0, r);
          if (alpha < 0.003) discard;
          vec3 col = mix(uColorA, uColorB, smoothstep(0.0, 0.9, r) * 0.5);
          col = mix(col, uColorC, 0.08);
          gl_FragColor = vec4(col, alpha);
        }
      `,
    }),
  );
  for (const anchor of rootAnchors) {
    const islandR = anchor.r || 7;
    const size = islandR * 3.0;
    const halo = new THREE.Mesh(haloGeo, haloMat);
    halo.rotation.x = -Math.PI / 2;
    halo.position.set(anchor.x, deckY - 0.55, anchor.z);
    halo.scale.set(size, size, 1);
    halo.renderOrder = 2;
    halo.frustumCulled = false;
    addMesh(halo);
  }

  // -------------------------------------------------------------------
  // 8. Drifting dream motes + distant sparkles
  // -------------------------------------------------------------------
  function buildParticles(count, { size, spread, yMin, yMax, speed, burst }) {
    const positions = new Float32Array(count * 3);
    const seeds = new Float32Array(count);
    const sizes = new Float32Array(count);
    const mixes = new Float32Array(count);
    for (let i = 0; i < count; i++) {
      const angle = random() * Math.PI * 2;
      const r = Math.sqrt(random()) * spread;
      positions[i * 3] = center.x + Math.cos(angle) * r;
      positions[i * 3 + 1] = range(random, yMin, yMax);
      positions[i * 3 + 2] = center.z + Math.sin(angle) * r;
      seeds[i] = random();
      sizes[i] = range(random, 0.5, 1.6);
      mixes[i] = random();
    }
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(positions, 3));
    geo.setAttribute('aSeed', new THREE.BufferAttribute(seeds, 1));
    geo.setAttribute('aSize', new THREE.BufferAttribute(sizes, 1));
    geo.setAttribute('aMix', new THREE.BufferAttribute(mixes, 1));
    disposables.push(geo);

    const mat = trackMaterial(
      new THREE.ShaderMaterial({
        transparent: true,
        depthWrite: false,
        blending: THREE.AdditiveBlending,
        uniforms: {
          uTime: { value: 0 },
          uNight: { value: night },
          uPixelRatio: { value: pixelRatio },
          uSize: { value: size },
          uSpeed: { value: speed },
          uBurst: { value: burst ? 1 : 0 },
          uColorA: { value: new THREE.Color(0xc9b8ff) },
          uColorB: { value: new THREE.Color(0x8ff0ff) },
          uColorC: { value: new THREE.Color(0xffe6b8) },
        },
        vertexShader: /* glsl */ `
          attribute float aSeed;
          attribute float aSize;
          attribute float aMix;
          uniform float uTime;
          uniform float uPixelRatio;
          uniform float uSize;
          uniform float uSpeed;
          varying float vAlpha;
          varying float vMix;
          varying float vSeed;
          varying float vSpark;
          void main() {
            vec3 p = position;
            float phase = aSeed * 6.2831;
            p.x += sin(uTime * 0.11 * uSpeed + phase) * 1.6;
            p.y += sin(uTime * 0.085 * uSpeed + phase * 1.7) * 1.0;
            p.z += cos(uTime * 0.095 * uSpeed + phase * 1.3) * 1.6;
            vec4 mv = modelViewMatrix * vec4(p, 1.0);
            float dist = max(-mv.z, 0.1);
            gl_PointSize = clamp(uSize * aSize * uPixelRatio * (90.0 / dist), 1.0, 34.0);
            float twinkle = 0.55 + 0.45 * sin(uTime * 1.1 * uSpeed + phase * 4.0);
            vAlpha = twinkle;
            vMix = aMix;
            vSeed = aSeed;
            vSpark = smoothstep(10.0, 40.0, dist) * (1.0 - smoothstep(130.0, 230.0, dist));
            gl_Position = projectionMatrix * mv;
          }
        `,
        fragmentShader: /* glsl */ `
          uniform float uTime;
          uniform float uNight;
          uniform float uBurst;
          uniform vec3 uColorA;
          uniform vec3 uColorB;
          uniform vec3 uColorC;
          varying float vAlpha;
          varying float vMix;
          varying float vSeed;
          varying float vSpark;
          void main() {
            vec2 pc = gl_PointCoord - 0.5;
            float d = length(pc);
            float disc = 1.0 - smoothstep(0.12, 0.5, d);
            disc *= disc;
            float burst = 0.0;
            if (uBurst > 0.5) {
              float cycle = fract(uTime * 0.075 + vSeed);
              burst = smoothstep(0.82, 0.95, cycle) * (1.0 - smoothstep(0.95, 1.0, cycle));
            }
            vec3 col = mix(uColorA, uColorB, vMix);
            col = mix(col, uColorC, step(0.82, vMix) * 0.7);
            col *= 0.85 + uNight * 0.5;
            float alpha = disc * vAlpha * vSpark * (0.55 + burst * 1.4) * (0.7 + uNight * 0.3);
            gl_FragColor = vec4(col, alpha);
          }
        `,
      }),
    );

    const points = new THREE.Points(geo, mat);
    points.frustumCulled = false;
    points.renderOrder = 5;
    group.add(points);
    return points;
  }

  buildParticles(preset.motes, {
    size: 1.5,
    spread: radius * 1.9,
    yMin: deckY - 48,
    yMax: deckY + 4,
    speed: 1,
    burst: false,
  });
  buildParticles(preset.sparkles, {
    size: 1.1,
    spread: radius * 2.3,
    yMin: deckY - 40,
    yMax: deckY - 2,
    speed: 1.6,
    burst: true,
  });

  // -------------------------------------------------------------------
  // 9. Soft purple / cyan under-lighting
  // -------------------------------------------------------------------
  const underLightA = new THREE.PointLight(0x8a76ff, 0, radius * 2.2, 2);
  underLightA.position.set(center.x, deckY - 16, center.z);
  const underLightB = new THREE.PointLight(0x67d9ff, 0, radius * 1.9, 2);
  underLightB.position.set(center.x + radius * 0.6, deckY - 24, center.z - radius * 0.35);
  scene.add(underLightA, underLightB);
  lights.push(
    { light: underLightA, base: 34 },
    { light: underLightB, base: 22 },
  );

  // -------------------------------------------------------------------
  // Lifecycle
  // -------------------------------------------------------------------
  function applyNight(value) {
    night = Math.max(0, Math.min(1, value || 0));
    nightUniforms.forEach((uniform) => { uniform.value = night; });
    lights.forEach(({ light, base }) => {
      light.intensity = base * (0.55 + night * 0.65);
    });
  }

  function update(_time, delta) {
    localTime += Math.min(delta || 0.016, 0.05) * motionScale;
    timeUniforms.forEach((uniform) => { uniform.value = localTime; });
    const breathe = 0.92 + 0.08 * Math.sin(localTime * 0.45);
    lights.forEach(({ light, base }) => {
      light.intensity = base * (0.55 + night * 0.65) * breathe;
    });
  }

  function dispose() {
    scene.remove(group, underLightA, underLightB);
    disposables.forEach((geo) => geo.dispose());
    materials.forEach((mat) => mat.dispose());
    materials.clear();
    meshes.length = 0;
    timeUniforms.length = 0;
    nightUniforms.length = 0;
  }

  applyNight(night);

  return {
    group,
    quality: quality || 'high',
    pixelRatio,
    update,
    setNight: applyNight,
    dispose,
  };
}
