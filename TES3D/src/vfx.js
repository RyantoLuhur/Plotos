import * as THREE from 'three';

/* -------------------------------------------------------------------------
   Plotos Floating Pavilion — Magical VFX layer
   Anchored to the real GLB node hierarchy:
     Entrance_Gate_Arch · Entablature_Ring_NoRoof · Tree_Large_* · Tree_Small_*
     Decorative_Elements/StairLamp_* · IslandRock_Underside
   Everything is GPU-instanced or shader-driven and owned by a single group,
   so it can be disposed cleanly.
   ------------------------------------------------------------------------- */

const PALETTE = {
  gold: new THREE.Color(0xffd37a),
  goldDeep: new THREE.Color(0xffb347),
  white: new THREE.Color(0xffffff),
  cyan: new THREE.Color(0x9bf4ff),
  cyanDeep: new THREE.Color(0x54d8ff),
  lavender: new THREE.Color(0xd3c1ff),
  purple: new THREE.Color(0xa78bfa),
  leaf: new THREE.Color(0xb8e8c8),
  leafCyan: new THREE.Color(0xa9e6e0),
  leafLavender: new THREE.Color(0xc9c2ff),
};

const GLSL_NOISE = /* glsl */ `
  float hash21(vec2 p) {
    p = fract(p * vec2(123.34, 456.21));
    p += dot(p, p + 45.32);
    return fract(p.x * p.y);
  }
  float vnoise(vec2 p) {
    vec2 i = floor(p);
    vec2 f = fract(p);
    vec2 u = f * f * (3.0 - 2.0 * f);
    return mix(
      mix(hash21(i), hash21(i + vec2(1.0, 0.0)), u.x),
      mix(hash21(i + vec2(0.0, 1.0)), hash21(i + vec2(1.0, 1.0)), u.x),
      u.y
    );
  }
  float fbm(vec2 p) {
    float v = 0.0;
    float a = 0.5;
    for (int i = 0; i < 5; i++) {
      v += a * vnoise(p);
      p = p * 2.03 + 17.13;
      a *= 0.5;
    }
    return v;
  }
`;

function rand(a, b) {
  return a + Math.random() * (b - a);
}

function pick(arr) {
  return arr[(Math.random() * arr.length) | 0];
}

function makeGradientMap() {
  const data = new Uint8Array([38, 96, 168, 232, 255]);
  const tex = new THREE.DataTexture(data, data.length, 1, THREE.RedFormat);
  tex.minFilter = THREE.NearestFilter;
  tex.magFilter = THREE.NearestFilter;
  tex.generateMipmaps = false;
  tex.needsUpdate = true;
  return tex;
}

function disposeObject(root) {
  const geometries = new Set();
  const materials = new Set();
  const textures = new Set();
  root.traverse((obj) => {
    if (obj.geometry) geometries.add(obj.geometry);
    const mats = Array.isArray(obj.material) ? obj.material : [obj.material];
    mats.forEach((m) => {
      if (!m) return;
      materials.add(m);
      ['map', 'alphaMap', 'emissiveMap', 'gradientMap', 'normalMap', 'roughnessMap'].forEach((key) => {
        if (m[key]) textures.add(m[key]);
      });
    });
  });
  geometries.forEach((g) => g.dispose());
  materials.forEach((m) => m.dispose());
  textures.forEach((t) => t.dispose());
}

