import * as THREE from 'three';

/* -------------------------------------------------------------------------
   Mira — the Workspace guide orb.
   -------------------------------------------------------------------------
   A cheap hologram: emissive core, translucent shell, two counter-rotating
   rings, a few orbiting motes and a floor ring. It hovers next to the
   Submission Podium and pulses when the avatar is close. No GLB, no lights,
   no animation mixer; everything is a handful of primitives.
   ------------------------------------------------------------------------- */

const HOVER_HEIGHT = 1.15;
const CORE_COLOR = 0x3730a3;
const ACCENT_COLOR = 0x34d399;

export function createMiraOrb({ scene, anchor, groundY }) {
  const group = new THREE.Group();
  group.name = 'MiraOrb';
  group.position.set(anchor.x, groundY + HOVER_HEIGHT, anchor.z);
  scene.add(group);

  const geometries = [];
  const materials = [];
  const track = (mesh) => {
    geometries.push(mesh.geometry);
    materials.push(mesh.material);
    return mesh;
  };

  const coreMaterial = new THREE.MeshStandardMaterial({
    color: 0x232466,
    emissive: CORE_COLOR,
    emissiveIntensity: 1.45,
    roughness: 0.35,
    metalness: 0.1,
  });
  materials.push(coreMaterial);
  const core = new THREE.Mesh(new THREE.SphereGeometry(0.16, 24, 18), coreMaterial);
  geometries.push(core.geometry);
  group.add(core);

  const shell = track(
    new THREE.Mesh(
      new THREE.SphereGeometry(0.24, 24, 18),
      new THREE.MeshBasicMaterial({
        color: 0x8ea2ff,
        transparent: true,
        opacity: 0.16,
        depthWrite: false,
        blending: THREE.AdditiveBlending,
      }),
    ),
  );
  group.add(shell);

  const ringA = track(
    new THREE.Mesh(
      new THREE.TorusGeometry(0.34, 0.006, 8, 64),
      new THREE.MeshBasicMaterial({
        color: 0x8ea2ff,
        transparent: true,
        opacity: 0.6,
        depthWrite: false,
      }),
    ),
  );
  ringA.rotation.set(Math.PI / 2.4, 0.3, 0);
  group.add(ringA);

  const ringB = track(
    new THREE.Mesh(
      new THREE.TorusGeometry(0.4, 0.005, 8, 64),
      new THREE.MeshBasicMaterial({
        color: ACCENT_COLOR,
        transparent: true,
        opacity: 0.45,
        depthWrite: false,
      }),
    ),
  );
  ringB.rotation.set(-Math.PI / 3, -0.4, 0.6);
  group.add(ringB);

  // Orbiting motes. Each gets its own radius, speed and tilt so the halo never
  // reads as one synchronized ring.
  const motes = [];
  const moteGeometry = new THREE.SphereGeometry(0.018, 10, 8);
  geometries.push(moteGeometry);
  for (let i = 0; i < 6; i += 1) {
    const material = new THREE.MeshBasicMaterial({
      color: i % 2 ? ACCENT_COLOR : 0xa5b4ff,
      transparent: true,
      opacity: 0.9,
    });
    materials.push(material);
    const mote = new THREE.Mesh(moteGeometry, material);
    mote.userData.radius = 0.28 + (i % 3) * 0.035;
    mote.userData.speed = 0.5 + (i % 4) * 0.12;
    mote.userData.phase = (i / 6) * Math.PI * 2;
    mote.userData.tilt = 0.5 + i * 0.28;
    group.add(mote);
    motes.push(mote);
  }

  const groundRingMaterial = new THREE.MeshBasicMaterial({
    color: CORE_COLOR,
    transparent: true,
    opacity: 0.26,
    depthWrite: false,
    side: THREE.DoubleSide,
  });
  materials.push(groundRingMaterial);
  const groundRing = new THREE.Mesh(
    new THREE.RingGeometry(0.34, 0.46, 48),
    groundRingMaterial,
  );
  geometries.push(groundRing.geometry);
  groundRing.rotation.x = -Math.PI / 2;
  groundRing.position.set(anchor.x, groundY + 0.02, anchor.z);
  scene.add(groundRing);

  let bounce = 0;
  let active = false;

  function update(elapsed, dt, options = {}) {
    active = Boolean(options.active);
    bounce = Math.max(0, bounce - dt * 1.8);

    group.position.y = groundY + HOVER_HEIGHT + Math.sin(elapsed * 1.1) * 0.02;
    coreMaterial.emissiveIntensity =
      (active ? 1.9 : 1.4) + Math.sin(elapsed * 2.6) * 0.12 + bounce * 1.1;

    const pulse = 1 + Math.sin(elapsed * 2.2) * 0.025 + bounce * 0.12;
    shell.scale.setScalar(pulse);
    core.scale.setScalar(1 + bounce * 0.16);

    ringA.rotation.z += dt * 0.6;
    ringB.rotation.z -= dt * 0.42;
    ringA.material.opacity = active ? 0.8 : 0.55;
    ringB.material.opacity = active ? 0.6 : 0.4;

    motes.forEach((mote) => {
      const angle = elapsed * mote.userData.speed + mote.userData.phase;
      const radius = mote.userData.radius;
      mote.position.set(
        Math.cos(angle) * radius,
        Math.sin(angle * 0.9 + mote.userData.tilt) * radius * 0.55,
        Math.sin(angle) * radius,
      );
    });

    groundRingMaterial.opacity = active ? 0.5 : 0.26;
    const ringScale = active ? 1.08 : 1;
    groundRing.scale.setScalar(ringScale);
  }

  function triggerBounce(amount = 1) {
    bounce = Math.min(bounce + amount * 0.55, 1.2);
  }

  function dispose() {
    scene.remove(group);
    scene.remove(groundRing);
    geometries.forEach((geometry) => geometry.dispose());
    materials.forEach((material) => material.dispose());
  }

  return { group, update, triggerBounce, dispose };
}
