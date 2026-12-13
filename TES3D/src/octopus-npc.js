import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';

/* -------------------------------------------------------------------------
   Octopus toy — living floating companion
   -------------------------------------------------------------------------
   The GLB is a single mesh (no skeleton, no clips), so everything here is
   procedural and cheap:
     · sine-wave hover + squash/stretch + gentle tilt
     · vertex-shader tentacle sway (independent phase per tentacle, derived
       from each vertex's radial angle so it never looks synchronised)
     · tentacles sway in place with independent phases
     · random curiosity turns, excited bounces and slow little spins
   It stays anchored at its spawn spot — it only hovers, it never walks.
   The texture/material/UVs are untouched, so the original toy look survives.
   ------------------------------------------------------------------------- */

const TARGET_HEIGHT = 0.40;      // how tall the toy reads in world units
const HOVER_BASE = 0.42;         // resting gap under the body centre

// OPT-017: the 1.33 MB Octopus_toy.glb (2048² texture) is loaded once and
// cloned for every companion, instead of re-downloading and re-uploading it.
let octopusTemplatePromise = null;
function loadOctopusTemplate() {
  if (!octopusTemplatePromise) {
    octopusTemplatePromise = new Promise((resolve, reject) => {
      new GLTFLoader().load(
        './assets/Octopus_toy.glb',
        (gltf) => resolve(gltf.scene),
        undefined,
        (err) => {
          octopusTemplatePromise = null;
          reject(err);
        }
      );
    });
  }
  return octopusTemplatePromise;
}

function rand(a, b) {
  return a + Math.random() * (b - a);
}

function easeOutCubic(t) {
  return 1 - Math.pow(1 - t, 3);
}

function damp(current, target, lambda, dt) {
  return THREE.MathUtils.lerp(current, target, 1 - Math.exp(-lambda * dt));
}

