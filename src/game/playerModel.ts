import * as THREE from 'three';
import { ProceduralTextureSet } from './textures';

export interface PlayerJoints {
  root: THREE.Group;
  rollPivot: THREE.Group;
  pelvis: THREE.Bone;
  spine: THREE.Bone;
  chest: THREE.Bone;
  neck: THREE.Bone;
  head: THREE.Bone;
  leftShoulder: THREE.Bone;
  leftElbow: THREE.Bone;
  leftHand: THREE.Bone;
  rightShoulder: THREE.Bone;
  rightElbow: THREE.Bone;
  rightHand: THREE.Bone;
  leftHip: THREE.Bone;
  leftKnee: THREE.Bone;
  leftFoot: THREE.Bone;
  rightHip: THREE.Bone;
  rightKnee: THREE.Bone;
  rightFoot: THREE.Bone;
  contactShadow: THREE.Mesh;
}

export interface PlayerRig {
  joints: PlayerJoints;
  skeleton: THREE.Skeleton;
  skinnedMeshes: THREE.SkinnedMesh[];
  applyBodyStats: (muscle: number, fat: number) => void;
  updateDuffelPhysics: (
    pitch: number,
    roll: number,
    yaw: number,
    bounceY: number,
    swayX: number,
    swayZ: number
  ) => void;
  dispose: () => void;
}

export interface HumanoidDummyRig {
  joints: PlayerJoints;
  skeleton: THREE.Skeleton;
  skinnedMeshes: THREE.SkinnedMesh[];
  dispose: () => void;
}

function makeClosedLathe(
  points: [number, number][],
  segments = 12,
  phiStart = 0,
  phiLength = Math.PI * 2
): THREE.LatheGeometry {
  const vecs = points.map(([r, y]) => new THREE.Vector2(r, y));
  return new THREE.LatheGeometry(vecs, segments, phiStart, phiLength);
}

function sampleLatheProfileRadius(points: [number, number][], y: number): number {
  if (y <= points[0][1]) return points[0][0];
  for (let i = 1; i < points.length; i++) {
    const [r0, y0] = points[i - 1];
    const [r1, y1] = points[i];
    if (y <= y1) {
      const t = (y - y0) / Math.max(1e-5, y1 - y0);
      return THREE.MathUtils.lerp(r0, r1, t);
    }
  }
  return points[points.length - 1][0];
}

function captureBasePositions(geo: THREE.BufferGeometry): Float32Array {
  return new Float32Array((geo.getAttribute('position') as THREE.BufferAttribute).array);
}

function weldLatheSeamNormals(
  geo: THREE.BufferGeometry,
  radialSegs: number,
  profileLen: number
): void {
  const normAttr = geo.getAttribute('normal') as THREE.BufferAttribute | undefined;
  if (!normAttr) return;
  const arr = normAttr.array as Float32Array;
  for (let j = 0; j < profileLen; j++) {
    const i0 = j * 3;
    const i1 = (radialSegs * profileLen + j) * 3;
    if (i1 + 2 >= arr.length) break;
    const nx = arr[i0] + arr[i1];
    const ny = arr[i0 + 1] + arr[i1 + 1];
    const nz = arr[i0 + 2] + arr[i1 + 2];
    const len = Math.hypot(nx, ny, nz) || 1;
    arr[i0] = arr[i1] = nx / len;
    arr[i0 + 1] = arr[i1 + 1] = ny / len;
    arr[i0 + 2] = arr[i1 + 2] = nz / len;
  }
  normAttr.needsUpdate = true;
}

function offsetGeometry(geo: THREE.BufferGeometry, dx: number, dy: number, dz: number): void {
  const posAttr = geo.getAttribute('position') as THREE.BufferAttribute;
  const arr = posAttr.array as Float32Array;
  for (let i = 0; i < arr.length; i += 3) {
    arr[i] += dx;
    arr[i + 1] += dy;
    arr[i + 2] += dz;
  }
  posAttr.needsUpdate = true;
  geo.computeBoundingBox();
  geo.computeBoundingSphere();
}

type BoneWeightPair = [number, number];

function applySkinWeights(
  geo: THREE.BufferGeometry,
  getWeights: (x: number, y: number, z: number, out: BoneWeightPair[]) => void
): void {
  const posAttr = geo.getAttribute('position') as THREE.BufferAttribute;
  const arr = posAttr.array as Float32Array;
  const count = posAttr.count;
  const skinIndices = new Uint16Array(count * 4);
  const skinWeights = new Float32Array(count * 4);
  const pairs: BoneWeightPair[] = [];

  for (let v = 0; v < count; v++) {
    pairs.length = 0;
    const p = v * 3;
    getWeights(arr[p], arr[p + 1], arr[p + 2], pairs);

    let sum = 0;
    for (let k = 0; k < pairs.length; k++) {
      if (pairs[k][1] > 1e-6) sum += pairs[k][1];
    }
    if (sum <= 1e-6) {
      skinIndices[v * 4] = 0;
      skinWeights[v * 4] = 1;
      continue;
    }

    if (pairs.length > 4) {
      pairs.sort((a, b) => b[1] - a[1]);
      pairs.length = 4;
      sum = 0;
      for (let k = 0; k < pairs.length; k++) sum += Math.max(0, pairs[k][1]);
    }

    const invSum = 1 / sum;
    const base = v * 4;
    for (let k = 0; k < 4; k++) {
      if (k < pairs.length && pairs[k][1] > 1e-6) {
        skinIndices[base + k] = pairs[k][0];
        skinWeights[base + k] = pairs[k][1] * invSum;
      } else {
        skinIndices[base + k] = 0;
        skinWeights[base + k] = 0;
      }
    }
  }

  geo.setAttribute('skinIndex', new THREE.Uint16BufferAttribute(skinIndices, 4));
  geo.setAttribute('skinWeight', new THREE.Float32BufferAttribute(skinWeights, 4));
}

/**
 * Builds or updates in-place a closed, flat-profile webbing strap mesh hugging a curved 3D path around the torso.
 */
const _strapTang = new THREE.Vector3();
const _strapOut = new THREE.Vector3();
const _strapBinorm = new THREE.Vector3();
const _strapCenter = new THREE.Vector3();

function updateClosedStrapGeometry(
  geo: THREE.BufferGeometry,
  curve: THREE.CatmullRomCurve3,
  halfWidth: number,
  halfThickness: number,
  segments = 56
): void {
  let posAttr = geo.getAttribute('position') as THREE.BufferAttribute | undefined;
  const expectedVerts = segments * 4;
  if (!posAttr || posAttr.count !== expectedVerts) {
    const positions = new Float32Array(expectedVerts * 3);
    const indices: number[] = [];
    for (let i = 0; i < segments; i++) {
      const next = (i + 1) % segments;
      const b0 = i * 4;
      const b1 = next * 4;
      for (let s = 0; s < 4; s++) {
        const sNext = (s + 1) % 4;
        const v0 = b0 + s;
        const v1 = b0 + sNext;
        const v2 = b1 + sNext;
        const v3 = b1 + s;
        indices.push(v0, v1, v2, v0, v2, v3);
      }
    }
    posAttr = new THREE.BufferAttribute(positions, 3);
    geo.setAttribute('position', posAttr);
    geo.setIndex(indices);
  }

  const arr = posAttr.array as Float32Array;
  const corners: [number, number][] = [
    [halfWidth, halfThickness],
    [-halfWidth, halfThickness],
    [-halfWidth, -halfThickness],
    [halfWidth, -halfThickness],
  ];

  let ptr = 0;
  for (let i = 0; i < segments; i++) {
    const u = i / segments;
    curve.getPointAt(u, _strapCenter);
    curve.getTangentAt(u, _strapTang).normalize();

    _strapOut.set(_strapCenter.x, _strapCenter.y * 0.35, _strapCenter.z);
    if (_strapOut.lengthSq() < 1e-4) _strapOut.set(0, 1, 0);
    _strapOut.normalize();
    _strapOut.addScaledVector(_strapTang, -_strapOut.dot(_strapTang)).normalize();
    _strapBinorm.crossVectors(_strapTang, _strapOut).normalize();

    for (const [w, t] of corners) {
      arr[ptr++] = _strapCenter.x + _strapBinorm.x * w + _strapOut.x * t;
      arr[ptr++] = _strapCenter.y + _strapBinorm.y * w + _strapOut.y * t;
      arr[ptr++] = _strapCenter.z + _strapBinorm.z * w + _strapOut.z * t;
    }
  }

  posAttr.needsUpdate = true;
  geo.computeVertexNormals();
}

/**
 * Custom 2004 RenderWare / PS2-era low-poly slender articulated Street Duffel CJ rig:
 * - Fitted backwards green cap, connected wraparound shades, sculpted 3D cornrows & goatee
 * - Seamless black ribbed tank top covering shoulders & traps (zero radial UV shoulder holes)
 * - Body-hugging closed crossbody webbing strap anchored into olive-charcoal leather duffel hardware
 * - Yellow boxer waistband peeking cleanly over dark leather belt & baggy black jeans
 * - Yellow-laced low-top sneakers with flat grounded midsoles
 */
