/* -------------------------------------------------------------------------
   Plotos multiplayer — shared presence + chat for the 3D campus.

   One WebSocket per visitor. We send a throttled pose (10 Hz) and draw every
   other visitor as the same celestial_girl character the local player uses
   (cloned with SkeletonUtils so the skinned mesh works), with a name tag and
   a small idle/walk cycle. Chat reuses the existing speech-bubble UI.
   Reconnects on its own; degrades silently to a single-player world when the
   socket or the character model is unavailable.

   URL: same-origin `/api/realtime/world` by default, so it works behind the
   Vite proxy and the production /api rewrite. Override with ?api=<origin>
   (standalone TES3D) or window.PLOTOS_API.
   ------------------------------------------------------------------------- */

import { clone as cloneSkeleton } from 'three/addons/utils/SkeletonUtils.js';

const PALETTE = ['#70dcff', '#5bbeeB', '#dcd4ef', '#d4af67', '#8b74c9', '#dc4fb4'];
const SEND_INTERVAL = 100;      // ms between pose packets while moving
const IDLE_SEND_INTERVAL = 500; // ms between pose packets while standing still
const MOVE_EPSILON = 0.001;     // frame-to-frame movement that counts as walking
const TURN_EPSILON = 0.002;     // frame-to-frame turn that counts as walking
const JUMP_SNAP = 3;            // teleport = send immediately
const LERP = 10;                // higher = snappier remote avatars
const TAG_Y = 1.3;              // name tag height (character is ~0.9 units tall)
const RING_INNER = 0.16;        // matches the local player's floor ring
const RING_OUTER = 0.21;
const HEARTBEAT_INTERVAL = 25000;
const LOOPBACK_HOSTS = new Set(['localhost', '127.0.0.1', '[::1]', '::1']);

function readSameOriginParentApi(sameOrigin) {
  try {
    if (!window.parent || window.parent === window) return '';
    if (window.parent.location.origin !== sameOrigin) return '';
    return window.parent.__PLOTOS_API_ORIGIN__ || window.parent.PLOTOS_API || '';
  } catch {
    return '';
  }
}

function resolveSocketUrl() {
  const params = new URLSearchParams(window.location.search);
  const sameOrigin = window.location.origin;
  const parentApiOrigin = readSameOriginParentApi(sameOrigin);
  const allowedOrigins = new Set();
  const addAllowedOrigin = (origin) => {
    if (!origin) return;
    try {
      const parsed = new URL(origin, sameOrigin);
      if (parsed.protocol === 'https:' || parsed.protocol === 'http:') {
        allowedOrigins.add(parsed.origin);
      }
    } catch {
      /* ignore malformed allowed origin */
    }
  };
  if (Array.isArray(window.PLOTOS_ALLOWED_API_ORIGINS)) {
    for (const origin of window.PLOTOS_ALLOWED_API_ORIGINS) addAllowedOrigin(origin);
  }
  addAllowedOrigin(parentApiOrigin);
  addAllowedOrigin(window.PLOTOS_API);

  let base = window.PLOTOS_API || parentApiOrigin || sameOrigin;
  const requested = params.get('api');
  if (requested) {
    try {
      const candidate = new URL(requested, sameOrigin);
      if (candidate.protocol === 'https:' || candidate.protocol === 'http:') {
        const bothLoopback =
          LOOPBACK_HOSTS.has(window.location.hostname) &&
          LOOPBACK_HOSTS.has(candidate.hostname);
        if (
          candidate.origin === sameOrigin ||
          allowedOrigins.has(candidate.origin) ||
          bothLoopback
        ) {
          base = candidate.origin;
        }
      }
    } catch {
      /* ignore malformed ?api= override */
    }
  }
  const url = new URL('/api/realtime/world', base);
  url.protocol = url.protocol === 'https:' ? 'wss:' : 'ws:';
  return url.toString();
}

function colorFor(name) {
  let hash = 0;
  for (let i = 0; i < name.length; i += 1) hash = (hash * 31 + name.charCodeAt(i)) | 0;
  return PALETTE[Math.abs(hash) % PALETTE.length];
}