export function createOctopusNPC({
  scene,
  anchor,
  groundY,
}) {
  const group = new THREE.Group();
  group.name = 'OctopusNPC';
  group.position.set(anchor.x, groundY + HOVER_BASE, anchor.z);
  scene.add(group);

  const yawGroup = new THREE.Group();
  const tiltGroup = new THREE.Group();
  const squashGroup = new THREE.Group();
  const normGroup = new THREE.Group();
  group.add(yawGroup);
  yawGroup.add(tiltGroup);
  tiltGroup.add(squashGroup);
  squashGroup.add(normGroup);

  // Soft contact shadow that shrinks/fades as the toy floats higher.
  const shadow = createSoftShadow();
  shadow.position.set(anchor.x, groundY + 0.02, anchor.z);
  scene.add(shadow);

  // Collision-only box so the avatar can't walk through the octopus. It must
  // never be drawn: Raycaster ignores object.visible (it only tests layers),
  // so hiding the mesh keeps the collision while removing the white box that
  // a transparent opacity:0 material still leaves in the frame.
  const collisionBox = new THREE.Mesh(
    new THREE.BoxGeometry(0.5, 0.45, 0.5),
    new THREE.MeshBasicMaterial({ transparent: true, opacity: 0, colorWrite: false, depthWrite: false })
  );
  collisionBox.position.set(anchor.x, groundY + HOVER_BASE + 0.15, anchor.z);
  collisionBox.name = 'OctopusCollision';
  collisionBox.visible = false;
  scene.add(collisionBox);

  const uniforms = {
    uTime: { value: 0 },
    uBob: { value: 0 },
  };

  let mesh = null;
  let mat = null;
  let baseScale = 1;
  let ready = false;
  let disposed = false;

  const home = new THREE.Vector2(anchor.x, anchor.z);

  // Live state ---------------------------------------------------------------
  let hoverY = groundY + HOVER_BASE;
  let bounceVel = 0;
  let bounceY = 0;
  let facing = 0;          // smoothed yaw
  let curiosity = 0;       // extra yaw from looking around
  let curiosityTarget = 0;
  let spinOffset = 0;
  let spinTime = -1;
  let squash = 0;

  // Personality timers (seconds) ---------------------------------------------
  let lookTimer = rand(2.2, 5.0);
  let spinTimer = rand(9, 18);
  let bounceTimer = rand(4, 9);

  function triggerBounce(strength = 1) {
    bounceVel += 2.6 * strength;
  }

  function triggerSpin() {
    // Only queue a spin while no other spin is running.
    if (spinTime < 0) spinTime = 0;
  }

  loadOctopusTemplate()
    .then((template) => {
      if (disposed) return;
      const instance = template.clone(true);
      instance.traverse((child) => {
        if (!child.isMesh) return;
        mesh = child;
        // Clone the material per companion so each shader has its own uniforms.
        mat = Array.isArray(child.material)
          ? child.material.map((m) => m.clone())
          : child.material.clone();
        child.material = mat;
        child.castShadow = false;
        child.receiveShadow = false;
        child.frustumCulled = false; // shader wobble can push tips out of bounds
      });
      if (!mesh) return;

      // Normalise size and centre the body on the group origin.
      mesh.geometry.computeBoundingBox();
      const box = mesh.geometry.boundingBox;
      const size = box.getSize(new THREE.Vector3());
      const center = box.getCenter(new THREE.Vector3());
      baseScale = TARGET_HEIGHT / Math.max(size.y, 0.001);
      normGroup.scale.setScalar(baseScale);
      mesh.position.set(-center.x, -center.y, -center.z);

      injectShaders(mat, uniforms);
      normGroup.add(mesh);
      ready = true;
    })
    .catch((err) => {
      console.warn('Octopus NPC failed to load', err);
    });

  function update(elapsed, dt) {
    uniforms.uTime.value = elapsed;

    // It stays put at its spawn spot — no walking, no following. Only the
    // vertical hover and in-place personality motion are animated.
    group.position.x = home.x;
    group.position.z = home.y;

    // --- personality timers --------------------------------------------------
    lookTimer -= dt;
    if (lookTimer <= 0) {
      lookTimer = rand(2.4, 5.6);
      curiosityTarget = rand(-0.85, 0.85);
    }
    curiosity = damp(curiosity, curiosityTarget, 2.0, dt);
    if (Math.abs(curiosity - curiosityTarget) < 0.05) curiosityTarget *= 0.6;

    bounceTimer -= dt;
    if (bounceTimer <= 0) {
      bounceTimer = rand(5, 11);
      if (Math.random() < 0.6) triggerBounce(rand(0.6, 1.2));
    }

    spinTimer -= dt;
    if (spinTimer <= 0) {
      spinTimer = rand(12, 24);
      if (Math.random() < 0.55) triggerSpin();
    }

    // --- vertical hover + bounce --------------------------------------------
    const breathe = Math.sin(elapsed * 1.35) * 0.055 + Math.sin(elapsed * 0.61 + 1.2) * 0.035;
    // Springy bounce: excited little hops that settle naturally.
    bounceVel += -34 * bounceY * dt - 7.5 * bounceVel * dt;
    bounceY += bounceVel * dt;
    if (bounceY < -0.06) { bounceY = -0.06; bounceVel = Math.abs(bounceVel) * 0.2; }

    const targetHover = groundY + HOVER_BASE + breathe + bounceY;
    hoverY = damp(hoverY, targetHover, 6.5, dt);
    group.position.y = hoverY;

    // Vertical speed feeds the tentacle reaction and the squash/stretch.
    const verticalSpeed = (bounceY * 1.0) + (Math.cos(elapsed * 1.35) * 0.05);
    const targetSquash = THREE.MathUtils.clamp(verticalSpeed * 1.8, -0.16, 0.18);
    squash = damp(squash, targetSquash, 9, dt);

    // --- spin ----------------------------------------------------------------
    if (spinTime >= 0) {
      spinTime += dt;
      const dur = 0.95;
      const t = Math.min(1, spinTime / dur);
      spinOffset = Math.PI * 2 * easeOutCubic(t);
      if (t >= 1) {
        spinTime = -1;
        spinOffset = 0;
      }
    }

    // --- facing + tilt -------------------------------------------------------
    // It looks around curiously in place, with a gentle float wobble.
    facing = dampAngle(facing, curiosity, 2.2, dt);
    yawGroup.rotation.y = facing + spinOffset;

    const wobble = Math.sin(elapsed * 0.8) * 0.045;
    const sway = Math.cos(elapsed * 0.7) * 0.04;
    tiltGroup.rotation.x = damp(tiltGroup.rotation.x, wobble, 4, dt);
    tiltGroup.rotation.z = damp(tiltGroup.rotation.z, sway, 4, dt);

    // --- squash & stretch ----------------------------------------------------
    const sy = 1 + squash;
    const sxz = 1 - squash * 0.45;
    squashGroup.scale.set(sxz, sy, sxz);

    // --- tentacle shader react ----------------------------------------------
    uniforms.uBob.value = damp(uniforms.uBob.value, verticalSpeed * 2.5, 6, dt);

    // --- contact shadow ------------------------------------------------------
    const heightFactor = THREE.MathUtils.clamp(
      (hoverY - groundY) / (HOVER_BASE + 0.5),
      0.35,
      1.4
    );
    shadow.position.x = home.x;
    shadow.position.z = home.y;
    shadow.scale.setScalar(1.15 * heightFactor);
    shadow.material.opacity = 0.34 / heightFactor;

    if (ready && mesh) {
      // Keep the shader's uTime alive even when the tab was throttled.
      uniforms.uTime.value = elapsed;
    }
  }

  function setAnchor(x, z) {
    home.set(x, z);
  }

  function dispose() {
    disposed = true;
    scene.remove(group);
    scene.remove(shadow);
    scene.remove(collisionBox);
    shadow.geometry.dispose();
    shadow.material.map?.dispose();
    shadow.material.dispose();
    collisionBox.geometry.dispose();
    collisionBox.material.dispose();
    if (mesh) {
      // Geometry is shared with the cached template via .clone(), so only the
      // per-instance material is disposed here.
      mat?.dispose();
      if (Array.isArray(mat)) {
        mat.forEach((m) => m?.map?.dispose());
      } else {
        mat?.map?.dispose();
      }
    }
  }

  return {
    group,
    collisionBox,
    update,
    setAnchor,
    dispose,
    triggerSpin,
    triggerBounce,
    get ready() { return ready; },
  };
}

