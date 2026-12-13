import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { PointerLockControls } from 'three/addons/controls/PointerLockControls.js';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { DRACOLoader } from 'three/addons/loaders/DRACOLoader.js';
import { EffectComposer } from 'three/addons/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/addons/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/addons/postprocessing/UnrealBloomPass.js';
import { ShaderPass } from 'three/addons/postprocessing/ShaderPass.js';
import { OutputPass } from 'three/addons/postprocessing/OutputPass.js';
import { createFantasyVFX } from './vfx.js';
import { createSpaVFX } from './spa-vfx.js';
import { createOctopusNPC } from './octopus-npc.js';
import { createHubVFX } from './hub-vfx.js';
import { createWorkspaceVFX } from './workspace-vfx.js';
import { createShareWallVFX } from './share-wall-vfx.js';
import { createTeleportMenu } from './teleport-menu.js';
import { createMultiplayer } from './multiplayer.js';
import { createChatLog } from './chat-log.js';
import { createModalFrame } from './modal.js';
import { createNpcDialog } from './npc-dialog.js';
import { DIALOG, NPC, HUB_DIALOG, HUB_NPC } from './npc-dialog-data.js';
import { MIRA_DIALOG, MIRA_NPC } from './npc-mira-data.js';
import { createBackgroundMusic } from './audio.js';
import { applyPlotosLogos } from './plotos-logo.js';
import { createDreamDimension, detectDreamQuality } from './dream-dimension.js';
import { createSpawnDream } from './spawn-dream.js';
import { createCelestialLogo } from './celestial-logo.js';

// --- DOM Elements ---
const container = document.getElementById('canvas-container');
const loadingOverlay = document.getElementById('loading-overlay');
const loadingProgress = document.getElementById('loading-progress');

// The React host renders its own dark loading card above the iframe. When the
// campus is embedded there, keep this in-world overlay hidden so visitors only
// ever see one loading screen. Standalone TES3D still gets its own overlay.
const isEmbeddedWorld = (() => {
  try {
    return window.self !== window.top;
  } catch {
    return true;
  }
})();
if (isEmbeddedWorld) loadingOverlay.style.display = 'none';

const statusPill = document.getElementById('status-pill');
const statusText = document.getElementById('status-text');
const modeButtons = document.querySelectorAll('.mode-btn');
const timeToggle = document.getElementById('btn-time');
const fsToggle = document.getElementById('btn-fullscreen');
const shaderButtons = document.querySelectorAll('.shader-btn');
const camButtons = document.querySelectorAll('[data-cam]');
const resetCamBtn = document.getElementById('btn-reset-cam');
const controlsHint = document.getElementById('controls-hint');
const fpsCrosshair = document.getElementById('fps-crosshair');
const screenHint = document.getElementById('screen-hint');
const npcHint = document.getElementById('npc-hint');
const runHint = document.getElementById('run-hint');

// --- Scene, Camera, Renderer ---
// Detect the device tier once so render resolution and scene density stay
// comfortable on phones/low-end laptops without touching the world layout.
const dreamQuality = detectDreamQuality();
const DREAM_MAX_DPR = dreamQuality === 'low' ? 1.25 : dreamQuality === 'medium' ? 1.6 : 2.0;
const DREAM_COMPOSER_DPR = dreamQuality === 'low' ? 1.15 : dreamQuality === 'medium' ? 1.4 : 1.75;

const scene = new THREE.Scene();
scene.background = new THREE.Color(0xcfe0ff);
scene.fog = new THREE.FogExp2(0xcbd9ff, 0.0062);

const camera = new THREE.PerspectiveCamera(
  45,
  container.clientWidth / container.clientHeight,
  0.1,
  300
);
camera.position.set(16, 11, 18);

const renderer = new THREE.WebGLRenderer({ antialias: true, powerPreference: 'high-performance' });
renderer.setSize(container.clientWidth, container.clientHeight);
renderer.setPixelRatio(Math.min(window.devicePixelRatio, DREAM_MAX_DPR));
renderer.shadowMap.enabled = true;
renderer.shadowMap.type = THREE.PCFSoftShadowMap;
renderer.toneMapping = THREE.ACESFilmicToneMapping;
renderer.toneMappingExposure = 0.86;
container.appendChild(renderer.domElement);

// --- Post-processing: gentle bloom + pastel colour grade + vignette ---
const composer = new EffectComposer(renderer);
composer.setPixelRatio(Math.min(window.devicePixelRatio, DREAM_COMPOSER_DPR));
composer.setSize(container.clientWidth, container.clientHeight);

const renderPass = new RenderPass(scene, camera);
composer.addPass(renderPass);

const bloomPass = new UnrealBloomPass(
  new THREE.Vector2(container.clientWidth, container.clientHeight),
  0.3,
  0.7,
  0.85
);
composer.addPass(bloomPass);

const PastelGradeShader = {
  uniforms: {
    tDiffuse: { value: null },
    uVignette: { value: 0.32 },
    uSaturation: { value: 1.06 },
    uCool: { value: new THREE.Color(0x8fa8ff) },
    uWarm: { value: new THREE.Color(0xffe8c9) },
    uDreamShadow: { value: new THREE.Color(0x7468d8) },
    uDreamHaze: { value: new THREE.Color(0xbfc8ff) },
  },
  vertexShader: /* glsl */ `
    varying vec2 vUv;
    void main() {
      vUv = uv;
      gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
    }
  `,
  fragmentShader: /* glsl */ `
    uniform sampler2D tDiffuse;
    uniform float uVignette;
    uniform float uSaturation;
    uniform vec3 uCool;
    uniform vec3 uWarm;
    uniform vec3 uDreamShadow;
    uniform vec3 uDreamHaze;
    varying vec2 vUv;
    void main() {
      vec4 tex = texture2D(tDiffuse, vUv);
      vec3 col = tex.rgb;
      float luma = dot(col, vec3(0.2126, 0.7152, 0.0722));
      col = mix(vec3(luma), col, uSaturation);
      // Pastel split-tone: cool lavender shadows, warm gold highlights.
      col = mix(col, col * uCool, smoothstep(0.55, 0.0, luma) * 0.16);
      col = mix(col, col * uWarm, smoothstep(0.45, 1.0, luma) * 0.10);
      // Dream dimension: richer violet shadows + a whisper of blue haze.
      col = mix(col, col * uDreamShadow, smoothstep(0.48, 0.0, luma) * 0.12);
      col += uDreamHaze * 0.012 * (1.0 - smoothstep(0.35, 0.85, luma));
      col = (col - 0.5) * 1.015 + 0.5;
      float vig = smoothstep(0.92, 0.28, distance(vUv, vec2(0.5)));
      col *= mix(1.0, vig, uVignette);
      gl_FragColor = vec4(col, tex.a);
    }
  `,
};
const gradePass = new ShaderPass(PastelGradeShader);
composer.addPass(gradePass);
composer.addPass(new OutputPass());


const controls = new OrbitControls(camera, renderer.domElement);
controls.enableDamping = true;
controls.dampingFactor = 0.06;
controls.maxPolarAngle = Math.PI / 2 - 0.03;
controls.minDistance = 4;
controls.maxDistance = 65;
controls.target.set(0, 2, 0);

const fpsControls = new PointerLockControls(camera, renderer.domElement);

// --- 3D Character Avatar (celestial_girl.glb, scaled to human size) ---
const CHARACTER_HEIGHT = 0.9; // ~1.8m in the explore pavilion's units
const EYE_HEIGHT = CHARACTER_HEIGHT * 0.9;
const characterGroup = new THREE.Group();
characterGroup.position.set(0, 0, -1.8);
const spawnPoint = new THREE.Vector3(0, 0, -1.8);

const ringGeo = new THREE.RingGeometry(0.16, 0.21, 32);
const ringMat = new THREE.MeshBasicMaterial({
  color: 0x3730A3,
  side: THREE.DoubleSide,
  transparent: true,
  opacity: 0.55,
});
const ringMesh = new THREE.Mesh(ringGeo, ringMat);
ringMesh.rotation.x = -Math.PI / 2;
ringMesh.position.y = 0.02;
characterGroup.add(ringMesh);

characterGroup.visible = true;
scene.add(characterGroup);

let charModel = null;
let charBaseScale = 1;
let charBaseY = 0;
let charMixer = null;
let charHasClips = false;
const charActions = {};
let activeCharAction = null;

// --- Procedural skeletal animation ---
// celestial_girl_rigged_nostaff.glb ships with a full 76-bone rig but NO
// animation clips. Instead of leaving her frozen in bind pose, we drive the
// bones ourselves (idle / walk / run / jump) using offsets from the rest pose.
const charRig = {
  bones: Object.create(null),
  restQuat: new Map(),
  axes: new Map(),
};
const CHAR_WORLD_X = new THREE.Vector3(1, 0, 0);
const CHAR_WORLD_Y = new THREE.Vector3(0, 1, 0);
const CHAR_WORLD_Z = new THREE.Vector3(0, 0, 1);
const _boneWorldQ = new THREE.Quaternion();
const _boneWorldQInv = new THREE.Quaternion();
let charWalkPhase = 0;
let charIdlePhase = 0;

function registerCharBone(bone) {
  charRig.bones[bone.name] = bone;
  charRig.restQuat.set(bone.name, bone.quaternion.clone());
  // Cache each world axis expressed in the bone's own rest space so we can
  // rotate bones in world-aligned pitch / yaw / roll terms.
  bone.getWorldQuaternion(_boneWorldQ);
  _boneWorldQInv.copy(_boneWorldQ).invert();
  charRig.axes.set(bone.name, {
    x: CHAR_WORLD_X.clone().applyQuaternion(_boneWorldQInv).normalize(),
    y: CHAR_WORLD_Y.clone().applyQuaternion(_boneWorldQInv).normalize(),
    z: CHAR_WORLD_Z.clone().applyQuaternion(_boneWorldQInv).normalize(),
  });
}

const _poseOffset = new THREE.Quaternion();
const _poseAxisQ = new THREE.Quaternion();
const _poseTarget = new THREE.Quaternion();
const _poseRest = new THREE.Quaternion();

function poseBone(name, pitch = 0, yaw = 0, roll = 0, damp = 16, dt = 1 / 60) {
  const bone = charRig.bones[name];
  const axes = charRig.axes.get(name);
  if (!bone || !axes) return;
  _poseOffset.set(0, 0, 0, 1);
  if (pitch) _poseOffset.multiply(_poseAxisQ.setFromAxisAngle(axes.x, pitch));
  if (yaw) _poseOffset.multiply(_poseAxisQ.setFromAxisAngle(axes.y, yaw));
  if (roll) _poseOffset.multiply(_poseAxisQ.setFromAxisAngle(axes.z, roll));
  _poseRest.copy(charRig.restQuat.get(name));
  _poseTarget.copy(_poseRest).multiply(_poseOffset);
  bone.quaternion.slerp(_poseTarget, 1 - Math.exp(-damp * dt));
}

function playCharAnimation(name) {
  if (!charHasClips) return;
  const next = charActions[name] || charActions.idle;
  if (!next || next === activeCharAction) return;
  if (activeCharAction) {
    activeCharAction.fadeOut(0.18);
  }
  next.reset().fadeIn(0.18).play();
  activeCharAction = next;
}

function poseRelaxedHands(side, curl, spread, dt, damp) {
  const s = side;
  const sign = s === 'L' ? -1 : 1; // curl toward the palm
  const chain = [
    ['index_finger', 0.0],
    ['middle_finger', 0.02],
    ['ring_finger', 0.04],
    ['pinky', 0.07],
  ];
  chain.forEach(([base, spreadOffset], i) => {
    poseBone(base + s, 0, sign * curl, sign * (spread * (i - 1.5) + spreadOffset), damp, dt);
    poseBone(base + s + '001', 0, sign * curl * 1.05, 0, damp, dt);
    poseBone(base + s + '002', 0, sign * curl * 0.9, 0, damp, dt);
  });

  // Thumb folds gently across the palm.
  poseBone('thumb' + s, 0, sign * curl * 0.35, sign * -0.10, damp, dt);
  poseBone('thumb' + s + '001', 0, sign * curl * 0.50, 0, damp, dt);
  poseBone('thumb' + s + '002', 0, sign * curl * 0.45, 0, damp, dt);
}

function applyProceduralCharacterPose(dt, motion) {
  if (!charModel) return;
  const isMoving = motion === 'walk' || motion === 'run';
  const isRun = motion === 'run';
  const isJump = motion === 'jump';

  if (isMoving) {
    charWalkPhase += dt * (isRun ? 11.5 : 7.4);
  }
  charIdlePhase += dt;

  const phase = charWalkPhase;
  const swing = Math.sin(phase);
  const cosP = Math.cos(phase);
  const idle = charIdlePhase;

  let legLPitch = 0;
  let legRPitch = 0;
  let kneeL = 0;
  let kneeR = 0;
  let armLPitch = 0;
  let armRPitch = 0;
  let armLRoll = 0;
  let armRRoll = 0;
  let elbowL = 0;
  let elbowR = 0;
  let spinePitch = 0;
  let spineYaw = 0;
  let spineRoll = 0;
  let headPitch = 0;
  let headYaw = 0;
  let cloakPitch = 0;
  let cloakRoll = 0;
  let bob = 0;
  let fingerCurl = 0.3;
  let fingerSpread = 0.02;

  if (isMoving) {
    const legA = isRun ? 0.88 : 0.55;
    const armA = isRun ? 0.80 : 0.44;
    const kneeBase = isRun ? 0.16 : 0.06;
    const kneeAmp = isRun ? 1.05 : 0.68;

    // Legs swing in the sagittal plane. Negative pitch = forward (+Z).
    legLPitch = -swing * legA;
    legRPitch = swing * legA;
    // The knee flexes most during the forward swing of the same leg.
    kneeL = kneeBase + kneeAmp * Math.max(0, cosP);
    kneeR = kneeBase + kneeAmp * Math.max(0, -cosP);

    // Arms counter-swing against the legs.
    armLPitch = swing * armA;
    armRPitch = -swing * armA;
    armLRoll = -0.20;
    armRRoll = 0.20;
    elbowL = -(0.26 + (isRun ? 0.60 : 0.30) * Math.max(0, -swing));
    elbowR = -(0.26 + (isRun ? 0.60 : 0.30) * Math.max(0, swing));
    fingerCurl = isRun ? 0.72 : 0.42;
    fingerSpread = 0.02;

    spinePitch = isRun ? 0.22 : 0.06;
    spineYaw = -swing * (isRun ? 0.11 : 0.05);
    spineRoll = swing * (isRun ? 0.06 : 0.03);
    headPitch = isRun ? -0.12 : -0.03;
    headYaw = swing * 0.05;
    cloakPitch = isRun ? 0.40 : 0.18 + Math.max(0, swing) * 0.10;
    cloakRoll = Math.sin(phase * 0.5) * 0.05;
    bob = Math.abs(Math.sin(phase)) * (isRun ? 0.030 : 0.015);
  } else if (isJump) {
    legLPitch = -0.45;
    legRPitch = 0.18;
    kneeL = 1.0;
    kneeR = 0.62;
    armLPitch = -0.55;
    armRPitch = -0.55;
    armLRoll = -0.38;
    armRRoll = 0.38;
    elbowL = -0.55;
    elbowR = -0.55;
    spinePitch = 0.10;
    headPitch = -0.06;
    cloakPitch = 0.60;
    fingerCurl = 0.78;
  } else {
    // Idle: soft breathing, tiny weight shift, curious head turns.
    const breathe = Math.sin(idle * 1.6);
    spinePitch = 0.02 + breathe * 0.014;
    spineYaw = Math.sin(idle * 0.42) * 0.035;
    spineRoll = Math.sin(idle * 0.55) * 0.02;
    headPitch = -0.02 + Math.sin(idle * 1.15) * 0.012;
    headYaw = Math.sin(idle * 0.38) * 0.16;
    armLPitch = Math.sin(idle * 1.05) * 0.03;
    armRPitch = Math.sin(idle * 1.05 + 0.9) * 0.03;
    armLRoll = -0.24;
    armRRoll = 0.24;
    elbowL = -0.24 + Math.sin(idle * 1.05) * 0.03;
    elbowR = -0.24 + Math.sin(idle * 1.05 + 0.7) * 0.035;
    kneeL = 0.03;
    kneeR = 0.03;
    cloakPitch = 0.05 + breathe * 0.02;
    cloakRoll = Math.sin(idle * 0.5) * 0.03;
    bob = breathe * 0.002;
    fingerCurl = 0.26 + Math.sin(idle * 1.05) * 0.025;
    fingerSpread = 0.02;
  }

  const damp = isMoving ? 20 : 12;
  poseBone('spine', spinePitch, spineYaw, spineRoll, 12, dt);
  poseBone('spine001', spinePitch * 0.55, spineYaw * 0.55, spineRoll * 0.6, 12, dt);
  poseBone('spine002', spinePitch * 0.35, spineYaw * 0.4, -spineRoll * 0.35, 12, dt);
  poseBone('head', headPitch, headYaw, 0, 9, dt);

  poseBone('legL', legLPitch, 0, 0, damp, dt);
  poseBone('legR', legRPitch, 0, 0, damp, dt);
  poseBone('legL001', kneeL, 0, 0, damp, dt);
  poseBone('legR001', kneeR, 0, 0, damp, dt);
  poseBone('ankleL', -(legLPitch + kneeL) * 0.55, 0, 0, damp, dt);
  poseBone('ankleR', -(legRPitch + kneeR) * 0.55, 0, 0, damp, dt);

  poseBone('armL', armLPitch, 0, armLRoll, damp, dt);
  poseBone('armR', armRPitch, 0, armRRoll, damp, dt);
  poseBone('armL001', elbowL, 0, 0, damp, dt);
  poseBone('armR001', elbowR, 0, 0, damp, dt);
  poseBone('wristL', 0, 0, -0.06, damp, dt);
  poseBone('wristR', 0, 0, 0.06, damp, dt);
  poseRelaxedHands('L', fingerCurl, fingerSpread, dt, damp);
  poseRelaxedHands('R', fingerCurl, fingerSpread, dt, damp);

  poseBone('cloak', cloakPitch, 0, cloakRoll, 8, dt);
  poseBone('cloakL', cloakPitch * 0.55, 0, cloakRoll * 1.8 - 0.02, 8, dt);
  poseBone('cloakR', cloakPitch * 0.55, 0, cloakRoll * 1.8 + 0.02, 8, dt);

  charModel.position.y = charBaseY + bob;
}

// --- Exploration State & WASD + Jump Input ---
let exploreMode = 'top'; // 'fps' | 'top'
const keys = { w: false, a: false, s: false, d: false, shift: false, q: false };
let velocityY = 0;
let isGrounded = true;
const GRAVITY = -14.0;
const JUMP_FORCE = 4.6;

window.addEventListener('keydown', (e) => {
  // Never let WASD/jump fire while the user is typing in a field, or while
  // Otty's dialogue is open.
  if (isTypingTarget(e.target)) return;
  if (anyNpcDialogOpen()) return;
  if (isTeleportOpen()) return;
  const k = e.key.toLowerCase();
  if (k === 'w' || e.key === 'ArrowUp') keys.w = true;
  if (k === 's' || e.key === 'ArrowDown') keys.s = true;
  if (k === 'a' || e.key === 'ArrowLeft') keys.a = true;
  if (k === 'd' || e.key === 'ArrowRight') keys.d = true;
  if (e.key === 'Shift') keys.shift = true;
  if (k === 'q') keys.q = true;
  if (e.code === 'Space' && (exploreMode === 'fps' || exploreMode === 'top') && isGrounded) {
    e.preventDefault();
    velocityY = JUMP_FORCE;
    isGrounded = false;
  }
});

window.addEventListener('keyup', (e) => {
  const k = e.key.toLowerCase();
  if (k === 'w' || e.key === 'ArrowUp') keys.w = false;
  if (k === 's' || e.key === 'ArrowDown') keys.s = false;
  if (k === 'a' || e.key === 'ArrowLeft') keys.a = false;
  if (k === 'd' || e.key === 'ArrowRight') keys.d = false;
  if (e.key === 'Shift') keys.shift = false;
  if (k === 'q') keys.q = false;
});

renderer.domElement.addEventListener('click', () => {
  if (exploreMode === 'fps' && !fpsControls.isLocked) {
    fpsControls.lock();
  }
});

// --- Lighting (Dreamy Pastel Daylight) ---
const hemiLight = new THREE.HemisphereLight(0xf4ecff, 0x5f6fae, 0.78);
hemiLight.position.set(0, 30, 0);
scene.add(hemiLight);

const sunLight = new THREE.DirectionalLight(0xfff5e6, 1.45);
sunLight.castShadow = true;
sunLight.shadow.mapSize.set(2048, 2048);
sunLight.shadow.camera.near = 1;
sunLight.shadow.camera.far = 70;
const d = 14;
sunLight.shadow.camera.left = -d;
sunLight.shadow.camera.right = d;
sunLight.shadow.camera.top = d;
sunLight.shadow.camera.bottom = -d;
// Soft normal bias keeps the toon floor free of shadow acne.
sunLight.shadow.bias = -0.0001;
sunLight.shadow.normalBias = 0.04;
sunLight.shadow.radius = 4;
scene.add(sunLight);

const fillLight = new THREE.DirectionalLight(0xbfe9ff, 0.38);
fillLight.position.set(-14, 10, -12);
scene.add(fillLight);

// Soft ambient fill so the pavilion never turns pitch black at night.
const ambientLight = new THREE.AmbientLight(0xb9c6ff, 0.14);
scene.add(ambientLight);

// Colored plaza uplights that fade in after dusk.
const plazaGlowA = new THREE.PointLight(0xa9b6ff, 0, 30, 1.7);
plazaGlowA.position.set(-6.5, 3.2, 4.5);
scene.add(plazaGlowA);

const plazaGlowB = new THREE.PointLight(0x8ff0e4, 0, 28, 1.8);
plazaGlowB.position.set(6.5, 2.6, -4.5);
scene.add(plazaGlowB);

function updateSunPosition(elevationDeg) {
  const rad = THREE.MathUtils.degToRad(elevationDeg);
  const azimuth = THREE.MathUtils.degToRad(38);
  const radius = 32;
  sunLight.position.set(
    radius * Math.cos(rad) * Math.sin(azimuth),
    radius * Math.sin(rad),
    radius * Math.cos(rad) * Math.cos(azimuth)
  );
  if (fresnelMaterial) {
    fresnelMaterial.uniforms.uSunDir.value.copy(sunLight.position).normalize();
  }
  if (typeof skyMaterial !== 'undefined') {
    skyMaterial.uniforms.uSunDir.value.copy(sunLight.position).normalize();
  }
}

