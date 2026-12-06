import * as THREE from 'three';
import { GLTFExporter } from 'three/addons/exporters/GLTFExporter.js';
import {
  AnimRuntimeState,
  createAnimRuntime,
  LadderPoseInfo,
  updatePlayerAnimation,
} from '../playerAnims';
import { createPlayerRig, PlayerJoints, PlayerRig } from '../playerModel';
import { ProceduralTextureSet } from '../textures';
import { MovementState } from '../types';
import {
  ANIM_CLIP_CATALOG,
  AnimClipCategory,
  AnimClipId,
  AnimClipSpec,
  getClipSpecById,
  HUMANOID_BONE_SPEC,
  LOCOMOTION_CONSTANTS,
} from './spec';

export interface BakedBoneTrackJson {
  nodeName: string;
  sboxBoneName: string;
  times: number[];
  positions?: number[];
  quaternions: number[];
}

export interface BakedClipJson {
  id: AnimClipId;
  label: string;
  category: AnimClipCategory;
  state: MovementState;
  looping: boolean;
  durationSec: number;
  fps: number;
  moveFwd: number;
  moveLeft: number;
  speed: number;
  tracks: BakedBoneTrackJson[];
}

export interface LocomotionExportBundle {
  format: 'san-andreas-locomotion-v1';
  generatedAt: string;
  physique: {
    muscle: number;
    fat: number;
  };
  constants: typeof LOCOMOTION_CONSTANTS;
  skeleton: typeof HUMANOID_BONE_SPEC;
  stateMachine: {
    canRunBackward: boolean;
    blendThresholds: typeof LOCOMOTION_CONSTANTS.moveBlendThresholds;
    states: string[];
  };
  clips: BakedClipJson[];
}

const _climbLocalPt = new THREE.Vector3();
const _previewLadderRungYs: number[] = new Array(14).fill(0);
const _previewLadder: LadderPoseInfo = {
  rungX: 0,
  rungZ: 0.34,
  outX: 0,
  outZ: -1,
  railHalfWidth: 0.24,
  baseY: -1.02,
  topY: 3.2,
  rungYs: _previewLadderRungYs,
  exitProgress: 0,
  mountBlend: 1,
};

function getBoneNodes(joints: PlayerJoints): Array<{
  nodeName: string;
  sboxBoneName: string;
  obj: THREE.Object3D;
  recordPosition: boolean;
}> {
  const byName: Record<string, THREE.Object3D> = {
    MotionPivot: joints.rollPivot,
    Hips: joints.pelvis,
    Spine: joints.spine,
    Chest: joints.chest,
    Neck: joints.neck,
    Head: joints.head,
    LeftUpperArm: joints.leftShoulder,
    LeftForeArm: joints.leftElbow,
    LeftHand: joints.leftHand,
    RightUpperArm: joints.rightShoulder,
    RightForeArm: joints.rightElbow,
    RightHand: joints.rightHand,
    LeftUpLeg: joints.leftHip,
    LeftLeg: joints.leftKnee,
    LeftFoot: joints.leftFoot,
    RightUpLeg: joints.rightHip,
    RightLeg: joints.rightKnee,
    RightFoot: joints.rightFoot,
  };

  return HUMANOID_BONE_SPEC.map((spec) => ({
    nodeName: spec.name,
    sboxBoneName: spec.sboxBoneName,
    obj: byName[spec.name],
    recordPosition: spec.name === 'MotionPivot' || spec.name === 'Hips',
  }));
}

export function resetPlayerJointsToRest(joints: PlayerJoints): void {
  joints.root.position.set(0, 0, 0);
  joints.root.rotation.set(0, 0, 0);
  joints.root.quaternion.identity();

  const nodeLookup: Record<string, THREE.Object3D> = {
    MotionPivot: joints.rollPivot,
    Hips: joints.pelvis,
    Spine: joints.spine,
    Chest: joints.chest,
    Neck: joints.neck,
    Head: joints.head,
    LeftUpperArm: joints.leftShoulder,
    LeftForeArm: joints.leftElbow,
    LeftHand: joints.leftHand,
    RightUpperArm: joints.rightShoulder,
    RightForeArm: joints.rightElbow,
    RightHand: joints.rightHand,
    LeftUpLeg: joints.leftHip,
    LeftLeg: joints.leftKnee,
    LeftFoot: joints.leftFoot,
    RightUpLeg: joints.rightHip,
    RightLeg: joints.rightKnee,
    RightFoot: joints.rightFoot,
  };

  for (const spec of HUMANOID_BONE_SPEC) {
    const obj = nodeLookup[spec.name];
    if (!obj) continue;
    obj.position.set(spec.restPos[0], spec.restPos[1], spec.restPos[2]);
    obj.rotation.set(0, 0, 0);
    obj.quaternion.identity();
  }
}

