import * as THREE from 'three';
import { PlayerJoints } from './playerModel';
import {
  FightingDummy,
  HitBodyPart,
  HitBodyPartPoints,
  PunchStrikeType,
  SurfaceType,
  SwingingDoor,
  WorldBoxCollider,
  WorldSweeper,
} from './types';
import { HUMANOID_BONE_SPEC } from './locomotion/spec';

export type GroundHeightSampler = (x: number, z: number, refY: number) => number;
export type BaseGroundHeightSampler = (x: number, z: number) => number;
export type ActiveRagdollMode = 'CALM' | 'ACTIVE_STAND' | 'REACTION' | 'LIMP' | 'GET_UP';

export const RAGDOLL_RECOVER_DURATION = 1.95;

export interface ActiveRagdollOptions {
  startCalm?: boolean;
  startMode?: ActiveRagdollMode;
  autoCalmWhenSettled?: boolean;
  autoGetUp?: boolean;
  returnToActiveStandAfterGetUp?: boolean;
  syncRootToWorldZero?: boolean;
  baseGroundSampler?: BaseGroundHeightSampler;
  doors?: SwingingDoor[];
  sweepers?: WorldSweeper[];
}

interface RigidSegment {
  pos: THREE.Vector3;
  prevPos: THREE.Vector3;
  vel: THREE.Vector3;
  preVel: THREE.Vector3;
  quat: THREE.Quaternion;
  prevQuat: THREE.Quaternion;
  angVel: THREE.Vector3;
  invMass: number;
  invInertia: number;
  radius: number;
  halfLen: number;
  touchedGround: boolean;
}

const SEG = {
  PELVIS: 0,
  CHEST: 1,
  HEAD: 2,
  L_UPPER_ARM: 3,
  L_FORE_ARM: 4,
  R_UPPER_ARM: 5,
  R_FORE_ARM: 6,
  L_THIGH: 7,
  L_SHIN: 8,
  R_THIGH: 9,
  R_SHIN: 10,
} as const;

const SEG_COUNT = 11;

const BONE_DIM = {
  PELVIS_CHEST: 0.315,
  CHEST_COM_Y: 0.11, // Chest rigid-body COM sits +0.11m above Chest bone
  PELVIS_TO_LUMBAR_Y: 0.155,
  CHEST_TO_LUMBAR_Y: -0.27, // 0.155 + 0.270 = 0.425 = PELVIS_CHEST + CHEST_COM_Y
  CHEST_TO_NECK_Y: 0.154, // Neck is +0.264 above Chest bone -> +0.154 above Chest COM
  HEAD_TO_NECK_Y: -0.195, // Skull COM is +0.107 above Head bone (+0.088 above Neck)
  UPPER_ARM: 0.265,
  FORE_ARM: 0.245,
  THIGH: 0.415,
  SHIN: 0.395,
  SOLE_HEIGHT: 0.075,
} as const;

const GRAVITY = 20.0;
const MAX_LIN_SPEED = 55.0;
const MAX_ANG_SPEED = 8.5;

function normalizeAngleRad(a: number): number {
  while (a > Math.PI) a -= Math.PI * 2;
  while (a < -Math.PI) a += Math.PI * 2;
  return a;
}

function shortestAngleDiffRad(from: number, to: number): number {
  return normalizeAngleRad(to - from);
}

/**
 * Heavy GTA IV / V-inspired 11-segment Articulated Rigid-Body XPBD Ragdoll Engine.
 *
 * Uses true rigid bodies (position, quaternion orientation, mass, inertia, linear & angular
 * velocity) with exact XPBD joint pivot constraints, anatomical swing-twist & 1-DOF hinge limits,
 * broadphase-cached collider queries, viscoelastic joint damping, and Coulomb ground friction.
 */
export class ActiveHumanoidRagdoll {
  public readonly joints: PlayerJoints;
  public readonly sampleGround: GroundHeightSampler;
  public readonly baseGroundSampler?: BaseGroundHeightSampler;
  public readonly colliders: WorldBoxCollider[];
  public readonly doors: SwingingDoor[];
  public readonly sweepers: WorldSweeper[];

  private readonly bodies: RigidSegment[] = [];
  private readonly nearbyColliders: WorldBoxCollider[] = [];

  private readonly spawnX: number;
  private readonly spawnZ: number;
  private readonly spawnYaw: number;

  public allowAutoGetUp: boolean;
  public mode: ActiveRagdollMode = 'CALM';

  // Dynamic rig bone offsets (matches current muscle/fat physique 1:1)
  private lHipOffX = 0.096;
  private lHipOffY = -0.055;
  private rHipOffX = -0.096;
  private rHipOffY = -0.055;
  private lShOffX = 0.205;
  private lShOffY = 0.21;
  private rShOffX = -0.205;
  private rShOffY = 0.21;

  private limpTimer = 0;
  private limpSettleTimer = 0;
  private limpAirTime = 0;
  private anyGroundTouched = false;
  private impactStunTimer = 0;
  private postStunTimer = 0;
  private getUpTimer = 0;
  private readonly getUpDuration = 1.58;
  private getUpFinishedFlag = false;
  private getUpSupine = true;
  private getUpRollSide: 1 | -1 = 1;
  private getUpAnchorX = 0;
  private getUpAnchorZ = 0;
  private getUpFloorY = 0.022;
  private currentYaw: number;
  private impactPeakSpeed = 0;
  private airbornePeakSpeed = 0;
  private flailSeed = 0;
  private lastGroundCheckY = 0.022;
  private returnToActiveStand = false;
  private standAnchorX: number;
  private standAnchorZ: number;
  private activeStandClock = 0;
  private balanceStepPhase = 0;
  private standStaggerTimer = 0;
  private standBalanceDeficit = 0;
  private standSpinAccum = 0;
  private pinnedByPlayerTimer = 0;
  private sweeperHitCooldown = 0;

  private readonly getUpStartPos: THREE.Vector3[] = [];
  private readonly getUpStartQuat: THREE.Quaternion[] = [];
  private readonly getUpTargetPos: THREE.Vector3[] = [];
  private readonly getUpTargetQuat: THREE.Quaternion[] = [];

  // Pre-allocated zero-GC scratch math
  private readonly _v1 = new THREE.Vector3();
  private readonly _v2 = new THREE.Vector3();
  private readonly _v3 = new THREE.Vector3();
  private readonly _v4 = new THREE.Vector3();
  private readonly _vWorkA = new THREE.Vector3();
  private readonly _vWorkB = new THREE.Vector3();
  private readonly _rA = new THREE.Vector3();
  private readonly _rB = new THREE.Vector3();
  private readonly _pA = new THREE.Vector3();
  private readonly _pB = new THREE.Vector3();
  private readonly _dp = new THREE.Vector3();
  private readonly _cA = new THREE.Vector3();
  private readonly _cB = new THREE.Vector3();
  private readonly _dTheta = new THREE.Vector3();
  private readonly _aX = new THREE.Vector3();
  private readonly _bX = new THREE.Vector3();
  private readonly _aDown = new THREE.Vector3();
  private readonly _bDown = new THREE.Vector3();
  private readonly _comPos = new THREE.Vector3();
  private readonly _comVel = new THREE.Vector3();

  private readonly _q1 = new THREE.Quaternion();
  private readonly _q2 = new THREE.Quaternion();
  private readonly _qRel = new THREE.Quaternion();
  private readonly _qTwist = new THREE.Quaternion();
  private readonly _qDelta = new THREE.Quaternion();
  private readonly _qId = new THREE.Quaternion();
  private readonly _qStepA = new THREE.Quaternion();
  private readonly _qWorkA = new THREE.Quaternion();
  private readonly _qWorkB = new THREE.Quaternion();
  private readonly _qWorkC = new THREE.Quaternion();
  private readonly _euler = new THREE.Euler(0, 0, 0, 'XYZ');

  private readonly _vecPelvisToLumbar = new THREE.Vector3(0, BONE_DIM.PELVIS_TO_LUMBAR_Y, 0);
  private readonly _vecChestToLumbar = new THREE.Vector3(0, BONE_DIM.CHEST_TO_LUMBAR_Y, 0);
  private readonly _vecChestToNeck = new THREE.Vector3(0, BONE_DIM.CHEST_TO_NECK_Y, 0);
  private readonly _vecHeadToNeck = new THREE.Vector3(0, BONE_DIM.HEAD_TO_NECK_Y, 0);
  private readonly _vecChestToLSh = new THREE.Vector3();
  private readonly _vecChestToRSh = new THREE.Vector3();
  private readonly _vecPelvisToLHip = new THREE.Vector3();
  private readonly _vecPelvisToRHip = new THREE.Vector3();
  private readonly _vecUpperArmTop = new THREE.Vector3(0, BONE_DIM.UPPER_ARM * 0.5, 0);
  private readonly _vecUpperArmBot = new THREE.Vector3(0, -BONE_DIM.UPPER_ARM * 0.5, 0);
  private readonly _vecForeArmTop = new THREE.Vector3(0, BONE_DIM.FORE_ARM * 0.5, 0);
  private readonly _vecThighTop = new THREE.Vector3(0, BONE_DIM.THIGH * 0.5, 0);
  private readonly _vecThighBot = new THREE.Vector3(0, -BONE_DIM.THIGH * 0.5, 0);
  private readonly _vecShinTop = new THREE.Vector3(0, BONE_DIM.SHIN * 0.5, 0);

  private readonly _axisUp = new THREE.Vector3(0, 1, 0);
  private readonly _axisDown = new THREE.Vector3(0, -1, 0);
  private readonly _axisX = new THREE.Vector3(1, 0, 0);

  // Local sphere probes for fast world contact detection
  private readonly _ptZero = new THREE.Vector3(0, 0, 0);
  private readonly _ptChestTop = new THREE.Vector3(0, 0.14, 0);
  private readonly _ptChestBot = new THREE.Vector3(0, -0.14, 0);
  private readonly _ptHeadCrown = new THREE.Vector3(0, 0.08, 0);
  private readonly _ptHeadChin = new THREE.Vector3(0, -0.06, 0.045);
  private readonly _ptHandEnd = new THREE.Vector3(0, -BONE_DIM.FORE_ARM * 0.5 - 0.045, 0);
  private readonly _ptFootAnkle = new THREE.Vector3(0, -BONE_DIM.SHIN * 0.5, 0);
  private readonly _ptFootToe = new THREE.Vector3(0, -BONE_DIM.SHIN * 0.5 - 0.02, 0.135);

  constructor(
    joints: PlayerJoints,
    spawnX: number,
    spawnZ: number,
    spawnYaw: number,
    sampleGround: GroundHeightSampler,
    colliders: WorldBoxCollider[],
    options?: ActiveRagdollOptions
  ) {
    this.joints = joints;
    this.spawnX = spawnX;
    this.spawnZ = spawnZ;
    this.spawnYaw = spawnYaw;
    this.currentYaw = spawnYaw;
    this.sampleGround = sampleGround;
    this.baseGroundSampler = options?.baseGroundSampler;
    this.colliders = colliders;
    this.doors = options?.doors ?? [];
    this.sweepers = options?.sweepers ?? [];
    this.allowAutoGetUp = options?.autoGetUp ?? true;

    // Heavy human mass distribution (total ~78.2 kg) & realistic rotational inertias
    const defs: Array<[number, number, number, number]> = [
      [16.0, 0.25, 0.115, 0.10], // PELVIS
      [24.0, 0.44, 0.138, 0.16], // CHEST
      [5.2, 0.052, 0.098, 0.08], // HEAD
      [2.6, 0.032, 0.052, BONE_DIM.UPPER_ARM * 0.5], // L_UPPER_ARM
      [1.8, 0.022, 0.044, BONE_DIM.FORE_ARM * 0.5], // L_FORE_ARM
      [2.6, 0.032, 0.052, BONE_DIM.UPPER_ARM * 0.5], // R_UPPER_ARM
      [1.8, 0.022, 0.044, BONE_DIM.FORE_ARM * 0.5], // R_FORE_ARM
      [9.2, 0.165, 0.072, BONE_DIM.THIGH * 0.5], // L_THIGH
      [5.0, 0.090, 0.056, BONE_DIM.SHIN * 0.5], // L_SHIN
      [9.2, 0.165, 0.072, BONE_DIM.THIGH * 0.5], // R_THIGH
      [5.0, 0.090, 0.056, BONE_DIM.SHIN * 0.5], // R_SHIN
    ];

    for (let i = 0; i < SEG_COUNT; i++) {
      const [mass, inertia, radius, halfLen] = defs[i];
      this.bodies.push({
        pos: new THREE.Vector3(spawnX, 0.94, spawnZ),
        prevPos: new THREE.Vector3(spawnX, 0.94, spawnZ),
        vel: new THREE.Vector3(),
        preVel: new THREE.Vector3(),
        quat: new THREE.Quaternion(),
        prevQuat: new THREE.Quaternion(),
        angVel: new THREE.Vector3(),
        invMass: 1 / mass,
        invInertia: 1 / inertia,
        radius,
        halfLen,
        touchedGround: false,
      });
      this.getUpStartPos.push(new THREE.Vector3());
      this.getUpStartQuat.push(new THREE.Quaternion());
      this.getUpTargetPos.push(new THREE.Vector3());
      this.getUpTargetQuat.push(new THREE.Quaternion());
    }

    this.refreshDynamicOffsetsFromRig();
    this.returnToActiveStand =
      options?.returnToActiveStandAfterGetUp ?? options?.startMode === 'ACTIVE_STAND';
    this.standAnchorX = spawnX;
    this.standAnchorZ = spawnZ;

    if (options?.startMode === 'ACTIVE_STAND') {
      this.joints.root.position.set(0, 0, 0);
      this.joints.root.rotation.set(0, 0, 0);
      this.joints.root.quaternion.identity();
      this.joints.rollPivot.position.set(0, 0, 0);
      this.joints.rollPivot.rotation.set(0, 0, 0);
      this.joints.rollPivot.quaternion.identity();
      this.snapBodiesToIdleStand(spawnX, spawnZ, spawnYaw);
      this.mode = 'ACTIVE_STAND';
      this.anyGroundTouched = true;
      this.cacheNearbyColliders();
      this.syncBonesToRig();
    } else {
      this.mode = options?.startCalm === false ? 'LIMP' : 'CALM';
    }
  }

  private refreshDynamicOffsetsFromRig(): void {
    const j = this.joints;
    this.lHipOffX = j.leftHip.position.x || 0.096;
    this.lHipOffY = j.leftHip.position.y || -0.055;
    this.rHipOffX = j.rightHip.position.x || -0.096;
    this.rHipOffY = j.rightHip.position.y || -0.055;
    this.lShOffX = j.leftShoulder.position.x || 0.205;
    this.lShOffY = j.leftShoulder.position.y || 0.21;
    this.rShOffX = j.rightShoulder.position.x || -0.205;
    this.rShOffY = j.rightShoulder.position.y || 0.21;

    this._vecChestToLSh.set(this.lShOffX, this.lShOffY - BONE_DIM.CHEST_COM_Y, 0);
    this._vecChestToRSh.set(this.rShOffX, this.rShOffY - BONE_DIM.CHEST_COM_Y, 0);
    this._vecPelvisToLHip.set(this.lHipOffX, this.lHipOffY, 0);
    this._vecPelvisToRHip.set(this.rHipOffX, this.rHipOffY, 0);
  }

  public reset(): void {
    this.limpTimer = 0;
    this.limpSettleTimer = 0;
    this.limpAirTime = 0;
    this.anyGroundTouched = this.returnToActiveStand;
    this.impactStunTimer = 0;
    this.postStunTimer = 0;
    this.getUpTimer = 0;
    this.getUpFinishedFlag = false;
    this.impactPeakSpeed = 0;
    this.airbornePeakSpeed = 0;
    this.flailSeed = 0;
    this.balanceStepPhase = 0;
    this.standStaggerTimer = 0;
    this.standBalanceDeficit = 0;
    this.standSpinAccum = 0;
    this.pinnedByPlayerTimer = 0;
    this.sweeperHitCooldown = 0;
    this.currentYaw = this.spawnYaw;
    this.standAnchorX = this.spawnX;
    this.standAnchorZ = this.spawnZ;
    for (let i = 0; i < SEG_COUNT; i++) {
      this.bodies[i].vel.set(0, 0, 0);
      this.bodies[i].angVel.set(0, 0, 0);
      this.bodies[i].quat.identity();
      this.bodies[i].prevQuat.identity();
      this.bodies[i].touchedGround = false;
    }
    if (this.returnToActiveStand) {
      this.joints.root.position.set(0, 0, 0);
      this.joints.root.rotation.set(0, 0, 0);
      this.joints.root.quaternion.identity();
      this.joints.rollPivot.position.set(0, 0, 0);
      this.joints.rollPivot.rotation.set(0, 0, 0);
      this.joints.rollPivot.quaternion.identity();
      this.snapBodiesToIdleStand(this.spawnX, this.spawnZ, this.spawnYaw);
      this.mode = 'ACTIVE_STAND';
      this.cacheNearbyColliders();
      this.syncBonesToRig();
    } else {
      this.mode = 'CALM';
    }
  }

