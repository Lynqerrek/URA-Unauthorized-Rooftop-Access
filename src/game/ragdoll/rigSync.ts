import * as THREE from 'three';
import { HUMANOID_BONE_SPEC } from '../locomotion/spec';
import {
  BONE_DIM,
  RagdollInternalContext,
  RigidSegment,
  SEG,
} from './types';
import { sampleLocalGround } from './worldContacts';

export function refreshDynamicOffsetsFromRig(ctx: RagdollInternalContext): void {
  const j = ctx.joints;
  ctx.lHipOffX = j.leftHip.position.x || 0.096;
  ctx.lHipOffY = j.leftHip.position.y || -0.055;
  ctx.rHipOffX = j.rightHip.position.x || -0.096;
  ctx.rHipOffY = j.rightHip.position.y || -0.055;
  ctx.lShOffX = j.leftShoulder.position.x || 0.205;
  ctx.lShOffY = j.leftShoulder.position.y || 0.21;
  ctx.rShOffX = j.rightShoulder.position.x || -0.205;
  ctx.rShOffY = j.rightShoulder.position.y || 0.21;

  ctx._vecChestToLSh.set(ctx.lShOffX, ctx.lShOffY - BONE_DIM.CHEST_COM_Y, 0);
  ctx._vecChestToRSh.set(ctx.rShOffX, ctx.rShOffY - BONE_DIM.CHEST_COM_Y, 0);
  ctx._vecPelvisToLHip.set(ctx.lHipOffX, ctx.lHipOffY, 0);
  ctx._vecPelvisToRHip.set(ctx.rHipOffX, ctx.rHipOffY, 0);
}

export function snapshotLiveRigToBodies(ctx: RagdollInternalContext): void {
  const j = ctx.joints;
  j.root.updateMatrixWorld(true);
  refreshDynamicOffsetsFromRig(ctx);

  const snapBoneCenter = (
    segIdx: number,
    bone: THREE.Object3D,
    localCenterOffX: number,
    localCenterOffY: number,
    localCenterOffZ: number
  ) => {
    const b = ctx.bodies[segIdx];
    bone.getWorldPosition(ctx._v1);
    bone.getWorldQuaternion(b.quat);
    ctx._v2.set(localCenterOffX, localCenterOffY, localCenterOffZ).applyQuaternion(b.quat);
    b.pos.copy(ctx._v1).add(ctx._v2);
    b.prevPos.copy(b.pos);
    b.prevQuat.copy(b.quat);
  };

  snapBoneCenter(SEG.PELVIS, j.pelvis, 0, 0, 0);
  snapBoneCenter(SEG.CHEST, j.chest, 0, BONE_DIM.CHEST_COM_Y, 0);
  snapBoneCenter(SEG.HEAD, j.head, 0, 0.107, 0);
  snapBoneCenter(SEG.L_UPPER_ARM, j.leftShoulder, 0, -BONE_DIM.UPPER_ARM * 0.5, 0);
  snapBoneCenter(SEG.L_FORE_ARM, j.leftElbow, 0, -BONE_DIM.FORE_ARM * 0.5, 0);
  snapBoneCenter(SEG.R_UPPER_ARM, j.rightShoulder, 0, -BONE_DIM.UPPER_ARM * 0.5, 0);
  snapBoneCenter(SEG.R_FORE_ARM, j.rightElbow, 0, -BONE_DIM.FORE_ARM * 0.5, 0);
  snapBoneCenter(SEG.L_THIGH, j.leftHip, 0, -BONE_DIM.THIGH * 0.5, 0);
  snapBoneCenter(SEG.L_SHIN, j.leftKnee, 0, -BONE_DIM.SHIN * 0.5, 0);
  snapBoneCenter(SEG.R_THIGH, j.rightHip, 0, -BONE_DIM.THIGH * 0.5, 0);
  snapBoneCenter(SEG.R_SHIN, j.rightKnee, 0, -BONE_DIM.SHIN * 0.5, 0);

  // Switch Three.js rig root/rollPivot to identity world frame so pelvis drives world position directly
  j.root.position.set(0, 0, 0);
  j.root.rotation.set(0, 0, 0);
  j.root.quaternion.identity();
  j.rollPivot.position.set(0, 0, 0);
  j.rollPivot.rotation.set(0, 0, 0);
  j.rollPivot.quaternion.identity();
}