function setWorldPointFromRootLocal(
  root: THREE.Object3D,
  lx: number,
  ly: number,
  lz: number,
  out: THREE.Vector3
): void {
  _climbLocalPt.set(lx, ly, lz);
  out.copy(_climbLocalPt).applyQuaternion(root.quaternion).add(root.position);
}

/**
 * Evaluates a single frame of any AnimClipSpec onto the given rig joints and runtime state.
 * Works identically for in-viewport live clip preview and offline GLB/JSON animation baking.
 */
export function evaluateClipFrame(
  joints: PlayerJoints,
  anim: AnimRuntimeState,
  spec: AnimClipSpec,
  elapsedSec: number,
  dt: number,
  muscle: number,
  fat: number,
  playerWorldY = 0,
  physicsWorldY = 0,
  sampleSurfaceHeight?: (x: number, z: number, refY: number) => number,
  updateDuffelPhysics?: (
    pitch: number,
    roll: number,
    yaw: number,
    bounceY: number,
    swayX: number,
    swayZ: number
  ) => void
): void {
  const dur = Math.max(0.01, spec.durationSec);
  const progress = spec.looping
    ? (((elapsedSec / dur) % 1) + 1) % 1
    : THREE.MathUtils.clamp(elapsedSec / dur, 0, 1);

  if (spec.idleQuirkType !== undefined) {
    anim.idleQuirkType = spec.idleQuirkType;
  }

  let effectiveWorldY = playerWorldY;
  let effectivePhysicsY = physicsWorldY;

  if (spec.state === 'CLIMB' || spec.state === 'CLIMB_VAULT') {
    const mode = spec.climbMode ?? 'LOW';
    anim.climbMode = mode;
    anim.climbFromAir = false;
    anim.climbMirror = 1;
    anim.climbVariant = 0;
    anim.climbProgress = progress;

    const ledgeH = mode === 'TALL' ? 1.48 : mode === 'VAULT' ? 1.32 : 0.92;
    anim.climbStartY = playerWorldY;
    anim.climbLedgeTopY = playerWorldY + ledgeH;
    anim.climbRelTop = ledgeH;

    // Synthesize reachable local climb grip & foothold targets transformed into root world space
    joints.root.updateMatrixWorld(true);
    setWorldPointFromRootLocal(joints.root, 0.21, ledgeH + 0.01, 0.34, anim.climbLeftHandWorld);
    setWorldPointFromRootLocal(joints.root, -0.21, ledgeH + 0.01, 0.34, anim.climbRightHandWorld);
    setWorldPointFromRootLocal(joints.root, -0.1, 0.078, -0.05, anim.climbTrailFootStartWorld);
    setWorldPointFromRootLocal(
      joints.root,
      0.1,
      ledgeH + 0.078,
      0.26,
      anim.climbLeadFootTopWorld
    );
    setWorldPointFromRootLocal(
      joints.root,
      -0.1,
      ledgeH + 0.078,
      0.34,
      anim.climbTrailFootEndWorld
    );

    if (mode === 'TALL' && progress > 0.58) {
      const pullT = THREE.MathUtils.smoothstep((progress - 0.58) / 0.42, 0, 1);
      effectiveWorldY = playerWorldY + pullT * (ledgeH * 0.45);
      effectivePhysicsY = effectiveWorldY;
    }
  }

  // Rotate character-local velocity into world velocity according to root yaw
  const yaw = joints.root.rotation.y;
  const fwdX = Math.sin(yaw);
  const fwdZ = Math.cos(yaw);
  const leftX = Math.cos(yaw);
  const leftZ = -Math.sin(yaw);
  const velX = (fwdX * spec.moveFwd + leftX * spec.moveLeft) * spec.speed;
  const velZ = (fwdZ * spec.moveFwd + leftZ * spec.moveLeft) * spec.speed;

  let activeLadderPose: LadderPoseInfo | null = null;
  if (spec.state === 'LADDER_CLIMB') {
    joints.root.updateMatrixWorld(true);
    _previewLadder.rungX = joints.root.position.x + fwdX * 0.34;
    _previewLadder.rungZ = joints.root.position.z + fwdZ * 0.34;
    _previewLadder.outX = -fwdX;
    _previewLadder.outZ = -fwdZ;
    _previewLadder.exitProgress = 0;
    _previewLadder.mountBlend = 1;

    if (spec.id === 'ladder_air_catch') {
      let sagOffset = 0.28;
      if (progress <= 0.32) {
        const sagT = THREE.MathUtils.clamp(progress / 0.32, 0, 1);
        sagOffset = (1 - Math.pow(1 - sagT, 2.1)) * 0.28;
      } else if (progress <= 0.62) {
        const subT = (progress - 0.32) / 0.3;
        const bounce = Math.sin(subT * Math.PI) * 0.045;
        const slip = Math.sin(THREE.MathUtils.clamp((subT - 0.36) / 0.54, 0, 1) * Math.PI) * -0.052;
        sagOffset = 0.28 - bounce - slip;
      } else {
        const recT = THREE.MathUtils.smoothstep((progress - 0.62) / 0.38, 0, 1);
        sagOffset = THREE.MathUtils.lerp(0.28, 0.1, recT);
      }
      const base = playerWorldY - 1.02 + sagOffset;
      _previewLadder.baseY = base;
      _previewLadder.topY = base + 4.4;
      for (let i = 0; i < _previewLadderRungYs.length; i++) {
        _previewLadderRungYs[i] = base + 0.34 * (i + 1);
      }
      _previewLadder.airCatchProgress = progress;
      _previewLadder.airCatchSide = 1;
      _previewLadder.airCatchSeverity = 0.82;
    } else {
      const base = playerWorldY - 1.02 - progress * 0.68;
      _previewLadder.baseY = base;
      _previewLadder.topY = base + 4.8;
      for (let i = 0; i < _previewLadderRungYs.length; i++) {
        _previewLadderRungYs[i] = base + 0.34 * (i + 1);
      }
      _previewLadder.airCatchProgress = undefined;
      _previewLadder.airCatchSide = undefined;
      _previewLadder.airCatchSeverity = undefined;
    }
    activeLadderPose = _previewLadder;
  }

  const verticalSpeed =
    spec.state === 'JUMP' ? 2.8 : spec.state === 'FALL' ? -6.5 : 0;

  updatePlayerAnimation(joints, anim, {
    state: spec.state,
    moveBlendRatio: spec.moveBlendRatio,
    sprintMeter: spec.sprintMeter,
    velX,
    velZ,
    verticalSpeed,
    yawRate: 0,
    muscle,
    fat,
    dt,
    playerWorldY: effectiveWorldY,
    physicsWorldY: effectivePhysicsY,
    landingImpact: 0,
    landingImpactSide: 0,
    landHardDuration: 0.84,
    ragdollDirX: fwdX,
    ragdollDirZ: fwdZ,
    ragdollOnGround: false,
    ragdollAirTime: 0,
    ragdollRecoverTime: 0,
    ragdollRecoverDuration: 1.8,
    ragdollImpactSpeed: 0,
    ladder: activeLadderPose,
    forceMoveFwd: spec.moveFwd,
    forceMoveLeft: spec.moveLeft,
    forceSpeed: spec.speed,
    sampleSurfaceHeight,
    updateDuffelPhysics,
  });
}