  /**
   * Snapshots the live procedural rig's exact world transforms into the 11 heavy rigid bodies
   * and activates GTA-style heavy LIMP physics ragdoll.
   */
  public enterLimpFromLiveRig(
    fallVelX: number,
    fallVelY: number,
    fallVelZ: number,
    slipDirX: number,
    slipDirZ: number,
    yaw: number,
    allowAutoGetUp: boolean,
    wallSlam = false
  ): void {
    const j = this.joints;
    j.root.updateMatrixWorld(true);
    this.refreshDynamicOffsetsFromRig();

    const snapBoneCenter = (
      segIdx: number,
      bone: THREE.Object3D,
      localCenterOffX: number,
      localCenterOffY: number,
      localCenterOffZ: number
    ) => {
      const b = this.bodies[segIdx];
      bone.getWorldPosition(this._v1);
      bone.getWorldQuaternion(b.quat);
      this._v2.set(localCenterOffX, localCenterOffY, localCenterOffZ).applyQuaternion(b.quat);
      b.pos.copy(this._v1).add(this._v2);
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

    const len = Math.hypot(slipDirX, slipDirZ) || 1;
    const dx = slipDirX / len;
    const dz = slipDirZ / len;
    const sideX = -dz;
    const sideZ = dx;

    const baseVx = THREE.MathUtils.clamp(fallVelX, -10.5, 10.5);
    const baseVy = THREE.MathUtils.clamp(fallVelY, -55.0, 4.0);
    const baseVz = THREE.MathUtils.clamp(fallVelZ, -10.5, 10.5);

    for (let i = 0; i < SEG_COUNT; i++) {
      const b = this.bodies[i];
      b.vel.set(baseVx, baseVy, baseVz);
      b.preVel.copy(b.vel);
      b.angVel.set(0, 0, 0);
      b.touchedGround = false;
    }

    const pelFloor = this.sampleGround(
      this.bodies[SEG.PELVIS].pos.x,
      this.bodies[SEG.PELVIS].pos.z,
      this.bodies[SEG.PELVIS].pos.y + 0.5
    );
    const nearFloor = this.bodies[SEG.PELVIS].pos.y - pelFloor < 1.25;
    const asymSign =
      Math.sin(yaw * 17.3 + this.bodies[SEG.PELVIS].pos.x * 5.1 + this.bodies[SEG.PELVIS].pos.z * 3.7) >= 0
        ? 1
        : -1;
    // Right-hand pitch axes relative to (dx, dz):
    // tipTowardDir = (+dz, 0, -dx) tips +Y toward (+dx, +dz)
    // tipOppositeDir = (-dz, 0, +dx) tips +Y toward (-dx, -dz)
    const tipTowardX = dz;
    const tipTowardZ = -dx;
    const tipOppX = -dz;
    const tipOppZ = dx;

    if (wallSlam) {
      // GTA 5 wall-slam crumple: minimal backward rebound off wall, knees buckle straight down & torso/head absorb shock
      this.bodies[SEG.PELVIS].vel.set(baseVx * 0.45, -0.55, baseVz * 0.45);
      this.bodies[SEG.CHEST].vel.set(
        baseVx * 0.65 + dx * 0.38 + sideX * asymSign * 0.24,
        -0.28,
        baseVz * 0.65 + dz * 0.38 + sideZ * asymSign * 0.24
      );
      this.bodies[SEG.HEAD].vel.set(
        baseVx * 0.72 + dx * 0.56 + sideX * asymSign * 0.30,
        -0.15,
        baseVz * 0.72 + dz * 0.56 + sideZ * asymSign * 0.30
      );
      this.bodies[SEG.PELVIS].angVel.set(tipOppX * 0.85, asymSign * 0.9, tipOppZ * 0.85);
      this.bodies[SEG.CHEST].angVel.set(tipTowardX * 2.15, asymSign * 1.45, tipTowardZ * 2.15);
      this.bodies[SEG.HEAD].angVel.set(tipTowardX * 3.65, -asymSign * 1.25, tipTowardZ * 3.65);
      this.bodies[SEG.L_THIGH].angVel.set(tipTowardX * (asymSign > 0 ? 2.4 : 1.7), 0, tipTowardZ * (asymSign > 0 ? 2.4 : 1.7));
      this.bodies[SEG.R_THIGH].angVel.set(tipTowardX * (asymSign > 0 ? 1.7 : 2.4), 0, tipTowardZ * (asymSign > 0 ? 1.7 : 2.4));
      this.bodies[SEG.L_SHIN].angVel.set(tipOppX * 3.8, 0, tipOppZ * 3.8);
      this.bodies[SEG.R_SHIN].angVel.set(tipOppX * 3.4, 0, tipOppZ * 3.4);
      this.bodies[SEG.L_UPPER_ARM].angVel.set(tipTowardX * 2.4, -0.85 * asymSign, tipTowardZ * 2.4);
      this.bodies[SEG.R_UPPER_ARM].angVel.set(tipTowardX * 1.95, 0.85 * asymSign, tipTowardZ * 1.95);
    } else if (nearFloor) {
      // Floor-impact stumble fold with organic asymmetry
      this.bodies[SEG.PELVIS].vel.y = Math.max(-3.5, baseVy * 0.25);
      this.bodies[SEG.CHEST].vel.x += dx * 1.35 + sideX * asymSign * 0.42;
      this.bodies[SEG.CHEST].vel.z += dz * 1.35 + sideZ * asymSign * 0.42;
      this.bodies[SEG.HEAD].vel.x += dx * 1.55 + sideX * asymSign * 0.52;
      this.bodies[SEG.HEAD].vel.z += dz * 1.55 + sideZ * asymSign * 0.52;
      this.bodies[SEG.CHEST].angVel.set(tipTowardX * 2.35, asymSign * 0.65, tipTowardZ * 2.35);
      this.bodies[SEG.HEAD].angVel.set(tipTowardX * 2.8, -asymSign * 0.5, tipTowardZ * 2.8);
      this.bodies[SEG.L_THIGH].angVel.set(tipOppX * (asymSign > 0 ? 2.9 : 2.2), 0, tipOppZ * (asymSign > 0 ? 2.9 : 2.2));
      this.bodies[SEG.R_THIGH].angVel.set(tipOppX * (asymSign > 0 ? 2.2 : 2.9), 0, tipOppZ * (asymSign > 0 ? 2.2 : 2.9));
      this.bodies[SEG.L_SHIN].angVel.set(tipTowardX * 3.6, 0, tipTowardZ * 3.6);
      this.bodies[SEG.R_SHIN].angVel.set(tipTowardX * 3.1, 0, tipTowardZ * 3.1);
    } else {
      // Mid-air freefall entry: natural off-balance GTA 5 pitch/roll + asymmetric Euphoria flail
      this.bodies[SEG.PELVIS].angVel.set(tipOppX * 1.05, asymSign * 0.48, tipOppZ * 1.05);
      this.bodies[SEG.CHEST].angVel.set(tipOppX * 1.4, asymSign * 0.55, tipOppZ * 1.4);
      this.bodies[SEG.HEAD].angVel.set(tipOppX * 1.75, -asymSign * 0.45, tipOppZ * 1.75);
      this.bodies[SEG.L_UPPER_ARM].angVel.set(tipTowardX * 2.2, -0.85, tipTowardZ * 2.2);
      this.bodies[SEG.R_UPPER_ARM].angVel.set(tipTowardX * 1.7, 0.85, tipTowardZ * 1.7);
      this.bodies[SEG.L_THIGH].angVel.set(tipTowardX * 1.35, 0.25, tipTowardZ * 1.35);
      this.bodies[SEG.R_THIGH].angVel.set(tipOppX * 0.95, -0.25, tipOppZ * 0.95);
    }

    this.mode = 'LIMP';
    this.allowAutoGetUp = allowAutoGetUp;
    this.limpTimer = 0;
    this.limpSettleTimer = 0;
    this.limpAirTime = nearFloor ? 0 : 0.15;
    this.anyGroundTouched = nearFloor && !wallSlam;
    this.impactStunTimer = wallSlam ? 0.36 : nearFloor ? 0.5 : 0;
    this.postStunTimer = 0;
    this.getUpTimer = 0;
    this.getUpFinishedFlag = false;
    this.impactPeakSpeed = 0;
    this.airbornePeakSpeed = nearFloor ? 0 : Math.max(0, -baseVy);
    this.flailSeed = (Math.abs(yaw) * 3.7 + Math.abs(baseVx - baseVz)) % (Math.PI * 2);
    this.currentYaw = yaw;
    this.lastGroundCheckY = pelFloor;

    this.cacheNearbyColliders();
    this.syncBonesToRig();
  }

  /**
   * Snapshots the live procedural rig's exact world transforms into the 11 heavy rigid bodies
   * and triggers a heavy GTA-style knockout collapse (using the same XPBD rigid-body engine
   * as edge slip, staying limp on the floor with autoGetUp disabled).
   */
  public enterKnockoutFromLiveRig(
    impWorldX: number,
    impWorldY: number,
    impWorldZ: number,
    strength: number,
    isHigh: boolean,
    strikeType: PunchStrikeType | undefined,
    yaw: number,
    hitBodyPart?: HitBodyPart,
    extraVelX = 0,
    extraVelZ = 0,
    isTrip = false
  ): void {
    const j = this.joints;
    j.root.updateMatrixWorld(true);
    this.refreshDynamicOffsetsFromRig();

    const snapBoneCenter = (
      segIdx: number,
      bone: THREE.Object3D,
      localCenterOffX: number,
      localCenterOffY: number,
      localCenterOffZ: number
    ) => {
      const b = this.bodies[segIdx];
      bone.getWorldPosition(this._v1);
      bone.getWorldQuaternion(b.quat);
      this._v2.set(localCenterOffX, localCenterOffY, localCenterOffZ).applyQuaternion(b.quat);
      b.pos.copy(this._v1).add(this._v2);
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

    j.root.position.set(0, 0, 0);
    j.root.rotation.set(0, 0, 0);
    j.root.quaternion.identity();
    j.rollPivot.position.set(0, 0, 0);
    j.rollPivot.rotation.set(0, 0, 0);
    j.rollPivot.quaternion.identity();

    const len = Math.hypot(impWorldX, impWorldZ) || 1;
    const dx = impWorldX / len;
    const dz = impWorldZ / len;
    const tipAxisX = dz;
    const tipAxisZ = -dx;
    const pwr = THREE.MathUtils.clamp(strength / 4.2, 0.72, 1.58);

    const isUppercut = strikeType === 'RIGHT_UPPERCUT' || strikeType === 'LEFT_UPPERCUT';
    const isOverhand = strikeType === 'RIGHT_OVERHAND' || strikeType === 'LEFT_OVERHAND';
    const isBodyHook =
      strikeType === 'RIGHT_BODY_HOOK' ||
      strikeType === 'LEFT_BODY_HOOK' ||
      strikeType === 'RIGHT_BODY_CROSS' ||
      strikeType === 'LEFT_SHOVEL_HOOK' ||
      strikeType === 'FRONT_PUSH_KICK' ||
      strikeType === 'CLINCH_KNEE' ||
      (!isHigh && strikeType !== undefined);
    const isRightStrike =
      strikeType === 'RIGHT_CROSS' ||
      strikeType === 'RIGHT_BODY_CROSS' ||
      strikeType === 'RIGHT_HOOK' ||
      strikeType === 'RIGHT_BODY_HOOK' ||
      strikeType === 'RIGHT_OVERHAND' ||
      strikeType === 'RIGHT_UPPERCUT' ||
      strikeType === 'RIGHT_ELBOW' ||
      strikeType === 'ROUNDHOUSE_KICK' ||
      strikeType === 'LOW_LEG_KICK';
    const sideSign = isRightStrike ? 1 : -1;

    for (let i = 0; i < SEG_COUNT; i++) {
      const b = this.bodies[i];
      b.vel.set(extraVelX * 0.85 + dx * 0.85 * pwr, -0.35, extraVelZ * 0.85 + dz * 0.85 * pwr);
      b.preVel.copy(b.vel);
      b.angVel.set(0, 0, 0);
      b.touchedGround = false;
    }

    const pelFloor = this.sampleGround(
      this.bodies[SEG.PELVIS].pos.x,
      this.bodies[SEG.PELVIS].pos.z,
      this.bodies[SEG.PELVIS].pos.y + 0.5
    );

    if (isTrip && !strikeType) {
      // Natural GTA 5 stumble/lose-balance trip: feet snag underneath while torso carries stumble velocity over them
      const asym = Math.sin(yaw * 13.7 + extraVelX * 4.1 - extraVelZ * 3.3) >= 0 ? 1 : -1;
      this.bodies[SEG.PELVIS].vel.set(extraVelX * 0.9 + dx * 0.95 * pwr, -0.85, extraVelZ * 0.9 + dz * 0.95 * pwr);
      this.bodies[SEG.CHEST].vel.set(extraVelX * 1.25 + dx * 1.65 * pwr, -0.25, extraVelZ * 1.25 + dz * 1.65 * pwr);
      this.bodies[SEG.HEAD].vel.set(extraVelX * 1.35 + dx * 1.85 * pwr, -0.15, extraVelZ * 1.35 + dz * 1.85 * pwr);
      this.bodies[SEG.CHEST].angVel.set(tipAxisX * 3.1 * pwr, asym * 2.4, tipAxisZ * 3.1 * pwr);
      this.bodies[SEG.HEAD].angVel.set(tipAxisX * 3.6 * pwr, asym * 2.1, tipAxisZ * 3.6 * pwr);
      const tripLeg = hitBodyPart === 'R_LEG' ? SEG.R_SHIN : SEG.L_SHIN;
      const tripThigh = hitBodyPart === 'R_LEG' ? SEG.R_THIGH : SEG.L_THIGH;
      this.bodies[tripLeg].vel.set(extraVelX * 0.25 - dx * 0.65, 0.45, extraVelZ * 0.25 - dz * 0.65);
      this.bodies[tripThigh].vel.set(extraVelX * 0.45, -0.2, extraVelZ * 0.45);
    } else if (hitBodyPart === 'L_LEG' || hitBodyPart === 'R_LEG') {
      const thighIdx = hitBodyPart === 'L_LEG' ? SEG.L_THIGH : SEG.R_THIGH;
      const shinIdx = hitBodyPart === 'L_LEG' ? SEG.L_SHIN : SEG.R_SHIN;
      this.bodies[thighIdx].vel.set(extraVelX + dx * 3.1 * pwr, 0.35, extraVelZ + dz * 3.1 * pwr);
      this.bodies[shinIdx].vel.set(extraVelX + dx * 3.8 * pwr, 0.65, extraVelZ + dz * 3.8 * pwr);
      this.bodies[SEG.PELVIS].vel.set(extraVelX * 0.8 + dx * 0.45 * pwr, -1.65, extraVelZ * 0.8 + dz * 0.45 * pwr);
      this.bodies[SEG.CHEST].angVel.set(-tipAxisX * 1.9 * pwr, (hitBodyPart === 'L_LEG' ? -1 : 1) * 2.2, -tipAxisZ * 1.9 * pwr);
    } else if (hitBodyPart === 'STOMACH' || isBodyHook) {
      this.bodies[SEG.PELVIS].vel.set(extraVelX + dx * 0.8 * pwr, -1.55, extraVelZ + dz * 0.8 * pwr);
      this.bodies[SEG.CHEST].vel.set(extraVelX + dx * 1.35 * pwr, -0.7, extraVelZ + dz * 1.35 * pwr);
      this.bodies[SEG.CHEST].angVel.set(-tipAxisX * 2.5 * pwr, sideSign * 1.8, -tipAxisZ * 2.5 * pwr);
      this.bodies[SEG.HEAD].angVel.set(-tipAxisX * 2.8 * pwr, sideSign * 1.6, -tipAxisZ * 2.8 * pwr);
    } else if (isUppercut) {
      this.bodies[SEG.PELVIS].vel.set(extraVelX + dx * 0.95 * pwr, -0.85, extraVelZ + dz * 0.95 * pwr);
      this.bodies[SEG.CHEST].vel.set(extraVelX + dx * 1.85 * pwr, 0.65, extraVelZ + dz * 1.85 * pwr);
      this.bodies[SEG.HEAD].vel.set(extraVelX + dx * 2.55 * pwr, 1.55 + Math.max(0, impWorldY * 0.08), extraVelZ + dz * 2.55 * pwr);
      this.bodies[SEG.CHEST].angVel.set(tipAxisX * 2.8 * pwr, sideSign * 1.4, tipAxisZ * 2.8 * pwr);
      this.bodies[SEG.HEAD].angVel.set(tipAxisX * 4.8 * pwr, sideSign * 1.8, tipAxisZ * 4.8 * pwr);
    } else if (isOverhand) {
      this.bodies[SEG.PELVIS].vel.set(extraVelX + dx * 1.15 * pwr, -1.35, extraVelZ + dz * 1.15 * pwr);
      this.bodies[SEG.CHEST].vel.set(extraVelX + dx * 1.95 * pwr, -1.05, extraVelZ + dz * 1.95 * pwr);
      this.bodies[SEG.HEAD].vel.set(extraVelX + dx * 2.45 * pwr, -1.45, extraVelZ + dz * 2.45 * pwr);
      this.bodies[SEG.CHEST].angVel.set(tipAxisX * 2.5 * pwr, sideSign * 2.4, tipAxisZ * 2.5 * pwr);
      this.bodies[SEG.HEAD].angVel.set(tipAxisX * 4.2 * pwr, sideSign * 3.1, tipAxisZ * 4.2 * pwr);
    } else {
      this.bodies[SEG.PELVIS].vel.set(extraVelX + dx * 1.15 * pwr, -0.6, extraVelZ + dz * 1.15 * pwr);
      this.bodies[SEG.CHEST].vel.set(extraVelX + dx * 2.05 * pwr, 0.15, extraVelZ + dz * 2.05 * pwr);
      this.bodies[SEG.HEAD].vel.set(extraVelX + dx * 2.75 * pwr, 0.3, extraVelZ + dz * 2.75 * pwr);
      this.bodies[SEG.CHEST].angVel.set(tipAxisX * 2.9 * pwr, sideSign * 1.9, tipAxisZ * 2.9 * pwr);
      this.bodies[SEG.HEAD].angVel.set(tipAxisX * 4.5 * pwr, sideSign * 2.8, tipAxisZ * 4.5 * pwr);
    }

    if (hitBodyPart === 'L_ARM') {
      this.bodies[SEG.L_UPPER_ARM].vel.set(dx * 3.2 * pwr, 0.7, dz * 3.2 * pwr);
      this.bodies[SEG.L_FORE_ARM].vel.set(dx * 3.8 * pwr, 0.9, dz * 3.8 * pwr);
    } else if (hitBodyPart === 'R_ARM') {
      this.bodies[SEG.R_UPPER_ARM].vel.set(dx * 3.2 * pwr, 0.7, dz * 3.2 * pwr);
      this.bodies[SEG.R_FORE_ARM].vel.set(dx * 3.8 * pwr, 0.9, dz * 3.8 * pwr);
    }

    // Natural knee-buckle collapse on fall/KO
    this.bodies[SEG.L_THIGH].angVel.set(-tipAxisX * 2.3, 0.25, -tipAxisZ * 2.3);
    this.bodies[SEG.R_THIGH].angVel.set(-tipAxisX * 2.0, -0.25, -tipAxisZ * 2.0);
    this.bodies[SEG.L_SHIN].angVel.set(tipAxisX * 3.2, 0, tipAxisZ * 3.2);
    this.bodies[SEG.R_SHIN].angVel.set(tipAxisX * 2.9, 0, tipAxisZ * 2.9);
    if (hitBodyPart !== 'L_ARM') {
      this.bodies[SEG.L_UPPER_ARM].angVel.set(-tipAxisX * 1.6, -0.9, -tipAxisZ * 1.6);
    }
    if (hitBodyPart !== 'R_ARM') {
      this.bodies[SEG.R_UPPER_ARM].angVel.set(-tipAxisX * 1.6, 0.9, -tipAxisZ * 1.6);
    }

    this.mode = 'LIMP';
    this.allowAutoGetUp = false;
    this.limpTimer = 0;
    this.limpSettleTimer = 0;
    this.limpAirTime = 0;
    this.anyGroundTouched = !isTrip;
    this.impactStunTimer = isTrip ? 0.16 : 0.65;
    this.getUpTimer = 0;
    this.getUpFinishedFlag = false;
    this.impactPeakSpeed = 0;
    this.currentYaw = yaw;
    this.lastGroundCheckY = pelFloor;
    this.flailSeed = (Math.abs(yaw) * 3.7 + Math.abs(impWorldX - impWorldZ)) % (Math.PI * 2);

    this.cacheNearbyColliders();
    this.syncBonesToRig();
  }

  public restoreProceduralRigFrame(preserveCurrentRotations = false): void {
    const j = this.joints;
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
      this._q1.setFromAxisAngle(this._axisUp, this.currentYaw).invert();
      j.pelvis.quaternion.premultiply(this._q1);
      j.rollPivot.position.set(0, 0.94, 0);
      j.rollPivot.rotation.set(0, 0, 0);
      j.rollPivot.quaternion.identity();
      j.pelvis.position.set(0, -0.002, 0);
    }

    j.contactShadow.position.set(0, 0.015, 0);
    j.contactShadow.scale.setScalar(1);
  }

  public hasFinishedRecovery(): boolean {
    return this.getUpFinishedFlag;
  }

  public consumeImpactPeakSpeed(): number {
    const spd = this.impactPeakSpeed;
    this.impactPeakSpeed = 0;
    return spd;
  }

  public getCurrentYaw(): number {
    return this.currentYaw;
  }

  public getPelvisPosition(out: THREE.Vector3): THREE.Vector3 {
    return out.copy(this.bodies[SEG.PELVIS].pos);
  }

  public getCenterOfMassVelocity(out: THREE.Vector3): THREE.Vector3 {
    return out.copy(this._comVel);
  }

  public getGroundBaseY(): number {
    return this.lastGroundCheckY;
  }

  public isGrounded(): boolean {
    return this.anyGroundTouched || this.mode === 'CALM' || this.mode === 'GET_UP';
  }

  public getCombatTargetPoints(outHead: THREE.Vector3, outChest: THREE.Vector3): void {
    outHead.copy(this.bodies[SEG.HEAD].pos);
    outChest.copy(this.bodies[SEG.CHEST].pos);
  }

  public getCombatBodyPartPoints(out: HitBodyPartPoints): void {
    out.HEAD.copy(this.bodies[SEG.HEAD].pos);
    out.CHEST.copy(this.bodies[SEG.CHEST].pos);
    out.STOMACH.lerpVectors(this.bodies[SEG.PELVIS].pos, this.bodies[SEG.CHEST].pos, 0.45);
    out.L_ARM.lerpVectors(this.bodies[SEG.L_UPPER_ARM].pos, this.bodies[SEG.L_FORE_ARM].pos, 0.52);
    out.R_ARM.lerpVectors(this.bodies[SEG.R_UPPER_ARM].pos, this.bodies[SEG.R_FORE_ARM].pos, 0.52);
    out.L_LEG.lerpVectors(this.bodies[SEG.L_THIGH].pos, this.bodies[SEG.L_SHIN].pos, 0.42);
    out.R_LEG.lerpVectors(this.bodies[SEG.R_THIGH].pos, this.bodies[SEG.R_SHIN].pos, 0.42);
  }

  public isPinnedDown(): boolean {
    return this.pinnedByPlayerTimer > 0;
  }

  public getComPosition(out: THREE.Vector3): THREE.Vector3 {
    return out.copy(this._comPos);
  }

  public interruptGetUp(
    impWorldX: number,
    impWorldY: number,
    impWorldZ: number,
    strength = 2.0,
    hitBodyPart?: HitBodyPart
  ): boolean {
    if (this.mode !== 'GET_UP') return false;
    const len = Math.hypot(impWorldX, impWorldZ) || 1;
    const dx = impWorldX / len;
    const dz = impWorldZ / len;
    const tipAxisX = dz;
    const tipAxisZ = -dx;
    const pwr = THREE.MathUtils.clamp(strength / 3.4, 0.5, 2.2);

    this.mode = 'LIMP';
    this.getUpTimer = 0;
    this.getUpFinishedFlag = false;
    this.limpTimer = 0;
    this.limpSettleTimer = 0;
    this.limpAirTime = 0;
    this.postStunTimer = 0;
    this.impactStunTimer = Math.max(this.impactStunTimer, 0.55);

    this.bodies[SEG.PELVIS].vel.x += dx * 1.15 * pwr;
    this.bodies[SEG.PELVIS].vel.z += dz * 1.15 * pwr;
    this.bodies[SEG.PELVIS].vel.y = Math.min(this.bodies[SEG.PELVIS].vel.y, -0.85) + Math.min(0, impWorldY * 0.25);
    this.bodies[SEG.CHEST].vel.x += dx * 2.1 * pwr;
    this.bodies[SEG.CHEST].vel.z += dz * 2.1 * pwr;
    this.bodies[SEG.CHEST].vel.y += Math.max(-0.4, impWorldY * 0.18);
    this.bodies[SEG.HEAD].vel.x += dx * 2.4 * pwr;
    this.bodies[SEG.HEAD].vel.z += dz * 2.4 * pwr;
    this.bodies[SEG.CHEST].angVel.set(tipAxisX * 2.8 * pwr, 0, tipAxisZ * 2.8 * pwr);
    this.bodies[SEG.HEAD].angVel.set(tipAxisX * 3.6 * pwr, 0, tipAxisZ * 3.6 * pwr);

    if (hitBodyPart === 'L_LEG' || hitBodyPart === 'R_LEG') {
      const thigh = hitBodyPart === 'L_LEG' ? SEG.L_THIGH : SEG.R_THIGH;
      const shin = hitBodyPart === 'L_LEG' ? SEG.L_SHIN : SEG.R_SHIN;
      this.bodies[thigh].vel.x += dx * 2.6 * pwr;
      this.bodies[thigh].vel.z += dz * 2.6 * pwr;
      this.bodies[shin].vel.x += dx * 3.2 * pwr;
      this.bodies[shin].vel.z += dz * 3.2 * pwr;
    } else {
      this.bodies[SEG.L_THIGH].angVel.set(-tipAxisX * 1.9 * pwr, 0, -tipAxisZ * 1.9 * pwr);
      this.bodies[SEG.R_THIGH].angVel.set(-tipAxisX * 1.7 * pwr, 0, -tipAxisZ * 1.7 * pwr);
    }
    return true;
  }

  public sampleBodySupportHeight(
    x: number,
    z: number,
    supportRadius: number,
    maxSupportY: number
  ): number {
    if (this.mode !== 'LIMP' && this.mode !== 'GET_UP') return -Infinity;
    let maxH = -Infinity;
    for (let i = 0; i < SEG_COUNT; i++) {
      const b = this.bodies[i];
      if (b.radius < 0.048) continue;
      const topY = b.pos.y + b.radius * 0.88;
      if (topY > maxSupportY) continue;
      const dx = x - b.pos.x;
      const dz = z - b.pos.z;
      const r = b.radius + supportRadius + 0.05;
      if (dx * dx + dz * dz <= r * r && topY > maxH) {
        maxH = topY;
      }
    }
    return maxH;
  }

  public resolveStandingPlayerPush(
    pos: THREE.Vector3,
    vel: THREE.Vector3,
    playerRadius: number,
    playerHeight: number,
    dt: number
  ): void {
    if (this.mode === 'CALM' || this.mode === 'ACTIVE_STAND') return;

    const pel = this.bodies[SEG.PELVIS];
    const chest = this.bodies[SEG.CHEST];
    const head = this.bodies[SEG.HEAD];
    const minCoreY = Math.min(pel.pos.y, chest.pos.y, head.pos.y);
    const maxCoreY = Math.max(pel.pos.y, chest.pos.y, head.pos.y);

    // 1. Check if player is standing ON or directly OVER the NPC (pins NPC & blocks GET_UP)
    let standingOver = false;
    const coreIndices = [SEG.PELVIS, SEG.CHEST, SEG.HEAD, SEG.L_THIGH, SEG.R_THIGH];
    for (let k = 0; k < coreIndices.length; k++) {
      const b = this.bodies[coreIndices[k]];
      const dx = pos.x - b.pos.x;
      const dz = pos.z - b.pos.z;
      const overRadius = playerRadius + b.radius + 0.16;
      if (
        dx * dx + dz * dz <= overRadius * overRadius &&
        pos.y <= b.pos.y + b.radius + 0.45 &&
        pos.y + playerHeight >= minCoreY - 0.12
      ) {
        standingOver = true;
        break;
      }
    }

    if (standingOver) {
      this.pinnedByPlayerTimer = Math.max(this.pinnedByPlayerTimer, 0.25);
      if (this.mode === 'GET_UP') {
        const p = this.getUpTimer / Math.max(0.1, this.getUpDuration);
        if (p < 0.94) {
          this.interruptGetUp(vel.x * 0.4, -2.0, vel.z * 0.4, 2.2);
        }
      }
      // Push down overlapped core segments into the ground under player's weight
      for (let k = 0; k < coreIndices.length; k++) {
        const b = this.bodies[coreIndices[k]];
        const dx = b.pos.x - pos.x;
        const dz = b.pos.z - pos.z;
        const r = playerRadius + b.radius + 0.14;
        if (dx * dx + dz * dz <= r * r && b.pos.y <= pos.y + 0.36) {
          const floorY = this.sampleLocalGround(b.pos.x, b.pos.z, b.pos.y + 0.15, 0.08);
          if (b.pos.y > floorY + b.radius + 0.025) {
            b.vel.y = Math.min(b.vel.y, -1.2) - 10.5 * dt;
            b.pos.y = Math.max(floorY + b.radius, b.pos.y - Math.min(0.03, 0.45 * dt));
          } else {
            b.vel.y = Math.min(b.vel.y, 0);
          }
          // Drag slightly if player walks/twists on top
          b.vel.x += vel.x * Math.min(1, 3.2 * dt);
          b.vel.z += vel.z * Math.min(1, 3.2 * dt);
        }
      }
    }

    // 2. Horizontal walking/sprinting push & collision across all 11 segments
    const playerSpeed = Math.hypot(vel.x, vel.z);
    for (let i = 0; i < SEG_COUNT; i++) {
      const b = this.bodies[i];
      if (b.pos.y + b.radius <= pos.y || b.pos.y - b.radius >= pos.y + playerHeight) {
        continue;
      }
      const dx = b.pos.x - pos.x;
      const dz = b.pos.z - pos.z;
      const minD = playerRadius + b.radius + 0.03;
      const dist = Math.hypot(dx, dz);
      if (dist >= minD) continue;

      const nx = dist > 1e-4 ? dx / dist : Math.sin(this.currentYaw);
      const nz = dist > 1e-4 ? dz / dist : Math.cos(this.currentYaw);
      const pen = minD - dist;
      const isAtFootStepHeight = b.pos.y <= pos.y + 0.30;

      if (isAtFootStepHeight) {
        // Player feet either step on top of torso OR nudge/kick lying limbs forward
        const footAboveCore = pos.y >= b.pos.y + b.radius * 0.45;
        if (!footAboveCore && playerSpeed > 0.18) {
          const pushScale = THREE.MathUtils.clamp(playerSpeed * 0.72, 0.55, 3.8);
          b.pos.x += nx * pen * 0.65;
          b.pos.z += nz * pen * 0.65;
          b.vel.x += nx * pushScale * Math.min(1, dt * 16) + vel.x * Math.min(0.45, dt * 9);
          b.vel.z += nz * pushScale * Math.min(1, dt * 16) + vel.z * Math.min(0.45, dt * 9);
          b.vel.y += Math.min(0.45, playerSpeed * 0.08);
          this.limpSettleTimer = 0;
        }
      } else {
        // Mid/upper body obstacle (e.g. rising GET_UP body or airborne/against-wall ragdoll): true two-way push
        b.pos.x += nx * pen * 0.78;
        b.pos.z += nz * pen * 0.78;
        pos.x -= nx * pen * 0.22;
        pos.z -= nz * pen * 0.22;

        const relInto = vel.x * nx + vel.z * nz - (b.vel.x * nx + b.vel.z * nz);
        if (relInto > 0) {
          const imp = relInto * 0.92;
          b.vel.x += nx * imp + vel.x * 0.18;
          b.vel.z += nz * imp + vel.z * 0.18;
          vel.x -= nx * relInto * 0.28;
          vel.z -= nz * relInto * 0.28;
          this.limpSettleTimer = 0;

          if (this.mode === 'GET_UP' && relInto > 2.8) {
            this.interruptGetUp(nx * relInto * 1.4, -0.4, nz * relInto * 1.4, relInto * 1.15);
          }
        }
      }
    }
    void maxCoreY;
  }

  public applyHitImpulse(
    _impWorldX: number,
    _impWorldZ: number,
    _strength: number,
    _isHigh: boolean,
    _impWorldY = 0,
    _strikeType?: PunchStrikeType,
    _hitBodyPart?: HitBodyPart
  ): void {
    // Punch-triggered ragdoll removed for player; use applyStandingImpulse for active standing ragdolls.
  }

  public applyStandingImpulse(
    impWorldX: number,
    impWorldY: number,
    impWorldZ: number,
    strength: number,
    isHigh: boolean,
    strikeType?: PunchStrikeType,
    hitBodyPart?: HitBodyPart
  ): void {
    if (this.mode === 'CALM') return;

    const len = Math.hypot(impWorldX, impWorldZ) || 1;
    const dx = impWorldX / len;
    const dz = impWorldZ / len;
    const tipAxisX = dz;
    const tipAxisZ = -dx;
    const pwr =
      this.mode === 'ACTIVE_STAND'
        ? THREE.MathUtils.clamp(strength / 5.4, 0.35, 1.48)
        : THREE.MathUtils.clamp(strength / 3.7, 0.45, 2.5);

    const isBodyCross = strikeType === 'RIGHT_BODY_CROSS';
    const isShovelHook = strikeType === 'LEFT_SHOVEL_HOOK';
    const isUppercut = strikeType === 'RIGHT_UPPERCUT' || strikeType === 'LEFT_UPPERCUT';
    const isOverhand = strikeType === 'RIGHT_OVERHAND' || strikeType === 'LEFT_OVERHAND';
    const isFrontPushKick = strikeType === 'FRONT_PUSH_KICK';
    const isClinchKnee = strikeType === 'CLINCH_KNEE';
    const isLowLegKick = strikeType === 'LOW_LEG_KICK';
    const isBodyHook =
      strikeType === 'RIGHT_BODY_HOOK' ||
      strikeType === 'LEFT_BODY_HOOK' ||
      isBodyCross ||
      isShovelHook ||
      isFrontPushKick ||
      isClinchKnee;
    const isRightStrike =
      strikeType === 'RIGHT_CROSS' ||
      strikeType === 'RIGHT_BODY_CROSS' ||
      strikeType === 'RIGHT_HOOK' ||
      strikeType === 'RIGHT_BODY_HOOK' ||
      strikeType === 'RIGHT_OVERHAND' ||
      strikeType === 'RIGHT_UPPERCUT' ||
      strikeType === 'RIGHT_ELBOW' ||
      strikeType === 'ROUNDHOUSE_KICK' ||
      strikeType === 'LOW_LEG_KICK';
    const sideSign = isRightStrike ? 1 : -1;

    const part: HitBodyPart =
      hitBodyPart ??
      (isLowLegKick
        ? 'L_LEG'
        : isBodyHook || !isHigh
        ? 'STOMACH'
        : 'HEAD');

    // Allow stumbling across floor during punches/shoves before gently regaining stance
    this.standStaggerTimer = Math.max(this.standStaggerTimer, strikeType ? 0.42 : 0.56);

    if (!strikeType) {
      // Walk-into / shoulder shove: turns yaw & nudges COM into a catch-step without forcing an instant collapse
      const leftX = Math.cos(this.currentYaw);
      const leftZ = -Math.sin(this.currentYaw);
      const alongLeft = dx * leftX + dz * leftZ;
      const spinSign = Math.abs(alongLeft) > 0.12 ? (alongLeft > 0 ? 1 : -1) : 1;
      this.currentYaw = normalizeAngleRad(this.currentYaw + (alongLeft * 0.20 + spinSign * 0.12) * pwr);
      this.bodies[SEG.PELVIS].vel.x += dx * 1.45 * pwr;
      this.bodies[SEG.PELVIS].vel.z += dz * 1.45 * pwr;
      this.bodies[SEG.PELVIS].vel.y -= 0.25 * pwr;
      this.bodies[SEG.CHEST].vel.x += dx * 2.1 * pwr;
      this.bodies[SEG.CHEST].vel.z += dz * 2.1 * pwr;
      this.bodies[SEG.CHEST].angVel.x += tipAxisX * 2.6 * pwr;
      this.bodies[SEG.CHEST].angVel.y += spinSign * 2.8 * pwr;
      this.bodies[SEG.CHEST].angVel.z += tipAxisZ * 2.6 * pwr;
      this.bodies[SEG.HEAD].angVel.x += tipAxisX * 2.8 * pwr;
      this.bodies[SEG.HEAD].angVel.z += tipAxisZ * 2.8 * pwr;
    } else {
      // Planted pelvis absorbs shot downward + slight sway; chest & struck zone whip & twist dramatically
      this.bodies[SEG.PELVIS].vel.x += dx * 0.95 * pwr;
      this.bodies[SEG.PELVIS].vel.z += dz * 0.95 * pwr;
      this.bodies[SEG.PELVIS].vel.y -= 0.42 * pwr;
      this.bodies[SEG.CHEST].vel.x += dx * 2.35 * pwr;
      this.bodies[SEG.CHEST].vel.z += dz * 2.35 * pwr;
      this.bodies[SEG.CHEST].angVel.y += sideSign * 2.4 * pwr;

      if (part === 'HEAD') {
        this.bodies[SEG.HEAD].vel.x += dx * 5.6 * pwr;
        this.bodies[SEG.HEAD].vel.z += dz * 5.6 * pwr;
        this.bodies[SEG.HEAD].vel.y +=
          (isUppercut || isShovelHook ? 2.4 : isOverhand ? -1.5 : 0.85) * pwr +
          Math.max(0, impWorldY * 0.16);
        this.bodies[SEG.HEAD].angVel.x += tipAxisX * 7.2 * pwr;
        this.bodies[SEG.HEAD].angVel.y += sideSign * 4.2 * pwr;
        this.bodies[SEG.HEAD].angVel.z += tipAxisZ * 7.2 * pwr;
        this.bodies[SEG.CHEST].vel.x += dx * 1.1 * pwr;
        this.bodies[SEG.CHEST].vel.z += dz * 1.1 * pwr;
        this.bodies[SEG.CHEST].angVel.x += tipAxisX * 3.8 * pwr;
        this.bodies[SEG.CHEST].angVel.z += tipAxisZ * 3.8 * pwr;
      } else if (part === 'CHEST') {
        this.bodies[SEG.CHEST].vel.x += dx * 2.4 * pwr;
        this.bodies[SEG.CHEST].vel.z += dz * 2.4 * pwr;
        this.bodies[SEG.CHEST].vel.y += 0.45 * pwr;
        this.bodies[SEG.CHEST].angVel.x += tipAxisX * 4.8 * pwr;
        this.bodies[SEG.CHEST].angVel.y += sideSign * 3.4 * pwr;
        this.bodies[SEG.CHEST].angVel.z += tipAxisZ * 4.8 * pwr;
        this.bodies[SEG.HEAD].angVel.x -= tipAxisX * 3.2 * pwr;
        this.bodies[SEG.HEAD].angVel.z -= tipAxisZ * 3.2 * pwr;
      } else if (part === 'STOMACH') {
        const digMult = isShovelHook ? 1.25 : isBodyCross ? 1.15 : 1.0;
        this.bodies[SEG.PELVIS].vel.x += dx * 1.35 * digMult * pwr;
        this.bodies[SEG.PELVIS].vel.z += dz * 1.35 * digMult * pwr;
        this.bodies[SEG.PELVIS].vel.y -= 1.05 * digMult * pwr;
        this.bodies[SEG.CHEST].angVel.x -= tipAxisX * 4.8 * digMult * pwr;
        this.bodies[SEG.CHEST].angVel.y += sideSign * 4.0 * digMult * pwr;
        this.bodies[SEG.CHEST].angVel.z -= tipAxisZ * 4.8 * digMult * pwr;
        this.bodies[SEG.HEAD].angVel.x -= tipAxisX * 3.6 * digMult * pwr;
        this.bodies[SEG.HEAD].angVel.z -= tipAxisZ * 3.6 * digMult * pwr;
      } else if (part === 'L_ARM' || part === 'R_ARM') {
        const ua = part === 'L_ARM' ? SEG.L_UPPER_ARM : SEG.R_UPPER_ARM;
        const fa = part === 'L_ARM' ? SEG.L_FORE_ARM : SEG.R_FORE_ARM;
        const spinSign = part === 'L_ARM' ? -1 : 1;
        this.bodies[ua].vel.x += dx * 4.8 * pwr;
        this.bodies[ua].vel.z += dz * 4.8 * pwr;
        this.bodies[ua].vel.y += 1.2 * pwr;
        this.bodies[fa].vel.x += dx * 6.2 * pwr;
        this.bodies[fa].vel.z += dz * 6.2 * pwr;
        this.bodies[fa].vel.y += 1.6 * pwr;
        this.bodies[ua].angVel.x += tipAxisX * 5.2 * pwr;
        this.bodies[ua].angVel.y += spinSign * 4.4 * pwr;
        this.bodies[ua].angVel.z += tipAxisZ * 5.2 * pwr;
        this.bodies[SEG.CHEST].angVel.y += spinSign * 3.6 * pwr;
        this.bodies[SEG.CHEST].angVel.x += tipAxisX * 2.1 * pwr;
        this.bodies[SEG.CHEST].angVel.z += tipAxisZ * 2.1 * pwr;
      } else if (part === 'L_LEG' || part === 'R_LEG') {
        const thigh = part === 'L_LEG' ? SEG.L_THIGH : SEG.R_THIGH;
        const shin = part === 'L_LEG' ? SEG.L_SHIN : SEG.R_SHIN;
        const spinSign = part === 'L_LEG' ? -1 : 1;
        this.bodies[thigh].vel.x += dx * 4.6 * pwr;
        this.bodies[thigh].vel.z += dz * 4.6 * pwr;
        this.bodies[shin].vel.x += dx * 5.8 * pwr;
        this.bodies[shin].vel.z += dz * 5.8 * pwr;
        this.bodies[shin].vel.y += 0.9 * pwr;
        this.bodies[thigh].angVel.x -= tipAxisX * 4.5 * pwr;
        this.bodies[thigh].angVel.z -= tipAxisZ * 4.5 * pwr;
        this.bodies[shin].angVel.x += tipAxisX * 5.5 * pwr;
        this.bodies[shin].angVel.z += tipAxisZ * 5.5 * pwr;
        this.bodies[SEG.PELVIS].vel.y -= 1.05 * pwr;
        this.bodies[SEG.CHEST].angVel.x -= tipAxisX * 2.6 * pwr;
        this.bodies[SEG.CHEST].angVel.y += spinSign * 2.2 * pwr;
        this.bodies[SEG.CHEST].angVel.z -= tipAxisZ * 2.6 * pwr;
      }
    }

    if (this.mode === 'ACTIVE_STAND') {
      if (part !== 'L_ARM') {
        this.bodies[SEG.L_UPPER_ARM].angVel.set(-tipAxisX * 2.8 * pwr, -1.1, -tipAxisZ * 2.8 * pwr);
      }
      if (part !== 'R_ARM') {
        this.bodies[SEG.R_UPPER_ARM].angVel.set(-tipAxisX * 2.5 * pwr, 1.1, -tipAxisZ * 2.5 * pwr);
      }

      const deficitAdd = !strikeType
        ? Math.min(0.32, strength * 0.085)
        : strikeType === 'JAB'
        ? 0.24
        : isLowLegKick || part === 'L_LEG' || part === 'R_LEG'
        ? 0.56
        : isFrontPushKick || strikeType === 'ROUNDHOUSE_KICK' || isOverhand
        ? 0.52
        : 0.38;
      this.standBalanceDeficit = Math.min(1.5, this.standBalanceDeficit + deficitAdd);

      const legSweepDrop =
        (part === 'L_LEG' || part === 'R_LEG') &&
        this.standBalanceDeficit >= 0.78 &&
        strength >= 5.6;
      const heavyHeadDrop =
        part === 'HEAD' &&
        this.standBalanceDeficit >= 0.86 &&
        strength >= 6.0;
      const slamDrop = this.standBalanceDeficit >= 0.98;
      if (legSweepDrop || heavyHeadDrop || slamDrop) {
        this.bodies[SEG.PELVIS].vel.y += legSweepDrop ? -0.45 : 0.2;
        this.bodies[SEG.L_THIGH].angVel.x += -tipAxisX * 2.2 * pwr;
        this.bodies[SEG.L_THIGH].angVel.z += -tipAxisZ * 2.2 * pwr;
        this.bodies[SEG.R_THIGH].angVel.x += -tipAxisX * 1.9 * pwr;
        this.bodies[SEG.R_THIGH].angVel.z += -tipAxisZ * 1.9 * pwr;
        this.bodies[SEG.L_SHIN].angVel.x += tipAxisX * 3.1 * pwr;
        this.bodies[SEG.L_SHIN].angVel.z += tipAxisZ * 3.1 * pwr;
        this.bodies[SEG.R_SHIN].angVel.x += tipAxisX * 2.7 * pwr;
        this.bodies[SEG.R_SHIN].angVel.z += tipAxisZ * 2.7 * pwr;
        this.mode = 'LIMP';
        this.standBalanceDeficit = 0;
        this.standSpinAccum = 0;
        this.limpTimer = 0;
        this.limpSettleTimer = 0;
        this.limpAirTime = 0;
        this.anyGroundTouched = false;
        this.impactStunTimer = 0.24;
        this.postStunTimer = 0;
        this.flailSeed = (Math.abs(this.currentYaw) * 3.7 + Math.abs(impWorldX - impWorldZ)) % (Math.PI * 2);
      }
    } else {
      if (this.mode === 'GET_UP' && (Boolean(strikeType) || strength >= 1.45)) {
        this.mode = 'LIMP';
        this.getUpTimer = 0;
        this.getUpFinishedFlag = false;
        this.limpTimer = 0;
        this.limpAirTime = 0;
        this.bodies[SEG.PELVIS].vel.y = Math.min(this.bodies[SEG.PELVIS].vel.y, -0.75);
      }
      this.limpSettleTimer = 0;
      this.impactStunTimer = Math.max(this.impactStunTimer, 0.52);
      this.postStunTimer = 0;
    }
  }

  private cacheNearbyColliders(): void {
    const pel = this.bodies[SEG.PELVIS].pos;
    this.nearbyColliders.length = 0;
    const minX = pel.x - 3.0;
    const maxX = pel.x + 3.0;
    const minY = pel.y - 3.4;
    const maxY = pel.y + 3.2;
    const minZ = pel.z - 3.0;
    const maxZ = pel.z + 3.2;

    for (let i = 0; i < this.colliders.length; i++) {
      const b = this.colliders[i];
      if (
        b.maxX >= minX &&
        b.minX <= maxX &&
        b.maxY >= minY &&
        b.minY <= maxY &&
        b.maxZ >= minZ &&
        b.minZ <= maxZ
      ) {
        this.nearbyColliders.push(b);
      }
    }
  }

  private sampleLocalGround(x: number, z: number, refY: number, maxStepUp = 0.36, supportRadius = 0.04): number {
    let maxFloor = this.baseGroundSampler ? this.baseGroundSampler(x, z) : 0.02;
    const rSq = supportRadius * supportRadius;
    for (let i = 0; i < this.nearbyColliders.length; i++) {
      const box = this.nearbyColliders[i];
      const cx = THREE.MathUtils.clamp(x, box.minX, box.maxX);
      const cz = THREE.MathUtils.clamp(z, box.minZ, box.maxZ);
      const dx = x - cx;
      const dz = z - cz;
      if (dx * dx + dz * dz <= rSq) {
        if (box.maxY <= refY + maxStepUp && box.maxY > maxFloor) {
          maxFloor = box.maxY;
        }
      }
    }
    return maxFloor;
  }

  public resolveCylinderObstacle(cx: number, cz: number, cr: number, minY: number, maxY: number): void {
    if (this.mode === 'CALM') return;
    for (let k = 0; k < SEG_COUNT; k++) {
      const b = this.bodies[k];
      if (b.pos.y + b.radius < minY || b.pos.y - b.radius > maxY) continue;
      const dx = b.pos.x - cx;
      const dz = b.pos.z - cz;
      const minD = b.radius + cr;
      const d = Math.hypot(dx, dz);
      if (d < minD) {
        const nx = d > 1e-4 ? dx / d : 1;
        const nz = d > 1e-4 ? dz / d : 0;
        const pen = minD - d;
        b.pos.x += nx * pen;
        b.pos.z += nz * pen;
        const into = b.vel.x * nx + b.vel.z * nz;
        if (into < 0) {
          b.vel.x -= 1.05 * into * nx;
          b.vel.z -= 1.05 * into * nz;
        }
      }
    }
  }

  public step(dt: number): void {
    if (this.mode === 'CALM') return;

    const safeDt = Math.min(dt, 0.033);
    if (safeDt <= 1e-6) return;

    if (this.pinnedByPlayerTimer > 0) {
      this.pinnedByPlayerTimer = Math.max(0, this.pinnedByPlayerTimer - safeDt);
    }
    if (this.sweeperHitCooldown > 0) {
      this.sweeperHitCooldown = Math.max(0, this.sweeperHitCooldown - safeDt);
    }

    this.cacheNearbyColliders();
    this.computeCenterOfMass();

    const pel = this.bodies[SEG.PELVIS];
    const wasGroundedBeforeStep = this.anyGroundTouched;
    const preRefY = this.mode === 'ACTIVE_STAND' ? pel.pos.y - 0.82 : pel.pos.y + 0.25;
    const preFloorY = this.sampleLocalGround(
      pel.pos.x,
      pel.pos.z,
      preRefY,
      0.36,
      this.mode === 'ACTIVE_STAND' ? 0.14 : 0.04
    );
    this.lastGroundCheckY = preFloorY;

    if (!this.anyGroundTouched || pel.pos.y - preFloorY > 0.45) {
      this.airbornePeakSpeed = Math.max(this.airbornePeakSpeed, -this._comVel.y);
    }

    if (this.impactStunTimer > 0) {
      this.impactStunTimer = Math.max(0, this.impactStunTimer - safeDt);
    }

    if (this.mode === 'GET_UP') {
      this.getUpTimer += safeDt;
      const p = THREE.MathUtils.clamp(this.getUpTimer / this.getUpDuration, 0, 1);
      this.evaluateGetUpTargetPose(p);

      // Run physics early with active get-up PD torques, then blend smoothly (Phys2Anim) into the floor-grounded pose
      if (p < 0.86) {
        const subSteps = 2;
        const subDt = safeDt / subSteps;
        for (let s = 0; s < subSteps; s++) {
          this.applyForcesAndDamping(subDt);
          this.integratePredict(subDt);
          this.solveXPBDConstraints();
          this.commitVelocities(subDt);
        }
      }

      const startFade = 1 - THREE.MathUtils.smoothstep(p, 0.0, 0.34);
      const animGuide = THREE.MathUtils.smoothstep(p, 0.02, 0.76);
      // Softly move from exact fallen start pose -> animated pose during the first 0.34s so start never pops
      for (let i = 0; i < SEG_COUNT; i++) {
        const b = this.bodies[i];
        this._vWorkA.copy(b.pos);

        if (startFade > 0.001) {
          this._vWorkB.lerpVectors(this.getUpTargetPos[i], this.getUpStartPos[i], startFade);
          this._qWorkC.slerpQuaternions(this.getUpTargetQuat[i], this.getUpStartQuat[i], startFade);
        } else {
          this._vWorkB.copy(this.getUpTargetPos[i]);
          this._qWorkC.copy(this.getUpTargetQuat[i]);
        }

        const followRate = THREE.MathUtils.lerp(0.18, 1.0, animGuide);
        b.pos.lerp(this._vWorkB, followRate);
        b.quat.slerp(this._qWorkC, followRate).normalize();
        b.prevPos.copy(b.pos);
        b.prevQuat.copy(b.quat);
        b.vel.subVectors(b.pos, this._vWorkA).divideScalar(safeDt);
        b.angVel.multiplyScalar(1 - animGuide * 0.85);
        b.touchedGround = true;
      }

      // Always solve world, door, & sweeper contacts through full recovery so standing up never clips into geometry
      this.solveAllWorldContacts();
      this.applySweeperImpulses();

      if (this.mode !== 'GET_UP') {
        this.computeCenterOfMass();
        this.syncBonesToRig();
        return;
      }

      this.computeCenterOfMass();
      this.lastGroundCheckY = this.sampleLocalGround(
        pel.pos.x,
        pel.pos.z,
        this.getUpFloorY + 0.35,
        0.36,
        0.12
      );
      const pelClearance = pel.pos.y - this.lastGroundCheckY;
      let anyTouchedNow = false;
      for (let i = 0; i < SEG_COUNT; i++) {
        if (this.bodies[i].touchedGround) anyTouchedNow = true;
      }

      // Drop back to LIMP if rolled off a tall ledge during early get-up
      if (!anyTouchedNow && pelClearance > 1.32 && p < 0.72) {
        this.mode = 'LIMP';
        this.getUpTimer = 0;
        this.anyGroundTouched = false;
        this.syncBonesToRig();
        return;
      }

      if (this.getUpTimer >= this.getUpDuration) {
        for (let i = 0; i < SEG_COUNT; i++) {
          const b = this.bodies[i];
          b.pos.copy(this.getUpTargetPos[i]);
          b.prevPos.copy(b.pos);
          b.quat.copy(this.getUpTargetQuat[i]);
          b.prevQuat.copy(b.quat);
          b.vel.set(0, 0, 0);
          b.angVel.set(0, 0, 0);
          b.touchedGround = true;
        }
        this.solveAllWorldContacts();
        const finalPelX = THREE.MathUtils.clamp(this.bodies[SEG.PELVIS].pos.x, -44, 44);
        const finalPelZ = THREE.MathUtils.clamp(this.bodies[SEG.PELVIS].pos.z, -44, 44);
        if (this.returnToActiveStand) {
          this.standAnchorX = finalPelX;
          this.standAnchorZ = finalPelZ;
          this.mode = 'ACTIVE_STAND';
          this.getUpTimer = 0;
          this.limpTimer = 0;
          this.limpSettleTimer = 0;
          this.impactStunTimer = 0;
          this.postStunTimer = 0;
          this.balanceStepPhase = 0;
          this.standStaggerTimer = 0;
          this.standBalanceDeficit = 0;
          this.standSpinAccum = 0;
          this.anyGroundTouched = true;
        } else {
          this.getUpFinishedFlag = true;
        }
        this.syncBonesToRig();
        return;
      }

      this.syncBonesToRig();
      return;
    }

    const subSteps = 2;
    const subDt = safeDt / subSteps;
    for (let s = 0; s < subSteps; s++) {
      this.applyForcesAndDamping(subDt);
      this.integratePredict(subDt);
      this.solveXPBDConstraints();
      this.commitVelocities(subDt);
    }

    this.applySweeperImpulses();
    this.computeCenterOfMass();
    const postRefY = this.mode === 'ACTIVE_STAND' ? pel.pos.y - 0.82 : pel.pos.y + 0.25;
    this.lastGroundCheckY = this.sampleLocalGround(
      pel.pos.x,
      pel.pos.z,
      postRefY,
      0.36,
      this.mode === 'ACTIVE_STAND' ? 0.14 : 0.04
    );
    const pelClearance = pel.pos.y - this.lastGroundCheckY;

    let anyTouchedNow = false;
    let maxSpdSq = 0;
    for (let i = 0; i < SEG_COUNT; i++) {
      const b = this.bodies[i];
      if (b.touchedGround) anyTouchedNow = true;
      const spSq = b.vel.lengthSq();
      if (spSq > maxSpdSq) maxSpdSq = spSq;
    }

    if (this.mode === 'ACTIVE_STAND') {
      this.activeStandClock += safeDt;
      if (this.standStaggerTimer > 0) {
        this.standStaggerTimer = Math.max(0, this.standStaggerTimer - safeDt);
      }
      if (this.standBalanceDeficit > 0) {
        const deficitDecay = this.standStaggerTimer > 0.15 ? 0.10 : 0.26;
        this.standBalanceDeficit = Math.max(0, this.standBalanceDeficit - safeDt * deficitDecay);
      }
      this.anyGroundTouched = anyTouchedNow;
      this._v1.set(0, 1, 0).applyQuaternion(this.bodies[SEG.CHEST].quat);
      const chestUpY = this._v1.y;

      // Track excessive rotation / spin rate (like getting spun sideways IRL until feet tangle)
      this._v2.set(0, 0, 1).applyQuaternion(pel.quat);
      const pelHorizLen = Math.hypot(this._v2.x, this._v2.z) || 1;
      const pelYawDot = (this._v2.x * Math.sin(this.currentYaw) + this._v2.z * Math.cos(this.currentYaw)) / pelHorizLen;
      const spinRate = Math.max(Math.abs(pel.angVel.y), Math.abs(this.bodies[SEG.CHEST].angVel.y) * 0.85);
      if (spinRate > 2.3 || pelYawDot < 0.78) {
        const spinBuild = Math.max(0, spinRate - 2.2) * 0.26 + Math.max(0, 0.78 - pelYawDot) * 1.45;
        this.standSpinAccum = Math.min(1.6, this.standSpinAccum + spinBuild * safeDt);
        this.standBalanceDeficit = Math.min(1.5, this.standBalanceDeficit + spinBuild * 0.45 * safeDt);
      } else {
        this.standSpinAccum = Math.max(0, this.standSpinAccum - safeDt * 0.55);
      }

      const horizSpd = Math.hypot(this._comVel.x, this._comVel.z);
      if (horizSpd > 0.16 || chestUpY < 0.96 || this.standStaggerTimer > 0) {
        this.balanceStepPhase += (3.4 + horizSpd * 5.2) * safeDt;
      }
      // Dynamically step-capture anchor during stumbles so NPC staggers across space like GTA 5
      const anchorFollowRate =
        this.standStaggerTimer > 0 || horizSpd > 0.35 || chestUpY < 0.94 ? 3.8 : 0.85;
      if (anchorFollowRate > 0) {
        const lead = this.standStaggerTimer > 0 ? 0.08 : 0;
        const nextAnchorX = THREE.MathUtils.clamp(
          THREE.MathUtils.damp(this.standAnchorX, pel.pos.x + this._comVel.x * lead, anchorFollowRate, safeDt),
          -44,
          44
        );
        const nextAnchorZ = THREE.MathUtils.clamp(
          THREE.MathUtils.damp(this.standAnchorZ, pel.pos.z + this._comVel.z * lead, anchorFollowRate, safeDt),
          -44,
          44
        );
        [this.standAnchorX, this.standAnchorZ] = this.resolveHorizontalStandClearance(
          nextAnchorX,
          nextAnchorZ,
          this.lastGroundCheckY,
          0.32
        );
      }
      const spunOut =
        this.standSpinAccum >= 0.88 ||
        pelYawDot < 0.38 ||
        (spinRate > 5.8 && this.standBalanceDeficit > 0.45);
      if (
        chestUpY < 0.54 ||
        pelClearance < 0.50 ||
        pelClearance > 1.45 ||
        this._comVel.lengthSq() > 4.9 * 4.9 ||
        spunOut
      ) {
        this.mode = 'LIMP';
        this.standBalanceDeficit = 0;
        this.standSpinAccum = 0;
        this.limpTimer = 0;
        this.limpSettleTimer = 0;
        this.limpAirTime = pelClearance > 1.25 ? 0.1 : 0;
        this.anyGroundTouched = false;
        this.impactStunTimer = 0.24;
        this.postStunTimer = 0;
        this.flailSeed = (Math.abs(this.currentYaw) * 3.7 + Math.abs(pel.vel.x - pel.vel.z)) % (Math.PI * 2);
      }
      this.syncBonesToRig();
      return;
    }

    // If the body rolled off an elevated ledge/tree into open air, drop back into active freefall ragdoll
    if (!anyTouchedNow && pelClearance > 0.56) {
      this.anyGroundTouched = false;
      this.limpSettleTimer = 0;
      this.postStunTimer = 0;
      this.limpAirTime += safeDt;
    } else if (anyTouchedNow) {
      if (!wasGroundedBeforeStep) {
        const impactSpd = Math.max(this.impactPeakSpeed, this.airbornePeakSpeed);
        this.impactPeakSpeed = impactSpd;
        if (impactSpd > 5.0) {
          this.impactStunTimer = Math.max(
            this.impactStunTimer,
            THREE.MathUtils.clamp((impactSpd - 4.0) * 0.085, 0.32, 1.15)
          );
          this.postStunTimer = 0;
        }
        this.airbornePeakSpeed = 0;
      }
      this.anyGroundTouched = true;
      this.limpAirTime = 0;
    }

    if (this.mode === 'LIMP') {
      this.limpTimer += safeDt;

      if (anyTouchedNow && this.anyGroundTouched && this.impactStunTimer <= 0) {
        this.postStunTimer += safeDt;
      }

      if (anyTouchedNow && this.anyGroundTouched && maxSpdSq < 0.24) {
        this.limpSettleTimer += safeDt;
      } else {
        this.limpSettleTimer = Math.max(0, this.limpSettleTimer - safeDt * 1.5);
      }

      // Dead/wasted ragdoll settles cleanly to motionless sleep once resting on the floor
      if (!this.allowAutoGetUp && anyTouchedNow && this.anyGroundTouched && this.limpSettleTimer > 1.4 && maxSpdSq < 0.022) {
        for (let i = 0; i < SEG_COUNT; i++) {
          this.bodies[i].vel.set(0, 0, 0);
          this.bodies[i].angVel.set(0, 0, 0);
        }
        this.computeCenterOfMass();
        this.syncBonesToRig();
        return;
      }

      if (
        this.allowAutoGetUp &&
        this.pinnedByPlayerTimer <= 0 &&
        anyTouchedNow &&
        this.anyGroundTouched &&
        pelClearance < 0.56 &&
        this.impactStunTimer <= 0 &&
        this.limpTimer > 1.15 &&
        (this.limpSettleTimer > 0.42 || (this.limpTimer > 2.65 && maxSpdSq < 1.1))
      ) {
        this.beginGetUp();
      }
    }

    this.syncBonesToRig();
  }

  private computeCenterOfMass(): void {
    let totalMass = 0;
    this._comPos.set(0, 0, 0);
    this._comVel.set(0, 0, 0);
    for (let i = 0; i < SEG_COUNT; i++) {
      const b = this.bodies[i];
      const m = 1 / b.invMass;
      totalMass += m;
      this._comPos.addScaledVector(b.pos, m);
      this._comVel.addScaledVector(b.vel, m);
    }
    const invM = 1 / totalMass;
    this._comPos.multiplyScalar(invM);
    this._comVel.multiplyScalar(invM);
  }

  private resolveHorizontalStandClearance(
    x: number,
    z: number,
    floorY: number,
    radius = 0.34
  ): [number, number] {
    let rx = THREE.MathUtils.clamp(x, -44, 44);
    let rz = THREE.MathUtils.clamp(z, -44, 44);

    for (let pass = 0; pass < 2; pass++) {
      for (let i = 0; i < this.nearbyColliders.length; i++) {
        const box = this.nearbyColliders[i];
        if (box.maxY <= floorY + 0.32 || box.minY >= floorY + 1.82) continue;
        const cx = THREE.MathUtils.clamp(rx, box.minX, box.maxX);
        const cz = THREE.MathUtils.clamp(rz, box.minZ, box.maxZ);
        const dx = rx - cx;
        const dz = rz - cz;
        const dSq = dx * dx + dz * dz;
        if (dSq < radius * radius) {
          if (dSq > 1e-6) {
            const d = Math.sqrt(dSq);
            const pen = radius - d;
            rx += (dx / d) * pen;
            rz += (dz / d) * pen;
          } else {
            const penL = Math.abs(rx - box.minX);
            const penR = Math.abs(box.maxX - rx);
            const penF = Math.abs(rz - box.minZ);
            const penB = Math.abs(box.maxZ - rz);
            const m = Math.min(penL, penR, penF, penB);
            if (m === penL) rx = box.minX - radius;
            else if (m === penR) rx = box.maxX + radius;
            else if (m === penF) rz = box.minZ - radius;
            else rz = box.maxZ + radius;
          }
        }
      }

      for (let i = 0; i < this.doors.length; i++) {
        const door = this.doors[i];
        if (door.baseY + door.height <= floorY + 0.16 || door.baseY >= floorY + 1.82) continue;
        const c = Math.cos(door.angle);
        const s = Math.sin(door.angle);
        const leafX = door.closedDirX * c + door.closedDirZ * s;
        const leafZ = -door.closedDirX * s + door.closedDirZ * c;
        const normX = leafZ;
        const normZ = -leafX;
        const relX = rx - door.hingeX;
        const relZ = rz - door.hingeZ;
        const rProj = THREE.MathUtils.clamp(relX * leafX + relZ * leafZ, 0, door.width);
        const cx = door.hingeX + leafX * rProj;
        const cz = door.hingeZ + leafZ * rProj;
        const dx = rx - cx;
        const dz = rz - cz;
        const dist = Math.hypot(dx, dz);
        const minD = radius + door.thickness * 0.5;
        if (dist < minD) {
          const sideSign = relX * normX + relZ * normZ >= 0 ? 1 : -1;
          const nx = dist > 1e-5 ? dx / dist : normX * sideSign;
          const nz = dist > 1e-5 ? dz / dist : normZ * sideSign;
          rx += nx * (minD - dist);
          rz += nz * (minD - dist);
        }
      }
    }

    return [THREE.MathUtils.clamp(rx, -44, 44), THREE.MathUtils.clamp(rz, -44, 44)];
  }

  private beginGetUp(): void {
    const pel = this.bodies[SEG.PELVIS];
    const ch = this.bodies[SEG.CHEST];

    // Evaluate prone vs. supine and which side shoulder is raised
    this._v1.set(0, 0, 1).applyQuaternion(ch.quat); // chest forward normal
    this.getUpSupine = this._v1.y > 0.06;

    this._v2.set(1, 0, 0).applyQuaternion(ch.quat); // chest left vector
    this.getUpRollSide = this._v2.y >= 0 ? 1 : -1;

    this.currentYaw = this.extractSettledYaw(this.currentYaw, this.getUpSupine);
    const rawFloorY = this.sampleLocalGround(pel.pos.x, pel.pos.z, pel.pos.y + 0.35, 0.35, 0.12);
    const [safeAnchorX, safeAnchorZ] = this.resolveHorizontalStandClearance(
      pel.pos.x,
      pel.pos.z,
      rawFloorY,
      0.34
    );
    this.getUpAnchorX = safeAnchorX;
    this.getUpAnchorZ = safeAnchorZ;
    this.getUpFloorY = this.sampleLocalGround(
      this.getUpAnchorX,
      this.getUpAnchorZ,
      pel.pos.y + 0.35,
      0.35,
      0.12
    );

    for (let i = 0; i < SEG_COUNT; i++) {
      this.getUpStartPos[i].copy(this.bodies[i].pos);
      this.getUpStartQuat[i].copy(this.bodies[i].quat);
    }

    this.mode = 'GET_UP';
    this.getUpTimer = 0;
    this.getUpFinishedFlag = false;
  }

  private extractSettledYaw(fallbackYaw: number, isSupine = true): number {
    const ch = this.bodies[SEG.CHEST];
    // When lying flat, spine axis (+Y) defines ground orientation cleanly:
    // Supine stands up facing toward feet (-chestUp); Prone pushes up facing toward head (+chestUp).
    this._v1.set(0, 1, 0).applyQuaternion(ch.quat);
    const upHorizSq = this._v1.x * this._v1.x + this._v1.z * this._v1.z;
    if (upHorizSq > 0.16) {
      const sign = isSupine ? -1 : 1;
      return Math.atan2(this._v1.x * sign, this._v1.z * sign);
    }
    this._v1.set(0, 0, 1).applyQuaternion(ch.quat);
    this._v1.y = 0;
    if (this._v1.lengthSq() > 0.08) {
      return Math.atan2(this._v1.x, this._v1.z);
    }
    return fallbackYaw;
  }

  private evaluateGetUpTargetPose(p: number): void {
    const s = this.getUpRollSide;
    // Keyframe pose table: [pelPitch, pelRoll, pelYaw, chestPitch, chestYaw, chestRoll, headPitch, headYaw,
    //                       lShX, lShZ, lElbX, rShX, rShZ, rElbX, lHipX, lHipZ, lKneeX, rHipX, rHipZ, rKneeX, stepFwd]
    // Note: Rig conventions (+X Left, +Y Up, +Z Fwd):
    //   torso +X pitches head Fwd, -X pitches Back; limbs -X swing Fwd, +X swing Back;
    //   elbow -X flexes Fwd; knee +X flexes Back; L limb +Z outward, R limb -Z outward.
    type KeyPose = [
      number, number, number,
      number, number, number,
      number, number,
      number, number, number,
      number, number, number,
      number, number, number,
      number, number, number,
      number
    ];

    const supineFrames: Array<{ t: number; v: KeyPose }> = [
      {
        t: 0.0,
        v: [
          -1.42, s * 0.14, 0,
          0.16, -s * 0.08, -s * 0.08,
          0.24, 0,
          -0.32, 0.34, -0.52,
          -0.32, -0.34, -0.52,
          -0.22, 0.10, 0.40,
          -0.18, -0.10, 0.34,
          0.0,
        ],
      },
      {
        t: 0.24,
        v: [
          -0.78, s * 0.30, -s * 0.22,
          0.56, -s * 0.18, -s * 0.14,
          0.34, s * 0.14,
          s > 0 ? -1.08 : 0.62, s > 0 ? 0.18 : 0.48, s > 0 ? -0.82 : -0.42,
          s > 0 ? 0.62 : -1.08, s > 0 ? -0.48 : -0.18, s > 0 ? -0.42 : -0.82,
          s > 0 ? -1.48 : -1.05, s > 0 ? 0.12 : 0.32, s > 0 ? 1.65 : 1.98,
          s > 0 ? -1.05 : -1.48, s > 0 ? -0.32 : -0.12, s > 0 ? 1.98 : 1.65,
          0.06,
        ],
      },
      {
        t: 0.50,
        v: [
          0.44, s * 0.08, -s * 0.12,
          0.38, s * 0.10, -s * 0.06,
          -0.36, 0,
          s > 0 ? -0.78 : 0.22, s > 0 ? 0.22 : 0.42, s > 0 ? -0.58 : -0.22,
          s > 0 ? 0.22 : -0.78, s > 0 ? -0.42 : -0.22, s > 0 ? -0.22 : -0.58,
          s > 0 ? -1.42 : -0.45, s > 0 ? 0.08 : 0.14, s > 0 ? 1.62 : 1.48,
          s > 0 ? -0.45 : -1.42, s > 0 ? -0.14 : -0.08, s > 0 ? 1.48 : 1.62,
          0.22,
        ],
      },
      {
        t: 0.76,
        v: [
          0.28, 0, -0.06,
          0.22, 0.05, 0,
          -0.22, 0,
          -0.34, 0.20, -0.62,
          -0.28, -0.20, -0.56,
          s > 0 ? -0.86 : -0.48, 0.05, s > 0 ? 1.18 : 0.88,
          s > 0 ? -0.48 : -0.86, -0.05, s > 0 ? 0.88 : 1.18,
          0.30,
        ],
      },
      {
        t: 1.0,
        v: [
          0, 0, -0.11,
          0.034, 0.11, 0,
          0, 0.03,
          0.025, 0.08, -0.26,
          -0.035, -0.08, -0.22,
          -0.055, 0.024, 0.10,
          0.055, -0.024, 0.07,
          0.32,
        ],
      },
    ];

    const proneFrames: Array<{ t: number; v: KeyPose }> = [
      {
        t: 0.0,
        v: [
          1.42, s * 0.14, 0,
          -0.16, 0, -s * 0.08,
          -0.36, -s * 0.16,
          -1.15, 0.44, -1.62,
          -1.15, -0.44, -1.62,
          0.06, 0.08, 0.22,
          0.08, -0.08, 0.28,
          0.0,
        ],
      },
      {
        t: 0.24,
        v: [
          0.92, s * 0.10, s * 0.10,
          -0.24, -s * 0.10, -s * 0.06,
          -0.44, 0,
          -1.08, 0.24, -0.72,
          -1.08, -0.24, -0.72,
          s > 0 ? -1.04 : -0.18, 0.14, s > 0 ? 1.72 : 0.95,
          s > 0 ? -0.18 : -1.04, -0.14, s > 0 ? 0.95 : 1.72,
          0.04,
        ],
      },
      {
        t: 0.50,
        v: [
          0.54, 0, -s * 0.12,
          0.34, s * 0.10, 0,
          -0.44, 0,
          -0.68, 0.24, -0.48,
          -0.64, -0.24, -0.48,
          s > 0 ? -1.42 : 0.12, 0.08, s > 0 ? 1.62 : 0.68,
          s > 0 ? 0.12 : -1.42, -0.08, s > 0 ? 0.68 : 1.62,
          0.14,
        ],
      },
      {
        t: 0.76,
        v: [
          0.28, 0, -0.06,
          0.22, 0.05, 0,
          -0.22, 0,
          -0.32, 0.18, -0.58,
          -0.28, -0.18, -0.54,
          s > 0 ? -0.82 : -0.45, 0.05, s > 0 ? 1.15 : 0.85,
          s > 0 ? -0.45 : -0.82, -0.05, s > 0 ? 0.85 : 1.15,
          0.22,
        ],
      },
      {
        t: 1.0,
        v: [
          0, 0, -0.11,
          0.034, 0.11, 0,
          0, 0.03,
          0.025, 0.08, -0.26,
          -0.035, -0.08, -0.22,
          -0.055, 0.024, 0.10,
          0.055, -0.024, 0.07,
          0.24,
        ],
      },
    ];

    const frames = this.getUpSupine ? supineFrames : proneFrames;
    const clampedP = THREE.MathUtils.clamp(p, 0, 1);
    let f0 = frames[0];
    let f1 = frames[frames.length - 1];
    let localU = 1;
    for (let i = 0; i < frames.length - 1; i++) {
      if (clampedP >= frames[i].t && clampedP <= frames[i + 1].t) {
        f0 = frames[i];
        f1 = frames[i + 1];
        const span = Math.max(1e-4, f1.t - f0.t);
        const rawU = (clampedP - f0.t) / span;
        localU = rawU * rawU * (3 - 2 * rawU);
        break;
      }
    }

    const lerpK = (idx: number) => THREE.MathUtils.lerp(f0.v[idx], f1.v[idx], localU);
    const pelPitch = lerpK(0);
    const pelRoll = lerpK(1);
    const pelYaw = lerpK(2);
    const chestPitch = lerpK(3);
    const chestYaw = lerpK(4);
    const chestRoll = lerpK(5);
    const headPitch = lerpK(6);
    const headYaw = lerpK(7);
    const lShX = lerpK(8);
    const lShZ = lerpK(9);
    const lElbX = lerpK(10);
    const rShX = lerpK(11);
    const rShZ = lerpK(12);
    const rElbX = lerpK(13);
    const lHipX = lerpK(14);
    const lHipZ = lerpK(15);
    const lKneeX = lerpK(16);
    const rHipX = lerpK(17);
    const rHipZ = lerpK(18);
    const rKneeX = lerpK(19);
    const stepFwd = lerpK(20);

    const rawPelX = THREE.MathUtils.clamp(this.getUpAnchorX + Math.sin(this.currentYaw) * stepFwd, -44, 44);
    const rawPelZ = THREE.MathUtils.clamp(this.getUpAnchorZ + Math.cos(this.currentYaw) * stepFwd, -44, 44);
    const [pelX, pelZ] = this.resolveHorizontalStandClearance(rawPelX, rawPelZ, this.getUpFloorY, 0.34);

    // 1. Pelvis world transform (origin Y=0 before floor-grounding shift)
    this._qWorkA.setFromAxisAngle(this._axisUp, this.currentYaw);
    this._euler.set(pelPitch, pelYaw, pelRoll, 'YXZ');
    this._qWorkB.setFromEuler(this._euler);
    this.getUpTargetPos[SEG.PELVIS].set(pelX, 0, pelZ);
    this.getUpTargetQuat[SEG.PELVIS].multiplyQuaternions(this._qWorkA, this._qWorkB);

    // 2. Chest
    this._euler.set(chestPitch, chestYaw, chestRoll, 'YXZ');
    this._qWorkB.setFromEuler(this._euler);
    this.getUpTargetQuat[SEG.CHEST].multiplyQuaternions(this.getUpTargetQuat[SEG.PELVIS], this._qWorkB);
    this._vWorkA.copy(this._vecPelvisToLumbar).applyQuaternion(this.getUpTargetQuat[SEG.PELVIS]);
    this._vWorkB.copy(this._vecChestToLumbar).applyQuaternion(this.getUpTargetQuat[SEG.CHEST]);
    this.getUpTargetPos[SEG.CHEST]
      .copy(this.getUpTargetPos[SEG.PELVIS])
      .add(this._vWorkA)
      .sub(this._vWorkB);

    // 3. Head
    this._euler.set(headPitch, headYaw, 0, 'YXZ');
    this._qWorkB.setFromEuler(this._euler);
    this.getUpTargetQuat[SEG.HEAD].multiplyQuaternions(this.getUpTargetQuat[SEG.CHEST], this._qWorkB);
    this._vWorkA.copy(this._vecChestToNeck).applyQuaternion(this.getUpTargetQuat[SEG.CHEST]);
    this._vWorkB.copy(this._vecHeadToNeck).applyQuaternion(this.getUpTargetQuat[SEG.HEAD]);
    this.getUpTargetPos[SEG.HEAD]
      .copy(this.getUpTargetPos[SEG.CHEST])
      .add(this._vWorkA)
      .sub(this._vWorkB);

    // Helper to chain child bone via ball pivot
    const placeChild = (
      parentIdx: number,
      childIdx: number,
      localPivotParent: THREE.Vector3,
      localPivotChild: THREE.Vector3,
      rx: number,
      ry: number,
      rz: number
    ) => {
      this._euler.set(rx, ry, rz, 'XYZ');
      this._qWorkB.setFromEuler(this._euler);
      this.getUpTargetQuat[childIdx].multiplyQuaternions(this.getUpTargetQuat[parentIdx], this._qWorkB);
      this._vWorkA.copy(localPivotParent).applyQuaternion(this.getUpTargetQuat[parentIdx]);
      this._vWorkB.copy(localPivotChild).applyQuaternion(this.getUpTargetQuat[childIdx]);
      this.getUpTargetPos[childIdx]
        .copy(this.getUpTargetPos[parentIdx])
        .add(this._vWorkA)
        .sub(this._vWorkB);
    };

    // 4. Arms
    placeChild(SEG.CHEST, SEG.L_UPPER_ARM, this._vecChestToLSh, this._vecUpperArmTop, lShX, 0, lShZ);
    placeChild(SEG.L_UPPER_ARM, SEG.L_FORE_ARM, this._vecUpperArmBot, this._vecForeArmTop, lElbX, 0, 0);
    placeChild(SEG.CHEST, SEG.R_UPPER_ARM, this._vecChestToRSh, this._vecUpperArmTop, rShX, 0, rShZ);
    placeChild(SEG.R_UPPER_ARM, SEG.R_FORE_ARM, this._vecUpperArmBot, this._vecForeArmTop, rElbX, 0, 0);

    // 5. Legs
    placeChild(SEG.PELVIS, SEG.L_THIGH, this._vecPelvisToLHip, this._vecThighTop, lHipX, 0, lHipZ);
    placeChild(SEG.L_THIGH, SEG.L_SHIN, this._vecThighBot, this._vecShinTop, lKneeX, 0, 0);
    placeChild(SEG.PELVIS, SEG.R_THIGH, this._vecPelvisToRHip, this._vecThighTop, rHipX, 0, rHipZ);
    placeChild(SEG.R_THIGH, SEG.R_SHIN, this._vecThighBot, this._vecShinTop, rKneeX, 0, 0);

    // 6. Ground-anchor vertically onto floorY so supporting feet/knees/hands stay planted on the ground
    let minContactY = Infinity;
    const probeMin = (idx: number, localPt: THREE.Vector3, radius: number) => {
      this._vWorkA.copy(localPt).applyQuaternion(this.getUpTargetQuat[idx]).add(this.getUpTargetPos[idx]);
      const y = this._vWorkA.y - radius;
      if (y < minContactY) minContactY = y;
    };

    probeMin(SEG.L_SHIN, this._ptFootAnkle, BONE_DIM.SOLE_HEIGHT);
    probeMin(SEG.R_SHIN, this._ptFootAnkle, BONE_DIM.SOLE_HEIGHT);
    probeMin(SEG.L_THIGH, this._vecThighBot, 0.064);
    probeMin(SEG.R_THIGH, this._vecThighBot, 0.064);
    if (clampedP < 0.62) {
      probeMin(SEG.L_FORE_ARM, this._ptHandEnd, 0.036);
      probeMin(SEG.R_FORE_ARM, this._ptHandEnd, 0.036);
      probeMin(SEG.L_UPPER_ARM, this._vecUpperArmBot, 0.048);
      probeMin(SEG.R_UPPER_ARM, this._vecUpperArmBot, 0.048);
    }
    if (clampedP < 0.45) {
      probeMin(SEG.PELVIS, this._ptZero, 0.115);
      probeMin(SEG.CHEST, this._ptChestBot, 0.132);
      probeMin(SEG.CHEST, this._ptChestTop, 0.138);
    }

    const floorY = this.sampleLocalGround(pelX, pelZ, this.getUpFloorY + 0.45, 0.35);
    const shiftY = floorY - minContactY;
    for (let i = 0; i < SEG_COUNT; i++) {
      this.getUpTargetPos[i].y += shiftY;
    }
  }

  private snapBodiesToIdleStand(cx: number, cz: number, yaw: number): void {
    const floorY = this.sampleLocalGround(cx, cz, this.bodies[SEG.PELVIS].pos.y + 0.5);
    this._q1.setFromAxisAngle(this._axisUp, yaw);
    const pelY = floorY + 0.94;

    const place = (idx: number, lx: number, ly: number, lz: number) => {
      const b = this.bodies[idx];
      this._v1.set(lx, ly, lz).applyQuaternion(this._q1);
      b.pos.set(cx + this._v1.x, pelY + this._v1.y, cz + this._v1.z);
      b.prevPos.copy(b.pos);
      b.quat.copy(this._q1);
      b.prevQuat.copy(this._q1);
      b.vel.set(0, 0, 0);
      b.angVel.set(0, 0, 0);
    };

    place(SEG.PELVIS, 0, 0, 0);
    place(SEG.CHEST, 0, BONE_DIM.PELVIS_CHEST + BONE_DIM.CHEST_COM_Y, 0);
    place(SEG.HEAD, 0, BONE_DIM.PELVIS_CHEST + BONE_DIM.CHEST_COM_Y + BONE_DIM.CHEST_TO_NECK_Y - BONE_DIM.HEAD_TO_NECK_Y, 0);
    place(SEG.L_UPPER_ARM, this.lShOffX, BONE_DIM.PELVIS_CHEST + this.lShOffY - BONE_DIM.UPPER_ARM * 0.5, 0);
    place(SEG.L_FORE_ARM, this.lShOffX, BONE_DIM.PELVIS_CHEST + this.lShOffY - BONE_DIM.UPPER_ARM - BONE_DIM.FORE_ARM * 0.5, 0);
    place(SEG.R_UPPER_ARM, this.rShOffX, BONE_DIM.PELVIS_CHEST + this.rShOffY - BONE_DIM.UPPER_ARM * 0.5, 0);
    place(SEG.R_FORE_ARM, this.rShOffX, BONE_DIM.PELVIS_CHEST + this.rShOffY - BONE_DIM.UPPER_ARM - BONE_DIM.FORE_ARM * 0.5, 0);
    place(SEG.L_THIGH, this.lHipOffX, this.lHipOffY - BONE_DIM.THIGH * 0.5, 0);
    place(SEG.L_SHIN, this.lHipOffX, this.lHipOffY - BONE_DIM.THIGH - BONE_DIM.SHIN * 0.5, 0);
    place(SEG.R_THIGH, this.rHipOffX, this.rHipOffY - BONE_DIM.THIGH * 0.5, 0);
    place(SEG.R_SHIN, this.rHipOffX, this.rHipOffY - BONE_DIM.THIGH - BONE_DIM.SHIN * 0.5, 0);
  }

  private applyJointTorqueToward(
    parentIdx: number,
    childIdx: number,
    targetLocalEulerX: number,
    targetLocalEulerY: number,
    targetLocalEulerZ: number,
    stiffness: number,
    damping: number,
    dt: number,
    maxTorque = 16
  ): void {
    const a = this.bodies[parentIdx];
    const b = this.bodies[childIdx];

    // Desired world quat = a.quat * targetLocalQuat
    this._euler.set(targetLocalEulerX, targetLocalEulerY, targetLocalEulerZ, 'XYZ');
    this._q1.setFromEuler(this._euler);
    this._q2.multiplyQuaternions(a.quat, this._q1);

    // Rotation from b.quat to targetWorld (_q2) = _q2 * inv(b.quat)
    this._qRel.copy(b.quat).invert();
    this._qRel.premultiply(this._q2);
    if (this._qRel.w < 0) {
      this._qRel.set(-this._qRel.x, -this._qRel.y, -this._qRel.z, -this._qRel.w);
    }

    const sinHalf = Math.hypot(this._qRel.x, this._qRel.y, this._qRel.z);
    if (sinHalf > 1e-4) {
      const ang = 2 * Math.atan2(sinHalf, THREE.MathUtils.clamp(this._qRel.w, -1, 1));
      const s = (ang * stiffness) / sinHalf;
      this._v1.set(this._qRel.x * s, this._qRel.y * s, this._qRel.z * s);
    } else {
      this._v1.set(0, 0, 0);
    }

    // Add relative angular velocity damping
    this._v1.x -= (b.angVel.x - a.angVel.x) * damping;
    this._v1.y -= (b.angVel.y - a.angVel.y) * damping;
    this._v1.z -= (b.angVel.z - a.angVel.z) * damping;

    const mag = this._v1.length();
    if (mag > maxTorque) {
      this._v1.multiplyScalar(maxTorque / mag);
    }

    const wSum = a.invInertia + b.invInertia;
    const impulseScale = dt / wSum;
    b.angVel.addScaledVector(this._v1, b.invInertia * impulseScale);
    a.angVel.addScaledVector(this._v1, -a.invInertia * impulseScale);
  }

  private applyViscousJointDamping(parentIdx: number, childIdx: number, damping: number, dt: number): void {
    const a = this.bodies[parentIdx];
    const b = this.bodies[childIdx];
    this._v1.subVectors(a.angVel, b.angVel);
    const fac = 1 - Math.exp(-damping * dt);
    const wSum = a.invInertia + b.invInertia;
    b.angVel.addScaledVector(this._v1, (b.invInertia / wSum) * fac);
    a.angVel.addScaledVector(this._v1, -(a.invInertia / wSum) * fac);
  }

  private applyForcesAndDamping(dt: number): void {
    const linAirDrag = Math.exp(-0.14 * dt);
    const angAirDrag = Math.exp(-0.95 * dt);

    for (let i = 0; i < SEG_COUNT; i++) {
      const b = this.bodies[i];
      b.vel.y -= GRAVITY * dt;
      b.vel.x *= linAirDrag;
      b.vel.z *= linAirDrag;
      b.angVel.multiplyScalar(angAirDrag);
    }

    // GTA 5 Euphoria viscoelastic joint tone: whippy/loose on impact shock, responsive during get-up/balance
    if (this.mode === 'ACTIVE_STAND') {
      const jd = 10.5;
      this.applyViscousJointDamping(SEG.PELVIS, SEG.CHEST, jd, dt);
      this.applyViscousJointDamping(SEG.CHEST, SEG.HEAD, jd * 0.9, dt);
      this.applyViscousJointDamping(SEG.CHEST, SEG.L_UPPER_ARM, jd * 0.72, dt);
      this.applyViscousJointDamping(SEG.L_UPPER_ARM, SEG.L_FORE_ARM, jd * 0.78, dt);
      this.applyViscousJointDamping(SEG.CHEST, SEG.R_UPPER_ARM, jd * 0.72, dt);
      this.applyViscousJointDamping(SEG.R_UPPER_ARM, SEG.R_FORE_ARM, jd * 0.78, dt);
      this.applyViscousJointDamping(SEG.PELVIS, SEG.L_THIGH, jd * 0.85, dt);
      this.applyViscousJointDamping(SEG.L_THIGH, SEG.L_SHIN, jd * 0.82, dt);
      this.applyViscousJointDamping(SEG.PELVIS, SEG.R_THIGH, jd * 0.85, dt);
      this.applyViscousJointDamping(SEG.R_THIGH, SEG.R_SHIN, jd * 0.82, dt);
    } else if (this.mode === 'GET_UP') {
      const jd = 3.2;
      this.applyViscousJointDamping(SEG.PELVIS, SEG.CHEST, jd, dt);
      this.applyViscousJointDamping(SEG.CHEST, SEG.HEAD, jd * 0.85, dt);
      this.applyViscousJointDamping(SEG.CHEST, SEG.L_UPPER_ARM, jd * 0.7, dt);
      this.applyViscousJointDamping(SEG.L_UPPER_ARM, SEG.L_FORE_ARM, jd * 0.75, dt);
      this.applyViscousJointDamping(SEG.CHEST, SEG.R_UPPER_ARM, jd * 0.7, dt);
      this.applyViscousJointDamping(SEG.R_UPPER_ARM, SEG.R_FORE_ARM, jd * 0.75, dt);
      this.applyViscousJointDamping(SEG.PELVIS, SEG.L_THIGH, jd * 0.8, dt);
      this.applyViscousJointDamping(SEG.L_THIGH, SEG.L_SHIN, jd * 0.75, dt);
      this.applyViscousJointDamping(SEG.PELVIS, SEG.R_THIGH, jd * 0.8, dt);
      this.applyViscousJointDamping(SEG.R_THIGH, SEG.R_SHIN, jd * 0.75, dt);
    } else {
      const stunned = this.impactStunTimer > 0;
      this.applyViscousJointDamping(SEG.PELVIS, SEG.CHEST, stunned ? 3.4 : 5.6, dt);
      this.applyViscousJointDamping(SEG.CHEST, SEG.HEAD, stunned ? 2.0 : 3.4, dt);
      this.applyViscousJointDamping(SEG.CHEST, SEG.L_UPPER_ARM, stunned ? 1.8 : 3.0, dt);
      this.applyViscousJointDamping(SEG.L_UPPER_ARM, SEG.L_FORE_ARM, stunned ? 1.6 : 2.8, dt);
      this.applyViscousJointDamping(SEG.CHEST, SEG.R_UPPER_ARM, stunned ? 1.8 : 3.0, dt);
      this.applyViscousJointDamping(SEG.R_UPPER_ARM, SEG.R_FORE_ARM, stunned ? 1.6 : 2.8, dt);
      this.applyViscousJointDamping(SEG.PELVIS, SEG.L_THIGH, stunned ? 3.0 : 4.4, dt);
      this.applyViscousJointDamping(SEG.L_THIGH, SEG.L_SHIN, stunned ? 1.9 : 3.0, dt);
      this.applyViscousJointDamping(SEG.PELVIS, SEG.R_THIGH, stunned ? 3.0 : 4.4, dt);
      this.applyViscousJointDamping(SEG.R_THIGH, SEG.R_SHIN, stunned ? 1.9 : 3.0, dt);
    }

    if (this.mode === 'LIMP') {
      if (!this.allowAutoGetUp) {
        return;
      }

      const pel = this.bodies[SEG.PELVIS];
      const floorY = this.sampleLocalGround(pel.pos.x, pel.pos.z, pel.pos.y + 0.35, 0.35);
      const clearance = pel.pos.y - floorY;
      const asym = Math.sin(this.flailSeed) >= 0 ? 1 : -1;

      if (this.impactStunTimer > 0) {
        // During wall-slump / initial collapse while still above ground, subtle GTA 5 catchFall arm reach
        if (!this.anyGroundTouched && clearance > 0.32 && clearance < 1.15 && this.limpTimer < 0.45) {
          this.applyJointTorqueToward(SEG.CHEST, SEG.L_UPPER_ARM, -0.82, 0, 0.52, 2.0, 0.35, dt, 4.0);
          this.applyJointTorqueToward(SEG.L_UPPER_ARM, SEG.L_FORE_ARM, -0.82, 0, 0, 1.7, 0.3, dt, 3.2);
          this.applyJointTorqueToward(SEG.CHEST, SEG.R_UPPER_ARM, -0.72, 0, -0.46, 2.0, 0.35, dt, 4.0);
          this.applyJointTorqueToward(SEG.R_UPPER_ARM, SEG.R_FORE_ARM, -0.74, 0, 0, 1.7, 0.3, dt, 3.2);
        }
        return;
      }

      if (!this.anyGroundTouched && clearance > 0.35) {
        // GTA 5 Euphoria: mid-air flailing -> ground-proximity catchFall / BraceForImpact
        const isFallingDown = this._comVel.y < -2.4;
        const braceBlend = isFallingDown
          ? THREE.MathUtils.smoothstep(clearance, 2.5, 0.72)
          : 0;
        const flailBlend = 1 - braceBlend;
        const headLow = this.bodies[SEG.HEAD].pos.y < pel.pos.y ? 1 : 0;

        const t = this.limpAirTime * 9.0 + this.flailSeed;
        const waveL = Math.sin(t);
        const waveR = Math.sin(t + Math.PI * 0.85);
        const legWave = Math.sin(t * 0.85 + 0.55);

        // Spine & head: slight arch & twist during flail -> chin-tuck & curl during impact brace
        this.applyJointTorqueToward(
          SEG.PELVIS,
          SEG.CHEST,
          0.38 * braceBlend - 0.14 * flailBlend,
          0.16 * waveL * flailBlend,
          0.08 * asym * flailBlend,
          2.2 + 2.6 * braceBlend,
          0.55,
          dt,
          6.8
        );
        this.applyJointTorqueToward(
          SEG.CHEST,
          SEG.HEAD,
          (0.64 + headLow * 0.15) * braceBlend - 0.14 * flailBlend,
          0.26 * waveL * flailBlend,
          0,
          2.0 + 2.8 * braceBlend,
          0.45,
          dt,
          5.8
        );

        // Arms: wide asymmetric windmilling -> hands-out catchFall or head-shield when inverted
        const armBraceX = headLow ? -1.42 : -1.06;
        const elbBraceX = headLow ? -1.72 : -0.92;
        this.applyJointTorqueToward(
          SEG.CHEST,
          SEG.L_UPPER_ARM,
          (-0.55 + waveL * 0.84) * flailBlend + armBraceX * braceBlend,
          0,
          (0.88 + waveL * 0.42) * flailBlend + 0.44 * braceBlend,
          2.4 + 2.5 * braceBlend,
          0.45,
          dt,
          6.8
        );
        this.applyJointTorqueToward(
          SEG.L_UPPER_ARM,
          SEG.L_FORE_ARM,
          (-0.65 - Math.max(0, waveL) * 0.58) * flailBlend + elbBraceX * braceBlend,
          0,
          0,
          2.1 + 2.4 * braceBlend,
          0.4,
          dt,
          5.8
        );
        this.applyJointTorqueToward(
          SEG.CHEST,
          SEG.R_UPPER_ARM,
          (-0.55 + waveR * 0.84) * flailBlend + (armBraceX + 0.08) * braceBlend,
          0,
          (-0.88 - waveR * 0.42) * flailBlend - 0.44 * braceBlend,
          2.4 + 2.5 * braceBlend,
          0.45,
          dt,
          6.8
        );
        this.applyJointTorqueToward(
          SEG.R_UPPER_ARM,
          SEG.R_FORE_ARM,
          (-0.65 - Math.max(0, waveR) * 0.58) * flailBlend + (elbBraceX + 0.1) * braceBlend,
          0,
          0,
          2.1 + 2.4 * braceBlend,
          0.4,
          dt,
          5.8
        );

        // Legs: bicycling air-kick -> bent knees ready to absorb landing
        this.applyJointTorqueToward(
          SEG.PELVIS,
          SEG.L_THIGH,
          (-0.44 + legWave * 0.58) * flailBlend + -0.74 * braceBlend,
          0,
          0.18,
          2.6 + 2.1 * braceBlend,
          0.55,
          dt,
          7.5
        );
        this.applyJointTorqueToward(
          SEG.L_THIGH,
          SEG.L_SHIN,
          (0.64 - legWave * 0.5) * flailBlend + 0.98 * braceBlend,
          0,
          0,
          2.4 + 2.1 * braceBlend,
          0.5,
          dt,
          6.8
        );
        this.applyJointTorqueToward(
          SEG.PELVIS,
          SEG.R_THIGH,
          (-0.44 - legWave * 0.58) * flailBlend + -0.68 * braceBlend,
          0,
          -0.18,
          2.6 + 2.1 * braceBlend,
          0.55,
          dt,
          7.5
        );
        this.applyJointTorqueToward(
          SEG.R_THIGH,
          SEG.R_SHIN,
          (0.64 + legWave * 0.5) * flailBlend + 0.90 * braceBlend,
          0,
          0,
          2.4 + 2.1 * braceBlend,
          0.5,
          dt,
          6.8
        );
      } else if (this.anyGroundTouched && this.postStunTimer > 0 && this.postStunTimer < 1.05) {
        // Post-impact GTA 5 Euphoria Writhe: subtle hurt curl & rib/head guard before rolling to stand
        const fade = 1 - this.postStunTimer / 1.05;
        const writheOsc = Math.sin(this.postStunTimer * 4.2);
        this.applyJointTorqueToward(
          SEG.PELVIS,
          SEG.CHEST,
          0.30 + writheOsc * 0.08,
          0.16 * asym,
          -0.06 * asym,
          2.5 * fade,
          0.5,
          dt,
          5.0
        );
        this.applyJointTorqueToward(
          SEG.CHEST,
          SEG.HEAD,
          0.36,
          -0.24 * asym + writheOsc * 0.1,
          0,
          2.1 * fade,
          0.4,
          dt,
          4.2
        );
        this.applyJointTorqueToward(SEG.CHEST, SEG.L_UPPER_ARM, -0.74, 0, 0.24, 1.9 * fade, 0.4, dt, 4.2);
        this.applyJointTorqueToward(SEG.L_UPPER_ARM, SEG.L_FORE_ARM, -1.28, 0, 0, 1.9 * fade, 0.4, dt, 3.8);
        this.applyJointTorqueToward(SEG.CHEST, SEG.R_UPPER_ARM, -0.48, 0, -0.38, 1.7 * fade, 0.4, dt, 3.8);
        this.applyJointTorqueToward(SEG.R_UPPER_ARM, SEG.R_FORE_ARM, -0.94, 0, 0, 1.7 * fade, 0.4, dt, 3.5);
        this.applyJointTorqueToward(SEG.PELVIS, SEG.L_THIGH, -0.54, 0, 0.10, 2.1 * fade, 0.5, dt, 4.8);
        this.applyJointTorqueToward(SEG.L_THIGH, SEG.L_SHIN, 0.86, 0, 0, 2.1 * fade, 0.5, dt, 4.8);
        this.applyJointTorqueToward(SEG.PELVIS, SEG.R_THIGH, -0.30, 0, -0.10, 1.7 * fade, 0.5, dt, 4.2);
      }
      return;
    }

    if (this.mode === 'ACTIVE_STAND') {
      const pel = this.bodies[SEG.PELVIS];
      const chest = this.bodies[SEG.CHEST];
      const floorY = this.sampleLocalGround(pel.pos.x, pel.pos.z, pel.pos.y - 0.82, 0.36, 0.14);
      const breathe = Math.sin(this.activeStandClock * 2.3) * 0.014;
      const targetPelY = floorY + 0.94 + breathe * 0.4;

      // Active Euphoria bodyBalance: soft anchor spring + dynamic stumbling recovery steps & arm windmilling
      const vyErr = 118 * (targetPelY - pel.pos.y) - 16.0 * pel.vel.y;
      pel.vel.y += THREE.MathUtils.clamp(vyErr, -34, 42) * dt;
      const vxErr = 11.5 * (this.standAnchorX - pel.pos.x) - 3.6 * pel.vel.x;
      const vzErr = 11.5 * (this.standAnchorZ - pel.pos.z) - 3.6 * pel.vel.z;
      pel.vel.x += THREE.MathUtils.clamp(vxErr, -24, 24) * dt;
      pel.vel.z += THREE.MathUtils.clamp(vzErr, -24, 24) * dt;

      // Project COM velocity onto facing frame for directional lean & recovery stepping
      const sinY = Math.sin(this.currentYaw);
      const cosY = Math.cos(this.currentYaw);
      const fwdDot = this._comVel.x * sinY + this._comVel.z * cosY;
      const leftDot = this._comVel.x * cosY - this._comVel.z * sinY;
      const stepIntensity = THREE.MathUtils.clamp(Math.hypot(fwdDot, leftDot) / 1.75, 0, 1);

      this._v2.set(0, 1, 0).applyQuaternion(chest.quat);
      const tiltAmt = THREE.MathUtils.clamp((0.97 - this._v2.y) * 3.6, 0, 1);
      const balanceEffort = Math.max(tiltAmt, stepIntensity, this.standStaggerTimer > 0 ? 0.35 : 0);

      this._q1.setFromAxisAngle(this._axisUp, this.currentYaw);
      // Lean chest slightly opposite velocity vector to counter fall
      const counterPitch = THREE.MathUtils.clamp(-fwdDot * 0.14, -0.32, 0.32);
      const counterRoll = THREE.MathUtils.clamp(leftDot * 0.14, -0.28, 0.28);
      this._euler.set(counterPitch, 0, counterRoll, 'XYZ');
      this._q2.setFromEuler(this._euler).premultiply(this._q1);

      this.orientBodyToQuat(pel, this._q1, 48, 8.6, dt);
      this.orientBodyToQuat(chest, this._q2, 62, 9.6, dt);

      const stepSin = Math.sin(this.balanceStepPhase) * balanceEffort;
      const stepDir = fwdDot >= -0.05 ? -1 : 1; // forward stumble reaches legs fwd (-X); back stumble steps back (+X)
      const latWidening = Math.abs(leftDot) * 0.16;

      this.applyJointTorqueToward(SEG.CHEST, SEG.HEAD, 0.05 + breathe - counterPitch * 0.6, 0, 0, 22, 3.8, dt, 10);
      this.applyJointTorqueToward(
        SEG.PELVIS,
        SEG.L_THIGH,
        -0.08 - tiltAmt * 0.22 + stepSin * 0.72 * stepDir,
        0,
        0.07 + latWidening,
        30,
        4.6,
        dt,
        16
      );
      this.applyJointTorqueToward(
        SEG.L_THIGH,
        SEG.L_SHIN,
        0.16 + tiltAmt * 0.42 + Math.max(0, stepSin) * 0.65,
        0,
        0,
        30,
        4.6,
        dt,
        16
      );
      this.applyJointTorqueToward(
        SEG.PELVIS,
        SEG.R_THIGH,
        -0.06 - tiltAmt * 0.18 - stepSin * 0.62 * stepDir,
        0,
        -0.07 - latWidening,
        30,
        4.6,
        dt,
        16
      );
      this.applyJointTorqueToward(
        SEG.R_THIGH,
        SEG.R_SHIN,
        0.14 + tiltAmt * 0.38 + Math.max(0, -stepSin) * 0.65,
        0,
        0,
        30,
        4.6,
        dt,
        16
      );

      // Arms relax at sides normally and windmill/flare out organically while catching balance
      this.applyJointTorqueToward(
        SEG.CHEST,
        SEG.L_UPPER_ARM,
        0.06 - balanceEffort * 0.85 - stepSin * 0.45,
        0,
        0.16 + balanceEffort * 0.82,
        15 + balanceEffort * 14,
        2.8,
        dt,
        11
      );
      this.applyJointTorqueToward(SEG.L_UPPER_ARM, SEG.L_FORE_ARM, -0.34 - balanceEffort * 0.56, 0, 0, 14, 2.8, dt, 9);
      this.applyJointTorqueToward(
        SEG.CHEST,
        SEG.R_UPPER_ARM,
        0.06 - balanceEffort * 0.8 + stepSin * 0.45,
        0,
        -0.16 - balanceEffort * 0.82,
        15 + balanceEffort * 14,
        2.8,
        dt,
        11
      );
      this.applyJointTorqueToward(SEG.R_UPPER_ARM, SEG.R_FORE_ARM, -0.34 - balanceEffort * 0.52, 0, 0, 14, 2.8, dt, 9);
      return;
    }

    // === GET_UP MODE (early physics muscle drive toward evaluated prone/supine target pose) ===
    const p = THREE.MathUtils.clamp(this.getUpTimer / this.getUpDuration, 0, 1);
    const muscleDrive = THREE.MathUtils.smoothstep(p, 0.02, 0.55);
    this.orientBodyToQuat(this.bodies[SEG.PELVIS], this.getUpTargetQuat[SEG.PELVIS], 85 * muscleDrive, 9.5, dt);
    this.orientBodyToQuat(this.bodies[SEG.CHEST], this.getUpTargetQuat[SEG.CHEST], 95 * muscleDrive, 10.5, dt);
    this.orientBodyToQuat(this.bodies[SEG.HEAD], this.getUpTargetQuat[SEG.HEAD], 48 * muscleDrive, 7.0, dt);
    this.orientBodyToQuat(this.bodies[SEG.L_THIGH], this.getUpTargetQuat[SEG.L_THIGH], 62 * muscleDrive, 7.5, dt);
    this.orientBodyToQuat(this.bodies[SEG.L_SHIN], this.getUpTargetQuat[SEG.L_SHIN], 55 * muscleDrive, 7.0, dt);
    this.orientBodyToQuat(this.bodies[SEG.R_THIGH], this.getUpTargetQuat[SEG.R_THIGH], 62 * muscleDrive, 7.5, dt);
    this.orientBodyToQuat(this.bodies[SEG.R_SHIN], this.getUpTargetQuat[SEG.R_SHIN], 55 * muscleDrive, 7.0, dt);
    this.orientBodyToQuat(this.bodies[SEG.L_UPPER_ARM], this.getUpTargetQuat[SEG.L_UPPER_ARM], 44 * muscleDrive, 6.0, dt);
    this.orientBodyToQuat(this.bodies[SEG.L_FORE_ARM], this.getUpTargetQuat[SEG.L_FORE_ARM], 40 * muscleDrive, 5.5, dt);
    this.orientBodyToQuat(this.bodies[SEG.R_UPPER_ARM], this.getUpTargetQuat[SEG.R_UPPER_ARM], 44 * muscleDrive, 6.0, dt);
    this.orientBodyToQuat(this.bodies[SEG.R_FORE_ARM], this.getUpTargetQuat[SEG.R_FORE_ARM], 40 * muscleDrive, 5.5, dt);
  }

  private orientBodyToQuat(
    b: RigidSegment,
    targetQ: THREE.Quaternion,
    k: number,
    c: number,
    dt: number
  ): void {
    this._qRel.copy(b.quat).invert();
    this._qRel.premultiply(targetQ);
    if (this._qRel.w < 0) this._qRel.set(-this._qRel.x, -this._qRel.y, -this._qRel.z, -this._qRel.w);
    const sH = Math.hypot(this._qRel.x, this._qRel.y, this._qRel.z);
    if (sH > 1e-4) {
      const ang = 2 * Math.atan2(sH, THREE.MathUtils.clamp(this._qRel.w, -1, 1));
      const sc = (ang * k) / sH;
      this._v1.set(
        this._qRel.x * sc - c * b.angVel.x,
        this._qRel.y * sc - c * b.angVel.y,
        this._qRel.z * sc - c * b.angVel.z
      );
    } else {
      this._v1.set(-c * b.angVel.x, -c * b.angVel.y, -c * b.angVel.z);
    }
    const m = this._v1.length();
    if (m > 42) this._v1.multiplyScalar(42 / m);
    b.angVel.addScaledVector(this._v1, dt);
  }

  private integratePredict(dt: number): void {
    for (let i = 0; i < SEG_COUNT; i++) {
      const b = this.bodies[i];
      b.preVel.copy(b.vel);
      b.prevPos.copy(b.pos);
      b.prevQuat.copy(b.quat);
      b.touchedGround = false;

      b.pos.addScaledVector(b.vel, dt);

      // Explicit quaternion integration: q += 0.5 * [angVel, 0] * q * dt
      const hdt = 0.5 * dt;
      this._qDelta.set(b.angVel.x * hdt, b.angVel.y * hdt, b.angVel.z * hdt, 0).multiply(b.quat);
      b.quat.x += this._qDelta.x;
      b.quat.y += this._qDelta.y;
      b.quat.z += this._qDelta.z;
      b.quat.w += this._qDelta.w;
      b.quat.normalize();
    }
  }

  private applyBodyDeltaQuat(b: RigidSegment, wx: number, wy: number, wz: number): void {
    // Clamp per-iteration rotation magnitude to guarantee unconditional stability
    const lenSq = wx * wx + wy * wy + wz * wz;
    if (lenSq < 1e-12) return;
    let scale = 0.5;
    if (lenSq > 0.0625) {
      // max 0.25 rad per iteration
      scale = (0.25 / Math.sqrt(lenSq)) * 0.5;
    }
    this._qDelta.set(wx * scale, wy * scale, wz * scale, 0).multiply(b.quat);
    b.quat.x += this._qDelta.x;
    b.quat.y += this._qDelta.y;
    b.quat.z += this._qDelta.z;
    b.quat.w += this._qDelta.w;
    b.quat.normalize();
  }

  private solveBallJoint(
    idxA: number,
    localA: THREE.Vector3,
    idxB: number,
    localB: THREE.Vector3
  ): void {
    const a = this.bodies[idxA];
    const b = this.bodies[idxB];

    this._rA.copy(localA).applyQuaternion(a.quat);
    this._rB.copy(localB).applyQuaternion(b.quat);
    this._pA.copy(a.pos).add(this._rA);
    this._pB.copy(b.pos).add(this._rB);

    this._dp.subVectors(this._pB, this._pA);
    const dist = this._dp.length();
    if (dist < 1e-6) return;

    this._dp.divideScalar(dist); // n = (pB - pA) / dist
    this._cA.crossVectors(this._rA, this._dp);
    this._cB.crossVectors(this._rB, this._dp);

    const wA = a.invMass + this._cA.lengthSq() * a.invInertia;
    const wB = b.invMass + this._cB.lengthSq() * b.invInertia;
    const wSum = wA + wB;
    if (wSum <= 1e-8) return;

    const corr = dist / wSum;

    a.pos.addScaledVector(this._dp, corr * a.invMass);
    b.pos.addScaledVector(this._dp, -corr * b.invMass);

    const aI = corr * a.invInertia;
    const bI = -corr * b.invInertia;
    this.applyBodyDeltaQuat(a, this._cA.x * aI, this._cA.y * aI, this._cA.z * aI);
    this.applyBodyDeltaQuat(b, this._cB.x * bI, this._cB.y * bI, this._cB.z * bI);
  }

  private applyAngularPairCorrection(
    a: RigidSegment,
    b: RigidSegment,
    wx: number,
    wy: number,
    wz: number,
    relax: number
  ): void {
    const wSum = a.invInertia + b.invInertia;
    if (wSum <= 1e-8) return;
    const fB = (b.invInertia / wSum) * relax;
    const fA = (-a.invInertia / wSum) * relax;
    this.applyBodyDeltaQuat(b, wx * fB, wy * fB, wz * fB);
    this.applyBodyDeltaQuat(a, wx * fA, wy * fA, wz * fA);
  }

  private solveHingeJoint(
    idxA: number,
    idxB: number,
    minAngle: number,
    maxAngle: number
  ): void {
    const a = this.bodies[idxA];
    const b = this.bodies[idxB];

    // 1. Align hinge local +X axes (eliminates sideways twist/wobble at knees and elbows)
    this._aX.copy(this._axisX).applyQuaternion(a.quat);
    this._bX.copy(this._axisX).applyQuaternion(b.quat);
    this._dTheta.crossVectors(this._bX, this._aX);
    this.applyAngularPairCorrection(a, b, this._dTheta.x, this._dTheta.y, this._dTheta.z, 0.72);

    // 2. Clamp 1-DOF flexion angle around hinge axis +X
    this._aX.copy(this._axisX).applyQuaternion(a.quat);
    this._aDown.copy(this._axisDown).applyQuaternion(a.quat);
    this._bDown.copy(this._axisDown).applyQuaternion(b.quat);

    // Project bDown perpendicular to aX
    this._bDown.addScaledVector(this._aX, -this._bDown.dot(this._aX));
    if (this._bDown.lengthSq() < 1e-6) return;
    this._bDown.normalize();

    this._v1.crossVectors(this._aDown, this._bDown);
    const phi = Math.atan2(this._v1.dot(this._aX), this._aDown.dot(this._bDown));
    if (phi < minAngle || phi > maxAngle) {
      const target = THREE.MathUtils.clamp(phi, minAngle, maxAngle);
      const err = target - phi;
      this.applyAngularPairCorrection(a, b, this._aX.x * err, this._aX.y * err, this._aX.z * err, 0.85);
    }
  }

  private solveConeTwistJoint(
    idxA: number,
    idxB: number,
    boneAxis: THREE.Vector3,
    maxFrontRad: number,
    maxBackRad: number,
    maxOutRad: number,
    maxInRad: number,
    sideSign: number, // +1 for left limbs, -1 for right limbs, 0 for centered spine/neck
    minTwist: number,
    maxTwist: number
  ): void {
    const a = this.bodies[idxA];
    const b = this.bodies[idxB];

    // qRel = inv(a.quat) * b.quat
    this._qRel.copy(a.quat).invert().multiply(b.quat);
    if (this._qRel.w < 0) {
      this._qRel.set(-this._qRel.x, -this._qRel.y, -this._qRel.z, -this._qRel.w);
    }

    // 1. Directional asymmetric swing cone in parent A local space
    this._v1.copy(boneAxis).applyQuaternion(this._qRel); // current child axis in A local frame
    const fwdDot = this._v1.z;
    const leftDot = this._v1.x;
    const alongDot = this._v1.dot(boneAxis);

    const maxSinFront = Math.sin(maxFrontRad);
    const maxSinBack = Math.sin(maxBackRad);
    const minLeft = sideSign > 0 ? -Math.sin(maxInRad) : sideSign < 0 ? -Math.sin(maxOutRad) : -Math.sin(maxOutRad);
    const maxLeft = sideSign > 0 ? Math.sin(maxOutRad) : sideSign < 0 ? Math.sin(maxInRad) : Math.sin(maxOutRad);

    let clampedFwd = THREE.MathUtils.clamp(fwdDot, -maxSinBack, maxSinFront);
    let clampedLeft = THREE.MathUtils.clamp(leftDot, minLeft, maxLeft);

    const latSq = clampedFwd * clampedFwd + clampedLeft * clampedLeft;
    const maxAngle = Math.max(maxFrontRad, maxBackRad, maxOutRad, maxInRad);
    const minAlong = Math.cos(maxAngle);

    if (latSq > 0.99 || alongDot < minAlong) {
      const maxLat = Math.sqrt(Math.max(0.001, 1 - minAlong * minAlong));
      if (latSq > maxLat * maxLat) {
        const s = maxLat / Math.sqrt(latSq);
        clampedFwd *= s;
        clampedLeft *= s;
      }
    }

    const clampedAlongMag = Math.sqrt(Math.max(0, 1 - clampedFwd * clampedFwd - clampedLeft * clampedLeft));
    const signedAlong =
      alongDot < minAlong
        ? minAlong
        : alongDot >= 0
        ? clampedAlongMag
        : Math.max(minAlong, -clampedAlongMag);

    this._v2
      .set(clampedLeft, boneAxis.y >= 0 ? signedAlong : -signedAlong, clampedFwd)
      .normalize();

    if (this._v1.distanceToSquared(this._v2) > 1e-5) {
      this._v3.crossVectors(this._v1, this._v2);
      const sinA = this._v3.length();
      if (sinA > 1e-5) {
        const ang = Math.atan2(sinA, THREE.MathUtils.clamp(this._v1.dot(this._v2), -1, 1));
        this._v3.multiplyScalar(ang / sinA).applyQuaternion(a.quat);
        this.applyAngularPairCorrection(a, b, this._v3.x, this._v3.y, this._v3.z, 0.72);
      }
    }

    // 2. Twist limit around boneAxis
    this._qRel.copy(a.quat).invert().multiply(b.quat);
    if (this._qRel.w < 0) {
      this._qRel.set(-this._qRel.x, -this._qRel.y, -this._qRel.z, -this._qRel.w);
    }
    const proj =
      this._qRel.x * boneAxis.x + this._qRel.y * boneAxis.y + this._qRel.z * boneAxis.z;
    this._qTwist.set(boneAxis.x * proj, boneAxis.y * proj, boneAxis.z * proj, this._qRel.w);
    const tLen = this._qTwist.length();
    if (tLen > 1e-5) {
      this._qTwist.normalize();
      const tProj =
        this._qTwist.x * boneAxis.x + this._qTwist.y * boneAxis.y + this._qTwist.z * boneAxis.z;
      const twist = 2 * Math.atan2(tProj, THREE.MathUtils.clamp(this._qTwist.w, -1, 1));
      if (twist < minTwist || twist > maxTwist) {
        const target = THREE.MathUtils.clamp(twist, minTwist, maxTwist);
        const err = target - twist;
        this._v4.copy(boneAxis).applyQuaternion(b.quat).multiplyScalar(err);
        this.applyAngularPairCorrection(a, b, this._v4.x, this._v4.y, this._v4.z, 0.72);
      }
    }
  }

  private solveSelfCollisions(): void {
    // Only lightweight limb-vs-limb & wrist-vs-chest clearances that never fight spinal/hip rods
    const pushApart = (idxA: number, locA: THREE.Vector3, idxB: number, locB: THREE.Vector3, minDist: number) => {
      const a = this.bodies[idxA];
      const b = this.bodies[idxB];
      this._rA.copy(locA).applyQuaternion(a.quat);
      this._rB.copy(locB).applyQuaternion(b.quat);
      this._pA.copy(a.pos).add(this._rA);
      this._pB.copy(b.pos).add(this._rB);
      this._dp.subVectors(this._pB, this._pA);
      const d = this._dp.length();
      if (d < minDist && d > 1e-5) {
        const pen = minDist - d;
        this._dp.divideScalar(d);
        this._cA.crossVectors(this._rA, this._dp);
        this._cB.crossVectors(this._rB, this._dp);
        const wA = a.invMass + this._cA.lengthSq() * a.invInertia;
        const wB = b.invMass + this._cB.lengthSq() * b.invInertia;
        const corr = (pen * 0.55) / (wA + wB);
        a.pos.addScaledVector(this._dp, -corr * a.invMass);
        b.pos.addScaledVector(this._dp, corr * b.invMass);
      }
    };

    pushApart(SEG.L_THIGH, this._ptZero, SEG.R_THIGH, this._ptZero, 0.16);
    pushApart(SEG.L_SHIN, this._ptFootAnkle, SEG.R_SHIN, this._ptFootAnkle, 0.14);

    // Keep forearms, hands, elbows, and upper arms from clipping into the chest and pelvis
    pushApart(SEG.CHEST, this._ptZero, SEG.L_FORE_ARM, this._ptHandEnd, 0.21);
    pushApart(SEG.CHEST, this._ptZero, SEG.R_FORE_ARM, this._ptHandEnd, 0.21);
    pushApart(SEG.CHEST, this._ptZero, SEG.L_FORE_ARM, this._ptZero, 0.21);
    pushApart(SEG.CHEST, this._ptZero, SEG.R_FORE_ARM, this._ptZero, 0.21);
    pushApart(SEG.CHEST, this._ptChestTop, SEG.L_FORE_ARM, this._ptHandEnd, 0.19);
    pushApart(SEG.CHEST, this._ptChestTop, SEG.R_FORE_ARM, this._ptHandEnd, 0.19);
    pushApart(SEG.CHEST, this._ptChestBot, SEG.L_FORE_ARM, this._ptZero, 0.20);
    pushApart(SEG.CHEST, this._ptChestBot, SEG.R_FORE_ARM, this._ptZero, 0.20);
    pushApart(SEG.CHEST, this._ptChestBot, SEG.L_UPPER_ARM, this._vecUpperArmBot, 0.19);
    pushApart(SEG.CHEST, this._ptChestBot, SEG.R_UPPER_ARM, this._vecUpperArmBot, 0.19);
    pushApart(SEG.PELVIS, this._ptZero, SEG.L_FORE_ARM, this._ptHandEnd, 0.20);
    pushApart(SEG.PELVIS, this._ptZero, SEG.R_FORE_ARM, this._ptHandEnd, 0.20);
    pushApart(SEG.PELVIS, this._ptZero, SEG.L_FORE_ARM, this._ptZero, 0.19);
    pushApart(SEG.PELVIS, this._ptZero, SEG.R_FORE_ARM, this._ptZero, 0.19);
  }

  private applyWorldPushToPoint(
    b: RigidSegment,
    r: THREE.Vector3,
    nx: number,
    ny: number,
    nz: number,
    pen: number
  ): void {
    // Generalized inverse mass along normal n = (nx, ny, nz)
    const cx = r.y * nz - r.z * ny;
    const cy = r.z * nx - r.x * nz;
    const cz = r.x * ny - r.y * nx;
    const w = b.invMass + (cx * cx + cy * cy + cz * cz) * b.invInertia;
    if (w <= 1e-8) return;

    const corr = pen / w;
    b.pos.x += nx * corr * b.invMass;
    b.pos.y += ny * corr * b.invMass;
    b.pos.z += nz * corr * b.invMass;

    const iScale = corr * b.invInertia * 0.72;
    this.applyBodyDeltaQuat(b, cx * iScale, cy * iScale, cz * iScale);
  }

  private solveProbeWorldContact(
    b: RigidSegment,
    localPt: THREE.Vector3,
    rad: number,
    recordImpact = true
  ): void {
    this._rA.copy(localPt).applyQuaternion(b.quat);
    const wx = b.pos.x + this._rA.x;
    const wy = b.pos.y + this._rA.y;
    const wz = b.pos.z + this._rA.z;

    // 1. Floor contact (tight step-up prevents mid-air snapping; ACTIVE_STAND shins allow 0.30m stair climbs)
    const prevProbeY = b.prevPos.y + this._rA.y;
    const isStandFoot =
      this.mode === 'ACTIVE_STAND' &&
      (b === this.bodies[SEG.L_SHIN] || b === this.bodies[SEG.R_SHIN]);
    const floorY = this.sampleLocalGround(
      wx,
      wz,
      Math.max(wy, prevProbeY),
      isStandFoot ? 0.30 : 0.08,
      isStandFoot ? 0.08 : 0.03
    );
    if (wy - rad < floorY) {
      const pen = floorY + rad - wy;
      b.touchedGround = true;

      if (recordImpact && this.mode === 'LIMP') {
        const downSpd = Math.max(-b.preVel.y, -this._comVel.y);
        if (downSpd > this.impactPeakSpeed) {
          this.impactPeakSpeed = downSpd;
        }
      }

      this.applyWorldPushToPoint(b, this._rA, 0, 1, 0, pen);
    }

    // 2. Nearby box walls/obstacles
    for (let i = 0; i < this.nearbyColliders.length; i++) {
      const box = this.nearbyColliders[i];
      if (wy + rad <= box.minY || wy - rad >= box.maxY) continue;
      if (wy - rad >= box.maxY - 0.045) continue;
      if (isStandFoot && box.maxY <= this.lastGroundCheckY + 0.32) continue;

      const cx = THREE.MathUtils.clamp(wx, box.minX, box.maxX);
      const cz = THREE.MathUtils.clamp(wz, box.minZ, box.maxZ);
      const dx = wx - cx;
      const dz = wz - cz;
      const dSq = dx * dx + dz * dz;
      if (dSq < rad * rad) {
        let nx = 0;
        let nz = 0;
        let pen = 0;
        if (dSq > 1e-8) {
          const d = Math.sqrt(dSq);
          nx = dx / d;
          nz = dz / d;
          pen = rad - d;
        } else {
          const penL = Math.abs(wx - box.minX);
          const penR = Math.abs(box.maxX - wx);
          const penF = Math.abs(wz - box.minZ);
          const penB = Math.abs(box.maxZ - wz);
          const m = Math.min(penL, penR, penF, penB);
          if (m === penL) nx = -1;
          else if (m === penR) nx = 1;
          else if (m === penF) nz = -1;
          else nz = 1;
          pen = rad + m;
        }

        if (recordImpact && this.mode === 'LIMP') {
          const inwardSpd = -(b.preVel.x * nx + b.preVel.z * nz);
          if (inwardSpd > 5.2 && inwardSpd > this.impactPeakSpeed) {
            this.impactPeakSpeed = inwardSpd;
          }
        }

        this.applyWorldPushToPoint(b, this._rA, nx, 0, nz, pen);
      }
    }

    // 2b. Swinging door contacts (ragdolls & active standing ragdolls push & collide with doors)
    for (let i = 0; i < this.doors.length; i++) {
      const door = this.doors[i];
      if (wy + rad <= door.baseY || wy - rad >= door.baseY + door.height) continue;

      const c = Math.cos(door.angle);
      const s = Math.sin(door.angle);
      const leafX = door.closedDirX * c + door.closedDirZ * s;
      const leafZ = -door.closedDirX * s + door.closedDirZ * c;
      const normX = leafZ;
      const normZ = -leafX;

      const relX = wx - door.hingeX;
      const relZ = wz - door.hingeZ;
      const proj = relX * leafX + relZ * leafZ;
      const rProj = THREE.MathUtils.clamp(proj, 0, door.width);
      const closestX = door.hingeX + leafX * rProj;
      const closestZ = door.hingeZ + leafZ * rProj;
      const dx = wx - closestX;
      const dz = wz - closestZ;
      const dist = Math.hypot(dx, dz);
      const minDist = rad + door.thickness * 0.5;

      if (dist < minDist) {
        const sideSign = relX * normX + relZ * normZ >= 0 ? 1 : -1;
        const nx = dist > 1e-5 ? dx / dist : normX * sideSign;
        const nz = dist > 1e-5 ? dz / dist : normZ * sideSign;
        const pen = minDist - dist;
        const pushAlongNorm = -(nx * normX + nz * normZ);
        const leverage = Math.max(0.28, rProj);
        const doorVelIntoBody = door.angularVel * rProj * (nx * normX + nz * normZ);

        let swung = false;
        if (rProj > 0.12 && Math.abs(pushAlongNorm) > 0.2) {
          const prevAngle = door.angle;
          const massFactor = THREE.MathUtils.clamp(0.065 / Math.max(0.02, b.invMass), 0.18, 1.0);
          const swingStep = (pushAlongNorm * pen * 0.72 * massFactor) / leverage;
          door.angle = THREE.MathUtils.clamp(prevAngle + swingStep, door.minAngle, door.maxAngle);
          door.pivot.rotation.y = door.angle;
          swung = Math.abs(door.angle - prevAngle) > 1e-5;

          const inwardSpeed = -(b.preVel.x * nx + b.preVel.z * nz);
          if (inwardSpeed > 0.1) {
            const targetAngVel = (pushAlongNorm * inwardSpeed * 0.95 * massFactor) / leverage;
            if (pushAlongNorm > 0) {
              door.angularVel = Math.max(door.angularVel, targetAngVel);
            } else {
              door.angularVel = Math.min(door.angularVel, targetAngVel);
            }
          }
        }

        if (doorVelIntoBody > 1.8) {
          b.vel.x += nx * doorVelIntoBody * 0.55;
          b.vel.z += nz * doorVelIntoBody * 0.55;
          if (this.mode === 'GET_UP' && doorVelIntoBody > 2.4) {
            this.interruptGetUp(nx * doorVelIntoBody * 1.4, 0.2, nz * doorVelIntoBody * 1.4, doorVelIntoBody * 1.1);
          }
        }

        const c2 = Math.cos(door.angle);
        const s2 = Math.sin(door.angle);
        const leafX2 = door.closedDirX * c2 + door.closedDirZ * s2;
        const leafZ2 = -door.closedDirX * s2 + door.closedDirZ * c2;
        const normX2 = leafZ2;
        const normZ2 = -leafX2;
        const relX2 = wx - door.hingeX;
        const relZ2 = wz - door.hingeZ;
        const r2 = THREE.MathUtils.clamp(relX2 * leafX2 + relZ2 * leafZ2, 0, door.width);
        const cx2 = door.hingeX + leafX2 * r2;
        const cz2 = door.hingeZ + leafZ2 * r2;
        const dx2 = wx - cx2;
        const dz2 = wz - cz2;
        const dist2 = Math.hypot(dx2, dz2);
        if (dist2 < minDist) {
          const sideSign2 = relX2 * normX2 + relZ2 * normZ2 >= 0 ? 1 : -1;
          const nx2 = dist2 > 1e-5 ? dx2 / dist2 : normX2 * sideSign2;
          const nz2 = dist2 > 1e-5 ? dz2 / dist2 : normZ2 * sideSign2;
          const remPen = minDist - dist2;
          this.applyWorldPushToPoint(b, this._rA, nx2, 0, nz2, swung ? remPen * 0.85 : remPen);
        }
      }
    }

    // 3. Arena perimeter bounds (matches world.ts perimeter walls at ±48, inner face ±47.4)
    if (wx < -47.35 + rad) {
      this.applyWorldPushToPoint(b, this._rA, 1, 0, 0, -47.35 + rad - wx);
    } else if (wx > 47.35 - rad) {
      this.applyWorldPushToPoint(b, this._rA, -1, 0, 0, wx - (47.35 - rad));
    }
    if (wz < -47.35 + rad) {
      this.applyWorldPushToPoint(b, this._rA, 0, 0, 1, -47.35 + rad - wz);
    } else if (wz > 47.35 - rad) {
      this.applyWorldPushToPoint(b, this._rA, 0, 0, -1, wz - (47.35 - rad));
    }
  }

  private resolveSweeperGeometryContacts(): void {
    if (this.sweepers.length === 0) return;
    for (let sIdx = 0; sIdx < this.sweepers.length; sIdx++) {
      const sw = this.sweepers[sIdx];
      const armDirX = Math.cos(sw.angle);
      const armDirZ = -Math.sin(sw.angle);
      const armY = sw.baseY + sw.armHeight;

      for (let i = 0; i < SEG_COUNT; i++) {
        const b = this.bodies[i];
        const segVert = b.radius + 0.04;
        if (Math.abs(b.pos.y - armY) > sw.armRadius + segVert) continue;

        const relX = b.pos.x - sw.x;
        const relZ = b.pos.z - sw.z;
        const proj = THREE.MathUtils.clamp(relX * armDirX + relZ * armDirZ, -0.70, sw.armLength);
        const cx = sw.x + armDirX * proj;
        const cz = sw.z + armDirZ * proj;
        const barRad = proj < -0.25 ? 0.20 : proj < 0 ? 0.14 : sw.armRadius;
        const dx = b.pos.x - cx;
        const dy = b.pos.y - armY;
        const dz = b.pos.z - cz;
        const dist = Math.hypot(dx, dy, dz);
        const minD = b.radius + barRad;
        if (dist < minD) {
          const tanSign = sw.angularSpeed >= 0 ? 1 : -1;
          const tanX = -Math.sin(sw.angle) * tanSign * (proj >= 0 ? 1 : -1);
          const tanZ = -Math.cos(sw.angle) * tanSign * (proj >= 0 ? 1 : -1);
          const nx = dist > 1e-4 ? dx / dist : tanX;
          const ny = dist > 1e-4 ? dy / dist : 0;
          const nz = dist > 1e-4 ? dz / dist : tanZ;
          const pen = minD - dist;
          b.pos.x += nx * pen;
          b.pos.y += ny * pen;
          b.pos.z += nz * pen;
        }
      }
    }
  }

  private applySweeperImpulses(): void {
    if (this.sweepers.length === 0) return;
    for (let sIdx = 0; sIdx < this.sweepers.length; sIdx++) {
      const sw = this.sweepers[sIdx];
      const armDirX = Math.cos(sw.angle);
      const armDirZ = -Math.sin(sw.angle);
      const armY = sw.baseY + sw.armHeight;
      let hitCount = 0;
      let avgVelX = 0;
      let avgVelZ = 0;
      let maxTipSpd = 0;

      for (let i = 0; i < SEG_COUNT; i++) {
        const b = this.bodies[i];
        const barRad = sw.armRadius + 0.03;
        if (Math.abs(b.pos.y - armY) > barRad + b.radius + 0.05) continue;
        const relX = b.pos.x - sw.x;
        const relZ = b.pos.z - sw.z;
        const proj = THREE.MathUtils.clamp(relX * armDirX + relZ * armDirZ, -0.70, sw.armLength);
        if (Math.abs(proj) < sw.postRadius * 0.7) continue;
        const cx = sw.x + armDirX * proj;
        const cz = sw.z + armDirZ * proj;
        const dist = Math.hypot(b.pos.x - cx, b.pos.y - armY, b.pos.z - cz);
        if (dist < b.radius + barRad) {
          const dirSign = proj >= 0 ? 1 : -1;
          const tanSign = (sw.angularSpeed >= 0 ? 1 : -1) * dirSign;
          const tanX = -Math.sin(sw.angle) * tanSign;
          const tanZ = -Math.cos(sw.angle) * tanSign;
          const tipSpd = Math.abs(sw.angularSpeed * proj);
          const intoArm = b.vel.x * tanX + b.vel.z * tanZ;
          if (intoArm < tipSpd * 0.92) {
            const kick = tipSpd * 1.05 - intoArm;
            b.vel.x += tanX * kick * 0.65;
            b.vel.z += tanZ * kick * 0.65;
            b.vel.y += Math.min(1.4, tipSpd * 0.16);
            b.angVel.x += tanZ * tipSpd * 1.1;
            b.angVel.z -= tanX * tipSpd * 1.1;
            hitCount++;
            avgVelX += tanX * tipSpd;
            avgVelZ += tanZ * tipSpd;
            if (tipSpd > maxTipSpd) maxTipSpd = tipSpd;
          }
        }
      }

      if (hitCount > 0 && maxTipSpd > 1.2) {
        this.limpSettleTimer = 0;
        if (this.sweeperHitCooldown <= 0) {
          this.sweeperHitCooldown = 0.35;
          const ax = avgVelX / hitCount;
          const az = avgVelZ / hitCount;
          if (this.mode === 'GET_UP') {
            this.interruptGetUp(ax, 0.55, az, Math.max(2.6, maxTipSpd));
          } else if (this.mode === 'ACTIVE_STAND' && maxTipSpd >= 2.2) {
            this.standBalanceDeficit = Math.min(1.5, this.standBalanceDeficit + 0.85);
            this.applyStandingImpulse(ax, 0.4, az, maxTipSpd * 1.45, false, undefined, 'STOMACH');
          }
        }
      }
    }
  }

  private solveAllWorldContacts(): void {
    // Pelvis (COM + hips)
    const pel = this.bodies[SEG.PELVIS];
    this.solveProbeWorldContact(pel, this._ptZero, 0.115, true);
    this.solveProbeWorldContact(pel, this._vecPelvisToLHip, 0.088, true);
    this.solveProbeWorldContact(pel, this._vecPelvisToRHip, 0.088, true);

    // Chest (center + lower/upper/shoulders)
    const ch = this.bodies[SEG.CHEST];
    this.solveProbeWorldContact(ch, this._ptZero, 0.135, true);
    this.solveProbeWorldContact(ch, this._ptChestBot, 0.132, true);
    this.solveProbeWorldContact(ch, this._ptChestTop, 0.138, true);
    this.solveProbeWorldContact(ch, this._vecChestToLSh, 0.078, true);
    this.solveProbeWorldContact(ch, this._vecChestToRSh, 0.078, true);

    // Head (skull center + crown + chin)
    const hd = this.bodies[SEG.HEAD];
    this.solveProbeWorldContact(hd, this._ptZero, 0.115, true);
    this.solveProbeWorldContact(hd, this._ptHeadCrown, 0.095, true);
    this.solveProbeWorldContact(hd, this._ptHeadChin, 0.078, true);

    // Arms (midpoints + elbows + hands)
    this.solveProbeWorldContact(this.bodies[SEG.L_UPPER_ARM], this._ptZero, 0.052, true);
    this.solveProbeWorldContact(this.bodies[SEG.L_UPPER_ARM], this._vecUpperArmBot, 0.048, true);
    this.solveProbeWorldContact(this.bodies[SEG.L_FORE_ARM], this._ptZero, 0.044, true);
    this.solveProbeWorldContact(this.bodies[SEG.L_FORE_ARM], this._ptHandEnd, 0.036, true);
    this.solveProbeWorldContact(this.bodies[SEG.R_UPPER_ARM], this._ptZero, 0.052, true);
    this.solveProbeWorldContact(this.bodies[SEG.R_UPPER_ARM], this._vecUpperArmBot, 0.048, true);
    this.solveProbeWorldContact(this.bodies[SEG.R_FORE_ARM], this._ptZero, 0.044, true);
    this.solveProbeWorldContact(this.bodies[SEG.R_FORE_ARM], this._ptHandEnd, 0.036, true);

    // Legs (midpoints + knees + ankles + toes)
    this.solveProbeWorldContact(this.bodies[SEG.L_THIGH], this._ptZero, 0.072, true);
    this.solveProbeWorldContact(this.bodies[SEG.L_THIGH], this._vecThighBot, 0.064, true);
    this.solveProbeWorldContact(this.bodies[SEG.L_SHIN], this._ptZero, 0.058, true);
    this.solveProbeWorldContact(this.bodies[SEG.L_SHIN], this._ptFootAnkle, 0.068, true);
    this.solveProbeWorldContact(this.bodies[SEG.L_SHIN], this._ptFootToe, 0.044, true);
    this.solveProbeWorldContact(this.bodies[SEG.R_THIGH], this._ptZero, 0.072, true);
    this.solveProbeWorldContact(this.bodies[SEG.R_THIGH], this._vecThighBot, 0.064, true);
    this.solveProbeWorldContact(this.bodies[SEG.R_SHIN], this._ptZero, 0.058, true);
    this.solveProbeWorldContact(this.bodies[SEG.R_SHIN], this._ptFootAnkle, 0.068, true);
    this.solveProbeWorldContact(this.bodies[SEG.R_SHIN], this._ptFootToe, 0.044, true);

    this.resolveSweeperGeometryContacts();
  }

  private solveXPBDConstraints(): void {
    const iterations = 5;
    for (let it = 0; it < iterations; it++) {
      // 1. Exact ball-and-socket pivot constraints
      this.solveBallJoint(SEG.PELVIS, this._vecPelvisToLumbar, SEG.CHEST, this._vecChestToLumbar);
      this.solveBallJoint(SEG.CHEST, this._vecChestToNeck, SEG.HEAD, this._vecHeadToNeck);
      this.solveBallJoint(SEG.CHEST, this._vecChestToLSh, SEG.L_UPPER_ARM, this._vecUpperArmTop);
      this.solveBallJoint(SEG.L_UPPER_ARM, this._vecUpperArmBot, SEG.L_FORE_ARM, this._vecForeArmTop);
      this.solveBallJoint(SEG.CHEST, this._vecChestToRSh, SEG.R_UPPER_ARM, this._vecUpperArmTop);
      this.solveBallJoint(SEG.R_UPPER_ARM, this._vecUpperArmBot, SEG.R_FORE_ARM, this._vecForeArmTop);
      this.solveBallJoint(SEG.PELVIS, this._vecPelvisToLHip, SEG.L_THIGH, this._vecThighTop);
      this.solveBallJoint(SEG.L_THIGH, this._vecThighBot, SEG.L_SHIN, this._vecShinTop);
      this.solveBallJoint(SEG.PELVIS, this._vecPelvisToRHip, SEG.R_THIGH, this._vecThighTop);
      this.solveBallJoint(SEG.R_THIGH, this._vecThighBot, SEG.R_SHIN, this._vecShinTop);

      // 2. Anatomical angular joint limits
      this.solveConeTwistJoint(SEG.PELVIS, SEG.CHEST, this._axisUp, 0.72, 0.42, 0.5, 0.5, 0, -0.45, 0.45);
      this.solveConeTwistJoint(SEG.CHEST, SEG.HEAD, this._axisUp, 0.76, 0.58, 0.62, 0.62, 0, -0.72, 0.72);
      this.solveConeTwistJoint(SEG.CHEST, SEG.L_UPPER_ARM, this._axisDown, 1.85, 1.05, 2.05, 0.9, 1, -1.05, 1.05);
      this.solveConeTwistJoint(SEG.CHEST, SEG.R_UPPER_ARM, this._axisDown, 1.85, 1.05, 2.05, 0.9, -1, -1.05, 1.05);
      this.solveConeTwistJoint(SEG.PELVIS, SEG.L_THIGH, this._axisDown, 1.9, 0.48, 0.88, 0.3, 1, -0.45, 0.45);
      this.solveConeTwistJoint(SEG.PELVIS, SEG.R_THIGH, this._axisDown, 1.9, 0.48, 0.88, 0.3, -1, -0.45, 0.45);

      // 1-DOF Elbow & Knee hinges (never hyperextend backward!)
      this.solveHingeJoint(SEG.L_UPPER_ARM, SEG.L_FORE_ARM, -2.35, -0.05);
      this.solveHingeJoint(SEG.R_UPPER_ARM, SEG.R_FORE_ARM, -2.35, -0.05);
      this.solveHingeJoint(SEG.L_THIGH, SEG.L_SHIN, 0.05, 2.42);
      this.solveHingeJoint(SEG.R_THIGH, SEG.R_SHIN, 0.05, 2.42);

      // 3. Minimal clean limb clearances
      this.solveSelfCollisions();

      // 4. Rigid-body floor & obstacle contacts
      this.solveAllWorldContacts();
    }

    // Final pivot & world-contact clamp so zero floor penetration or gap appears
    this.solveBallJoint(SEG.PELVIS, this._vecPelvisToLumbar, SEG.CHEST, this._vecChestToLumbar);
    this.solveBallJoint(SEG.CHEST, this._vecChestToNeck, SEG.HEAD, this._vecHeadToNeck);
    this.solveBallJoint(SEG.CHEST, this._vecChestToLSh, SEG.L_UPPER_ARM, this._vecUpperArmTop);
    this.solveBallJoint(SEG.L_UPPER_ARM, this._vecUpperArmBot, SEG.L_FORE_ARM, this._vecForeArmTop);
    this.solveBallJoint(SEG.CHEST, this._vecChestToRSh, SEG.R_UPPER_ARM, this._vecUpperArmTop);
    this.solveBallJoint(SEG.R_UPPER_ARM, this._vecUpperArmBot, SEG.R_FORE_ARM, this._vecForeArmTop);
    this.solveBallJoint(SEG.PELVIS, this._vecPelvisToLHip, SEG.L_THIGH, this._vecThighTop);
    this.solveBallJoint(SEG.L_THIGH, this._vecThighBot, SEG.L_SHIN, this._vecShinTop);
    this.solveBallJoint(SEG.PELVIS, this._vecPelvisToRHip, SEG.R_THIGH, this._vecThighTop);
    this.solveBallJoint(SEG.R_THIGH, this._vecThighBot, SEG.R_SHIN, this._vecShinTop);
    this.solveAllWorldContacts();
  }

  private commitVelocities(dt: number): void {
    const invDt = 1 / dt;
    const twoInvDt = 2 / dt;

    for (let i = 0; i < SEG_COUNT; i++) {
      const b = this.bodies[i];
      b.vel.subVectors(b.pos, b.prevPos).multiplyScalar(invDt);

      // angVel = (2 / dt) * (quat * prevQuat^-1).xyz
      this._q1.copy(b.prevQuat).invert();
      this._q2.multiplyQuaternions(b.quat, this._q1);
      if (this._q2.w < 0) {
        b.angVel.set(-this._q2.x * twoInvDt, -this._q2.y * twoInvDt, -this._q2.z * twoInvDt);
      } else {
        b.angVel.set(this._q2.x * twoInvDt, this._q2.y * twoInvDt, this._q2.z * twoInvDt);
      }

      if (
        !Number.isFinite(b.vel.x) ||
        !Number.isFinite(b.vel.y) ||
        !Number.isFinite(b.vel.z) ||
        !Number.isFinite(b.angVel.x) ||
        !Number.isFinite(b.angVel.y) ||
        !Number.isFinite(b.angVel.z)
      ) {
        b.pos.copy(b.prevPos);
        b.quat.copy(b.prevQuat);
        b.vel.set(0, 0, 0);
        b.angVel.set(0, 0, 0);
        continue;
      }

      if (b.touchedGround) {
        // GTA 5 velocity-dependent ground friction: fast impacts slide & tumble before Coulomb friction settles
        const maxBounce =
          this.mode === 'LIMP' && b.preVel.y < -4.2
            ? Math.min(0.42, -b.preVel.y * 0.044)
            : 0.02;
        if (b.vel.y > maxBounce) {
          b.vel.y = maxBounce;
        }
        const hSpd = Math.hypot(b.vel.x, b.vel.z);
        const slideT = THREE.MathUtils.clamp((hSpd - 0.8) / 3.5, 0, 1);
        const dragLin = Math.exp(-THREE.MathUtils.lerp(8.8, 3.4, slideT) * dt);
        const dragAng = Math.exp(-THREE.MathUtils.lerp(9.6, 3.8, slideT) * dt);
        b.vel.x *= dragLin;
        b.vel.z *= dragLin;
        b.angVel.multiplyScalar(dragAng);

        // Sleep settle threshold eliminates micro-jitter on floor
        if (b.vel.lengthSq() < 0.045 && b.angVel.lengthSq() < 0.25) {
          b.vel.multiplyScalar(0.62);
          b.angVel.multiplyScalar(0.62);
        }
      } else {
        const maxUp = Math.max(b.preVel.y + 0.8, 1.5);
        if (b.vel.y > maxUp) {
          b.vel.y = maxUp;
        }
      }

      const sp = b.vel.length();
      if (sp > MAX_LIN_SPEED) {
        b.vel.multiplyScalar(MAX_LIN_SPEED / sp);
      }
      const asp = b.angVel.length();
      if (asp > MAX_ANG_SPEED) {
        b.angVel.multiplyScalar(MAX_ANG_SPEED / asp);
      }
    }
  }

  public syncBonesToRig(): void {
    const j = this.joints;
    const pel = this.bodies[SEG.PELVIS];
    const chest = this.bodies[SEG.CHEST];
    const head = this.bodies[SEG.HEAD];

    // Pelvis drives world root directly (root/rollPivot are identity)
    j.pelvis.position.copy(pel.pos);
    j.pelvis.quaternion.copy(pel.quat);

    // Split pelvic->chest orientation cleanly across spine (42%) and chest (58%)
    this._q1.copy(pel.quat).invert().multiply(chest.quat);
    if (this._q1.w < 0) this._q1.set(-this._q1.x, -this._q1.y, -this._q1.z, -this._q1.w);
    j.spine.quaternion.slerpQuaternions(this._qId, this._q1, 0.42);
    j.chest.quaternion.slerpQuaternions(this._qId, this._q1, 0.58);

    // Split chest->head orientation cleanly across neck (45%) and head (55%)
    this._q1.copy(chest.quat).invert().multiply(head.quat);
    if (this._q1.w < 0) this._q1.set(-this._q1.x, -this._q1.y, -this._q1.z, -this._q1.w);
    j.neck.quaternion.slerpQuaternions(this._qId, this._q1, 0.45);
    j.head.quaternion.slerpQuaternions(this._qId, this._q1, 0.55);

    // Arms
    const lUA = this.bodies[SEG.L_UPPER_ARM];
    const lFA = this.bodies[SEG.L_FORE_ARM];
    j.leftShoulder.quaternion.copy(chest.quat).invert().multiply(lUA.quat);
    j.leftElbow.quaternion.copy(lUA.quat).invert().multiply(lFA.quat);
    j.leftHand.quaternion.identity();

    const rUA = this.bodies[SEG.R_UPPER_ARM];
    const rFA = this.bodies[SEG.R_FORE_ARM];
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
      this._v1.copy(this._ptFootAnkle).applyQuaternion(shin.quat).add(shin.pos);
      this._qStepA.setFromAxisAngle(this._axisX, anklePitch).premultiply(shin.quat);
      this._v2.set(0, -0.055, 0.165).applyQuaternion(this._qStepA).add(this._v1);
      const toeFloor = this.sampleLocalGround(this._v2.x, this._v2.z, this._v1.y + 0.35);
      if (this._v2.y < toeFloor + 0.015) {
        anklePitch -= THREE.MathUtils.clamp((toeFloor + 0.015 - this._v2.y) / 0.16, 0, 0.92);
      }
      footBone.quaternion.setFromAxisAngle(this._axisX, anklePitch);
    };

    syncLeg(j.leftHip, j.leftKnee, j.leftFoot, this.bodies[SEG.L_THIGH], this.bodies[SEG.L_SHIN]);
    syncLeg(j.rightHip, j.rightKnee, j.rightFoot, this.bodies[SEG.R_THIGH], this.bodies[SEG.R_SHIN]);

    const shadowFloor = this.sampleLocalGround(pel.pos.x, pel.pos.z, pel.pos.y + 0.4);
    j.contactShadow.position.set(pel.pos.x, shadowFloor + 0.015, pel.pos.z);
    const heightAlpha = THREE.MathUtils.clamp(1 - (pel.pos.y - shadowFloor - 0.85) * 0.45, 0.22, 0.62);
    (j.contactShadow.material as THREE.MeshBasicMaterial).opacity = heightAlpha;
  }

