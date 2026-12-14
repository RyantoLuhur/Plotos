import * as THREE from 'three';

/* -------------------------------------------------------------------------
   PLOTOS — lightweight magical particles & interactions for the workspace.
   Everything here is deliberately cheap: THREE.Points / sprites / flat rings,
   no lights, no shadows, no post-processing, no per-frame allocations in the
   hot loop. Bursts and activation rings are pooled and reused.

   Budget: 22 ambient motes, 6 proximity objects, 7 ground rings, 2 sparkle
   bursts, 2 activation rings.
   ------------------------------------------------------------------------- */

export const PLOTOS_PALETTE = {
  cyan: 0x70dcff,
  sky: 0x5bbEEB,
  purple: 0x7055a8,
  lavender: 0xdcd4ef,
  gold: 0xd4af67,
};

// Latest art direction: keep the stage clean and halo-based. Hard ring lines,
// ground rings, activation rings and floating crystal shards are disabled;
// ambient motes, soft object glow and sparkle bursts stay.
const SHOW_GROUND_RINGS = false;
const SHOW_CRYSTAL_ORBITERS = false;
const SHOW_ACTIVATION_RINGS = false;

function rand(a, b) {
  return a + Math.random() * (b - a);
}

function softDot(size = 64) {
  const c = document.createElement('canvas');
  c.width = c.height = size;
  const ctx = c.getContext('2d');
  const g = ctx.createRadialGradient(size / 2, size / 2, 0, size / 2, size / 2, size / 2);
  g.addColorStop(0, 'rgba(255,255,255,1)');
  g.addColorStop(0.35, 'rgba(255,255,255,0.55)');
  g.addColorStop(1, 'rgba(255,255,255,0)');
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, size, size);
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