export function snapBodiesToIdleStand(
  ctx: RagdollInternalContext,
  cx: number,
  cz: number,
  yaw: number
): void {
  const floorY = sampleLocalGround(ctx, cx, cz, ctx.bodies[SEG.PELVIS].pos.y + 0.5);
  ctx._q1.setFromAxisAngle(ctx._axisUp, yaw);
  const pelY = floorY + 0.94;

  const place = (idx: number, lx: number, ly: number, lz: number) => {
    const b = ctx.bodies[idx];
    ctx._v1.set(lx, ly, lz).applyQuaternion(ctx._q1);
    b.pos.set(cx + ctx._v1.x, pelY + ctx._v1.y, cz + ctx._v1.z);
    b.prevPos.copy(b.pos);
    b.quat.copy(ctx._q1);
    b.prevQuat.copy(ctx._q1);
    b.vel.set(0, 0, 0);
    b.angVel.set(0, 0, 0);
  };

  place(SEG.PELVIS, 0, 0, 0);
  place(SEG.CHEST, 0, BONE_DIM.PELVIS_CHEST + BONE_DIM.CHEST_COM_Y, 0);
  place(SEG.HEAD, 0, BONE_DIM.PELVIS_CHEST + BONE_DIM.CHEST_COM_Y + BONE_DIM.CHEST_TO_NECK_Y - BONE_DIM.HEAD_TO_NECK_Y, 0);
  place(SEG.L_UPPER_ARM, ctx.lShOffX, BONE_DIM.PELVIS_CHEST + ctx.lShOffY - BONE_DIM.UPPER_ARM * 0.5, 0);
  place(SEG.L_FORE_ARM, ctx.lShOffX, BONE_DIM.PELVIS_CHEST + ctx.lShOffY - BONE_DIM.UPPER_ARM - BONE_DIM.FORE_ARM * 0.5, 0);
  place(SEG.R_UPPER_ARM, ctx.rShOffX, BONE_DIM.PELVIS_CHEST + ctx.rShOffY - BONE_DIM.UPPER_ARM * 0.5, 0);
  place(SEG.R_FORE_ARM, ctx.rShOffX, BONE_DIM.PELVIS_CHEST + ctx.rShOffY - BONE_DIM.UPPER_ARM - BONE_DIM.FORE_ARM * 0.5, 0);
  place(SEG.L_THIGH, ctx.lHipOffX, ctx.lHipOffY - BONE_DIM.THIGH * 0.5, 0);
  place(SEG.L_SHIN, ctx.lHipOffX, ctx.lHipOffY - BONE_DIM.THIGH - BONE_DIM.SHIN * 0.5, 0);
  place(SEG.R_THIGH, ctx.rHipOffX, ctx.rHipOffY - BONE_DIM.THIGH * 0.5, 0);
  place(SEG.R_SHIN, ctx.rHipOffX, ctx.rHipOffY - BONE_DIM.THIGH - BONE_DIM.SHIN * 0.5, 0);
}

export function restoreProceduralRigFrame(
  ctx: RagdollInternalContext,
  preserveCurrentRotations = false
): void {
  const j = ctx.joints;
  const nodeLookup: Record<string, THREE.Object3D> = {
    MotionPivot: j.rollPivot,
    Hips: j.pelvis,
    Spine: j.spine,
    Chest: j.chest,
    Neck: j.neck,
    Head: j.head,
    LeftUpperArm: j.leftShoulder,
    LeftForeArm: j.leftElbow,
    LeftHand: j.leftHand,
    RightUpperArm: j.rightShoulder,
    RightForeArm: j.rightElbow,
    RightHand: j.rightHand,
    LeftUpLeg: j.leftHip,
    LeftLeg: j.leftKnee,
    LeftFoot: j.leftFoot,
    RightUpLeg: j.rightHip,
    RightLeg: j.rightKnee,
    RightFoot: j.rightFoot,
  };

  for (const spec of HUMANOID_BONE_SPEC) {
    const obj = nodeLookup[spec.name];
    if (!obj) continue;
    obj.position.set(spec.restPos[0], spec.restPos[1], spec.restPos[2]);
    if (!preserveCurrentRotations) {
      obj.rotation.set(0, 0, 0);
      obj.quaternion.identity();
    }
  }

  if (preserveCurrentRotations) {
    // Strip world yaw from pelvis quaternion so pelvis stays local under root.rotation.y = currentYaw
    ctx._q1.setFromAxisAngle(ctx._axisUp, ctx.currentYaw).invert();
    j.pelvis.quaternion.premultiply(ctx._q1);
    j.rollPivot.position.set(0, 0.94, 0);
    j.rollPivot.rotation.set(0, 0, 0);
    j.rollPivot.quaternion.identity();
    j.pelvis.position.set(0, -0.002, 0);
  }

  ctx.getUpFinishedFlag = false;
  ctx.standStaggerTimer = 0;
  ctx.standBalanceDeficit = 0;
  ctx.pinnedByPlayerTimer = 0;
  if (!ctx.returnToActiveStand) {
    ctx.mode = 'CALM';
  }

  j.contactShadow.position.set(0, 0.015, 0);
  j.contactShadow.scale.setScalar(1);
}