  public static resolvePairCollisions(a: ActiveHumanoidRagdoll, b: ActiveHumanoidRagdoll): void {
    if (a.mode === 'CALM' || b.mode === 'CALM') return;
    const comAx = a._comPos.x;
    const comAy = a._comPos.y;
    const comAz = a._comPos.z;
    const comBx = b._comPos.x;
    const comBy = b._comPos.y;
    const comBz = b._comPos.z;
    const comDistSq = (comAx - comBx) ** 2 + (comAy - comBy) ** 2 + (comAz - comBz) ** 2;
    if (comDistSq > 2.4 * 2.4) return;

    let hadContact = false;
    let maxImpact = 0;
    let impDirX = 0;
    let impDirY = 0;
    let impDirZ = 0;
    let hitTargetA = false;
    let hitTargetB = false;

    for (let i = 0; i < SEG_COUNT; i++) {
      const segA = a.bodies[i];
      for (let j = 0; j < SEG_COUNT; j++) {
        const segB = b.bodies[j];
        const minD = segA.radius + segB.radius;
        const dx = segB.pos.x - segA.pos.x;
        const dy = segB.pos.y - segA.pos.y;
        const dz = segB.pos.z - segA.pos.z;
        const dSq = dx * dx + dy * dy + dz * dz;
        if (dSq >= minD * minD || dSq < 1e-9) continue;

        const d = Math.sqrt(dSq);
        const nx = dx / d;
        const ny = dy / d;
        const nz = dz / d;
        const pen = minD - d;
        hadContact = true;

        const wSum = segA.invMass + segB.invMass;
        const shareA = segA.invMass / wSum;
        const shareB = segB.invMass / wSum;

        // If one ragdoll is ACTIVE_STAND and other is LIMP/GET_UP, still exchange genuine position & impulse
        segA.pos.x -= nx * pen * shareA;
        segA.pos.y -= ny * pen * shareA;
        segA.pos.z -= nz * pen * shareA;
        segB.pos.x += nx * pen * shareB;
        segB.pos.y += ny * pen * shareB;
        segB.pos.z += nz * pen * shareB;

        const relVx = segB.vel.x - segA.vel.x;
        const relVy = segB.vel.y - segA.vel.y;
        const relVz = segB.vel.z - segA.vel.z;
        const vn = relVx * nx + relVy * ny + relVz * nz;
        if (vn < 0) {
          const restitution = 0.16;
          const jImp = (-(1 + restitution) * vn) / wSum;
          segA.vel.x -= nx * jImp * segA.invMass;
          segA.vel.y -= ny * jImp * segA.invMass;
          segA.vel.z -= nz * jImp * segA.invMass;
          segB.vel.x += nx * jImp * segB.invMass;
          segB.vel.y += ny * jImp * segB.invMass;
          segB.vel.z += nz * jImp * segB.invMass;

          const impactSpeed = -vn;
          if (impactSpeed > maxImpact) {
            maxImpact = impactSpeed;
            impDirX = nx * impactSpeed;
            impDirY = ny * impactSpeed;
            impDirZ = nz * impactSpeed;
            hitTargetA = true;
            hitTargetB = true;
          }
          if (impactSpeed > 0.35) {
            a.limpSettleTimer = 0;
            b.limpSettleTimer = 0;
          }
        }
      }
    }

    if (maxImpact > 2.4) {
      if (hitTargetA && a.mode === 'GET_UP') {
        a.interruptGetUp(-impDirX, -impDirY, -impDirZ, maxImpact);
      }
      if (hitTargetB && b.mode === 'GET_UP') {
        b.interruptGetUp(impDirX, impDirY, impDirZ, maxImpact);
      }
    }

    if (hadContact) {
      a.syncBonesToRig();
      b.syncBonesToRig();
    }
  }
}

