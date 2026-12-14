import * as THREE from 'three';

/* -------------------------------------------------------------------------
   Plotos Share Wall — 12 slow glowing motes drifting up around the wall.
   One THREE.Points draw call, no lights, no shadows, no post-processing.
   Pastel lavender / ice blue / white, rare soft sparkle, seamless loop.
   Reduced-motion pins the motes in place and removes sway + sparkle.
   ------------------------------------------------------------------------- */

const MOTE_COUNT = 12;
const RISE_HEIGHT = 3.1;
const PALETTE = [0xb7a4ff, 0xa8d8ff, 0xffffff, 0xb7a4ff, 0xa8d8ff];

export function createShareWallVFX({ scene, root, groundY = 0, reducedMotion = null }) {
  root.updateWorldMatrix(true, true);
  const box = new THREE.Box3().setFromObject(root);
  const size = box.getSize(new THREE.Vector3());
  const center = box.getCenter(new THREE.Vector3());

  const mq = window.matchMedia
    ? window.matchMedia('(prefers-reduced-motion: reduce)')
    : null;
  const forced = reducedMotion != null;
  let reduced = forced ? !!reducedMotion : !!(mq && mq.matches);
  const onPref = (e) => {
    reduced = e.matches;
  };
  mq?.addEventListener?.('change', onPref);

  const positions = new Float32Array(MOTE_COUNT * 3);
  const seeds = new Float32Array(MOTE_COUNT);
  const phases = new Float32Array(MOTE_COUNT);
  const speeds = new Float32Array(MOTE_COUNT);
  const sizes = new Float32Array(MOTE_COUNT);
  const colors = new Float32Array(MOTE_COUNT * 3);

  const halfW = size.x * 0.58;
  const halfD = size.z * 0.62;

  for (let i = 0; i < MOTE_COUNT; i++) {
    // Spread across the wall face and just in front of it.
    const x = center.x + (Math.random() * 2 - 1) * halfW;
    const z = center.z + (Math.random() * 2 - 1) * halfD;
    positions[i * 3] = x;
    positions[i * 3 + 1] = groundY;
    positions[i * 3 + 2] = z;

    seeds[i] = Math.random();
    phases[i] = Math.random();
    speeds[i] = 0.045 + Math.random() * 0.05; // world units per second-ish
    sizes[i] = 0.75 + Math.random() * 0.55;

    const c = new THREE.Color(PALETTE[i % PALETTE.length]);
    colors[i * 3] = c.r;
    colors[i * 3 + 1] = c.g;
    colors[i * 3 + 2] = c.b;
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  geo.setAttribute('aSeed', new THREE.BufferAttribute(seeds, 1));
  geo.setAttribute('aPhase', new THREE.BufferAttribute(phases, 1));
  geo.setAttribute('aSpeed', new THREE.BufferAttribute(speeds, 1));
  geo.setAttribute('aSize', new THREE.BufferAttribute(sizes, 1));
  geo.setAttribute('aColor', new THREE.BufferAttribute(colors, 3));

  const pixelRatio = { value: Math.min(window.devicePixelRatio || 1, 2) };
  const mat = new THREE.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    uniforms: {
      uTime: { value: 0 },
      uReduced: { value: reduced ? 1 : 0 },
      uPixelRatio: pixelRatio,
      uBaseY: { value: groundY },
      uHeight: { value: RISE_HEIGHT },
    },
    vertexShader: /* glsl */ `
      attribute float aSeed;
      attribute float aPhase;
      attribute float aSpeed;
      attribute float aSize;
      attribute vec3 aColor;
      uniform float uTime;
      uniform float uReduced;
      uniform float uPixelRatio;
      uniform float uBaseY;
      uniform float uHeight;
      varying vec3 vColor;
      varying float vAlpha;

      void main() {
        float drift = 1.0 - uReduced;
        float rise = mix(aPhase, mod(aPhase + uTime * aSpeed, 1.0), drift);

        vec3 p = position;
        p.y = uBaseY + 0.12 + rise * uHeight;
        p.x += sin(uTime * 0.32 + aSeed * 6.283) * 0.16 * drift;
        p.z += cos(uTime * 0.27 + aSeed * 5.113) * 0.16 * drift;

        vec4 mv = modelViewMatrix * vec4(p, 1.0);
        gl_PointSize = aSize * uPixelRatio * (74.0 / max(-mv.z, 1.0));

        // Rare, soft sparkle — a narrow pulse, never a strobe.
        float sparkle = pow(max(0.0, sin(uTime * 0.85 + aSeed * 12.566)), 18.0);
        float fade = smoothstep(0.0, 0.14, rise) * (1.0 - smoothstep(0.82, 1.0, rise));
        vAlpha = mix(0.42, (0.30 + 0.55 * sparkle) * fade + 0.12, drift);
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
        float a = smoothstep(0.5, 0.03, d);
        gl_FragColor = vec4(vColor, a * vAlpha * 0.55);
      }
    `,
  });

  const motes = new THREE.Points(geo, mat);
  motes.name = 'ShareWallMotes';
  motes.frustumCulled = false;
  scene.add(motes);

  let lastSeenElapsed = 0;

  function update(elapsed) {
    lastSeenElapsed = elapsed;
    if (mq && !forced) reduced = mq.matches;
    mat.uniforms.uTime.value = reduced ? 0 : elapsed;
    mat.uniforms.uReduced.value = reduced ? 1 : 0;
    mat.uniforms.uPixelRatio.value = Math.min(window.devicePixelRatio || 1, 2);
  }

  function dispose() {
    mq?.removeEventListener?.('change', onPref);
    scene.remove(motes);
    geo.dispose();
    mat.dispose();
  }

  return {
    motes,
    update,
    dispose,
    get elapsed() {
      return lastSeenElapsed;
    },
    get reducedMotion() {
      return reduced;
    },
  };
}