function makeNameTag(THREE, name, color) {
  const canvas = document.createElement('canvas');
  canvas.width = 256;
  canvas.height = 64;
  const ctx = canvas.getContext('2d');
  ctx.font = '600 30px Inter, system-ui, sans-serif';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  const w = Math.min(240, ctx.measureText(name).width + 28);
  ctx.fillStyle = 'rgba(10,18,40,0.72)';
  ctx.beginPath();
  ctx.roundRect(128 - w / 2, 8, w, 48, 14);
  ctx.fill();
  ctx.strokeStyle = color;
  ctx.lineWidth = 2;
  ctx.stroke();
  ctx.fillStyle = '#eaf2ff';
  ctx.fillText(name, 128, 33);

  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  const material = new THREE.SpriteMaterial({ map: texture, transparent: true, depthWrite: false });
  const sprite = new THREE.Sprite(material);
  sprite.scale.set(1.15, 0.29, 1);
  sprite.position.y = TAG_Y;
  return sprite;
}

// Read each bone's rest rotation from the skeleton's bind pose, not from its
// current (possibly mid-run) local pose. Cloning the local avatar while it is
// walking would otherwise bake a stride into the remote visitor's base pose.
function readBindPose(THREE, model) {
  const rest = new Map();
  const axes = new Map();
  let found = false;

  model.traverse((child) => {
    if (found || !child.isSkinnedMesh || !child.skeleton) return;
    const bones = child.skeleton.bones;
    const inverses = child.skeleton.boneInverses;
    if (!bones?.length || !inverses?.length) return;
    found = true;

    const worldRest = new Map();
    bones.forEach((bone, index) => {
      const bindWorld = new THREE.Matrix4().copy(inverses[index]).invert();
      worldRest.set(bone, new THREE.Quaternion().setFromRotationMatrix(bindWorld));
    });

    const identity = new THREE.Quaternion();
    const inv = new THREE.Quaternion();
    bones.forEach((bone) => {
      const world = worldRest.get(bone);
      if (!world) return;
      const parentWorld = worldRest.get(bone.parent) || identity;
      rest.set(bone.name, inv.copy(parentWorld).invert().multiply(world).clone());

      const worldInv = world.clone().invert();
      axes.set(bone.name, {
        x: new THREE.Vector3(1, 0, 0).applyQuaternion(worldInv).normalize(),
        y: new THREE.Vector3(0, 1, 0).applyQuaternion(worldInv).normalize(),
        z: new THREE.Vector3(0, 0, 1).applyQuaternion(worldInv).normalize(),
      });
    });
  });

  // Fallback for a model without a bind-pose skeleton: use the current graph.
  if (!found) {
    const worldQ = new THREE.Quaternion();
    const worldQInv = new THREE.Quaternion();
    model.updateMatrixWorld(true);
    model.traverse((child) => {
      if (!child.isBone) return;
      rest.set(child.name, child.quaternion.clone());
      child.getWorldQuaternion(worldQ);
      worldQInv.copy(worldQ).invert();
      axes.set(child.name, {
        x: new THREE.Vector3(1, 0, 0).applyQuaternion(worldQInv).normalize(),
        y: new THREE.Vector3(0, 1, 0).applyQuaternion(worldQInv).normalize(),
        z: new THREE.Vector3(0, 0, 1).applyQuaternion(worldQInv).normalize(),
      });
    });
  }

  return { rest, axes };
}

// Cache each bone's rest rotation and the world axes expressed in its own
// rest space, exactly like the local procedural rig in main.js. The local rig
// is passed in when available: a few bones (notably the arms) export inverse
// bind matrices that disagree with their node rest pose, so deriving the rest
// pose from the IBM alone leaves remote arms stuck. Reusing main.js's captured
// rest quaternions/axes keeps every remote bone in parity with the local one.
function makeRig(THREE, model, sourceRig) {
  const bones = Object.create(null);
  model.traverse((child) => {
    if (child.isBone) bones[child.name] = child;
  });

  let rest;
  let axes;
  const sourceRest = sourceRig?.restQuat;
  const sourceAxes = sourceRig?.axes;
  if (sourceRest?.size && sourceAxes?.size) {
    rest = new Map();
    axes = new Map();
    for (const name of Object.keys(bones)) {
      const restQ = sourceRest.get(name);
      const ax = sourceAxes.get(name);
      if (restQ) rest.set(name, restQ.clone());
      if (ax) {
        axes.set(name, {
          x: ax.x.clone(),
          y: ax.y.clone(),
          z: ax.z.clone(),
        });
      }
    }
  } else {
    ({ rest, axes } = readBindPose(THREE, model));
  }

  return {
    bones,
    rest,
    axes,
    phase: Math.random() * Math.PI * 2,
    idle: Math.random() * 10,
    off: new THREE.Quaternion(),
    axisQ: new THREE.Quaternion(),
    target: new THREE.Quaternion(),
    restQ: new THREE.Quaternion(),
  };
}