export function bakeClipToThreeAndJson(
  rig: PlayerRig,
  spec: AnimClipSpec,
  muscle: number,
  fat: number
): { threeClip: THREE.AnimationClip; jsonClip: BakedClipJson } {
  resetPlayerJointsToRest(rig.joints);
  rig.joints.root.updateMatrixWorld(true);

  const anim = createAnimRuntime();
  anim.lastState = spec.state;
  anim.smoothMoveFwd = spec.moveFwd;
  anim.smoothMoveLeft = spec.moveLeft;
  anim.smoothSpeed = spec.speed;

  const frameCount = Math.max(8, Math.round(spec.durationSec * spec.fps));
  const stepDt = spec.durationSec / frameCount;

  // Warm up one full cycle for looping animations so damped IK/pelvis springs reach steady state
  if (spec.looping) {
    for (let i = 0; i < frameCount; i++) {
      evaluateClipFrame(
        rig.joints,
        anim,
        spec,
        i * stepDt,
        stepDt,
        muscle,
        fat,
        0,
        0,
        undefined,
        rig.updateDuffelPhysics
      );
    }
  } else {
    anim.stateTime = 0;
    anim.idleTime = 0;
  }

  const bones = getBoneNodes(rig.joints);
  const times: number[] = [];
  const posBuffers: Record<string, number[]> = {};
  const quatBuffers: Record<string, number[]> = {};

  for (const b of bones) {
    if (b.recordPosition) posBuffers[b.nodeName] = [];
    quatBuffers[b.nodeName] = [];
  }

  for (let i = 0; i <= frameCount; i++) {
    const t = i * stepDt;
    times.push(Number(t.toFixed(5)));

    if (i > 0) {
      evaluateClipFrame(
        rig.joints,
        anim,
        spec,
        t,
        stepDt,
        muscle,
        fat,
        0,
        0,
        undefined,
        rig.updateDuffelPhysics
      );
    } else if (!spec.looping) {
      evaluateClipFrame(
        rig.joints,
        anim,
        spec,
        0,
        stepDt,
        muscle,
        fat,
        0,
        0,
        undefined,
        rig.updateDuffelPhysics
      );
    }

    for (const b of bones) {
      b.obj.updateMatrix();
      if (b.recordPosition) {
        posBuffers[b.nodeName].push(b.obj.position.x, b.obj.position.y, b.obj.position.z);
      }

      const qb = quatBuffers[b.nodeName];
      let qx = b.obj.quaternion.x;
      let qy = b.obj.quaternion.y;
      let qz = b.obj.quaternion.z;
      let qw = b.obj.quaternion.w;

      // Enforce shortest-arc quaternion hemisphere continuity across sequential frames
      if (qb.length >= 4) {
        const prevIdx = qb.length - 4;
        const dot =
          qb[prevIdx] * qx +
          qb[prevIdx + 1] * qy +
          qb[prevIdx + 2] * qz +
          qb[prevIdx + 3] * qw;
        if (dot < 0) {
          qx = -qx;
          qy = -qy;
          qz = -qz;
          qw = -qw;
        }
      }
      qb.push(qx, qy, qz, qw);
    }
  }

  // Ensure exact seamless loop closure on looping clips (last keyframe matches first)
  if (spec.looping && frameCount >= 2) {
    const lastOffset3 = frameCount * 3;
    const lastOffset4 = frameCount * 4;
    for (const b of bones) {
      if (b.recordPosition) {
        const pb = posBuffers[b.nodeName];
        pb[lastOffset3] = pb[0];
        pb[lastOffset3 + 1] = pb[1];
        pb[lastOffset3 + 2] = pb[2];
      }
      const qb = quatBuffers[b.nodeName];
      let qx = qb[0];
      let qy = qb[1];
      let qz = qb[2];
      let qw = qb[3];
      const prev4 = lastOffset4 - 4;
      const dot =
        qb[prev4] * qx +
        qb[prev4 + 1] * qy +
        qb[prev4 + 2] * qz +
        qb[prev4 + 3] * qw;
      if (dot < 0) {
        qx = -qx;
        qy = -qy;
        qz = -qz;
        qw = -qw;
      }
      qb[lastOffset4] = qx;
      qb[lastOffset4 + 1] = qy;
      qb[lastOffset4 + 2] = qz;
      qb[lastOffset4 + 3] = qw;
    }
  }

  const keyframeTracks: THREE.KeyframeTrack[] = [];
  const jsonTracks: BakedBoneTrackJson[] = [];

  for (const b of bones) {
    if (b.recordPosition) {
      keyframeTracks.push(
        new THREE.VectorKeyframeTrack(`${b.nodeName}.position`, times, posBuffers[b.nodeName])
      );
    }
    keyframeTracks.push(
      new THREE.QuaternionKeyframeTrack(`${b.nodeName}.quaternion`, times, quatBuffers[b.nodeName])
    );

    jsonTracks.push({
      nodeName: b.nodeName,
      sboxBoneName: b.sboxBoneName,
      times,
      ...(b.recordPosition ? { positions: posBuffers[b.nodeName] } : {}),
      quaternions: quatBuffers[b.nodeName],
    });
  }

  const threeClip = new THREE.AnimationClip(spec.id, spec.durationSec, keyframeTracks);
  const jsonClip: BakedClipJson = {
    id: spec.id,
    label: spec.label,
    category: spec.category,
    state: spec.state,
    looping: spec.looping,
    durationSec: Number(spec.durationSec.toFixed(4)),
    fps: spec.fps,
    moveFwd: spec.moveFwd,
    moveLeft: spec.moveLeft,
    speed: spec.speed,
    tracks: jsonTracks,
  };

  return { threeClip, jsonClip };
}