export interface PlayerRagdollState {
  active: boolean;
  onGround: boolean;
  airTime: number;
  recoverTimer: number;
  recoverDuration: number;
  impactSpeed: number;
  startY: number;
  dirX: number;
  dirZ: number;
  damageArmed: boolean;
  lastImpactFloorY: number;
  airborneSinceImpactTime: number;
  peakDownSpeed: number;
}

export interface PlayerRagdollStepCallbacks {
  getFloorHeightUnder: (x: number, z: number, currentY: number) => { y: number; surface: SurfaceType };
  onFallDamage: (impactSpeed: number, surface: SurfaceType) => void;
  onFloorImpact: (x: number, floorY: number, z: number, slapScale: number) => void;
  onRecovered: (pelvisX: number, floorY: number, pelvisZ: number, recoveredYaw: number) => void;
}

export type PlayerRagdollStepResult = 'ACTIVE' | 'RECOVERED';

/**
 * Unified Ragdoll Engine service accessed by gameplay controllers and world entities.
 * Creates/manages ActiveHumanoidRagdoll instances and drives player fall/get-up state.
 */
export class RagdollEngine {
  private readonly instances = new Set<ActiveHumanoidRagdoll>();
  private readonly pelvisTmp = new THREE.Vector3();

  public readonly playerState: PlayerRagdollState = {
    active: false,
    onGround: false,
    airTime: 0,
    recoverTimer: 0,
    recoverDuration: RAGDOLL_RECOVER_DURATION,
    impactSpeed: 0,
    startY: 0,
    dirX: 1,
    dirZ: 0,
    damageArmed: false,
    lastImpactFloorY: 0,
    airborneSinceImpactTime: 0,
    peakDownSpeed: 0,
  };

