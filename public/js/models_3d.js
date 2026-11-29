/**
 * 3D Animal Companion Models for Three.js
 * Supports both custom GLB/GLTF loading and Procedural 3D Animal Meshes
 * Targets 6 animals:
 * 1. Rusa Tutul (Spotted Deer)
 * 2. Rusa Biasa (Javan Deer)
 * 3. Iguana (Green Iguana)
 * 4. Burung Merak (Peafowl)
 * 5. Burung Dara (Pigeon)
 * 6. Angsa (Swan)
 */

import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { FBXLoader } from 'three/addons/loaders/FBXLoader.js';

/**
 * Mapping nama file GLB kustom untuk 6 satwa (Prioritas Utama):
 * Letakkan berkas di folder: public/assets/models/glb/
 */
export const ANIMAL_GLB_MAP = {
  rusa_tutul: 'rusa_tutul.glb',
  rusa_biasa: 'rusa_biasa.glb',
  iguana: 'iguana.glb',
  merak: 'merak.glb',
  burung_dara: 'burung_dara.glb',
  angsa: 'angsa.glb',
  ayam: 'ayam.glb',
  bebek: 'bebek.glb'
};

/**
 * Mapping nama file FBX kustom untuk 8 satwa (Opsional Fallback):
 * Letakkan berkas di folder: public/assets/models/fbx/
 */
export const ANIMAL_FBX_MAP = {
  rusa_tutul: 'rusa_tutul.fbx',
  rusa_biasa: 'rusa_biasa.fbx',
  iguana: 'iguana.fbx',
  merak: 'merak.fbx',
  burung_dara: 'burung_dara.fbx',
  angsa: 'angsa.fbx',
  ayam: 'ayam.fbx',
  bebek: 'bebek.fbx'
};

/**
 * Creates procedural texture canvas for spotted deer coat
 */
function createDeerSpottedTexture() {
  const canvas = document.createElement('canvas');
  canvas.width = 512;
  canvas.height = 512;
  const ctx = canvas.getContext('2d');

  // Base coat: warm tawny golden brown
  const grad = ctx.createLinearGradient(0, 0, 0, 512);
  grad.addColorStop(0, '#a16207');
  grad.addColorStop(0.5, '#b45309');
  grad.addColorStop(1, '#78350f');
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, 512, 512);

  // White spots
  ctx.fillStyle = '#ffffff';
  for (let i = 0; i < 90; i++) {
    const x = (i * 37) % 512;
    const y = 80 + ((i * 53) % 360);
    const r = 4 + (i % 6);
    ctx.beginPath();
    ctx.arc(x, y, r, 0, Math.PI * 2);
    ctx.fill();
  }

  const texture = new THREE.CanvasTexture(canvas);
  texture.wrapS = THREE.RepeatWrapping;
  texture.wrapT = THREE.RepeatWrapping;
  return texture;
}

/**
 * Creates procedural texture for peacock feathers
 */
function createPeacockTailTexture() {
  const canvas = document.createElement('canvas');
  canvas.width = 512;
  canvas.height = 512;
  const ctx = canvas.getContext('2d');

  // Emerald green base
  ctx.fillStyle = '#065f46';
  ctx.fillRect(0, 0, 512, 512);

  // Radiating feather strands
  ctx.strokeStyle = '#047857';
  ctx.lineWidth = 2;
  for (let x = 0; x < 512; x += 16) {
    ctx.beginPath();
    ctx.moveTo(256, 512);
    ctx.lineTo(x, 0);
    ctx.stroke();
  }

  // Draw shimmering Ocelli (eye spots)
  const ocelliPositions = [
    [100, 100], [256, 80], [412, 100],
    [160, 200], [352, 200], [256, 260],
    [80, 320], [432, 320]
  ];

  ocelliPositions.forEach(([x, y]) => {
    // Outer bronze circle
    ctx.fillStyle = '#d97706';
    ctx.beginPath();
    ctx.ellipse(x, y, 32, 42, 0, 0, Math.PI * 2);
    ctx.fill();

    // Vibrant turquoise ring
    ctx.fillStyle = '#06b6d4';
    ctx.beginPath();
    ctx.ellipse(x, y, 22, 30, 0, 0, Math.PI * 2);
    ctx.fill();

    // Dark midnight blue core
    ctx.fillStyle = '#1e1b4b';
    ctx.beginPath();
    ctx.ellipse(x, y, 12, 16, 0, 0, Math.PI * 2);
    ctx.fill();

    // Inner highlight
    ctx.fillStyle = '#67e8f9';
    ctx.beginPath();
    ctx.arc(x - 3, y - 4, 3, 0, Math.PI * 2);
    ctx.fill();
  });

  return new THREE.CanvasTexture(canvas);
}

/**
 * Creates procedural texture for Iguana scales
 */