export function createPlayerRig(textures: ProceduralTextureSet): PlayerRig {
  const geometries: THREE.BufferGeometry[] = [];
  const materials: THREE.Material[] = [];

  const trackGeo = <T extends THREE.BufferGeometry>(g: T): T => {
    geometries.push(g);
    return g;
  };
  const trackMat = <T extends THREE.Material>(m: T): T => {
    materials.push(m);
    return m;
  };

  const skinMat = trackMat(
    new THREE.MeshStandardMaterial({
      color: 0x865439,
      roughness: 0.72,
      metalness: 0.02,
    })
  );

  const headMat = trackMat(
    new THREE.MeshStandardMaterial({
      map: textures.head,
      color: 0xffffff,
      roughness: 0.72,
      metalness: 0.02,
    })
  );

  const shadesMat = trackMat(
    new THREE.MeshStandardMaterial({
      color: 0x0b0c0e,
      roughness: 0.16,
      metalness: 0.82,
    })
  );

  const silverMat = trackMat(
    new THREE.MeshStandardMaterial({
      color: 0xc2c6cc,
      roughness: 0.25,
      metalness: 0.88,
    })
  );

  const goldMat = trackMat(
    new THREE.MeshStandardMaterial({
      color: 0xd8a83a,
      roughness: 0.24,
      metalness: 0.9,
    })
  );

  const armSkinMat = trackMat(
    new THREE.MeshStandardMaterial({
      color: 0x865439,
      bumpMap: textures.armBump,
      bumpScale: 0.003,
      roughness: 0.72,
      metalness: 0.02,
    })
  );

  const shirtMat = trackMat(
    new THREE.MeshStandardMaterial({
      map: textures.blackTank,
      bumpMap: textures.chestBump,
      bumpScale: 0.004,
      color: 0xffffff,
      roughness: 0.78,
      metalness: 0.02,
    })
  );

  const abdomenShirtMat = trackMat(
    new THREE.MeshStandardMaterial({
      map: textures.abdomenTank,
      bumpMap: textures.abdomenBump,
      bumpScale: 0.003,
      color: 0xffffff,
      roughness: 0.78,
      metalness: 0.02,
    })
  );

  const sleeveMat = trackMat(
    new THREE.MeshStandardMaterial({
      map: textures.teeSleeve,
      bumpMap: textures.sleeveBump,
      bumpScale: 0.004,
      color: 0xffffff,
      roughness: 0.78,
      metalness: 0.02,
    })
  );

  const yellowBandMat = trackMat(
    new THREE.MeshStandardMaterial({
      color: 0xe3b124,
      roughness: 0.78,
      metalness: 0.02,
    })
  );

  const pelvisJeansMat = trackMat(
    new THREE.MeshStandardMaterial({
      map: textures.pelvisDenim,
      bumpMap: textures.denimBump,
      bumpScale: 0.0045,
      color: 0xffffff,
      roughness: 0.84,
      metalness: 0.02,
    })
  );

  const jeansMat = trackMat(
    new THREE.MeshStandardMaterial({
      map: textures.blackDenim,
      bumpMap: textures.denimBump,
      bumpScale: 0.0045,
      color: 0xffffff,
      roughness: 0.84,
      metalness: 0.02,
    })
  );

  const beltMat = trackMat(
    new THREE.MeshStandardMaterial({
      map: textures.beltTex,
      color: 0xffffff,
      roughness: 0.44,
      metalness: 0.1,
    })
  );

  const shoeMat = trackMat(
    new THREE.MeshStandardMaterial({
      map: textures.sneakerYellow,
      color: 0xffffff,
      roughness: 0.62,
      metalness: 0.04,
    })
  );

  const shoeDarkMat = trackMat(
    new THREE.MeshStandardMaterial({
      color: 0x16171c,
      roughness: 0.72,
      metalness: 0.03,
    })
  );

  const shoeLaceMat = trackMat(
    new THREE.MeshStandardMaterial({
      color: 0xe3b32c,
      roughness: 0.56,
      metalness: 0.02,
    })
  );

  const soleMat = trackMat(
    new THREE.MeshStandardMaterial({
      color: 0xeeebe3,
      roughness: 0.74,
      metalness: 0.0,
    })
  );

  const capMat = trackMat(
    new THREE.MeshStandardMaterial({
      color: 0x193d2d,
      roughness: 0.82,
      metalness: 0.02,
    })
  );

  const capBrimUnderMat = trackMat(
    new THREE.MeshStandardMaterial({
      color: 0x10271d,
      roughness: 0.88,
      metalness: 0.0,
    })
  );

  const capLogoMat = trackMat(
    new THREE.MeshStandardMaterial({
      map: textures.capBack,
      color: 0xffffff,
      roughness: 0.82,
      metalness: 0.02,
    })
  );

  const duffelMat = trackMat(
    new THREE.MeshStandardMaterial({
      map: textures.duffel,
      bumpMap: textures.duffelBump,
      bumpScale: 0.0045,
      color: 0xffffff,
      roughness: 0.58,
      metalness: 0.06,
    })
  );

  const duffelLeatherMat = trackMat(
    new THREE.MeshStandardMaterial({
      color: 0x261f19,
      roughness: 0.44,
      metalness: 0.08,
    })
  );

  const brassMat = trackMat(
    new THREE.MeshStandardMaterial({
      color: 0xc99f45,
      roughness: 0.26,
      metalness: 0.88,
    })
  );

  const strapMat = trackMat(
    new THREE.MeshStandardMaterial({
      color: 0x201d19,
      roughness: 0.68,
      metalness: 0.05,
    })
  );

  const shadowMat = trackMat(
    new THREE.MeshBasicMaterial({
      map: textures.contactShadow,
      transparent: true,
      depthWrite: false,
      opacity: 0.55,
    })
  );

  const root = new THREE.Group();
  root.name = 'CharacterRoot';

  const contactShadow = new THREE.Mesh(trackGeo(new THREE.PlaneGeometry(1.04, 1.04)), shadowMat);
  contactShadow.name = 'ContactShadow';
  contactShadow.rotation.x = -Math.PI / 2;
  contactShadow.position.y = 0.015;
  root.add(contactShadow);

  const rollPivot = new THREE.Group();
  rollPivot.name = 'MotionPivot';
  rollPivot.position.y = 0.94;
  root.add(rollPivot);

  // Standard Humanoid Bone Hierarchy (glTF / Unreal / Unity / Godot compatible)
  const BONE = {
    Hips: 0,
    Spine: 1,
    Chest: 2,
    Neck: 3,
    Head: 4,
    LeftUpperArm: 5,
    LeftForeArm: 6,
    LeftHand: 7,
    RightUpperArm: 8,
    RightForeArm: 9,
    RightHand: 10,
    LeftUpLeg: 11,
    LeftLeg: 12,
    LeftFoot: 13,
    RightUpLeg: 14,
    RightLeg: 15,
    RightFoot: 16,
  } as const;

  const makeBone = (name: string, x: number, y: number, z: number, parent: THREE.Object3D): THREE.Bone => {
    const b = new THREE.Bone();
    b.name = name;
    b.position.set(x, y, z);
    parent.add(b);
    return b;
  };

  const pelvis = makeBone('Hips', 0, 0, 0, rollPivot);
  const spine = makeBone('Spine', 0, 0.095, 0, pelvis);
  const chest = makeBone('Chest', 0, 0.22, 0, spine);
  const neck = makeBone('Neck', 0, 0.264, 0, chest);
  const head = makeBone('Head', 0, 0.088, 0, neck);

  const leftShoulder = makeBone('LeftUpperArm', 0.205, 0.21, 0, chest);
  const leftElbow = makeBone('LeftForeArm', 0, -0.265, 0, leftShoulder);
  const leftHand = makeBone('LeftHand', 0, -0.245, 0, leftElbow);

  const rightShoulder = makeBone('RightUpperArm', -0.205, 0.21, 0, chest);
  const rightElbow = makeBone('RightForeArm', 0, -0.265, 0, rightShoulder);
  const rightHand = makeBone('RightHand', 0, -0.245, 0, rightElbow);

  const leftHip = makeBone('LeftUpLeg', 0.096, -0.055, 0, pelvis);
  const leftKnee = makeBone('LeftLeg', 0, -0.415, 0, leftHip);
  const leftFoot = makeBone('LeftFoot', 0, -0.395, 0, leftKnee);

  const rightHip = makeBone('RightUpLeg', -0.096, -0.055, 0, pelvis);
  const rightKnee = makeBone('RightLeg', 0, -0.415, 0, rightHip);
  const rightFoot = makeBone('RightFoot', 0, -0.395, 0, rightKnee);

  const bones: THREE.Bone[] = [
    pelvis,
    spine,
    chest,
    neck,
    head,
    leftShoulder,
    leftElbow,
    leftHand,
    rightShoulder,
    rightElbow,
    rightHand,
    leftHip,
    leftKnee,
    leftFoot,
    rightHip,
    rightKnee,
    rightFoot,
  ];
  const skinnedMeshes: THREE.SkinnedMesh[] = [];

  // Spine/Chest bind-space Y offsets in rollPivot coordinates
  const spineBindY = 0.095;
  const chestBindY = 0.315;
  const neckBindY = 0.579;

  // Slender Pelvis / Baggy Sagging Jeans Seat (SkinnedMesh bound to Hips + subtle Spine blend at top rim)
  const pelvisProfile: [number, number][] = [
    [0.0, -0.145],
    [0.142, -0.115],
    [0.172, -0.035],
    [0.164, 0.045],
    [0.15, 0.085],
    [0.0, 0.095],
  ];
  const pelvisRadialSegs = 16;
  const pelvisGeo = trackGeo(
    makeClosedLathe(pelvisProfile, pelvisRadialSegs, -Math.PI, Math.PI * 2)
  );
  const pelvisBasePos = captureBasePositions(pelvisGeo);
  applySkinWeights(pelvisGeo, (_x, y, _z, out) => {
    const wSpine = THREE.MathUtils.smoothstep(y, 0.045, 0.095) * 0.16;
    out.push([BONE.Hips, 1 - wSpine], [BONE.Spine, wSpine]);
  });
  const pelvisMesh = new THREE.SkinnedMesh(pelvisGeo, pelvisJeansMat);
  pelvisMesh.name = 'PelvisMesh';
  skinnedMeshes.push(pelvisMesh);

  const crotchBridge = new THREE.Mesh(trackGeo(new THREE.SphereGeometry(0.116, 10, 8)), jeansMat);
  crotchBridge.name = 'CrotchBridge';
  crotchBridge.scale.set(1.08, 0.62, 0.78);
  crotchBridge.position.set(0, -0.085, 0);
  crotchBridge.castShadow = true;
  pelvis.add(crotchBridge);

  const waistBandAnchor = new THREE.Group();
  waistBandAnchor.name = 'WaistAnchor';
  pelvis.add(waistBandAnchor);

  const beltMesh = new THREE.Mesh(trackGeo(new THREE.CylinderGeometry(0.162, 0.166, 0.042, 16)), beltMat);
  beltMesh.name = 'Belt';
  beltMesh.scale.set(1.06, 1, 0.85);
  beltMesh.position.y = 0.076;
  beltMesh.castShadow = true;
  waistBandAnchor.add(beltMesh);

  // Jeans denim belt loops cleanly holding the leather belt
  const beltLoopGeo = trackGeo(new THREE.BoxGeometry(0.016, 0.048, 0.012));
  for (const ang of [-2.45, -1.18, -0.34, 0.34, 1.18, 2.45]) {
    const loop = new THREE.Mesh(beltLoopGeo, jeansMat);
    loop.position.set(Math.sin(ang) * 0.172, 0.076, Math.cos(ang) * 0.14);
    loop.rotation.y = ang;
    waistBandAnchor.add(loop);
  }

  // Brushed silver open-frame buckle + tongue prong + leather keeper loop
  const buckleGroup = new THREE.Group();
  buckleGroup.name = 'BeltBuckle';
  buckleGroup.position.set(0, 0.076, 0.142);
  pelvis.add(buckleGroup);

  const buckleFrame = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(0.054, 0.04, 0.014)), silverMat);
  buckleGroup.add(buckleFrame);
  const buckleInlay = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(0.036, 0.024, 0.016)), beltMat);
  buckleGroup.add(buckleInlay);
  const buckleProng = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(0.024, 0.006, 0.018)), silverMat);
  buckleProng.position.x = -0.008;
  buckleGroup.add(buckleProng);
  const beltKeeper = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(0.014, 0.044, 0.018)), duffelLeatherMat);
  beltKeeper.position.x = -0.036;
  buckleGroup.add(beltKeeper);

  // Yellow Designer Boxer Waistband Peeking Above Belt
  const waistbandGroup = new THREE.Group();
  waistbandGroup.name = 'WaistbandGroup';
  waistBandAnchor.add(waistbandGroup);

  const yellowBandMesh = new THREE.Mesh(
    trackGeo(new THREE.CylinderGeometry(0.148, 0.154, 0.058, 16)),
    yellowBandMat
  );
  yellowBandMesh.scale.set(1.01, 1, 0.8);
  yellowBandMesh.position.y = 0.124;
  waistbandGroup.add(yellowBandMesh);

  const yellowBandTrim = new THREE.Mesh(
    trackGeo(new THREE.CylinderGeometry(0.151, 0.152, 0.013, 16)),
    shoeDarkMat
  );
  yellowBandTrim.scale.set(1.02, 1, 0.81);
  yellowBandTrim.position.y = 0.155;
  waistbandGroup.add(yellowBandTrim);

  const yellowBandPatch = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(0.046, 0.024, 0.008)), shoeDarkMat);
  yellowBandPatch.position.set(0, 0.132, 0.123);
  waistbandGroup.add(yellowBandPatch);

  // Contoured Abdomen (SkinnedMesh across Hips -> Spine -> Chest for crease-free waist & torso bends)
  const abdomenProfile: [number, number][] = [
    [0.0, -0.05],
    [0.141, -0.036],
    [0.143, -0.012],
    [0.144, 0.012],
    [0.144, 0.036],
    [0.144, 0.06],
    [0.143, 0.084],
    [0.143, 0.108],
    [0.144, 0.132],
    [0.145, 0.156],
    [0.148, 0.18],
    [0.153, 0.202],
    [0.156, 0.22],
    [0.0, 0.235],
  ];
  const abdomenRadialSegs = 28;
  const abdomenGeo = trackGeo(
    makeClosedLathe(abdomenProfile, abdomenRadialSegs, -Math.PI, Math.PI * 2)
  );
  const abdomenBaseLocalPos = captureBasePositions(abdomenGeo);
  offsetGeometry(abdomenGeo, 0, spineBindY, 0);
  applySkinWeights(abdomenGeo, (_x, yRoll, _z, out) => {
    if (yRoll < 0.145) {
      const wSpine = THREE.MathUtils.lerp(0.35, 1.0, THREE.MathUtils.smoothstep(yRoll, 0.045, 0.145));
      out.push([BONE.Hips, 1 - wSpine], [BONE.Spine, wSpine]);
    } else if (yRoll > 0.235) {
      const wChest = THREE.MathUtils.smoothstep(yRoll, 0.235, 0.33) * 0.72;
      out.push([BONE.Spine, 1 - wChest], [BONE.Chest, wChest]);
    } else {
      out.push([BONE.Spine, 1]);
    }
  });
  const abdomenMesh = new THREE.SkinnedMesh(abdomenGeo, abdomenShirtMat);
  abdomenMesh.name = 'AbdomenMesh';
  skinnedMeshes.push(abdomenMesh);

  // Chest / Sculpted Ribcage & Pecs (SkinnedMesh blending seamlessly with Abdomen at Spine->Chest seam)
  const chestProfile: [number, number][] = [
    [0.0, -0.05],
    [0.118, -0.04],
    [0.151, -0.015],
    [0.158, 0.025],
    [0.168, 0.068],
    [0.181, 0.112],
    [0.188, 0.156],
    [0.187, 0.198],
    [0.171, 0.236],
    [0.12, 0.262],
    [0.0, 0.272],
  ];
  const chestRadialSegs = 28;
  const chestGeo = trackGeo(makeClosedLathe(chestProfile, chestRadialSegs, -Math.PI, Math.PI * 2));
  const chestBaseLocalPos = captureBasePositions(chestGeo);
  offsetGeometry(chestGeo, 0, chestBindY, 0);
  applySkinWeights(chestGeo, (_x, yRoll, _z, out) => {
    if (yRoll < 0.355) {
      const wChest = THREE.MathUtils.lerp(0.28, 1.0, THREE.MathUtils.smoothstep(yRoll, 0.265, 0.355));
      out.push([BONE.Spine, 1 - wChest], [BONE.Chest, wChest]);
    } else {
      out.push([BONE.Chest, 1]);
    }
  });
  const chestMesh = new THREE.SkinnedMesh(chestGeo, shirtMat);
  chestMesh.name = 'ChestMesh';
  skinnedMeshes.push(chestMesh);

  // Subtle fixed trapezius collar connecting neck base smoothly into shoulders (never scales up)
  const upperTrapProfile: [number, number][] = [
    [0.0, 0.0],
    [0.095, 0.004],
    [0.072, 0.026],
    [0.056, 0.045],
    [0.0, 0.052],
  ];
  const upperTrapMesh = new THREE.Mesh(
    trackGeo(makeClosedLathe(upperTrapProfile, 16)),
    skinMat
  );
  upperTrapMesh.name = 'UpperTraps';
  upperTrapMesh.scale.set(1.0, 0.88, 0.72);
  upperTrapMesh.position.set(0, 0.248, -0.004);
  upperTrapMesh.castShadow = true;
  chest.add(upperTrapMesh);


  // Heritage Structured Olive-Canvas & Saddle-Leather Duffel Bag + Mathematically Torso-Hugging Strap
  const duffelGroup = new THREE.Group();
  duffelGroup.name = 'DuffelGroup';
  chest.add(duffelGroup);

  const bagPivot = new THREE.Group();
  bagPivot.name = 'DuffelPivot';
  bagPivot.position.set(-0.02, -0.05, -0.22);
  bagPivot.rotation.z = 0.24;
  duffelGroup.add(bagPivot);

  const bagBarrelProfile: [number, number][] = [
    [0.0, -0.228],
    [0.068, -0.225],
    [0.096, -0.214],
    [0.105, -0.188],
    [0.109, -0.11],
    [0.111, 0.0],
    [0.109, 0.11],
    [0.105, 0.188],
    [0.096, 0.214],
    [0.068, 0.225],
    [0.0, 0.228],
  ];
  const bagBody = new THREE.Mesh(
    trackGeo(makeClosedLathe(bagBarrelProfile, 24)),
    duffelMat
  );
  bagBody.name = 'DuffelBody';
  bagBody.rotation.z = Math.PI / 2;
  bagBody.scale.set(1.0, 1.0, 0.88);
  bagBody.castShadow = true;
  bagBody.receiveShadow = true;
  bagPivot.add(bagBody);

  // Sculpted outer saddle-leather end caps, raised piped seam rings, cinch buckles & brass swivel clasps
  for (const side of [-1, 1] as const) {
    const endCap = new THREE.Mesh(
      trackGeo(new THREE.CylinderGeometry(0.102, 0.095, 0.028, 20)),
      duffelLeatherMat
    );
    endCap.rotation.z = Math.PI / 2;
    endCap.scale.set(1.0, 1.0, 0.88);
    endCap.position.x = side * 0.222;
    endCap.castShadow = true;
    bagPivot.add(endCap);

    // Raised leather piping cord ring framing each end panel
    const endPiping = new THREE.Mesh(
      trackGeo(new THREE.TorusGeometry(0.105, 0.006, 8, 22)),
      duffelLeatherMat
    );
    endPiping.rotation.y = Math.PI / 2;
    endPiping.scale.set(0.88, 1.0, 1.0);
    endPiping.position.x = side * 0.204;
    bagPivot.add(endPiping);

    // Wraparound saddle-leather harness cinch strap & rear brass roller buckle
    const cinchBand = new THREE.Mesh(
      trackGeo(new THREE.TorusGeometry(0.108, 0.0082, 6, 22)),
      duffelLeatherMat
    );
    cinchBand.rotation.y = Math.PI / 2;
    cinchBand.scale.set(0.88, 1.0, 0.55);
    cinchBand.position.x = side * 0.102;
    cinchBand.castShadow = true;
    bagPivot.add(cinchBand);

    const cinchBuckle = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(0.022, 0.018, 0.012)), brassMat);
    cinchBuckle.position.set(side * 0.102, 0.028, -0.097);
    cinchBuckle.rotation.x = -0.22;
    bagPivot.add(cinchBuckle);

    // Stitched leather anchor tab + brass D-ring + swivel snap hook on front-top facing body
    const ringTab = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(0.026, 0.026, 0.012)), duffelLeatherMat);
    ringTab.position.set(side * 0.195, 0.044, 0.076);
    ringTab.rotation.y = side * 0.45;
    bagPivot.add(ringTab);

    const ringAnchor = new THREE.Mesh(trackGeo(new THREE.TorusGeometry(0.016, 0.0042, 8, 14)), brassMat);
    ringAnchor.position.set(side * 0.195, 0.056, 0.078);
    ringAnchor.rotation.y = side * 0.45;
    bagPivot.add(ringAnchor);

    const snapHook = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(0.016, 0.024, 0.012)), brassMat);
    snapHook.position.set(side * 0.188, 0.068, 0.084);
    snapHook.rotation.z = -side * 0.35;
    bagPivot.add(snapHook);
  }

  // Structured rear utility pocket panel with leather flap trim, brass zip pull & crest plaque
  const outerPocket = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(0.186, 0.104, 0.022)), duffelMat);
  outerPocket.position.set(0, -0.008, -0.092);
  outerPocket.castShadow = true;
  bagPivot.add(outerPocket);

  const pocketFlapTrim = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(0.19, 0.015, 0.025)), duffelLeatherMat);
  pocketFlapTrim.position.set(0, 0.041, -0.092);
  bagPivot.add(pocketFlapTrim);

  const pocketCrest = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(0.032, 0.014, 0.006)), brassMat);
  pocketCrest.position.set(0, 0.014, -0.104);
  bagPivot.add(pocketCrest);

  // Twin top brass zipper puller tabs
  for (const side of [-1, 1] as const) {
    const zipPull = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(0.012, 0.007, 0.024)), brassMat);
    zipPull.position.set(side * 0.018, 0.111, -0.006);
    zipPull.rotation.y = side * 0.32;
    bagPivot.add(zipPull);
  }

  // Twin rolled carry handles along top seam bound together with a stitched leather snap grip
  for (const hz of [-0.042, 0.042]) {
    const handle = new THREE.Mesh(
      trackGeo(new THREE.TorusGeometry(0.05, 0.0078, 8, 16, Math.PI)),
      duffelLeatherMat
    );
    handle.position.set(0, 0.094, hz);
    handle.rotation.x = hz > 0 ? 0.16 : -0.16;
    handle.castShadow = true;
    bagPivot.add(handle);
  }
  const handleGripWrap = new THREE.Mesh(
    trackGeo(new THREE.CylinderGeometry(0.0145, 0.0145, 0.072, 10)),
    duffelLeatherMat
  );
  handleGripWrap.rotation.z = Math.PI / 2;
  handleGripWrap.position.set(0, 0.142, 0);
  bagPivot.add(handleGripWrap);

  const crossbodyStrap = new THREE.Mesh(trackGeo(new THREE.BufferGeometry()), strapMat);
  crossbodyStrap.name = 'CrossbodyStrap';
  crossbodyStrap.castShadow = true;
  duffelGroup.add(crossbodyStrap);

  const strapBuckle = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(0.048, 0.028, 0.019)), brassMat);
  strapBuckle.name = 'StrapBuckle';
  duffelGroup.add(strapBuckle);

  const strapShoulderPad = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(0.052, 0.145, 0.016)), duffelLeatherMat);
  strapShoulderPad.name = 'StrapShoulderPad';
  strapShoulderPad.castShadow = true;
  duffelGroup.add(strapShoulderPad);

  // Cached strap points & curve for zero-GC live bag + strap physics updates
  let baseBagZ = -0.22;
  const strapCtrlPts: THREE.Vector3[] = Array.from({ length: 12 }, () => new THREE.Vector3());
  const strapCurve = new THREE.CatmullRomCurve3(strapCtrlPts, true, 'centripetal', 0.4);
  const bucklePosTmp = new THREE.Vector3();
  const buckleTangTmp = new THREE.Vector3();
  const buckleOutTmp = new THREE.Vector3();
  const buckleSideTmp = new THREE.Vector3();
  const buckleRotMat = new THREE.Matrix4();

  interface TorsoMorphParams {
    chestW: number;
    chestD: number;
    bellyW: number;
    bellyD: number;
    skinny: number;
    fitTone: number;
    fitPeak: number;
    heavy: number;
    obese: number;
  }

  let cachedMorph: TorsoMorphParams = {
    chestW: 1.04,
    chestD: 0.74,
    bellyW: 0.95,
    bellyD: 0.72,
    skinny: 0,
    fitTone: 0.2,
    fitPeak: 0.22,
    heavy: 0,
    obese: 0,
  };

  const evaluateTorsoVertex = (
    bx: number,
    byInChest: number,
    bz: number,
    mp: TorsoMorphParams,
    out: THREE.Vector3
  ): THREE.Vector3 => {
    const r = Math.hypot(bx, bz);
    if (r < 1e-5) {
      return out.set(bx, byInChest, bz);
    }
    const nx = bx / r;
    const nz = bz / r;
    const absNx = Math.abs(nx);

    const cWeight = THREE.MathUtils.smoothstep(byInChest, -0.045, 0.065);
    const sx = THREE.MathUtils.lerp(mp.bellyW, mp.chestW, cWeight);
    const sz = THREE.MathUtils.lerp(mp.bellyD, mp.chestD, cWeight);

    let x = bx * sx;
    let y = byInChest;
    let z = bz * sz;

    // 1. Realistic Athletic / Ripped sculpting (crisp defined pecs, sternal cleft, lats & real 6-pack abs)
    const defStrength = mp.fitTone * (1 - THREE.MathUtils.smoothstep(mp.heavy, 0.14, 0.58));
    const pecBand =
      THREE.MathUtils.smoothstep(byInChest, 0.072, 0.108) *
      (1 - THREE.MathUtils.smoothstep(byInChest, 0.205, 0.252));
    const frontPow = Math.pow(Math.max(0, nz), 1.3);
    const sternalCut = 1 - THREE.MathUtils.smoothstep(absNx, 0.0, 0.07);
    const pecLobe =
      THREE.MathUtils.smoothstep(absNx, 0.05, 0.24) *
      (1 - THREE.MathUtils.smoothstep(absNx, 0.48, 0.72));
    const pecFwd =
      defStrength * pecBand * frontPow * (0.02 * pecLobe - 0.0055 * sternalCut) +
      mp.heavy * 0.012 * pecBand * frontPow;
    z += pecFwd;

    const latBand =
      THREE.MathUtils.smoothstep(byInChest, -0.01, 0.11) *
      (1 - THREE.MathUtils.smoothstep(byInChest, 0.205, 0.265));
    const latSide = Math.pow(absNx, 1.25) * THREE.MathUtils.smoothstep(-nz, -0.45, 0.35);
    x += Math.sign(bx) * (mp.fitPeak * 0.022 * latBand * latSide);

    const backPow = Math.pow(Math.max(0, -nz), 1.35);
    z -= (mp.fitPeak * 0.014 + mp.heavy * 0.018) * latBand * backPow;

    // 6-pack Rectus Abdominis blocks + linea alba center groove + external obliques
    const abBand =
      THREE.MathUtils.smoothstep(byInChest, -0.235, -0.185) *
      (1 - THREE.MathUtils.smoothstep(byInChest, -0.01, 0.052));
    const lineaAlba = 1 - THREE.MathUtils.smoothstep(absNx, 0.0, 0.068);
    const rectusCol =
      THREE.MathUtils.smoothstep(absNx, 0.042, 0.125) *
      (1 - THREE.MathUtils.smoothstep(absNx, 0.23, 0.36));
    const abRowPhase = THREE.MathUtils.clamp((byInChest + 0.21) / 0.195, 0, 1) * Math.PI * 3;
    const abBlock = Math.pow(Math.abs(Math.sin(abRowPhase)), 0.75);
    const abCrease = 1 - abBlock;
    z +=
      defStrength *
      abBand *
      frontPow *
      (rectusCol * (0.012 * abBlock - 0.0022 * abCrease) - lineaAlba * 0.0065);

    const obliqueBand =
      THREE.MathUtils.smoothstep(byInChest, -0.24, -0.17) *
      (1 - THREE.MathUtils.smoothstep(byInChest, -0.04, 0.04));
    const obliqueZone =
      THREE.MathUtils.smoothstep(absNx, 0.31, 0.48) *
      (1 - THREE.MathUtils.smoothstep(absNx, 0.62, 0.82));
    z += defStrength * obliqueBand * Math.pow(Math.max(0, nz), 0.9) * obliqueZone * 0.0085;
    x += Math.sign(bx) * (defStrength * obliqueBand * obliqueZone * 0.0055);

    // 2. Heavy / Overweight / Obese rounded belly dome & lower-flank love handles
    const gutBand =
      THREE.MathUtils.smoothstep(byInChest, -0.262, -0.175) *
      (1 - THREE.MathUtils.smoothstep(byInChest, -0.045, 0.075));
    const bellyFront = Math.pow(Math.max(0, nz), 1.12);
    const gutFwd = (mp.heavy * 0.054 + mp.obese * 0.038) * gutBand * bellyFront;
    z += gutFwd;

    const lowerHang = 1 - THREE.MathUtils.smoothstep(byInChest, -0.19, -0.075);
    y -= (mp.heavy * 0.015 + mp.obese * 0.012) * gutBand * bellyFront * lowerHang;

    const flankWeight = Math.pow(absNx, 1.4) * (1 - Math.max(0, -nz) * 0.42);
    x += Math.sign(bx) * ((mp.heavy * 0.026 + mp.obese * 0.018) * gutBand * flankWeight);

    return out.set(x, y, z);
  };

  const strapSampleTmp = new THREE.Vector3();
  const torsoPointInto = (out: THREE.Vector3, y: number, theta: number, pad: number): THREE.Vector3 => {
    const cRad = sampleLatheProfileRadius(chestProfile, y);
    const aRad = sampleLatheProfileRadius(abdomenProfile, y + 0.22);
    const cWeight = THREE.MathUtils.smoothstep(y, -0.04, 0.05);
    const baseR = THREE.MathUtils.lerp(aRad, cRad, cWeight);
    const sinT = Math.sin(theta);
    const cosT = Math.cos(theta);
    evaluateTorsoVertex(baseR * sinT, y, baseR * cosT, cachedMorph, strapSampleTmp);
    // Offset outward along radial normal by webbing thickness/clearance pad
    const radLen = Math.hypot(strapSampleTmp.x, strapSampleTmp.z) || 1;
    return out.set(
      strapSampleTmp.x + (strapSampleTmp.x / radLen) * pad,
      y,
      strapSampleTmp.z + (strapSampleTmp.z / radLen) * pad
    );
  };

  const syncStrapToBag = (bagShiftX = 0, bagShiftY = 0, bagRollDyn = 0) => {
    bagPivot.updateMatrix();
    const rightRingInChest = strapCtrlPts[7].set(-0.195, 0.056, 0.078).applyMatrix4(bagPivot.matrix);
    const bagSeamInChest = strapCtrlPts[8].set(0, 0.04, 0.104).applyMatrix4(bagPivot.matrix);
    const leftRingInChest = strapCtrlPts[9].set(0.195, 0.056, 0.078).applyMatrix4(bagPivot.matrix);

    // Responsive strap pull & lift across chest/shoulder as the bag bounces or swings freely
    const strapPullX = bagShiftX * 0.34 - bagRollDyn * 0.022;
    const strapPullY = bagShiftY * 0.38;

    torsoPointInto(strapCtrlPts[0], 0.256 + strapPullY * 0.35, 0.56 * Math.PI, 0.014);
    torsoPointInto(strapCtrlPts[1], 0.215 + strapPullY * 0.3, 0.26 * Math.PI, 0.009);
    strapCtrlPts[1].x += strapPullX * 0.38;
    torsoPointInto(strapCtrlPts[2], 0.145 + strapPullY * 0.28, 0.08 * Math.PI, 0.009);
    strapCtrlPts[2].x += strapPullX * 0.62;
    torsoPointInto(strapCtrlPts[3], 0.065 + strapPullY * 0.28, -0.14 * Math.PI, 0.009);
    strapCtrlPts[3].x += strapPullX * 0.68;
    torsoPointInto(strapCtrlPts[4], -0.015 + strapPullY * 0.38, -0.36 * Math.PI, 0.01);
    torsoPointInto(strapCtrlPts[5], -0.075 + strapPullY * 0.58, -0.56 * Math.PI, 0.011);
    torsoPointInto(strapCtrlPts[6], -0.095 + strapPullY * 0.78, -0.78 * Math.PI, 0.013);
    void rightRingInChest;
    void bagSeamInChest;
    void leftRingInChest;
    torsoPointInto(strapCtrlPts[10], 0.165 + strapPullY * 0.58, 0.78 * Math.PI, 0.011);
    torsoPointInto(strapCtrlPts[11], 0.238 + strapPullY * 0.35, 0.68 * Math.PI, 0.013);

    updateClosedStrapGeometry(crossbodyStrap.geometry, strapCurve, 0.019, 0.0065, 56);

    strapCurve.getPointAt(0.125, bucklePosTmp);
    strapCurve.getTangentAt(0.125, buckleTangTmp).normalize();
    buckleOutTmp.set(bucklePosTmp.x, 0.05, bucklePosTmp.z).normalize();
    buckleSideTmp.crossVectors(buckleTangTmp, buckleOutTmp).normalize();
    buckleRotMat.makeBasis(buckleSideTmp, buckleTangTmp, buckleOutTmp);
    strapBuckle.position.copy(bucklePosTmp).addScaledVector(buckleOutTmp, 0.004);
    strapBuckle.quaternion.setFromRotationMatrix(buckleRotMat);

    strapCurve.getPointAt(0.955, bucklePosTmp);
    strapCurve.getTangentAt(0.955, buckleTangTmp).normalize();
    buckleOutTmp.set(bucklePosTmp.x, 0.05, bucklePosTmp.z).normalize();
    buckleSideTmp.crossVectors(buckleTangTmp, buckleOutTmp).normalize();
    buckleRotMat.makeBasis(buckleSideTmp, buckleTangTmp, buckleOutTmp);
    strapShoulderPad.position.copy(bucklePosTmp).addScaledVector(buckleOutTmp, 0.001);
    strapShoulderPad.quaternion.setFromRotationMatrix(buckleRotMat);
  };

  const updateDuffelPhysics = (
    pitch: number,
    roll: number,
    yaw: number,
    bounceY: number,
    swayX: number,
    swayZ: number
  ) => {
    // Push bag cleanly back away from spine whenever pitching or yawing strongly so it never clips into back
    const rotClearance = Math.abs(pitch) * 0.045 + Math.abs(yaw) * 0.038;
    const safeSwayZ = Math.min(0.008, swayZ) - rotClearance;
    bagPivot.position.set(-0.02 + swayX, -0.05 + bounceY, baseBagZ + safeSwayZ);
    bagPivot.rotation.set(pitch, yaw, 0.24 + roll, 'YXZ');
    syncStrapToBag(swayX, bounceY, roll);
  };

  const rebuildDuffelStrap = (morph: TorsoMorphParams, bagZ: number) => {
    cachedMorph = morph;
    baseBagZ = bagZ;
    bagPivot.position.set(-0.02, -0.05, baseBagZ);
    bagPivot.rotation.set(0, 0, 0.24, 'YXZ');
    syncStrapToBag(0, 0, 0);
  };

  // Neck (SkinnedMesh blending Chest -> Neck -> Head) & Sculpted Head with Strong Male Chin + Jawline
  const neckProfile: [number, number][] = [
    [0.0, -0.028],
    [0.056, -0.01],
    [0.049, 0.045],
    [0.046, 0.095],
    [0.0, 0.115],
  ];
  const neckRadialSegs = 16;
  const neckGeo = trackGeo(makeClosedLathe(neckProfile, neckRadialSegs));
  const neckBaseLocalPos = captureBasePositions(neckGeo);
  offsetGeometry(neckGeo, 0, neckBindY, 0);
  applySkinWeights(neckGeo, (_x, yRoll, _z, out) => {
    if (yRoll < neckBindY + 0.02) {
      const wNeck = THREE.MathUtils.lerp(0.55, 1.0, THREE.MathUtils.smoothstep(yRoll, neckBindY - 0.028, neckBindY + 0.02));
      out.push([BONE.Chest, 1 - wNeck], [BONE.Neck, wNeck]);
    } else if (yRoll > neckBindY + 0.06) {
      const wHead = THREE.MathUtils.smoothstep(yRoll, neckBindY + 0.06, neckBindY + 0.115) * 0.55;
      out.push([BONE.Neck, 1 - wHead], [BONE.Head, wHead]);
    } else {
      out.push([BONE.Neck, 1]);
    }
  });
  const neckMesh = new THREE.SkinnedMesh(neckGeo, skinMat);
  neckMesh.name = 'NeckMesh';
  skinnedMeshes.push(neckMesh);

  // 8-point profile preserves exact cylindrical UV row alignment (eyes at y=0.1166, brows at y=0.142)
  const headProfile: [number, number][] = [
    [0.0, -0.018],
    [0.054, -0.006],
    [0.074, 0.036],
    [0.088, 0.088],
    [0.09, 0.135],
    [0.084, 0.182],
    [0.062, 0.212],
    [0.0, 0.224],
  ];
  const headRadialSegs = 20;
  const headGeo = trackGeo(makeClosedLathe(headProfile, headRadialSegs, -Math.PI, Math.PI * 2));
  const headBasePos = captureBasePositions(headGeo);
  const headMesh = new THREE.Mesh(headGeo, headMat);
  headMesh.name = 'HeadMesh';
  headMesh.castShadow = true;
  head.add(headMesh);

  const noseMesh = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(0.022, 0.034, 0.024)), skinMat);
  noseMesh.name = 'NoseMesh';
  noseMesh.position.set(0, 0.096, 0.092);
  noseMesh.rotation.x = -0.22;
  head.add(noseMesh);

  const earMeshes: THREE.Mesh[] = [];
  for (const ex of [-0.082, 0.082]) {
    const ear = new THREE.Mesh(trackGeo(new THREE.CylinderGeometry(0.017, 0.014, 0.046, 6)), skinMat);
    ear.name = ex < 0 ? 'RightEar' : 'LeftEar';
    ear.scale.set(0.55, 1, 0.85);
    ear.position.set(ex, 0.11, -0.008);
    head.add(ear);
    earMeshes.push(ear);
  }

  // 3D Cornrow Braid Nape & Temple Fade (tucked cleanly under the low-profile cap rim)
  const hairMat = trackMat(
    new THREE.MeshStandardMaterial({
      color: 0x161210,
      roughness: 0.92,
      metalness: 0.0,
    })
  );
  const hairGroup = new THREE.Group();
  hairGroup.name = 'HairGroup';
  head.add(hairGroup);

  const frontHairline = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(0.112, 0.024, 0.036)), hairMat);
  frontHairline.position.set(0, 0.172, 0.068);
  frontHairline.rotation.x = -0.2;
  hairGroup.add(frontHairline);

  for (let i = -3; i <= 3; i++) {
    const bx = i * 0.019;
    const braidNape = new THREE.Mesh(
      trackGeo(new THREE.CylinderGeometry(0.0082, 0.0062, 0.072, 6)),
      hairMat
    );
    braidNape.position.set(bx * 0.92, 0.132, -0.086 + Math.abs(i) * 0.004);
    braidNape.rotation.x = -0.14;
    hairGroup.add(braidNape);
  }

  // Connected Wraparound Black Shades (centered squarely over eyes at y=0.117) + Domed Backwards Cap
  const accessoryGroup = new THREE.Group();
  accessoryGroup.name = 'HeadAccessories';
  head.add(accessoryGroup);

  const browFrame = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(0.172, 0.01, 0.018)), shadesMat);
  browFrame.position.set(0, 0.13, 0.095);
  accessoryGroup.add(browFrame);

  for (const side of [-1, 1] as const) {
    const lens = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(0.068, 0.03, 0.016)), shadesMat);
    lens.position.set(side * 0.041, 0.117, 0.092);
    lens.rotation.y = side * 0.12;
    accessoryGroup.add(lens);
  }
  const shadesBridge = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(0.026, 0.012, 0.018)), shadesMat);
  shadesBridge.position.set(0, 0.123, 0.096);
  accessoryGroup.add(shadesBridge);

  for (const side of [-1, 1] as const) {
    const endpiece = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(0.024, 0.014, 0.018)), shadesMat);
    endpiece.position.set(side * 0.075, 0.124, 0.091);
    accessoryGroup.add(endpiece);

    const temple = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(0.009, 0.011, 0.118)), shadesMat);
    temple.position.set(side * 0.085, 0.125, 0.038);
    accessoryGroup.add(temple);
  }

  // Sculpted Low-Profile Domed Cap hugging skull + top button & curved brim
  const capCrownGeo = trackGeo(
    makeClosedLathe(
      [
        [0.0, 0.164],
        [0.095, 0.166],
        [0.096, 0.188],
        [0.086, 0.214],
        [0.06, 0.232],
        [0.0, 0.24],
      ],
      20
    )
  );
  const capCrown = new THREE.Mesh(capCrownGeo, capMat);
  capCrown.scale.set(0.94, 1.0, 1.11);
  capCrown.rotation.x = 0.06;
  capCrown.castShadow = true;
  accessoryGroup.add(capCrown);

  const capTopButton = new THREE.Mesh(trackGeo(new THREE.CylinderGeometry(0.011, 0.012, 0.007, 10)), capMat);
  capTopButton.position.set(0, 0.241, 0.012);
  capTopButton.rotation.x = 0.06;
  accessoryGroup.add(capTopButton);

  const capBrim = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(0.132, 0.011, 0.096)), capMat);
  capBrim.position.set(0, 0.167, -0.114);
  capBrim.rotation.x = 0.14;
  capBrim.castShadow = true;
  accessoryGroup.add(capBrim);

  const capBrimUnder = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(0.128, 0.005, 0.092)), capBrimUnderMat);
  capBrimUnder.position.set(0, 0.161, -0.113);
  capBrimUnder.rotation.x = 0.14;
  accessoryGroup.add(capBrimUnder);

  const capCrest = new THREE.Mesh(trackGeo(new THREE.PlaneGeometry(0.038, 0.038)), capLogoMat);
  capCrest.position.set(0, 0.197, -0.106);
  capCrest.rotation.y = Math.PI;
  accessoryGroup.add(capCrest);

  const capFrontClasp = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(0.028, 0.012, 0.014)), goldMat);
  capFrontClasp.position.set(0, 0.171, 0.104);
  accessoryGroup.add(capFrontClasp);

  // Continuous Articulated Skin-Weighted Arms (Deltoid -> Bicep -> Elbow Joint -> Forearm -> Wrist)
  const armProfile: [number, number][] = [
    [0.0, -0.514],
    [0.025, -0.506],
    [0.029, -0.478],
    [0.035, -0.422],
    [0.041, -0.362],
    [0.043, -0.318],
    [0.039, -0.290],
    [0.038, -0.265],
    [0.039, -0.240],
    [0.043, -0.205],
    [0.049, -0.145],
    [0.050, -0.085],
    [0.049, -0.035],
    [0.054, -0.005],
    [0.051, 0.024],
    [0.037, 0.045],
    [0.0, 0.054],
  ];
  const armRadialSegs = 20;
  const shoulderBindX = 0.205;
  const shoulderBindY = chestBindY + 0.21; // 0.525 in rollPivot

  // Fitted Short-Sleeve Tee Cap + Cuff (SkinnedMesh bound 100% to UpperArm bone)
  const sleeveProfile: [number, number][] = [
    [0.0, -0.138],
    [0.051, -0.142],
    [0.060, -0.145],
    [0.059, -0.125],
    [0.059, -0.085],
    [0.058, -0.035],
    [0.062, -0.005],
    [0.058, 0.025],
    [0.042, 0.047],
    [0.0, 0.058],
  ];

  const buildSkinnedArm = (sideSign: 1 | -1, handBone: THREE.Bone) => {
    const geo = trackGeo(makeClosedLathe(armProfile, armRadialSegs));
    const baseLocalPos = captureBasePositions(geo);

    // Remap UV.y so bicep/tricep bump map aligns accurately onto the upper arm segment
    const uvAttr = geo.getAttribute('uv') as THREE.BufferAttribute;
    const uvArr = uvAttr.array as Float32Array;
    for (let v = 0; v < uvAttr.count; v++) {
      const localY = baseLocalPos[v * 3 + 1];
      uvArr[v * 2 + 1] = THREE.MathUtils.clamp((localY + 0.30) / 0.34, 0.05, 0.95);
    }
    uvAttr.needsUpdate = true;

    const upperIdx = sideSign > 0 ? BONE.LeftUpperArm : BONE.RightUpperArm;
    const foreIdx = sideSign > 0 ? BONE.LeftForeArm : BONE.RightForeArm;
    const handIdx = sideSign > 0 ? BONE.LeftHand : BONE.RightHand;

    applySkinWeights(geo, (_x, y, _z, out) => {
      if (y > -0.215) {
        out.push([upperIdx, 1]);
      } else if (y >= -0.315) {
        const wFore = THREE.MathUtils.smoothstep(-y, 0.215, 0.315);
        out.push([upperIdx, 1 - wFore], [foreIdx, wFore]);
      } else if (y >= -0.478) {
        out.push([foreIdx, 1]);
      } else {
        const wHand = THREE.MathUtils.smoothstep(-y, 0.478, 0.514) * 0.6;
        out.push([foreIdx, 1 - wHand], [handIdx, wHand]);
      }
    });

    offsetGeometry(geo, sideSign * shoulderBindX, shoulderBindY, 0);
    const armMesh = new THREE.SkinnedMesh(geo, armSkinMat);
    armMesh.name = sideSign > 0 ? 'LeftArmMesh' : 'RightArmMesh';
    skinnedMeshes.push(armMesh);

    const sleeveGeo = trackGeo(makeClosedLathe(sleeveProfile, armRadialSegs));
    const sleeveBaseLocalPos = captureBasePositions(sleeveGeo);
    applySkinWeights(sleeveGeo, (_x, _y, _z, out) => {
      out.push([upperIdx, 1]);
    });
    offsetGeometry(sleeveGeo, sideSign * shoulderBindX, shoulderBindY, 0);
    const sleeveMesh = new THREE.SkinnedMesh(sleeveGeo, sleeveMat);
    sleeveMesh.name = sideSign > 0 ? 'LeftSleeveMesh' : 'RightSleeveMesh';
    skinnedMeshes.push(sleeveMesh);

    const palmMesh = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(0.038, 0.064, 0.056)), skinMat);
    palmMesh.name = sideSign > 0 ? 'LeftPalm' : 'RightPalm';
    palmMesh.position.set(0, -0.03, 0.004);
    palmMesh.castShadow = true;
    handBone.add(palmMesh);

    const fingersMesh = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(0.034, 0.04, 0.044)), skinMat);
    fingersMesh.name = sideSign > 0 ? 'LeftFingers' : 'RightFingers';
    fingersMesh.position.set(-sideSign * 0.006, -0.068, 0.011);
    fingersMesh.rotation.z = sideSign * 0.22;
    fingersMesh.castShadow = true;
    handBone.add(fingersMesh);

    const thumbMesh = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(0.02, 0.038, 0.024)), skinMat);
    thumbMesh.name = sideSign > 0 ? 'LeftThumb' : 'RightThumb';
    thumbMesh.position.set(-sideSign * 0.018, -0.026, 0.031);
    thumbMesh.rotation.x = 0.25;
    handBone.add(thumbMesh);

    return { geo, baseLocalPos, armMesh, sleeveGeo, sleeveBaseLocalPos, sleeveMesh };
  };

  const leftArmRig = buildSkinnedArm(1, leftHand);
  const rightArmRig = buildSkinnedArm(-1, rightHand);

  // Continuous Articulated Skin-Weighted Baggy Jeans Legs (Hip Socket -> Thigh -> Knee Joint -> Shin -> Ankle Cuff)
  const legProfile: [number, number][] = [
    [0.0, -0.808],
    [0.068, -0.802],
    [0.094, -0.778],
    [0.092, -0.680],
    [0.089, -0.575],
    [0.084, -0.495],
    [0.081, -0.450],
    [0.081, -0.415],
    [0.083, -0.380],
    [0.087, -0.335],
    [0.094, -0.245],
    [0.102, -0.145],
    [0.104, -0.055],
    [0.096, 0.0],
    [0.062, 0.028],
    [0.0, 0.038],
  ];
  const legRadialSegs = 20;
  const hipBindX = 0.096;
  const hipBindY = -0.055; // in rollPivot

  const buildSkinnedLeg = (sideSign: 1 | -1, footBone: THREE.Bone) => {
    const geo = trackGeo(makeClosedLathe(legProfile, legRadialSegs, -Math.PI, Math.PI * 2));
    const baseLocalPos = captureBasePositions(geo);

    const upLegIdx = sideSign > 0 ? BONE.LeftUpLeg : BONE.RightUpLeg;
    const kneeIdx = sideSign > 0 ? BONE.LeftLeg : BONE.RightLeg;
    const footIdx = sideSign > 0 ? BONE.LeftFoot : BONE.RightFoot;

    applySkinWeights(geo, (_x, y, _z, out) => {
      if (y > -0.355) {
        out.push([upLegIdx, 1]);
      } else if (y >= -0.475) {
        const wKnee = THREE.MathUtils.smoothstep(-y, 0.355, 0.475);
        out.push([upLegIdx, 1 - wKnee], [kneeIdx, wKnee]);
      } else if (y >= -0.768) {
        out.push([kneeIdx, 1]);
      } else {
        const wFoot = THREE.MathUtils.smoothstep(-y, 0.768, 0.808) * 0.25;
        out.push([kneeIdx, 1 - wFoot], [footIdx, wFoot]);
      }
    });

    offsetGeometry(geo, sideSign * hipBindX, hipBindY, 0);
    const legMesh = new THREE.SkinnedMesh(geo, jeansMat);
    legMesh.name = sideSign > 0 ? 'LeftLegMesh' : 'RightLegMesh';
    skinnedMeshes.push(legMesh);

    const ankleCollar = new THREE.Mesh(trackGeo(new THREE.SphereGeometry(0.048, 8, 6)), skinMat);
    ankleCollar.name = sideSign > 0 ? 'LeftAnkle' : 'RightAnkle';
    ankleCollar.position.y = -0.003;
    footBone.add(ankleCollar);

    // Sculpted layered suede/leather sneaker: padded collar, heel counter, toe box, gold tongue & 3D laces
    const shoeUpper = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(0.102, 0.056, 0.205)), shoeMat);
    shoeUpper.name = sideSign > 0 ? 'LeftShoeUpper' : 'RightShoeUpper';
    shoeUpper.position.set(0, -0.028, 0.042);
    shoeUpper.castShadow = true;
    footBone.add(shoeUpper);

    const shoeCollarRim = new THREE.Mesh(trackGeo(new THREE.CylinderGeometry(0.056, 0.059, 0.026, 12)), shoeDarkMat);
    shoeCollarRim.scale.set(0.95, 1.0, 1.18);
    shoeCollarRim.position.set(0, -0.004, -0.004);
    shoeCollarRim.castShadow = true;
    footBone.add(shoeCollarRim);

    const shoeHeelCounter = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(0.106, 0.046, 0.054)), shoeDarkMat);
    shoeHeelCounter.position.set(0, -0.032, -0.036);
    footBone.add(shoeHeelCounter);

    const shoeTongue = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(0.068, 0.034, 0.064)), shoeLaceMat);
    shoeTongue.position.set(0, -0.004, 0.062);
    shoeTongue.rotation.x = -0.58;
    footBone.add(shoeTongue);

    for (let li = 0; li < 3; li++) {
      const lz = 0.072 + li * 0.024;
      const ly = -0.004 - li * 0.008;
      const lace = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(0.074, 0.007, 0.011)), shoeLaceMat);
      lace.position.set(0, ly, lz);
      lace.rotation.y = li % 2 === 0 ? 0.16 : -0.16;
      footBone.add(lace);
    }

    const shoeToe = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(0.095, 0.038, 0.068)), shoeMat);
    shoeToe.name = sideSign > 0 ? 'LeftShoeToe' : 'RightShoeToe';
    shoeToe.position.set(0, -0.038, 0.158);
    shoeToe.rotation.x = 0.22;
    footBone.add(shoeToe);

    const shoeMidsole = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(0.108, 0.024, 0.264)), soleMat);
    shoeMidsole.name = sideSign > 0 ? 'LeftShoeMidsole' : 'RightShoeMidsole';
    shoeMidsole.position.set(0, -0.066, 0.068);
    shoeMidsole.castShadow = true;
    footBone.add(shoeMidsole);

    const shoeToeBumper = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(0.102, 0.02, 0.022)), soleMat);
    shoeToeBumper.position.set(0, -0.062, 0.194);
    footBone.add(shoeToeBumper);

    return { geo, baseLocalPos, legMesh };
  };

  const leftLegRig = buildSkinnedLeg(1, leftFoot);
  const rightLegRig = buildSkinnedLeg(-1, rightFoot);

  // Bind all SkinnedMeshes cleanly to the rest-pose Skeleton under MotionPivot
  root.updateMatrixWorld(true);
  const skeleton = new THREE.Skeleton(bones);
  for (const sm of skinnedMeshes) {
    sm.castShadow = true;
    sm.receiveShadow = true;
    sm.frustumCulled = false;
    rollPivot.add(sm);
    sm.bind(skeleton);
  }

  const morphTmp = new THREE.Vector3();

  const applyBodyStats = (muscle: number, fat: number) => {
    const m = THREE.MathUtils.clamp(muscle / 100, 0, 1);
    const f = THREE.MathUtils.clamp(fat / 100, 0, 1);

    // Non-linear physique curves so Skinny, Fit/Ripped, and Overweight/Obese silhouettes read clearly
    const skinny = THREE.MathUtils.clamp((22 - fat) / 22, 0, 1) * (1 - m * 0.65);
    const fitTone = THREE.MathUtils.smoothstep(m, 0.14, 1.0);
    const fitPeak = Math.pow(m, 1.2);
    const heavy = THREE.MathUtils.smoothstep(f, 0.22, 1.0);
    const obese = THREE.MathUtils.smoothstep(f, 0.54, 1.0);

    const morphParams: TorsoMorphParams = {
      chestW: 1.01 * (1 - skinny * 0.085 + fitPeak * 0.14 + heavy * 0.2),
      chestD: 0.74 * (1 - skinny * 0.095 + fitPeak * 0.08 + heavy * 0.32),
      bellyW: 0.95 * (1 - skinny * 0.11 - fitPeak * 0.075 * (1 - heavy) + heavy * 0.42 + obese * 0.1),
      bellyD: 0.72 * (1 - skinny * 0.12 - fitPeak * 0.03 * (1 - heavy) + heavy * 0.48 + obese * 0.11),
      skinny,
      fitTone,
      fitPeak,
      heavy,
      obese,
    };

    // Detailed anatomical bump relief & matte cotton streetwear tee shading
    const defDetail = fitTone * (1 - THREE.MathUtils.smoothstep(heavy, 0.15, 0.65));
    const skinRough = THREE.MathUtils.clamp(0.72 - fitPeak * 0.14 + obese * 0.05, 0.56, 0.78);
    skinMat.roughness = skinRough;
    armSkinMat.roughness = skinRough;
    armSkinMat.bumpScale = 0.001 + defDetail * 0.013;
    shirtMat.bumpScale = 0.002 + defDetail * 0.015;
    shirtMat.roughness = THREE.MathUtils.clamp(0.78 - fitPeak * 0.08, 0.68, 0.80);
    abdomenShirtMat.bumpScale = 0.002 + defDetail * 0.017;
    abdomenShirtMat.roughness = THREE.MathUtils.clamp(0.78 - fitPeak * 0.08, 0.68, 0.80);
    sleeveMat.roughness = THREE.MathUtils.clamp(0.79 - fitPeak * 0.07, 0.70, 0.82);

    // 1. Vertex-morph Chest & Abdomen in rollPivot bind space
    const chestPosAttr = chestGeo.getAttribute('position') as THREE.BufferAttribute;
    const chestArr = chestPosAttr.array as Float32Array;
    for (let i = 0; i < chestArr.length; i += 3) {
      evaluateTorsoVertex(
        chestBaseLocalPos[i],
        chestBaseLocalPos[i + 1],
        chestBaseLocalPos[i + 2],
        morphParams,
        morphTmp
      );
      chestArr[i] = morphTmp.x;
      chestArr[i + 1] = morphTmp.y + chestBindY;
      chestArr[i + 2] = morphTmp.z;
    }
    chestPosAttr.needsUpdate = true;
    chestGeo.computeVertexNormals();
    weldLatheSeamNormals(chestGeo, chestRadialSegs, chestProfile.length);
    chestGeo.computeBoundingBox();
    chestGeo.computeBoundingSphere();

    const abdomenPosAttr = abdomenGeo.getAttribute('position') as THREE.BufferAttribute;
    const abdomenArr = abdomenPosAttr.array as Float32Array;
    for (let i = 0; i < abdomenArr.length; i += 3) {
      evaluateTorsoVertex(
        abdomenBaseLocalPos[i],
        abdomenBaseLocalPos[i + 1] - 0.22,
        abdomenBaseLocalPos[i + 2],
        morphParams,
        morphTmp
      );
      abdomenArr[i] = morphTmp.x;
      abdomenArr[i + 1] = morphTmp.y + chestBindY;
      abdomenArr[i + 2] = morphTmp.z;
    }
    abdomenPosAttr.needsUpdate = true;
    abdomenGeo.computeVertexNormals();
    weldLatheSeamNormals(abdomenGeo, abdomenRadialSegs, abdomenProfile.length);
    abdomenGeo.computeBoundingBox();
    abdomenGeo.computeBoundingSphere();

    // Synchronize duffel bag back distance & crossbody strap curve directly to morphed back profile
    torsoPointInto(morphTmp, -0.05, Math.PI, 0);
    const backLowerZ = morphTmp.z;
    torsoPointInto(morphTmp, 0.15, Math.PI, 0);
    const backUpperZ = morphTmp.z;
    const backSurfaceZ = Math.min(backLowerZ, backUpperZ);
    const bagZ = backSurfaceZ - 0.096;
    rebuildDuffelStrap(morphParams, bagZ);

    // 2. Pelvis, belt & waistband adjust cleanly underneath gut overhang (SkinnedMesh morphed directly)
    const hipWScale = 1 - skinny * 0.1 + heavy * 0.36 + obese * 0.08 + fitPeak * 0.03;
    const hipDScale = 1 - skinny * 0.11 + heavy * 0.42 + obese * 0.12;
    const waistZShift = heavy * 0.016 + obese * 0.008;
    const pelvisPosAttr = pelvisGeo.getAttribute('position') as THREE.BufferAttribute;
    const pelvisArr = pelvisPosAttr.array as Float32Array;
    for (let i = 0; i < pelvisArr.length; i += 3) {
      pelvisArr[i] = pelvisBasePos[i] * 1.02 * hipWScale;
      pelvisArr[i + 1] = pelvisBasePos[i + 1];
      pelvisArr[i + 2] = pelvisBasePos[i + 2] * 0.8 * hipDScale;
    }
    pelvisPosAttr.needsUpdate = true;
    pelvisGeo.computeVertexNormals();
    weldLatheSeamNormals(pelvisGeo, pelvisRadialSegs, pelvisProfile.length);
    pelvisGeo.computeBoundingBox();
    pelvisGeo.computeBoundingSphere();

    crotchBridge.scale.set(1.08 * hipWScale, 0.62 + heavy * 0.06, 0.78 * hipDScale);
    waistBandAnchor.scale.set(hipWScale, 1, hipDScale);
    waistBandAnchor.position.z = waistZShift;
    buckleGroup.position.z = 0.142 * hipDScale + waistZShift;

    // 3. Neck stays trim & normal-proportioned; Head features defined male chin + jawline
    const neckW = 1 - skinny * 0.09 + heavy * 0.05;
    const neckD = 1 - skinny * 0.08 + heavy * 0.06;
    const neckPosAttr = neckGeo.getAttribute('position') as THREE.BufferAttribute;
    const neckArr = neckPosAttr.array as Float32Array;
    for (let i = 0; i < neckArr.length; i += 3) {
      neckArr[i] = neckBaseLocalPos[i] * neckW;
      neckArr[i + 1] = neckBaseLocalPos[i + 1] + neckBindY;
      neckArr[i + 2] = neckBaseLocalPos[i + 2] * neckD;
    }
    neckPosAttr.needsUpdate = true;
    neckGeo.computeVertexNormals();
    weldLatheSeamNormals(neckGeo, neckRadialSegs, neckProfile.length);
    neckGeo.computeBoundingBox();
    neckGeo.computeBoundingSphere();

    const headW = 0.9 * (1 - skinny * 0.055 + heavy * 0.07);
    const headD = 1.06 * (1 - skinny * 0.04 + heavy * 0.085);
    const headPosAttr = headGeo.getAttribute('position') as THREE.BufferAttribute;
    const headArr = headPosAttr.array as Float32Array;
    for (let i = 0; i < headArr.length; i += 3) {
      const bx = headBasePos[i];
      const by = headBasePos[i + 1];
      const bz = headBasePos[i + 2];
      // Lower jaw / cheek & double-chin fullness below eye level (by < 0.09)
      const jawBand = 1 - THREE.MathUtils.smoothstep(by, 0.025, 0.088);
      const r = Math.hypot(bx, bz);
      const cheekSide = r > 1e-4 ? Math.abs(bx / r) : 0;
      const chinFront = r > 1e-4 ? Math.max(0, bz / r) : 0;
      const jowlExpand = 1 + jawBand * (heavy * 0.18 + obese * 0.09) * (0.55 + 0.45 * cheekSide);
      headArr[i] = bx * jowlExpand;
      headArr[i + 1] = by - jawBand * chinFront * (heavy * 0.008 + obese * 0.006);
      headArr[i + 2] = bz * jowlExpand + jawBand * chinFront * (heavy * 0.012 + obese * 0.008);
    }
    headPosAttr.needsUpdate = true;
    headGeo.computeVertexNormals();
    weldLatheSeamNormals(headGeo, headRadialSegs, headProfile.length);
    headGeo.computeBoundingBox();
    headGeo.computeBoundingSphere();

    headMesh.scale.set(headW, 1.0, headD);
    const accScaleX = 1 + Math.max(0, headW - 0.9) * 0.85 - skinny * 0.025;
    const accScaleZ = 1 + Math.max(0, headD - 1.06) * 0.7 - skinny * 0.015;
    accessoryGroup.scale.set(accScaleX, 1, accScaleZ);
    hairGroup.scale.set(accScaleX, 1, accScaleZ);
    earMeshes[0].position.x = -0.082 * (headW / 0.9);
    earMeshes[1].position.x = 0.082 * (headW / 0.9);

    // 4. Skinned Continuous Arms: deltoids, crisp bicep/tricep separation, smooth elbow & tapered forearms
    const shoulderOffset = 0.2 * (1 - skinny * 0.08 + fitPeak * 0.15 + heavy * 0.19);
    leftShoulder.position.x = shoulderOffset;
    rightShoulder.position.x = -shoulderOffset;
    const shoulderDropY = 0.21 - heavy * 0.008 + fitPeak * 0.004;
    leftShoulder.position.y = shoulderDropY;
    rightShoulder.position.y = shoulderDropY;

    const armBulk = 1 - skinny * 0.15 + fitPeak * 0.24 + heavy * 0.25;
    const deltScaleW = 0.94 * (1 - skinny * 0.14 + fitPeak * 0.22 + heavy * 0.22);
    const deltScaleD = 0.93 * (1 - skinny * 0.14 + fitPeak * 0.20 + heavy * 0.22);
    const elbowBulk = 1 - skinny * 0.12 + fitPeak * 0.14 + heavy * 0.18;
    const wristScale = 1 - skinny * 0.1 + fitPeak * 0.05 + heavy * 0.11;
    const upperForeScale = 1 - skinny * 0.13 + fitPeak * 0.22 + heavy * 0.18;

    const morphArm = (
      rig: {
        geo: THREE.BufferGeometry;
        baseLocalPos: Float32Array;
        sleeveGeo: THREE.BufferGeometry;
        sleeveBaseLocalPos: Float32Array;
      },
      sideSign: 1 | -1
    ) => {
      const posAttr = rig.geo.getAttribute('position') as THREE.BufferAttribute;
      const arr = posAttr.array as Float32Array;
      const restX = sideSign * shoulderBindX;

      for (let i = 0; i < arr.length; i += 3) {
        const bx = rig.baseLocalPos[i];
        const by = rig.baseLocalPos[i + 1];
        const bz = rig.baseLocalPos[i + 2];
        const r = Math.hypot(bx, bz);
        const nz = r > 1e-4 ? bz / r : 0;

        // Upper arm & bicep/tricep + deltoid cap (y > -0.265)
        const midUpper =
          THREE.MathUtils.smoothstep(by, -0.24, -0.15) *
          (1 - THREE.MathUtils.smoothstep(by, -0.068, -0.01));
        const deltTiePinch =
          1 -
          fitPeak *
            0.08 *
            THREE.MathUtils.smoothstep(by, -0.08, -0.045) *
            (1 - THREE.MathUtils.smoothstep(by, -0.025, 0.0));
        const deltCapWeight = THREE.MathUtils.smoothstep(by, -0.04, 0.01);
        const upperArmScale =
          THREE.MathUtils.lerp(elbowBulk, armBulk, THREE.MathUtils.smoothstep(by, -0.265, -0.205)) *
          deltTiePinch;

        const wristToElbow = THREE.MathUtils.smoothstep(by, -0.505, -0.32);
        const forearmScale = THREE.MathUtils.lerp(wristScale, upperForeScale, wristToElbow);
        const elbowBlend = THREE.MathUtils.smoothstep(by, -0.29, -0.24);

        const sxBase = THREE.MathUtils.lerp(forearmScale, upperArmScale, elbowBlend);
        const sx = THREE.MathUtils.lerp(sxBase, deltScaleW, deltCapWeight);
        const sz = THREE.MathUtils.lerp(sxBase, deltScaleD, deltCapWeight);

        const bicepFwd = Math.max(0, nz) * fitTone * (1 - obese * 0.4) * 0.017 * midUpper;
        const tricepBack = Math.max(0, -nz) * (fitPeak * 0.012 + heavy * 0.012) * midUpper;

        arr[i] = restX + bx * sx;
        arr[i + 1] = shoulderBindY + by;
        arr[i + 2] = bz * sz + bicepFwd - tricepBack;
      }

      posAttr.needsUpdate = true;
      rig.geo.computeVertexNormals();
      weldLatheSeamNormals(rig.geo, armRadialSegs, armProfile.length);
      rig.geo.computeBoundingBox();
      rig.geo.computeBoundingSphere();

      // Morph fitted short sleeve to follow deltoid/bicep musculature cleanly without skin clipping
      const sPosAttr = rig.sleeveGeo.getAttribute('position') as THREE.BufferAttribute;
      const sArr = sPosAttr.array as Float32Array;
      for (let i = 0; i < sArr.length; i += 3) {
        const bx = rig.sleeveBaseLocalPos[i];
        const by = rig.sleeveBaseLocalPos[i + 1];
        const bz = rig.sleeveBaseLocalPos[i + 2];
        const r = Math.hypot(bx, bz);
        const nz = r > 1e-4 ? bz / r : 0;

        const midUpper =
          THREE.MathUtils.smoothstep(by, -0.24, -0.15) *
          (1 - THREE.MathUtils.smoothstep(by, -0.068, -0.01));
        const deltTiePinch =
          1 -
          fitPeak *
            0.055 *
            THREE.MathUtils.smoothstep(by, -0.08, -0.045) *
            (1 - THREE.MathUtils.smoothstep(by, -0.025, 0.0));
        const deltCapWeight = THREE.MathUtils.smoothstep(by, -0.04, 0.01);
        const upperArmScale =
          THREE.MathUtils.lerp(elbowBulk, armBulk, THREE.MathUtils.smoothstep(by, -0.265, -0.205)) *
          deltTiePinch;

        const sx = THREE.MathUtils.lerp(upperArmScale, deltScaleW, deltCapWeight);
        const sz = THREE.MathUtils.lerp(upperArmScale, deltScaleD, deltCapWeight);

        const bicepFwd = Math.max(0, nz) * fitTone * (1 - obese * 0.4) * 0.018 * midUpper;
        const tricepBack = Math.max(0, -nz) * (fitPeak * 0.013 + heavy * 0.013) * midUpper;

        sArr[i] = restX + bx * sx;
        sArr[i + 1] = shoulderBindY + by;
        sArr[i + 2] = bz * sz + bicepFwd - tricepBack;
      }

      sPosAttr.needsUpdate = true;
      rig.sleeveGeo.computeVertexNormals();
      weldLatheSeamNormals(rig.sleeveGeo, armRadialSegs, sleeveProfile.length);
      rig.sleeveGeo.computeBoundingBox();
      rig.sleeveGeo.computeBoundingSphere();
    };
    morphArm(leftArmRig, 1);
    morphArm(rightArmRig, -1);

    // 5. Skinned Continuous Legs: quad sweep, sculpted knee contour, calf definition & widened hip sockets
    const hipOffset = 0.096 * (1 - skinny * 0.04 + fitPeak * 0.08 + heavy * 0.27 + obese * 0.08);
    leftHip.position.x = hipOffset;
    rightHip.position.x = -hipOffset;

    const legBulk = 1 - skinny * 0.13 + fitPeak * 0.19 + heavy * 0.33;
    const shinBulk = 1 - skinny * 0.11 + fitPeak * 0.12 + heavy * 0.22;

    const morphLeg = (
      rig: { geo: THREE.BufferGeometry; baseLocalPos: Float32Array },
      sideSign: 1 | -1
    ) => {
      const posAttr = rig.geo.getAttribute('position') as THREE.BufferAttribute;
      const arr = posAttr.array as Float32Array;
      const restX = sideSign * hipBindX;

      for (let i = 0; i < arr.length; i += 3) {
        const bx = rig.baseLocalPos[i];
        const by = rig.baseLocalPos[i + 1];
        const bz = rig.baseLocalPos[i + 2];
        const r = Math.hypot(bx, bz);
        const nz = r > 1e-4 ? bz / r : 0;
        const nOuter = r > 1e-4 ? (bx * sideSign) / r : 0;
        const nInner = Math.max(0, -nOuter);

        const kneeToHip = THREE.MathUtils.smoothstep(by, -0.46, -0.37);
        const localBulk = THREE.MathUtils.lerp(shinBulk, legBulk, kneeToHip);

        const quadBand =
          THREE.MathUtils.smoothstep(by, -0.37, -0.22) *
          (1 - THREE.MathUtils.smoothstep(by, -0.06, 0.02));
        const quadSweepFwd = Math.max(0, nz) * fitPeak * 0.018 * quadBand;
        const outerSweep = Math.max(0, nOuter) * (fitPeak * 0.014 + heavy * 0.012) * quadBand;
        const innerReliefWeight = THREE.MathUtils.smoothstep(by, -0.415, -0.28);
        const innerRelief =
          THREE.MathUtils.lerp(1, nInner * (1 - (heavy * 0.14 + fitPeak * 0.08)) + (1 - nInner), innerReliefWeight);

        // Subtle anatomical knee patella forward contour & rear gastrocnemius calf peak
        const kneeBump =
          Math.max(0, nz) *
          0.0045 *
          THREE.MathUtils.smoothstep(by, -0.455, -0.422) *
          (1 - THREE.MathUtils.smoothstep(by, -0.408, -0.375));
        const calfBand =
          THREE.MathUtils.smoothstep(by, -0.695, -0.585) *
          (1 - THREE.MathUtils.smoothstep(by, -0.495, -0.425));
        const calfBack = Math.max(0, -nz) * fitPeak * 0.014 * calfBand;

        arr[i] = restX + bx * localBulk * innerRelief + sideSign * outerSweep;
        arr[i + 1] = hipBindY + by;
        arr[i + 2] = bz * localBulk * 1.04 + quadSweepFwd + kneeBump - calfBack;
      }

      posAttr.needsUpdate = true;
      rig.geo.computeVertexNormals();
      weldLatheSeamNormals(rig.geo, legRadialSegs, legProfile.length);
      rig.geo.computeBoundingBox();
      rig.geo.computeBoundingSphere();
    };
    morphLeg(leftLegRig, 1);
    morphLeg(rightLegRig, -1);
  };

  applyBodyStats(28, 22);

  return {
    joints: {
      root,
      rollPivot,
      pelvis,
      spine,
      chest,
      neck,
      head,
      leftShoulder,
      leftElbow,
      leftHand,
      rightShoulder,
      rightElbow,
      rightHand,
      leftHip,
      leftKnee,
      leftFoot,
      rightHip,
      rightKnee,
      rightFoot,
      contactShadow,
    },
    skeleton,
    skinnedMeshes,
    applyBodyStats,
    updateDuffelPhysics,
    dispose: () => {
      skeleton.dispose();
      geometries.forEach((g) => g.dispose());
      materials.forEach((m) => m.dispose());
    },
  };
}