export function createFantasyVFX({
  scene,
  camera,
  renderer,
  pavilion,
  floorY,
  entrance = null,
  getNight = () => 0,
}) {
  const root = new THREE.Group();
  root.name = 'FantasyVFX';
  scene.add(root);

  const uTime = { value: 0 };
  const uNight = { value: 0 };
  const uPixelRatio = { value: renderer.getPixelRatio() };

  const bounds = new THREE.Box3().setFromObject(pavilion);
  const center = bounds.getCenter(new THREE.Vector3());
  const size = bounds.getSize(new THREE.Vector3());
  const islandRadius = Math.max(size.x, size.z) * 0.5;
  const topY = bounds.max.y;
  const bottomY = bounds.min.y;

  const gateNode = pavilion.getObjectByName('Entrance_Gate_Arch');
  let gateBox;
  if (gateNode) {
    gateBox = new THREE.Box3().setFromObject(gateNode);
  } else if (entrance) {
    // Academy GLB has no named gate: place the portal on the front (+Z) face
    // so it sits where the bridge meets the building.
    gateBox = new THREE.Box3(
      new THREE.Vector3(entrance.x - 1.7, floorY, entrance.z - 0.2),
      new THREE.Vector3(entrance.x + 1.7, floorY + 3.6, entrance.z + 0.2)
    );
  } else {
    gateBox = new THREE.Box3(
      new THREE.Vector3(-1.2, floorY, bounds.min.z),
      new THREE.Vector3(1.2, floorY + 2.4, bounds.min.z + 1)
    );
  }
  const gateCenter = gateBox.getCenter(new THREE.Vector3());
  const gateSize = gateBox.getSize(new THREE.Vector3());

  // Work out which way the gate opening actually faces. Some buildings use a
  // gate that is wide along Z and thin along X (it faces the bridge sideways),
  // so a +Z-facing portal plane would float beside the arch instead of inside
  // it. Pick the thin axis, face the portal toward the world centre, and size
  // it to the opening.
  const gateFacesX = gateSize.x < gateSize.z;
  const outwardSign = gateFacesX
    ? (Math.sign(center.x - gateCenter.x) || 1)
    : (Math.sign(center.z - gateCenter.z) || 1);
  const portalPos = new THREE.Vector3();
  let portalRotY = 0;
  let portalWidth;
  let portalHeight;
  if (gateFacesX) {
    portalWidth = Math.max(gateSize.z * 0.64, 1.15);
    portalHeight = Math.max(gateSize.y * 0.8, 1.7);
    portalPos.set(
      gateCenter.x + outwardSign * (gateSize.x * 0.5 + 0.05),
      gateCenter.y,
      gateCenter.z
    );
    portalRotY = outwardSign > 0 ? Math.PI / 2 : -Math.PI / 2;
  } else {
    portalWidth = Math.max(gateSize.x * 0.58, 1.15);
    portalHeight = Math.max(gateSize.y * 0.8, 1.7);
    portalPos.set(
      gateCenter.x,
      gateCenter.y,
      gateCenter.z + outwardSign * (gateSize.z * 0.5 + 0.05)
    );
    portalRotY = outwardSign > 0 ? 0 : Math.PI;
  }
  const portalNormal = gateFacesX
    ? new THREE.Vector3(outwardSign, 0, 0)
    : new THREE.Vector3(0, 0, outwardSign);
  const portalRight = gateFacesX
    ? new THREE.Vector3(0, 0, 1)
    : new THREE.Vector3(1, 0, 0);

  const roofNode = pavilion.getObjectByName('Entablature_Ring_NoRoof');
  const roofBox = roofNode
    ? new THREE.Box3().setFromObject(roofNode)
    : new THREE.Box3(
        new THREE.Vector3(center.x - islandRadius * 0.5, topY - 1.4, center.z - islandRadius * 0.5),
        new THREE.Vector3(center.x + islandRadius * 0.5, topY - 0.4, center.z + islandRadius * 0.5)
      );
  const roofCenter = roofBox.getCenter(new THREE.Vector3());

  /* =====================================================================
     1 · MAGICAL FLOATING PARTICLES (gold · white · cyan · lavender)
     ===================================================================== */
  // Kept deliberately light (100–150) so the merged four-island world stays
  // smooth on mobile; the dedicated hub layer adds its own small budget.
  const magicCount = 140;
  const mPos = new Float32Array(magicCount * 3);
  const mSeed = new Float32Array(magicCount);
  const mSize = new Float32Array(magicCount);
  const mSpeed = new Float32Array(magicCount);
  const mColor = new Float32Array(magicCount * 3);
  const magicPalette = [
    PALETTE.gold,
    PALETTE.white,
    PALETTE.cyan,
    PALETTE.lavender,
    PALETTE.goldDeep,
    PALETTE.purple,
  ];
  for (let i = 0; i < magicCount; i++) {
    const nearTemple = Math.random() < 0.55;
    const r = nearTemple ? Math.sqrt(Math.random()) * islandRadius * 0.78 : rand(islandRadius * 0.55, islandRadius * 1.15);
    const a = Math.random() * Math.PI * 2;
    mPos[i * 3] = center.x + Math.cos(a) * r;
    mPos[i * 3 + 1] = 0;
    mPos[i * 3 + 2] = center.z + Math.sin(a) * r;
    mSeed[i] = Math.random();
    mSize[i] = rand(0.42, 1.35);
    mSpeed[i] = rand(0.006, 0.022);
    const c = pick(magicPalette);
    mColor[i * 3] = c.r;
    mColor[i * 3 + 1] = c.g;
    mColor[i * 3 + 2] = c.b;
  }
  const magicGeo = new THREE.BufferGeometry();
  magicGeo.setAttribute('position', new THREE.BufferAttribute(mPos, 3));
  magicGeo.setAttribute('aSeed', new THREE.BufferAttribute(mSeed, 1));
  magicGeo.setAttribute('aSize', new THREE.BufferAttribute(mSize, 1));
  magicGeo.setAttribute('aSpeed', new THREE.BufferAttribute(mSpeed, 1));
  magicGeo.setAttribute('aColor', new THREE.BufferAttribute(mColor, 3));

  const magicMat = new THREE.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    uniforms: {
      uTime,
      uNight,
      uPixelRatio,
      uBottom: { value: bottomY + 0.25 },
      uTop: { value: topY + 0.9 },
    },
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
        float wob = uTime * (0.25 + aSeed * 0.35);
        vec3 p = position;
        p.y = y;
        p.x += sin(wob + aSeed * 41.0) * (0.45 + aSeed * 0.7);
        p.z += cos(wob * 0.86 + aSeed * 29.0) * (0.45 + aSeed * 0.7);
        vec4 mv = modelViewMatrix * vec4(p, 1.0);
        float twinkle = 0.55 + 0.45 * sin(uTime * 1.7 + aSeed * 62.0);
        gl_PointSize = aSize * uPixelRatio * (150.0 / max(-mv.z, 0.1)) * (0.75 + 0.25 * twinkle);
        float fade = smoothstep(0.0, 0.12, phase) * (1.0 - smoothstep(0.78, 1.0, phase));
        vAlpha = fade * (0.32 + 0.42 * twinkle);
        vColor = aColor;
        gl_Position = projectionMatrix * mv;
      }
    `,
    fragmentShader: /* glsl */ `
      varying vec3 vColor;
      varying float vAlpha;
      void main() {
        vec2 p = gl_PointCoord - 0.5;
        float d = length(p);
        if (d > 0.5) discard;
        float core = smoothstep(0.5, 0.0, d);
        float glow = pow(core, 2.4);
        vec3 col = mix(vColor, vec3(1.0), pow(core, 8.0) * 0.65);
        gl_FragColor = vec4(col, glow * vAlpha);
      }
    `,
  });
  const magicParticles = new THREE.Points(magicGeo, magicMat);
  magicParticles.frustumCulled = false;
  magicParticles.renderOrder = 5;
  root.add(magicParticles);

  /* =====================================================================
     2 · GOLDEN STAR SPARKLES around roof + golden ornaments
     ===================================================================== */
  const sparkCount = 230;
  const sPos = new Float32Array(sparkCount * 3);
  const sSeed = new Float32Array(sparkCount);
  const sSize = new Float32Array(sparkCount);
  const sSpin = new Float32Array(sparkCount);
  const sColor = new Float32Array(sparkCount * 3);
  const roofRadius = Math.max(roofBox.max.x - roofBox.min.x, roofBox.max.z - roofBox.min.z) * 0.5;
  for (let i = 0; i < sparkCount; i++) {
    const onRoof = Math.random() < 0.72;
    if (onRoof) {
      const a = Math.random() * Math.PI * 2;
      const r = roofRadius * rand(0.9, 1.12);
      sPos[i * 3] = roofCenter.x + Math.cos(a) * r;
      sPos[i * 3 + 1] = roofCenter.y + rand(-0.25, 0.55);
      sPos[i * 3 + 2] = roofCenter.z + Math.sin(a) * r;
    } else {
      const a = Math.random() * Math.PI * 2;
      const r = islandRadius * Math.sqrt(Math.random()) * 0.62;
      sPos[i * 3] = center.x + Math.cos(a) * r;
      sPos[i * 3 + 1] = rand(floorY + 0.4, topY);
      sPos[i * 3 + 2] = center.z + Math.sin(a) * r;
    }
    sSeed[i] = Math.random();
    sSize[i] = rand(0.7, 1.9);
    sSpin[i] = rand(-1.8, 1.8);
    const c = Math.random() < 0.55 ? PALETTE.gold : Math.random() < 0.6 ? PALETTE.white : PALETTE.goldDeep;
    sColor[i * 3] = c.r;
    sColor[i * 3 + 1] = c.g;
    sColor[i * 3 + 2] = c.b;
  }
  const sparkGeo = new THREE.BufferGeometry();
  sparkGeo.setAttribute('position', new THREE.BufferAttribute(sPos, 3));
  sparkGeo.setAttribute('aSeed', new THREE.BufferAttribute(sSeed, 1));
  sparkGeo.setAttribute('aSize', new THREE.BufferAttribute(sSize, 1));
  sparkGeo.setAttribute('aSpin', new THREE.BufferAttribute(sSpin, 1));
  sparkGeo.setAttribute('aColor', new THREE.BufferAttribute(sColor, 3));

  const sparkMat = new THREE.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    uniforms: { uTime, uNight, uPixelRatio },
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
        p.y += sin(uTime * 0.7 + aSeed * 31.0) * 0.14;
        vec4 mv = modelViewMatrix * vec4(p, 1.0);
        float blink = sin(uTime * (0.9 + aSeed * 1.8) + aSeed * 47.0);
        float twinkle = pow(max(blink, 0.0), 3.0);
        gl_PointSize = aSize * uPixelRatio * (95.0 / max(-mv.z, 0.1)) * (0.55 + 0.65 * twinkle);
        vAlpha = (0.12 + 0.88 * twinkle) * (0.65 + 0.35 * sin(uTime * 0.9 + aSeed * 17.0));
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
        float starV = smoothstep(0.09, 0.0, abs(p.x)) * smoothstep(0.5, 0.0, abs(p.y));
        float starH = smoothstep(0.09, 0.0, abs(p.y)) * smoothstep(0.5, 0.0, abs(p.x));
        float diag = smoothstep(0.055, 0.0, abs(p.x + p.y)) * smoothstep(0.38, 0.0, abs(p.x - p.y));
        float star = max(max(starV, starH), diag * 0.65);
        float halo = smoothstep(0.5, 0.0, length(p)) * 0.28;
        float alpha = (star + halo) * vAlpha;
        if (alpha < 0.003) discard;
        gl_FragColor = vec4(mix(vColor, vec3(1.0), star * 0.55), alpha);
      }
    `,
  });
  const sparkles = new THREE.Points(sparkGeo, sparkMat);
  sparkles.frustumCulled = false;
  sparkles.renderOrder = 6;
  root.add(sparkles);

  /* =====================================================================
     3 · PORTAL ENERGY — glowing gate plane + rising cyan motes
     ===================================================================== */
  const portalMat = new THREE.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    side: THREE.DoubleSide,
    blending: THREE.AdditiveBlending,
    uniforms: {
      uTime,
      uNight,
      uCyan: { value: PALETTE.cyanDeep.clone() },
      uLavender: { value: PALETTE.purple.clone() },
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
      uniform vec3 uCyan;
      uniform vec3 uLavender;
      ${GLSL_NOISE}
      void main() {
        vec2 p = (vUv - 0.5) * vec2(2.0, 1.9);
        float r = length(p);
        float ang = atan(p.y, p.x);
        float swirl = fbm(vec2(ang * 1.6 + r * 5.0 - uTime * 0.55, r * 5.5 + uTime * 0.22));
        float body = smoothstep(1.0, 0.62, r);
        float rim = exp(-pow((r - 0.68) / 0.075, 2.0));
        float core = exp(-r * r * 4.2);
        float pulse = 0.82 + 0.18 * sin(uTime * 1.5);
        float energy = body * (0.18 + swirl * 0.55) + rim * 0.55 + core * 0.28;
        vec3 col = mix(uCyan, uLavender, clamp(swirl * 0.8 + r * 0.35, 0.0, 1.0));
        col = mix(col, vec3(0.90, 0.97, 1.0), core * 0.35 + rim * 0.12);
        float alpha = energy * pulse * (0.42 + uNight * 0.2);
        gl_FragColor = vec4(col, alpha);
      }
    `,
  });
  const portal = new THREE.Mesh(new THREE.PlaneGeometry(portalWidth, portalHeight, 1, 1), portalMat);
  portal.position.copy(portalPos);
  portal.rotation.y = portalRotY;
  portal.renderOrder = 7;
  root.add(portal);

  const portalCount = 240;
  const ppPos = new Float32Array(portalCount * 3);
  const ppSeed = new Float32Array(portalCount);
  const ppAngle = new Float32Array(portalCount);
  const ppRadius = new Float32Array(portalCount);
  const ppSpeed = new Float32Array(portalCount);
  const ppSize = new Float32Array(portalCount);
  for (let i = 0; i < portalCount; i++) {
    ppPos[i * 3] = 0;
    ppPos[i * 3 + 1] = 0;
    ppPos[i * 3 + 2] = 0;
    ppSeed[i] = Math.random();
    ppAngle[i] = Math.random() * Math.PI * 2;
    ppRadius[i] = rand(0.22, Math.max(portalWidth * 0.85, 1.0));
    ppSpeed[i] = rand(0.06, 0.16);
    ppSize[i] = rand(0.5, 1.6);
  }
  const portalParticleGeo = new THREE.BufferGeometry();
  portalParticleGeo.setAttribute('position', new THREE.BufferAttribute(ppPos, 3));
  portalParticleGeo.setAttribute('aSeed', new THREE.BufferAttribute(ppSeed, 1));
  portalParticleGeo.setAttribute('aAngle', new THREE.BufferAttribute(ppAngle, 1));
  portalParticleGeo.setAttribute('aRadius', new THREE.BufferAttribute(ppRadius, 1));
  portalParticleGeo.setAttribute('aSpeed', new THREE.BufferAttribute(ppSpeed, 1));
  portalParticleGeo.setAttribute('aSize', new THREE.BufferAttribute(ppSize, 1));

  const portalParticleMat = new THREE.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    uniforms: {
      uTime,
      uNight,
      uPixelRatio,
      uCenter: { value: portalPos.clone() },
      uRight: { value: portalRight.clone() },
      uNormal: { value: portalNormal.clone() },
      uBottom: { value: portalPos.y - portalHeight * 0.5 + 0.12 },
      uTop: { value: portalPos.y + portalHeight * 0.5 - 0.12 },
      uCyan: { value: PALETTE.cyan.clone() },
    },
    vertexShader: /* glsl */ `
      attribute float aSeed;
      attribute float aAngle;
      attribute float aRadius;
      attribute float aSpeed;
      attribute float aSize;
      uniform float uTime;
      uniform float uNight;
      uniform float uPixelRatio;
      uniform vec3 uCenter;
      uniform vec3 uRight;
      uniform vec3 uNormal;
      uniform float uBottom;
      uniform float uTop;
      varying float vAlpha;
      void main() {
        float t = fract(aSeed + uTime * aSpeed);
        float y = mix(uBottom, uTop, t);
        float rr = mix(aRadius, 0.05, smoothstep(0.28, 1.0, t));
        float ang = aAngle + t * 5.5;
        vec3 p = vec3(uCenter.x, y, uCenter.z)
          + uRight * (cos(ang) * rr)
          + uNormal * (sin(ang) * rr * 0.35);
        vec4 mv = modelViewMatrix * vec4(p, 1.0);
        gl_PointSize = aSize * uPixelRatio * (105.0 / max(-mv.z, 0.1));
        float fade = smoothstep(0.0, 0.16, t) * (1.0 - smoothstep(0.82, 1.0, t));
        vAlpha = fade * (0.35 + uNight * 0.25);
        gl_Position = projectionMatrix * mv;
      }
    `,
    fragmentShader: /* glsl */ `
      uniform vec3 uCyan;
      varying float vAlpha;
      void main() {
        vec2 p = gl_PointCoord - 0.5;
        float d = length(p);
        if (d > 0.5) discard;
        float glow = pow(smoothstep(0.5, 0.0, d), 2.0);
        gl_FragColor = vec4(mix(uCyan, vec3(1.0), glow * 0.6), glow * vAlpha);
      }
    `,
  });
  const portalParticles = new THREE.Points(portalParticleGeo, portalParticleMat);
  portalParticles.frustumCulled = false;
  portalParticles.renderOrder = 6;
  root.add(portalParticles);

  const portalLight = new THREE.PointLight(0x8becff, 5.5, 12, 1.8);
  portalLight.position.copy(portalPos).addScaledVector(portalNormal, 0.55);
  root.add(portalLight);

  /* =====================================================================
     4 · FLOATING LEAVES around the real tree nodes (instanced)
     ===================================================================== */
  const treeAnchors = [];
  pavilion.traverse((obj) => {
    if (/^Tree_(Large|Small)_\d+$/.test(obj.name)) {
      const b = new THREE.Box3().setFromObject(obj);
      const c = b.getCenter(new THREE.Vector3());
      treeAnchors.push({
        x: c.x,
        y: b.max.y - (b.max.y - b.min.y) * 0.22,
        z: c.z,
        radius: Math.max(b.max.x - b.min.x, b.max.z - b.min.z) * 0.5 + 0.12,
      });
    }
  });
  if (treeAnchors.length === 0) {
    treeAnchors.push({ x: center.x - 4, y: floorY + 2, z: center.z + 4, radius: 1.2 });
  }

  const leafShape = new THREE.Shape();
  leafShape.moveTo(0, -0.5);
  leafShape.bezierCurveTo(0.42, -0.22, 0.34, 0.32, 0, 0.5);
  leafShape.bezierCurveTo(-0.34, 0.32, -0.42, -0.22, 0, -0.5);
  const leafGeo = new THREE.ShapeGeometry(leafShape, 8);

  const leafMat = new THREE.MeshToonMaterial({
    color: 0xffffff,
    side: THREE.DoubleSide,
    gradientMap: makeGradientMap(),
  });
  const leafCount = 110;
  const leaves = new THREE.InstancedMesh(leafGeo, leafMat, leafCount);
  leaves.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
  leaves.frustumCulled = false;
  leaves.renderOrder = 3;
  const leafData = [];
  const dummy = new THREE.Object3D();
  const leafPalette = [PALETTE.leaf, PALETTE.leafCyan, PALETTE.leafLavender, PALETTE.leaf];
  for (let i = 0; i < leafCount; i++) {
    const anchor = pick(treeAnchors);
    leafData.push({
      anchor,
      angle: Math.random() * Math.PI * 2,
      radius: anchor.radius * rand(0.8, 1.75),
      phase: Math.random() * 20,
      speed: rand(0.25, 0.6),
      fall: rand(0.18, 0.45),
      spin: new THREE.Vector3(rand(-1.6, 1.6), rand(-1.2, 1.2), rand(-1.6, 1.6)),
      scale: rand(0.12, 0.23),
    });
    leaves.setColorAt(i, pick(leafPalette));
  }
  leaves.instanceColor.needsUpdate = true;
  root.add(leaves);

  /* =====================================================================
     5 · CLOUDS (instanced billboards, different speeds) + cloud sea
     ===================================================================== */
  function makeCloudMaterial({ colorA, colorB, opacity, softness = 0.48 }) {
    return new THREE.ShaderMaterial({
      transparent: true,
      depthWrite: false,
      depthTest: true,
      blending: THREE.NormalBlending,
      side: THREE.DoubleSide,
      uniforms: {
        uTime,
        uNight,
        uColorA: { value: colorA.clone() },
        uColorB: { value: colorB.clone() },
        uOpacity: { value: opacity },
        uSoftness: { value: softness },
      },
      vertexShader: /* glsl */ `
        attribute float aSeed;
        attribute float aSpeed;
        uniform float uTime;
        varying vec2 vUv;
        varying float vSeed;
        varying float vDepthFade;
        void main() {
          vUv = uv;
          vSeed = aSeed;
          vec3 instPos = vec3(instanceMatrix[3][0], instanceMatrix[3][1], instanceMatrix[3][2]);
          float sx = length(instanceMatrix[0].xyz);
          float sy = length(instanceMatrix[1].xyz);
          vec4 mv = viewMatrix * vec4(instPos, 1.0);
          mv.xy += vec2(position.x * sx, position.y * sy);
          gl_Position = projectionMatrix * mv;
          vDepthFade = smoothstep(0.5, 3.0, -mv.z) * (1.0 - smoothstep(55.0, 95.0, -mv.z));
        }
      `,
      fragmentShader: /* glsl */ `
        uniform float uTime;
        uniform float uNight;
        uniform vec3 uColorA;
        uniform vec3 uColorB;
        uniform float uOpacity;
        uniform float uSoftness;
        varying vec2 vUv;
        varying float vSeed;
        varying float vDepthFade;
        ${GLSL_NOISE}
        void main() {
          vec2 uv = vUv;
          float n = fbm(uv * vec2(3.1, 2.4) + vSeed * 21.0 + vec2(uTime * 0.018, 0.0));
          float detail = fbm(uv * vec2(7.0, 5.0) + vSeed * 8.0 - vec2(uTime * 0.012, 0.0));
          float shape = smoothstep(uSoftness, uSoftness + 0.26, n * 0.72 + detail * 0.28);
          float disc = smoothstep(0.52, 0.18, length((uv - 0.5) * vec2(2.0, 2.6)));
          float alpha = shape * disc * uOpacity * vDepthFade;
          if (alpha < 0.004) discard;
          vec3 col = mix(uColorA, uColorB, smoothstep(0.35, 0.85, n));
          col = mix(col, vec3(1.0), detail * 0.35);
          col = mix(col, col * vec3(0.68, 0.74, 0.92), uNight * 0.45);
          gl_FragColor = vec4(col, alpha);
        }
      `,
    });
  }

  const cloudGeo = new THREE.PlaneGeometry(1, 1);
  const cloudCount = 22;
  const cloudMat = makeCloudMaterial({
    colorA: new THREE.Color(0xb9c8f4),
    colorB: new THREE.Color(0xf7fbff),
    opacity: 0.34,
    softness: 0.56,
  });
  const clouds = new THREE.InstancedMesh(cloudGeo, cloudMat, cloudCount);
  clouds.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
  clouds.frustumCulled = false;
  clouds.renderOrder = 2;
  const cloudData = [];
  const cloudSeeds = new Float32Array(cloudCount);
  const cloudSpeeds = new Float32Array(cloudCount);
  for (let i = 0; i < cloudCount; i++) {
    const below = i > cloudCount - 7;
    cloudData.push({
      angle: Math.random() * Math.PI * 2,
      radius: below ? rand(islandRadius * 0.5, islandRadius * 1.1) : rand(islandRadius * 1.55, islandRadius * 3.1),
      y: below ? rand(bottomY - 2.2, bottomY + 0.6) : rand(floorY - 1.2, topY + 3.0),
      scale: below ? rand(3.8, 6.8) : rand(3.4, 8.2),
      speed: rand(0.008, 0.032) * (Math.random() < 0.5 ? -1 : 1),
      bob: rand(0.0, Math.PI * 2),
      bobAmp: rand(0.15, 0.55),
    });
    cloudSeeds[i] = Math.random();
    cloudSpeeds[i] = Math.random();
  }
  cloudGeo.setAttribute('aSeed', new THREE.InstancedBufferAttribute(cloudSeeds, 1));
  cloudGeo.setAttribute('aSpeed', new THREE.InstancedBufferAttribute(cloudSpeeds, 1));
  root.add(clouds);

  // Soft cloud sea far below the island so it reads as genuinely floating.
  const seaMat = new THREE.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    uniforms: {
      uTime,
      uNight,
      uColorA: { value: new THREE.Color(0xc6d4ff) },
      uColorB: { value: new THREE.Color(0xffffff) },
    },
    vertexShader: /* glsl */ `
      varying vec3 vWorldPos;
      void main() {
        vec4 wp = modelMatrix * vec4(position, 1.0);
        vWorldPos = wp.xyz;
        gl_Position = projectionMatrix * viewMatrix * wp;
      }
    `,
    fragmentShader: /* glsl */ `
      varying vec3 vWorldPos;
      uniform float uTime;
      uniform float uNight;
      uniform vec3 uColorA;
      uniform vec3 uColorB;
      ${GLSL_NOISE}
      void main() {
        vec2 p = vWorldPos.xz * 0.032;
        float n = fbm(p + vec2(uTime * 0.008, uTime * 0.004));
        float n2 = fbm(p * 2.4 - vec2(uTime * 0.011, 0.0));
        float cloud = smoothstep(0.42, 0.78, n * 0.7 + n2 * 0.3);
        float d = length(vWorldPos.xz);
        float fade = smoothstep(18.0, 64.0, d) * (1.0 - smoothstep(72.0, 105.0, d));
        float alpha = cloud * fade * 0.32;
        vec3 col = mix(uColorA, uColorB, n2);
        col = mix(col, col * vec3(0.7, 0.75, 0.95), uNight * 0.4);
        if (alpha < 0.004) discard;
        gl_FragColor = vec4(col, alpha);
      }
    `,
  });
  const cloudSea = new THREE.Mesh(new THREE.PlaneGeometry(150, 150), seaMat);
  cloudSea.rotation.x = -Math.PI / 2;
  cloudSea.position.set(center.x, bottomY - 2.55, center.z);
  cloudSea.renderOrder = 1;
  root.add(cloudSea);

  /* =====================================================================
     6 · LAVENDER MIST around the rocky underside (instanced billboards)
     ===================================================================== */
  const mistGeo = new THREE.PlaneGeometry(1, 1);
  const mistCount = 16;
  const mistMat = makeCloudMaterial({
    colorA: new THREE.Color(0xb9a7ef),
    colorB: new THREE.Color(0xd9f4ff),
    opacity: 0.2,
    softness: 0.38,
  });
  const mist = new THREE.InstancedMesh(mistGeo, mistMat, mistCount);
  mist.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
  mist.frustumCulled = false;
  mist.renderOrder = 2;
  const mistData = [];
  const mistSpeed = new Float32Array(mistCount);
  for (let i = 0; i < mistCount; i++) {
    mistData.push({
      angle: Math.random() * Math.PI * 2,
      radius: rand(islandRadius * 0.25, islandRadius * 0.8),
      y: rand(bottomY + 0.4, floorY - 0.5),
      scale: rand(2.4, 5.6),
      speed: rand(0.006, 0.024) * (Math.random() < 0.5 ? -1 : 1),
      bob: Math.random() * 10,
    });
    mistSpeed[i] = Math.random();
  }
  mistGeo.setAttribute('aSeed', new THREE.InstancedBufferAttribute(mistSpeed, 1));
  mistGeo.setAttribute('aSpeed', new THREE.InstancedBufferAttribute(mistSpeed, 1));
  root.add(mist);

  /* =====================================================================
     7 · MAGICAL ENERGY RING beneath the island
     ===================================================================== */
  const ringSize = islandRadius * 3.15;
  const ringMat = new THREE.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    side: THREE.DoubleSide,
    blending: THREE.AdditiveBlending,
    uniforms: {
      uTime,
      uNight,
      uGold: { value: PALETTE.gold.clone() },
      uCyan: { value: PALETTE.cyanDeep.clone() },
      uLavender: { value: PALETTE.purple.clone() },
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
      uniform vec3 uGold;
      uniform vec3 uCyan;
      uniform vec3 uLavender;
      ${GLSL_NOISE}
      void main() {
        vec2 p = (vUv - 0.5) * 2.0;
        float r = length(p);
        float pulse = 0.82 + 0.18 * sin(uTime * 0.8);
        // Broad, line-free halo: a soft core plus a wide glow that spills just
        // past the island silhouette. Everything uses smooth gaussians so there
        // is never a hard ring edge or dashed outline.
        float core = exp(-pow(r / 0.42, 2.0));
        float bloom = exp(-pow(r / 0.78, 2.0)) * 0.55;
        float spill = exp(-pow((r - 0.70) / 0.26, 2.0)) * 0.7;
        vec3 col = mix(uGold, uCyan, clamp(0.4 + 0.22 * sin(uTime * 0.3), 0.0, 1.0));
        col = mix(col, uLavender, 0.3);
        float alpha = (core * 0.34 + bloom * 0.26 + spill * 0.32) * pulse;
        alpha *= 1.0 - smoothstep(0.86, 1.0, r);
        if (alpha < 0.003) discard;
        gl_FragColor = vec4(col, alpha);
      }
    `,
  });
  const energyRing = new THREE.Mesh(new THREE.PlaneGeometry(ringSize, ringSize), ringMat);
  energyRing.rotation.x = -Math.PI / 2;
  energyRing.position.set(center.x, bottomY - 0.55, center.z);
  energyRing.renderOrder = 4;
  energyRing.visible = false; // No global halo — only per-island glows remain.
  root.add(energyRing);

  // A second, thinner counter-rotating halo for depth.
  const haloMat = ringMat.clone();
  haloMat.uniforms.uTime = uTime;
  haloMat.uniforms.uNight = uNight;
  const halo = new THREE.Mesh(new THREE.PlaneGeometry(ringSize * 1.26, ringSize * 1.26), haloMat);
  halo.rotation.x = -Math.PI / 2;
  halo.position.set(center.x, bottomY - 0.62, center.z);
  halo.renderOrder = 4;
  halo.visible = false;
  root.add(halo);

  const ringLight = new THREE.PointLight(0xffd489, 7.0, 20, 1.8);
  ringLight.position.set(center.x, bottomY - 0.3, center.z);
  ringLight.visible = false;
  root.add(ringLight);

  /* =====================================================================
     8 · Soft contact AO decal on the pavilion deck
     ===================================================================== */
  const aoCanvas = document.createElement('canvas');
  aoCanvas.width = 256;
  aoCanvas.height = 256;
  const actx = aoCanvas.getContext('2d');
  const grad = actx.createRadialGradient(128, 128, 8, 128, 128, 126);
  grad.addColorStop(0, 'rgba(20,18,48,0.55)');
  grad.addColorStop(0.55, 'rgba(20,18,48,0.22)');
  grad.addColorStop(1, 'rgba(20,18,48,0)');
  actx.fillStyle = grad;
  actx.fillRect(0, 0, 256, 256);
  const aoTex = new THREE.CanvasTexture(aoCanvas);
  aoTex.colorSpace = THREE.SRGBColorSpace;
  const aoMat = new THREE.MeshBasicMaterial({
    map: aoTex,
    transparent: true,
    depthWrite: false,
    opacity: 0.4,
    blending: THREE.NormalBlending,
  });
  const aoDecal = new THREE.Mesh(new THREE.PlaneGeometry(islandRadius * 0.92, islandRadius * 0.92), aoMat);
  aoDecal.rotation.x = -Math.PI / 2;
  aoDecal.position.set(center.x, floorY + 0.012, center.z);
  aoDecal.renderOrder = 1;
  root.add(aoDecal);

  /* =====================================================================
     Animation
     ===================================================================== */
  let time = 0;
  const tmpMatrix = new THREE.Matrix4();
  const tmpPos = new THREE.Vector3();
  const tmpQuat = new THREE.Quaternion();
  const tmpEuler = new THREE.Euler();
  const tmpScale = new THREE.Vector3();

  function updateLeaves(dt) {
    for (let i = 0; i < leafCount; i++) {
      const l = leafData[i];
      const t = time * l.speed + l.phase;
      const ang = l.angle + t * 0.55;
      const rad = l.radius * (0.78 + 0.22 * Math.sin(t * 0.9 + l.phase));
      const fallRange = 2.8;
      const fall = ((t * l.fall) % fallRange + fallRange) % fallRange;
      tmpPos.set(
        l.anchor.x + Math.cos(ang) * rad,
        l.anchor.y - fall + Math.sin(t * 1.7) * 0.12,
        l.anchor.z + Math.sin(ang) * rad
      );
      tmpEuler.set(
        Math.sin(t * 1.3) * 1.1 + t * l.spin.x * 0.35,
        t * l.spin.y * 0.55,
        Math.cos(t * 1.1) * 0.9 + t * l.spin.z * 0.35
      );
      tmpQuat.setFromEuler(tmpEuler);
      tmpScale.setScalar(l.scale);
      tmpMatrix.compose(tmpPos, tmpQuat, tmpScale);
      leaves.setMatrixAt(i, tmpMatrix);
    }
    leaves.instanceMatrix.needsUpdate = true;
  }

  function updateClouds(dt) {
    for (let i = 0; i < cloudCount; i++) {
      const c = cloudData[i];
      c.angle += dt * c.speed;
      c.bob += dt * 0.18;
      const wobble = 1 + Math.sin(c.bob * 0.7 + i) * 0.08;
      tmpPos.set(
        center.x + Math.cos(c.angle) * c.radius,
        c.y + Math.sin(c.bob) * c.bobAmp,
        center.z + Math.sin(c.angle) * c.radius
      );
      tmpScale.set(c.scale * wobble, c.scale * 0.56 * wobble, 1);
      tmpQuat.identity();
      tmpMatrix.compose(tmpPos, tmpQuat, tmpScale);
      clouds.setMatrixAt(i, tmpMatrix);
    }
    clouds.instanceMatrix.needsUpdate = true;

    for (let i = 0; i < mistCount; i++) {
      const m = mistData[i];
      m.angle += dt * m.speed;
      tmpPos.set(
        center.x + Math.cos(m.angle) * m.radius,
        m.y + Math.sin(time * 0.25 + m.bob) * 0.35,
        center.z + Math.sin(m.angle) * m.radius
      );
      tmpScale.set(m.scale, m.scale * 0.5, 1);
      tmpQuat.identity();
      tmpMatrix.compose(tmpPos, tmpQuat, tmpScale);
      mist.setMatrixAt(i, tmpMatrix);
    }
    mist.instanceMatrix.needsUpdate = true;
  }

  function update(elapsed, dt) {
    time = elapsed;
    uTime.value = elapsed;
    const night = getNight();
    uNight.value = night;

    updateLeaves(dt);
    updateClouds(dt);

    energyRing.rotation.z += dt * 0.10;
    halo.rotation.z -= dt * 0.06;

    const pulse = 0.85 + 0.15 * Math.sin(elapsed * 1.6);
    portalLight.intensity = (4.6 + night * 3.0) * pulse;
    portalMat.uniforms.uNight.value = night;
    ringLight.intensity = (5.5 + night * 3.0) * (0.8 + 0.2 * Math.sin(elapsed * 1.2));
    aoMat.opacity = 0.34 + night * 0.08;
  }

  function dispose() {
    scene.remove(root);
    disposeObject(root);
    leafMat.gradientMap?.dispose();
    aoTex.dispose();
    portalLight.dispose?.();
    ringLight.dispose?.();
    root.clear();
  }

  return {
    root,
    update,
    dispose,
    positions: { center, bounds, gateCenter, roofCenter, islandRadius },
  };
}