// --- Custom GLSL Shader 0: Atmospheric Sky Dome with Sun Halo & Drifting Clouds ---
const skyGeo = new THREE.SphereGeometry(140, 32, 24);
const skyMaterial = new THREE.ShaderMaterial({
  side: THREE.BackSide,
  depthWrite: false,
  uniforms: {
    uTime: { value: 0 },
    uSunDir: { value: new THREE.Vector3(1, 1, 1).normalize() },
    uMoonDir: { value: new THREE.Vector3(0.55, 0.40, -0.73).normalize() },
    uZenithColor: { value: new THREE.Color(0x6d9be6) },  // Pastel Sky Blue
    uMidColor: { value: new THREE.Color(0xb6c7f2) },     // Lavender Haze
    uHorizonColor: { value: new THREE.Color(0xdbe4fa) }, // Soft Blush Horizon
    uSunColor: { value: new THREE.Color(0xfff0c8) },     // Soft Golden Sun
    uIsNight: { value: 0.0 },
    // 0 = low, 1 = medium, 2 = high. Drives cheap shader paths per device.
    uQuality: {
      value: dreamQuality === 'high' ? 2 : dreamQuality === 'medium' ? 1 : 0,
    },
    // Aurora animation is frozen on low-end devices (static ribbons only).
    uAuroraMove: { value: dreamQuality === 'low' ? 0 : 1 },
    // Deep dream palette for the space below the floating islands.
    uDeepColorA: { value: new THREE.Color(0x1a0f3d) },   // indigo
    uDeepColorB: { value: new THREE.Color(0x2e2066) },   // violet
    uDeepColorC: { value: new THREE.Color(0x0f2a4a) },   // deep teal-blue
    uDeepGlow: { value: new THREE.Color(0x8f7bff) },     // nebula glow
  },
  vertexShader: /* glsl */ `
    varying vec3 vWorldDir;
    void main() {
      vec4 worldPos = modelMatrix * vec4(position, 1.0);
      vWorldDir = normalize(worldPos.xyz);
      gl_Position = projectionMatrix * viewMatrix * worldPos;
    }
  `,
  fragmentShader: /* glsl */ `
    varying vec3 vWorldDir;
    uniform float uTime;
    uniform vec3 uSunDir;
    uniform vec3 uMoonDir;
    uniform vec3 uZenithColor;
    uniform vec3 uMidColor;
    uniform vec3 uHorizonColor;
    uniform vec3 uSunColor;
    uniform float uIsNight;
    uniform float uQuality;
    uniform float uAuroraMove;
    uniform vec3 uDeepColorA;
    uniform vec3 uDeepColorB;
    uniform vec3 uDeepColorC;
    uniform vec3 uDeepGlow;

    // Simple 2D hash noise for soft drifting clouds
    float hash(vec2 p) {
      return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453123);
    }
    float noise(vec2 p) {
      vec2 i = floor(p);
      vec2 f = fract(p);
      vec2 u = f * f * (3.0 - 2.0 * f);
      return mix(
        mix(hash(i + vec2(0.0, 0.0)), hash(i + vec2(1.0, 0.0)), u.x),
        mix(hash(i + vec2(0.0, 1.0)), hash(i + vec2(1.0, 1.0)), u.x),
        u.y
      );
    }

    // Small 3-octave fbm for the nebula. Kept cheap: the sky shader fills the
    // whole screen, so every extra octave is real fill-rate cost.
    float fbm(vec2 p) {
      float v = 0.0;
      float a = 0.5;
      for (int i = 0; i < 3; i++) {
        v += a * noise(p);
        p = p * 2.03 + vec2(11.3, 7.1);
        a *= 0.5;
      }
      return v;
    }

    // Faint distant galaxy: an irregular soft haze with a slightly brighter
    // core. No hard spiral arms, so it never reads as a graphic disc.
    float galaxy(vec3 dir, vec3 center, float size, float rot) {
      vec3 up = normalize(cross(center, vec3(0.0, 1.0, 0.0)));
      vec3 right = normalize(cross(center, up));
      vec3 delta = dir - center;
      vec2 q = vec2(dot(delta, right), dot(delta, up)) / size;
      float r = length(q);
      float ang = atan(q.y, q.x);
      float wobble = 0.78 + 0.22 * sin(ang * 3.0 + rot) + 0.10 * sin(ang * 7.0 - rot * 2.0);
      float body = exp(-r * r * 2.2 / wobble);
      float haze = exp(-r * r * 0.65 / wobble) * 0.34;
      float dust = (0.5 + 0.5 * sin(ang * 2.0 + r * 5.0 + rot)) * exp(-r * r * 1.4) * 0.25;
      return (body + haze + dust) * smoothstep(0.0, 0.18, dir.y);
    }

    // Soft shooting-star/comet streak along the great circle from a to b.
    float cometStreak(vec3 dir, vec3 a, vec3 b, float t, float trailLen, float falloff) {
      vec3 n = normalize(cross(a, b));
      vec3 tangent = normalize(b - a * dot(a, b));
      float total = atan(dot(b, tangent), dot(a, b));
      vec3 planeDir = dir - n * dot(dir, n);
      float pl = length(planeDir);
      if (pl < 0.0001) return 0.0;
      planeDir /= pl;
      float along = atan(dot(planeDir, tangent), dot(planeDir, a));
      float head = t * total;
      float behind = head - along;
      float trail = (behind > 0.0 && behind < trailLen) ? exp(-behind * falloff) : 0.0;
      float band = exp(-pow(dot(dir, n) / 0.0040, 2.0));
      float headGlow = exp(-pow((along - head) / 0.011, 2.0) - pow(dot(dir, n) / 0.018, 2.0)) * 1.35;
      return (trail * 0.8 + headGlow) * band;
    }

    // One thin, softly glowing star layer. Each hash cell can hold a single
    // tiny star; brightness, tint and twinkle vary per cell. Rendered inside
    // the existing sky shader, so stars cost no geometry or extra draw calls.
    vec3 starLayer(vec3 dir, float scale, float threshold, float seedOffset, float time) {
      vec2 uv = dir.xz / (dir.y + 0.26) * scale;
      vec2 cell = floor(uv);
      vec2 f = fract(uv) - 0.5;
      float seed = hash(cell + seedOffset);
      if (seed < threshold) return vec3(0.0);

      vec2 jitter = vec2(
        hash(cell + seedOffset + 3.7),
        hash(cell + seedOffset + 8.1)
      ) - 0.5;
      float d = length(f - jitter * 0.55);
      float core = exp(-d * d * 320.0);
      float halo = exp(-d * d * 64.0) * 0.22;
      float brightness = 0.55 + 0.45 * hash(cell + seedOffset + 12.9);
      float twinkle = 0.80 + 0.20 * sin(time * (0.5 + seed * 1.9) + seed * 83.0);
      float tint = hash(cell + seedOffset + 21.3);

      vec3 col = mix(vec3(0.80, 0.82, 1.0), vec3(1.0, 0.96, 0.98), step(0.55, tint));
      col = mix(col, vec3(0.70, 0.92, 1.0), step(0.88, tint));
      return col * (core + halo) * brightness * twinkle;
    }

    // Distance to a line segment, softened into a glow. Used for the faint
    // constellation lines so they read as starlight, never as hard geometry.
    float segGlow(vec2 p, vec2 a, vec2 b, float w) {
      vec2 pa = p - a;
      vec2 ba = b - a;
      float h = clamp(dot(pa, ba) / max(dot(ba, ba), 0.0001), 0.0, 1.0);
      float d = length(pa - ba * h);
      return exp(-pow(d / w, 2.0));
    }

    // A couple of hand-tuned shapes; each returns soft lines + bright nodes.
    float constellationA(vec2 p) {
      vec2 p0 = vec2(-1.00, -0.30);
      vec2 p1 = vec2(-0.48, 0.12);
      vec2 p2 = vec2(0.08, 0.34);
      vec2 p3 = vec2(0.58, 0.10);
      vec2 p4 = vec2(0.86, -0.44);
      vec2 p5 = vec2(0.18, -0.68);
      vec2 p6 = vec2(-0.52, -0.58);
      float lines = segGlow(p, p0, p1, 0.032) + segGlow(p, p1, p2, 0.032)
                  + segGlow(p, p2, p3, 0.032) + segGlow(p, p3, p4, 0.032)
                  + segGlow(p, p4, p5, 0.032) + segGlow(p, p5, p6, 0.032)
                  + segGlow(p, p6, p0, 0.032);
      float nodes = exp(-dot(p - p0, p - p0) * 85.0)
                  + exp(-dot(p - p1, p - p1) * 85.0)
                  + exp(-dot(p - p2, p - p2) * 85.0)
                  + exp(-dot(p - p3, p - p3) * 85.0)
                  + exp(-dot(p - p4, p - p4) * 85.0)
                  + exp(-dot(p - p5, p - p5) * 85.0)
                  + exp(-dot(p - p6, p - p6) * 85.0);
      return lines * 0.55 + nodes * 0.85;
    }

    float constellationB(vec2 p) {
      vec2 b0 = vec2(-0.85, 0.42);
      vec2 b1 = vec2(-0.24, 0.58);
      vec2 b2 = vec2(0.26, 0.30);
      vec2 b3 = vec2(0.72, 0.52);
      vec2 b4 = vec2(0.60, -0.20);
      vec2 b5 = vec2(-0.04, -0.52);
      vec2 b6 = vec2(-0.62, -0.18);
      float lines = segGlow(p, b0, b1, 0.032) + segGlow(p, b1, b2, 0.032)
                  + segGlow(p, b2, b3, 0.032) + segGlow(p, b2, b4, 0.032)
                  + segGlow(p, b4, b5, 0.032) + segGlow(p, b5, b6, 0.032)
                  + segGlow(p, b6, b0, 0.032);
      float nodes = exp(-dot(p - b0, p - b0) * 85.0)
                  + exp(-dot(p - b1, p - b1) * 85.0)
                  + exp(-dot(p - b2, p - b2) * 85.0)
                  + exp(-dot(p - b3, p - b3) * 85.0)
                  + exp(-dot(p - b4, p - b4) * 85.0)
                  + exp(-dot(p - b5, p - b5) * 85.0);
      return lines * 0.5 + nodes * 0.8;
    }

    float constellationC(vec2 p) {
      vec2 c0 = vec2(-0.90, 0.05);
      vec2 c1 = vec2(-0.34, -0.10);
      vec2 c2 = vec2(0.16, 0.12);
      vec2 c3 = vec2(0.66, 0.00);
      vec2 c4 = vec2(0.06, 0.74);
      vec2 c5 = vec2(-0.10, -0.64);
      float lines = segGlow(p, c0, c1, 0.030) + segGlow(p, c1, c2, 0.030)
                  + segGlow(p, c2, c3, 0.030) + segGlow(p, c2, c4, 0.030)
                  + segGlow(p, c2, c5, 0.030);
      float nodes = exp(-dot(p - c0, p - c0) * 95.0)
                  + exp(-dot(p - c1, p - c1) * 95.0)
                  + exp(-dot(p - c2, p - c2) * 95.0)
                  + exp(-dot(p - c3, p - c3) * 95.0)
                  + exp(-dot(p - c4, p - c4) * 95.0);
      return lines * 0.45 + nodes * 0.75;
    }

    float constellationAt(vec3 dir) {
      vec3 cA = normalize(vec3(0.15, 0.62, -0.85));
      vec3 cB = normalize(vec3(-0.72, 0.50, 0.48));
      vec3 cC = normalize(vec3(0.82, 0.46, 0.36));
      vec3 rA = normalize(cross(cA, vec3(0.0, 1.0, 0.0)));
      vec3 uA = normalize(cross(rA, cA));
      vec3 rB = normalize(cross(cB, vec3(0.0, 1.0, 0.0)));
      vec3 uB = normalize(cross(rB, cB));
      vec3 rC = normalize(cross(cC, vec3(0.0, 1.0, 0.0)));
      vec3 uC = normalize(cross(rC, cC));
      float total = 0.0;
      total += constellationA(vec2(dot(dir, rA), dot(dir, uA)) / 0.115);
      total += constellationB(vec2(dot(dir, rB), dot(dir, uB)) / 0.105);
      total += constellationC(vec2(dot(dir, rC), dot(dir, uC)) / 0.10);
      return total;
    }

    // Very slow aurora ribbons: horizontal arcs that breathe and drift. Shape
    // is cheap (sines + one noise lookup) so it can run on the sky dome.
    float auroraRibbon(vec3 dir, float seed, float speed) {
      float az = atan(dir.z, dir.x);
      float y = dir.y;
      float t = uTime * uAuroraMove * speed;
      float wave = sin(az * 2.1 + t * 0.05 + seed * 6.283) * 0.5
                 + sin(az * 4.3 - t * 0.035 + seed * 11.0) * 0.26
                 + sin(az * 7.7 + t * 0.02 + seed * 17.0) * 0.12;
      float center = 0.30 + seed * 0.24 + wave * 0.10;
      float width = 0.07 + 0.03 * sin(az * 3.0 + seed * 5.0);
      float d = (y - center) / width;
      float ribbon = exp(-d * d * 2.4);
      float vert = smoothstep(0.05, 0.20, y) * (1.0 - smoothstep(0.52, 0.95, y));
      float patches = 0.45 + 0.55 * noise(vec2(az * 2.2 + t * 0.02, seed * 9.0 + y * 2.0));
      return ribbon * vert * patches;
    }

    // Elegant full moon: a soft-edged ivory disc with a barely-there limb
    // darkening, so it reads as a full moon without looking flat or clipped.
    float moonShape(vec3 dir) {
      vec3 mR = normalize(cross(uMoonDir, vec3(0.0, 1.0, 0.0)));
      vec3 mU = normalize(cross(mR, uMoonDir));
      vec2 p = vec2(dot(dir, mR), dot(dir, mU)) / 0.05;
      float r = length(p);
      float disc = smoothstep(1.04, 0.92, r);
      float limb = 0.86 + 0.14 * smoothstep(1.0, 0.15, r);
      return disc * limb;
    }

    void main() {
      vec3 dir = normalize(vWorldDir);
      float h = clamp(dir.y, 0.0, 1.0);

      // Sunset 3-stop sky gradient
      vec3 col = mix(uHorizonColor, uMidColor, smoothstep(0.0, 0.28, h));
      col = mix(col, uZenithColor, smoothstep(0.22, 0.85, h));

      // Sun / Moon disc & atmospheric halo. At night the sun vanishes (it must
      // not compete with the moon), leaving the moon as the only bright disc.
      float sunAmt = max(dot(dir, normalize(uSunDir)), 0.0);
      col += uSunColor * pow(sunAmt, mix(8.0, 24.0, uIsNight)) * mix(0.55, 0.0, uIsNight);
      col += vec3(1.0, 0.96, 0.88) * smoothstep(0.995, 0.9992, sunAmt) * mix(0.95, 0.0, uIsNight);

      // Sparse stars are layered on after the nebula below.

      // --- Cosmic dream sky --------------------------------------------
      // Soft nebula, faint galaxies, sparse stars and rare comets live on the
      // sky dome itself: no extra geometry, no volumetrics, very slow motion.
      float skyY = max(dir.y, 0.0);
      vec2 skyUV = dir.xz / (skyY + 0.34);
      float nebA = fbm(skyUV * 0.62 + vec2(uTime * 0.0035, uTime * 0.0016));
      float nebB = fbm(skyUV * 1.45 - vec2(uTime * 0.0024, uTime * 0.0040));
      float nebC = noise(skyUV * 3.10 + vec2(uTime * 0.0011, -uTime * 0.0013));
      float neb = smoothstep(0.34, 0.92, nebA * 0.58 + nebB * 0.30 + nebC * 0.12);
      neb = pow(neb, 1.32);
      neb *= smoothstep(0.02, 0.30, dir.y);
      // A whisper of cyan in a few folds keeps the violet/blue palette alive.
      float nebCyan = smoothstep(0.62, 0.96,
        noise(skyUV * 0.9 + vec2(-uTime * 0.0020, uTime * 0.0025)) * 0.72 + nebC * 0.28);
      nebCyan *= smoothstep(0.05, 0.35, dir.y);

      vec3 nebCol = mix(vec3(0.18, 0.14, 0.36), vec3(0.46, 0.38, 0.74), nebB);
      nebCol = mix(nebCol, vec3(0.22, 0.38, 0.74), nebC * 0.38);
      nebCol = mix(nebCol, vec3(0.26, 0.54, 0.74), nebCyan * 0.35);
      nebCol += vec3(0.52, 0.46, 0.88) * pow(neb, 2.0) * 0.20;
      nebCol += vec3(0.72, 0.66, 1.0) * pow(nebA, 4.0) * 0.10;
      col = mix(col, nebCol, neb * mix(0.12, 0.34, uIsNight));

      // Two small, distant galaxies, kept far from the moon so it stays the
      // clear landmark: soft arms, low contrast, no obvious spiral disc.
      float galA = galaxy(dir, normalize(vec3(0.10, 0.74, 0.66)), 0.13, uTime * 0.002 + 0.7);
      float galB = galaxy(dir, normalize(vec3(-0.82, 0.44, -0.36)), 0.09, uTime * -0.0016 + 2.1);
      col += vec3(0.72, 0.68, 1.0) * galA * mix(0.02, 0.065, uIsNight);
      col += vec3(0.58, 0.76, 1.0) * galB * mix(0.02, 0.05, uIsNight);

      // Delicate cosmic dust catching the nebula light.
      col += vec3(0.62, 0.58, 1.0) * pow(nebA, 3.0) * smoothstep(0.10, 0.55, dir.y) * 0.04;

      // Multi-depth stars: mostly dim white/lavender, a rare pale-cyan one.
      // The deepest, faintest layer is high-quality only.
      float starMask = smoothstep(0.03, 0.28, dir.y);
      vec3 stars = starLayer(dir, 150.0, 0.9940, 1.7, uTime) * 0.72;
      stars += starLayer(dir, 240.0, 0.9982, 9.3, uTime) * 0.45;
      if (uQuality > 1.5) {
        stars += starLayer(dir, 360.0, 0.9993, 21.3, uTime) * 0.30;
      }
      col += stars * mix(0.05, 0.85, uIsNight) * starMask;

      // Faint constellations: thin connecting lines, only when the sky is dark.
      if (uIsNight > 0.30 && uQuality > 0.5) {
        float con = constellationAt(dir);
        col += vec3(0.66, 0.72, 1.0) * con * uIsNight * 0.30 * starMask;
      }

      // --- Aurora ribbons: mid-distance, always behind the moon and clouds ---
      if (uIsNight > 0.15) {
        float aur = auroraRibbon(dir, 0.17, 1.0) * 0.85;
        if (uQuality > 0.5) aur += auroraRibbon(dir, 0.58, 0.8) * 0.55;
        if (uQuality > 1.5) aur += auroraRibbon(dir, 0.82, 1.2) * 0.32;
        aur *= uIsNight;
        vec3 aurCol = mix(vec3(0.36, 0.80, 0.94), vec3(0.60, 0.48, 0.96),
                          smoothstep(0.18, 0.72, dir.y));
        aurCol = mix(aurCol, vec3(0.52, 0.60, 1.0), 0.25);
        col += aurCol * aur * mix(0.10, 0.26, uIsNight);
      }

      // --- Crescent moon: a quiet landmark with a soft atmospheric halo ---
      float moon = moonShape(dir);
      float moonDot = max(dot(dir, uMoonDir), 0.0);
      float moonHalo = pow(moonDot, 40.0) * 0.06 + pow(moonDot, 300.0) * 0.22;
      vec3 moonCol = mix(vec3(0.90, 0.89, 1.0), vec3(1.0, 0.99, 0.96), moon);
      col += vec3(0.84, 0.83, 1.0) * moonHalo * uIsNight;
      col = mix(col, moonCol, moon * smoothstep(0.05, 0.35, uIsNight));

      // A single occasional shooting star. One short window per long cycle;
      // direction, tint and timing vary per cycle. No two can overlap.
      float starPeriod = mix(58.0, 34.0, clamp(uQuality, 0.0, 1.0));
      float starCycle = uTime / starPeriod + 0.21;
      float cycleIndex = floor(starCycle);
      float cycleT = fract(starCycle);
      if (cycleT < 0.052) {
        float t = cycleT / 0.052;
        float r1 = hash(vec2(cycleIndex, 1.7));
        float r2 = hash(vec2(cycleIndex, 5.3));
        float r3 = hash(vec2(cycleIndex, 9.1));
        vec3 a = normalize(vec3(mix(-0.95, -0.25, r1), mix(0.30, 0.72, r2), mix(-0.9, 0.9, r3)));
        vec3 b = normalize(a + vec3(mix(0.55, 1.0, r2), mix(-0.18, 0.18, r3), mix(-0.7, 0.7, r1)));
        float fade = smoothstep(0.0, 0.14, t) * (1.0 - smoothstep(0.62, 1.0, t));
        col += vec3(0.82, 0.86, 1.0) * cometStreak(dir, a, b, t, 0.32, 11.0) * fade * 0.62
               * smoothstep(0.06, 0.30, dir.y);
      }

      // A rarer, slower comet crossing a distant part of the sky.
      if (uQuality > 0.5 && uIsNight > 0.30) {
        float cometCycle = uTime / 96.0 + 0.63;
        float cometIndex = floor(cometCycle);
        float cometT = fract(cometCycle);
        if (cometT < 0.085) {
          float t = cometT / 0.085;
          float c1 = hash(vec2(cometIndex, 3.1));
          float c2 = hash(vec2(cometIndex, 7.7));
          float c3 = hash(vec2(cometIndex, 12.3));
          vec3 a = normalize(vec3(mix(-0.9, 0.2, c1), mix(0.34, 0.68, c2), mix(-0.9, 0.9, c3)));
          vec3 b = normalize(a + vec3(mix(0.5, 0.95, c2), mix(-0.15, 0.15, c3), mix(-0.6, 0.6, c1)));
          float fade = smoothstep(0.0, 0.16, t) * (1.0 - smoothstep(0.60, 1.0, t));
          col += vec3(0.74, 0.84, 1.0) * cometStreak(dir, a, b, t, 0.55, 5.0)
                 * fade * 0.42 * smoothstep(0.08, 0.32, dir.y);
        }
      }

      // Soft drifting clouds: high veil, a mid bank and a low horizon mist.
      // All three drift slowly and partially cover the moon and stars.
      if (dir.y > 0.02) {
        vec2 cloudUV = dir.xz / (dir.y + 0.25) * 1.4 + vec2(uTime * 0.010, uTime * 0.006);
        float c = noise(cloudUV) * 0.6 + noise(cloudUV * 2.3) * 0.32
                + noise(cloudUV * 4.7 + 11.0) * 0.08;
        float highCloud = smoothstep(0.58, 0.84, c) * smoothstep(0.04, 0.30, dir.y);

        vec2 midUV = dir.xz / (dir.y + 0.20) * 2.2 + vec2(uTime * 0.014, -uTime * 0.004);
        float m = noise(midUV) * 0.66 + noise(midUV * 2.1 + 7.0) * 0.34;
        float midCloud = smoothstep(0.56, 0.80, m)
                       * smoothstep(0.02, 0.18, dir.y)
                       * (1.0 - smoothstep(0.42, 0.82, dir.y));

        vec2 lowUV = dir.xz / (dir.y + 0.16) * 1.9 + vec2(uTime * 0.008, uTime * 0.0035);
        float low = noise(lowUV) * 0.7 + noise(lowUV * 2.6) * 0.3;
        float lowBank = smoothstep(0.48, 0.78, low)
                      * smoothstep(0.015, 0.12, dir.y)
                      * (1.0 - smoothstep(0.30, 0.72, dir.y));

        vec3 dayCloud = mix(vec3(0.80, 0.84, 1.0), vec3(1.0, 0.98, 0.96), pow(sunAmt, 2.0));
        vec3 nightCloud = mix(vec3(0.22, 0.19, 0.40), vec3(0.40, 0.36, 0.64), c);
        vec3 cloudCol = mix(dayCloud, nightCloud, uIsNight);
        float cloudAmt = highCloud * mix(0.42, 0.26, uIsNight)
                       + midCloud * mix(0.18, 0.32, uIsNight)
                       + lowBank * mix(0.20, 0.30, uIsNight);
        col = mix(col, cloudCol, clamp(cloudAmt, 0.0, 0.72));

        // A lavender rim where the night clouds catch the moon's light.
        float rim = smoothstep(0.52, 0.60, c) * (1.0 - smoothstep(0.60, 0.74, c));
        col += vec3(0.58, 0.52, 0.92) * rim * uIsNight * 0.10 * smoothstep(0.06, 0.32, dir.y);
      }

      // --- Deep dream nebula below the horizon -------------------------
      // A smooth violet/indigo gradient with slow procedural nebula bands and
      // faint star dust. It blends into the existing horizon so there is no
      // visible seam between the sky and the endless space beneath the world.
      float below = 1.0 - smoothstep(-0.62, 0.08, dir.y);
      if (below > 0.001) {
        float depth = clamp(-dir.y, 0.0, 1.0);
        vec2 nebUV = dir.xz / (depth + 0.22) * 0.9;
        float n1 = noise(nebUV * 0.72 + vec2(uTime * 0.006, uTime * 0.002));
        float n2 = noise(nebUV * 1.75 - vec2(uTime * 0.004, uTime * 0.007));
        float neb = smoothstep(0.32, 0.86, n1 * 0.62 + n2 * 0.38);

        vec3 deep = mix(uDeepColorA, uDeepColorB, smoothstep(0.0, 0.78, depth));
        deep = mix(deep, uDeepColorC, smoothstep(0.55, 1.0, depth));
        deep += uDeepGlow * neb * (0.12 + uIsNight * 0.08);

        // Distant star dust: sparse, soft, slowly breathing.
        vec2 dustUV = floor(nebUV * 24.0);
        float dust = smoothstep(0.9962, 1.0, hash(dustUV));
        float twinkle = 0.55 + 0.45 * sin(uTime * 0.7 + dust * 90.0 + dustUV.x);
        deep += vec3(0.62, 0.68, 1.0) * dust * twinkle * 0.42;

        // Endless cloud sea: pale, soft cloud banks wrapping the horizon so
        // there is never an empty gap between the islands and the sky. The
        // shader planes below the world add parallax; this fills the far field.
        float horizon = smoothstep(0.9, 0.02, depth);
        vec2 seaUV = dir.xz / (depth + 0.16) * 1.15;
        float s1 = noise(seaUV * 0.9 + vec2(uTime * 0.010, uTime * 0.004));
        float s2 = noise(seaUV * 2.6 - vec2(uTime * 0.006, uTime * 0.002));
        float sea = smoothstep(0.26, 0.72, s1 * 0.66 + s2 * 0.34);
        vec3 seaShade = mix(vec3(0.46, 0.46, 0.68), vec3(0.82, 0.82, 0.96), sea);
        seaShade = mix(seaShade, vec3(1.0, 0.99, 1.0), pow(sea, 3.0) * 0.35);
        seaShade *= mix(1.0, 0.54, uIsNight);
        seaShade = mix(seaShade, vec3(0.52, 0.45, 0.74), uIsNight * 0.24);
        deep = mix(deep, seaShade, horizon * mix(0.42, 0.8, sea));

        col = mix(col, deep, below);
      }

      gl_FragColor = vec4(col, 1.0);
    }
  `,
});
const skyDome = new THREE.Mesh(skyGeo, skyMaterial);
scene.add(skyDome);