function crystalTexture(size = 96) {
  const c = document.createElement('canvas');
  c.width = c.height = size;
  const ctx = c.getContext('2d');
  ctx.translate(size / 2, size / 2);
  ctx.globalCompositeOperation = 'lighter';
  const g = ctx.createRadialGradient(0, 0, 2, 0, 0, size * 0.45);
  g.addColorStop(0, 'rgba(255,255,255,0.95)');
  g.addColorStop(0.35, 'rgba(170,238,255,0.5)');
  g.addColorStop(1, 'rgba(112,220,255,0)');
  ctx.fillStyle = g;
  ctx.fillRect(-size / 2, -size / 2, size, size);
  ctx.fillStyle = 'rgba(255,255,255,0.9)';
  ctx.beginPath();
  ctx.moveTo(0, -size * 0.34);
  ctx.lineTo(size * 0.07, 0);
  ctx.lineTo(0, size * 0.34);
  ctx.lineTo(-size * 0.07, 0);
  ctx.closePath();
  ctx.fill();
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

function sweepTexture(size = 256) {
  const c = document.createElement('canvas');
  c.width = c.height = size;
  const ctx = c.getContext('2d');
  const r = size / 2;
  ctx.translate(r, r);
  ctx.lineCap = 'round';
  const steps = 12;
  for (let i = 0; i < 3; i++) {
    const a0 = (i / 3) * Math.PI * 2;
    for (let k = 0; k < steps; k++) {
      const t = k / steps;
      ctx.strokeStyle = `rgba(255,255,255,${0.6 * (1 - t)})`;
      ctx.lineWidth = size * 0.06 * (1 - t * 0.55);
      ctx.beginPath();
      ctx.arc(0, 0, r * 0.82, a0 + t * 1.1, a0 + (t + 1 / steps) * 1.1);
      ctx.stroke();
    }
  }
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

function indicatorTexture(size = 128) {
  const c = document.createElement('canvas');
  c.width = c.height = size;
  const ctx = c.getContext('2d');
  ctx.translate(size / 2, size / 2);
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  ctx.strokeStyle = 'rgba(150,238,255,0.95)';
  ctx.lineWidth = 7;
  ctx.beginPath();
  ctx.moveTo(-26, 4);
  ctx.lineTo(0, -24);
  ctx.lineTo(26, 4);
  ctx.stroke();
  ctx.strokeStyle = 'rgba(255,255,255,0.55)';
  ctx.lineWidth = 3;
  ctx.beginPath();
  ctx.moveTo(-18, 2);
  ctx.lineTo(0, -16);
  ctx.lineTo(18, 2);
  ctx.stroke();
  const g = ctx.createRadialGradient(0, -4, 2, 0, -4, 58);
  g.addColorStop(0, 'rgba(112,220,255,0.45)');
  g.addColorStop(1, 'rgba(112,220,255,0)');
  ctx.globalCompositeOperation = 'lighter';
  ctx.fillStyle = g;
  ctx.fillRect(-size / 2, -size / 2, size, size);
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

export function createWorkspaceVFX({
  scene,
  camera,
  root,
  groundY = 0,
  getPlayer = null,
  reducedMotion = null,
}) {
  const group = new THREE.Group();
  group.name = 'WorkspaceVFX';
  scene.add(group);

  const mq = window.matchMedia ? window.matchMedia('(prefers-reduced-motion: reduce)') : null;
  const forcedMotion = reducedMotion != null;
  let reduced = forcedMotion ? !!reducedMotion : !!(mq && mq.matches);
  const onMotionPref = (e) => { reduced = e.matches; };
  mq?.addEventListener?.('change', onMotionPref);

  root.updateWorldMatrix(true, true);
  const rootBox = new THREE.Box3().setFromObject(root);
  const center = rootBox.getCenter(new THREE.Vector3());
  const islandRadius = Math.max(rootBox.max.x - rootBox.min.x, rootBox.max.z - rootBox.min.z) * 0.5;
  const deckCenter = new THREE.Vector3(center.x, groundY, center.z);

  const pixelRatio = { value: Math.min(window.devicePixelRatio || 1, 2) };

  /* -----------------------------------------------------------------------
     1 · Ambient floating motes — 22 tiny points, palette-matched.
     ----------------------------------------------------------------------- */
  const MOTE_COUNT = 22;
  const mPos = new Float32Array(MOTE_COUNT * 3);
  const mSeed = new Float32Array(MOTE_COUNT);
  const mSize = new Float32Array(MOTE_COUNT);
  const mColor = new Float32Array(MOTE_COUNT * 3);
  const moteColors = [
    new THREE.Color(PLOTOS_PALETTE.cyan),
    new THREE.Color(PLOTOS_PALETTE.sky),
    new THREE.Color(PLOTOS_PALETTE.lavender),
  ];
  for (let i = 0; i < MOTE_COUNT; i++) {
    const a = Math.random() * Math.PI * 2;
    const r = Math.sqrt(Math.random()) * islandRadius * 0.82;
    mPos[i * 3] = deckCenter.x + Math.cos(a) * r;
    mPos[i * 3 + 1] = groundY + rand(0.35, 3.2);
    mPos[i * 3 + 2] = deckCenter.z + Math.sin(a) * r;
    mSeed[i] = Math.random();
    mSize[i] = rand(0.55, 1.45);
    const c = moteColors[i % moteColors.length];
    mColor[i * 3] = c.r;
    mColor[i * 3 + 1] = c.g;
    mColor[i * 3 + 2] = c.b;
  }
  const moteGeo = new THREE.BufferGeometry();
  moteGeo.setAttribute('position', new THREE.BufferAttribute(mPos, 3));
  moteGeo.setAttribute('aSeed', new THREE.BufferAttribute(mSeed, 1));
  moteGeo.setAttribute('aSize', new THREE.BufferAttribute(mSize, 1));
  moteGeo.setAttribute('aColor', new THREE.BufferAttribute(mColor, 3));

  const moteMat = new THREE.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    uniforms: {
      uTime: { value: 0 },
      uPixelRatio: pixelRatio,
      uReduced: { value: reduced ? 1 : 0 },
      uCenter: { value: new THREE.Vector2(deckCenter.x, deckCenter.z) },
    },
    vertexShader: /* glsl */ `
      attribute float aSeed;
      attribute float aSize;
      attribute vec3 aColor;
      uniform float uTime;
      uniform float uPixelRatio;
      uniform float uReduced;
      uniform vec2 uCenter;
      varying vec3 vColor;
      varying float vAlpha;
      void main() {
        vec3 p = position;
        float drift = 1.0 - uReduced;
        // Slow orbit around the platform centre — the swarm circles the deck.
        vec2 rel = p.xz - uCenter;
        float ang = uTime * (0.05 + 0.09 * aSeed) * drift;
        float ca = cos(ang), sa = sin(ang);
        p.xz = uCenter + vec2(rel.x * ca - rel.y * sa, rel.x * sa + rel.y * ca);
        p.x += sin(uTime * 0.22 + aSeed * 9.0) * 0.55 * drift;
        p.z += cos(uTime * 0.18 + aSeed * 7.0) * 0.55 * drift;
        p.y += (sin(uTime * 0.32 + aSeed * 6.283) * 0.45 + 0.25) * drift;
        vec4 mv = modelViewMatrix * vec4(p, 1.0);
        gl_PointSize = aSize * uPixelRatio * (58.0 / max(-mv.z, 1.0));
        float twinkle = 0.55 + 0.45 * sin(uTime * 0.8 + aSeed * 14.0);
        vAlpha = mix(0.62, twinkle, drift);
        vColor = aColor;
        gl_Position = projectionMatrix * mv;
      }
    `,
    fragmentShader: /* glsl */ `
      varying vec3 vColor;
      varying float vAlpha;
      void main() {
        float d = length(gl_PointCoord - vec2(0.5));
        if (d > 0.5) discard;
        float a = smoothstep(0.5, 0.02, d);
        gl_FragColor = vec4(vColor, a * vAlpha * 0.5);
      }
    `,
  });
  const motes = new THREE.Points(moteGeo, moteMat);
  motes.name = 'WorkspaceMotes';
  motes.frustumCulled = false;
  group.add(motes);

  /* -----------------------------------------------------------------------
     2 · Proximity-feedback objects (groups so we can scale them gently).
     ----------------------------------------------------------------------- */
  const INTERACTIVE_PREFIXES = [
    'ProjectStation_1',
    'ProjectStation_2',
    'ProjectStation_3',
    'ProjectStation_4',
    'SubmissionPodium',
    'Hologram',
  ];

  const dotTex = softDot(64);
  const indicatorTex = indicatorTexture(128);
  const objects = [];
  const _box = new THREE.Box3();
  const _c = new THREE.Vector3();
  const _size = new THREE.Vector3();

  for (const prefix of INTERACTIVE_PREFIXES) {
    const meshes = root.children.filter((c) => c.isMesh && c.name.startsWith(prefix));
    if (!meshes.length) continue;

    _box.makeEmpty();
    for (const m of meshes) _box.expandByObject(m);
    if (_box.isEmpty()) continue;

    _box.getCenter(_c);
    _box.getSize(_size);

    // Pivot at ground level so shrinking/growing stays anchored to the deck.
    const pivot = new THREE.Vector3(_c.x, groundY, _c.z);
    const g = new THREE.Group();
    g.name = `${prefix}_fx`;
    g.position.copy(root.worldToLocal(pivot.clone()));
    root.add(g);
    g.updateWorldMatrix(true, false);
    for (const m of meshes) g.attach(m);

    const objRadius = Math.max(3.0, Math.max(_size.x, _size.z) * 0.5 + 1.2);

    const glow = new THREE.Sprite(
      new THREE.SpriteMaterial({
        map: dotTex,
        color: PLOTOS_PALETTE.cyan,
        transparent: true,
        opacity: 0,
        depthWrite: false,
        blending: THREE.AdditiveBlending,
      })
    );
    glow.position.copy(_c);
    glow.scale.setScalar(Math.max(1.2, Math.max(_size.x, _size.z) * 1.7));
    group.add(glow);

    const indicator = new THREE.Sprite(
      new THREE.SpriteMaterial({
        map: indicatorTex,
        color: PLOTOS_PALETTE.cyan,
        transparent: true,
        opacity: 0,
        depthWrite: false,
      })
    );
    indicator.position.set(_c.x, _box.max.y + 0.45, _c.z);
    indicator.scale.set(0.62, 0.62, 1);
    group.add(indicator);

    objects.push({
      prefix,
      group: g,
      center: _c.clone(),
      top: _box.max.y,
      radius: objRadius,
      presence: 0,
      phase: objects.length * 1.7,
      glow,
      indicator,
    });
  }

  /* -----------------------------------------------------------------------
     3 · Ground rings around interaction areas (flat, cheap, no lighting).
     ----------------------------------------------------------------------- */
  const ringGeoCache = new Map();
  const sweepTex = sweepTexture(256);
  function makeRing(radius, x, z, color, phase, speed) {
    const outer = Math.max(0.75, radius);
    const inner = outer * 0.8;
    const key = `${inner.toFixed(2)}:${outer.toFixed(2)}`;
    let geo = ringGeoCache.get(key);
    if (!geo) {
      geo = new THREE.RingGeometry(inner, outer, 40);
      geo.rotateX(-Math.PI / 2);
      ringGeoCache.set(key, geo);
    }
    const mat = new THREE.MeshBasicMaterial({
      color,
      map: sweepTex,
      transparent: true,
      opacity: 0.35,
      depthWrite: false,
      side: THREE.DoubleSide,
    });
    const mesh = new THREE.Mesh(geo, mat);
    mesh.position.set(x, groundY + 0.035, z);
    mesh.renderOrder = 1;
    group.add(mesh);
    return { mesh, mat, phase, speed };
  }

  const rings = [];
  if (SHOW_GROUND_RINGS) {
    for (const o of objects) {
      rings.push(makeRing(o.radius * 0.62, o.center.x, o.center.z, PLOTOS_PALETTE.sky, o.phase, 1.05));
    }
    // Faint welcome ring in the middle of the spawn plaza.
    rings.push(makeRing(2.3, 0, 0, PLOTOS_PALETTE.cyan, 0.4, 0.8));
  }

  /* -----------------------------------------------------------------------
     3b · Crystal orbiters — three shards circle the deck, each on its own
     speed and height, so the platform always has something turning.
     ----------------------------------------------------------------------- */
  const orbitTex = crystalTexture(96);
  const orbiters = [];
  const ORBIT_RADIUS = Math.max(2.6, islandRadius * 0.52);
  const ORBIT_COLORS = [PLOTOS_PALETTE.cyan, PLOTOS_PALETTE.gold, PLOTOS_PALETTE.lavender];
  if (SHOW_CRYSTAL_ORBITERS) {
    for (let i = 0; i < 3; i++) {
      const sprite = new THREE.Sprite(
        new THREE.SpriteMaterial({
          map: orbitTex,
          color: ORBIT_COLORS[i],
          transparent: true,
          opacity: 0.9,
          depthWrite: false,
          blending: THREE.NormalBlending,
        })
      );
      sprite.scale.setScalar(1.05);
      group.add(sprite);
      orbiters.push({
        sprite,
        phase: (i / 3) * Math.PI * 2,
        speed: 0.32 + i * 0.07,
        lift: 1.0 + i * 0.45,
        wobble: 0.35 + i * 0.15,
      });
    }
  }

  /* -----------------------------------------------------------------------
     4 · Gentle crystal / tech display glow (shared toon materials).
     ----------------------------------------------------------------------- */
  const glowMats = [];
  const seenMats = new Set();
  root.traverse((c) => {
    if (!c.isMesh) return;
    const m = c.material;
    if (!m || Array.isArray(m) || seenMats.has(m.uuid)) return;
    if (!/^(glow|crystal|lamp|screen)$/i.test(m.name || '')) return;
    seenMats.add(m.uuid);
    glowMats.push({ mat: m, base: m.emissiveIntensity ?? 1 });
  });

  /* -----------------------------------------------------------------------
     5 · Selected decorative motion (floating rocks under the island).
     ----------------------------------------------------------------------- */
  const floatRock = root.getObjectByName('FloatingRocks_rock');
  const floatRockY = floatRock ? floatRock.position.y : 0;

  /* -----------------------------------------------------------------------
     6 · Pooled sparkle bursts (2) + activation rings (2).
     ----------------------------------------------------------------------- */
  function makeBurst() {
    const N = 18;
    const pos = new Float32Array(N * 3);
    const dirs = new Float32Array(N * 3);
    const seeds = new Float32Array(N);
    for (let i = 0; i < N; i++) {
      const a = Math.random() * Math.PI * 2;
      const up = rand(0.25, 1.0);
      const r = Math.sqrt(Math.max(0, 1 - up * up));
      dirs[i * 3] = Math.cos(a) * r;
      dirs[i * 3 + 1] = up;
      dirs[i * 3 + 2] = Math.sin(a) * r;
      seeds[i] = Math.random();
    }
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    geo.setAttribute('aDir', new THREE.BufferAttribute(dirs, 3));
    geo.setAttribute('aSeed', new THREE.BufferAttribute(seeds, 1));
    const mat = new THREE.ShaderMaterial({
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
      uniforms: {
        uProgress: { value: 1 },
        uOrigin: { value: new THREE.Vector3() },
        uPixelRatio: pixelRatio,
        uColorA: { value: new THREE.Color(PLOTOS_PALETTE.cyan) },
        uColorB: { value: new THREE.Color(PLOTOS_PALETTE.gold) },
      },
      vertexShader: /* glsl */ `
        attribute vec3 aDir;
        attribute float aSeed;
        uniform float uProgress;
        uniform vec3 uOrigin;
        uniform float uPixelRatio;
        varying float vAlpha;
        varying float vSeed;
        void main() {
          float e = clamp(uProgress, 0.0, 1.0);
          vec3 p = uOrigin + aDir * (e * 1.7) + vec3(0.0, e * 0.35, 0.0);
          vec4 mv = modelViewMatrix * vec4(p, 1.0);
          gl_PointSize = (2.8 + 2.2 * aSeed) * uPixelRatio * (72.0 / max(-mv.z, 1.0)) * (1.0 - e * 0.45);
          vAlpha = pow(1.0 - e, 2.0);
          vSeed = aSeed;
          gl_Position = projectionMatrix * mv;
        }
      `,
      fragmentShader: /* glsl */ `
        uniform vec3 uColorA;
        uniform vec3 uColorB;
        varying float vAlpha;
        varying float vSeed;
        void main() {
          float d = length(gl_PointCoord - vec2(0.5));
          if (d > 0.5) discard;
          float a = smoothstep(0.5, 0.02, d);
          vec3 col = mix(uColorA, uColorB, step(0.72, vSeed));
          gl_FragColor = vec4(col, a * vAlpha);
        }
      `,
    });
    const pts = new THREE.Points(geo, mat);
    pts.visible = false;
    pts.frustumCulled = false;
    group.add(pts);
    return { pts, mat, active: false, time: 0 };
  }
  const bursts = [makeBurst(), makeBurst()];
  let burstIndex = 0;

  function makeActivationRing() {
    const geo = new THREE.RingGeometry(0.72, 0.92, 48);
    geo.rotateX(-Math.PI / 2);
    const mat = new THREE.MeshBasicMaterial({
      color: PLOTOS_PALETTE.cyan,
      transparent: true,
      opacity: 0,
      depthWrite: false,
      side: THREE.DoubleSide,
      blending: THREE.AdditiveBlending,
    });
    const mesh = new THREE.Mesh(geo, mat);
    mesh.visible = false;
    mesh.renderOrder = 2;
    group.add(mesh);
    return { mesh, mat, active: false, time: 0 };
  }
  const activationRings = SHOW_ACTIVATION_RINGS
    ? [makeActivationRing(), makeActivationRing()]
    : [];
  let activationIndex = 0;

  function burst(pos) {
    if (!pos) return;
    const b = bursts[burstIndex];
    burstIndex = (burstIndex + 1) % bursts.length;
    b.mat.uniforms.uOrigin.value.set(pos.x, pos.y ?? groundY + 0.5, pos.z);
    b.mat.uniforms.uProgress.value = 0;
    b.time = 0;
    b.active = true;
    b.pts.visible = true;
  }

  function activate(pos) {
    if (!activationRings.length || !pos) return;
    const r = activationRings[activationIndex];
    activationIndex = (activationIndex + 1) % activationRings.length;
    r.mesh.position.set(pos.x, groundY + 0.05, pos.z);
    r.mesh.scale.setScalar(0.55);
    r.mat.opacity = 0.65;
    r.time = 0;
    r.active = true;
    r.mesh.visible = true;
  }

  function updateBursts(dt) {
    for (const b of bursts) {
      if (!b.active) continue;
      b.time += dt;
      const p = Math.min(1, b.time / 0.75);
      b.mat.uniforms.uProgress.value = p;
      if (p >= 1) {
        b.active = false;
        b.pts.visible = false;
      }
    }
    for (const r of activationRings) {
      if (!r.active) continue;
      r.time += dt;
      const p = Math.min(1, r.time / 0.95);
      r.mesh.scale.setScalar(0.55 + p * 2.6);
      r.mat.opacity = 0.65 * (1 - p);
      if (p >= 1) {
        r.active = false;
        r.mesh.visible = false;
      }
    }
  }

  /* -----------------------------------------------------------------------
     Per-frame update. All loops are allocation-free.
     ----------------------------------------------------------------------- */
  const _playerPos = { x: 0, z: 0 };
  let elapsedTime = 0;

  function update(elapsed, dt) {
    elapsedTime = elapsed;
    // Some browsers/embedded webviews do not dispatch MediaQueryList change
    // events, so re-read the preference once per frame (cheap) unless the
    // caller pinned it explicitly.
    if (mq && !forcedMotion) reduced = mq.matches;
    moteMat.uniforms.uTime.value = reduced ? 0 : elapsed;
    moteMat.uniforms.uReduced.value = reduced ? 1 : 0;
    moteMat.uniforms.uPixelRatio.value = Math.min(window.devicePixelRatio || 1, 2);

    if (camera) motes.visible = camera.position.distanceTo(deckCenter) < 80;

    const player = getPlayer ? getPlayer() : null;
    if (player) {
      _playerPos.x = player.x;
      _playerPos.z = player.z;
    }

    for (let i = 0; i < objects.length; i++) {
      const o = objects[i];
      let target = 0;
      if (player) {
        const dx = o.center.x - _playerPos.x;
        const dz = o.center.z - _playerPos.z;
        target = Math.hypot(dx, dz) <= o.radius + 0.02 ? 1 : 0;
      }
      const k = reduced ? 1 : 1 - Math.exp(-6 * dt);
      o.presence += (target - o.presence) * k;
      if (Math.abs(o.presence - target) < 0.001) o.presence = target;

      o.group.scale.setScalar(1 + (reduced ? 0 : 0.035 * o.presence));
      o.glow.material.opacity = 0.3 * o.presence;
      o.indicator.material.opacity = 0.9 * o.presence;
      if (!reduced) {
        o.indicator.position.y = o.top + 0.45 + Math.sin(elapsed * 1.6 + o.phase) * 0.06;
      }
    }

    for (let i = 0; i < glowMats.length; i++) {
      const g = glowMats[i];
      const pulse = reduced ? 1 : 0.86 + 0.14 * Math.sin(elapsed * 0.7 + i * 1.6);
      g.mat.emissiveIntensity = g.base * pulse;
    }

    for (let i = 0; i < rings.length; i++) {
      const r = rings[i];
      r.mat.opacity = reduced
        ? 0.35
        : 0.32 + 0.22 * (0.5 + 0.5 * Math.sin(elapsed * r.speed + r.phase));
      if (!reduced) r.mesh.rotation.y = elapsed * (0.45 + r.speed * 0.35);
    }

    for (let i = 0; i < orbiters.length; i++) {
      const o = orbiters[i];
      const a = o.phase + (reduced ? 0 : elapsed * o.speed);
      o.sprite.position.set(
        deckCenter.x + Math.cos(a) * ORBIT_RADIUS,
        groundY + o.lift + (reduced ? 0 : Math.sin(elapsed * 0.8 + o.phase) * o.wobble),
        deckCenter.z + Math.sin(a) * ORBIT_RADIUS
      );
      const twinkle = reduced ? 1 : 0.8 + 0.2 * Math.sin(elapsed * 1.4 + o.phase);
      o.sprite.material.opacity = 0.9 * twinkle;
      o.sprite.scale.setScalar(
        1.05 * (reduced ? 1 : 0.88 + 0.16 * Math.sin(elapsed * 1.1 + o.phase))
      );
    }

    if (floatRock && !reduced) {
      floatRock.position.y = floatRockY + Math.sin(elapsed * 0.5) * 0.06;
    }

    updateBursts(dt);
  }

  function dispose() {
    mq?.removeEventListener?.('change', onMotionPref);
    scene.remove(group);
    group.traverse((o) => {
      if (o.geometry && !ringGeoCache.has(o.geometry.uuid)) o.geometry.dispose?.();
      const mats = Array.isArray(o.material) ? o.material : [o.material];
      mats.forEach((m) => {
        if (!m) return;
        m.map?.dispose?.();
        m.dispose?.();
      });
    });
    ringGeoCache.forEach((g) => g.dispose());
    ringGeoCache.clear();
    dotTex.dispose();
    indicatorTex.dispose();
    sweepTex.dispose();
    orbitTex.dispose();
  }

  return {
    group,
    objects,
    update,
    burst,
    activate,
    dispose,
    get reducedMotion() { return reduced; },
  };
}