function triggerBlobDownload(blob: Blob, filename: string): void {
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}

function resolveRequestedSpecs(clipIds?: AnimClipId[]): AnimClipSpec[] {
  if (!clipIds || clipIds.length === 0) return ANIM_CLIP_CATALOG;
  const specs: AnimClipSpec[] = [];
  for (const id of clipIds) {
    const found = getClipSpecById(id);
    if (found) specs.push(found);
  }
  return specs.length > 0 ? specs : ANIM_CLIP_CATALOG;
}

export async function exportCharacterGlb(
  textures: ProceduralTextureSet,
  muscle: number,
  fat: number,
  clipIds?: AnimClipId[]
): Promise<{ clipCount: number; filename: string }> {
  const specs = resolveRequestedSpecs(clipIds);
  const tempRig = createPlayerRig(textures);

  try {
    tempRig.applyBodyStats(muscle, fat);
    const animations: THREE.AnimationClip[] = [];

    for (const spec of specs) {
      const { threeClip } = bakeClipToThreeAndJson(tempRig, spec, muscle, fat);
      animations.push(threeClip);
    }

    // Return rig strictly to clean bind/rest pose before GLTFExporter captures skin matrices
    resetPlayerJointsToRest(tempRig.joints);
    tempRig.joints.contactShadow.visible = false;
    tempRig.joints.root.updateMatrixWorld(true);

    const exporter = new GLTFExporter();
    const result = await exporter.parseAsync(tempRig.joints.root, {
      binary: true,
      animations,
    });

    if (!(result instanceof ArrayBuffer)) {
      throw new Error('Expected binary GLB ArrayBuffer from GLTFExporter.');
    }

    const suffix = specs.length === 1 ? specs[0].id : 'full-pack';
    const filename = `san-andreas-locomotion-${suffix}.glb`;
    const blob = new Blob([result], { type: 'model/gltf-binary' });
    triggerBlobDownload(blob, filename);

    return { clipCount: animations.length, filename };
  } finally {
    tempRig.dispose();
  }
}