  public createHumanoidRagdoll(
    joints: PlayerJoints,
    spawnX: number,
    spawnZ: number,
    spawnYaw: number,
    sampleGround: GroundHeightSampler,
    colliders: WorldBoxCollider[],
    options?: ActiveRagdollOptions
  ): ActiveHumanoidRagdoll {
    const ragdoll = new ActiveHumanoidRagdoll(
      joints,
      spawnX,
      spawnZ,
      spawnYaw,
      sampleGround,
      colliders,
      options
    );
    this.instances.add(ragdoll);
    return ragdoll;
  }

  public unregisterHumanoidRagdoll(ragdoll: ActiveHumanoidRagdoll): void {
    this.instances.delete(ragdoll);
  }

  public resolveAllInterRagdollCollisions(): void {
    const list = Array.from(this.instances);
    for (let i = 0; i < list.length; i++) {
      const a = list[i];
      if (a.mode === 'CALM') continue;
      for (let j = i + 1; j < list.length; j++) {
        const b = list[j];
        if (b.mode === 'CALM') continue;
        ActiveHumanoidRagdoll.resolvePairCollisions(a, b);
      }
    }
  }

  public resetPlayerState(playerRagdoll?: ActiveHumanoidRagdoll): void {
    if (playerRagdoll) {
      playerRagdoll.reset();
      playerRagdoll.restoreProceduralRigFrame();
    }
    this.playerState.active = false;
    this.playerState.onGround = false;
    this.playerState.airTime = 0;
    this.playerState.recoverTimer = 0;
    this.playerState.recoverDuration = RAGDOLL_RECOVER_DURATION;
    this.playerState.impactSpeed = 0;
    this.playerState.startY = 0;
    this.playerState.damageArmed = false;
    this.playerState.lastImpactFloorY = 0;
    this.playerState.airborneSinceImpactTime = 0;
    this.playerState.peakDownSpeed = 0;
  }