function createIguanaScalesTexture() {
  const canvas = document.createElement('canvas');
  canvas.width = 256;
  canvas.height = 256;
  const ctx = canvas.getContext('2d');

  ctx.fillStyle = '#15803d';
  ctx.fillRect(0, 0, 256, 256);

  ctx.strokeStyle = '#166534';
  ctx.lineWidth = 1;
  const step = 8;
  for (let y = 0; y < 256; y += step) {
    for (let x = 0; x < 256; x += step) {
      const offset = (y / step) % 2 === 0 ? 0 : step / 2;
      ctx.beginPath();
      ctx.arc(x + offset, y, 3, 0, Math.PI * 2);
      ctx.stroke();
    }
  }

  const texture = new THREE.CanvasTexture(canvas);
  texture.wrapS = THREE.RepeatWrapping;
  texture.wrapT = THREE.RepeatWrapping;
  texture.repeat.set(4, 4);
  return texture;
}

/**
 * Build 3D Model: RUSA TUTUL (Spotted Deer)
 */
function buildRusaTutul() {
  const group = new THREE.Group();
  group.name = 'RusaTutulCompanion';

  const spottedTexture = createDeerSpottedTexture();
  const deerMat = new THREE.MeshStandardMaterial({
    map: spottedTexture,
    roughness: 0.8,
    metalness: 0.1
  });

  const whiteMat = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.9 });
  const antlerMat = new THREE.MeshStandardMaterial({ color: 0xd4a373, roughness: 0.7 });
  const darkMat = new THREE.MeshStandardMaterial({ color: 0x1c1917, roughness: 0.4 });

  // Body / Torso
  const bodyGeo = new THREE.SphereGeometry(0.7, 16, 16);
  bodyGeo.scale(0.9, 1.0, 1.4);
  const body = new THREE.Mesh(bodyGeo, deerMat);
  body.position.set(0, 0, 0);
  group.add(body);

  // Chest / White Underbelly
  const bellyGeo = new THREE.SphereGeometry(0.5, 12, 12);
  bellyGeo.scale(0.7, 0.7, 1.1);
  const belly = new THREE.Mesh(bellyGeo, whiteMat);
  belly.position.set(0, -0.3, 0.1);
  group.add(belly);

  // Neck
  const neckGeo = new THREE.CylinderGeometry(0.25, 0.38, 0.8, 12);
  const neck = new THREE.Mesh(neckGeo, deerMat);
  neck.position.set(0, 0.55, 0.45);
  neck.rotation.x = Math.PI * 0.18;
  group.add(neck);

  // Head Group (for independent animation)
  const headGroup = new THREE.Group();
  headGroup.position.set(0, 0.95, 0.7);

  // Deer Cranium & Muzzle
  const headGeo = new THREE.ConeGeometry(0.32, 0.7, 12);
  headGeo.rotateX(-Math.PI * 0.4);
  const head = new THREE.Mesh(headGeo, deerMat);
  headGroup.add(head);

  // Nose tip
  const noseGeo = new THREE.SphereGeometry(0.08, 8, 8);
  const nose = new THREE.Mesh(noseGeo, darkMat);
  nose.position.set(0, -0.05, 0.36);
  headGroup.add(nose);

  // Eyes (Left and Right)
  const eyeGeo = new THREE.SphereGeometry(0.065, 8, 8);
  const leftEye = new THREE.Mesh(eyeGeo, darkMat);
  leftEye.position.set(0.18, 0.08, 0.05);
  const rightEye = new THREE.Mesh(eyeGeo, darkMat);
  rightEye.position.set(-0.18, 0.08, 0.05);
  headGroup.add(leftEye, rightEye);

  // Ears (Left and Right)
  const earGeo = new THREE.ConeGeometry(0.12, 0.45, 8);
  earGeo.scale(1.2, 1.0, 0.4);

  const leftEar = new THREE.Mesh(earGeo, deerMat);
  leftEar.position.set(0.28, 0.28, -0.15);
  leftEar.rotation.set(-0.2, 0.2, -0.6);

  const rightEar = new THREE.Mesh(earGeo, deerMat);
  rightEar.position.set(-0.28, 0.28, -0.15);
  rightEar.rotation.set(-0.2, -0.2, 0.6);
  headGroup.add(leftEar, rightEar);

  // Branched Antlers (3 prongs on each side)
  function createAntlerBranch(isRight = false) {
    const antler = new THREE.Group();
    const sign = isRight ? 1 : -1;

    // Main beam
    const beamGeo = new THREE.CylinderGeometry(0.035, 0.05, 0.65, 6);
    const beam = new THREE.Mesh(beamGeo, antlerMat);
    beam.position.set(0, 0.3, 0);
    beam.rotation.z = sign * -0.35;
    beam.rotation.x = -0.2;
    antler.add(beam);

    // Brow tine
    const tine1Geo = new THREE.CylinderGeometry(0.02, 0.035, 0.25, 6);
    const tine1 = new THREE.Mesh(tine1Geo, antlerMat);
    tine1.position.set(sign * 0.1, 0.22, 0.1);
    tine1.rotation.set(0.6, sign * 0.3, sign * -0.5);
    antler.add(tine1);

    // Crown fork
    const tine2Geo = new THREE.CylinderGeometry(0.02, 0.03, 0.3, 6);
    const tine2 = new THREE.Mesh(tine2Geo, antlerMat);
    tine2.position.set(sign * 0.2, 0.55, -0.05);
    tine2.rotation.set(-0.4, sign * 0.4, sign * -0.8);
    antler.add(tine2);

    antler.position.set(sign * 0.14, 0.22, -0.1);
    return antler;
  }

  headGroup.add(createAntlerBranch(false), createAntlerBranch(true));
  group.add(headGroup);

  // Legs (companion sitting/perched pose)
  const legGeo = new THREE.CylinderGeometry(0.08, 0.06, 0.6, 8);
  const leftLeg = new THREE.Mesh(legGeo, deerMat);
  leftLeg.position.set(0.3, -0.5, 0.4);
  const rightLeg = new THREE.Mesh(legGeo, deerMat);
  rightLeg.position.set(-0.3, -0.5, 0.4);
  group.add(leftLeg, rightLeg);

  // Tail
  const tailGeo = new THREE.ConeGeometry(0.08, 0.25, 6);
  tailGeo.rotateX(Math.PI * 0.6);
  const tail = new THREE.Mesh(tailGeo, whiteMat);
  tail.position.set(0, 0.1, -0.9);
  group.add(tail);

  return {
    group,
    head: headGroup,
    animate(time) {
      // Gentle breathing idle
      body.scale.y = 1.0 + Math.sin(time * 2.5) * 0.03;
      body.scale.x = 0.9 + Math.sin(time * 2.5) * 0.02;
      // Head subtle curiosity bob
      headGroup.rotation.y = Math.sin(time * 1.2) * 0.12;
      headGroup.rotation.x = Math.sin(time * 1.8) * 0.06;
      tail.rotation.y = Math.sin(time * 4) * 0.2;
    }
  };
}