function poseBone(rig, name, pitch = 0, yaw = 0, roll = 0, damp = 16, dt = 1 / 60) {
  const bone = rig.bones[name];
  const axes = rig.axes.get(name);
  if (!bone || !axes) return;
  rig.off.set(0, 0, 0, 1);
  if (pitch) rig.off.multiply(rig.axisQ.setFromAxisAngle(axes.x, pitch));
  if (yaw) rig.off.multiply(rig.axisQ.setFromAxisAngle(axes.y, yaw));
  if (roll) rig.off.multiply(rig.axisQ.setFromAxisAngle(axes.z, roll));
  rig.restQ.copy(rig.rest.get(name));
  rig.target.copy(rig.restQ).multiply(rig.off);
  bone.quaternion.slerp(rig.target, 1 - Math.exp(-damp * dt));
}

function poseHands(rig, side, curl, spread, dt, damp) {
  const sign = side === 'L' ? -1 : 1;
  const chain = [
    ['index_finger', 0.0],
    ['middle_finger', 0.02],
    ['ring_finger', 0.04],
    ['pinky', 0.07],
  ];
  chain.forEach(([base, spreadOffset], i) => {
    poseBone(rig, base + side, 0, sign * curl, sign * (spread * (i - 1.5) + spreadOffset), damp, dt);
    poseBone(rig, base + side + '001', 0, sign * curl * 1.05, 0, damp, dt);
    poseBone(rig, base + side + '002', 0, sign * curl * 0.9, 0, damp, dt);
  });
  poseBone(rig, 'thumb' + side, 0, sign * curl * 0.35, sign * -0.10, damp, dt);
  poseBone(rig, 'thumb' + side + '001', 0, sign * curl * 0.5, 0, damp, dt);
  poseBone(rig, 'thumb' + side + '002', 0, sign * curl * 0.45, 0, damp, dt);
}