/* ------------------------------------------------------------------------- */
/* Shader injection                                                          */
/* ------------------------------------------------------------------------- */

function injectShaders(mat, uniforms) {
  if (!mat || mat.userData.octoInjected) return;
  mat.userData.octoInjected = true;

  // The toy is a closed, smooth surface: keep its original PBR look, just
  // soften the roughness a touch so it reads like jelly rather than plastic.
  if ('roughness' in mat) {
    mat.roughness = Math.min(mat.roughness ?? 1, 0.72);
    mat.metalness = 0;
  }
  if (mat.map) mat.map.anisotropy = 4;

  mat.onBeforeCompile = (shader) => {
    Object.assign(shader.uniforms, uniforms);

    shader.vertexShader = shader.vertexShader
      .replace(
        '#include <common>',
        `#include <common>
         uniform float uTime;
         uniform float uBob;`
      )
      .replace(
        '#include <begin_vertex>',
        `#include <begin_vertex>
         {
           // Tentacle mask: 0 on the head, 1 toward the tips. The head sphere
           // sits above y ≈ 0.3, so everything below that fades in smoothly.
           float tw = smoothstep(0.30, -0.95, transformed.y);
           tw = pow(tw, 1.35);

           float ang = atan(transformed.z, transformed.x);
           float seed = sin(transformed.x * 2.7 + transformed.z * 3.1);
           float ph = ang * 2.0 + seed * 0.9;

           // Three incommensurate waves = independent, non-robotic wiggle.
           float wig = sin(uTime * 1.55 + ph) * 0.085
                     + sin(uTime * 0.87 + ph * 1.7 + 1.3) * 0.065
                     + sin(uTime * 2.65 + ph * 0.6) * 0.022;

           vec2 radial = normalize(transformed.xz + vec2(0.0001));
           transformed.x += radial.x * wig * tw;
           transformed.z += radial.y * wig * tw;

           // Drag tips with vertical bob + stretch along the tentacle.
           transformed.y += (uBob * 0.035 + sin(uTime * 1.1 + ph) * 0.018) * tw;
           float stretch = 1.0 + sin(uTime * 0.7 + ph * 0.5) * 0.05 * tw;
           transformed.y = -0.08 + (transformed.y + 0.08) * stretch;
         }`
      );
  };
  mat.needsUpdate = true;
}

/* ------------------------------------------------------------------------- */
/* Helpers                                                                   */
/* ------------------------------------------------------------------------- */

function createSoftShadow() {
  const size = 64;
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = size;
  const ctx = canvas.getContext('2d');
  const g = ctx.createRadialGradient(size / 2, size / 2, 2, size / 2, size / 2, size / 2);
  g.addColorStop(0, 'rgba(28, 16, 40, 0.55)');
  g.addColorStop(0.55, 'rgba(28, 16, 40, 0.28)');
  g.addColorStop(1, 'rgba(28, 16, 40, 0)');
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, size, size);

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  const mat = new THREE.MeshBasicMaterial({
    map: tex,
    transparent: true,
    opacity: 0.34,
    depthWrite: false,
  });
  const mesh = new THREE.Mesh(new THREE.PlaneGeometry(1, 1), mat);
  mesh.rotation.x = -Math.PI / 2;
  mesh.renderOrder = 1;
  return mesh;
}

function dampAngle(current, target, lambda, dt) {
  let delta = target - current;
  while (delta > Math.PI) delta -= Math.PI * 2;
  while (delta < -Math.PI) delta += Math.PI * 2;
  return current + delta * (1 - Math.exp(-lambda * dt));
}