/**
 * Build 3D Model: RUSA BIASA / JAWA (Plain Sambar / Javan Deer)
 */
function buildRusaBiasa() {
  const group = new THREE.Group();
  group.name = 'RusaBiasaCompanion';

  const plainDeerMat = new THREE.MeshStandardMaterial({
    color: 0x603813,
    roughness: 0.85,
    metalness: 0.05
  });

  const darkFurMat = new THREE.MeshStandardMaterial({ color: 0x3e230c, roughness: 0.9 });
  const antlerMat = new THREE.MeshStandardMaterial({ color: 0x8d6e63, roughness: 0.6 });
  const darkMat = new THREE.MeshStandardMaterial({ color: 0x1a1a1a, roughness: 0.3 });

  // Sturdy Torso
  const bodyGeo = new THREE.SphereGeometry(0.75, 16, 16);
  bodyGeo.scale(0.95, 1.05, 1.45);
  const body = new THREE.Mesh(bodyGeo, plainDeerMat);
  group.add(body);

  // Muscular Neck
  const neckGeo = new THREE.CylinderGeometry(0.28, 0.42, 0.85, 12);
  const neck = new THREE.Mesh(neckGeo, plainDeerMat);
  neck.position.set(0, 0.6, 0.45);
  neck.rotation.x = Math.PI * 0.2;
  group.add(neck);

  // Head Group
  const headGroup = new THREE.Group();
  headGroup.position.set(0, 1.02, 0.72);

  const headGeo = new THREE.ConeGeometry(0.35, 0.75, 12);
  headGeo.rotateX(-Math.PI * 0.42);
  const head = new THREE.Mesh(headGeo, plainDeerMat);
  headGroup.add(head);

  // Darker snout
  const muzzleGeo = new THREE.SphereGeometry(0.18, 10, 10);
  muzzleGeo.scale(0.8, 0.7, 1.2);
  const muzzle = new THREE.Mesh(muzzleGeo, darkFurMat);
  muzzle.position.set(0, -0.06, 0.32);
  headGroup.add(muzzle);

  // Nose tip
  const noseGeo = new THREE.SphereGeometry(0.08, 8, 8);
  const nose = new THREE.Mesh(noseGeo, darkMat);
  nose.position.set(0, -0.05, 0.44);
  headGroup.add(nose);

  // Eyes
  const eyeGeo = new THREE.SphereGeometry(0.065, 8, 8);
  const leftEye = new THREE.Mesh(eyeGeo, darkMat);
  leftEye.position.set(0.19, 0.09, 0.05);
  const rightEye = new THREE.Mesh(eyeGeo, darkMat);
  rightEye.position.set(-0.19, 0.09, 0.05);
  headGroup.add(leftEye, rightEye);

  // Sturdy Ears
  const earGeo = new THREE.ConeGeometry(0.13, 0.48, 8);
  earGeo.scale(1.3, 1.0, 0.4);
  const leftEar = new THREE.Mesh(earGeo, plainDeerMat);
  leftEar.position.set(0.3, 0.3, -0.16);
  leftEar.rotation.set(-0.25, 0.25, -0.65);
  const rightEar = new THREE.Mesh(earGeo, plainDeerMat);
  rightEar.position.set(-0.3, 0.3, -0.16);
  rightEar.rotation.set(-0.25, -0.25, 0.65);
  headGroup.add(leftEar, rightEar);

  // Heavy Antlers
  function createSturdyAntlers(isRight = false) {
    const ant = new THREE.Group();
    const sign = isRight ? 1 : -1;

    const mainGeo = new THREE.CylinderGeometry(0.045, 0.06, 0.75, 7);
    const main = new THREE.Mesh(mainGeo, antlerMat);
    main.position.set(0, 0.35, 0);
    main.rotation.z = sign * -0.32;
    main.rotation.x = -0.25;
    ant.add(main);

    const fork1Geo = new THREE.CylinderGeometry(0.03, 0.04, 0.32, 6);
    const fork1 = new THREE.Mesh(fork1Geo, antlerMat);
    fork1.position.set(sign * 0.12, 0.3, 0.12);
    fork1.rotation.set(0.5, sign * 0.2, sign * -0.6);
    ant.add(fork1);

    const fork2Geo = new THREE.CylinderGeometry(0.025, 0.035, 0.35, 6);
    const fork2 = new THREE.Mesh(fork2Geo, antlerMat);
    fork2.position.set(sign * 0.22, 0.68, -0.06);
    fork2.rotation.set(-0.35, sign * 0.3, sign * -0.9);
    ant.add(fork2);

    ant.position.set(sign * 0.16, 0.24, -0.1);
    return ant;
  }

  headGroup.add(createSturdyAntlers(false), createSturdyAntlers(true));
  group.add(headGroup);

  return {
    group,
    head: headGroup,
    animate(time) {
      body.scale.y = 1.05 + Math.sin(time * 2.2) * 0.025;
      headGroup.rotation.y = Math.sin(time * 0.9) * 0.15;
      headGroup.rotation.x = Math.sin(time * 1.5) * 0.05;
    }
  };
}