// Full parity with main.js's procedural pose (walk, run, jump, idle, cloak and
// hands), driven by the motion state the owner sends with each pose. Guessing
// "walking" from position deltas made remote visitors slide instead of stride.
function animateRig(rig, dt, motion) {
  const moving = motion === 'walk' || motion === 'run';
  const running = motion === 'run';
  const jumping = motion === 'jump';

  if (moving) rig.phase += dt * (running ? 11.5 : 7.4);
  rig.idle += dt;

  const swing = Math.sin(rig.phase);
  const cosP = Math.cos(rig.phase);
  const idle = rig.idle;
  let legLP = 0;
  let legRP = 0;
  let kneeL = 0.03;
  let kneeR = 0.03;
  let armLP = 0;
  let armRP = 0;
  let armLR = -0.24;
  let armRR = 0.24;
  let elbowL = -0.24;
  let elbowR = -0.24;
  let spineP = 0.02;
  let spineY = 0;
  let spineR = 0;
  let headP = -0.02;
  let headY = 0;
  let cloakP = 0.05;
  let cloakR = 0;
  let bob = 0;
  let fingerCurl = 0.3;
  let fingerSpread = 0.02;

  if (moving) {
    const legA = running ? 0.88 : 0.55;
    const armA = running ? 0.8 : 0.44;
    const kneeBase = running ? 0.16 : 0.06;
    const kneeAmp = running ? 1.05 : 0.68;

    legLP = -swing * legA;
    legRP = swing * legA;
    kneeL = kneeBase + kneeAmp * Math.max(0, cosP);
    kneeR = kneeBase + kneeAmp * Math.max(0, -cosP);

    armLP = swing * armA;
    armRP = -swing * armA;
    armLR = -0.20;
    armRR = 0.20;
    elbowL = -(0.26 + (running ? 0.60 : 0.30) * Math.max(0, -swing));
    elbowR = -(0.26 + (running ? 0.60 : 0.30) * Math.max(0, swing));
    fingerCurl = running ? 0.72 : 0.42;

    spineP = running ? 0.22 : 0.06;
    spineY = -swing * (running ? 0.11 : 0.05);
    spineR = swing * (running ? 0.06 : 0.03);
    headP = running ? -0.12 : -0.03;
    headY = swing * 0.05;
    cloakP = running ? 0.40 : 0.18 + Math.max(0, swing) * 0.10;
    cloakR = Math.sin(rig.phase * 0.5) * 0.05;
    bob = Math.abs(swing) * (running ? 0.030 : 0.015);
  } else if (jumping) {
    legLP = -0.45;
    legRP = 0.18;
    kneeL = 1.0;
    kneeR = 0.62;
    armLP = -0.55;
    armRP = -0.55;
    armLR = -0.38;
    armRR = 0.38;
    elbowL = -0.55;
    elbowR = -0.55;
    spineP = 0.10;
    headP = -0.06;
    cloakP = 0.60;
    fingerCurl = 0.78;
  } else {
    const breathe = Math.sin(idle * 1.6);
    spineP = 0.02 + breathe * 0.014;
    spineY = Math.sin(idle * 0.42) * 0.035;
    spineR = Math.sin(idle * 0.55) * 0.02;
    headP = -0.02 + Math.sin(idle * 1.15) * 0.012;
    headY = Math.sin(idle * 0.38) * 0.16;
    armLP = Math.sin(idle * 1.05) * 0.03;
    armRP = Math.sin(idle * 1.05 + 0.9) * 0.03;
    elbowL = -0.24 + Math.sin(idle * 1.05) * 0.03;
    elbowR = -0.24 + Math.sin(idle * 1.05 + 0.7) * 0.035;
    cloakP = 0.05 + breathe * 0.02;
    cloakR = Math.sin(idle * 0.5) * 0.03;
    bob = breathe * 0.002;
    fingerCurl = 0.26 + Math.sin(idle * 1.05) * 0.025;
  }

  const damp = moving ? 20 : 12;
  poseBone(rig, 'spine', spineP, spineY, spineR, 12, dt);
  poseBone(rig, 'spine001', spineP * 0.55, spineY * 0.55, spineR * 0.6, 12, dt);
  poseBone(rig, 'spine002', spineP * 0.35, spineY * 0.4, -spineR * 0.35, 12, dt);
  poseBone(rig, 'head', headP, headY, 0, 9, dt);

  poseBone(rig, 'legL', legLP, 0, 0, damp, dt);
  poseBone(rig, 'legR', legRP, 0, 0, damp, dt);
  poseBone(rig, 'legL001', kneeL, 0, 0, damp, dt);
  poseBone(rig, 'legR001', kneeR, 0, 0, damp, dt);
  poseBone(rig, 'ankleL', -(legLP + kneeL) * 0.55, 0, 0, damp, dt);
  poseBone(rig, 'ankleR', -(legRP + kneeR) * 0.55, 0, 0, damp, dt);

  poseBone(rig, 'armL', armLP, 0, armLR, damp, dt);
  poseBone(rig, 'armR', armRP, 0, armRR, damp, dt);
  poseBone(rig, 'armL001', elbowL, 0, 0, damp, dt);
  poseBone(rig, 'armR001', elbowR, 0, 0, damp, dt);
  poseBone(rig, 'wristL', 0, 0, -0.06, damp, dt);
  poseBone(rig, 'wristR', 0, 0, 0.06, damp, dt);
  poseHands(rig, 'L', fingerCurl, fingerSpread, dt, damp);
  poseHands(rig, 'R', fingerCurl, fingerSpread, dt, damp);

  poseBone(rig, 'cloak', cloakP, 0, cloakR, 8, dt);
  poseBone(rig, 'cloakL', cloakP * 0.55, 0, cloakR * 1.8 - 0.02, 8, dt);
  poseBone(rig, 'cloakR', cloakP * 0.55, 0, cloakR * 1.8 + 0.02, 8, dt);

  return bob;
}

