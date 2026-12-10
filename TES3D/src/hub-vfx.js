import * as THREE from 'three';

/* -------------------------------------------------------------------------
   PLOTOS Floating Hub — lightweight magical VFX layer
   -------------------------------------------------------------------------
   Adds, around the newly bridged 4th hub only:
     · 120 slowly drifting blue/cyan magic particles (soft additive glow)
     · gentle cyan pulse on the hub's blue/cyan crystal materials
     · a slow light sweep + border halo + 20 drifting motes on the holo screen
     · a subtle blue platform glow + two small point lights
     · pointer-nearby particle reaction and a click ripple on the platform

   Performance: one Points buffer (120) + one (20) for the screen, three pooled
   ripple rings, no extra post-processing. Everything animates with delta time
   and honours (prefers-reduced-motion: reduce). Geometry/materials are fully
   disposed by dispose().
   ------------------------------------------------------------------------- */

const AMBIENT_COUNT = 120;
const SCREEN_MOTE_COUNT = 20;
const RIPPLE_POOL = 3;
const TAU = Math.PI * 2;

const BLUE = new THREE.Color(0x2f8cff);
const CYAN = new THREE.Color(0x70dcff);
const WHITE = new THREE.Color(0xeaf8ff);

const pointVertex = /* glsl */ `
  attribute float aSeed;
  attribute float aSize;
  attribute float aSpeed;
  attribute vec3 aColor;
  uniform float uTime;
  uniform float uPixelRatio;
  uniform vec3 uPointer;
  uniform float uPointerStrength;
  varying vec3 vColor;
  varying float vAlpha;

  void main() {
    vec3 p = position;
    float s = aSeed;

    // Smooth, independent drift for every mote.
    p.y += sin(uTime * (0.34 + aSpeed) + s * 6.2831) * (0.35 + s * 0.35);
    p.x += cos(uTime * (0.21 + aSpeed * 0.7) + s * 4.7) * (0.32 + s * 0.38);
    p.z += sin(uTime * (0.19 + aSpeed * 0.6) + s * 7.3) * (0.32 + s * 0.38);

    // Gentle push away from the pointer when it lingers nearby.
    vec2 away = p.xz - uPointer.xz;
    float dist = length(away);
    float push = smoothstep(3.4, 0.0, dist) * uPointerStrength;
    p.xz += normalize(away + vec2(0.0001)) * push * 1.0;
    p.y += push * 0.4;

    vec4 mv = modelViewMatrix * vec4(p, 1.0);
    float twinkle = 0.55 + 0.45 * sin(uTime * 1.6 + s * 31.0);
    gl_PointSize = aSize * uPixelRatio * (150.0 / max(-mv.z, 0.1)) * (0.78 + 0.22 * twinkle);
    vAlpha = 0.26 + 0.34 * twinkle;
    vColor = aColor;
    gl_Position = projectionMatrix * mv;
  }
`;

const pointFragment = /* glsl */ `
  varying vec3 vColor;
  varying float vAlpha;
  void main() {
    vec2 q = gl_PointCoord - 0.5;
    float d = length(q);
    if (d > 0.5) discard;
    float core = smoothstep(0.5, 0.0, d);
    float glow = pow(core, 1.8);
    gl_FragColor = vec4(vColor * glow, glow * vAlpha);
  }
`;