/**
 * Build 3D Model: IGUANA HIJAU (Green Iguana)
 */
function buildIguana() {
  const group = new THREE.Group();
  group.name = 'IguanaCompanion';

  const iguanaTexture = createIguanaScalesTexture();
  const iguanaMat = new THREE.MeshStandardMaterial({
    map: iguanaTexture,
    roughness: 0.6,
    metalness: 0.15
  });

  const spineMat = new THREE.MeshStandardMaterial({ color: 0x84cc16, roughness: 0.5 });
  const dewlapMat = new THREE.MeshStandardMaterial({ color: 0x4ade80, roughness: 0.7 });
  const eyeMat = new THREE.MeshStandardMaterial({ color: 0xeab308, roughness: 0.3 });
  const pupilMat = new THREE.MeshStandardMaterial({ color: 0x0f172a, roughness: 0.2 });

  // Elongated Reptilian Torso
  const bodyGeo = new THREE.CylinderGeometry(0.35, 0.38, 1.4, 12);
  bodyGeo.rotateX(Math.PI * 0.5);
  bodyGeo.scale(1.1, 0.85, 1.0);
  const body = new THREE.Mesh(bodyGeo, iguanaMat);
  group.add(body);

  // Dorsal Spines along back
  const spineGroup = new THREE.Group();
  for (let z = -0.6; z <= 0.6; z += 0.12) {
    const spineGeo = new THREE.ConeGeometry(0.04, 0.18, 4);
    const spine = new THREE.Mesh(spineGeo, spineMat);
    spine.position.set(0, 0.32, z);
    spine.rotation.x = -0.2;
    spineGroup.add(spine);
  }
  group.add(spineGroup);

  // Head Group
  const headGroup = new THREE.Group();
  headGroup.position.set(0, 0.2, 0.85);

  const headGeo = new THREE.ConeGeometry(0.32, 0.65, 10);
  headGeo.rotateX(-Math.PI * 0.45);
  headGeo.scale(1.1, 0.8, 1.0);
  const head = new THREE.Mesh(headGeo, iguanaMat);
  headGroup.add(head);

  // Large Throat Fan (Dewlap)
  const dewlapGeo = new THREE.BoxGeometry(0.05, 0.45, 0.4);
  dewlapGeo.rotateX(0.3);
  const dewlap = new THREE.Mesh(dewlapGeo, dewlapMat);
  dewlap.position.set(0, -0.32, 0.05);
  headGroup.add(dewlap);

  // Eyes with vertical pupil
  function createIguanaEye(isRight = false) {
    const eyeG = new THREE.Group();
    const sign = isRight ? 1 : -1;

    const base = new THREE.Mesh(new THREE.SphereGeometry(0.08, 8, 8), eyeMat);
    const pupil = new THREE.Mesh(new THREE.BoxGeometry(0.02, 0.11, 0.05), pupilMat);
    pupil.position.z = 0.06;
    eyeG.add(base, pupil);
    eyeG.position.set(sign * 0.22, 0.08, 0.12);
    return eyeG;
  }
  headGroup.add(createIguanaEye(false), createIguanaEye(true));

  // Parietal "Third Eye" scale atop head
  const parietalEye = new THREE.Mesh(
    new THREE.SphereGeometry(0.035, 6, 6),
    new THREE.MeshStandardMaterial({ color: 0xdcfce7, roughness: 0.1, transparent: true, opacity: 0.85 })
  );
  parietalEye.position.set(0, 0.22, 0.05);
  headGroup.add(parietalEye);

  group.add(headGroup);

  // Curled Tail
  const tailGroup = new THREE.Group();
  tailGroup.position.set(0, -0.05, -0.7);
  const tail1 = new THREE.Mesh(new THREE.CylinderGeometry(0.2, 0.12, 0.7, 8), iguanaMat);
  tail1.rotation.x = -Math.PI * 0.4;
  tail1.position.set(0, 0, -0.3);
  const tail2 = new THREE.Mesh(new THREE.CylinderGeometry(0.12, 0.04, 0.7, 8), iguanaMat);
  tail2.rotation.x = -Math.PI * 0.6;
  tail2.position.set(0.1, 0.15, -0.8);
  tailGroup.add(tail1, tail2);
  group.add(tailGroup);

  return {
    group,
    head: headGroup,
    dewlap,
    tail: tailGroup,
    animate(time) {
      // Dewlap breathing pulse
      dewlap.scale.y = 1.0 + Math.sin(time * 3) * 0.15;
      dewlap.scale.z = 1.0 + Math.sin(time * 3) * 0.1;
      // Head tilt
      headGroup.rotation.y = Math.sin(time * 1.0) * 0.12;
      headGroup.rotation.z = Math.sin(time * 1.5) * 0.05;
      // Tail gentle sway
      tailGroup.rotation.y = Math.sin(time * 2.0) * 0.2;
    }
  };
}

