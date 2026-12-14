import * as THREE from 'three';

/* -------------------------------------------------------------------------
   Sky Spa — lightweight magical VFX
   Tuned for the sky_spa_island.glb:
     · animated pool water + ripple bands + soft reflections (shader)
     · flowing waterfall + foam pulse + splash particles
     · steam above the hot spring, low mist over the water
     · sparse white/cyan/lavender motes with fade in/out
     · pool sparkles, drifting leaves, gently swaying trees/bushes
     · pulsing lantern glow and two soft point lights
   Everything is a handful of Points / InstancedMesh / shader materials.
   ------------------------------------------------------------------------- */

const PALETTE = {
  white: new THREE.Color(0xffffff),
  cyan: new THREE.Color(0x9bf4ff),
  cyanDeep: new THREE.Color(0x54d8ff),
  lavender: new THREE.Color(0xd3c1ff),
  purple: new THREE.Color(0xa78bfa),
  warm: new THREE.Color(0xffe2a8),
  waterShallow: new THREE.Color(0xa9f2ee),
  waterDeep: new THREE.Color(0x3fb8c9),
  waterGlow: new THREE.Color(0xdffcff),
};

function rand(a, b) {
  return a + Math.random() * (b - a);
}

function pick(arr) {
  return arr[(Math.random() * arr.length) | 0];
}

const SOFT_VERT = /* glsl */ `
  attribute float aSeed;
  attribute float aSpeed;
  attribute float aSize;
  attribute vec3 aColor;
  uniform float uTime;
  uniform float uPixelRatio;
  uniform float uRise;
  uniform float uDrift;
  varying vec3 vColor;
  varying float vAlpha;

  void main() {
    float t = fract(aSeed + uTime * aSpeed);
    vec3 p = position;
    p.y += uRise * t;
    p.x += sin(uTime * 0.32 + aSeed * 33.0 + position.y * 1.7) * uDrift;
    p.z += cos(uTime * 0.27 + aSeed * 27.0 + position.x * 1.3) * uDrift;
    vec4 mv = modelViewMatrix * vec4(p, 1.0);
    gl_PointSize = aSize * uPixelRatio * (165.0 / max(-mv.z, 0.1)) * (0.72 + 0.28 * t);
    float fade = smoothstep(0.0, 0.2, t) * (1.0 - smoothstep(0.62, 1.0, t));
    vAlpha = fade;
    vColor = aColor;
    gl_Position = projectionMatrix * mv;
  }
`;

const SOFT_FRAG = /* glsl */ `
  uniform float uOpacity;
  varying vec3 vColor;
  varying float vAlpha;
  void main() {
    vec2 p = gl_PointCoord - 0.5;
    float d = length(p);
    if (d > 0.5) discard;
    float a = pow(smoothstep(0.5, 0.0, d), 1.7);
    gl_FragColor = vec4(vColor, a * vAlpha * uOpacity);
  }
`;

function makeSoftPointsMaterial({ opacity = 0.2, rise = 0.8, drift = 0.25, additive = false } = {}) {
  return new THREE.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    blending: additive ? THREE.AdditiveBlending : THREE.NormalBlending,
    uniforms: {
      uTime: { value: 0 },
      uPixelRatio: { value: 1 },
      uOpacity: { value: opacity },
      uRise: { value: rise },
      uDrift: { value: drift },
    },
    vertexShader: SOFT_VERT,
    fragmentShader: SOFT_FRAG,
  });
}

function makeSoftPoints({ positions, colors, seeds, speeds, sizes, material }) {
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geo.setAttribute('aColor', new THREE.Float32BufferAttribute(colors, 3));
  geo.setAttribute('aSeed', new THREE.Float32BufferAttribute(seeds, 1));
  geo.setAttribute('aSpeed', new THREE.Float32BufferAttribute(speeds, 1));
  geo.setAttribute('aSize', new THREE.Float32BufferAttribute(sizes, 1));
  const points = new THREE.Points(geo, material);
  points.frustumCulled = false;
  points.renderOrder = 5;
  return points;
}