/**
 * Technical Humanoid Test Dummy built with the exact same 17-bone Skeleton,
 * lathe profiles, bone offsets, and skin-weight topology as `createPlayerRig`,
 * stripped of streetwear accessories and fitted with technical ligament/joint collars.
 */
export function createHumanDummyRig(textures: ProceduralTextureSet): HumanoidDummyRig {
  const geometries: THREE.BufferGeometry[] = [];
  const materials: THREE.Material[] = [];

  const trackGeo = <T extends THREE.BufferGeometry>(g: T): T => {
    geometries.push(g);
    return g;
  };
  const trackMat = <T extends THREE.Material>(m: T): T => {
    materials.push(m);
    return m;
  };

  // Human skin tone for the sparring fighter
  const shellMat = trackMat(
    new THREE.MeshStandardMaterial({
      color: 0xd9a684,
      roughness: 0.72,
      metalness: 0.02,
    })
  );
  const jointLigamentMat = trackMat(
    new THREE.MeshStandardMaterial({
      color: 0x252a32,
      roughness: 0.82,
      metalness: 0.08,
    })
  );
  const steelPinMat = trackMat(
    new THREE.MeshStandardMaterial({
      color: 0x737b86,
      roughness: 0.34,
      metalness: 0.74,
    })
  );
  const targetMat = trackMat(
    new THREE.MeshStandardMaterial({
      color: 0x9e3030,
      roughness: 0.56,
      metalness: 0.04,
    })
  );
  const shadowMat = trackMat(
    new THREE.MeshBasicMaterial({
      map: textures.contactShadow,
      transparent: true,
      depthWrite: false,
      opacity: 0.52,
    })
  );

  const root = new THREE.Group();
  root.name = 'HumanDummyRoot';

  const contactShadow = new THREE.Mesh(trackGeo(new THREE.PlaneGeometry(1.04, 1.04)), shadowMat);
  contactShadow.name = 'HumanDummyShadow';
  contactShadow.rotation.x = -Math.PI / 2;
  contactShadow.position.y = 0.015;
  root.add(contactShadow);

  const rollPivot = new THREE.Group();
  rollPivot.name = 'MotionPivot';
  rollPivot.position.y = 0.94;
  root.add(rollPivot);

  const BONE = {
    Hips: 0,
    Spine: 1,
    Chest: 2,
    Neck: 3,
    Head: 4,
    LeftUpperArm: 5,
    LeftForeArm: 6,
    LeftHand: 7,
    RightUpperArm: 8,
    RightForeArm: 9,
    RightHand: 10,
    LeftUpLeg: 11,
    LeftLeg: 12,
    LeftFoot: 13,
    RightUpLeg: 14,
    RightLeg: 15,
    RightFoot: 16,
  } as const;

  const makeBone = (name: string, x: number, y: number, z: number, parent: THREE.Object3D): THREE.Bone => {
    const b = new THREE.Bone();
    b.name = name;
    b.position.set(x, y, z);
    parent.add(b);
    return b;
  };

  // Exact same 17-bone hierarchy & coordinates as playerRig
  const pelvis = makeBone('Hips', 0, 0, 0, rollPivot);
  const spine = makeBone('Spine', 0, 0.095, 0, pelvis);
  const chest = makeBone('Chest', 0, 0.22, 0, spine);
  const neck = makeBone('Neck', 0, 0.264, 0, chest);
  const head = makeBone('Head', 0, 0.088, 0, neck);

  const leftShoulder = makeBone('LeftUpperArm', 0.205, 0.21, 0, chest);
  const leftElbow = makeBone('LeftForeArm', 0, -0.265, 0, leftShoulder);
  const leftHand = makeBone('LeftHand', 0, -0.245, 0, leftElbow);

  const rightShoulder = makeBone('RightUpperArm', -0.205, 0.21, 0, chest);
  const rightElbow = makeBone('RightForeArm', 0, -0.265, 0, rightShoulder);
  const rightHand = makeBone('RightHand', 0, -0.245, 0, rightElbow);

  const leftHip = makeBone('LeftUpLeg', 0.096, -0.055, 0, pelvis);
  const leftKnee = makeBone('LeftLeg', 0, -0.415, 0, leftHip);
  const leftFoot = makeBone('LeftFoot', 0, -0.395, 0, leftKnee);

  const rightHip = makeBone('RightUpLeg', -0.096, -0.055, 0, pelvis);
  const rightKnee = makeBone('RightLeg', 0, -0.415, 0, rightHip);
  const rightFoot = makeBone('RightFoot', 0, -0.395, 0, rightKnee);

  const bones: THREE.Bone[] = [
    pelvis,
    spine,
    chest,
    neck,
    head,
    leftShoulder,
    leftElbow,
    leftHand,
    rightShoulder,
    rightElbow,
    rightHand,
    leftHip,
    leftKnee,
    leftFoot,
    rightHip,
    rightKnee,
    rightFoot,
  ];
  const skinnedMeshes: THREE.SkinnedMesh[] = [];

  const spineBindY = 0.095;
  const chestBindY = 0.315;
  const neckBindY = 0.579;
  const shoulderBindX = 0.205;
  const shoulderBindY = chestBindY + 0.21;
  const hipBindX = 0.096;
  const hipBindY = -0.055;

  // 1. Pelvis (SkinnedMesh bound to Hips + subtle Spine blend, shaped anatomically without baggy jeans)
  const pelvisProfile: [number, number][] = [
    [0.0, -0.115],
    [0.116, -0.092],
    [0.148, -0.025],
    [0.144, 0.045],
    [0.138, 0.082],
    [0.0, 0.092],
  ];
  const pelvisRadialSegs = 16;
  const pelvisGeo = trackGeo(makeClosedLathe(pelvisProfile, pelvisRadialSegs, -Math.PI, Math.PI * 2));
  const pelvisPosAttr = pelvisGeo.getAttribute('position') as THREE.BufferAttribute;
  const pelvisArr = pelvisPosAttr.array as Float32Array;
  for (let i = 0; i < pelvisArr.length; i += 3) {
    pelvisArr[i] *= 1.04;
    pelvisArr[i + 2] *= 0.78;
  }
  pelvisPosAttr.needsUpdate = true;
  pelvisGeo.computeVertexNormals();
  weldLatheSeamNormals(pelvisGeo, pelvisRadialSegs, pelvisProfile.length);
  applySkinWeights(pelvisGeo, (_x, y, _z, out) => {
    const wSpine = THREE.MathUtils.smoothstep(y, 0.045, 0.092) * 0.16;
    out.push([BONE.Hips, 1 - wSpine], [BONE.Spine, wSpine]);
  });
  const pelvisMesh = new THREE.SkinnedMesh(pelvisGeo, shellMat);
  pelvisMesh.name = 'DummyPelvisMesh';
  skinnedMeshes.push(pelvisMesh);

  // Pelvic socket bridge + iliac ligament collar & lumbar ring
  const pelvicJointBridge = new THREE.Mesh(trackGeo(new THREE.SphereGeometry(0.102, 10, 8)), jointLigamentMat);
  pelvicJointBridge.scale.set(1.02, 0.62, 0.74);
  pelvicJointBridge.position.set(0, -0.068, 0);
  pelvicJointBridge.castShadow = true;
  pelvis.add(pelvicJointBridge);

  const iliacLigamentBand = new THREE.Mesh(
    trackGeo(new THREE.CylinderGeometry(0.148, 0.151, 0.03, 18)),
    jointLigamentMat
  );
  iliacLigamentBand.scale.set(1.03, 1, 0.78);
  iliacLigamentBand.position.y = 0.068;
  pelvis.add(iliacLigamentBand);

  // 2. Contoured Abdomen (SkinnedMesh across Hips -> Spine -> Chest)
  const abdomenProfile: [number, number][] = [
    [0.0, -0.05],
    [0.138, -0.036],
    [0.140, -0.012],
    [0.141, 0.012],
    [0.141, 0.036],
    [0.141, 0.06],
    [0.140, 0.084],
    [0.141, 0.108],
    [0.142, 0.132],
    [0.144, 0.156],
    [0.147, 0.18],
    [0.152, 0.202],
    [0.155, 0.22],
    [0.0, 0.235],
  ];
  const abdomenRadialSegs = 28;
  const abdomenGeo = trackGeo(makeClosedLathe(abdomenProfile, abdomenRadialSegs, -Math.PI, Math.PI * 2));

  // 3. Chest / Ribcage & Pecs (SkinnedMesh Spine -> Chest)
  const chestProfile: [number, number][] = [
    [0.0, -0.05],
    [0.118, -0.04],
    [0.151, -0.015],
    [0.158, 0.025],
    [0.168, 0.068],
    [0.181, 0.112],
    [0.188, 0.156],
    [0.187, 0.198],
    [0.171, 0.236],
    [0.12, 0.262],
    [0.0, 0.272],
  ];
  const chestRadialSegs = 28;
  const chestGeo = trackGeo(makeClosedLathe(chestProfile, chestRadialSegs, -Math.PI, Math.PI * 2));

  // Neutral technical athletic torso shaping (identical vertex contour formula)
  const shapeTorsoGeo = (geo: THREE.BufferGeometry, yOffsetToChest: number, bindOffsetY: number, segs: number, profLen: number) => {
    const posAttr = geo.getAttribute('position') as THREE.BufferAttribute;
    const arr = posAttr.array as Float32Array;
    for (let i = 0; i < arr.length; i += 3) {
      const bx = arr[i];
      const byInChest = arr[i + 1] + yOffsetToChest;
      const bz = arr[i + 2];
      const r = Math.hypot(bx, bz);
      if (r < 1e-5) {
        arr[i + 1] = byInChest + bindOffsetY;
        continue;
      }
      const nx = bx / r;
      const nz = bz / r;
      const absNx = Math.abs(nx);
      const cWeight = THREE.MathUtils.smoothstep(byInChest, -0.045, 0.065);
      const sx = THREE.MathUtils.lerp(0.93, 1.05, cWeight);
      const sz = THREE.MathUtils.lerp(0.71, 0.76, cWeight);

      let x = bx * sx;
      const y = byInChest + bindOffsetY;
      let z = bz * sz;

      // Subtle anatomical pec/ribcage + abdominal ridge
      const pecBand =
        THREE.MathUtils.smoothstep(byInChest, 0.072, 0.108) *
        (1 - THREE.MathUtils.smoothstep(byInChest, 0.205, 0.252));
      const frontPow = Math.pow(Math.max(0, nz), 1.3);
      const sternalCut = 1 - THREE.MathUtils.smoothstep(absNx, 0.0, 0.07);
      const pecLobe =
        THREE.MathUtils.smoothstep(absNx, 0.05, 0.24) *
        (1 - THREE.MathUtils.smoothstep(absNx, 0.48, 0.72));
      z += 0.35 * pecBand * frontPow * (0.014 * pecLobe - 0.004 * sternalCut);

      const latBand =
        THREE.MathUtils.smoothstep(byInChest, -0.01, 0.11) *
        (1 - THREE.MathUtils.smoothstep(byInChest, 0.205, 0.265));
      const latSide = Math.pow(absNx, 1.25) * THREE.MathUtils.smoothstep(-nz, -0.45, 0.35);
      x += Math.sign(bx) * (0.008 * latBand * latSide);

      arr[i] = x;
      arr[i + 1] = y;
      arr[i + 2] = z;
    }
    posAttr.needsUpdate = true;
    geo.computeVertexNormals();
    weldLatheSeamNormals(geo, segs, profLen);
  };

  shapeTorsoGeo(abdomenGeo, -0.22, chestBindY, abdomenRadialSegs, abdomenProfile.length);
  applySkinWeights(abdomenGeo, (_x, yRoll, _z, out) => {
    if (yRoll < 0.145) {
      const wSpine = THREE.MathUtils.lerp(0.35, 1.0, THREE.MathUtils.smoothstep(yRoll, 0.045, 0.145));
      out.push([BONE.Hips, 1 - wSpine], [BONE.Spine, wSpine]);
    } else if (yRoll > 0.235) {
      const wChest = THREE.MathUtils.smoothstep(yRoll, 0.235, 0.33) * 0.72;
      out.push([BONE.Spine, 1 - wChest], [BONE.Chest, wChest]);
    } else {
      out.push([BONE.Spine, 1]);
    }
  });
  const abdomenMesh = new THREE.SkinnedMesh(abdomenGeo, shellMat);
  abdomenMesh.name = 'DummyAbdomenMesh';
  skinnedMeshes.push(abdomenMesh);

  shapeTorsoGeo(chestGeo, 0, chestBindY, chestRadialSegs, chestProfile.length);
  applySkinWeights(chestGeo, (_x, yRoll, _z, out) => {
    if (yRoll < 0.355) {
      const wChest = THREE.MathUtils.lerp(0.28, 1.0, THREE.MathUtils.smoothstep(yRoll, 0.265, 0.355));
      out.push([BONE.Spine, 1 - wChest], [BONE.Chest, wChest]);
    } else {
      out.push([BONE.Chest, 1]);
    }
  });
  const chestMesh = new THREE.SkinnedMesh(chestGeo, shellMat);
  chestMesh.name = 'DummyChestMesh';
  skinnedMeshes.push(chestMesh);

  // Lumbar spine articulation collar + dorsal vertebral segments
  const lumbarLigamentRing = new THREE.Mesh(
    trackGeo(new THREE.CylinderGeometry(0.136, 0.138, 0.026, 20)),
    jointLigamentMat
  );
  lumbarLigamentRing.scale.set(0.96, 1, 0.73);
  lumbarLigamentRing.position.y = 0.055;
  spine.add(lumbarLigamentRing);

  for (let vi = 0; vi < 4; vi++) {
    const vertebra = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(0.028, 0.026, 0.022)), steelPinMat);
    vertebra.position.set(0, 0.03 + vi * 0.048, -0.104);
    spine.add(vertebra);
  }

  // Chest sternum strike plate, ribcage alignment seam & clavicle ligament straps
  const sternumTarget = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(0.088, 0.115, 0.016)), targetMat);
  sternumTarget.position.set(0, 0.125, 0.139);
  chest.add(sternumTarget);

  const sternumPin = new THREE.Mesh(trackGeo(new THREE.CylinderGeometry(0.013, 0.013, 0.018, 12)), steelPinMat);
  sternumPin.rotation.x = Math.PI / 2;
  sternumPin.position.set(0, 0.125, 0.143);
  chest.add(sternumPin);

  for (const side of [-1, 1] as const) {
    const clavicleStrap = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(0.135, 0.02, 0.03)), jointLigamentMat);
    clavicleStrap.position.set(side * 0.105, 0.225, 0.075);
    clavicleStrap.rotation.z = -side * 0.14;
    clavicleStrap.rotation.y = -side * 0.26;
    chest.add(clavicleStrap);
  }

  for (let vi = 0; vi < 4; vi++) {
    const dorsalVertebra = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(0.026, 0.028, 0.022)), steelPinMat);
    dorsalVertebra.position.set(0, 0.045 + vi * 0.054, -0.128 - vi * 0.004);
    chest.add(dorsalVertebra);
  }

  // Trapezius shoulder collar
  const upperTrapProfile: [number, number][] = [
    [0.0, 0.0],
    [0.094, 0.004],
    [0.070, 0.026],
    [0.055, 0.045],
    [0.0, 0.052],
  ];
  const upperTrapMesh = new THREE.Mesh(trackGeo(makeClosedLathe(upperTrapProfile, 16)), shellMat);
  upperTrapMesh.scale.set(1.0, 0.88, 0.72);
  upperTrapMesh.position.set(0, 0.248, -0.004);
  upperTrapMesh.castShadow = true;
  chest.add(upperTrapMesh);

  // 4. Neck (SkinnedMesh Chest -> Neck -> Head) + cervical ligament collar
  const neckProfile: [number, number][] = [
    [0.0, -0.028],
    [0.055, -0.01],
    [0.048, 0.045],
    [0.045, 0.095],
    [0.0, 0.115],
  ];
  const neckRadialSegs = 16;
  const neckGeo = trackGeo(makeClosedLathe(neckProfile, neckRadialSegs));
  offsetGeometry(neckGeo, 0, neckBindY, 0);
  applySkinWeights(neckGeo, (_x, yRoll, _z, out) => {
    if (yRoll < neckBindY + 0.02) {
      const wNeck = THREE.MathUtils.lerp(0.55, 1.0, THREE.MathUtils.smoothstep(yRoll, neckBindY - 0.028, neckBindY + 0.02));
      out.push([BONE.Chest, 1 - wNeck], [BONE.Neck, wNeck]);
    } else if (yRoll > neckBindY + 0.06) {
      const wHead = THREE.MathUtils.smoothstep(yRoll, neckBindY + 0.06, neckBindY + 0.115) * 0.55;
      out.push([BONE.Neck, 1 - wHead], [BONE.Head, wHead]);
    } else {
      out.push([BONE.Neck, 1]);
    }
  });
  const neckMesh = new THREE.SkinnedMesh(neckGeo, shellMat);
  neckMesh.name = 'DummyNeckMesh';
  skinnedMeshes.push(neckMesh);

  const cervicalCollar = new THREE.Mesh(
    trackGeo(new THREE.CylinderGeometry(0.052, 0.055, 0.024, 16)),
    jointLigamentMat
  );
  cervicalCollar.position.y = 0.045;
  neck.add(cervicalCollar);

  // 5. Technical Mannequin Head (exact same 8-point cranial profile, no hair/cap/shades)
  const headProfile: [number, number][] = [
    [0.0, -0.018],
    [0.054, -0.006],
    [0.074, 0.036],
    [0.088, 0.088],
    [0.09, 0.135],
    [0.084, 0.182],
    [0.062, 0.212],
    [0.0, 0.224],
  ];
  const headRadialSegs = 20;
  const headGeo = trackGeo(makeClosedLathe(headProfile, headRadialSegs, -Math.PI, Math.PI * 2));
  const headMesh = new THREE.Mesh(headGeo, shellMat);
  headMesh.name = 'DummyHeadMesh';
  headMesh.scale.set(0.9, 1.0, 1.06);
  headMesh.castShadow = true;
  head.add(headMesh);

  // Technical facial ridge, jaw hinge pins & target markings
  const noseRidge = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(0.020, 0.038, 0.022)), shellMat);
  noseRidge.position.set(0, 0.098, 0.091);
  noseRidge.rotation.x = -0.2;
  head.add(noseRidge);

  const visorSensorBand = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(0.128, 0.024, 0.024)), jointLigamentMat);
  visorSensorBand.position.set(0, 0.122, 0.088);
  head.add(visorSensorBand);

  const headTargetStrip = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(0.014, 0.14, 0.016)), targetMat);
  headTargetStrip.position.set(0, 0.125, 0.089);
  head.add(headTargetStrip);

  const cranialSeamRing = new THREE.Mesh(trackGeo(new THREE.TorusGeometry(0.086, 0.0055, 6, 22)), jointLigamentMat);
  cranialSeamRing.rotation.x = Math.PI / 2;
  cranialSeamRing.scale.set(0.92, 1.06, 1);
  cranialSeamRing.position.set(0, 0.145, 0);
  head.add(cranialSeamRing);

  for (const ex of [-0.082, 0.082]) {
    const jawPin = new THREE.Mesh(trackGeo(new THREE.CylinderGeometry(0.015, 0.015, 0.018, 10)), steelPinMat);
    jawPin.rotation.z = Math.PI / 2;
    jawPin.position.set(ex, 0.092, -0.004);
    head.add(jawPin);
  }

  // 6. Skinned Articulated Arms (exact same armProfile, offsets, and UpperArm->ForeArm->Hand weights)
  const armProfile: [number, number][] = [
    [0.0, -0.514],
    [0.025, -0.506],
    [0.029, -0.478],
    [0.035, -0.422],
    [0.041, -0.362],
    [0.043, -0.318],
    [0.039, -0.290],
    [0.038, -0.265],
    [0.039, -0.240],
    [0.043, -0.205],
    [0.049, -0.145],
    [0.050, -0.085],
    [0.049, -0.035],
    [0.054, -0.005],
    [0.051, 0.024],
    [0.037, 0.045],
    [0.0, 0.054],
  ];
  const armRadialSegs = 20;

  const buildDummyArm = (sideSign: 1 | -1, shoulderBone: THREE.Bone, elbowBone: THREE.Bone, handBone: THREE.Bone) => {
    const geo = trackGeo(makeClosedLathe(armProfile, armRadialSegs));
    const upperIdx = sideSign > 0 ? BONE.LeftUpperArm : BONE.RightUpperArm;
    const foreIdx = sideSign > 0 ? BONE.LeftForeArm : BONE.RightForeArm;
    const handIdx = sideSign > 0 ? BONE.LeftHand : BONE.RightHand;

    applySkinWeights(geo, (_x, y, _z, out) => {
      if (y > -0.215) {
        out.push([upperIdx, 1]);
      } else if (y >= -0.315) {
        const wFore = THREE.MathUtils.smoothstep(-y, 0.215, 0.315);
        out.push([upperIdx, 1 - wFore], [foreIdx, wFore]);
      } else if (y >= -0.478) {
        out.push([foreIdx, 1]);
      } else {
        const wHand = THREE.MathUtils.smoothstep(-y, 0.478, 0.514) * 0.6;
        out.push([foreIdx, 1 - wHand], [handIdx, wHand]);
      }
    });

    offsetGeometry(geo, sideSign * shoulderBindX, shoulderBindY, 0);
    const armMesh = new THREE.SkinnedMesh(geo, shellMat);
    armMesh.name = sideSign > 0 ? 'DummyLeftArmMesh' : 'DummyRightArmMesh';
    skinnedMeshes.push(armMesh);

    // Shoulder ball-socket collar + pin
    const shoulderSocket = new THREE.Mesh(trackGeo(new THREE.SphereGeometry(0.053, 12, 10)), jointLigamentMat);
    shoulderSocket.scale.set(0.92, 0.96, 0.92);
    shoulderSocket.position.set(-sideSign * 0.006, 0.0, 0);
    shoulderBone.add(shoulderSocket);

    const shoulderBolt = new THREE.Mesh(trackGeo(new THREE.CylinderGeometry(0.012, 0.012, 0.02, 10)), steelPinMat);
    shoulderBolt.rotation.z = Math.PI / 2;
    shoulderBolt.position.set(sideSign * 0.045, 0.0, 0);
    shoulderBone.add(shoulderBolt);

    // Elbow hinge band + collateral pins
    const elbowCollar = new THREE.Mesh(trackGeo(new THREE.CylinderGeometry(0.041, 0.041, 0.042, 14)), jointLigamentMat);
    elbowBone.add(elbowCollar);

    const elbowPin = new THREE.Mesh(trackGeo(new THREE.CylinderGeometry(0.011, 0.011, 0.088, 10)), steelPinMat);
    elbowPin.rotation.z = Math.PI / 2;
    elbowBone.add(elbowPin);

    // Wrist ligament band + technical articulated dummy hand
    const wristCollar = new THREE.Mesh(trackGeo(new THREE.CylinderGeometry(0.029, 0.029, 0.024, 12)), jointLigamentMat);
    wristCollar.position.y = 0.002;
    handBone.add(wristCollar);

    const palmMesh = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(0.036, 0.062, 0.054)), shellMat);
    palmMesh.position.set(0, -0.03, 0.004);
    palmMesh.castShadow = true;
    handBone.add(palmMesh);

    const fingersMesh = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(0.032, 0.038, 0.042)), jointLigamentMat);
    fingersMesh.position.set(-sideSign * 0.006, -0.066, 0.011);
    fingersMesh.rotation.z = sideSign * 0.22;
    fingersMesh.castShadow = true;
    handBone.add(fingersMesh);

    const thumbMesh = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(0.019, 0.036, 0.022)), shellMat);
    thumbMesh.position.set(-sideSign * 0.018, -0.026, 0.03);
    thumbMesh.rotation.x = 0.25;
    handBone.add(thumbMesh);
  };

  buildDummyArm(1, leftShoulder, leftElbow, leftHand);
  buildDummyArm(-1, rightShoulder, rightElbow, rightHand);

  // 7. Skinned Articulated Legs (anatomical leg profile with exact hip/knee/foot bone offsets & weights)
  const dummyLegProfile: [number, number][] = [
    [0.0, -0.808],
    [0.041, -0.798],
    [0.044, -0.768],
    [0.050, -0.685],
    [0.064, -0.590],
    [0.063, -0.505],
    [0.056, -0.450],
    [0.054, -0.415],
    [0.057, -0.375],
    [0.068, -0.315],
    [0.080, -0.225],
    [0.089, -0.130],
    [0.092, -0.055],
    [0.084, 0.0],
    [0.056, 0.028],
    [0.0, 0.038],
  ];
  const legRadialSegs = 20;

  const buildDummyLeg = (sideSign: 1 | -1, hipBone: THREE.Bone, kneeBone: THREE.Bone, footBone: THREE.Bone) => {
    const geo = trackGeo(makeClosedLathe(dummyLegProfile, legRadialSegs, -Math.PI, Math.PI * 2));
    const upLegIdx = sideSign > 0 ? BONE.LeftUpLeg : BONE.RightUpLeg;
    const kneeIdx = sideSign > 0 ? BONE.LeftLeg : BONE.RightLeg;
    const footIdx = sideSign > 0 ? BONE.LeftFoot : BONE.RightFoot;

    applySkinWeights(geo, (_x, y, _z, out) => {
      if (y > -0.355) {
        out.push([upLegIdx, 1]);
      } else if (y >= -0.475) {
        const wKnee = THREE.MathUtils.smoothstep(-y, 0.355, 0.475);
        out.push([upLegIdx, 1 - wKnee], [kneeIdx, wKnee]);
      } else if (y >= -0.768) {
        out.push([kneeIdx, 1]);
      } else {
        const wFoot = THREE.MathUtils.smoothstep(-y, 0.768, 0.808) * 0.25;
        out.push([kneeIdx, 1 - wFoot], [footIdx, wFoot]);
      }
    });

    offsetGeometry(geo, sideSign * hipBindX, hipBindY, 0);
    const legMesh = new THREE.SkinnedMesh(geo, shellMat);
    legMesh.name = sideSign > 0 ? 'DummyLeftLegMesh' : 'DummyRightLegMesh';
    skinnedMeshes.push(legMesh);

    // Hip socket collar
    const hipSocket = new THREE.Mesh(trackGeo(new THREE.CylinderGeometry(0.088, 0.092, 0.036, 16)), jointLigamentMat);
    hipSocket.position.y = -0.015;
    hipBone.add(hipSocket);

    // Knee hinge collar + patella ligament guard + lateral steel hinge pins
    const kneeCollar = new THREE.Mesh(trackGeo(new THREE.CylinderGeometry(0.056, 0.056, 0.052, 16)), jointLigamentMat);
    kneeBone.add(kneeCollar);

    const patellaCap = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(0.056, 0.058, 0.022)), shellMat);
    patellaCap.position.set(0, 0.005, 0.052);
    patellaCap.castShadow = true;
    kneeBone.add(patellaCap);

    const kneePin = new THREE.Mesh(trackGeo(new THREE.CylinderGeometry(0.013, 0.013, 0.118, 10)), steelPinMat);
    kneePin.rotation.z = Math.PI / 2;
    kneeBone.add(kneePin);

    // Ankle joint collar, Achilles ligament strap & flat-soled rounded dummy foot (sole at y = -0.075)
    const ankleSocket = new THREE.Mesh(trackGeo(new THREE.SphereGeometry(0.045, 10, 8)), jointLigamentMat);
    ankleSocket.position.y = -0.003;
    footBone.add(ankleSocket);

    const achillesLigament = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(0.022, 0.072, 0.016)), jointLigamentMat);
    achillesLigament.position.set(0, 0.032, -0.042);
    footBone.add(achillesLigament);

    const footUpper = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(0.086, 0.044, 0.185)), shellMat);
    footUpper.position.set(0, -0.036, 0.045);
    footUpper.castShadow = true;
    footBone.add(footUpper);

    const footToe = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(0.082, 0.032, 0.062)), shellMat);
    footToe.position.set(0, -0.044, 0.152);
    footToe.rotation.x = 0.18;
    footBone.add(footToe);

    const footSole = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(0.092, 0.022, 0.244)), jointLigamentMat);
    footSole.position.set(0, -0.064, 0.064); // Bottom sits at y = -0.075 (flush on y = 0 when rollPivot = 0.94)
    footSole.castShadow = true;
    footBone.add(footSole);
  };

  buildDummyLeg(1, leftHip, leftKnee, leftFoot);
  buildDummyLeg(-1, rightHip, rightKnee, rightFoot);

  // Bind all SkinnedMeshes cleanly to rest-pose Skeleton under MotionPivot
  root.updateMatrixWorld(true);
  const skeleton = new THREE.Skeleton(bones);
  for (const sm of skinnedMeshes) {
    sm.castShadow = true;
    sm.receiveShadow = true;
    sm.frustumCulled = false;
    rollPivot.add(sm);
    sm.bind(skeleton);
  }

  return {
    joints: {
      root,
      rollPivot,
      pelvis,
      spine,
      chest,
      neck,
      head,
      leftShoulder,
      leftElbow,
      leftHand,
      rightShoulder,
      rightElbow,
      rightHand,
      leftHip,
      leftKnee,
      leftFoot,
      rightHip,
      rightKnee,
      rightFoot,
      contactShadow,
    },
    skeleton,
    skinnedMeshes,
    dispose: () => {
      skeleton.dispose();
      geometries.forEach((g) => g.dispose());
      materials.forEach((m) => m.dispose());
    },
  };
}