/**
 * Build 3D Model: BURUNG MERAK (Peafowl)
 */
function buildMerak() {
  const group = new THREE.Group();
  group.name = 'MerakCompanion';

  const peacockTailTexture = createPeacockTailTexture();

  const bodyMat = new THREE.MeshStandardMaterial({
    color: 0x0891b2,
    roughness: 0.35,
    metalness: 0.6
  });

  const fanMat = new THREE.MeshStandardMaterial({
    map: peacockTailTexture,
    roughness: 0.5,
    metalness: 0.2,
    side: THREE.DoubleSide
  });

  const beakMat = new THREE.MeshStandardMaterial({ color: 0xd97706, roughness: 0.5 });
  const darkMat = new THREE.MeshStandardMaterial({ color: 0x0f172a, roughness: 0.2 });

  // Iridescent Torso
  const bodyGeo = new THREE.SphereGeometry(0.5, 16, 16);
  bodyGeo.scale(0.85, 1.1, 1.3);
  const body = new THREE.Mesh(bodyGeo, bodyMat);
  group.add(body);

  // Slender S-curve Neck
  const neckGeo = new THREE.CylinderGeometry(0.16, 0.24, 0.75, 12);
  const neck = new THREE.Mesh(neckGeo, bodyMat);
  neck.position.set(0, 0.55, 0.35);
  neck.rotation.x = Math.PI * 0.15;
  group.add(neck);

  // Head Group
  const headGroup = new THREE.Group();
  headGroup.position.set(0, 0.95, 0.55);

  const headGeo = new THREE.SphereGeometry(0.22, 12, 12);
  headGeo.scale(0.9, 1.0, 1.2);
  const head = new THREE.Mesh(headGeo, bodyMat);
  headGroup.add(head);

  // Slender Beak
  const beakGeo = new THREE.ConeGeometry(0.08, 0.3, 8);
  beakGeo.rotateX(Math.PI * 0.5);
  const beak = new THREE.Mesh(beakGeo, beakMat);
  beak.position.set(0, -0.04, 0.3);
  headGroup.add(beak);

  // Eyes
  const eyeGeo = new THREE.SphereGeometry(0.045, 8, 8);
  const leftEye = new THREE.Mesh(eyeGeo, darkMat);
  leftEye.position.set(0.14, 0.06, 0.1);
  const rightEye = new THREE.Mesh(eyeGeo, darkMat);
  rightEye.position.set(-0.14, 0.06, 0.1);
  headGroup.add(leftEye, rightEye);

  // Crest Fan (Mahkota Jambul di Kepala)
  const crestGroup = new THREE.Group();
  for (let i = -3; i <= 3; i++) {
    const stemGeo = new THREE.CylinderGeometry(0.008, 0.008, 0.2, 4);
    const stem = new THREE.Mesh(stemGeo, beakMat);
    const tip = new THREE.Mesh(new THREE.SphereGeometry(0.03, 6, 6), bodyMat);
    tip.position.y = 0.1;
    const feather = new THREE.Group();
    feather.add(stem, tip);
    feather.rotation.z = (i * 0.18);
    feather.position.set(i * 0.02, 0.22, -0.02);
    crestGroup.add(feather);
  }
  headGroup.add(crestGroup);
  group.add(headGroup);

  // Spectacular Expanded Tail Fan
  const fanGeo = new THREE.CircleGeometry(1.4, 24, 0, Math.PI);
  const fan = new THREE.Mesh(fanGeo, fanMat);
  fan.position.set(0, 0.4, -0.55);
  fan.rotation.x = -Math.PI * 0.15;
  fan.rotation.y = Math.PI;
  group.add(fan);

  return {
    group,
    head: headGroup,
    fan,
    animate(time) {
      // Gentle fan shimmer
      fan.rotation.z = Math.sin(time * 2.0) * 0.04;
      fan.scale.y = 1.0 + Math.sin(time * 2.5) * 0.03;
      // Head regal turn
      headGroup.rotation.y = Math.sin(time * 1.3) * 0.18;
      headGroup.rotation.x = Math.sin(time * 1.8) * 0.07;
    }
  };
}