// --- Floating Ambient Plaza Particles (GLSL) ---
const PARTICLE_COUNT = 180;
const pPositions = new Float32Array(PARTICLE_COUNT * 3);
const pSeeds = new Float32Array(PARTICLE_COUNT);
for (let i = 0; i < PARTICLE_COUNT; i++) {
  pPositions[i * 3] = (Math.random() - 0.5) * 28;
  pPositions[i * 3 + 1] = 0.4 + Math.random() * 6.5;
  pPositions[i * 3 + 2] = (Math.random() - 0.5) * 28;
  pSeeds[i] = Math.random() * Math.PI * 2;
}
const particleGeo = new THREE.BufferGeometry();
particleGeo.setAttribute('position', new THREE.BufferAttribute(pPositions, 3));
particleGeo.setAttribute('aSeed', new THREE.BufferAttribute(pSeeds, 1));

const particleMat = new THREE.ShaderMaterial({
  transparent: true,
  depthWrite: false,
  blending: THREE.AdditiveBlending,
  uniforms: {
    uTime: { value: 0 },
    uColorA: { value: new THREE.Color(0xffd98a) },
    uColorB: { value: new THREE.Color(0x9bf4ff) },
  },
  vertexShader: /* glsl */ `
    attribute float aSeed;
    uniform float uTime;
    varying float vAlpha;
    varying float vMix;
    void main() {
      vec3 pos = position;
      pos.y += sin(uTime * 0.6 + aSeed) * 0.35;
      pos.x += cos(uTime * 0.4 + aSeed * 1.3) * 0.25;
      vec4 mvPos = modelViewMatrix * vec4(pos, 1.0);
      gl_PointSize = (22.0 / -mvPos.z) * (0.7 + 0.3 * sin(uTime * 1.5 + aSeed));
      vAlpha = 0.35 + 0.35 * sin(uTime * 1.2 + aSeed * 2.0);
      vMix = fract(aSeed);
      gl_Position = projectionMatrix * mvPos;
    }
  `,
  fragmentShader: /* glsl */ `
    uniform vec3 uColorA;
    uniform vec3 uColorB;
    varying float vAlpha;
    varying float vMix;
    void main() {
      float d = length(gl_PointCoord - vec2(0.5));
      if (d > 0.5) discard;
      float glow = smoothstep(0.5, 0.05, d);
      vec3 col = mix(uColorA, uColorB, vMix);
      gl_FragColor = vec4(col, glow * vAlpha);
    }
  `,
});
const ambientParticles = new THREE.Points(particleGeo, particleMat);
scene.add(ambientParticles);

// --- Breathing Central Pavilion Beacon Light ---
const centerGlowLight = new THREE.PointLight(0x9fe8ff, 1.4, 18, 1.6);
centerGlowLight.position.set(0, 1.6, 0);
scene.add(centerGlowLight);

// --- Custom GLSL Shader 1: Architectural Plaza Ground Grid ---
const groundGeo = new THREE.PlaneGeometry(140, 140);
const groundMat = new THREE.ShaderMaterial({
  transparent: true,
  uniforms: {
    uGridColor: { value: new THREE.Color(0xCBD5E1) },
    uAccentColor: { value: new THREE.Color(0x3730A3) },
    uBgColor: { value: new THREE.Color(0xF1F5F9) },
  },
  vertexShader: /* glsl */ `
    varying vec3 vWorldPos;
    void main() {
      vec4 worldPos = modelMatrix * vec4(position, 1.0);
      vWorldPos = worldPos.xyz;
      gl_Position = projectionMatrix * viewMatrix * worldPos;
    }
  `,
  fragmentShader: /* glsl */ `
    varying vec3 vWorldPos;
    uniform vec3 uGridColor;
    uniform vec3 uAccentColor;
    uniform vec3 uBgColor;

    float gridLine(vec2 coord, float scale, float width) {
      vec2 p = coord / scale;
      vec2 grid = abs(fract(p - 0.5) - 0.5) / fwidth(p);
      float line = min(grid.x, grid.y);
      return 1.0 - min(line / width, 1.0);
    }

    void main() {
      float dist = length(vWorldPos.xz);
      float fade = 1.0 - smoothstep(14.0, 52.0, dist);

      float minor = gridLine(vWorldPos.xz, 1.0, 1.0) * 0.35;
      float major = gridLine(vWorldPos.xz, 5.0, 1.4) * 0.75;

      vec3 col = mix(uBgColor, uGridColor, minor);
      col = mix(col, uAccentColor, major * 0.25);

      gl_FragColor = vec4(col, fade * 0.9);
    }
  `,
});
const groundMesh = new THREE.Mesh(groundGeo, groundMat);
groundMesh.rotation.x = -Math.PI / 2;
groundMesh.position.y = -0.01;
// The pavilion now floats above a procedural cloud sea, so the old plaza grid
// is retired (kept allocated for the time-of-day colour sync below).
groundMesh.visible = false;
scene.add(groundMesh);

// Shadow-receiving plane
const shadowPlane = new THREE.Mesh(
  new THREE.PlaneGeometry(80, 80),
  new THREE.ShadowMaterial({ opacity: 0.14 })
);
shadowPlane.rotation.x = -Math.PI / 2;
shadowPlane.receiveShadow = true;
shadowPlane.visible = false;
scene.add(shadowPlane);

// --- Custom GLSL Shader 2: Indigo Rim (Fresnel + Sunlit Architectural Shader) ---
const fresnelMaterial = new THREE.ShaderMaterial({
  uniforms: {
    uTime: { value: 0 },
    uIntensity: { value: 0.75 },
    uSunDir: { value: new THREE.Vector3(1, 1, 1).normalize() },
    uBaseColor: { value: new THREE.Color(0xFFFFFF) },
    uShadowColor: { value: new THREE.Color(0xCBD5E1) },
    uRimColor: { value: new THREE.Color(0x8fe9ff) }, // Pastel Cyan edge light
    uAccentColor: { value: new THREE.Color(0xc4b5fd) }, // Lavender accent
  },
  vertexShader: /* glsl */ `
    varying vec3 vNormalWorld;
    varying vec3 vViewDir;
    varying vec3 vWorldPos;

    void main() {
      vec4 worldPos = modelMatrix * vec4(position, 1.0);
      vWorldPos = worldPos.xyz;
      vNormalWorld = normalize(mat3(modelMatrix) * normal);
      vViewDir = normalize(cameraPosition - worldPos.xyz);
      gl_Position = projectionMatrix * viewMatrix * worldPos;
    }
  `,
  fragmentShader: /* glsl */ `
    varying vec3 vNormalWorld;
    varying vec3 vViewDir;
    varying vec3 vWorldPos;

    uniform float uTime;
    uniform float uIntensity;
    uniform vec3 uSunDir;
    uniform vec3 uBaseColor;
    uniform vec3 uShadowColor;
    uniform vec3 uRimColor;
    uniform vec3 uAccentColor;

    void main() {
      vec3 N = normalize(vNormalWorld);
      vec3 V = normalize(vViewDir);
      vec3 L = normalize(uSunDir);

      // Soft architectural diffuse
      float NdotL = dot(N, L) * 0.5 + 0.5;
      vec3 lit = mix(uShadowColor, uBaseColor, smoothstep(0.15, 0.85, NdotL));

      // Fresnel rim glow
      float fresnel = pow(1.0 - max(dot(N, V), 0.0), 2.6);
      float pulse = 0.85 + 0.15 * sin(uTime * 1.4 + vWorldPos.y * 0.5);
      vec3 rimCol = mix(uRimColor, uAccentColor, clamp(vWorldPos.y * 0.08, 0.0, 0.45));

      vec3 finalCol = lit + rimCol * fresnel * uIntensity * pulse;
      gl_FragColor = vec4(finalCol, 1.0);
    }
  `,
});

// --- Custom GLSL Shader 3: Blueprint / Hologram Scan Shader ---
const blueprintMaterial = new THREE.ShaderMaterial({
  transparent: true,
  side: THREE.DoubleSide,
  uniforms: {
    uTime: { value: 0 },
    uIntensity: { value: 0.75 },
    uPrimary: { value: new THREE.Color(0x8b9cff) },
    uHighlight: { value: new THREE.Color(0x9bf4ff) },
    uFill: { value: new THREE.Color(0xf2f5ff) },
  },
  vertexShader: /* glsl */ `
    varying vec3 vNormalWorld;
    varying vec3 vViewDir;
    varying vec3 vWorldPos;

    void main() {
      vec4 worldPos = modelMatrix * vec4(position, 1.0);
      vWorldPos = worldPos.xyz;
      vNormalWorld = normalize(mat3(modelMatrix) * normal);
      vViewDir = normalize(cameraPosition - worldPos.xyz);
      gl_Position = projectionMatrix * viewMatrix * worldPos;
    }
  `,
  fragmentShader: /* glsl */ `
    varying vec3 vNormalWorld;
    varying vec3 vViewDir;
    varying vec3 vWorldPos;

    uniform float uTime;
    uniform float uIntensity;
    uniform vec3 uPrimary;
    uniform vec3 uHighlight;
    uniform vec3 uFill;

    void main() {
      vec3 N = normalize(vNormalWorld);
      vec3 V = normalize(vViewDir);

      float fresnel = pow(1.0 - max(dot(N, V), 0.0), 2.0);

      // Animated architectural scanline
      float scanPos = mod(uTime * 2.2, 16.0) - 2.0;
      float scanBand = exp(-abs(vWorldPos.y - scanPos) * 2.8);

      // Subtle elevation contour lines
      float contours = smoothstep(0.92, 0.98, abs(sin(vWorldPos.y * 6.0)));

      vec3 col = mix(uFill, uPrimary, clamp(fresnel * 1.15 + contours * 0.4, 0.0, 1.0));
      col = mix(col, uHighlight, scanBand * 0.85 * uIntensity);

      float alpha = clamp(0.28 + fresnel * 0.65 + scanBand * 0.45, 0.25, 0.96);
      gl_FragColor = vec4(col, alpha);
    }
  `,
});

updateSunPosition(14);

// --- Load GLB Model ---
let pavilionRoot = null;
let artifactCube = null;
let artifactCubeBaseY = 0;
const originalMaterials = new Map();
const pavilionMeshes = [];
// Bridge pieces that are visual-only for collision but still occlude a click,
// so a bridge in front of a building never opens the building's page.
const walkPickMeshes = [];
const neonMaterials = [];
const lampLights = [];
let isNightMode = false;
let modelCenter = new THREE.Vector3(0, 2, 0);
let modelRadius = 10;
let pavilionFloorY = 0;
let academyEntrance = new THREE.Vector3(0, 2, 7);
const plazaBounds = new THREE.Box2(
  new THREE.Vector2(-8, -8),
  new THREE.Vector2(8, 8)
);
const floatingFragments = [];
const modalScreens = [];
// Portal roots are tagged so a click on any part of a building opens its
// Plotos destination instead of only the hologram screens.
const portalBuildingRoots = { academy: null, explore: null, hub: null, sharewall: null };

const dracoLoader = new DRACOLoader();
dracoLoader.setDecoderPath('https://www.gstatic.com/draco/versioned/decoders/1.5.7/');

// Smooth out loaded GLB surfaces: enable trilinear/anisotropic filtering on every
// texture map so fine marble/paving detail doesn't shimmer or look noisy.
function smoothLoadedTextures(root) {
  const maxAniso = renderer.capabilities.getMaxAnisotropy();
  const seenMats = new Set();
  const texKeys = [
    'map', 'normalMap', 'roughnessMap', 'metalnessMap', 'aoMap',
    'emissiveMap', 'bumpMap', 'displacementMap', 'alphaMap',
  ];
  root.traverse((child) => {
    if (!child.isMesh || !child.material) return;
    const mats = Array.isArray(child.material) ? child.material : [child.material];
    mats.forEach((mat) => {
      if (!mat || seenMats.has(mat.uuid)) return;
      seenMats.add(mat.uuid);
      texKeys.forEach((key) => {
        const tex = mat[key];
        if (!tex || !tex.isTexture) return;
        tex.anisotropy = maxAniso;
        tex.minFilter = THREE.LinearMipmapLinearFilter;
        tex.magFilter = THREE.LinearFilter;
        tex.generateMipmaps = true;
        tex.needsUpdate = true;
      });
      // Slightly rougher, non-metallic stone kills harsh specular sparkle at night.
      if (typeof mat.roughness === 'number') mat.roughness = Math.max(mat.roughness, 0.62);
      if (typeof mat.metalness === 'number') mat.metalness = Math.min(mat.metalness, 0.08);
      mat.needsUpdate = true;
    });
  });
}

// --- Stylized Toon Shading (preserves the low-poly pastel look) ---
const toonGradientMap = (() => {
  const data = new Uint8Array([18, 54, 104, 164, 218]);
  const tex = new THREE.DataTexture(data, data.length, 1, THREE.RedFormat);
  tex.minFilter = THREE.NearestFilter;
  tex.magFilter = THREE.NearestFilter;
  tex.generateMipmaps = false;
  tex.needsUpdate = true;
  return tex;
})();

const toonMaterialCache = new Map();
let fantasyVFX = null;
let spaVFX = null;
let octopusNPC = null;
let npcDialog = null;
let hubOctopusNPC = null;
let hubNpcDialog = null;
let miraFocus = null;
let miraDialog = null;
let inboxItems = [];
let inboxReadySeen = 0;
let hubVFX = null;
let workspaceVFX = null;
let shareWallVFX = null;
let dreamDimension = null;
let spawnDream = null;
let celestialLogo = null;
let teleportMenu = null;
let multiplayer = null;
let chatLog = null;
let currentNightFactor = 0;

function toToonMaterial(src) {
  if (!src) return src;
  if (toonMaterialCache.has(src.uuid)) return toonMaterialCache.get(src.uuid);
  const mat = new THREE.MeshToonMaterial({
    color: src.color ? src.color.clone() : new THREE.Color(0xffffff),
    map: src.map || null,
    gradientMap: toonGradientMap,
    transparent: src.transparent || false,
    opacity: src.opacity ?? 1,
    side: src.side ?? THREE.FrontSide,
    alphaTest: src.alphaTest || 0,
    vertexColors: src.vertexColors || false,
    emissive: src.emissive ? src.emissive.clone() : new THREE.Color(0x000000),
    emissiveMap: src.emissiveMap || null,
    emissiveIntensity: src.emissiveIntensity ?? 1,
  });
  mat.name = src.name || '';

  // Hand-tuned magical materials.
  if (/Gold_Trim/i.test(mat.name)) {
    mat.emissive.setHex(0xffc35a);
    mat.emissiveIntensity = 0.22;
  } else if (/(Lamp|Lantern)_Glow/i.test(mat.name)) {
    mat.emissive.setHex(0xffd27a);
    mat.emissiveIntensity = 1.8;
  } else if (/^(glow|screen|screenglow)$/i.test(mat.name)) {
    // workspace.glb names its emissive surfaces exactly glow/screen.
    mat.emissive.setHex(0x9be8ff);
    mat.emissiveIntensity = 1.35;
  } else if (/^crystal$/i.test(mat.name)) {
    mat.emissive.setHex(0x9be8ff);
    mat.emissiveIntensity = 0.85;
  } else if (/^lamp$/i.test(mat.name)) {
    mat.emissive.setHex(0xffd27a);
    mat.emissiveIntensity = 1.6;
  } else if (/(Screen_Blue|Holo_Screen)/i.test(mat.name)) {
    mat.emissive.setHex(0x9be8ff);
    mat.emissiveIntensity = 1.15;
  } else if (/(Star_Ornament|Celestial_Crystal|Crystal_Core|Blue_Glass)/i.test(mat.name)) {
    mat.emissive.setHex(0x9be8ff);
    mat.emissiveIntensity = 0.75;
  } else if (/Marble_Lavender/i.test(mat.name)) {
    mat.color.lerp(new THREE.Color(0xd8ccff), 0.18);
  } else if (/(Royal_Purple|Purple_Banner|Bench_Purple|Lavender_Trim)/i.test(mat.name)) {
    mat.color.lerp(new THREE.Color(0x6d5bd0), 0.18);
  }
  mat.needsUpdate = true;
  toonMaterialCache.set(src.uuid, mat);
  return mat;
}

// Convert a loaded building subtree to our pastel-toon material language,
// enable the right shadows and register it for collision/raycasting. Used for
// the academy, its bridge and the spawn plaza so the whole merged world shares
// the same textures/palette as our pavilion instead of an imported PBR look.
function prepareBuilding(root, { passThrough = /cloud/i, castShadow = true } = {}) {
  root.updateMatrixWorld(true);
  root.traverse((child) => {
    if (!child.isMesh) return;
    const name = child.name || '';
    const matName = child.material?.name || '';
    const isPass = passThrough.test(name) || passThrough.test(matName);
    const isFlat = /floor|dais|deck|platform|paving|pattern|ground/i.test(name);

    child.castShadow = castShadow && !isFlat && !isPass;
    child.receiveShadow = true;

    const srcMats = Array.isArray(child.material) ? child.material : [child.material];
    const toonMats = srcMats.map((m) => toToonMaterial(m));
    child.material = Array.isArray(child.material) ? toonMats : toonMats[0];

    originalMaterials.set(child.uuid, child.material);
    if (!isPass) pavilionMeshes.push(child);

    toonMats.forEach((mat) => {
      if (!mat) return;
      if (/(Gold_Trim|Lamp_Glow|Lantern_Glow|Screen_Blue|Holo_Screen|Star_Ornament|Celestial_Crystal|Crystal_Core|Blue_Glass|^(?:glow|crystal|lamp|screen)$)/.test(mat.name)) {
        neonMaterials.push({
          mat,
          baseEmissive: mat.emissive.clone(),
          baseIntensity: mat.emissiveIntensity || 0,
          neonColor: mat.emissive.clone(),
          isGold: /Gold_Trim/i.test(mat.name),
        });
      }
    });
  });
  smoothLoadedTextures(root);
  return root;
}



const gltfLoader = new GLTFLoader();
gltfLoader.setDRACOLoader(dracoLoader);

function loadGLBAsync(url) {
  return new Promise((resolve) => {
    gltfLoader.load(
      url,
      (gltf) => resolve(gltf),
      undefined,
      (err) => {
        console.warn(`${url} failed to load:`, err);
        resolve(null);
      }
    );
  });
}

let fountainWaterMat = null;
let fountainDropsMat = null;