  public startPlayerFall(
    playerRagdoll: ActiveHumanoidRagdoll,
    joints: PlayerJoints,
    pos: THREE.Vector3,
    currentRotation: number,
    dirX: number,
    dirZ: number,
    fallVelX: number,
    fallVelY: number,
    fallVelZ: number,
    wasted: boolean,
    damageAlreadyApplied: boolean,
    wallSlam = false
  ): void {
    const len = Math.hypot(dirX, dirZ);
    const nx = len > 1e-4 ? dirX / len : Math.sin(currentRotation);
    const nz = len > 1e-4 ? dirZ / len : Math.cos(currentRotation);

    this.playerState.dirX = nx;
    this.playerState.dirZ = nz;
    this.playerState.active = true;
    this.playerState.onGround = false;
    this.playerState.airTime = 0.35;
    this.playerState.recoverTimer = 0;
    this.playerState.recoverDuration = RAGDOLL_RECOVER_DURATION;
    this.playerState.impactSpeed = 0;
    this.playerState.startY = pos.y;
    // If damage/wall-bang was already applied at entry, lock until body drops onto a genuinely lower floor
    this.playerState.damageArmed = !damageAlreadyApplied;
    this.playerState.lastImpactFloorY = pos.y;
    this.playerState.airborneSinceImpactTime = damageAlreadyApplied ? 0 : 0.35;
    this.playerState.peakDownSpeed = damageAlreadyApplied ? 0 : Math.max(0, -fallVelY);

    joints.root.position.set(pos.x, pos.y, pos.z);
    joints.root.rotation.y = currentRotation;
    playerRagdoll.enterLimpFromLiveRig(
      fallVelX,
      fallVelY,
      fallVelZ,
      nx,
      nz,
      currentRotation,
      !wasted,
      wallSlam
    );
  }