export function exportLocomotionJson(
  textures: ProceduralTextureSet,
  muscle: number,
  fat: number,
  clipIds?: AnimClipId[]
): { clipCount: number; filename: string } {
  const specs = resolveRequestedSpecs(clipIds);
  const tempRig = createPlayerRig(textures);

  try {
    tempRig.applyBodyStats(muscle, fat);
    const clips: BakedClipJson[] = [];

    for (const spec of specs) {
      const { jsonClip } = bakeClipToThreeAndJson(tempRig, spec, muscle, fat);
      clips.push(jsonClip);
    }

    const bundle: LocomotionExportBundle = {
      format: 'san-andreas-locomotion-v1',
      generatedAt: new Date().toISOString(),
      physique: { muscle, fat },
      constants: LOCOMOTION_CONSTANTS,
      skeleton: HUMANOID_BONE_SPEC,
      stateMachine: {
        canRunBackward: LOCOMOTION_CONSTANTS.physics.canRunBackward,
        blendThresholds: LOCOMOTION_CONSTANTS.moveBlendThresholds,
        states: Array.from(new Set(ANIM_CLIP_CATALOG.map((c) => c.state))),
      },
      clips,
    };

    const suffix = specs.length === 1 ? specs[0].id : 'full-pack';
    const filename = `san-andreas-locomotion-${suffix}.json`;
    const blob = new Blob([JSON.stringify(bundle, null, 2)], {
      type: 'application/json',
    });
    triggerBlobDownload(blob, filename);

    return { clipCount: clips.length, filename };
  } finally {
    tempRig.dispose();
  }
}