function makeLeafGeometry() {
  // Same soft leaf silhouette used by the main pavilion VFX.
  const shape = new THREE.Shape();
  shape.moveTo(0, -0.5);
  shape.bezierCurveTo(0.42, -0.22, 0.34, 0.32, 0, 0.5);
  shape.bezierCurveTo(-0.34, 0.32, -0.42, -0.22, 0, -0.5);
  return new THREE.ShapeGeometry(shape, 6);
}

export function createSpaVFX({ scene, spaRoot, getNight = () => 0 }) {
  spaRoot.updateMatrixWorld(true);

  const root = new THREE.Group();
  root.name = 'SkySpaVFX';
  scene.add(root);

  const uTime = { value: 0 };
  const uNight = { value: 0 };
  const pixelRatio = Math.min(window.devicePixelRatio || 1, 2);

  const spaBox = new THREE.Box3().setFromObject(spaRoot);
  const spaCenter = spaBox.getCenter(new THREE.Vector3());
  const spaSize = spaBox.getSize(new THREE.Vector3());

  const world = (x, y, z) => spaRoot.localToWorld(new THREE.Vector3(x, y, z));

  const meshes = [];
  const swayNodes = [];
  const glowMats = new Map();
  const foamMats = new Map();
  spaRoot.traverse((obj) => {
    if (!obj.isMesh) return;
    meshes.push(obj);
    const mat = Array.isArray(obj.material) ? obj.material[0] : obj.material;
    const matName = mat?.name || '';
    if (/^(Trees_|Garden_Bushes_)/.test(obj.name)) {
      swayNodes.push({
        node: obj,
        baseQuat: obj.quaternion.clone(),
        phase: swayNodes.length * 1.73,
        amp: /^Trees_/.test(obj.name) ? 0.012 : 0.006,
      });
    }
    if (/glow/i.test(matName) && !/water|fall|foam|transparent/i.test(matName) && mat.emissive) {
      if (!glowMats.has(mat.uuid)) {
        glowMats.set(mat.uuid, {
          mat,
          base: mat.emissiveIntensity || 1,
          phase: glowMats.size * 1.37,
        });
      }
    }
    if (/foam/i.test(matName) && mat.emissive) {
      if (!foamMats.has(mat.uuid)) {
        foamMats.set(mat.uuid, { mat, base: mat.emissiveIntensity || 1, phase: foamMats.size * 2.1 });
      }
    }
  });

  /* ---------------------------------------------------------------------
     1 · Water surfaces — animated shader (ripples + soft reflections)
     --------------------------------------------------------------------- */
  // The spa GLB evolved between versions: the pool surface has been tagged as
  // `water_glow` and, more recently, `c48c2d4_transparent_glow`. Rather than
  // hard-coding one name, treat every large flat transparent-glow quad as a
  // candidate and animate the biggest one (the real pool surface).
  const waterCandidates = [];
  spaRoot.traverse((obj) => {
    if (!obj.isMesh) return;
    const matName = (Array.isArray(obj.material) ? obj.material[0] : obj.material)?.name || '';
    if (!/water_glow|transparent_glow/i.test(matName)) return;
    if (/fall|foam|flower/i.test(matName)) return;
    const box = new THREE.Box3().setFromObject(obj);
    if (box.max.y - box.min.y > 0.6) return; // only flat surface layers
    const size = box.getSize(new THREE.Vector3());
    waterCandidates.push({ obj, box, area: size.x * size.z });
  });
  waterCandidates.sort((a, b) => b.area - a.area);

  const waterMeshes = [];
  const waterWorldBox = new THREE.Box3();
  let hasWaterBox = false;
  if (waterCandidates.length) {
    waterMeshes.push(waterCandidates[0].obj);
    waterWorldBox.copy(waterCandidates[0].box);
    hasWaterBox = true;
  }

  const waterCenter = hasWaterBox
    ? waterWorldBox.getCenter(new THREE.Vector3())
    : new THREE.Vector3(spaCenter.x, spaBox.min.y + 1, spaCenter.z);
  const waterRadius = hasWaterBox
    ? Math.max(waterWorldBox.max.x - waterWorldBox.min.x, waterWorldBox.max.z - waterWorldBox.min.z) * 0.5
    : 3;

  const waterUniforms = {
    uTime,
    uNight,
    uCenter: { value: new THREE.Vector2(waterCenter.x, waterCenter.z) },
    uRadius: { value: Math.max(waterRadius, 0.5) },
    uShallow: { value: PALETTE.waterShallow.clone() },
    uDeep: { value: PALETTE.waterDeep.clone() },
    uGlow: { value: PALETTE.waterGlow.clone() },
  };

  const waterMat = new THREE.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    side: THREE.DoubleSide,
    blending: THREE.NormalBlending,
    uniforms: waterUniforms,
    vertexShader: /* glsl */ `
      varying vec3 vWorld;
      void main() {
        vec4 wp = modelMatrix * vec4(position, 1.0);
        vWorld = wp.xyz;
        gl_Position = projectionMatrix * viewMatrix * wp;
      }
    `,
    fragmentShader: /* glsl */ `
      varying vec3 vWorld;
      uniform float uTime;
      uniform float uNight;
      uniform vec2 uCenter;
      uniform float uRadius;
      uniform vec3 uShallow;
      uniform vec3 uDeep;
      uniform vec3 uGlow;

      void main() {
        vec2 p = vWorld.xz;
        float r = length(p - uCenter);

        // Slow concentric ripples expanding from the spring.
        float rings = 0.0;
        for (int i = 0; i < 3; i++) {
          float t = fract(uTime * 0.055 + float(i) * 0.333);
          float rr = mix(0.25, uRadius * 1.05, t);
          float band = smoothstep(0.16, 0.0, abs(r - rr));
          rings += band * (1.0 - t);
        }

        // Gentle surface undulation and sparkle.
        float wave = sin(p.x * 2.3 + uTime * 0.9) * cos(p.y * 2.0 - uTime * 0.75);
        float shimmer = pow(max(0.0, sin(p.x * 6.5 + p.y * 4.7 + uTime * 1.6)), 10.0);
        float caustic = pow(max(0.0, sin(p.x * 4.1 - p.y * 3.3 + uTime * 1.1)), 6.0) * 0.35;

        vec3 col = mix(uDeep, uShallow, 0.5 + 0.5 * wave);
        col = mix(col, uGlow, rings * 0.55 + shimmer * 0.55 + caustic);

        // Soft fresnel sheen reads as a reflection of the pastel sky.
        vec3 viewDir = normalize(cameraPosition - vWorld);
        float fresnel = pow(1.0 - abs(viewDir.y), 3.0);
        col = mix(col, vec3(0.86, 0.96, 1.0), fresnel * 0.35);

        float edge = smoothstep(uRadius, uRadius * 0.72, r);
        float alpha = (0.5 + rings * 0.16 + shimmer * 0.12 + fresnel * 0.09) * edge;
        alpha *= 1.0 - uNight * 0.12;
        gl_FragColor = vec4(col, clamp(alpha, 0.0, 0.8));
      }
    `,
  });

  const waterReplacements = [];
  for (const mesh of waterMeshes) {
    waterReplacements.push({ mesh, original: mesh.material });
    mesh.material = waterMat;
    mesh.renderOrder = 4;
  }

  /* ---------------------------------------------------------------------
     2 · Waterfall — scrolling shader + foam + splash particles
     --------------------------------------------------------------------- */
  const fallMesh = spaRoot.getObjectByName('Waterfall_Rocks_014');
  let fallMat = null;
  let fallOriginal = null;
  let fallBase = null;
  if (fallMesh) {
    const box = new THREE.Box3().setFromObject(fallMesh);
    fallBase = new THREE.Vector3(box.getCenter(new THREE.Vector3()).x, box.min.y + 0.05, box.getCenter(new THREE.Vector3()).z);
    fallMat = new THREE.ShaderMaterial({
      transparent: true,
      depthWrite: false,
      side: THREE.DoubleSide,
      blending: THREE.NormalBlending,
      uniforms: {
        uTime,
        uShallow: { value: new THREE.Color(0xcdeeff) },
        uDeep: { value: new THREE.Color(0x5bc9e6) },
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
        uniform vec3 uShallow;
        uniform vec3 uDeep;
        void main() {
          float flow = vUv.y + uTime * 0.55;
          float ribbons = sin(vUv.x * 5.5 + sin(flow * 5.0) * 1.4);
          float streak = 0.5 + 0.5 * ribbons;
          float foam = pow(max(0.0, sin(vUv.y * 18.0 + uTime * 3.2)), 5.0);
          float edgeX = smoothstep(0.0, 0.24, vUv.x) * smoothstep(1.0, 0.76, vUv.x);
          float edgeY = smoothstep(0.0, 0.1, vUv.y) * smoothstep(1.0, 0.88, vUv.y);
          float alpha = (0.16 + streak * 0.22 + foam * 0.24) * edgeX * edgeY;
          vec3 col = mix(uDeep, uShallow, streak * 0.6 + foam * 0.45);
          gl_FragColor = vec4(col, alpha * 0.78);
        }
      `,
    });
    fallOriginal = fallMesh.material;
    fallMesh.material = fallMat;
    fallMesh.renderOrder = 5;
  } else {
    fallBase = new THREE.Vector3(spaCenter.x, waterCenter.y, spaCenter.z);
  }

  // Waterfall splash — tiny droplets looping up and out.
  const splashCount = 34;
  {
    const pos = [], col = [], seed = [], speed = [], size = [];
    for (let i = 0; i < splashCount; i++) {
      pos.push(
        fallBase.x + rand(-0.45, 0.45),
        fallBase.y + rand(0, 0.12),
        fallBase.z + rand(-0.25, 0.25)
      );
      const c = Math.random() < 0.6 ? PALETTE.white : PALETTE.cyan;
      col.push(c.r, c.g, c.b);
      seed.push(Math.random());
      speed.push(rand(0.45, 0.85));
      size.push(rand(0.5, 1.15));
    }
    const mat = new THREE.ShaderMaterial({
      transparent: true,
      depthWrite: false,
      blending: THREE.NormalBlending,
      uniforms: { uTime, uPixelRatio: { value: pixelRatio } },
      vertexShader: /* glsl */ `
        attribute float aSeed;
        attribute float aSpeed;
        attribute float aSize;
        attribute vec3 aColor;
        uniform float uTime;
        uniform float uPixelRatio;
        varying vec3 vColor;
        varying float vAlpha;
        void main() {
          float t = fract(aSeed + uTime * aSpeed);
          vec3 p = position;
          p.y += sin(t * 3.14159) * 0.42;
          p.x += sin(aSeed * 43.0 + t * 5.0) * 0.22 * t;
          p.z += cos(aSeed * 31.0 + t * 5.0) * 0.22 * t;
          vec4 mv = modelViewMatrix * vec4(p, 1.0);
          gl_PointSize = aSize * uPixelRatio * (120.0 / max(-mv.z, 0.1));
          vAlpha = (1.0 - t) * smoothstep(0.0, 0.1, t) * 0.8;
          vColor = aColor;
          gl_Position = projectionMatrix * mv;
        }
      `,
      fragmentShader: /* glsl */ `
        varying vec3 vColor;
        varying float vAlpha;
        void main() {
          float d = length(gl_PointCoord - 0.5);
          if (d > 0.5) discard;
          float a = pow(smoothstep(0.5, 0.0, d), 2.0);
          gl_FragColor = vec4(vColor, a * vAlpha);
        }
      `,
    });
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    geo.setAttribute('aColor', new THREE.Float32BufferAttribute(col, 3));
    geo.setAttribute('aSeed', new THREE.Float32BufferAttribute(seed, 1));
    geo.setAttribute('aSpeed', new THREE.Float32BufferAttribute(speed, 1));
    geo.setAttribute('aSize', new THREE.Float32BufferAttribute(size, 1));
    const splash = new THREE.Points(geo, mat);
    splash.frustumCulled = false;
    splash.renderOrder = 6;
    root.add(splash);
    root.userData._splash = { geo, mat };
  }

  /* ---------------------------------------------------------------------
     3 · Steam above the hot spring + low mist over the water
     --------------------------------------------------------------------- */
  const steamMat = makeSoftPointsMaterial({ opacity: 0.13, rise: 1.5, drift: 0.32, additive: false });
  {
    const count = 34;
    const pos = [], col = [], seed = [], speed = [], size = [];
    const steamColors = [PALETTE.white, PALETTE.white, PALETTE.lavender];
    for (let i = 0; i < count; i++) {
      const a = Math.random() * Math.PI * 2;
      const r = Math.sqrt(Math.random()) * waterRadius * 0.85;
      pos.push(waterCenter.x + Math.cos(a) * r, waterCenter.y + 0.1, waterCenter.z + Math.sin(a) * r);
      const c = pick(steamColors);
      col.push(c.r, c.g, c.b);
      seed.push(Math.random());
      speed.push(rand(0.025, 0.06));
      size.push(rand(1.4, 3.1));
    }
    const points = makeSoftPoints({ positions: pos, colors: col, seeds: seed, speeds: speed, sizes: size, material: steamMat });
    root.add(points);
  }

  const mistMat = makeSoftPointsMaterial({ opacity: 0.07, rise: 0.22, drift: 0.5, additive: false });
  {
    const count = 12;
    const pos = [], col = [], seed = [], speed = [], size = [];
    for (let i = 0; i < count; i++) {
      const a = Math.random() * Math.PI * 2;
      const r = rand(waterRadius * 0.55, waterRadius * 1.15);
      pos.push(waterCenter.x + Math.cos(a) * r, waterCenter.y + rand(-0.06, 0.12), waterCenter.z + Math.sin(a) * r);
      const c = Math.random() < 0.5 ? PALETTE.lavender : PALETTE.white;
      col.push(c.r, c.g, c.b);
      seed.push(Math.random());
      speed.push(rand(0.01, 0.03));
      size.push(rand(2.6, 4.2));
    }
    const points = makeSoftPoints({ positions: pos, colors: col, seeds: seed, speeds: speed, sizes: size, material: mistMat });
    root.add(points);
  }

  /* ---------------------------------------------------------------------
     4 · Sparse magical motes around the spa island
     --------------------------------------------------------------------- */
  const magicCount = 110;
  const magicUniforms = {
    uTime,
    uPixelRatio: { value: pixelRatio },
    uNight,
    uBottom: { value: spaBox.min.y + 0.4 },
    uTop: { value: spaBox.max.y + 0.5 },
  };
  const magicMat = new THREE.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    uniforms: magicUniforms,
    vertexShader: /* glsl */ `
      attribute float aSeed;
      attribute float aSize;
      attribute float aSpeed;
      attribute vec3 aColor;
      uniform float uTime;
      uniform float uPixelRatio;
      uniform float uBottom;
      uniform float uTop;
      varying vec3 vColor;
      varying float vAlpha;
      void main() {
        float phase = fract(aSeed + uTime * aSpeed);
        float y = mix(uBottom, uTop, phase);
        vec3 p = position;
        p.y = y;
        p.x += sin(uTime * 0.22 + aSeed * 41.0) * 0.55;
        p.z += cos(uTime * 0.19 + aSeed * 29.0) * 0.55;
        vec4 mv = modelViewMatrix * vec4(p, 1.0);
        float twinkle = 0.55 + 0.45 * sin(uTime * 1.4 + aSeed * 62.0);
        gl_PointSize = aSize * uPixelRatio * (135.0 / max(-mv.z, 0.1)) * (0.72 + 0.28 * twinkle);
        float fade = smoothstep(0.0, 0.14, phase) * (1.0 - smoothstep(0.78, 1.0, phase));
        vAlpha = fade * (0.28 + 0.38 * twinkle);
        vColor = aColor;
        gl_Position = projectionMatrix * mv;
      }
    `,
    fragmentShader: /* glsl */ `
      varying vec3 vColor;
      varying float vAlpha;
      void main() {
        float d = length(gl_PointCoord - 0.5);
        if (d > 0.5) discard;
        float core = smoothstep(0.5, 0.0, d);
        gl_FragColor = vec4(mix(vColor, vec3(1.0), pow(core, 6.0) * 0.6), pow(core, 2.2) * vAlpha);
      }
    `,
  });
  {
    const pos = [], col = [], seed = [], size = [], speed = [];
    const palette = [PALETTE.white, PALETTE.cyan, PALETTE.lavender, PALETTE.cyanDeep, PALETTE.warm];
    for (let i = 0; i < magicCount; i++) {
      const nearSpa = Math.random() < 0.7;
      const rx = nearSpa ? rand(1.5, 8.5) : rand(8.5, 12);
      const rz = nearSpa ? rand(1.5, 8.5) : rand(8.5, 12);
      pos.push(
        spaCenter.x + (Math.random() < 0.5 ? -rx : rx),
        0,
        spaCenter.z + (Math.random() < 0.5 ? -rz : rz)
      );
      const c = pick(palette);
      col.push(c.r, c.g, c.b);
      seed.push(Math.random());
      size.push(rand(0.5, 1.4));
      speed.push(rand(0.008, 0.022));
    }
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    geo.setAttribute('aColor', new THREE.Float32BufferAttribute(col, 3));
    geo.setAttribute('aSeed', new THREE.Float32BufferAttribute(seed, 1));
    geo.setAttribute('aSize', new THREE.Float32BufferAttribute(size, 1));
    geo.setAttribute('aSpeed', new THREE.Float32BufferAttribute(speed, 1));
    const points = new THREE.Points(geo, magicMat);
    points.frustumCulled = false;
    points.renderOrder = 5;
    root.add(points);
  }

  /* ---------------------------------------------------------------------
     5 · Tiny sparkles around the pool
     --------------------------------------------------------------------- */
  const sparkleMat = new THREE.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    uniforms: { uTime, uPixelRatio: { value: pixelRatio }, uNight },
    vertexShader: /* glsl */ `
      attribute float aSeed;
      attribute float aSize;
      attribute float aSpin;
      attribute vec3 aColor;
      uniform float uTime;
      uniform float uPixelRatio;
      varying vec3 vColor;
      varying float vAlpha;
      varying float vRot;
      void main() {
        vec3 p = position;
        p.y += sin(uTime * 0.8 + aSeed * 24.0) * 0.1;
        vec4 mv = modelViewMatrix * vec4(p, 1.0);
        float blink = sin(uTime * (0.8 + aSeed * 1.6) + aSeed * 52.0);
        float twinkle = pow(max(blink, 0.0), 3.0);
        gl_PointSize = aSize * uPixelRatio * (95.0 / max(-mv.z, 0.1)) * (0.55 + 0.7 * twinkle);
        vAlpha = (0.1 + 0.9 * twinkle) * 0.85;
        vRot = uTime * aSpin + aSeed * 6.2831;
        vColor = aColor;
        gl_Position = projectionMatrix * mv;
      }
    `,
    fragmentShader: /* glsl */ `
      varying vec3 vColor;
      varying float vAlpha;
      varying float vRot;
      void main() {
        vec2 p = gl_PointCoord - 0.5;
        float c = cos(vRot);
        float s = sin(vRot);
        p = mat2(c, -s, s, c) * p;
        float starV = smoothstep(0.1, 0.0, abs(p.x)) * smoothstep(0.5, 0.0, abs(p.y));
        float starH = smoothstep(0.1, 0.0, abs(p.y)) * smoothstep(0.5, 0.0, abs(p.x));
        float star = max(starV, starH);
        float halo = smoothstep(0.5, 0.0, length(p)) * 0.26;
        float alpha = (star + halo) * vAlpha;
        if (alpha < 0.004) discard;
        gl_FragColor = vec4(mix(vColor, vec3(1.0), star * 0.5), alpha);
      }
    `,
  });
  {
    const count = 48;
    const pos = [], col = [], seed = [], size = [], spin = [];
    for (let i = 0; i < count; i++) {
      const a = Math.random() * Math.PI * 2;
      const r = rand(waterRadius * 0.5, waterRadius * 1.18);
      pos.push(
        waterCenter.x + Math.cos(a) * r,
        waterCenter.y + rand(0.02, 0.55),
        waterCenter.z + Math.sin(a) * r
      );
      const c = Math.random() < 0.6 ? PALETTE.white : Math.random() < 0.5 ? PALETTE.cyan : PALETTE.warm;
      col.push(c.r, c.g, c.b);
      seed.push(Math.random());
      size.push(rand(0.55, 1.3));
      spin.push(rand(-1.6, 1.6));
    }
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    geo.setAttribute('aColor', new THREE.Float32BufferAttribute(col, 3));
    geo.setAttribute('aSeed', new THREE.Float32BufferAttribute(seed, 1));
    geo.setAttribute('aSize', new THREE.Float32BufferAttribute(size, 1));
    geo.setAttribute('aSpin', new THREE.Float32BufferAttribute(spin, 1));
    const sparkles = new THREE.Points(geo, sparkleMat);
    sparkles.frustumCulled = false;
    sparkles.renderOrder = 6;
    root.add(sparkles);
  }

  /* ---------------------------------------------------------------------
     6 · Drifting leaves around the spa trees
     --------------------------------------------------------------------- */
  const treeBoxes = [];
  spaRoot.traverse((obj) => {
    if (/^Trees_/.test(obj.name)) {
      const b = new THREE.Box3().setFromObject(obj);
      treeBoxes.push({ x: (b.min.x + b.max.x) / 2, y: b.max.y - (b.max.y - b.min.y) * 0.25, z: (b.min.z + b.max.z) / 2, r: Math.max(b.max.x - b.min.x, b.max.z - b.min.z) * 0.5 });
    }
  });
  if (treeBoxes.length === 0) {
    treeBoxes.push({ x: spaCenter.x, y: spaBox.max.y * 0.6, z: spaCenter.z, r: 1.2 });
  }

  const leafGeo = makeLeafGeometry();
  const leafMat = new THREE.MeshToonMaterial({
    color: 0xffffff,
    side: THREE.DoubleSide,
  });
  const leafCount = 40;
  const leaves = new THREE.InstancedMesh(leafGeo, leafMat, leafCount);
  leaves.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
  leaves.frustumCulled = false;
  leaves.renderOrder = 3;
  const leafData = [];
  const leafPalette = [new THREE.Color(0xb8e8c8), new THREE.Color(0xa9e6e0), new THREE.Color(0xc9c2ff), new THREE.Color(0xd8f0c8)];
  const dummy = new THREE.Object3D();
  for (let i = 0; i < leafCount; i++) {
    const anchor = pick(treeBoxes);
    leafData.push({
      anchor,
      angle: Math.random() * Math.PI * 2,
      radius: anchor.r * rand(0.7, 1.7),
      phase: Math.random() * 20,
      speed: rand(0.18, 0.42),
      fall: rand(0.16, 0.34),
      spin: new THREE.Vector3(rand(-1.2, 1.2), rand(-1.2, 1.2), rand(-1.2, 1.2)),
      scale: rand(0.1, 0.18),
    });
    leaves.setColorAt(i, pick(leafPalette));
  }
  leaves.instanceColor.needsUpdate = true;
  root.add(leaves);

  /* ---------------------------------------------------------------------
     7 · Soft light accents (sun-filled pool + cyan waterfall glow)
     --------------------------------------------------------------------- */
  const poolLight = new THREE.PointLight(0xffe2b0, 1.2, 10, 1.8);
  poolLight.position.set(waterCenter.x, waterCenter.y + 1.4, waterCenter.z);
  root.add(poolLight);

  const fallLight = new THREE.PointLight(0x9be8ff, 0.9, 8, 1.9);
  fallLight.position.set(fallBase.x, fallBase.y + 0.8, fallBase.z);
  root.add(fallLight);

  /* ---------------------------------------------------------------------
     Animation
     --------------------------------------------------------------------- */
  const tmpPos = new THREE.Vector3();
  const tmpQuat = new THREE.Quaternion();
  const tmpEuler = new THREE.Euler();
  const tmpScale = new THREE.Vector3();
  const tmpMatrix = new THREE.Matrix4();
  const swayQuat = new THREE.Quaternion();

  function updateLeaves(dt) {
    for (let i = 0; i < leafCount; i++) {
      const l = leafData[i];
      const t = uTime.value * l.speed + l.phase;
      const ang = l.angle + t * 0.5;
      const rad = l.radius * (0.8 + 0.2 * Math.sin(t * 0.8 + l.phase));
      const fallRange = 2.2;
      const fall = ((t * l.fall) % fallRange + fallRange) % fallRange;
      tmpPos.set(
        l.anchor.x + Math.cos(ang) * rad,
        l.anchor.y - fall + Math.sin(t * 1.5) * 0.1,
        l.anchor.z + Math.sin(ang) * rad
      );
      tmpEuler.set(
        Math.sin(t * 1.1) * 0.9 + t * l.spin.x * 0.3,
        t * l.spin.y * 0.45,
        Math.cos(t * 0.9) * 0.8 + t * l.spin.z * 0.3
      );
      tmpQuat.setFromEuler(tmpEuler);
      tmpScale.setScalar(l.scale);
      tmpMatrix.compose(tmpPos, tmpQuat, tmpScale);
      leaves.setMatrixAt(i, tmpMatrix);
    }
    leaves.instanceMatrix.needsUpdate = true;
  }

  function updateSway() {
    for (const s of swayNodes) {
      const t = uTime.value;
      tmpEuler.set(
        Math.sin(t * 0.45 + s.phase) * s.amp * 0.6,
        0,
        Math.sin(t * 0.37 + s.phase * 1.4) * s.amp
      );
      swayQuat.setFromEuler(tmpEuler);
      s.node.quaternion.copy(s.baseQuat).multiply(swayQuat);
    }
  }

  function update(elapsed, dt) {
    uTime.value = elapsed;
    const night = getNight();
    uNight.value = night;

    updateSway();
    updateLeaves(dt);

    for (const g of glowMats.values()) {
      g.mat.emissiveIntensity = g.base * (0.82 + 0.18 * Math.sin(elapsed * 1.15 + g.phase));
    }
    for (const f of foamMats.values()) {
      f.mat.emissiveIntensity = f.base * (0.85 + 0.35 * Math.sin(elapsed * 2.4 + f.phase));
    }

    poolLight.intensity = (1.0 + night * 0.8) * (0.9 + 0.1 * Math.sin(elapsed * 1.1));
    fallLight.intensity = (0.8 + night * 0.7) * (0.85 + 0.15 * Math.sin(elapsed * 1.7 + 1.4));
  }

  function dispose() {
    scene.remove(root);
    root.traverse((obj) => {
      if (obj.geometry) obj.geometry.dispose();
      const mats = Array.isArray(obj.material) ? obj.material : obj.material ? [obj.material] : [];
      for (const m of mats) m.dispose();
    });
    waterMat.dispose();
    if (fallMat) fallMat.dispose();
    steamMat.dispose();
    mistMat.dispose();
    magicMat.dispose();
    sparkleMat.dispose();
    leafGeo.dispose();
    leafMat.dispose();
    poolLight.dispose?.();
    fallLight.dispose?.();
    for (const r of waterReplacements) r.mesh.material = r.original;
    if (fallMesh && fallOriginal) fallMesh.material = fallOriginal;
    root.clear();
  }

  return { root, update, dispose };
}