export function createHubVFX({
  scene,
  hubRoot,
  camera,
  renderer,
  getNight = () => 0,
  canInteract = () => true,
  isScreenClick = null,
}) {
  const root = new THREE.Group();
  root.name = 'PlotosHubVFX';
  scene.add(root);

  // --- Reduced-motion handling -------------------------------------------
  const motionQuery = window.matchMedia('(prefers-reduced-motion: reduce)');
  let reduceMotion = motionQuery.matches;
  const onMotionChange = (e) => { reduceMotion = e.matches; };
  if (motionQuery.addEventListener) motionQuery.addEventListener('change', onMotionChange);
  else if (motionQuery.addListener) motionQuery.addListener(onMotionChange);

  // --- Hub frame of reference (world space; the hub is static) -----------
 hubRoot.updateMatrixWorld(true);
  const deckCenter = hubRoot.localToWorld(new THREE.Vector3(0, 0.5, 0));
  const worldScale = Math.abs(hubRoot.getWorldScale(new THREE.Vector3()).x) || 1;
  const platformRadius = 10 * worldScale;
  const baseY = deckCenter.y;
  const hubQuat = hubRoot.getWorldQuaternion(new THREE.Quaternion());
  const screenNormal = new THREE.Vector3(0, 0, 1).applyQuaternion(hubQuat);

  const uTime = { value: 0 };
  const uNight = { value: 0 };
  const uPixelRatio = { value: Math.min(window.devicePixelRatio || 1, 2) };
  const uPointer = { value: new THREE.Vector3(deckCenter.x, baseY + 2.6, deckCenter.z + 6) };
  const uPointerStrength = { value: 0 };

  // ---------------------------------------------------------------- 1 · ambient motes
  const positions = new Float32Array(AMBIENT_COUNT * 3);
  const seeds = new Float32Array(AMBIENT_COUNT);
  const sizes = new Float32Array(AMBIENT_COUNT);
  const speeds = new Float32Array(AMBIENT_COUNT);
  const colors = new Float32Array(AMBIENT_COUNT * 3);
  const tmpColor = new THREE.Color();

  for (let i = 0; i < AMBIENT_COUNT; i++) {
    const a = Math.random() * TAU;
    const r = Math.sqrt(Math.random()) * platformRadius * 1.12;
    positions[i * 3] = deckCenter.x + Math.cos(a) * r;
    positions[i * 3 + 1] = baseY + 0.6 + Math.random() * (platformRadius * 1.15);
    positions[i * 3 + 2] = deckCenter.z + Math.sin(a) * r;

    seeds[i] = Math.random();
    sizes[i] = 0.38 + Math.random() * 0.7;
    speeds[i] = 0.06 + Math.random() * 0.16;

    const roll = Math.random();
    tmpColor.copy(roll < 0.58 ? CYAN : roll < 0.9 ? BLUE : WHITE);
    colors[i * 3] = tmpColor.r;
    colors[i * 3 + 1] = tmpColor.g;
    colors[i * 3 + 2] = tmpColor.b;
  }

  const ambientGeo = new THREE.BufferGeometry();
  ambientGeo.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  ambientGeo.setAttribute('aSeed', new THREE.BufferAttribute(seeds, 1));
  ambientGeo.setAttribute('aSize', new THREE.BufferAttribute(sizes, 1));
  ambientGeo.setAttribute('aSpeed', new THREE.BufferAttribute(speeds, 1));
  ambientGeo.setAttribute('aColor', new THREE.BufferAttribute(colors, 3));

  const ambientMat = new THREE.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    uniforms: {
      uTime,
      uPixelRatio,
      uPointer,
      uPointerStrength,
    },
    vertexShader: pointVertex,
    fragmentShader: pointFragment,
  });

  const ambientPoints = new THREE.Points(ambientGeo, ambientMat);
  ambientPoints.frustumCulled = false;
  ambientPoints.renderOrder = 2;
  root.add(ambientPoints);

  // ---------------------------------------------------------------- 2 · crystal pulse
  const crystalGlow = [];
  hubRoot.traverse((obj) => {
    if (!obj.isMesh) return;
    const mats = Array.isArray(obj.material) ? obj.material : [obj.material];
    mats.forEach((mat) => {
      if (!mat || !mat.emissive) return;
      const name = (mat.name || '').toLowerCase();
      if (name !== 'blue' && name !== 'cyan') return;
      crystalGlow.push({
        mat,
        base: mat.emissiveIntensity ?? 1,
        phase: crystalGlow.length * 1.31,
      });
      // Let the blue crystals read a touch more cyan without changing the GLB.
      if (name === 'blue') mat.emissive.lerp(CYAN, 0.22);
    });
  });

  // ---------------------------------------------------------------- 3 · holo screen
  const screen = hubRoot.getObjectByName('holo');
  let screenScale = 1;
  const screenUniforms = {
    uTime,
    uNight,
    uColor: { value: CYAN.clone() },
  };
  let sweepMesh = null;
  let haloMesh = null;
  let screenMotes = null;
  let screenMoteMat = null;
  let screenCenterWorld = deckCenter.clone();

  if (screen && screen.geometry) {
    screen.geometry.computeBoundingBox();
    const bb = screen.geometry.boundingBox;
    const cx = (bb.min.x + bb.max.x) * 0.5;
    const cy = (bb.min.y + bb.max.y) * 0.5;
    const w = bb.max.x - bb.min.x;
    const h = bb.max.y - bb.min.y;
    screenScale = worldScale;

    screenCenterWorld = hubRoot.localToWorld(
      new THREE.Vector3(cx, cy, bb.max.z + 0.02)
    );

    // Slow-moving light sweep inside the screen plane.
    const sweepMat = new THREE.ShaderMaterial({
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
      side: THREE.DoubleSide,
      uniforms: screenUniforms,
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
        uniform vec3 uColor;
        void main() {
          float t = uTime;
          float sweep = fract(vUv.x * 0.85 - t * 0.055);
          float band = smoothstep(0.0, 0.07, sweep) * smoothstep(0.34, 0.12, sweep);
          float scan = 0.5 + 0.5 * sin(vUv.y * 85.0 - t * 1.4);
          float edge = smoothstep(0.04, 0.0, min(vUv.x, 1.0 - vUv.x))
                     + smoothstep(0.055, 0.0, min(vUv.y, 1.0 - vUv.y));
          float glow = band * 0.55 + scan * 0.055 + edge * 0.26;
          gl_FragColor = vec4(uColor * glow, glow * (0.5 + uNight * 0.18));
        }
      `,
    });
    sweepMesh = new THREE.Mesh(
      new THREE.PlaneGeometry(w * screenScale * 0.99, h * screenScale * 0.99),
      sweepMat
    );
    sweepMesh.position.copy(screenCenterWorld).addScaledVector(screenNormal, 0.02);
    sweepMesh.quaternion.copy(hubQuat);
    sweepMesh.renderOrder = 3;
    sweepMesh.frustumCulled = false;
    root.add(sweepMesh);

    // Soft glowing rounded border / halo around the main screen.
    const haloMat = new THREE.ShaderMaterial({
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
      side: THREE.DoubleSide,
      uniforms: screenUniforms,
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
        uniform vec3 uColor;
        void main() {
          float ex = smoothstep(0.045, 0.0, min(vUv.x, 1.0 - vUv.x));
          float ey = smoothstep(0.055, 0.0, min(vUv.y, 1.0 - vUv.y));
          float border = clamp(max(ex, ey), 0.0, 1.0);
          float halo = border * border;
          float pulse = 0.62 + 0.38 * sin(uTime * 1.05 + 1.2);
          float a = (border * 0.34 + halo * 0.2) * pulse * (0.55 + uNight * 0.35);
          gl_FragColor = vec4(uColor * a, a);
        }
      `,
    });
    haloMesh = new THREE.Mesh(
      new THREE.PlaneGeometry(w * screenScale * 1.2, h * screenScale * 1.34),
      haloMat
    );
    haloMesh.position.copy(screenCenterWorld).addScaledVector(screenNormal, 0.03);
    haloMesh.quaternion.copy(hubQuat);
    haloMesh.renderOrder = 3;
    haloMesh.frustumCulled = false;
    root.add(haloMesh);

    // Sparse motes hovering in front of the screen (world-space, 20 points).
    const spPos = new Float32Array(SCREEN_MOTE_COUNT * 3);
    const spSeed = new Float32Array(SCREEN_MOTE_COUNT);
    const spSize = new Float32Array(SCREEN_MOTE_COUNT);
    const spColor = new Float32Array(SCREEN_MOTE_COUNT * 3);
    for (let i = 0; i < SCREEN_MOTE_COUNT; i++) {
      const local = new THREE.Vector3(
        cx + (Math.random() - 0.5) * w,
        cy + (Math.random() - 0.5) * h,
        bb.max.z + 0.12 + Math.random() * 0.55
      );
      const world = hubRoot.localToWorld(local);
      spPos[i * 3] = world.x;
      spPos[i * 3 + 1] = world.y;
      spPos[i * 3 + 2] = world.z;
      spSeed[i] = Math.random();
      spSize[i] = 0.22 + Math.random() * 0.4;
      tmpColor.copy(Math.random() < 0.7 ? CYAN : WHITE);
      spColor[i * 3] = tmpColor.r;
      spColor[i * 3 + 1] = tmpColor.g;
      spColor[i * 3 + 2] = tmpColor.b;
    }
    const spGeo = new THREE.BufferGeometry();
    spGeo.setAttribute('position', new THREE.BufferAttribute(spPos, 3));
    spGeo.setAttribute('aSeed', new THREE.BufferAttribute(spSeed, 1));
    spGeo.setAttribute('aSize', new THREE.BufferAttribute(spSize, 1));
    spGeo.setAttribute('aColor', new THREE.BufferAttribute(spColor, 3));
    spGeo.setAttribute('aSpeed', new THREE.BufferAttribute(new Float32Array(SCREEN_MOTE_COUNT).fill(0.1), 1));

    screenMoteMat = new THREE.ShaderMaterial({
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
      uniforms: {
        uTime,
        uPixelRatio,
        uPointer,
        uPointerStrength,
      },
      vertexShader: /* glsl */ `
        attribute float aSeed;
        attribute float aSize;
        attribute vec3 aColor;
        uniform float uTime;
        uniform float uPixelRatio;
        varying vec3 vColor;
        varying float vAlpha;
        void main() {
          vec3 p = position;
          float s = aSeed;
          p.x += sin(uTime * 0.7 + s * 12.0) * 0.14;
          p.y += cos(uTime * 0.55 + s * 9.0) * 0.12;
          p.z += sin(uTime * 0.45 + s * 7.0) * 0.1;
          vec4 mv = modelViewMatrix * vec4(p, 1.0);
          float twinkle = 0.5 + 0.5 * sin(uTime * 2.1 + s * 40.0);
          gl_PointSize = aSize * uPixelRatio * (110.0 / max(-mv.z, 0.1)) * (0.7 + 0.3 * twinkle);
          vAlpha = 0.2 + 0.35 * twinkle;
          vColor = aColor;
          gl_Position = projectionMatrix * mv;
        }
      `,
      fragmentShader: pointFragment,
    });
    screenMotes = new THREE.Points(spGeo, screenMoteMat);
    screenMotes.frustumCulled = false;
    screenMotes.renderOrder = 3;
    root.add(screenMotes);
  }

  // ---------------------------------------------------------------- 4 · platform glow + lights
  const glowMat = new THREE.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    side: THREE.DoubleSide,
    uniforms: {
      uNight,
      uColor: { value: new THREE.Color(0x3aa0ff) },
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
      uniform float uNight;
      uniform vec3 uColor;
      void main() {
        float d = length(vUv - 0.5) * 2.0;
        float glow = smoothstep(1.0, 0.0, d);
        glow *= glow;
        float a = glow * (0.11 + uNight * 0.12);
        gl_FragColor = vec4(uColor * a, a);
      }
    `,
  });
  const platformGlow = new THREE.Mesh(
    new THREE.PlaneGeometry(platformRadius * 2.25, platformRadius * 2.25),
    glowMat
  );
  platformGlow.rotation.x = -Math.PI / 2;
  platformGlow.position.set(deckCenter.x, baseY + 0.04, deckCenter.z);
  platformGlow.renderOrder = 1;
  root.add(platformGlow);

  const platformLight = new THREE.PointLight(0x4db8ff, 0, platformRadius * 2.6, 2.0);
  platformLight.position.set(deckCenter.x, baseY + 2.0, deckCenter.z);
  root.add(platformLight);

  const screenLight = new THREE.PointLight(0x70dcff, 0, 12, 1.8);
  screenLight.position.copy(screenCenterWorld).addScaledVector(screenNormal, 1.3);
  root.add(screenLight);

  // ---------------------------------------------------------------- 5 · click ripples
  const rippleMatProto = new THREE.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    side: THREE.DoubleSide,
    uniforms: {
      uProgress: { value: 0 },
      uColor: { value: CYAN.clone() },
    },
    vertexShader: /* glsl */ `
      varying vec2 vLocal;
      void main() {
        vLocal = position.xy;
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
      }
    `,
    fragmentShader: /* glsl */ `
      uniform float uProgress;
      uniform vec3 uColor;
      void main() {
        float fade = 1.0 - uProgress;
        gl_FragColor = vec4(uColor, fade * 0.55);
      }
    `,
  });
  const rippleGeo = new THREE.RingGeometry(0.86, 1.0, 56);
  const ripples = [];
  for (let i = 0; i < RIPPLE_POOL; i++) {
    const mat = rippleMatProto.clone();
    mat.uniforms.uProgress = { value: 0 };
    mat.uniforms.uColor = { value: CYAN.clone() };
    const mesh = new THREE.Mesh(rippleGeo, mat);
    mesh.rotation.x = -Math.PI / 2;
    mesh.visible = false;
    mesh.renderOrder = 2;
    root.add(mesh);
    ripples.push({ mesh, mat, life: 0, active: false });
  }

  const rippleRay = new THREE.Raycaster();
  const rippleNdc = new THREE.Vector2();
  const ripplePoint = new THREE.Vector3();
  const rippleTargets = [];
  hubRoot.traverse((obj) => {
    if (!obj.isMesh) return;
    const matName = (Array.isArray(obj.material) ? obj.material[0] : obj.material)?.name || '';
    if (/holo|sweep|logo_radar|cloud/i.test(obj.name)) return;
    if (/holo|sweep|transparent|cloud|logo_radar/i.test(matName)) return;
    rippleTargets.push(obj);
  });

  function spawnRipple(x, z) {
    const slot = ripples.find((r) => !r.active) || ripples[0];
    slot.active = true;
    slot.life = 0;
    slot.mesh.visible = true;
    slot.mesh.position.set(x, baseY + 0.06, z);
    slot.mesh.scale.setScalar(0.45);
    slot.mat.uniforms.uProgress.value = 0;
  }

  function onPlatformClick(e) {
    if (reduceMotion || !canInteract()) return;
    if (document.querySelector('.modal-overlay.is-open')) return;
    if (isScreenClick && isScreenClick(e)) return;

    const rect = renderer.domElement.getBoundingClientRect();
    if (!rect.width || !rect.height) return;
    rippleNdc.set(
      ((e.clientX - rect.left) / rect.width) * 2 - 1,
      -((e.clientY - rect.top) / rect.height) * 2 + 1
    );
    rippleRay.setFromCamera(rippleNdc, camera);
    const hits = rippleRay.intersectObjects(rippleTargets, false);
    if (!hits.length) return;
    ripplePoint.copy(hits[0].point);
    const dx = ripplePoint.x - deckCenter.x;
    const dz = ripplePoint.z - deckCenter.z;
    if (Math.hypot(dx, dz) > platformRadius * 1.08) return;
    spawnRipple(ripplePoint.x, ripplePoint.z);
  }

  // ---------------------------------------------------------------- 6 · pointer reaction
  const pointerNdc = new THREE.Vector2();
  let pointerActive = false;
  const pointerPlane = new THREE.Plane(new THREE.Vector3(0, 1, 0), -(baseY + 2.6));
  const pointerWorld = new THREE.Vector3();
  const pointerRay = new THREE.Raycaster();

  function onPointerMove(e) {
    if (reduceMotion) return;
    const rect = renderer.domElement.getBoundingClientRect();
    if (!rect.width || !rect.height) return;
    pointerNdc.set(
      ((e.clientX - rect.left) / rect.width) * 2 - 1,
      -((e.clientY - rect.top) / rect.height) * 2 + 1
    );
    pointerActive = true;
  }

  function onPointerLeave() {
    pointerActive = false;
  }

  renderer.domElement.addEventListener('pointermove', onPointerMove, { passive: true });
  renderer.domElement.addEventListener('pointerleave', onPointerLeave, { passive: true });
  renderer.domElement.addEventListener('click', onPlatformClick);

  // ---------------------------------------------------------------- 7 · update / dispose
  function update(elapsed, dt) {
    if (!reduceMotion) uTime.value += dt;
    uNight.value = getNight();

    // Pointer world position at mid-hub height, eased so motion stays soft.
    let targetStrength = 0;
    if (pointerActive && !reduceMotion) {
      pointerRay.setFromCamera(pointerNdc, camera);
      if (pointerRay.ray.intersectPlane(pointerPlane, pointerWorld)) {
        uPointer.value.copy(pointerWorld);
        targetStrength = 1;
      }
    }
    const ease = 1 - Math.exp(-5 * dt);
    uPointerStrength.value += (targetStrength - uPointerStrength.value) * ease;

    // Crystal pulse — slow, never flashing.
    const t = uTime.value;
    for (const entry of crystalGlow) {
      entry.mat.emissiveIntensity =
        entry.base * (0.72 + 0.28 * Math.sin(t * 1.05 + entry.phase)) *
        (0.95 + uNight.value * 0.45);
    }

    // Ambient + screen light breathing.
    platformLight.intensity = 0.32 + uNight.value * 0.85 + 0.06 * Math.sin(t * 0.9);
    screenLight.intensity = 0.45 + uNight.value * 0.55 + 0.05 * Math.sin(t * 1.3 + 0.6);

    // Ripples expand and fade.
    for (const r of ripples) {
      if (!r.active) continue;
      r.life += dt;
      const p = Math.min(r.life / 1.15, 1);
      r.mat.uniforms.uProgress.value = p;
      r.mesh.scale.setScalar(0.45 + p * 5.6);
      if (p >= 1) {
        r.active = false;
        r.mesh.visible = false;
      }
    }
  }

  function dispose() {
    renderer.domElement.removeEventListener('pointermove', onPointerMove);
    renderer.domElement.removeEventListener('pointerleave', onPointerLeave);
    renderer.domElement.removeEventListener('click', onPlatformClick);
    if (motionQuery.removeEventListener) motionQuery.removeEventListener('change', onMotionChange);
    else if (motionQuery.removeListener) motionQuery.removeListener(onMotionChange);

    scene.remove(root);
    root.traverse((obj) => {
      if (obj.geometry) obj.geometry.dispose();
      const mats = Array.isArray(obj.material) ? obj.material : [obj.material];
      mats.forEach((m) => m?.dispose?.());
    });
    rippleGeo.dispose();
    rippleMatProto.dispose();
  }

  return { root, update, dispose };
}
