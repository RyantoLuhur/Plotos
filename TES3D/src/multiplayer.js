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
const SEND_INTERVAL = 100;      // ms between pose packets
const JUMP_SNAP = 3;            // teleport = send immediately
const LERP = 10;                // higher = snappier remote avatars
const TAG_Y = 1.3;              // name tag height (character is ~0.9 units tall)
const RING_INNER = 0.16;        // matches the local player's floor ring
const RING_OUTER = 0.21;

function resolveSocketUrl() {
  const params = new URLSearchParams(window.location.search);
  const base = params.get('api') || window.PLOTOS_API || window.location.origin;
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

// Cache each bone's rest rotation and the world axes expressed in its own
// rest space, exactly like the local procedural rig in main.js.
function makeRig(THREE, model, group) {
  const bones = Object.create(null);
  const rest = new Map();
  const axes = new Map();
  const worldQ = new THREE.Quaternion();
  const worldQInv = new THREE.Quaternion();

  // Build with zero yaw so the cached axes line up with the local avatar's.
  const yaw = group.rotation.y;
  group.rotation.y = 0;
  model.updateMatrixWorld(true);
  model.traverse((child) => {
    if (!child.isBone) return;
    bones[child.name] = child;
    rest.set(child.name, child.quaternion.clone());
    child.getWorldQuaternion(worldQ);
    worldQInv.copy(worldQ).invert();
    axes.set(child.name, {
      x: new THREE.Vector3(1, 0, 0).applyQuaternion(worldQInv).normalize(),
      y: new THREE.Vector3(0, 1, 0).applyQuaternion(worldQInv).normalize(),
      z: new THREE.Vector3(0, 0, 1).applyQuaternion(worldQInv).normalize(),
    });
  });
  group.rotation.y = yaw;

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
  const axes = rig.axes[name];
  if (!bone || !axes) return;
  rig.off.set(0, 0, 0, 1);
  if (pitch) rig.off.multiply(rig.axisQ.setFromAxisAngle(axes.x, pitch));
  if (yaw) rig.off.multiply(rig.axisQ.setFromAxisAngle(axes.y, yaw));
  if (roll) rig.off.multiply(rig.axisQ.setFromAxisAngle(axes.z, roll));
  rig.restQ.copy(rig.rest.get(name));
  rig.target.copy(rig.restQ).multiply(rig.off);
  bone.quaternion.slerp(rig.target, 1 - Math.exp(-damp * dt));
}

// A compact version of main.js's procedural pose: just enough legs, arms and
// spine motion that a remote visitor reads as alive instead of a statue.
function animateRig(rig, dt, moving) {
  if (moving) rig.phase += dt * 7.4;
  rig.idle += dt;

  const swing = Math.sin(rig.phase);
  const cosP = Math.cos(rig.phase);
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
  let bob = 0;

  if (moving) {
    legLP = -swing * 0.55;
    legRP = swing * 0.55;
    kneeL = 0.06 + 0.68 * Math.max(0, cosP);
    kneeR = 0.06 + 0.68 * Math.max(0, -cosP);
    armLP = swing * 0.44;
    armRP = -swing * 0.44;
    armLR = -0.20;
    armRR = 0.20;
    elbowL = -(0.26 + 0.30 * Math.max(0, -swing));
    elbowR = -(0.26 + 0.30 * Math.max(0, swing));
    spineP = 0.06;
    spineY = -swing * 0.05;
    spineR = swing * 0.03;
    headP = -0.03;
    bob = Math.abs(swing) * 0.015;
  } else {
    const breathe = Math.sin(rig.idle * 1.6);
    spineP = 0.02 + breathe * 0.014;
    spineY = Math.sin(rig.idle * 0.42) * 0.035;
    spineR = Math.sin(rig.idle * 0.55) * 0.02;
    headP = -0.02 + Math.sin(rig.idle * 1.15) * 0.012;
    headY = Math.sin(rig.idle * 0.38) * 0.16;
    armLP = Math.sin(rig.idle * 1.05) * 0.03;
    armRP = Math.sin(rig.idle * 1.05 + 0.9) * 0.03;
    elbowL = -0.24 + Math.sin(rig.idle * 1.05) * 0.03;
    elbowR = -0.24 + Math.sin(rig.idle * 1.05 + 0.7) * 0.035;
    bob = breathe * 0.002;
  }

  const damp = moving ? 20 : 12;
  poseBone(rig, 'spine', spineP, spineY, spineR, 12, dt);
  poseBone(rig, 'spine001', spineP * 0.55, spineY * 0.55, spineR * 0.6, 12, dt);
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
  return bob;
}

export function createMultiplayer({
  scene,
  THREE,
  getLocalPose,
  getLocalName,
  getAvatarTemplate,
  onChat,
  onStatus,
}) {
  const name = (getLocalName?.() || 'Builder').slice(0, 24);
  const color = colorFor(name);
  const url = `${resolveSocketUrl()}?name=${encodeURIComponent(name)}&color=${encodeURIComponent(color)}`;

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
  let lastSent = 0;
  let lastPose = { x: 0, y: 0, z: 0, ry: 0 };

  const emitStatus = () => {
    if (onStatus) onStatus({ connected: !!socket && socket.readyState === 1, count: peers.size });
  };

  // Swap the cheap capsule placeholder for the real character once its GLB
  // template is ready. Returns true when a clone was attached.
  function attachAvatar(peer) {
    const template = getAvatarTemplate?.();
    if (!template || peer.avatar) return !!peer.avatar;

    const avatar = cloneSkeleton(template);
    avatar.traverse((child) => {
      if (!child.isMesh) return;
      child.castShadow = true;
      child.receiveShadow = true;
      // Skinned bounds are not recomputed when bones move; never cull by them.
      child.frustumCulled = false;
    });
    peer.group.add(avatar);
    peer.rig = makeRig(THREE, avatar, peer.group);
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

    group.position.set(peer.x || 0, peer.y || 0, peer.z || 0);
    group.rotation.y = peer.ry || 0;
    group.add(ring, tag, placeholder);
    scene.add(group);

    const record = {
      group,
      ring,
      ringMat,
      tagMaterial: tag.material,
      tagTexture: tag.material.map,
      placeholder,
      bodyMat,
      avatar: null,
      rig: null,
      baseY: 0,
      tx: peer.x || 0,
      ty: peer.y || 0,
      tz: peer.z || 0,
      try_: peer.ry || 0,
      movingUntil: 0,
    };
    peers.set(peer.id, record);
    attachAvatar(record);
    emitStatus();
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

  function applyMessage(msg) {
    switch (msg.t) {
      case 'welcome':
        selfId = msg.id;
        for (const p of msg.peers || []) addPeer(p);
        emitStatus();
        break;
      case 'join':
        addPeer(msg.peer);
        break;
      case 'pose': {
        const peer = peers.get(msg.id);
        if (peer) {
          // Any real change in the target means they are walking.
          if (Math.hypot((msg.x || 0) - peer.tx, (msg.z || 0) - peer.tz) > 0.006) {
            peer.movingUntil = performance.now() + 450;
          }
          peer.tx = msg.x;
          peer.ty = msg.y;
          peer.tz = msg.z;
          peer.try_ = msg.ry || 0;
        }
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
      ws = new WebSocket(url);
    } catch {
      scheduleRetry();
      return;
    }
    socket = ws;

    ws.onopen = () => {
      attempt = 0;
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
      if (socket === ws) socket = null;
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

    // Throttled pose upload. Teleports snap through immediately.
    if (socket && socket.readyState === 1 && getLocalPose) {
      const p = getLocalPose();
      if (p) {
        const jumped = Math.hypot(p.x - lastPose.x, p.z - lastPose.z) > JUMP_SNAP;
        if (jumped || now - lastSent >= SEND_INTERVAL) {
          lastPose = p;
          lastSent = now;
          send({ t: 'pose', x: p.x, y: p.y, z: p.z, ry: p.ry });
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
        const bob = animateRig(peer.rig, dt, now < peer.movingUntil);
        peer.avatar.position.y = peer.baseY + bob;
      }

      // Gentle ring pulse, kept tiny so it reads as alive, not floaty.
      const t = now * 0.001;
      peer.ringMat.opacity = 0.45 + Math.sin(t * 1.2 + g.position.x) * 0.12;
    }
  }

  connect();

  return {
    update,
    sendChat(text) {
      return send({ t: 'chat', text: String(text).slice(0, 200) });
    },
    /** Live world position of another visitor (or null if they left). */
    peerPosition(id) {
      return peers.get(id)?.group.position || null;
    },
    peerCount: () => peers.size,
    /** Rendered + authoritative target state, for tests and debugging. */
    peerState(id) {
      const p = peers.get(id);
      if (!p) return null;
      return {
        x: p.group.position.x, y: p.group.position.y, z: p.group.position.z,
        tx: p.tx, ty: p.ty, tz: p.tz, ry: p.try_, model: !!p.avatar,
      };
    },
    isConnected: () => !!socket && socket.readyState === 1,
    selfId: () => selfId,
    dispose() {
      disposed = true;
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