// The Share Wall GLB's screen is an untextured slab with no UVs, so paint a
// bright community panel and then project UVs onto the screen geometry.
function makeShareWallScreenTexture() {
  const c = document.createElement('canvas');
  c.width = 1024;
  c.height = 320;
  const ctx = c.getContext('2d');

  const bg = ctx.createLinearGradient(0, 0, 0, c.height);
  bg.addColorStop(0, '#f6f3ff');
  bg.addColorStop(0.55, '#e9e2ff');
  bg.addColorStop(1, '#d8ccff');
  ctx.fillStyle = bg;
  ctx.fillRect(0, 0, c.width, c.height);

  // Soft pastel glows behind the content.
  for (const [x, y, r, color] of [
    [190, 80, 150, 'rgba(183,164,255,0.35)'],
    [820, 60, 170, 'rgba(168,216,255,0.35)'],
    [520, 300, 220, 'rgba(255,255,255,0.5)'],
  ]) {
    const glow = ctx.createRadialGradient(x, y, 0, x, y, r);
    glow.addColorStop(0, color);
    glow.addColorStop(1, 'rgba(255,255,255,0)');
    ctx.fillStyle = glow;
    ctx.fillRect(x - r, y - r, r * 2, r * 2);
  }

  ctx.strokeStyle = 'rgba(212, 175, 103, 0.85)';
  ctx.lineWidth = 4;
  ctx.strokeRect(16, 16, c.width - 32, c.height - 32);

  ctx.textAlign = 'center';
  ctx.fillStyle = '#241f49';
  ctx.font = '600 66px "Instrument Serif", Georgia, serif';
  ctx.fillText('Connect with Builders', c.width / 2, 128);

  ctx.fillStyle = '#4f4a76';
  ctx.font = '600 24px Inter, system-ui, sans-serif';
  ctx.fillText('POST YOUR PROFILE  ·  FIND YOUR NEXT COLLABORATOR', c.width / 2, 174);

  // Friendly pastel avatars so the wall never reads as a blank black board.
  const avatars = [
    ['AR', '#c7b4ff'],
    ['MT', '#a8d8ff'],
    ['JS', '#ffc9e2'],
    ['KL', '#b9f0d8'],
    ['DN', '#ffe0a8'],
  ];
  const startX = c.width / 2 - ((avatars.length - 1) * 78) / 2;
  avatars.forEach(([initials, color], i) => {
    const x = startX + i * 78;
    const y = 228;
    ctx.fillStyle = color;
    ctx.beginPath();
    ctx.arc(x, y, 27, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = '#2b2550';
    ctx.font = '600 20px Inter, system-ui, sans-serif';
    ctx.fillText(initials, x, y + 7);
  });

  ctx.fillStyle = '#3730a3';
  ctx.font = '600 20px Inter, system-ui, sans-serif';
  ctx.fillText('PLOTOS  ·  SHARE WALL  ·  SPAWN PLAZA', c.width / 2, 292);

  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 4;
  return tex;
}

function addSpawnFountain(spawnRoot) {
  // Animated cascading water on the spawn plaza fountain.
  fountainWaterMat = new THREE.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    side: THREE.DoubleSide,
    uniforms: {
      uTime: { value: 0 },
      uColorTop: { value: new THREE.Color(0xe0f2fe) },
      uColorBot: { value: new THREE.Color(0x38bdf8) },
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
      uniform vec3 uColorTop;
      uniform vec3 uColorBot;
      void main() {
        float flow = vUv.y + uTime * 2.4;
        float streaks = 0.55 + 0.45 * sin(vUv.x * 36.0) * sin(flow * 14.0);
        float foam = smoothstep(0.18, 0.0, vUv.y) * 0.75 + smoothstep(0.85, 1.0, vUv.y) * 0.5;
        vec3 col = mix(uColorBot, uColorTop, clamp(streaks * 0.65 + foam, 0.0, 1.0));
        float alpha = clamp(0.45 + streaks * 0.35 + foam * 0.3, 0.25, 0.92);
        gl_FragColor = vec4(col, alpha);
      }
    `,
  });

  const upperCascade = new THREE.Mesh(
    new THREE.CylinderGeometry(0.56, 0.82, 0.56, 24, 1, true),
    fountainWaterMat
  );
  upperCascade.position.y = 1.59;
  spawnRoot.add(upperCascade);

  const lowerCascade = new THREE.Mesh(
    new THREE.CylinderGeometry(1.02, 1.45, 0.72, 28, 1, true),
    fountainWaterMat
  );
  lowerCascade.position.y = 0.87;
  spawnRoot.add(lowerCascade);

  const DROP_COUNT = 120;
  const dropPos = new Float32Array(DROP_COUNT * 3);
  const dropSeed = new Float32Array(DROP_COUNT);
  for (let i = 0; i < DROP_COUNT; i++) {
    const ang = (i / DROP_COUNT) * Math.PI * 2 + (i % 7) * 0.15;
    dropPos[i * 3] = Math.cos(ang);
    dropPos[i * 3 + 1] = i % 2 === 0 ? 1.0 : 0.0;
    dropPos[i * 3 + 2] = Math.sin(ang);
    dropSeed[i] = Math.random();
  }
  const dropGeo = new THREE.BufferGeometry();
  dropGeo.setAttribute('position', new THREE.BufferAttribute(dropPos, 3));
  dropGeo.setAttribute('aSeed', new THREE.BufferAttribute(dropSeed, 1));

  fountainDropsMat = new THREE.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    uniforms: { uTime: { value: 0 } },
    vertexShader: /* glsl */ `
      attribute float aSeed;
      uniform float uTime;
      varying float vAlpha;
      void main() {
        float t = fract(uTime * 1.15 + aSeed);
        float isUpper = position.y;
        float rStart = mix(1.00, 0.56, isUpper);
        float rEnd = mix(1.65, 0.92, isUpper);
        float yStart = mix(1.22, 1.88, isUpper);
        float yEnd = mix(0.50, 1.32, isUpper);
        float r = mix(rStart, rEnd, t);
        float y = mix(yStart, yEnd, t * t);
        vec3 pos = vec3(position.x * r, y, position.z * r);
        vec4 mvPos = modelViewMatrix * vec4(pos, 1.0);
        gl_PointSize = 28.0 / -mvPos.z;
        vAlpha = sin(t * 3.14159) * 0.9;
        gl_Position = projectionMatrix * mvPos;
      }
    `,
    fragmentShader: /* glsl */ `
      varying float vAlpha;
      void main() {
        float d = length(gl_PointCoord - vec2(0.5));
        if (d > 0.5) discard;
        float glow = smoothstep(0.5, 0.05, d);
        gl_FragColor = vec4(0.75, 0.94, 1.0, glow * vAlpha);
      }
    `,
  });

  const fountainDrops = new THREE.Points(dropGeo, fountainDropsMat);
  spawnRoot.add(fountainDrops);
}

// =====================================================================
//   MERGED WORLD · 3 islands on one level
//   explore pavilion (ours)  ·  Raoul's career academy  ·  spawn plaza
//   Every island is scaled to the same visible footprint as the explore
//   pavilion, and all decks line up so the bridges connect cleanly.
// =====================================================================
const WORLD_TARGET_SIZE = 14;   // visible footprint (same as explore pavilion)
const DECK_Y = 2.35;            // shared walkable floor height
// The spawn plaza is the hub: it has 4 bridge-ready gates (+Z, -Z, +X, -X).
// Scatter the buildings around those gates, each linked by a cloud bridge.
const SPAWN_CENTER_X = 0;
const SPAWN_CENTER_Z = 0;
const ACADEMY_CENTER_Z = -26;   // north gate (-Z)
const EXPLORE_CENTER_X = 26;    // east gate (+X)
const SPA_CENTER_X = -26;       // west gate (-X) · sky spa island
const SPA_CENTER_Z = 0;
const HUB_CENTER_Z = 26;        // south gate (+Z) · PLOTOS floating hub

// The spawn plaza GLB baked its entrance staircase into the plaza meshes.
// Strip every triangle beyond z = 9.2 (the plaza rim) so only the round
// plaza remains — no stairs hanging into the void.
function removeSpawnStairs(root, zCut = 9.2) {  root.updateMatrixWorld(true);
  root.traverse((child) => {
    if (!child.isMesh || !child.geometry) return;
    const geo = child.geometry;
    const pos = geo.getAttribute('position');
    if (!pos) return;
    const index = geo.getIndex();

    if (index) {
      const src = index.array;
      const keep = [];
      for (let i = 0; i < src.length; i += 3) {
        const a = src[i], b = src[i + 1], c = src[i + 2];
        // Drop any triangle that reaches past the rim, not just those whose
        // centroid is past it — otherwise a single far vertex (a "torn" stair
        // tread) leaves the bounding box stretched toward the void and the
        // south gate looks misaligned.
        if (pos.getZ(a) < zCut && pos.getZ(b) < zCut && pos.getZ(c) < zCut) {
          keep.push(a, b, c);
        }
      }
      if (keep.length === src.length) return;

      // Compact the geometry: remap indices to only the surviving vertices and
      // rebuild every attribute, so no orphaned stair vertex remains to skew
      // geometry.boundingBox (which stoneBox()/normalizeBuilding() rely on).
      const vertMap = new Map();
      const newIndex = [];
      for (const vi of keep) {
        if (!vertMap.has(vi)) vertMap.set(vi, vertMap.size);
        newIndex.push(vertMap.get(vi));
      }
      for (const key of Object.keys(geo.attributes)) {
        const attr = geo.attributes[key];
        const itemSize = attr.itemSize;
        const old = attr.array;
        const arr = new old.constructor(vertMap.size * itemSize);
        for (const [oldIdx, newIdx] of vertMap) {
          for (let k = 0; k < itemSize; k++) {
            arr[newIdx * itemSize + k] = old[oldIdx * itemSize + k];
          }
        }
        geo.setAttribute(key, new THREE.BufferAttribute(arr, itemSize, attr.normalized));
      }
      const Type = newIndex.length > 65535 ? Uint32Array : Uint16Array;
      geo.setIndex(new THREE.BufferAttribute(new Type(newIndex), 1));
    } else {
      // Non-indexed primitives: drop whole triangles from every attribute.
      const triCount = pos.count / 3;
      const keep = [];
      for (let t = 0; t < triCount; t++) {
        const a = t * 3, b = a + 1, c = a + 2;
        if (pos.getZ(a) < zCut && pos.getZ(b) < zCut && pos.getZ(c) < zCut) {
          keep.push(a, b, c);
        }
      }
      if (keep.length === pos.count) return;
      for (const key of Object.keys(geo.attributes)) {
        const attr = geo.attributes[key];
        const itemSize = attr.itemSize;
        const old = attr.array;
        const arr = new old.constructor(keep.length * itemSize);
        for (let i = 0; i < keep.length; i++) {
          const src = keep[i];
          for (let k = 0; k < itemSize; k++) {
            arr[i * itemSize + k] = old[src * itemSize + k];
          }
        }
        geo.setAttribute(key, new THREE.BufferAttribute(arr, itemSize, attr.normalized));
      }
    }
    geo.computeBoundingBox();
    geo.computeBoundingSphere();
  });
}

// The new spawn pavilion carries eight decorative lanterns around its rim.
// They were nice on the old hub but now sit right beside the arrival point, so
// drop the lantern glass (its own mesh) and the gold lantern frames while
// keeping the stone pillars and every other gold trim untouched.
const SPAWN_LANTERN_ZONES = [
  [2.77, 11.11], [11.11, 2.77], [11.11, -2.77], [2.77, -11.11],
  [-2.77, -11.11], [-11.11, -2.77], [-11.11, 2.77], [-2.77, 11.11],
];

function removeSpawnLanterns(root) {
  root.getObjectByName('Plotos_lantern_glow')?.removeFromParent();

  const gold = root.getObjectByName('Plotos_gold');
  if (!gold?.geometry) return;
  const geo = gold.geometry;
  const pos = geo.getAttribute('position');
  const index = geo.getIndex();
  if (!pos || !index) return;

  const src = index.array;
  const keep = [];
  const lanternRadiusSq = 0.5 * 0.5;
  for (let i = 0; i < src.length; i += 3) {
    const a = src[i], b = src[i + 1], c = src[i + 2];
    const x = (pos.getX(a) + pos.getX(b) + pos.getX(c)) / 3;
    const y = (pos.getY(a) + pos.getY(b) + pos.getY(c)) / 3;
    const z = (pos.getZ(a) + pos.getZ(b) + pos.getZ(c)) / 3;

    let inLantern = false;
    if (y > 1.2 && y < 2.45) {
      for (const [lx, lz] of SPAWN_LANTERN_ZONES) {
        const dx = x - lx;
        const dz = z - lz;
        if (dx * dx + dz * dz < lanternRadiusSq) {
          inLantern = true;
          break;
        }
      }
    }
    if (!inLantern) keep.push(a, b, c);
  }
  if (keep.length === src.length) return;

  // Compact the geometry so removed lantern vertices no longer skew bounds.
  const vertMap = new Map();
  const newIndex = [];
  for (const vi of keep) {
    if (!vertMap.has(vi)) vertMap.set(vi, vertMap.size);
    newIndex.push(vertMap.get(vi));
  }
  for (const key of Object.keys(geo.attributes)) {
    const attr = geo.attributes[key];
    const itemSize = attr.itemSize;
    const old = attr.array;
    const arr = new old.constructor(vertMap.size * itemSize);
    for (const [oldIdx, newIdx] of vertMap) {
      for (let k = 0; k < itemSize; k++) {
        arr[newIdx * itemSize + k] = old[oldIdx * itemSize + k];
      }
    }
    geo.setAttribute(key, new THREE.BufferAttribute(arr, itemSize, attr.normalized));
  }
  const Type = newIndex.length > 65535 ? Uint32Array : Uint16Array;
  geo.setIndex(new THREE.BufferAttribute(new Type(newIndex), 1));
  geo.computeBoundingBox();
  geo.computeBoundingSphere();
}

// The academy generator places a column dead-centre in the +Z entrance
// (local x = 0, z = 6). It blocks the doorway and the character snags on its
// plinth, so drop just those triangles — the steps and the roof ring stay.
function removeAcademyEntranceColumn(root) {
  const names = new Set(['Cream_Stone', 'Gold_Trim']);
  root.updateMatrixWorld(true);
  root.traverse((child) => {
    if (!child.isMesh || !child.geometry || !names.has(child.name)) return;
    const geo = child.geometry;
    const pos = geo.getAttribute('position');
    const index = geo.getIndex();
    if (!pos || !index) return;
    const src = index.array;
    const keep = [];
    for (let i = 0; i < src.length; i += 3) {
      const a = src[i], b = src[i + 1], c = src[i + 2];
      const x = (pos.getX(a) + pos.getX(b) + pos.getX(c)) / 3;
      const y = (pos.getY(a) + pos.getY(b) + pos.getY(c)) / 3;
      const z = (pos.getZ(a) + pos.getZ(b) + pos.getZ(c)) / 3;
      const inColumn = y > 1.0 && y < 4.27 && Math.hypot(x, z - 6.0) < 0.5;
      if (!inColumn) keep.push(a, b, c);
    }
    if (keep.length === src.length) return;
    const Type = pos.count > 65535 ? Uint32Array : Uint16Array;
    geo.setIndex(new THREE.BufferAttribute(new Type(keep), 1));
    geo.computeBoundingBox();
    geo.computeBoundingSphere();
  });
}

// Scale a building so its main stone footprint is WORLD_TARGET_SIZE wide,
// centre it on x/z, and lift it so its named deck sits exactly on DECK_Y.
function normalizeBuilding(root, footprintDim, deckLocalAtScale) {
  const s = WORLD_TARGET_SIZE / footprintDim;
  root.scale.setScalar(s);
  root.updateMatrixWorld(true);

  const box = new THREE.Box3().setFromObject(root);
  const center = box.getCenter(new THREE.Vector3());
  root.position.x -= center.x;
  root.position.z -= center.z;
  root.position.y += DECK_Y - deckLocalAtScale(s);
  root.updateMatrixWorld(true);
  return s;
}

function stoneBox(root, nodeNames) {
  const out = new THREE.Box3();
  let found = false;
  for (const n of nodeNames) {
    const node = root.getObjectByName(n);
    if (!node) continue;
    out.union(new THREE.Box3().setFromObject(node));
    found = true;
  }
  return found ? out : new THREE.Box3().setFromObject(root);
}

// The spa GLB is authored with its deck centred at the origin and its front
// landing (+Z) pointing away. Rotate it so the landing faces the hub (+X when
// placed west), scale it to the shared footprint, and sit its deck on DECK_Y.
function normalizeSpaIsland(root) {
  const s = WORLD_TARGET_SIZE / 28.5;
  root.scale.setScalar(s);
  root.rotation.y = Math.PI / 2;
  root.updateMatrixWorld(true);

  const deck = root.getObjectByName('Deck');
  const deckBox = deck
    ? new THREE.Box3().setFromObject(deck)
    : new THREE.Box3().setFromObject(root);
  const center = deckBox.getCenter(new THREE.Vector3());
  root.position.x -= center.x;
  root.position.z -= center.z;
  root.position.y += DECK_Y - deckBox.max.y;
  root.updateMatrixWorld(true);
  return s;
}

function addBridgeLamps(bridgeRoot, sB) {
  for (const pz of [-6.8, -2.3, 2.3, 6.8]) {
    const lLight = new THREE.PointLight(0xfde047, 0, 7, 1.6);
    lLight.position.set(0, 2.0, pz);
    bridgeRoot.add(lLight);
    lampLights.push(lLight);
  }
  return sB;
}

// Register an existing GLB screen (e.g. the explore pavilion's front display)
// as a modal trigger so clicking it opens the modal too.
function collectScreenMeshes(root, names, portal) {
  for (const name of names) {
    const node = root.getObjectByName(name);
    if (!node) continue;
    node.traverse((c) => {
      if (!c.isMesh) return;
      c.userData.screenPortal = portal;
      modalScreens.push(c);
    });
  }
}

Promise.all([
  loadGLBAsync('./assets/explore.glb'),
  loadGLBAsync('./assets/workspace.glb'),
  loadGLBAsync('./assets/plotos_spawn_pavilion.glb'),
  loadGLBAsync('./assets/pastel_cloud_bridge.glb'),
  loadGLBAsync('./assets/sky_spa_island.glb'),
  loadGLBAsync('./assets/plotos_floating_hub.glb'),
  loadGLBAsync('./assets/plotos_share_wall.glb'),
]).then(([exploreGltf, academyGltf, spawnGltf, bridgeGltf, spaGltf, hubGltf, shareGltf]) => {
  const missing = [];
  if (!exploreGltf?.scene) missing.push('explore.glb');
  if (!academyGltf?.scene) missing.push('workspace.glb');
  if (!spawnGltf?.scene) missing.push('plotos_spawn_pavilion.glb');
  if (!bridgeGltf?.scene) missing.push('pastel_cloud_bridge.glb');
  if (!spaGltf?.scene) missing.push('sky_spa_island.glb');
  if (!hubGltf?.scene) missing.push('plotos_floating_hub.glb');
  if (!shareGltf?.scene) missing.push('plotos_share_wall.glb');
  if (missing.length) {
    console.error('Failed to load:', missing.join(', '));
    loadingProgress.textContent = 'Failed to load GLB. Serve via HTTP server.';
    statusText.textContent = 'Load Error';
    return;
  }

  pavilionRoot = new THREE.Group();
  pavilionRoot.name = 'MergedWorld';
  scene.add(pavilionRoot);

  // --- 1 · Explore pavilion (our original building) -------------------
  // Rotated +90° so its entrance/stair side faces the hub (-X) while its
  // front screens face outward (+X), towards the default camera.
  const exploreRoot = exploreGltf.scene;
  exploreRoot.name = 'ExplorePavilion';
  exploreRoot.rotation.y = Math.PI / 2;
  normalizeBuilding(exploreRoot, 28, (s) => 11.6 * s);
  exploreRoot.position.x = EXPLORE_CENTER_X;
  exploreRoot.position.z = 0;

  // --- 2 · Plotos workspace (replaces the career academy) -------------
  // North of the hub. workspace.glb is a toon-ready marble platform with four
  // project stations, a submission podium, a main screen and a hologram; its
  // stair entrance (+Z) faces the spawn plaza.
  const academyRoot = academyGltf.scene;
  academyRoot.name = 'Workspace';
  // Drop the GLB's baked entrance staircase (+Z): the north cloud bridge now
  // lands straight on the platform rim, so the steps would float in the gap.
  for (const name of ['Stairs_marble', 'Stairs_gold']) {
    academyRoot.getObjectByName(name)?.removeFromParent();
  }
  // workspace.glb ships POSITION/TEXCOORD only (trimesh export), so every
  // shaded material would go black without normals. Compute them once here.
  academyRoot.traverse((child) => {
    if (!child.isMesh || !child.geometry) return;
    if (!child.geometry.getAttribute('normal')) child.geometry.computeVertexNormals();
  });
  // The marble platform floor is 17.8 units across and its top sits at y=0.04.
  normalizeBuilding(academyRoot, 17.8, (s) => 0.04 * s);
  academyRoot.position.x = 0;
  academyRoot.position.z = ACADEMY_CENTER_Z;

  // --- 3 · Plotos spawn pavilion (the dream arrival hub) --------------
  // The new pavilion is authored with a 24.16-unit visible footprint and its
  // walkable floor top at local y ≈ 0.044. Normalise that to the same
  // 14-unit footprint as the other islands, then sit the floor on DECK_Y so
  // the four cloud bridges meet its rim exactly where the old plaza did.
  const spawnRoot = spawnGltf.scene;
  spawnRoot.name = 'SpawnPavilion';
  removeSpawnLanterns(spawnRoot);
  normalizeBuilding(spawnRoot, 24.16, (s) => 0.044 * s);
  spawnRoot.position.x = SPAWN_CENTER_X;
  spawnRoot.position.z = SPAWN_CENTER_Z;

  // --- 4 · Raoul's sky spa island (west gate, -X) ---------------------
  const spaRoot = spaGltf.scene;
  spaRoot.name = 'SkySpaIsland';
  normalizeSpaIsland(spaRoot);
  spaRoot.position.x += SPA_CENTER_X;
  spaRoot.position.z += SPA_CENTER_Z;

  // --- 5 · PLOTOS floating hub (south gate, +Z) -----------------------
  // The hub's stair entrance points local +Z, so turn it 180° to face the
  // spawn plaza. Its stone platform is a 20-unit disc; scale it to the same
  // visible footprint as the other islands and sit its terrace on DECK_Y.
  const hubRoot = hubGltf.scene;
  hubRoot.name = 'PlotosHub';
  hubRoot.rotation.y = Math.PI;
  const hubScale = WORLD_TARGET_SIZE / 20;
  hubRoot.scale.setScalar(hubScale);
  hubRoot.updateMatrixWorld(true);
  // Local terrace surface (T0) sits at y = 0.5.
  hubRoot.position.set(0, DECK_Y - 0.5 * hubScale, HUB_CENTER_Z);
  hubRoot.updateMatrixWorld(true);

  // --- 6 · Plotos Share Wall (floating over the clouds, north-east) ---
  // The asset is 13 units wide and faces local +Z (screen on +Z). Shrink it,
  // turn it to face the plaza, and float it ~2.2 m above the deck.
  const SHARE_WALL_X = 7.2;
  const SHARE_WALL_Z = -7.2;
  const SHARE_WALL_FLOAT = 0.5;
  const shareScene = shareGltf.scene;
  shareScene.name = 'ShareWallMesh';
  // The asset includes two benches of its own; the plaza already has seating
  // and the leftover pair sits inside the wall's footprint.
  const shareBenches = [];
  shareScene.traverse((child) => {
    if (/^Bench/i.test(child.name || '')) shareBenches.push(child);
  });
  shareBenches.forEach((child) => child.removeFromParent());
  const shareScale = 6.2 / 13;
  shareScene.scale.setScalar(shareScale);
  // plotos_share_wall.glb ships POSITION only (trimesh export). MeshToonMaterial
  // needs normals or the whole merge renders black.
  shareScene.traverse((child) => {
    if (!child.isMesh || !child.geometry) return;
    if (!child.geometry.getAttribute('normal')) child.geometry.computeVertexNormals();
  });
  shareScene.updateMatrixWorld(true);
  const shareBox = new THREE.Box3().setFromObject(shareScene);
  const shareCenter = shareBox.getCenter(new THREE.Vector3());
  shareScene.position.set(-shareCenter.x, -shareBox.min.y, -shareCenter.z);

  const shareScreen = shareScene.getObjectByName('Screen_1');
  if (shareScreen?.geometry) {
    // The GLB has POSITION only — build planar UVs so the canvas sign shows.
    const geo = shareScreen.geometry;
    if (!geo.getAttribute('uv')) {
      geo.computeBoundingBox();
      const bb = geo.boundingBox;
      const pos = geo.getAttribute('position');
      const w = (bb.max.x - bb.min.x) || 1;
      const h = (bb.max.y - bb.min.y) || 1;
      const uv = new Float32Array(pos.count * 2);
      for (let i = 0; i < pos.count; i++) {
        uv[i * 2] = (pos.getX(i) - bb.min.x) / w;
        uv[i * 2 + 1] = (pos.getY(i) - bb.min.y) / h;
      }
      geo.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
    }

    const screenMap = makeShareWallScreenTexture();
    shareScreen.material = shareScreen.material.clone();
    shareScreen.material.name = 'ShareScreen';
    shareScreen.material.map = screenMap;
    shareScreen.material.color.setHex(0xffffff);
    shareScreen.material.emissive = new THREE.Color(0xffffff);
    shareScreen.material.emissiveMap = screenMap;
    shareScreen.material.emissiveIntensity = 0.55;
    shareScreen.material.needsUpdate = true;
  }

  const shareRoot = new THREE.Group();
  shareRoot.name = 'ShareWall';
  shareRoot.add(shareScene);
  shareRoot.position.set(SHARE_WALL_X, DECK_Y + SHARE_WALL_FLOAT, SHARE_WALL_Z);
  // Local +Z must point from the north-east spot back to the plaza centre.
  shareRoot.rotation.y = -Math.PI / 4;

  pavilionRoot.add(exploreRoot, academyRoot, spawnRoot, spaRoot, hubRoot, shareRoot);

  // Our toon/material + texture pipeline across all four islands. None of
  // Raoul's raw PBR look survives; clouds/water/crystals are visual-only.
  prepareBuilding(exploreRoot);
  prepareBuilding(academyRoot, { passThrough: /cloud/i });
  prepareBuilding(
    spawnRoot,
    {
      // Floor stays collidable; leaves, glow trims, crystals and lanterns are
      // visual-only so ground raycasts stay cheap and exact.
      passThrough: /leaf|cloud|water|glow|crystal|lantern|line_light|star/i,
    }
  );
  prepareBuilding(
    spaRoot,
    {
      passThrough: /water|fall|foam|flowerWhite_transparent|transparent_glow/i,
      castShadow: false,
    }
  );
  prepareBuilding(
    hubRoot,
    {
      // Clouds, underside rocks, flowers and the hologram stay visual-only.
      passThrough: /cloud|rock|moss|flower|holo|sweep|logo_radar/i,
      castShadow: true,
    }
  );
  prepareBuilding(shareRoot, { passThrough: /banner|emblem|screen|glow/i });

  // The pavilion ships its own lanterns and centre dais; the old fountain was
  // custom geometry for the retired plaza, so it is intentionally not added.

  // Every in-world logo (workspace main screen, hub hologram) uses the exact
  // same brand mark as the site header.
  applyPlotosLogos({ workspaceRoot: academyRoot, hubRoot });

  // Tag each main building so its whole silhouette is clickable, from any
  // distance. Walk surfaces (floors, decks, platforms, stairs) stay out: a
  // click on them moves the avatar, never opens a page. Screens are tagged
  // too so the facade stays clickable; `screenPortal` overrides where set.
  const WALK_SURFACE = /floor|deck|slab|platform|plaza|stair|step|carpet|dais|island|base_|rim|terrain|path|rock/i;
  const meshBox = new THREE.Box3();
  const walkCeiling = DECK_Y + 0.55;
  portalBuildingRoots.academy = academyRoot;
  portalBuildingRoots.explore = exploreRoot;
  portalBuildingRoots.hub = hubRoot;
  portalBuildingRoots.sharewall = shareRoot;
  Object.entries(portalBuildingRoots).forEach(([key, root]) => {
    root?.updateMatrixWorld(true);
    root?.traverse((child) => {
      if (!child.isMesh) return;
      const label = `${child.name || ''} ${child.material?.name || ''}`;
      if (WALK_SURFACE.test(label)) return;
      // Generic GLB part names (the hub uses "marble", "gold", …) cannot tell
      // floor from wall, so low geometry near the deck is walkable by height.
      meshBox.setFromObject(child);
      if (meshBox.max.y <= walkCeiling) return;
      child.userData.plotosPortal = key;
    });
  });
  // Animate the explore pavilion's floating rock fragments.
  pavilionRoot.traverse((child) => {
    if (child.name && child.name.includes('FloatingFragment')) {
      floatingFragments.push({
        obj: child,
        baseY: child.position.y,
        phase: floatingFragments.length * 1.7,
      });
    }
  });

  pavilionRoot.updateMatrixWorld(true);

  // Lightweight magical layer over the workspace: 22 ambient motes, proximity
  // glows/indicators, ground rings, pooled sparkle bursts and activation rings.
  if (workspaceVFX) {
    workspaceVFX.dispose();
    workspaceVFX = null;
  }
  workspaceVFX = createWorkspaceVFX({
    scene,
    camera,
    root: academyRoot,
    groundY: DECK_Y,
    getPlayer: () => characterGroup.position,
  });

  // Subtle magical motes around the Plotos Share Wall (12 points, one draw).
  if (shareWallVFX) {
    shareWallVFX.dispose();
    shareWallVFX = null;
  }
  shareWallVFX = createShareWallVFX({
    scene,
    root: shareRoot,
    groundY: DECK_Y + SHARE_WALL_FLOAT,
  });

  // --- Bridges across the spawn plaza's cardinal gates -----------------
  // The plaza has bridge-ready openings at ±Z and ±X. Put the academy on
  // the -Z gate and the explore pavilion on the +X gate, both joined by a
  // cloud bridge so the hub reads as one scattered archipelago.
  const spawnStone = stoneBox(spawnRoot, ['Plotos_stone_lavender', 'Plotos_floor_periwinkle']);
  const academyStone = stoneBox(academyRoot, ['Platform_marble', 'Platform_floor']);
  const exploreStone = stoneBox(exploreRoot, ['IslandSlab_Rim']);
  const spaStone = stoneBox(spaRoot, ['Deck']);
  const hubStone = stoneBox(hubRoot, ['marble']);

  function addBridge({ near, far, axis }) {
    const bridge = bridgeGltf.scene.clone(true);
    const overlap = 1.1;
    const span = Math.abs(far - near) + overlap * 2;
    const sB = span / 17.5;
    bridge.scale.setScalar(sB);
    if (axis === 'x') {
      bridge.rotation.y = Math.PI / 2;
      bridge.position.set((near + far) / 2, DECK_Y, SPAWN_CENTER_Z);
    } else {
      bridge.position.set(SPAWN_CENTER_X, DECK_Y, (near + far) / 2);
    }
    prepareBuilding(bridge, { passThrough: /cloud/i });
    bridge.traverse((child) => {
      if (!child.isMesh) return;
      child.userData.plotosWalk = true;
      walkPickMeshes.push(child);
    });
    pavilionRoot.add(bridge);
    addBridgeLamps(bridge, sB);
  }

  // Plaza -> academy (-Z gate).
  addBridge({ near: spawnStone.min.z, far: academyStone.max.z, axis: 'z' });
  // Plaza -> explore pavilion (+X gate).
  addBridge({ near: spawnStone.max.x, far: exploreStone.min.x, axis: 'x' });
  // Plaza -> sky spa island (-X gate, the other side of the hub).
  addBridge({ near: spawnStone.min.x, far: spaStone.max.x, axis: 'x' });
  // Plaza -> PLOTOS floating hub (+Z gate — the last open gate).
  addBridge({ near: spawnStone.max.z, far: hubStone.min.z, axis: 'z' });

  // Warm lamps around the spawn pavilion rim (world-space so sizing is stable).
  // They sit just inside the pavilion's own lantern ring and are flickered by
  // the SpawnDream module below.
  for (let i = 0; i < 8; i++) {
    const a = (i / 8) * Math.PI * 2;
    const pLight = new THREE.PointLight(0xfde047, 0, 8, 1.6);
    pLight.position.set(
      SPAWN_CENTER_X + Math.cos(a) * 6.15,
      DECK_Y + 1.15,
      SPAWN_CENTER_Z + Math.sin(a) * 6.15
    );
    pavilionRoot.add(pLight);
    lampLights.push(pLight);
  }

  // --- Hologram screens: the only click targets that open the modal -----
  // Explore pavilion: reuse its built-in front display.
  collectScreenMeshes(exploreRoot, ['Screens', 'FrontScreen_Wall', 'FrontScreen_Panels_Blue'], 'explore');

  // Workspace: its main display is the natural interaction target.
  collectScreenMeshes(academyRoot, ['MainScreen_glow'], 'academy');

  // PLOTOS floating hub: its 'holo' screen opens the same fantasy modal.
  collectScreenMeshes(hubRoot, ['holo'], 'hub');

  pavilionRoot.updateMatrixWorld(true);

  // --- Finalize: floor, bounds, spawn, VFX, camera, UI ----------------
  pavilionFloorY = DECK_Y;

  const academyFace = new THREE.Box3().setFromObject(academyRoot);
  academyEntrance.set(
    academyFace.getCenter(new THREE.Vector3()).x,
    DECK_Y + 1.0,
    academyFace.max.z + 0.35
  );

  const finalBox = new THREE.Box3().setFromObject(pavilionRoot);
  const finalSize = finalBox.getSize(new THREE.Vector3());
  modelCenter = finalBox.getCenter(new THREE.Vector3());
  modelRadius = finalSize.length() * 0.5;
  plazaBounds
    .setFromCenterAndSize(
      new THREE.Vector2(modelCenter.x, modelCenter.z),
      new THREE.Vector2(finalSize.x, finalSize.z)
    )
    .expandByScalar(0.6);

  plazaGlowA.position.set(SPAWN_CENTER_X - 4.0, pavilionFloorY + 2.4, SPAWN_CENTER_Z + 4.0);
  plazaGlowB.position.set(SPAWN_CENTER_X + 4.0, pavilionFloorY + 2.0, SPAWN_CENTER_Z - 3.0);

  // Spawn the avatar dead-centre on the pavilion's star inlay, standing on the
  // real floor surface so the arrival wave blooms from under the visitor.
  const spawnWorld = new THREE.Vector3(SPAWN_CENTER_X, DECK_Y + 0.6, SPAWN_CENTER_Z);
  let groundY = spawnWorld.y;
  downRayOrigin.set(spawnWorld.x, spawnWorld.y + 4.0, spawnWorld.z);
  raycaster.far = 14;
  raycaster.set(downRayOrigin, downDir);
  const groundHits = raycaster.intersectObjects(pavilionMeshes, false);
  if (groundHits.length > 0) groundY = groundHits[0].point.y;
  characterGroup.position.set(spawnWorld.x, groundY + 0.01, spawnWorld.z);
  spawnPoint.copy(characterGroup.position);

  setExploreMode('top');
  setTimeOfDay(currentHour);

  // Cinematic arrival layer for the new spawn pavilion: a one-shot floor wave
  // plus a permanent, adaptive drift of motes, fireflies, mist and floor
  // energy. Everything is visual-only and lives in its own disposable group.
  if (spawnDream) {
    spawnDream.dispose();
    spawnDream = null;
  }
  spawnDream = createSpawnDream({
    scene,
    spawnRoot,
    deckY: DECK_Y,
    quality: dreamQuality,
    getNight: () => currentNightFactor,
    lampLights,
  });

  // Approved celestial logo, floating above the spawn star. Lazy materials and
  // shader-only accents keep it inside the same mobile budget as the plaza.
  if (celestialLogo) {
    celestialLogo.dispose();
    celestialLogo = null;
  }
  celestialLogo = createCelestialLogo({
    scene,
    camera,
    deckY: DECK_Y,
    centerX: SPAWN_CENTER_X,
    centerZ: SPAWN_CENTER_Z,
    quality: dreamQuality,
    getNight: () => currentNightFactor,
  });

  // Our particle/VFX themes (gold · white · cyan · lavender) over the whole
  // merged chain, with the portal aligned to the academy entrance (+Z).
  if (fantasyVFX) {
    fantasyVFX.dispose();
    fantasyVFX = null;
  }
  fantasyVFX = createFantasyVFX({
    scene,
    camera,
    renderer,
    pavilion: pavilionRoot,
    floorY: pavilionFloorY,
    entrance: academyEntrance,
    getNight: () => currentNightFactor,
  });

  // Living spa layer: animated water/waterfall, steam, mist, motes, leaves.
  if (spaVFX) {
    spaVFX.dispose();
    spaVFX = null;
  }
  spaVFX = createSpaVFX({
    scene,
    spaRoot,
    getNight: () => currentNightFactor,
  });

  // Cute floating octopus companion beside the spawn plaza. It hovers,
  // wobbles its tentacles and bounces in-place. User can't walk through it.
  if (octopusNPC) {
    octopusNPC.dispose();
    octopusNPC = null;
  }
  octopusNPC = createOctopusNPC({
    scene,
    anchor: new THREE.Vector3(SPAWN_CENTER_X + 1.7, 0, SPAWN_CENTER_Z + 2.6),
    groundY: DECK_Y,
  });
  if (octopusNPC.collisionBox) {
    pavilionMeshes.push(octopusNPC.collisionBox);
  }

  // Second Otty: the Hub concierge. It lives just inside the Plotos Hub so a
  // visitor teleported by a message sees it as soon as they arrive. The entrance
  // has raised steps, so sample the actual floor instead of assuming DECK_Y or
  // the toy sinks into the hub platform.
  if (hubOctopusNPC) {
    hubOctopusNPC.dispose();
    hubOctopusNPC = null;
  }
  const hubNpcX = 1.9;
  const hubNpcZ = HUB_CENTER_Z - 3.2;
  const hubNpcFloorY = getGroundHeight(hubNpcX, hubNpcZ, DECK_Y);
  hubOctopusNPC = createOctopusNPC({
    scene,
    anchor: new THREE.Vector3(hubNpcX, 0, hubNpcZ),
    groundY: hubNpcFloorY,
  });
  if (hubOctopusNPC.collisionBox) {
    pavilionMeshes.push(hubOctopusNPC.collisionBox);
  }

  // Otty's branching dialogue. Static trees, no LLM: teleport choices call the
  // same teleportTo() the teleport panel uses, and the Hub Otty opens the
  // building's real page in the same modal as the proximity prompt.
  if (npcDialog) {
    npcDialog.dispose();
    npcDialog = null;
  }
  npcDialog = createNpcDialog({
    dialog: DIALOG,
    npc: NPC,
    onAction: (action) => {
      if (action?.type === 'teleport' && action.target) {
        teleportTo(action.target);
      }
    },
  });

  if (hubNpcDialog) {
    hubNpcDialog.dispose();
    hubNpcDialog = null;
  }
  hubNpcDialog = createNpcDialog({
    dialog: HUB_DIALOG,
    npc: HUB_NPC,
    onAction: (action) => {
      if (action?.type === 'teleport' && action.target) {
        teleportTo(action.target);
      } else if (action?.type === 'portal' && action.target) {
        // Inside the React host this opens the same fantasy modal as walking
        // up to the building and pressing T. Standalone keeps the portal card.
        requestPortal(action.target);
      }
    },
  });

  // Mira — the Workspace guide lives in the central hologram crystal. Reuse
  // that existing prop as her body: no extra mesh, and workspaceVFX already
  // pulses it when the avatar walks close. Her anchor is the crystal centre.
  if (miraFocus) {
    scene.remove(miraFocus);
    miraFocus = null;
  }
  miraFocus = new THREE.Object3D();
  miraFocus.name = 'MiraFocus';
  miraFocus.position.set(0, DECK_Y + 1.2, ACADEMY_CENTER_Z);
  const miraCrystal = academyRoot.getObjectByName('Hologram_crystal');
  if (miraCrystal) {
    new THREE.Box3().setFromObject(miraCrystal).getCenter(miraFocus.position);
  }
  scene.add(miraFocus);

  if (miraDialog) {
    miraDialog.dispose();
    miraDialog = null;
  }
  miraDialog = createNpcDialog({
    dialog: MIRA_DIALOG,
    npc: MIRA_NPC,
    onAction: (action) => {
      if (action?.type === 'teleport' && action.target) {
        teleportTo(action.target);
      } else if (action?.type === 'open' && action.page) {
        // Embedded: show the real page in the fantasy frame. Standalone has no
        // iframe host, so fall back to the academy portal (navigates on Enter).
        if (window.parent !== window) modalFrame.open(action.page);
        else openPortal('academy');
      }
    },
  });

  // Living blue/cyan layer for the newly bridged PLOTOS floating hub.
  if (hubVFX) {
    hubVFX.dispose();
    hubVFX = null;
  }
  hubVFX = createHubVFX({
    scene,
    hubRoot,
    camera,
    renderer,
    getNight: () => currentNightFactor,
    canInteract: () =>
      exploreMode !== 'fps' &&
      !document.querySelector('.modal-overlay.is-open'),
    isScreenClick: pickModalScreen,
  });

  // Deep dream dimension beneath and around the archipelago: layered cloud
  // decks, distant crystals, roots, waterfalls, motes and coloured under-light.
  // Existing islands/structures are untouched; this only fills the empty space.
  if (dreamDimension) {
    dreamDimension.dispose();
    dreamDimension = null;
  }
  dreamDimension = createDreamDimension({
    scene,
    camera,
    renderer,
    center: modelCenter,
    radius: Math.max(modelRadius, 40),
    deckY: DECK_Y,
    islands: [
      { x: SPAWN_CENTER_X, z: SPAWN_CENTER_Z, r: 7 },
      { x: 0, z: ACADEMY_CENTER_Z, r: 7 },
      { x: EXPLORE_CENTER_X, z: 0, r: 7 },
      { x: SPA_CENTER_X, z: SPA_CENTER_Z, r: 7 },
      { x: 0, z: HUB_CENTER_Z, r: 7 },
    ],
    getNight: () => currentNightFactor,
    quality: dreamQuality,
  });
  dreamDimension.setNight(currentNightFactor);

  // Shared world: other visitors appear as toon avatars with name tags, and
  // chat bubbles float above whoever is speaking. Fails soft if the backend
  // is unreachable, so the campus stays single-player.
  multiplayer = createMultiplayer({
    scene,
    THREE,
    getLocalPose: () => ({
      x: characterGroup.position.x,
      y: characterGroup.position.y,
      z: characterGroup.position.z,
      ry: characterGroup.rotation.y,
      // Explicit state beats guessing from position deltas: the remote avatar
      // then plays the same walk/run/jump cycle as the local one.
      motion: getCharacterMotion(),
    }),
    getLocalName: () => localPlayerName(),
    // Same character model as the local avatar; multiplayer clones it.
    getAvatarTemplate: () => charModel,
    // Reuse the local rig's captured rest pose. Some arm bones export inverse
    // bind matrices that disagree with their node rest pose, so remote clones
    // derived from the IBM would leave the arms frozen.
    getAvatarRig: () => charRig,
    onChat: (msg) => {
      // History keeps every message, even if the speaker has not sent a pose
      // yet. The bubble needs a position, so it waits for one instead of
      // hanging someone else's words over the local avatar.
      chatLog?.add({ name: msg.name, text: msg.text, color: msg.color });
      const pos = multiplayer?.peerPosition(msg.id);
      if (!pos) return;
      spawnChatBubble(msg.text, { name: msg.name, anchor: () => pos });
    },
    onStatus: (state) => updateOnlineBadge(state),
  });

  // Rename the character from the navbar (persisted in localStorage).
  const nameButton = document.getElementById('btn-name');
  const nameButtonText = document.getElementById('btn-name-text');
  const syncNameButton = () => {
    if (nameButtonText) nameButtonText.textContent = multiplayer?.playerName() || 'Builder';
  };
  syncNameButton();
  nameButton?.addEventListener('click', () => {
    const next = window.prompt('Your character name', multiplayer?.playerName() || 'Builder');
    if (next && multiplayer?.setName(next)) syncNameButton();
  });

  if (new URLSearchParams(window.location.search).has('debug')) {
    window.__TES3D_VFX__ = fantasyVFX;
    window.__TES3D_SPA_VFX__ = spaVFX;
    window.__TES3D_OCTO__ = octopusNPC;
    window.__TES3D_HUB_OCTO__ = hubOctopusNPC;
    window.__TES3D_MIRA__ = miraFocus;
    window.__TES3D_HUB_VFX__ = hubVFX;
    window.__TES3D_WORKSPACE_VFX__ = workspaceVFX;
    window.__TES3D_SHARE_WALL_VFX__ = shareWallVFX;
    window.__TES3D_DREAM__ = dreamDimension;
    window.__TES3D_SPAWN_DREAM__ = spawnDream;
    window.__TES3D_MP__ = multiplayer;
  }

  loadingOverlay.classList.add('hidden');
  // Let the overlay finish fading, then welcome the visitor.
  window.setTimeout(() => spawnDream?.playArrival(), 520);
  showRunHint();
  statusPill.classList.remove('badge-neutral');
  statusPill.classList.add('badge-positive');
  statusText.textContent = 'Dream VFX Ready';
  notifyHost('plotos:ready', { portals: ['academy', 'explore', 'hub', 'sharewall'] });
});

// --- Load Character GLB (celestial_girl_rigged_nostaff.glb) & Animations ---
gltfLoader.load(
  './assets/celestial_girl_rigged_nostaff.glb',
  (gltf) => {
    charModel = gltf.scene;
    const box = new THREE.Box3().setFromObject(charModel);
    const size = box.getSize(new THREE.Vector3());
    const targetHeight = CHARACTER_HEIGHT; // Human height relative to the pavilion
    charBaseScale = targetHeight / (size.y || 1);
    charModel.scale.setScalar(charBaseScale);

    const scaledBox = new THREE.Box3().setFromObject(charModel);
    const center = scaledBox.getCenter(new THREE.Vector3());
    charModel.position.x -= center.x;
    charModel.position.z -= center.z;
    charModel.position.y -= scaledBox.min.y;
    charBaseY = charModel.position.y;

    // Register every bone + its rest pose before animating.
    charModel.updateMatrixWorld(true);
    charModel.traverse((child) => {
      if (child.isMesh) {
        child.castShadow = true;
        child.receiveShadow = true;
      }
      if (child.isBone) {
        registerCharBone(child);
      }
    });

    characterGroup.add(charModel);
    smoothLoadedTextures(charModel);

    if (gltf.animations && gltf.animations.length > 0) {
      charHasClips = true;
      charMixer = new THREE.AnimationMixer(charModel);
      gltf.animations.forEach((clip) => {
        const lower = clip.name.toLowerCase();
        const action = charMixer.clipAction(clip);
        if (lower.includes('idle') || lower.includes('stand')) {
          charActions.idle = action;
        } else if (lower.includes('walk')) {
          charActions.walk = action;
        } else if (lower.includes('run') || lower.includes('sprint')) {
          charActions.run = action;
        } else if (lower.includes('jump')) {
          charActions.jump = action;
        }
      });

      // Fallbacks if clip names don't match standard keywords
      if (!charActions.idle) {
        charActions.idle = charMixer.clipAction(gltf.animations[0]);
      }
      if (!charActions.walk && gltf.animations.length > 1) {
        charActions.walk = charMixer.clipAction(gltf.animations[1]);
      }
      if (!charActions.run) {
        charActions.run = charActions.walk || charActions.idle;
      }
      if (!charActions.jump) {
        charActions.jump = charActions.run || charActions.idle;
      }

      playCharAnimation('idle');
    }
    // No clips in this GLB? applyProceduralCharacterPose() drives the rig.
  },
  undefined,
  (err) => {
    console.warn('celestial_girl_rigged_nostaff.glb not loaded:', err);
  }
);

// --- Exploration Mode Switching ---
function setExploreMode(mode) {
  exploreMode = mode;

  if (fpsControls.isLocked && mode !== 'fps') {
    fpsControls.unlock();
  }

  if (mode === 'orbit') {
    controls.enabled = true;
    characterGroup.visible = true;
    fpsCrosshair.classList.add('hidden');
    if (controlsHint) controlsHint.textContent = 'Drag to orbit · Scroll to zoom · Approach a screen and press T · Press P near Otty to chat';
    setCameraPreset('iso');
  } else if (mode === 'fps') {
    controls.enabled = false;
    characterGroup.visible = false;
    fpsCrosshair.classList.remove('hidden');
    camera.position.set(
      characterGroup.position.x,
      characterGroup.position.y + EYE_HEIGHT,
      characterGroup.position.z
    );
    camera.lookAt(
      modelCenter.x,
      characterGroup.position.y + EYE_HEIGHT,
      modelCenter.z
    );
    if (controlsHint) controlsHint.textContent = 'Click viewport to look · WASD to walk · Shift/Q to sprint · Esc to unlock';
  } else if (mode === 'top') {
    controls.enabled = true;
    characterGroup.visible = true;
    fpsCrosshair.classList.add('hidden');
    controls.target.set(
      characterGroup.position.x,
      characterGroup.position.y + 0.4,
      characterGroup.position.z
    );
    camera.position.set(
      characterGroup.position.x,
      characterGroup.position.y + 4.5,
      characterGroup.position.z + 5.5
    );
    controls.update();
    if (controlsHint) controlsHint.textContent = 'WASD to move · Shift/Q sprint · Space jump · T for screens · P near Otty to chat';
  }
}

modeButtons.forEach((btn) => {
  btn.addEventListener('click', () => {
    modeButtons.forEach((b) => {
      b.classList.remove('active');
      b.setAttribute('aria-pressed', 'false');
    });
    btn.classList.add('active');
    btn.setAttribute('aria-pressed', 'true');
    setExploreMode(btn.dataset.mode);
  });
});

// --- Teleport: click a place name to jump the avatar there ---
const TELEPORT_SPOTS = {
  spawn: { name: 'Spawn Plaza', x: SPAWN_CENTER_X, z: SPAWN_CENTER_Z, look: 'academy' },
  sharewall: { name: 'Share Wall', x: 4.4, z: -4.4, look: 'sharewall' },
  academy: { name: 'Workspace', x: 0, z: ACADEMY_CENTER_Z + 2.4, look: 'academy' },
  explore: { name: 'Explore Pavilion', x: EXPLORE_CENTER_X - 1.6, z: 0, look: 'explore' },
  spa: { name: 'Sky Spa', x: SPA_CENTER_X + 5.2, z: 0, look: 'spa' },
  hub: { name: 'Plotos Hub', x: 0, z: HUB_CENTER_Z - 4.0, look: 'hub' },
  bridgeNorth: { name: 'North Bridge', x: 0, z: -13, look: 'academy' },
  bridgeEast: { name: 'East Bridge', x: 13, z: 0, look: 'explore' },
  bridgeWest: { name: 'West Bridge', x: -13, z: 0, look: 'spa' },
  bridgeSouth: { name: 'South Bridge', x: 0, z: 13, look: 'hub' },
};

const teleportFlash = document.getElementById('teleport-flash');
const teleportToast = document.getElementById('teleport-toast');
let teleportToastTimer = 0;

function playTeleportFlash() {
  if (!teleportFlash) return;
  teleportFlash.classList.remove('is-active');
  // Force a reflow so the animation can restart on rapid clicks.
  void teleportFlash.offsetWidth;
  teleportFlash.classList.add('is-active');
}

function showTeleportToast(name) {
  if (!teleportToast) return;
  teleportToast.textContent = name ? `Teleported to ${name}` : 'Teleported';
  teleportToast.classList.add('is-visible');
  clearTimeout(teleportToastTimer);
  teleportToastTimer = window.setTimeout(() => {
    teleportToast.classList.remove('is-visible');
  }, 1800);
}

function frameCameraOnCharacter(spot) {
  const r = Math.max(modelRadius, 8);
  if (exploreMode === 'fps') {
    camera.position.set(
      characterGroup.position.x,
      characterGroup.position.y + EYE_HEIGHT,
      characterGroup.position.z
    );
    const lookX =
      spot.look === 'explore' ? EXPLORE_CENTER_X :
      spot.look === 'spa' ? SPA_CENTER_X :
      spot.look === 'sharewall' ? 7.2 : 0;
    const lookZ =
      spot.look === 'explore' ? 0 :
      spot.look === 'spa' ? 0 :
      spot.look === 'hub' ? HUB_CENTER_Z :
      spot.look === 'sharewall' ? -7.2 : ACADEMY_CENTER_Z;
    camera.lookAt(lookX, characterGroup.position.y + EYE_HEIGHT, lookZ);
    return;
  }

  if (exploreMode === 'top') {
    controls.target.set(
      characterGroup.position.x,
      characterGroup.position.y + 0.4,
      characterGroup.position.z
    );
    camera.position.set(
      characterGroup.position.x,
      characterGroup.position.y + 4.5,
      characterGroup.position.z + 5.5
    );
    controls.update();
    return;
  }

  // Orbit mode: frame the avatar from a pleasant isometric angle.
  controls.target.set(
    characterGroup.position.x,
    characterGroup.position.y + 0.8,
    characterGroup.position.z
  );
  camera.position.set(
    characterGroup.position.x + r * 0.95,
    characterGroup.position.y + r * 0.7,
    characterGroup.position.z + r * 1.05
  );
  controls.update();
}

function teleportTo(key) {
  const spot = TELEPORT_SPOTS[key];
  if (!spot || pavilionMeshes.length === 0) return;

  playTeleportFlash();
  placeAvatar(spot.x, spot.z);
  frameCameraOnCharacter(spot);
  showTeleportToast(spot.name);
  // Re-entering the hub is a fresh arrival: replay the welcome, not the whole
  // loop. Other destinations stay silent.
  if (key === 'spawn') spawnDream?.playArrival();
}

// Gentle activation ring the first time the avatar walks/jumps into an area.
let activeArea = null;
function updateAreaActivation() {
  if (!workspaceVFX) return;
  const p = characterGroup.position;
  let next = null;
  for (const [key, spot] of Object.entries(TELEPORT_SPOTS)) {
    if (key.startsWith('bridge')) continue;
    if (Math.hypot(p.x - spot.x, p.z - spot.z) <= 5.5) {
      next = key;
      break;
    }
  }
  if (!next || next === activeArea) return;
  activeArea = next;
  workspaceVFX.activate({ x: p.x, z: p.z });
}

// --- Teleport: navbar dropdown listing every destination -----------------
// Replaces the old minimap/fullscreen map. Click "Teleport", pick a place,
// and the avatar jumps straight there.
const TELEPORT_MENU_SPOTS = [
  { key: 'academy', label: 'Workspace' },
  { key: 'explore', label: 'Explore Pavilion' },
  { key: 'spa', label: 'Sky Spa' },
  { key: 'hub', label: 'Plotos Hub' },
  { key: 'spawn', label: 'Spawn Plaza' },
  { key: 'sharewall', label: 'Share Wall' },
  { key: 'bridgeNorth', label: 'North Bridge' },
  { key: 'bridgeEast', label: 'East Bridge' },
  { key: 'bridgeWest', label: 'West Bridge' },
  { key: 'bridgeSouth', label: 'South Bridge' },
];

teleportMenu = createTeleportMenu({
  spots: TELEPORT_MENU_SPOTS,
  teleport: teleportTo,
});

// The navbar is hidden in fullscreen, so give the same menu a floating twin.
let teleportMenuFs = createTeleportMenu({
  spots: TELEPORT_MENU_SPOTS,
  teleport: teleportTo,
  buttonId: 'btn-teleport-fs',
  listId: 'teleport-fs-list',
  containerSelector: '.teleport-fs',
});

function isTeleportOpen() {
  return Boolean(
    (teleportMenu && teleportMenu.isOpen()) ||
    (teleportMenuFs && teleportMenuFs.isOpen())
  );
}

// --- Time of Day (sun/moon toggle: Pagi <-> Malam) ---
const DAY_HOUR = 10.5;
const NIGHT_HOUR = 22;
let currentHour = NIGHT_HOUR;
let isDayTime = true;

function applyTimeToggleState(hour, timeStr, label) {
  const night = hour >= 18.5;
  isDayTime = !night;
  if (!timeToggle) return;
  timeToggle.classList.toggle('is-night', night);
  timeToggle.setAttribute('aria-pressed', night ? 'true' : 'false');
  const msg = `${timeStr} · ${label} — switch to ${night ? 'day' : 'night'} mode`;
  timeToggle.setAttribute('aria-label', msg);
  timeToggle.title = msg;
}

function setTimeOfDay(hour) {
  currentHour = hour;
  const hh = Math.floor(hour);
  const mm = Math.round((hour - hh) * 60);
  const timeStr = `${String(hh).padStart(2, '0')}:${String(mm).padStart(2, '0')}`;
  let label = 'Siang';
  if (hour < 10) label = 'Pagi';
  else if (hour >= 16 && hour < 18.5) label = 'Senja';
  else if (hour >= 18.5) label = 'Malam';
  applyTimeToggleState(hour, timeStr, label);

  // Sun elevation arc (peaks at 12:00 = 75 deg, low at 06:00 & 18:00 = 8 deg)
  const dayProgress = Math.max(0, Math.min(1, (hour - 6) / 12));
  const elev = hour <= 18 ? 8 + Math.sin(dayProgress * Math.PI) * 67 : 12;
  updateSunPosition(elev);

  // Pastel keyframes: Dawn (6), Day (12), Sunset (17.5), Moonlit (20+)
  const cZenith = new THREE.Color();
  const cMid = new THREE.Color();
  const cHorizon = new THREE.Color();
  const cSun = new THREE.Color();

  let nightFactor = 0;
  if (hour < 10) {
    const t = (hour - 6) / 4;
    cZenith.lerpColors(new THREE.Color(0x6798e8), new THREE.Color(0x5b8fdf), t);
    cMid.lerpColors(new THREE.Color(0xb8c9f2), new THREE.Color(0xadc1eb), t);
    cHorizon.lerpColors(new THREE.Color(0xffe4d4), new THREE.Color(0xd9e4fa), t);
    cSun.setHex(0xfff1d0);
    sunLight.intensity = 1.15 + t * 0.3;
  } else if (hour < 16) {
    const t = (hour - 10) / 6;
    cZenith.lerpColors(new THREE.Color(0x5b8fdf), new THREE.Color(0x76a3e6), t);
    cMid.lerpColors(new THREE.Color(0xadc1eb), new THREE.Color(0xbdbcef), t);
    cHorizon.lerpColors(new THREE.Color(0xd9e4fa), new THREE.Color(0xe8ddf7), t);
    cSun.setHex(0xfff8e7);
    sunLight.intensity = 1.45;
  } else if (hour < 18.5) {
    const t = (hour - 16) / 2.5;
    cZenith.lerpColors(new THREE.Color(0x76a3e6), new THREE.Color(0x5c6cc0), t);
    cMid.lerpColors(new THREE.Color(0xbdbcef), new THREE.Color(0xd2aede), t);
    cHorizon.lerpColors(new THREE.Color(0xe8ddf7), new THREE.Color(0xf7d6e2), t);
    cSun.setHex(0xffe9b8);
    sunLight.intensity = 1.45 - t * 0.25;
  } else {
    // Dusk (19:30) still has a pink horizon; 22:00 is a deep ethereal purple
    // night: muted violet low down, soft blue-violet at the zenith. It stays
    // pastel rather than black so every island silhouette stays readable.
    const t = Math.min(1, Math.max(0, (hour - 19) / 3));
    nightFactor = 0.18 + t * 0.82;
    cZenith.lerpColors(new THREE.Color(0x4a5aa8), new THREE.Color(0x16163a), t);
    cMid.lerpColors(new THREE.Color(0xd8b3e6), new THREE.Color(0x322d66), t);
    cHorizon.lerpColors(new THREE.Color(0xf7b6cf), new THREE.Color(0x554b84), t);
    cSun.lerpColors(new THREE.Color(0xffd9c2), new THREE.Color(0xd8d6ff), t);
    sunLight.intensity = 1.15 - t * 0.5;
  }

  currentNightFactor = nightFactor;
  isNightMode = nightFactor > 0.4;
  skyMaterial.uniforms.uZenithColor.value.copy(cZenith);
  skyMaterial.uniforms.uMidColor.value.copy(cMid);
  skyMaterial.uniforms.uHorizonColor.value.copy(cHorizon);
  skyMaterial.uniforms.uSunColor.value.copy(cSun);
  skyMaterial.uniforms.uIsNight.value = nightFactor;
  if (dreamDimension) dreamDimension.setNight(nightFactor);

  scene.background.copy(cHorizon);
  scene.fog.color.copy(cHorizon).lerp(cMid, 0.22);
  scene.fog.density = 0.0044 + nightFactor * 0.0014;
  sunLight.color.copy(cSun);

  // Pastel ambient shaping keeps even the night side soft and lavender while
  // giving it just enough cyan lift to separate buildings from the sky.
  hemiLight.intensity = 0.78 - nightFactor * 0.12;
  hemiLight.color.lerpColors(new THREE.Color(0xf4ecff), new THREE.Color(0x9a8fe0), nightFactor);
  hemiLight.groundColor.lerpColors(new THREE.Color(0x5f6fae), new THREE.Color(0x282347), nightFactor);
  fillLight.intensity = 0.38 - nightFactor * 0.08;
  ambientLight.intensity = 0.15 + nightFactor * 0.15;
  ambientLight.color.lerpColors(new THREE.Color(0xb9c6ff), new THREE.Color(0x8b82e6), nightFactor);
  plazaGlowA.intensity = nightFactor * 5.0;
  plazaGlowB.intensity = nightFactor * 3.8;
  renderer.toneMappingExposure = 0.87 + nightFactor * 0.06;

  // Magical trims and lamps breathe softly after dusk.
  neonMaterials.forEach(({ mat, neonColor, isGold }) => {
    if (!mat.emissive) return;
    mat.emissive.copy(neonColor);
    mat.emissiveIntensity = isGold ? 0.16 + nightFactor * 0.42 : 0.55 + nightFactor * 0.95;
  });

  // Warm lamps along the bridge / academy / spawn plaza.
  lampLights.forEach((light) => {
    light.intensity = nightFactor * 2.4;
  });

  // Sync the retired plaza shader colours (kept for consistency/cleanup).
  groundMat.uniforms.uBgColor.value.lerpColors(
    new THREE.Color(0xf1f5f9),
    new THREE.Color(0x151a36),
    nightFactor
  );
  groundMat.uniforms.uGridColor.value.lerpColors(
    new THREE.Color(0xcbd5e1),
    new THREE.Color(0x2a3160),
    nightFactor
  );
  groundMat.uniforms.uAccentColor.value.lerpColors(
    new THREE.Color(0x8b9cff),
    new THREE.Color(0x9bf4ff),
    nightFactor
  );
}

function toggleTimeOfDay() {
  setTimeOfDay(isDayTime ? NIGHT_HOUR : DAY_HOUR);
}

if (timeToggle) {
  timeToggle.addEventListener('click', toggleTimeOfDay);
}
setTimeOfDay(currentHour);

// --- Fullscreen: immersive, game-style view -------------------------------
const fsElement = doc =>
  doc.fullscreenElement || doc.webkitFullscreenElement || doc.msFullscreenElement || null;

function isFullscreenActive() {
  return Boolean(fsElement(document));
}

function syncFullscreenButton() {
  if (!fsToggle) return;
  const active = isFullscreenActive();
  fsToggle.classList.toggle('is-fullscreen', active);
  fsToggle.setAttribute('aria-pressed', active ? 'true' : 'false');
  const label = active ? 'Exit fullscreen' : 'Enter fullscreen';
  fsToggle.setAttribute('aria-label', label);
  fsToggle.title = label;
  // Hide the app chrome so the world fills the screen like a game.
  document.body.classList.toggle('fullscreen-mode', active);
}

function requestFullscreen() {
  const el = document.documentElement;
  const fn =
    el.requestFullscreen ||
    el.webkitRequestFullscreen ||
    el.msRequestFullscreen;
  if (!fn) return Promise.reject(new Error('Fullscreen not supported'));
  return fn.call(el, { navigationUI: 'hide' });
}

function exitFullscreen() {
  const fn =
    document.exitFullscreen ||
    document.webkitExitFullscreen ||
    document.msExitFullscreen;
  if (!fn) return Promise.reject(new Error('Exit fullscreen not supported'));
  return fn.call(document);
}

function toggleFullscreen() {
  const action = isFullscreenActive() ? exitFullscreen() : requestFullscreen();
  Promise.resolve(action).catch(() => {});
}

if (fsToggle) {
  const supported =
    document.fullscreenEnabled ||
    document.webkitFullscreenEnabled ||
    typeof document.documentElement.requestFullscreen === 'function' ||
    typeof document.documentElement.webkitRequestFullscreen === 'function';

  if (!supported) {
    // iOS Safari and some embedded webviews don't expose the API; hide it
    // rather than showing a dead button.
    fsToggle.style.display = 'none';
  } else {
    fsToggle.addEventListener('click', toggleFullscreen);
    document.addEventListener('fullscreenchange', syncFullscreenButton);
    document.addEventListener('webkitfullscreenchange', syncFullscreenButton);
    syncFullscreenButton();
  }

  // Esc/F11 handled by the browser; keep our icon honest if the host iframe
  // has its own fullscreen toggle.
  window.addEventListener('resize', syncFullscreenButton);
}

// --- Shader Mode Switching ---
// Each mesh gets its own shader instance that keeps the model's original
// material color, so the pavilion keeps its structure instead of turning into
// one flat blue silhouette.
const perMeshShaderCache = new Map();

function getShaderForMesh(mode, mesh) {
  const key = `${mode}:${mesh.uuid}`;
  if (perMeshShaderCache.has(key)) return perMeshShaderCache.get(key);
  const base = mode === 'fresnel' ? fresnelMaterial : blueprintMaterial;
  const mat = base.clone();
  const orig = originalMaterials.get(mesh.uuid);

  // Share animated uniforms so sliders / time keep working on every clone.
  mat.uniforms.uTime = base.uniforms.uTime;
  mat.uniforms.uIntensity = base.uniforms.uIntensity;
  if (base.uniforms.uSunDir) mat.uniforms.uSunDir = base.uniforms.uSunDir;

  const baseColor = orig && orig.color ? orig.color : new THREE.Color(0xffffff);
  if (mode === 'fresnel') {
    mat.uniforms.uBaseColor.value.copy(baseColor);
    mat.uniforms.uShadowColor.value.copy(baseColor).multiplyScalar(0.62);
    mat.uniforms.uRimColor.value.setHex(0x8fe9ff);
    mat.uniforms.uAccentColor.value.setHex(0xc4b5fd);
  } else {
    mat.uniforms.uFill.value
      .copy(baseColor)
      .multiplyScalar(0.55)
      .add(new THREE.Color(0x25306b));
    mat.uniforms.uPrimary.value.setHex(0x8b9cff);
    mat.uniforms.uHighlight.value.setHex(0x9bf4ff);
  }

  if (orig && orig.transparent) {
    mat.transparent = true;
    mat.opacity = orig.opacity ?? 1;
  }

  perMeshShaderCache.set(key, mat);
  return mat;
}

function applyShaderMode(mode) {
  if (!pavilionRoot) return;
  pavilionRoot.traverse((child) => {
    if (!child.isMesh) return;
    if (mode === 'pbr') {
      child.material = originalMaterials.get(child.uuid);
    } else if (mode === 'fresnel') {
      child.material = getShaderForMesh('fresnel', child);
    } else if (mode === 'blueprint') {
      child.material = getShaderForMesh('blueprint', child);
    }
  });
}

shaderButtons.forEach((btn) => {
  btn.addEventListener('click', () => {
    shaderButtons.forEach((b) => b.classList.remove('active'));
    btn.classList.add('active');
    applyShaderMode(btn.dataset.shader);
  });
});

// Shader intensity is fixed at 0.75 (only the toon look is exposed).
fresnelMaterial.uniforms.uIntensity.value = 0.75;
blueprintMaterial.uniforms.uIntensity.value = 0.75;

// --- Camera Presets ---
function setCameraPreset(preset) {
  const r = Math.max(modelRadius, 8);
  controls.target.copy(modelCenter);

  if (preset === 'iso') {
    camera.position.set(modelCenter.x + r * 1.15, modelCenter.y + r * 0.8, modelCenter.z + r * 1.35);
  } else if (preset === 'front') {
    camera.position.set(modelCenter.x, modelCenter.y + r * 0.35, modelCenter.z + r * 1.7);
  } else if (preset === 'top') {
    camera.position.set(modelCenter.x, modelCenter.y + r * 1.9, modelCenter.z + 0.01);
  } else if (preset === 'detail') {
    camera.position.set(modelCenter.x + r * 0.55, modelCenter.y + r * 0.25, modelCenter.z + r * 0.85);
  }
  controls.update();
}

camButtons.forEach((btn) => {
  btn.addEventListener('click', () => setCameraPreset(btn.dataset.cam));
});

resetCamBtn.addEventListener('click', () => setCameraPreset('iso'));

// --- Resize Handler ---
window.addEventListener('resize', () => {
  camera.aspect = container.clientWidth / container.clientHeight;
  camera.updateProjectionMatrix();
  renderer.setSize(container.clientWidth, container.clientHeight);
  composer.setSize(container.clientWidth, container.clientHeight);
  bloomPass.resolution.set(container.clientWidth, container.clientHeight);
});

// --- Render Loop ---
const clock = new THREE.Clock();
let renderLoopActive = true;
const moveVec = new THREE.Vector3();
const forwardVec = new THREE.Vector3();
const rightVec = new THREE.Vector3();

const raycaster = new THREE.Raycaster();
const rayOrigin = new THREE.Vector3();
const rayDir = new THREE.Vector3();
const plazaPoint = new THREE.Vector2();
const COLLISION_DIST = 0.28;
// Highest ledge/step the character can smoothly climb onto. Keep this small
// (a single stair tread) so the character cannot scale walls/planters.
const STEP_UP = 0.5;

function rayHitsBuilding(originX, originY, originZ, dx, dz) {
  rayDir.set(dx, 0, dz).normalize();
  raycaster.far = COLLISION_DIST;
  rayOrigin.set(originX, originY, originZ);
  raycaster.set(rayOrigin, rayDir);
  return raycaster.intersectObjects(pavilionMeshes, false).length > 0;
}

function collidesWithBuilding(x, z, dx, dz) {
  plazaPoint.set(x, z);
  if (!plazaBounds.containsPoint(plazaPoint)) {
    return true;
  }
  if (pavilionMeshes.length === 0) return false;

  const baseY = characterGroup.position.y;
  // Probe near the character's shins. If nothing is there, the way is clear.
  if (!rayHitsBuilding(x - dx, baseY + 0.35, z - dz, dx, dz)) {
    return false;
  }
  // Something is in the way. Probe again above the tallest climbable step:
  // a low stair riser/curb ends below this line (so we can step over it),
  // while a real wall still blocks it.
  return rayHitsBuilding(x - dx, baseY + STEP_UP + 0.15, z - dz, dx, dz);
}

// Invisible guard around the walkable world. It is built from the three
// island discs plus the two bridge corridors, so the character can never
// step into the void and there are no seams between a bridge and an island.
const WALK_DISCS = [
  { x: SPAWN_CENTER_X, z: SPAWN_CENTER_Z, r: 6.95 },
  { x: 0, z: ACADEMY_CENTER_Z, r: 6.95 },
  { x: EXPLORE_CENTER_X, z: 0, r: 6.95 },
  { x: SPA_CENTER_X, z: 0, r: 6.95 },
  { x: 0, z: HUB_CENTER_Z, r: 6.95 },
];
const WALK_CORRIDORS = [
  { x0: -1.45, x1: 1.45, z0: ACADEMY_CENTER_Z, z1: SPAWN_CENTER_Z },
  { x0: 0, x1: EXPLORE_CENTER_X, z0: -1.45, z1: 1.45 },
  { x0: SPA_CENTER_X, x1: 0, z0: -1.45, z1: 1.45 },
  { x0: -1.45, x1: 1.45, z0: SPAWN_CENTER_Z, z1: HUB_CENTER_Z },
];

function hasSupportAt(x, z) {
  for (const d of WALK_DISCS) {
    const dx = x - d.x;
    const dz = z - d.z;
    if (dx * dx + dz * dz <= d.r * d.r) return true;
  }
  for (const c of WALK_CORRIDORS) {
    if (x >= c.x0 && x <= c.x1 && z >= c.z0 && z <= c.z1) return true;
  }
  return false;
}

function moveWithCollision(dx, dz) {
  const curX = characterGroup.position.x;
  const curZ = characterGroup.position.z;

  let nextX = curX;
  let nextZ = curZ;

  if (
    dx !== 0 &&
    !collidesWithBuilding(curX + dx, curZ, dx, 0) &&
    hasSupportAt(curX + dx, curZ)
  ) {
    nextX = curX + dx;
  }
  if (
    dz !== 0 &&
    !collidesWithBuilding(nextX, curZ + dz, 0, dz) &&
    hasSupportAt(nextX, curZ + dz)
  ) {
    nextZ = curZ + dz;
  }

  characterGroup.position.x = nextX;
  characterGroup.position.z = nextZ;
}

const downRayOrigin = new THREE.Vector3();
const downDir = new THREE.Vector3(0, -1, 0);

function getGroundHeight(x, z, currentY) {
  if (pavilionMeshes.length === 0) return 0;
  // Start just above the tallest step we can climb so a raised stair tread is
  // found from above, while tall walls (whose top is well above this) are not.
  downRayOrigin.set(x, currentY + STEP_UP + 0.05, z);
  raycaster.far = 3.0;
  raycaster.set(downRayOrigin, downDir);
  const hits = raycaster.intersectObjects(pavilionMeshes, false);
  if (hits.length > 0) {
    return hits[0].point.y;
  }
  // No floor found: stay at deck level rather than sinking into the void.
  return pavilionFloorY || 0;
}

function updateCharacterMovement(dt) {
  // Safety net: if the avatar somehow falls off the floating world, put it
  // back on the spawn plaza instead of plummeting forever.
  if (characterGroup.position.y < -8) {
    characterGroup.position.copy(spawnPoint);
    velocityY = 0;
    isGrounded = true;
    spawnDream?.playArrival();
  }

  const groundY = getGroundHeight(
    characterGroup.position.x,
    characterGroup.position.z,
    characterGroup.position.y
  );

  // Vertical jump & gravity physics
  if (!isGrounded || characterGroup.position.y > groundY) {
    velocityY += GRAVITY * dt;
    characterGroup.position.y += velocityY * dt;
    if (characterGroup.position.y <= groundY) {
      characterGroup.position.y = groundY;
      velocityY = 0;
      isGrounded = true;
    }
  } else {
    // Snap smoothly to stairs / raised plaza
    characterGroup.position.y = groundY;
  }

  const speed = keys.shift || keys.q ? 5.0 : 2.5;
  const moveZ = (keys.w ? 1 : 0) - (keys.s ? 1 : 0);
  const moveX = (keys.d ? 1 : 0) - (keys.a ? 1 : 0);

  if (moveZ !== 0 || moveX !== 0) {
    camera.getWorldDirection(forwardVec);
    forwardVec.y = 0;
    forwardVec.normalize();
    rightVec.crossVectors(forwardVec, camera.up).normalize();

    moveVec
      .set(0, 0, 0)
      .addScaledVector(forwardVec, moveZ)
      .addScaledVector(rightVec, moveX)
      .normalize()
      .multiplyScalar(speed * dt);

    const prevX = characterGroup.position.x;
    const prevZ = characterGroup.position.z;
    moveWithCollision(moveVec.x, moveVec.z);
    const actualDx = characterGroup.position.x - prevX;
    const actualDz = characterGroup.position.z - prevZ;

    if (exploreMode === 'top') {
      // Shift camera with character so OrbitControls stays centered on character
      camera.position.x += actualDx;
      camera.position.z += actualDz;
      // Smoothly rotate character toward movement direction
      const targetAngle = Math.atan2(moveVec.x, moveVec.z);
      let diff = targetAngle - characterGroup.rotation.y;
      while (diff > Math.PI) diff -= Math.PI * 2;
      while (diff < -Math.PI) diff += Math.PI * 2;
      characterGroup.rotation.y += diff * 0.22;
    }
  }

  if (exploreMode === 'fps') {
    camera.position.set(
      characterGroup.position.x,
      characterGroup.position.y + EYE_HEIGHT,
      characterGroup.position.z
    );
  } else if (exploreMode === 'top') {
    controls.target.set(
      characterGroup.position.x,
      characterGroup.position.y + 0.4,
      characterGroup.position.z
    );
  }
}

function getCharacterMotion() {
  if (exploreMode !== 'fps' && exploreMode !== 'top') return 'idle';
  if (!isGrounded) return 'jump';
  const moving = keys.w || keys.a || keys.s || keys.d;
  if (!moving) return 'idle';
  return keys.shift || keys.q ? 'run' : 'walk';
}

function updateCharacterPresentation(dt) {
  if (!charModel) return;
  const motion = getCharacterMotion();

  if (charHasClips) {
    playCharAnimation(motion);
  } else {
    applyProceduralCharacterPose(dt, motion);
  }
}


// Optional inspection hook (open the page with ?debug to use it).
if (new URLSearchParams(window.location.search).has('debug')) {
  window.__TES3D__ = {
    THREE,
    scene,
    camera,
    renderer,
    controls,
    composer,
    bloomPass,
    gradePass,
    characterGroup,
    charRig,
    poseBone,
    keys,
    get exploreMode() { return exploreMode; },
    get charModel() { return charModel; },
    get motion() { return getCharacterMotion(); },
    get pavilionRoot() { return pavilionRoot; },
    get pavilionMeshes() { return pavilionMeshes; },
    get modelCenter() { return modelCenter; },
    get modelRadius() { return modelRadius; },
    get plazaBounds() { return plazaBounds; },
    get academyEntrance() { return academyEntrance; },
    get lampLights() { return lampLights; },
    get modalScreens() { return modalScreens; },
    get octopusNPC() { return octopusNPC; },
    get multiplayer() { return multiplayer; },
  };
}

const modalPickRay = new THREE.Raycaster();
const modalPickNdc = new THREE.Vector2();

function pickModalScreen(e) {
  if (!modalScreens.length) return false;
  const rect = renderer.domElement.getBoundingClientRect();
  modalPickNdc.set(
    ((e.clientX - rect.left) / rect.width) * 2 - 1,
    -((e.clientY - rect.top) / rect.height) * 2 + 1
  );
  modalPickRay.setFromCamera(modalPickNdc, camera);
  return modalPickRay.intersectObjects(modalScreens, false).length > 0;
}

// Screens are used via the proximity "Press T" prompt, so the cursor no longer
// changes over them and clicking a screen no longer opens the modal.
const modalFrame = createModalFrame({
  trigger: renderer.domElement,
  // Screens now open with the proximity "Press T" prompt, so cursor clicks no
  // longer open the fantasy modal. The T key calls modalFrame.open() directly.
  canOpen: () => false,
  isScreenHit: pickModalScreen,
});

/* ---------------------------------------------------------------------------
   Plotos campus portals — bridge to the React host.
   Clicking a main building (or the fallback portal dialog) posts a message to
   the parent app, which opens the real product route and can resume the last
   reached assessment step. Standalone (no iframe) navigates directly.
   ------------------------------------------------------------------------- */
const PORTAL_INFO = {
  academy: {
    label: 'Workspace',
    route: '/account',
    copy: 'Open your workspace: saved roles, assessment progress, and the next useful step in one place.',
  },
  explore: {
    label: 'Explore Pavilion',
    route: '/explore',
    copy: 'Browse career deep dives, compare role families, and see what the market asks for before you commit.',
  },
  hub: {
    label: 'Plotos Hub',
    route: '/upload',
    copy: 'Run the evidence-based skill assessment, compare real postings, inspect gaps, and build a focused roadmap.',
  },
  sharewall: {
    label: 'Share Wall',
    route: '/sharewall',
    copy: 'Post your profile to the Plotos wall and browse other builders — name, headline, university, skills, links and achievements.',
  },
};

const worldBridgeState = {
  lastStep: 0,
  resumePath: '/upload',
  resumeLabel: 'Start at Step 1 · Upload CV',
};

function notifyHost(type, payload = {}) {
  if (window.parent === window) return;
  const message = { type, ...payload };
  try {
    window.parent.postMessage(message, window.location.origin);
  } catch {
    window.parent.postMessage(message, '*');
  }
}

const portalOverlay = document.createElement('div');
portalOverlay.className = 'portal-overlay';
portalOverlay.setAttribute('aria-hidden', 'true');
portalOverlay.innerHTML = `
  <div class="portal-backdrop" data-portal-close></div>
  <section class="portal-card" role="dialog" aria-modal="true" aria-labelledby="portal-title">
    <button type="button" class="portal-close" data-portal-close aria-label="Close building dialog">
      <span aria-hidden="true">&times;</span>
    </button>
    <span class="portal-kicker">PLOTOS CAMPUS PORTAL</span>
    <h2 id="portal-title">Workspace</h2>
    <p id="portal-copy"></p>
    <div class="portal-meta">
      <span>Destination</span>
      <strong id="portal-route">/upload</strong>
    </div>
    <div class="portal-actions">
      <button type="button" class="portal-enter" id="portal-enter">Enter building <span aria-hidden="true">&rarr;</span></button>
      <button type="button" class="portal-cancel" data-portal-close>Not now</button>
    </div>
  </section>
`;
document.body.appendChild(portalOverlay);

const portalTitleEl = portalOverlay.querySelector('#portal-title');
const portalCopyEl = portalOverlay.querySelector('#portal-copy');
const portalRouteEl = portalOverlay.querySelector('#portal-route');
const portalEnterEl = portalOverlay.querySelector('#portal-enter');
const portalCloseEl = portalOverlay.querySelector('.portal-close');
let activePortal = null;

function destinationFor(key) {
  if (key === 'hub') return worldBridgeState.resumePath || '/upload';
  return PORTAL_INFO[key]?.route || '/upload';
}

function refreshPortalCopy() {
  if (!activePortal) return;
  const info = PORTAL_INFO[activePortal];
  portalTitleEl.textContent = info.label;
  portalCopyEl.textContent = info.copy;
  portalRouteEl.textContent = destinationFor(activePortal);
  if (activePortal === 'hub') {
    portalEnterEl.innerHTML = `${worldBridgeState.resumeLabel} <span aria-hidden="true">&rarr;</span>`;
  } else {
    portalEnterEl.innerHTML = `Enter ${info.label} <span aria-hidden="true">&rarr;</span>`;
  }
}

function openPortal(key) {
  if (!PORTAL_INFO[key]) return;
  activePortal = key;
  refreshPortalCopy();
  portalOverlay.classList.add('is-open');
  portalOverlay.setAttribute('aria-hidden', 'false');
  if (document.pointerLockElement) document.exitPointerLock?.();
  portalCloseEl.focus({ preventScroll: true });
}

function closePortal() {
  if (!activePortal) return;
  portalOverlay.classList.remove('is-open');
  portalOverlay.setAttribute('aria-hidden', 'true');
  activePortal = null;
}

function enterPortal() {
  if (!activePortal) return;
  const key = activePortal;
  const destination = destinationFor(key);
  notifyHost('plotos:enter-portal', { portal: key });
  closePortal();
  // Standalone mode (served outside the React app) navigates directly.
  if (window.parent === window) window.location.assign(destination);
}

portalOverlay.querySelectorAll('[data-portal-close]').forEach((el) => {
  el.addEventListener('click', closePortal);
});
portalEnterEl.addEventListener('click', enterPortal);
window.addEventListener('keydown', (e) => {
  if (e.key !== 'Escape' || !activePortal) return;
  e.preventDefault();
  closePortal();
});

// Click (not drag) on a tagged building or screen opens its page. Ground,
// floors and bridges are inert. Picking the nearest mesh in the whole pavilion
// stops a click that lands on a bridge from tunnelling through and opening the
// building behind it.
const worldPickRay = new THREE.Raycaster();
const worldPickNdc = new THREE.Vector2();
let portalPointerDown = null;

function pickWorldAt(event) {
  if (!pavilionMeshes.length && !walkPickMeshes.length) return null;
  const rect = renderer.domElement.getBoundingClientRect();
  worldPickNdc.set(
    ((event.clientX - rect.left) / rect.width) * 2 - 1,
    -((event.clientY - rect.top) / rect.height) * 2 + 1
  );
  worldPickRay.setFromCamera(worldPickNdc, camera);

  // One contest across buildings, bridges and hologram screens, so the
  // nearest surface wins no matter how far the camera is. A screen keeps the
  // building clickable from a distance (it covers most of the facade).
  let nearest = null;
  // Anything clicked at deck height is ground, whatever mesh owns it: this is
  // the hard guarantee that a floor click walks instead of opening a page.
  const groundCeiling = DECK_Y + 0.55;
  const consider = (hit, kind, portal) => {
    if (!hit || (nearest && hit.distance >= nearest.distance)) return;
    if (kind !== 'screen' && hit.point.y <= groundCeiling) {
      kind = 'walk';
      portal = null;
    }
    nearest = { distance: hit.distance, kind, portal, point: hit.point };
  };
  for (const hit of worldPickRay.intersectObjects(pavilionMeshes, false)) {
    if (nearest && hit.distance >= nearest.distance) break;
    let node = hit.object;
    let portal = null;
    let screen = null;
    while (node) {
      if (node.userData?.screenPortal) screen = node.userData.screenPortal;
      if (node.userData?.plotosPortal) portal = node.userData.plotosPortal;
      node = node.parent;
    }
    if (screen) consider(hit, 'screen', screen);
    else if (portal) consider(hit, 'portal', portal);
    else consider(hit, 'walk', null);
  }
  for (const hit of walkPickMeshes.length
    ? worldPickRay.intersectObjects(walkPickMeshes, false)
    : []) {
    consider(hit, 'walk', null);
  }
  if (!nearest) return null;
  return nearest;
}

renderer.domElement.addEventListener('pointerdown', (event) => {
  portalPointerDown = { x: event.clientX, y: event.clientY };
});

// Which real Plotos page each building shows inside the fantasy modal.
const PORTAL_PAGE = {
  academy: () => '/account',
  explore: () => '/explore',
  hub: () => worldBridgeState.resumePath || '/upload',
  sharewall: () => '/sharewall',
};

function pageForPortal(key) {
  return (PORTAL_PAGE[key] || (() => '/'))();
}

function requestPortal(key) {
  if (!PORTAL_INFO[key]) return;
  // Inside the React app, open the building's real page in the modal.
  if (window.parent !== window) {
    modalFrame.open(pageForPortal(key));
    return;
  }
  openPortal(key);
}

function placeAvatar(x, z) {
  // Drop onto the real surface at the destination.
  let groundY = getGroundHeight(x, z, DECK_Y + 1.0);
  if (!(groundY > 1.0)) groundY = DECK_Y;
  characterGroup.position.set(x, groundY + 0.01, z);
  velocityY = 0;
  isGrounded = true;
}

renderer.domElement.addEventListener('click', (event) => {
  if (exploreMode === 'fps' || activePortal) return;
  if (portalPointerDown) {
    const moved = Math.hypot(event.clientX - portalPointerDown.x, event.clientY - portalPointerDown.y);
    if (moved > 8) return; // orbit drag, not a click
  }
  // Only a building or a screen reacts to a click. Ground, floors and bridges
  // are inert: the click stays in the scene and never moves the avatar.
  const pick = pickWorldAt(event);
  if (!pick || pick.kind === 'walk') return;
  requestPortal(pick.portal);
});

renderer.domElement.addEventListener('pointermove', (event) => {
  if (exploreMode === 'fps' || activePortal) return;
  // Buildings and screens get a pointer cursor, from any distance.
  const pick = pickWorldAt(event);
  renderer.domElement.style.cursor =
    pick && (pick.kind === 'portal' || pick.kind === 'screen') ? 'pointer' : '';
});

// Host -> world bridge.
window.addEventListener('message', (event) => {
  if (event.origin !== window.location.origin) return;
  const data = event.data;
  if (!data || typeof data !== 'object') return;

  if (data.type === 'plotos:state' && data.state) {
    const state = data.state;
    worldBridgeState.lastStep = Number(state.lastStep) || 0;
    worldBridgeState.resumePath = String(state.resumePath || '/upload');
    worldBridgeState.resumeLabel = String(state.resumeLabel || 'Start at Step 1 · Upload CV');
    refreshPortalCopy();
    return;
  }

  if (data.type === 'plotos:inbox' && Array.isArray(data.items)) {
    setInboxItems(data.items);
    return;
  }

  if (data.type === 'plotos:teleport' && typeof data.portal === 'string') {
    if (TELEPORT_SPOTS[data.portal]) teleportTo(data.portal);
    return;
  }

  if (data.type === 'plotos:open-portal' && PORTAL_INFO[data.portal]) {
    openPortal(data.portal);
  }
});

// Announce readiness even if this script is loaded outside the host app; the
// host ignores the message, while an embedded page transitions out of loading.
notifyHost('plotos:ready', { portals: ['academy', 'explore', 'hub', 'sharewall'] });

/* ---------------------------------------------------------------------------
   Proximity screens — when the avatar walks up to a holo screen, a "Press T"
   hint pops up and the T key opens the fantasy modal. No more cursor clicking
   on the screen itself.
   --------------------------------------------------------------------------- */
const SCREEN_INTERACT_RADIUS = 5.5; // world units around a holo screen
const _screenBox = new THREE.Box3();
let nearScreen = false;
let screenAnchors = [];
let screenAnchorCount = -1;
const screenHintText = document.querySelector('.screen-hint-text');

// Buildings use the same T interaction, so the prompt explains which action the
// key will take (screen vs. portal) before the visitor presses it.
const PORTAL_INTERACT_RADIUS = 2.5;
const _portalBox = new THREE.Box3();
const _portalPoint = new THREE.Vector3();
let nearPortal = null;
let hintMode = null;

// Cache each screen's world-space centre once (the meshes are static after the
// world loads). Uses the bounding box centre so big wall panels anchor to the
// visible screen rather than an arbitrary mesh origin.
function refreshScreenAnchors() {
  if (screenAnchorCount === modalScreens.length) return;
  screenAnchorCount = modalScreens.length;
  screenAnchors = modalScreens.map((mesh) => {
    _screenBox.setFromObject(mesh);
    if (_screenBox.isEmpty()) {
      return mesh.getWorldPosition(new THREE.Vector3());
    }
    return _screenBox.getCenter(new THREE.Vector3());
  });
}

let nearestScreenPortal = null;

function distanceToNearestScreen() {
  nearestScreenPortal = null;
  if (!modalScreens.length) return Infinity;
  refreshScreenAnchors();
  let best = Infinity;
  const cx = characterGroup.position.x;
  const cy = characterGroup.position.y + EYE_HEIGHT;
  const cz = characterGroup.position.z;
  for (let i = 0; i < screenAnchors.length; i++) {
    const p = screenAnchors[i];
    const dx = p.x - cx;
    const dz = p.z - cz;
    const dy = (p.y - cy) * 0.5;
    const dist = Math.sqrt(dx * dx + dz * dz + dy * dy);
    if (dist < best) {
      best = dist;
      nearestScreenPortal = modalScreens[i].userData.screenPortal || null;
    }
  }
  return best;
}

function distanceToNearestPortal() {
  let best = Infinity;
  let key = null;
  _portalPoint.set(
    characterGroup.position.x,
    characterGroup.position.y + EYE_HEIGHT,
    characterGroup.position.z
  );
  Object.entries(portalBuildingRoots).forEach(([portalKey, root]) => {
    if (!root) return;
    _portalBox.setFromObject(root);
    const dist = _portalBox.distanceToPoint(_portalPoint);
    if (dist < best) {
      best = dist;
      key = portalKey;
    }
  });
  return { key, distance: best };
}

function updateScreenHint() {
  // Works in every explore mode so the prompt follows the avatar on foot.
  const modalOpen =
    !!document.querySelector('.modal-overlay.is-open') ||
    anyNpcDialogOpen() ||
    !!(isTeleportOpen());
  const screenDist = distanceToNearestScreen();
  nearScreen = screenDist <= SCREEN_INTERACT_RADIUS;

  const portalHit = distanceToNearestPortal();
  // The Share Wall floats above the clouds, so let visitors use it from the
  // plaza edge instead of having to stand directly under it.
  const interactRadius = portalHit.key === 'sharewall' ? 7.5 : PORTAL_INTERACT_RADIUS;
  nearPortal = portalHit.distance <= interactRadius ? portalHit.key : null;
  const insideBuilding = portalHit.distance <= 0.01;

  // Outside/at an entrance, T enters the building. Once inside, a nearby holo
  // screen takes priority so the same key can use it.
  const nextMode = modalOpen || activePortal
    ? null
    : nearPortal && (!insideBuilding || !nearScreen)
      ? nearPortal
      : nearScreen
        ? 'screen'
        : nearPortal;
  const shouldShow = Boolean(nextMode);
  if (nextMode === hintMode) return;
  hintMode = nextMode;

  if (!screenHint) return;
  if (shouldShow) {
    if (screenHintText) {
      screenHintText.textContent = nextMode === 'screen'
        ? 'Use screen'
        : `Enter ${PORTAL_INFO[nextMode].label}`;
    }
    screenHint.classList.remove('hidden');
    // Force a reflow so the transition animates every time it appears.
    void screenHint.offsetWidth;
    screenHint.classList.add('is-visible');
  } else {
    screenHint.classList.remove('is-visible');
    // Keep it in the DOM until the fade finishes, then hide fully.
    window.setTimeout(() => {
      if (!hintMode) screenHint.classList.add('hidden');
    }, 240);
  }
}

window.addEventListener('keydown', (e) => {
  if (e.key !== 't' && e.key !== 'T') return;
  if (isTypingTarget(e.target)) return;
  if (document.querySelector('.modal-overlay.is-open') || activePortal) return;
  if (npcDialog && npcDialog.isOpen()) return;
  if (isTeleportOpen()) return;
  if (!hintMode) return;
  e.preventDefault();
  const avatar = characterGroup.position;
  workspaceVFX?.burst({ x: avatar.x, y: avatar.y + 0.8, z: avatar.z });
  if (hintMode === 'screen') modalFrame.open(pageForPortal(nearestScreenPortal));
  else requestPortal(hintMode);
});

// Expose the proximity helpers for debugging (?debug).
if (new URLSearchParams(window.location.search).has('debug')) {
  window.__TES3D_SCREEN_HINT__ = {
    get near() { return nearScreen; },
    get nearPortal() { return nearPortal; },
    distance: distanceToNearestScreen,
    portalDistance: () => distanceToNearestPortal().distance,
    open: () => modalFrame.open(),
    openPortal: (key) => requestPortal(key),
  };
}

/* ---------------------------------------------------------------------------
   NPC guide — walk near an Otty, a "P" hint appears, press P to open the
   branching dialogue. Two Ottys share this logic: the spawn navigator and the
   Hub concierge. The dialogue itself is static (no LLM).
   --------------------------------------------------------------------------- */
const NPC_INTERACT_RADIUS = 3.0;
let npcHintVisible = false;
let nearNpc = null; // { key, npc, dialog } of the closest Otty, or null

function anyNpcDialogOpen() {
  return Boolean(
    (npcDialog && npcDialog.isOpen()) ||
    (hubNpcDialog && hubNpcDialog.isOpen()) ||
    (miraDialog && miraDialog.isOpen()),
  );
}

function npcEntries() {
  const list = [];
  if (octopusNPC && npcDialog) list.push({ key: 'spawn', npc: octopusNPC, dialog: npcDialog });
  if (hubOctopusNPC && hubNpcDialog) list.push({ key: 'hub', npc: hubOctopusNPC, dialog: hubNpcDialog });
  if (miraFocus && miraDialog) list.push({ key: 'workspace', npc: { group: miraFocus }, dialog: miraDialog });
  return list;
}

function distanceToNpc() {
  if (!octopusNPC) return Infinity;
  const p = octopusNPC.group.position;
  const dx = p.x - characterGroup.position.x;
  const dz = p.z - characterGroup.position.z;
  return Math.hypot(dx, dz);
}

function nearestNpc() {
  let best = null;
  let bestDist = NPC_INTERACT_RADIUS;
  for (const entry of npcEntries()) {
    const p = entry.npc.group.position;
    const dist = Math.hypot(p.x - characterGroup.position.x, p.z - characterGroup.position.z);
    if (dist <= bestDist) {
      bestDist = dist;
      best = entry;
    }
  }
  return best;
}

// Spawn tutorial: show the run hint, then let it fade away on its own.
let runHintTimer = 0;
let runHintHideTimer = 0;

function showRunHint() {
  if (!runHint) return;
  window.clearTimeout(runHintTimer);
  window.clearTimeout(runHintHideTimer);
  runHint.classList.remove('hidden');
  void runHint.offsetWidth;
  runHint.classList.add('is-visible');
  runHintTimer = window.setTimeout(() => {
    runHint.classList.remove('is-visible');
    runHintHideTimer = window.setTimeout(() => {
      runHint.classList.add('hidden');
    }, 1700);
  }, 6000);
}

const npcHintText = npcHint?.querySelector('.screen-hint-text') || null;

function updateNpcHint() {
  const modalOpen = !!document.querySelector('.modal-overlay.is-open');
  const dialogOpen = anyNpcDialogOpen();
  nearNpc = dialogOpen ? null : nearestNpc();

  const shouldShow = Boolean(nearNpc) && !modalOpen && !dialogOpen && !(isTeleportOpen());
  if (shouldShow) {
    if (npcHintText) {
      const hintCopy = {
        hub: 'Talk to Otty · Hub guide',
        workspace: 'Talk to Mira · Workspace guide',
      };
      npcHintText.textContent = hintCopy[nearNpc.key] || 'Talk to Otty';
    }
    npcHint?.classList.toggle('screen-hint--hub', nearNpc?.key === 'hub');
    npcHint?.classList.toggle('screen-hint--mira', nearNpc?.key === 'workspace');
  }
  if (shouldShow === npcHintVisible) return;
  npcHintVisible = shouldShow;

  if (!npcHint) return;
  if (shouldShow) {
    npcHint.classList.remove('hidden');
    void npcHint.offsetWidth;
    npcHint.classList.add('is-visible');
  } else {
    npcHint.classList.remove('is-visible');
    window.setTimeout(() => {
      if (!npcHintVisible) npcHint.classList.add('hidden');
    }, 240);
  }
}

function openNpcDialog() {
  if (!nearNpc || !nearNpc.dialog) return;
  if (document.pointerLockElement) document.exitPointerLock?.();
  nearNpc.dialog.open();
  nearNpc.npc.triggerBounce?.(1.1);
  const p = nearNpc.npc.group.position;
  workspaceVFX?.burst({ x: p.x, y: DECK_Y + 1.4, z: p.z });
}

window.addEventListener('keydown', (e) => {
  if (e.key !== 'p' && e.key !== 'P') return;
  if (isTypingTarget(e.target)) return;
  if (document.querySelector('.modal-overlay.is-open')) return;
  if (anyNpcDialogOpen()) return;
  if (isTeleportOpen()) return;
  if (!nearNpc) return;
  e.preventDefault();
  openNpcDialog();
});

// Expose the NPC helpers for debugging (?debug).
if (new URLSearchParams(window.location.search).has('debug')) {
  window.__TES3D_NPC_HINT__ = {
    get near() { return Boolean(nearNpc); },
    get nearKey() { return nearNpc?.key ?? null; },
    distance: distanceToNpc,
    open: openNpcDialog,
    dialog: () => npcDialog,
    hubDialog: () => hubNpcDialog,
    miraDialog: () => miraDialog,
    mira: () => miraFocus,
  };
}

/* ---------------------------------------------------------------------------
   Chat — press Enter to open the composer, Enter again to send.
   A speech bubble pops above the avatar's head and fades after 5 seconds.
   ------------------------------------------------------------------------- */
/* ---------------------------------------------------------------------------
   Messages — per-browser inbox for background jobs. The host app owns the run
   ids and polls them; this panel only renders what it is given and teleports
   the visitor back to the right building when they open a ready item.
   --------------------------------------------------------------------------- */
const messagesPanel = document.getElementById('messages-panel');
const messagesList = document.getElementById('messages-list');
const messagesEmpty = document.getElementById('messages-empty');
const messagesCount = document.getElementById('messages-count');
const messagesBadge = document.getElementById('messages-badge');
const messagesToggle = document.getElementById('btn-messages');
const messagesClose = document.getElementById('messages-close');
let messagesOpen = false;

function inboxStatusLabel(item) {
  if (item.status === 'ready') return 'Ready';
  if (item.status === 'failed') return 'Failed';
  return 'Running · you can leave this open';
}

function inboxAge(createdAt) {
  const minutes = Math.max(0, Math.round((Date.now() - Number(createdAt || 0)) / 60000));
  if (minutes < 1) return 'just now';
  if (minutes === 1) return '1 min ago';
  if (minutes < 60) return `${minutes} min ago`;
  const hours = Math.round(minutes / 60);
  return hours === 1 ? '1 hr ago' : `${hours} hrs ago`;
}

function inboxKindIcon(kind) {
  if (kind === 'explore') return '🧭';
  if (kind === 'roadmap') return '🗺️';
  return '💼';
}

function renderInbox() {
  const readyUnread = inboxItems.filter((item) => item.status === 'ready' && !item.read);
  const running = inboxItems.filter((item) => item.status === 'running');

  if (messagesBadge) {
    messagesBadge.hidden = readyUnread.length === 0 && running.length === 0;
    messagesBadge.textContent = readyUnread.length > 0 ? String(readyUnread.length) : '•';
    messagesBadge.classList.toggle('is-ready', readyUnread.length > 0);
    messagesBadge.classList.toggle('is-busy', readyUnread.length === 0 && running.length > 0);
  }
  messagesToggle?.classList.toggle('has-update', readyUnread.length > 0);

  if (messagesCount) {
    if (readyUnread.length > 0) messagesCount.textContent = `${readyUnread.length} ready`;
    else if (running.length > 0) messagesCount.textContent = `${running.length} running`;
    else messagesCount.textContent = 'No updates yet';
  }

  if (!messagesList) return;
  messagesList.innerHTML = '';
  const ordered = [...inboxItems].sort((a, b) => {
    const rank = (s) => (s === 'ready' ? 0 : s === 'running' ? 1 : 2);
    return rank(a.status) - rank(b.status) || Number(b.createdAt) - Number(a.createdAt);
  });

  for (const item of ordered) {
    const li = document.createElement('li');
    li.className = `message-item message-item--${item.status}${item.read ? ' is-read' : ''}`;

    const icon = document.createElement('span');
    icon.className = 'message-item-icon';
    icon.setAttribute('aria-hidden', 'true');
    icon.textContent = inboxKindIcon(item.kind);

    const main = document.createElement('div');
    main.className = 'message-item-main';
    const title = document.createElement('p');
    title.className = 'message-item-title';
    title.textContent = item.title;
    const meta = document.createElement('p');
    meta.className = 'message-item-meta';
    meta.textContent = `${inboxStatusLabel(item)} · ${inboxAge(item.createdAt)}`;
    main.append(title, meta);

    li.append(icon, main);

    if (item.status === 'ready') {
      const action = document.createElement('button');
      action.type = 'button';
      action.className = 'message-action';
      action.textContent = 'Teleport';
      action.addEventListener('click', () => openInboxItem(item));
      li.appendChild(action);
    }

    messagesList.appendChild(li);
  }

  if (messagesEmpty) messagesEmpty.hidden = inboxItems.length > 0;
}

function openMessages() {
  if (!messagesPanel) return;
  messagesOpen = true;
  messagesPanel.hidden = false;
  requestAnimationFrame(() => messagesPanel.classList.add('is-open'));
  messagesToggle?.setAttribute('aria-expanded', 'true');
  messagesToggle?.classList.add('is-active');
}

function closeMessages() {
  if (!messagesPanel) return;
  messagesOpen = false;
  messagesPanel.classList.remove('is-open');
  messagesToggle?.setAttribute('aria-expanded', 'false');
  messagesToggle?.classList.remove('is-active');
  window.setTimeout(() => {
    if (!messagesOpen) messagesPanel.hidden = true;
  }, 220);
}

function openInboxItem(item) {
  if (!item) return;
  // Option B: teleport to the building, then let the visitor enter with T.
  const portal = item.portal === 'explore' ? 'explore' : 'hub';
  closeMessages();
  teleportTo(portal);
  notifyHost('plotos:inbox-read', { id: item.id });
  // Reflect the read state immediately; the host sends a fresh list too.
  inboxItems = inboxItems.map((entry) =>
    entry.id === item.id ? { ...entry, read: true } : entry,
  );
  renderInbox();
  if (portal === 'hub') hubOctopusNPC?.triggerBounce?.(1);
}

function announceInboxReady() {
  const ready = inboxItems.filter((item) => item.status === 'ready' && !item.read).length;
  if (ready > inboxReadySeen) {
    inboxReadySeen = ready;
    if (octopusNPC) {
      spawnChatBubble('Your results are ready — open Messages.', {
        name: 'Otty',
        anchor: () => octopusNPC.group.position,
      });
    }
  } else if (ready < inboxReadySeen) {
    inboxReadySeen = ready;
  }
}

function setInboxItems(next) {
  inboxItems = (Array.isArray(next) ? next : []).map((item) => ({
    id: String(item.id ?? ''),
    kind: String(item.kind ?? 'assessment'),
    title: String(item.title ?? 'Plotos update'),
    status: String(item.status ?? 'running'),
    createdAt: Number(item.createdAt) || Date.now(),
    portal: item.portal === 'explore' ? 'explore' : 'hub',
    read: Boolean(item.read),
  }));
  renderInbox();
  announceInboxReady();
}

messagesToggle?.addEventListener('click', () => {
  if (messagesOpen) closeMessages();
  else openMessages();
});
messagesClose?.addEventListener('click', closeMessages);
window.addEventListener('keydown', (e) => {
  if (e.key === 'Escape' && messagesOpen) {
    e.preventDefault();
    closeMessages();
  }
});
renderInbox();

const chatBubbleLayer = document.getElementById('chat-bubble-layer');
const chatComposer = document.getElementById('chat-composer');
const chatInput = document.getElementById('chat-input');
const chatBubbles = [];
const CHAT_BUBBLE_LIFE = 5000;
const CHAT_VIEWPORT_MARGIN = 8;
const chatHeadVec = new THREE.Vector3();

function isTypingTarget(el) {
  return !!el && (
    el.tagName === 'INPUT' ||
    el.tagName === 'TEXTAREA' ||
    el.tagName === 'SELECT' ||
    el.isContentEditable
  );
}

function chatComposerOpen() {
  return !!chatComposer && !chatComposer.classList.contains('hidden');
}

function showChatComposer() {
  if (!chatComposer || chatComposerOpen()) {
    if (chatInput) chatInput.focus();
    return;
  }
  chatComposer.classList.remove('hidden');
  // Next frame so the CSS transition (and focus) play nicely.
  requestAnimationFrame(() => {
    chatComposer.classList.add('is-active');
    if (chatInput) chatInput.focus();
  });
}

function hideChatComposer() {
  if (!chatComposer) return;
  chatComposer.classList.remove('is-active');
  chatComposer.classList.add('hidden');
  if (chatInput) {
    chatInput.value = '';
    chatInput.blur();
  }
}

function localPlayerName() {
  const q = new URLSearchParams(window.location.search).get('name');
  let name = q || localStorage.getItem('plotos:name');
  if (!name) {
    name = `Builder-${Math.random().toString(36).slice(2, 6).toUpperCase()}`;
    try { localStorage.setItem('plotos:name', name); } catch { /* private mode */ }
  }
  return name.trim().slice(0, 24) || 'Builder';
}

// Chat history column: the panel keeps every message, so a bubble that faded
// is still readable there. Both the Enter composer and the panel input land
// here, which keeps bubbles, history and the network in sync.
chatLog = createChatLog({
  getLocalName: () => localPlayerName(),
  onSend: (text) => sendLocalChat(text),
});

if (new URLSearchParams(window.location.search).has('debug')) {
  window.__TES3D_CHAT__ = chatLog;
}

function sendLocalChat(text) {
  const message = String(text ?? '').trim().slice(0, 200);
  if (!message) return;
  spawnChatBubble(message);
  chatLog?.add({ name: localPlayerName(), text: message, self: true, color: '#7055a8' });
  multiplayer?.sendChat(message);
}

function updateOnlineBadge(state) {
  const el = document.getElementById('mp-status');
  if (!el) return;
  const text = el.querySelector('#mp-status-text');
  const connected = !!state?.connected;
  el.hidden = !connected;
  el.classList.toggle('badge-positive', connected);
  el.classList.toggle('badge-neutral', !connected);
  if (text) text.textContent = `${(state?.count ?? 0) + 1} online`;
  el.title = connected ? 'Visitors sharing the campus right now' : 'Shared world offline';
}

function placeChatBubble(bubble) {
  const rect = renderer.domElement.getBoundingClientRect();
  const anchor = bubble.anchor ? bubble.anchor() : null;
  if (anchor) {
    // Remote visitor: float above their character's head.
    chatHeadVec.set(anchor.x, anchor.y + 1.5, anchor.z);
  } else {
    chatHeadVec.set(
      characterGroup.position.x,
      characterGroup.position.y + CHARACTER_HEIGHT + 0.55,
      characterGroup.position.z
    );
  }
  chatHeadVec.project(camera);

  // Bubbles live in screen space: hide them as soon as the head leaves the
  // viewport (or moves behind the camera) instead of letting them collapse
  // into a one-character-wide column at the edge of a small window.
  const offscreen =
    chatHeadVec.z > 1 ||
    Math.abs(chatHeadVec.x) > 1.02 ||
    Math.abs(chatHeadVec.y) > 1.02;
  if (offscreen) {
    bubble.el.style.visibility = 'hidden';
    return;
  }

  const rawX = rect.left + (chatHeadVec.x * 0.5 + 0.5) * rect.width;
  const rawY = rect.top + (-chatHeadVec.y * 0.5 + 0.5) * rect.height;

  // Keep the whole bubble inside the visible frame, with a small margin.
  const halfWidth = (bubble.el.offsetWidth || 0) / 2;
  const height = bubble.el.offsetHeight || 0;
  const minX = rect.left + halfWidth + CHAT_VIEWPORT_MARGIN;
  const maxX = rect.right - halfWidth - CHAT_VIEWPORT_MARGIN;
  const minY = rect.top + height + CHAT_VIEWPORT_MARGIN;
  const maxY = rect.bottom - CHAT_VIEWPORT_MARGIN;
  const x = maxX > minX ? Math.min(Math.max(rawX, minX), maxX) : rect.left + rect.width / 2;
  const y = maxY > minY ? Math.min(Math.max(rawY, minY), maxY) : rect.top + height + CHAT_VIEWPORT_MARGIN;

  bubble.el.style.left = `${x}px`;
  bubble.el.style.top = `${y}px`;
  bubble.el.style.visibility = 'visible';
}

function spawnChatBubble(text, opts = {}) {
  const el = document.createElement('div');
  el.className = 'chat-bubble';
  if (opts.name) {
    el.classList.add('chat-bubble--remote');
    const who = document.createElement('span');
    who.className = 'chat-bubble-name';
    who.textContent = opts.name;
    el.append(who, document.createTextNode(text));
  } else {
    el.textContent = text;
  }
  chatBubbleLayer.appendChild(el);
  const bubble = { el, born: performance.now(), leaving: false, anchor: opts.anchor || null };
  chatBubbles.push(bubble);
  placeChatBubble(bubble);
  requestAnimationFrame(() => el.classList.add('is-visible'));
}

function updateChatBubbles() {
  if (chatBubbles.length === 0) return;
  const now = performance.now();
  for (let i = chatBubbles.length - 1; i >= 0; i--) {
    const b = chatBubbles[i];
    const age = now - b.born;
    if (age >= CHAT_BUBBLE_LIFE) {
      if (!b.leaving) {
        b.leaving = true;
        b.el.classList.remove('is-visible');
      }
      if (age >= CHAT_BUBBLE_LIFE + 380) {
        b.el.remove();
        chatBubbles.splice(i, 1);
        continue;
      }
    }
    placeChatBubble(b);
  }
}

window.addEventListener('keydown', (e) => {
  if (e.key !== 'Enter') return;
  // The embedded website owns Enter while the modal is open.
  if (document.querySelector('.modal-overlay.is-open')) return;
  // Otty's dialogue owns the keyboard while it is open.
  if (anyNpcDialogOpen()) return;

  if (isTypingTarget(e.target)) {
    if (e.target !== chatInput) return;
    e.preventDefault();
    const text = chatInput.value.trim();
    if (!text) {
      hideChatComposer();
      return;
    }
    sendLocalChat(text);
    hideChatComposer();
    return;
  }

  e.preventDefault();
  showChatComposer();
});

window.addEventListener('keydown', (e) => {
  if (e.key !== 'Escape') return;
  if (chatLog?.isOpen()) {
    chatLog.close();
    return;
  }
  if (chatComposerOpen()) hideChatComposer();
});

// Sky quality watchdog: if frames start dropping, quietly step the celestial
// effects down a tier. It never steps back up, so it can't oscillate. Device
// pixel ratio is already capped per tier at startup.
let skyPerfLast = performance.now();
let skyPerfFrames = 0;
function stepDownSkyQuality() {
  const u = skyMaterial.uniforms;
  if (u.uQuality.value <= 0) return;
  u.uQuality.value = Math.max(0, u.uQuality.value - 1);
  u.uAuroraMove.value = u.uQuality.value > 0.5 ? 1 : 0;
  if (u.uQuality.value <= 0) composer.setPixelRatio(1);
}

function animate() {
  if (!renderLoopActive) return;
  requestAnimationFrame(animate);
  const dt = Math.min(clock.getDelta(), 0.05);
  const elapsed = clock.elapsedTime;

  // Measure real frame time over ~2.5s windows before downgrading.
  skyPerfFrames += 1;
  const now = performance.now();
  if (now - skyPerfLast >= 2500) {
    const fps = (skyPerfFrames * 1000) / (now - skyPerfLast);
    if (fps < 42) stepDownSkyQuality();
    skyPerfLast = now;
    skyPerfFrames = 0;
  }

  fresnelMaterial.uniforms.uTime.value = elapsed;
  blueprintMaterial.uniforms.uTime.value = elapsed;
  skyMaterial.uniforms.uTime.value = elapsed;
  particleMat.uniforms.uTime.value = elapsed;

  if (fountainWaterMat) fountainWaterMat.uniforms.uTime.value = elapsed;
  if (fountainDropsMat) fountainDropsMat.uniforms.uTime.value = elapsed;

  const baseGlow = isNightMode ? 2.8 : 1.0;
  centerGlowLight.intensity = baseGlow + Math.sin(elapsed * 2.0) * 0.55;

  if (artifactCube) {
    artifactCube.rotation.y += dt * 0.5;
    artifactCube.position.y = artifactCubeBaseY + Math.sin(elapsed * 1.2) * 0.12;
  }

  floatingFragments.forEach((f, i) => {
    f.obj.position.y = f.baseY + Math.sin(elapsed * 0.55 + f.phase) * 0.22;
    f.obj.rotation.y += dt * (i % 2 ? -0.06 : 0.06);
  });

  const npcTalking = anyNpcDialogOpen();
  const menuOpen = !!(isTeleportOpen());
  if (!npcTalking && !menuOpen && (exploreMode === 'fps' || exploreMode === 'top')) {
    updateCharacterMovement(dt);
  }

  updateCharacterPresentation(dt);
  updateScreenHint();
  updateNpcHint();
  updateChatBubbles();

  if (charMixer) {
    charMixer.update(dt);
  }

  if (exploreMode === 'top' || exploreMode === 'orbit') {
    controls.update();
  }

  // Magical VFX (particles, sparkles, portal, leaves, clouds, mist, ring).
  if (fantasyVFX) fantasyVFX.update(elapsed, dt);
  // Sky spa layer (water, waterfall splash, steam, motes, swaying plants).
  if (spaVFX) spaVFX.update(elapsed, dt);
  // Floating octopus companions (hover, tentacles, blink, personality).
  if (octopusNPC) octopusNPC.update(elapsed, dt);
  if (hubOctopusNPC) hubOctopusNPC.update(elapsed, dt);


  // Lightweight blue/cyan magic around the PLOTOS floating hub.
  if (hubVFX) hubVFX.update(elapsed, dt);

  // Subtle motes, proximity feedback and pooled sparkles for the workspace.
  if (workspaceVFX) workspaceVFX.update(elapsed, dt);
  if (shareWallVFX) shareWallVFX.update(elapsed);
  if (workspaceVFX) updateAreaActivation();

  // Deep dream atmosphere (cloud decks, nebula motes, distant glow).
  if (dreamDimension) dreamDimension.update(elapsed, dt);
  // Spawn pavilion welcome: arrival wave + motes, fireflies, mist, floor glow.
  if (spawnDream) spawnDream.update(elapsed, dt);
  // Celestial logo: float, orbit, shimmer, halo + lightweight energy ring.
  if (celestialLogo) celestialLogo.update(elapsed, dt);

  // Remote visitors: throttled pose upload + smooth avatar interpolation.
  if (multiplayer) multiplayer.update(dt);

  composer.render();
}
animate();

// Background music — "After the Storm" (looped, toggleable from the navbar).
const bgMusic = createBackgroundMusic();

// --- Resource cleanup ---
// Prevents GPU memory leaks when the viewer is torn down / navigated away.
window.addEventListener('pagehide', () => {
  renderLoopActive = false;
  modalFrame.dispose();
  bgMusic.dispose();
  if (chatLog) {
    chatLog.dispose();
    chatLog = null;
  }
  if (fantasyVFX) {
    fantasyVFX.dispose();
    fantasyVFX = null;
  }
  if (spaVFX) {
    spaVFX.dispose();
    spaVFX = null;
  }
  if (octopusNPC) {
    octopusNPC.dispose();
    octopusNPC = null;
  }
  if (npcDialog) {
    npcDialog.dispose();
    npcDialog = null;
  }
  if (hubOctopusNPC) {
    hubOctopusNPC.dispose();
    hubOctopusNPC = null;
  }
  if (hubNpcDialog) {
    hubNpcDialog.dispose();
    hubNpcDialog = null;
  }
  if (miraFocus) {
    scene.remove(miraFocus);
    miraFocus = null;
  }
  if (miraDialog) {
    miraDialog.dispose();
    miraDialog = null;
  }
  if (hubVFX) {
    hubVFX.dispose();
    hubVFX = null;
  }
  if (workspaceVFX) {
    workspaceVFX.dispose();
    workspaceVFX = null;
  }
  if (shareWallVFX) {
    shareWallVFX.dispose();
    shareWallVFX = null;
  }
  if (spawnDream) {
    spawnDream.dispose();
    spawnDream = null;
  }
  if (celestialLogo) {
    celestialLogo.dispose();
    celestialLogo = null;
  }
  if (dreamDimension) {
    dreamDimension.dispose();
    dreamDimension = null;
  }
  if (teleportMenu) {
    teleportMenu.dispose();
    teleportMenu = null;
  }
  if (multiplayer) {
    multiplayer.dispose();
    multiplayer = null;
  }
  if (teleportMenuFs) {
    teleportMenuFs.dispose();
    teleportMenuFs = null;
  }
  scene.traverse((obj) => {
    if (obj.geometry) obj.geometry.dispose();
    const mats = Array.isArray(obj.material) ? obj.material : [obj.material];
    mats.forEach((m) => {
      if (!m) return;
      ['map', 'gradientMap', 'emissiveMap', 'alphaMap'].forEach((key) => m[key]?.dispose?.());
      m.dispose?.();
    });
  });
  toonGradientMap.dispose();
  composer.dispose();
  renderer.dispose();
  scene.clear();
});