export function createMultiplayer({
  scene,
  THREE,
  getLocalPose,
  getLocalName,
  getAvatarTemplate,
  getAvatarRig,
  onChat,
  onStatus,
}) {
  let displayName = (getLocalName?.() || 'Builder').slice(0, 24);
  const color = colorFor(displayName);
  const socketUrl = () =>
    `${resolveSocketUrl()}?name=${encodeURIComponent(displayName)}&color=${encodeURIComponent(color)}`;

  // Shared geometry — one copy for every remote avatar placeholder.
  const geoBody = new THREE.CapsuleGeometry(0.3, 0.75, 4, 10);
  const geoHead = new THREE.SphereGeometry(0.26, 14, 10);
  const geoRing = new THREE.RingGeometry(RING_INNER, RING_OUTER, 32);

  const peers = new Map();   // id -> peer record
  let socket = null;
  let selfId = null;
  let disposed = false;
  let attempt = 0;
  let retryTimer = 0;
  let heartbeatTimer = 0;
  let lastSent = 0;
  let lastPose = { x: 0, y: 0, z: 0, ry: 0 };
  let prevPose = { x: 0, y: 0, z: 0, ry: 0 };

  const emitStatus = () => {
    if (onStatus) onStatus({ connected: !!socket && socket.readyState === 1, count: peers.size });
  };

  function stopHeartbeat() {
    if (!heartbeatTimer) return;
    window.clearInterval(heartbeatTimer);
    heartbeatTimer = 0;
  }

  function startHeartbeat() {
    stopHeartbeat();
    heartbeatTimer = window.setInterval(() => {
      send({ t: 'ping' });
    }, HEARTBEAT_INTERVAL);
  }

  function sendInitialPose() {
    if (!socket || socket.readyState !== 1 || !getLocalPose) return;
    const p = getLocalPose();
    if (!p) return;
    lastPose = p;
    prevPose = p;
    lastSent = performance.now();
    send({
      t: 'pose',
      x: p.x,
      y: p.y,
      z: p.z,
      ry: p.ry,
      motion: p.motion || 'idle',
    });
  }

  // Swap the cheap capsule placeholder for the real character once its GLB
  // template is ready. Returns true when a clone was attached.
  function attachAvatar(peer) {
    const template = getAvatarTemplate?.();
    if (!template || peer.avatar) return !!peer.avatar;

    const avatar = cloneSkeleton(template);
    avatar.traverse((child) => {
      if (!child.isMesh) return;
      // Remote avatars skip the shadow pass: full skinned meshes times thirty
      // visitors is enough to tank a phone, and they never touch the sun.
      child.castShadow = false;
      child.receiveShadow = false;
      // Skinned bounds are not recomputed when bones move; never cull by them.
      child.frustumCulled = false;
    });
    peer.group.add(avatar);
    peer.rig = makeRig(THREE, avatar, getAvatarRig?.());
    peer.baseY = template.position.y;
    peer.avatar = avatar;

    if (peer.placeholder) {
      peer.group.remove(peer.placeholder);
      peer.placeholder = null;
    }
    peer.bodyMat?.dispose();
    peer.bodyMat = null;
    return true;
  }

  function addPeer(peer) {
    if (!peer || peer.id === selfId || peers.has(peer.id)) return;

    const group = new THREE.Group();
    const ringMat = new THREE.MeshBasicMaterial({
      color: peer.color || '#70dcff',
      transparent: true,
      opacity: 0.55,
      depthWrite: false,
    });
    const ring = new THREE.Mesh(geoRing, ringMat);
    ring.rotation.x = -Math.PI / 2;
    ring.position.y = 0.02;

    const tag = makeNameTag(THREE, peer.name || 'Visitor', peer.color || '#70dcff');

    // Temporary body shown only while the character GLB is still loading.
    const bodyMat = new THREE.MeshLambertMaterial({ color: peer.color || '#70dcff' });
    const placeholder = new THREE.Group();
    const body = new THREE.Mesh(geoBody, bodyMat);
    body.position.y = 0.72;
    const head = new THREE.Mesh(geoHead, bodyMat);
    head.position.y = 1.62;
    placeholder.add(body, head);

    // The server sends no position until a visitor's first real pose. Keep the
    // avatar hidden instead of parking it at the pavilion centre.
    const hasPose =
      Number.isFinite(peer.x) && Number.isFinite(peer.z);
    const startX = hasPose ? peer.x : 0;
    const startY = hasPose && Number.isFinite(peer.y) ? peer.y : 0;
    const startZ = hasPose ? peer.z : 0;
    const startRy = hasPose && Number.isFinite(peer.ry) ? peer.ry : 0;

    group.position.set(startX, startY, startZ);
    group.rotation.y = startRy;
    group.visible = hasPose;
    group.add(ring, tag, placeholder);
    scene.add(group);

    const record = {
      group,
      ring,
      ringMat,
      name: peer.name || 'Visitor',
      color: peer.color || '#70dcff',
      tag,
      tagMaterial: tag.material,
      tagTexture: tag.material.map,
      placeholder,
      bodyMat,
      avatar: null,
      rig: null,
      baseY: 0,
      hasPose,
      motion: peer.motion || 'idle',
      tx: startX,
      ty: startY,
      tz: startZ,
      try_: startRy,
      movingUntil: 0,
    };
    peers.set(peer.id, record);
    attachAvatar(record);
    emitStatus();
  }

  function renamePeer(peer, nextName) {
    if (!nextName || peer.name === nextName) return;
    peer.name = nextName;
    const tag = makeNameTag(THREE, nextName, peer.color);
    peer.group.remove(peer.tag);
    peer.tagMaterial.dispose();
    peer.tagTexture?.dispose();
    peer.tag = tag;
    peer.tagMaterial = tag.material;
    peer.tagTexture = tag.material.map;
    peer.group.add(tag);
  }

  function removePeer(id) {
    const peer = peers.get(id);
    if (!peer) return;
    scene.remove(peer.group);
    peer.ringMat.dispose();
    peer.bodyMat?.dispose();
    peer.bodyMat = null;
    peer.tagMaterial.dispose();
    peer.tagTexture?.dispose();
    // The cloned character shares geometry/materials with the local avatar,
    // so only the graph is dropped here.
    peers.delete(id);
    emitStatus();
  }

  // Drop every remote avatar. Called on disconnect and before a reconnect's
  // welcome, otherwise a new self id would leave the old clones frozen in the
  // scene while the server thinks they left.
  function clearPeers() {
    for (const id of [...peers.keys()]) removePeer(id);
  }

  function applyMessage(msg) {
    switch (msg.t) {
      case 'welcome':
        clearPeers();
        selfId = msg.id;
        for (const p of msg.peers || []) addPeer(p);
        emitStatus();
        sendInitialPose();
        break;
      case 'join':
        addPeer(msg.peer);
        break;
      case 'pose': {
        const peer = peers.get(msg.id);
        const px = Number(msg.x);
        const py = Number(msg.y);
        const pz = Number(msg.z);
        if (!peer || !Number.isFinite(px) || !Number.isFinite(py) || !Number.isFinite(pz)) {
          break;
        }
        if (!peer.hasPose) {
          peer.hasPose = true;
          peer.group.position.set(px, py, pz);
          peer.group.rotation.y = Number(msg.ry) || 0;
          peer.group.visible = true;
        }
        // Any real change in the target means they are walking.
        if (Math.hypot(px - peer.tx, pz - peer.tz) > 0.006) {
          peer.movingUntil = performance.now() + 450;
        }
        peer.tx = px;
        peer.ty = py;
        peer.tz = pz;
        peer.try_ = Number(msg.ry) || 0;
        if (msg.motion === 'walk' || msg.motion === 'run' || msg.motion === 'jump') {
          peer.motion = msg.motion;
        } else {
          peer.motion = 'idle';
        }
        break;
      }
      case 'rename': {
        const peer = peers.get(msg.id);
        if (peer) renamePeer(peer, msg.name);
        break;
      }
      case 'chat':
        onChat?.({ id: msg.id, name: msg.name, text: msg.text, color: msg.color });
        break;
      case 'leave':
        removePeer(msg.id);
        break;
      default:
        break;
    }
  }

  function connect() {
    if (disposed) return;
    let ws;
    try {
      ws = new WebSocket(socketUrl());
    } catch {
      scheduleRetry();
      return;
    }
    socket = ws;

    ws.onopen = () => {
      attempt = 0;
      lastSent = 0;
      startHeartbeat();
    };
    ws.onmessage = (event) => {
      let msg;
      try {
        msg = JSON.parse(event.data);
      } catch {
        return;
      }
      applyMessage(msg);
    };
    ws.onclose = () => {
      stopHeartbeat();
      if (socket === ws) socket = null;
      selfId = null;
      // Without this the other visitors stay frozen in the scene while the
      // socket is down, and a reconnect would duplicate them.
      clearPeers();
      emitStatus();
      scheduleRetry();
    };
    ws.onerror = () => {
      try { ws.close(); } catch { /* already closing */ }
    };
  }

  function scheduleRetry() {
    if (disposed || retryTimer) return;
    const delay = Math.min(6000, 600 * 2 ** Math.min(attempt, 4));
    attempt += 1;
    retryTimer = window.setTimeout(() => {
      retryTimer = 0;
      connect();
    }, delay);
  }

  function send(payload) {
    if (!socket || socket.readyState !== 1) return false;
    socket.send(JSON.stringify(payload));
    return true;
  }

  function update(dt) {
    const now = performance.now();

    // Throttled pose upload: 10 Hz while walking, 2 Hz while standing still so
    // an idle room does not pay for thirty clients streaming 10 times a second.
    // Teleports snap through immediately.
    if (socket && socket.readyState === 1 && getLocalPose) {
      const p = getLocalPose();
      if (p) {
        const frameMove = Math.hypot(p.x - prevPose.x, p.z - prevPose.z);
        const frameTurn = Math.abs(
          Math.atan2(
            Math.sin(p.ry - prevPose.ry),
            Math.cos(p.ry - prevPose.ry)
          )
        );
        prevPose = p;

        const jumped = Math.hypot(p.x - lastPose.x, p.z - lastPose.z) > JUMP_SNAP;
        const walking = p.motion === 'walk' || p.motion === 'run';
        const active = walking || frameMove > MOVE_EPSILON || frameTurn > TURN_EPSILON;
        const interval = active ? SEND_INTERVAL : IDLE_SEND_INTERVAL;
        if (jumped || now - lastSent >= interval) {
          lastPose = p;
          lastSent = now;
          send({
            t: 'pose',
            x: p.x,
            y: p.y,
            z: p.z,
            ry: p.ry,
            motion: p.motion || 'idle',
          });
        }
      }
    }

    if (peers.size === 0) return;
    const k = 1 - Math.exp(-dt * LERP);
    for (const peer of peers.values()) {
      const g = peer.group;
      g.position.x += (peer.tx - g.position.x) * k;
      g.position.y += (peer.ty - g.position.y) * k;
      g.position.z += (peer.tz - g.position.z) * k;
      const delta = Math.atan2(
        Math.sin(peer.try_ - g.rotation.y),
        Math.cos(peer.try_ - g.rotation.y)
      );
      g.rotation.y += delta * k;

      // The character GLB may finish loading after somebody joins.
      if (!peer.avatar) attachAvatar(peer);

      if (peer.avatar && peer.rig) {
        const motion =
          peer.motion || (now < peer.movingUntil ? 'walk' : 'idle');
        const bob = animateRig(peer.rig, dt, motion);
        peer.avatar.position.y = peer.baseY + bob;
      }

      // Gentle ring pulse, kept tiny so it reads as alive, not floaty.
      const t = now * 0.001;
      peer.ringMat.opacity = 0.45 + Math.sin(t * 1.2 + g.position.x) * 0.12;
    }
  }

  emitStatus();
  connect();

  return {
    update,
    sendChat(text) {
      return send({ t: 'chat', text: String(text).slice(0, 200) });
    },
    /** Live world position of another visitor (or null if unknown/left). */
    peerPosition(id) {
      const peer = peers.get(id);
      return peer && peer.hasPose ? peer.group.position : null;
    },
    playerName: () => displayName,
    /** Rename this visitor; peers see the new name tag immediately. */
    setName(nextName) {
      const next = String(nextName ?? '').trim().slice(0, 24);
      if (!next || next === displayName) return false;
      displayName = next;
      try { localStorage.setItem('plotos:name', next); } catch { /* private mode */ }
      send({ t: 'rename', name: next });
      return true;
    },
    peerCount: () => peers.size,
    /** Rendered + authoritative target state, for tests and debugging. */
    peerState(id) {
      const p = peers.get(id);
      if (!p) return null;
      return {
        x: p.group.position.x, y: p.group.position.y, z: p.group.position.z,
        tx: p.tx, ty: p.ty, tz: p.tz, ry: p.try_, model: !!p.avatar,
        name: p.name, moving: performance.now() < p.movingUntil,
      };
    },
    isConnected: () => !!socket && socket.readyState === 1,
    selfId: () => selfId,
    dispose() {
      disposed = true;
      stopHeartbeat();
      window.clearTimeout(retryTimer);
      retryTimer = 0;
      for (const id of [...peers.keys()]) removePeer(id);
      try { socket?.close(); } catch { /* already closed */ }
      socket = null;
      geoBody.dispose();
      geoHead.dispose();
      geoRing.dispose();
    },
  };
}