/**
 * Build 3D Model: BURUNG DARA / MERPATI (Rock Dove / Pigeon)
 */
function buildBurungDara() {
  const group = new THREE.Group();
  group.name = 'BurungDaraCompanion';

  const bodyMat = new THREE.MeshStandardMaterial({
    color: 0x64748b,
    roughness: 0.7,
    metalness: 0.1
  });

  const shimmerMat = new THREE.MeshStandardMaterial({
    color: 0x8b5cf6,
    roughness: 0.3,
    metalness: 0.4
  });

  const wingBarMat = new THREE.MeshStandardMaterial({ color: 0x1e293b, roughness: 0.8 });
  const beakMat = new THREE.MeshStandardMaterial({ color: 0xfca5a5, roughness: 0.4 });
  const cereMat = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.9 });
  const eyeMat = new THREE.MeshStandardMaterial({ color: 0xf97316, roughness: 0.2 });

  // Plump Pigeon Body
  const bodyGeo = new THREE.SphereGeometry(0.5, 16, 16);
  bodyGeo.scale(0.9, 1.0, 1.3);
  const body = new THREE.Mesh(bodyGeo, bodyMat);
  group.add(body);

  // Iridescent Shimmer Collar on Neck
  const neckGeo = new THREE.CylinderGeometry(0.22, 0.32, 0.5, 12);
  const neck = new THREE.Mesh(neckGeo, shimmerMat);
  neck.position.set(0, 0.45, 0.35);
  neck.rotation.x = Math.PI * 0.22;
  group.add(neck);

  // Head Group
  const headGroup = new THREE.Group();
  headGroup.position.set(0, 0.75, 0.55);

  const headGeo = new THREE.SphereGeometry(0.24, 12, 12);
  headGeo.scale(0.85, 0.95, 1.1);
  const head = new THREE.Mesh(headGeo, bodyMat);
  headGroup.add(head);

  // Paruh & Tonjolan Berdaging (Cere)
  const beakGeo = new THREE.ConeGeometry(0.06, 0.24, 8);
  beakGeo.rotateX(Math.PI * 0.5);
  const beak = new THREE.Mesh(beakGeo, beakMat);
  beak.position.set(0, -0.04, 0.25);
  headGroup.add(beak);

  // Cere (White fleshy cere bump at bill base)
  const cereGeo = new THREE.SphereGeometry(0.06, 8, 8);
  cereGeo.scale(0.9, 0.6, 1.0);
  const cere = new THREE.Mesh(cereGeo, cereMat);
  cere.position.set(0, 0.02, 0.18);
  headGroup.add(cere);

  // Orange Pigeon Eyes
  const eyeGeo = new THREE.SphereGeometry(0.05, 8, 8);
  const leftEye = new THREE.Mesh(eyeGeo, eyeMat);
  leftEye.position.set(0.16, 0.06, 0.08);
  const rightEye = new THREE.Mesh(eyeGeo, eyeMat);
  rightEye.position.set(-0.16, 0.06, 0.08);
  headGroup.add(leftEye, rightEye);

  group.add(headGroup);

  // Folded Wings with Black Bars
  function createWing(isRight = false) {
    const wingG = new THREE.Group();
    const sign = isRight ? 1 : -1;

    const wingMesh = new THREE.Mesh(new THREE.BoxGeometry(0.08, 0.45, 0.8), bodyMat);
    wingMesh.rotation.set(0.2, 0, sign * -0.2);

    const bar1 = new THREE.Mesh(new THREE.BoxGeometry(0.09, 0.05, 0.5), wingBarMat);
    bar1.position.set(0, -0.05, 0.1);
    const bar2 = new THREE.Mesh(new THREE.BoxGeometry(0.09, 0.05, 0.4), wingBarMat);
    bar2.position.set(0, -0.15, 0.05);

    wingG.add(wingMesh, bar1, bar2);
    wingG.position.set(sign * 0.42, 0.05, -0.1);
    return wingG;
  }
  const leftWing = createWing(false);
  const rightWing = createWing(true);
  group.add(leftWing, rightWing);

  // Tail
  const tailGeo = new THREE.BoxGeometry(0.3, 0.06, 0.5);
  const tail = new THREE.Mesh(tailGeo, bodyMat);
  tail.position.set(0, 0, -0.75);
  tail.rotation.x = -0.25;
  group.add(tail);

  return {
    group,
    head: headGroup,
    animate(time) {
      // Classic pigeon head bob
      headGroup.position.z = 0.55 + Math.sin(time * 4) * 0.06;
      headGroup.position.y = 0.75 + Math.abs(Math.cos(time * 4)) * 0.03;
      leftWing.rotation.z = Math.sin(time * 3) * 0.05;
      rightWing.rotation.z = -Math.sin(time * 3) * 0.05;
    }
  };
}