export function syncBonesToRig(ctx: RagdollInternalContext): void {
  if (ctx.mode === 'CALM') return;
  const j = ctx.joints;
  const pel = ctx.bodies[SEG.PELVIS];
  const chest = ctx.bodies[SEG.CHEST];
  const head = ctx.bodies[SEG.HEAD];

  // Pelvis drives world root directly (root/rollPivot are identity)
  j.pelvis.position.copy(pel.pos);
  j.pelvis.quaternion.copy(pel.quat);

  // Split pelvic->chest orientation cleanly across spine (42%) and chest (58%)
  ctx._q1.copy(pel.quat).invert().multiply(chest.quat);
  if (ctx._q1.w < 0) ctx._q1.set(-ctx._q1.x, -ctx._q1.y, -ctx._q1.z, -ctx._q1.w);
  j.spine.quaternion.slerpQuaternions(ctx._qId, ctx._q1, 0.42);
  j.chest.quaternion.slerpQuaternions(ctx._qId, ctx._q1, 0.58);

  // Split chest->head orientation cleanly across neck (45%) and head (55%)
  ctx._q1.copy(chest.quat).invert().multiply(head.quat);
  if (ctx._q1.w < 0) ctx._q1.set(-ctx._q1.x, -ctx._q1.y, -ctx._q1.z, -ctx._q1.w);
  j.neck.quaternion.slerpQuaternions(ctx._qId, ctx._q1, 0.45);
  j.head.quaternion.slerpQuaternions(ctx._qId, ctx._q1, 0.55);

  // Arms
  const lUA = ctx.bodies[SEG.L_UPPER_ARM];
  const lFA = ctx.bodies[SEG.L_FORE_ARM];
  j.leftShoulder.quaternion.copy(chest.quat).invert().multiply(lUA.quat);
  j.leftElbow.quaternion.copy(lUA.quat).invert().multiply(lFA.quat);
  j.leftHand.quaternion.identity();

  const rUA = ctx.bodies[SEG.R_UPPER_ARM];
  const rFA = ctx.bodies[SEG.R_FORE_ARM];
  j.rightShoulder.quaternion.copy(chest.quat).invert().multiply(rUA.quat);
  j.rightElbow.quaternion.copy(rUA.quat).invert().multiply(rFA.quat);
  j.rightHand.quaternion.identity();

  // Legs + ground-aware ankle relaxation
  const syncLeg = (
    hipBone: THREE.Bone,
    kneeBone: THREE.Bone,
    footBone: THREE.Bone,
    thigh: RigidSegment,
    shin: RigidSegment
  ) => {
    hipBone.quaternion.copy(pel.quat).invert().multiply(thigh.quat);
    kneeBone.quaternion.copy(thigh.quat).invert().multiply(shin.quat);

    let anklePitch = 0.24;
    ctx._v1.copy(ctx._ptFootAnkle).applyQuaternion(shin.quat).add(shin.pos);
    ctx._qStepA.setFromAxisAngle(ctx._axisX, anklePitch).premultiply(shin.quat);
    ctx._v2.set(0, -0.055, 0.165).applyQuaternion(ctx._qStepA).add(ctx._v1);
    const toeFloor = sampleLocalGround(ctx, ctx._v2.x, ctx._v2.z, ctx._v1.y + 0.35);
    if (ctx._v2.y < toeFloor + 0.015) {
      anklePitch -= THREE.MathUtils.clamp((toeFloor + 0.015 - ctx._v2.y) / 0.16, 0, 0.92);
    }
    footBone.quaternion.setFromAxisAngle(ctx._axisX, anklePitch);
  };

  syncLeg(j.leftHip, j.leftKnee, j.leftFoot, ctx.bodies[SEG.L_THIGH], ctx.bodies[SEG.L_SHIN]);
  syncLeg(j.rightHip, j.rightKnee, j.rightFoot, ctx.bodies[SEG.R_THIGH], ctx.bodies[SEG.R_SHIN]);

  const shadowFloor = sampleLocalGround(ctx, pel.pos.x, pel.pos.z, pel.pos.y + 0.4);
  j.contactShadow.position.set(pel.pos.x, shadowFloor + 0.015, pel.pos.z);
  const heightAlpha = THREE.MathUtils.clamp(1 - (pel.pos.y - shadowFloor - 0.85) * 0.45, 0.22, 0.62);
  (j.contactShadow.material as THREE.MeshBasicMaterial).opacity = heightAlpha;
}