  public stepPlayerFall(
    playerRagdoll: ActiveHumanoidRagdoll,
    dt: number,
    pos: THREE.Vector3,
    vel: THREE.Vector3,
    rotationRef: { currentRotation: number; surface: SurfaceType; grounded: boolean },
    dummies: FightingDummy[],
    wasted: boolean,
    callbacks: PlayerRagdollStepCallbacks
  ): PlayerRagdollStepResult {
    playerRagdoll.allowAutoGetUp = !wasted;

    for (const dummy of dummies) {
      if (dummy.health <= 0 && !dummy.getActiveRagdoll?.()) continue;
      // Non-ragdoll dummies (wooden post or procedural human dummy stance) collide as solid cylinders with all 11 ragdoll segments;
      // active ragdoll dummies collide via true 11-segment rigid-body collisions in resolveAllInterRagdollCollisions().
      const dummyRag = dummy.getActiveRagdoll?.();
      if (dummyRag && dummyRag.mode !== 'CALM') {
        continue;
      }
      playerRagdoll.resolveCylinderObstacle(
        dummy.x,
        dummy.z,
        dummy.radius,
        dummy.baseY,
        dummy.baseY + dummy.height
      );
    }

    playerRagdoll.step(dt);
    playerRagdoll.getPelvisPosition(this.pelvisTmp);
    playerRagdoll.getCenterOfMassVelocity(vel);

    const ragFloor = callbacks.getFloorHeightUnder(
      this.pelvisTmp.x,
      this.pelvisTmp.z,
      this.pelvisTmp.y + 0.35
    );
    rotationRef.surface = ragFloor.surface;
    const pelClearance = this.pelvisTmp.y - ragFloor.y;
    const ragIsAirborne = !playerRagdoll.isGrounded() && pelClearance > 0.65;

    if (this.playerState.damageArmed) {
      if (!playerRagdoll.isGrounded() || vel.y < -2.0) {
        this.playerState.peakDownSpeed = Math.max(this.playerState.peakDownSpeed, -vel.y);
      }
    } else if (ragIsAirborne && this.pelvisTmp.y < this.playerState.lastImpactFloorY - 0.85) {
      // Only re-arm fall damage after tumbling off an elevated surface into a lower freefall
      this.playerState.airborneSinceImpactTime += dt;
      this.playerState.peakDownSpeed = Math.max(this.playerState.peakDownSpeed, -vel.y);
      if (this.playerState.airborneSinceImpactTime >= 0.25 && this.playerState.peakDownSpeed > 8.0) {
        this.playerState.damageArmed = true;
      }
    } else if (!ragIsAirborne) {
      this.playerState.airborneSinceImpactTime = 0;
      this.playerState.peakDownSpeed = 0;
    }

    const peakSlap = playerRagdoll.consumeImpactPeakSpeed();
    if (peakSlap > 4.2) {
      const totalImpactSpeed = Math.max(peakSlap, this.playerState.peakDownSpeed);
      if (this.playerState.damageArmed) {
        callbacks.onFallDamage(totalImpactSpeed, ragFloor.surface);
        this.playerState.damageArmed = false;
        this.playerState.lastImpactFloorY = ragFloor.y;
        this.playerState.airborneSinceImpactTime = 0;
        this.playerState.peakDownSpeed = 0;
      }
      if (!this.playerState.onGround || totalImpactSpeed > 7.5) {
        const slapScale = THREE.MathUtils.clamp((totalImpactSpeed - 2.0) / 7.5, 0.55, 1.35);
        callbacks.onFloorImpact(this.pelvisTmp.x, ragFloor.y, this.pelvisTmp.z, slapScale);
      }
    }

    this.playerState.onGround =
      playerRagdoll.isGrounded() &&
      (playerRagdoll.mode === 'GET_UP' || pelClearance < 0.56);
    rotationRef.grounded = this.playerState.onGround;

    // Track pelvis smoothly without jarring camera height snaps
    const targetAnchorY = Math.max(
      ragFloor.y,
      this.pelvisTmp.y - (playerRagdoll.mode === 'GET_UP' ? 0.88 : 0.28)
    );
    pos.x = this.pelvisTmp.x;
    pos.z = this.pelvisTmp.z;
    pos.y = THREE.MathUtils.damp(pos.y, targetAnchorY, 14, dt);

    if (playerRagdoll.mode === 'GET_UP') {
      const yawDiff = shortestAngleDiffRad(rotationRef.currentRotation, playerRagdoll.getCurrentYaw());
      rotationRef.currentRotation = normalizeAngleRad(
        rotationRef.currentRotation + yawDiff * Math.min(1, 10 * dt)
      );
    }

    if (!this.playerState.onGround) {
      this.playerState.airTime += dt;
    } else if (!wasted && playerRagdoll.hasFinishedRecovery()) {
      this.playerState.active = false;
      this.playerState.onGround = false;
      const recoveredYaw = normalizeAngleRad(playerRagdoll.getCurrentYaw());
      playerRagdoll.restoreProceduralRigFrame(true);
      callbacks.onRecovered(this.pelvisTmp.x, ragFloor.y, this.pelvisTmp.z, recoveredYaw);
      return 'RECOVERED';
    }

    return 'ACTIVE';
  }
}