/**
 * Build 3D Model: ANGSA PUTIH (Mute Swan)
 */
function buildAngsa() {
  const group = new THREE.Group();
  group.name = 'AngsaCompanion';

  const whiteMat = new THREE.MeshStandardMaterial({
    color: 0xffffff,
    roughness: 0.65,
    metalness: 0.05
  });

  const billMat = new THREE.MeshStandardMaterial({ color: 0xf97316, roughness: 0.4 });
  const knobMat = new THREE.MeshStandardMaterial({ color: 0x0f172a, roughness: 0.3 });

  // Floating Swan Body
  const bodyGeo = new THREE.SphereGeometry(0.65, 16, 16);
  bodyGeo.scale(0.9, 0.75, 1.4);
  const body = new THREE.Mesh(bodyGeo, whiteMat);
  group.add(body);

  // Elegant S-shaped Neck constructed with joints
  const neckGroup = new THREE.Group();
  neckGroup.position.set(0, 0.3, 0.5);

  const curvePoints = [
    new THREE.Vector3(0, 0, 0),
    new THREE.Vector3(0, 0.4, 0.15),
    new THREE.Vector3(0, 0.8, -0.05),
    new THREE.Vector3(0, 1.15, 0.15)
  ];
  const curve = new THREE.CatmullRomCurve3(curvePoints);
  const neckGeo = new THREE.TubeGeometry(curve, 20, 0.12, 10, false);
  const neck = new THREE.Mesh(neckGeo, whiteMat);
  neckGroup.add(neck);

  // Swan Head at top of S curve
  const headGroup = new THREE.Group();
  headGroup.position.set(0, 1.15, 0.15);

  const headGeo = new THREE.SphereGeometry(0.18, 12, 12);
  headGeo.scale(0.85, 0.95, 1.3);
  const head = new THREE.Mesh(headGeo, whiteMat);
  headGroup.add(head);

  // Bright Orange Bill
  const billGeo = new THREE.ConeGeometry(0.09, 0.35, 8);
  billGeo.rotateX(Math.PI * 0.48);
  billGeo.scale(1.1, 0.6, 1.0);
  const bill = new THREE.Mesh(billGeo, billMat);
  bill.position.set(0, -0.04, 0.32);
  headGroup.add(bill);

  // Black Basal Knob & Lores (Cirinya Mute Swan)
  const knobGeo = new THREE.SphereGeometry(0.07, 8, 8);
  const knob = new THREE.Mesh(knobGeo, knobMat);
  knob.position.set(0, 0.05, 0.2);
  headGroup.add(knob);

  // Eyes
  const eyeGeo = new THREE.SphereGeometry(0.04, 8, 8);
  const leftEye = new THREE.Mesh(eyeGeo, knobMat);
  leftEye.position.set(0.12, 0.05, 0.1);
  const rightEye = new THREE.Mesh(eyeGeo, knobMat);
  rightEye.position.set(-0.12, 0.05, 0.1);
  headGroup.add(leftEye, rightEye);

  neckGroup.add(headGroup);
  group.add(neckGroup);

  // Upturned Feathered Tail
  const tailGeo = new THREE.ConeGeometry(0.18, 0.45, 6);
  tailGeo.rotateX(-Math.PI * 0.35);
  const tail = new THREE.Mesh(tailGeo, whiteMat);
  tail.position.set(0, 0.3, -0.85);
  group.add(tail);

  return {
    group,
    neck: neckGroup,
    head: headGroup,
    animate(time) {
      // Graceful floating undulation
      body.position.y = Math.sin(time * 1.5) * 0.04;
      neckGroup.rotation.y = Math.sin(time * 1.0) * 0.12;
      headGroup.rotation.x = Math.sin(time * 1.8) * 0.06;
    }
  };
}

/**
 * Helper to build procedural model fallback
 */
function buildProceduralAnimal(animalKey) {
  switch (animalKey) {
    case 'rusa_tutul':
      return buildRusaTutul();
    case 'rusa_biasa':
      return buildRusaBiasa();
    case 'iguana':
      return buildIguana();
    case 'merak':
      return buildMerak();
    case 'burung_dara':
      return buildBurungDara();
    case 'angsa':
      return buildAngsa();
    case 'ayam':
      return buildBurungDara();
    case 'bebek':
      return buildAngsa();
    default:
      return buildRusaTutul();
  }
}

/**
 * Normalize scale, center pivot, enable shadows, and bind AnimationMixer for loaded GLB/FBX models
 */
function prepareCustomModel(rootObj, animations = []) {
  const wrapper = new THREE.Group();
  wrapper.add(rootObj);

  const box = new THREE.Box3().setFromObject(rootObj);
  const size = new THREE.Vector3();
  box.getSize(size);
  const maxDim = Math.max(size.x, size.y, size.z);

  if (maxDim > 0) {
    const targetScale = 1.55 / maxDim;
    rootObj.scale.multiplyScalar(targetScale);
  }

  // Recompute centered bounding box after scaling so pivot sits cleanly at origin
  const scaledBox = new THREE.Box3().setFromObject(rootObj);
  const center = new THREE.Vector3();
  scaledBox.getCenter(center);
  rootObj.position.sub(center);

  rootObj.traverse((child) => {
    if (child.isMesh) {
      child.castShadow = true;
      child.receiveShadow = true;
    }
  });

  let mixer = null;
  if (animations && animations.length > 0) {
    mixer = new THREE.AnimationMixer(rootObj);
    const action = mixer.clipAction(animations[0]);
    action.play();
    console.log(`🎬 Animasi 3D terdeteksi (${animations.length} klip), memutar: "${animations[0].name || 'Action'}"`);
  }

  return { modelGroup: wrapper, mixer };
}

/**
 * Attempt to load GLB model first (public/assets/models/glb/), then FBX fallback
 */
function tryLoadCustomAnimalModel(animalKey, onLoaded, onError) {
  const glbFile = ANIMAL_GLB_MAP[animalKey];
  const fbxFile = ANIMAL_FBX_MAP[animalKey];

  const glbCandidates = glbFile
    ? [`/assets/models/glb/${glbFile}`, `/assets/models/${glbFile}`]
    : [];
  const fbxCandidates = fbxFile
    ? [`/assets/models/fbx/${fbxFile}`, `/assets/models/${fbxFile}`]
    : [];

  const gltfLoader = new GLTFLoader();
  const fbxLoader = new FBXLoader();

  function tryNextFbx(idx) {
    if (idx >= fbxCandidates.length) {
      onError(new Error(`Tidak ditemukan model GLB atau FBX untuk ${animalKey}`));
      return;
    }
    const url = fbxCandidates[idx];
    fbxLoader.load(
      url,
      (fbx) => {
        console.log(`✅ [3D Animal Companion] Berhasil memuat model FBX: ${url}`);
        const prepared = prepareCustomModel(fbx, fbx.animations);
        onLoaded({ ...prepared, format: 'fbx' });
      },
      undefined,
      () => tryNextFbx(idx + 1)
    );
  }

  function tryNextGlb(idx) {
    if (idx >= glbCandidates.length) {
      tryNextFbx(0);
      return;
    }
    const url = glbCandidates[idx];
    gltfLoader.load(
      url,
      (gltf) => {
        console.log(`✅ [3D Animal Companion] Berhasil memuat model GLB: ${url}`);
        const prepared = prepareCustomModel(gltf.scene, gltf.animations);
        onLoaded({ ...prepared, format: 'glb' });
      },
      undefined,
      () => tryNextGlb(idx + 1)
    );
  }

  tryNextGlb(0);
}

/**
 * Factory dispatcher to build animal 3D companion by key.
 * 1. Instantly creates and renders the procedural model container.
 * 2. In the background, checks public/assets/models/glb/<animal>.glb (and FBX fallback).
 * 3. Once GLB/FBX is loaded, smoothly replaces procedural meshes with the custom 3D model!
 */
export function createAnimalCompanion(animalKey) {
  const containerGroup = new THREE.Group();
  containerGroup.name = `CompanionContainer_${animalKey}`;

  const procedural = buildProceduralAnimal(animalKey);
  containerGroup.add(procedural.group);

  let activeMixer = null;
  let customModelGroup = null;
  let isUsingCustom = false;

  tryLoadCustomAnimalModel(
    animalKey,
    ({ modelGroup, mixer }) => {
      containerGroup.remove(procedural.group);
      containerGroup.add(modelGroup);
      customModelGroup = modelGroup;
      activeMixer = mixer;
      isUsingCustom = true;
    },
    () => {
      console.log(`ℹ️ Berkas GLB (${ANIMAL_GLB_MAP[animalKey]}) belum ada di public/assets/models/glb/, menggunakan model 3D bawaan.`);
    }
  );

  return {
    group: containerGroup,
    animate(time, delta = 0.016) {
      if (isUsingCustom) {
        if (activeMixer) {
          activeMixer.update(delta);
        } else if (customModelGroup) {
          // Gentle idle hover if GLB/FBX has no embedded animation clip
          customModelGroup.position.y = Math.sin(time * 2.0) * 0.04;
          customModelGroup.rotation.y = Math.sin(time * 1.1) * 0.08;
        }
      } else if (typeof procedural.animate === 'function') {
        procedural.animate(time, delta);
      }
    }
  };
}

