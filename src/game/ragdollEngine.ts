import * as THREE from 'three';
import { PlayerJoints } from './playerModel';
import { FightingDummy, PunchStrikeType, SurfaceType, WorldBoxCollider } from './types';
import { HUMANOID_BONE_SPEC } from './locomotion/spec';

export type GroundHeightSampler = (x: number, z: number, refY: number) => number;
export type BaseGroundHeightSampler = (x: number, z: number) => number;
export type ActiveRagdollMode = 'CALM' | 'REACTION' | 'LIMP' | 'GET_UP';

export const RAGDOLL_RECOVER_DURATION = 1.95;

export interface ActiveRagdollOptions {
  startCalm?: boolean;
  autoCalmWhenSettled?: boolean;
  autoGetUp?: boolean;
  syncRootToWorldZero?: boolean;
  baseGroundSampler?: BaseGroundHeightSampler;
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

const GRAVITY = 21.5;
const MAX_LIN_SPEED = 13.5;
const MAX_ANG_SPEED = 6.8;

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
  private getUpTimer = 0;
  private readonly getUpDuration = 1.05;
  private getUpFinishedFlag = false;
  private currentYaw: number;
  private impactPeakSpeed = 0;
  private lastGroundCheckY = 0.022;

  // Pre-allocated zero-GC scratch math
  private readonly _v1 = new THREE.Vector3();
  private readonly _v2 = new THREE.Vector3();
  private readonly _v3 = new THREE.Vector3();
  private readonly _v4 = new THREE.Vector3();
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
    }

    this.refreshDynamicOffsetsFromRig();
    this.mode = options?.startCalm === false ? 'LIMP' : 'CALM';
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
    this.mode = 'CALM';
    this.limpTimer = 0;
    this.limpSettleTimer = 0;
    this.limpAirTime = 0;
    this.anyGroundTouched = false;
    this.impactStunTimer = 0;
    this.getUpTimer = 0;
    this.getUpFinishedFlag = false;
    this.impactPeakSpeed = 0;
    this.currentYaw = this.spawnYaw;
    for (let i = 0; i < SEG_COUNT; i++) {
      this.bodies[i].vel.set(0, 0, 0);
      this.bodies[i].angVel.set(0, 0, 0);
      this.bodies[i].quat.identity();
      this.bodies[i].prevQuat.identity();
      this.bodies[i].touchedGround = false;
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
    allowAutoGetUp: boolean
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

    const baseVx = THREE.MathUtils.clamp(fallVelX, -6.5, 6.5);
    const baseVy = THREE.MathUtils.clamp(fallVelY, -18.0, 2.0);
    const baseVz = THREE.MathUtils.clamp(fallVelZ, -6.5, 6.5);

    for (let i = 0; i < SEG_COUNT; i++) {
      const b = this.bodies[i];
      b.vel.set(baseVx, baseVy, baseVz);
      b.preVel.copy(b.vel);
      b.angVel.set(0, 0, 0);
      b.touchedGround = false;
    }

    // Controlled natural GTA collapse torque (forward/sideways stumble fold, NOT wild spin)
    const pelFloor = this.sampleGround(
      this.bodies[SEG.PELVIS].pos.x,
      this.bodies[SEG.PELVIS].pos.z,
      this.bodies[SEG.PELVIS].pos.y + 0.5
    );
    const nearFloor = this.bodies[SEG.PELVIS].pos.y - pelFloor < 1.25;
    const pitchAxisX = sideX; // right-hand rule around +left (+side) pitches forward toward (dx, dz)!
    const pitchAxisZ = sideZ;

    if (nearFloor) {
      // Floor-impact stumble fold: buckle knees forward and pitch torso cleanly onto side/chest
      this.bodies[SEG.PELVIS].vel.y = Math.max(-2.6, baseVy * 0.25);
      this.bodies[SEG.CHEST].vel.x += dx * 1.15 + sideX * 0.32;
      this.bodies[SEG.CHEST].vel.z += dz * 1.15 + sideZ * 0.32;
      this.bodies[SEG.HEAD].vel.x += dx * 1.35 + sideX * 0.42;
      this.bodies[SEG.HEAD].vel.z += dz * 1.35 + sideZ * 0.42;
      this.bodies[SEG.CHEST].angVel.set(pitchAxisX * 2.2, 0.35, pitchAxisZ * 2.2);
      this.bodies[SEG.L_THIGH].angVel.set(-pitchAxisX * 2.6, 0, -pitchAxisZ * 2.6);
      this.bodies[SEG.R_THIGH].angVel.set(-pitchAxisX * 2.2, 0, -pitchAxisZ * 2.2);
      this.bodies[SEG.L_SHIN].angVel.set(pitchAxisX * 3.4, 0, pitchAxisZ * 3.4);
      this.bodies[SEG.R_SHIN].angVel.set(pitchAxisX * 3.0, 0, pitchAxisZ * 3.0);
    } else {
      // Mid-air freefall entry: subtle forward pitch & gentle limb tuck (no spinning helicopter!)
      this.bodies[SEG.PELVIS].angVel.set(pitchAxisX * 0.85, 0.25, pitchAxisZ * 0.85);
      this.bodies[SEG.CHEST].angVel.set(pitchAxisX * 1.15, 0.25, pitchAxisZ * 1.15);
      this.bodies[SEG.L_UPPER_ARM].angVel.set(-pitchAxisX * 1.6, 0, -pitchAxisZ * 1.6);
      this.bodies[SEG.R_UPPER_ARM].angVel.set(-pitchAxisX * 1.4, 0, -pitchAxisZ * 1.4);
    }

    this.mode = 'LIMP';
    this.allowAutoGetUp = allowAutoGetUp;
    this.limpTimer = 0;
    this.limpSettleTimer = 0;
    this.limpAirTime = 0;
    this.anyGroundTouched = nearFloor;
    this.impactStunTimer = nearFloor ? 0.35 : 0;
    this.getUpTimer = 0;
    this.getUpFinishedFlag = false;
    this.impactPeakSpeed = 0;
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
    yaw: number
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
    // Right-hand pitch axis: angVel = (+dz, 0, -dx) tips +Y directly toward (+dx, 0, +dz)
    const tipAxisX = dz;
    const tipAxisZ = -dx;
    const pwr = THREE.MathUtils.clamp(strength / 4.8, 0.65, 1.35);

    const isUppercut = strikeType === 'RIGHT_UPPERCUT' || strikeType === 'LEFT_UPPERCUT';
    const isOverhand = strikeType === 'RIGHT_OVERHAND' || strikeType === 'LEFT_OVERHAND';
    const isBodyHook = strikeType === 'RIGHT_BODY_HOOK' || strikeType === 'LEFT_BODY_HOOK' || !isHigh;
    const isRightStrike =
      strikeType === 'RIGHT_CROSS' ||
      strikeType === 'RIGHT_HOOK' ||
      strikeType === 'RIGHT_BODY_HOOK' ||
      strikeType === 'RIGHT_OVERHAND' ||
      strikeType === 'RIGHT_UPPERCUT' ||
      strikeType === 'RIGHT_ELBOW';
    const sideSign = isRightStrike ? 1 : -1;

    for (let i = 0; i < SEG_COUNT; i++) {
      const b = this.bodies[i];
      b.vel.set(dx * 0.72 * pwr, -0.35, dz * 0.72 * pwr);
      b.preVel.copy(b.vel);
      b.angVel.set(0, 0, 0);
      b.touchedGround = false;
    }

    const pelFloor = this.sampleGround(
      this.bodies[SEG.PELVIS].pos.x,
      this.bodies[SEG.PELVIS].pos.z,
      this.bodies[SEG.PELVIS].pos.y + 0.5
    );

    if (isBodyHook) {
      // Heavy body-shot fold: hips drop, ribs fold forward before collapsing down
      this.bodies[SEG.PELVIS].vel.set(dx * 0.65 * pwr, -1.45, dz * 0.65 * pwr);
      this.bodies[SEG.CHEST].vel.set(dx * 1.15 * pwr, -0.65, dz * 1.15 * pwr);
      this.bodies[SEG.CHEST].angVel.set(-tipAxisX * 2.1 * pwr, sideSign * 1.6, -tipAxisZ * 2.1 * pwr);
      this.bodies[SEG.HEAD].angVel.set(-tipAxisX * 2.4 * pwr, sideSign * 1.4, -tipAxisZ * 2.4 * pwr);
    } else if (isUppercut) {
      // Chin-rock uppercut KO: head whips upward/backward, knees fold underneath
      this.bodies[SEG.PELVIS].vel.set(dx * 0.85 * pwr, -0.85, dz * 0.85 * pwr);
      this.bodies[SEG.CHEST].vel.set(dx * 1.55 * pwr, 0.55, dz * 1.55 * pwr);
      this.bodies[SEG.HEAD].vel.set(dx * 2.15 * pwr, 1.35 + Math.max(0, impWorldY * 0.08), dz * 2.15 * pwr);
      this.bodies[SEG.CHEST].angVel.set(tipAxisX * 2.5 * pwr, sideSign * 1.2, tipAxisZ * 2.5 * pwr);
      this.bodies[SEG.HEAD].angVel.set(tipAxisX * 4.4 * pwr, sideSign * 1.6, tipAxisZ * 4.4 * pwr);
    } else if (isOverhand) {
      // Heavy overhand crash: head snaps down-and-sideways, knees buckle fast
      this.bodies[SEG.PELVIS].vel.set(dx * 0.95 * pwr, -1.3, dz * 0.95 * pwr);
      this.bodies[SEG.CHEST].vel.set(dx * 1.65 * pwr, -0.95, dz * 1.65 * pwr);
      this.bodies[SEG.HEAD].vel.set(dx * 2.1 * pwr, -1.35, dz * 2.1 * pwr);
      this.bodies[SEG.CHEST].angVel.set(tipAxisX * 2.2 * pwr, sideSign * 2.1, tipAxisZ * 2.2 * pwr);
      this.bodies[SEG.HEAD].angVel.set(tipAxisX * 3.8 * pwr, sideSign * 2.8, tipAxisZ * 3.8 * pwr);
    } else {
      // Cross / Hook / Jab KO: crisp head snap & heavy collapse away from punch
      this.bodies[SEG.PELVIS].vel.set(dx * 0.95 * pwr, -0.6, dz * 0.95 * pwr);
      this.bodies[SEG.CHEST].vel.set(dx * 1.75 * pwr, 0.1, dz * 1.75 * pwr);
      this.bodies[SEG.HEAD].vel.set(dx * 2.35 * pwr, 0.25, dz * 2.35 * pwr);
      this.bodies[SEG.CHEST].angVel.set(tipAxisX * 2.6 * pwr, sideSign * 1.7, tipAxisZ * 2.6 * pwr);
      this.bodies[SEG.HEAD].angVel.set(tipAxisX * 4.1 * pwr, sideSign * 2.5, tipAxisZ * 4.1 * pwr);
    }

    // Natural knee-buckle collapse on death
    this.bodies[SEG.L_THIGH].angVel.set(-tipAxisX * 2.1, 0.25, -tipAxisZ * 2.1);
    this.bodies[SEG.R_THIGH].angVel.set(-tipAxisX * 1.8, -0.25, -tipAxisZ * 1.8);
    this.bodies[SEG.L_SHIN].angVel.set(tipAxisX * 3.0, 0, tipAxisZ * 3.0);
    this.bodies[SEG.R_SHIN].angVel.set(tipAxisX * 2.7, 0, tipAxisZ * 2.7);
    this.bodies[SEG.L_UPPER_ARM].angVel.set(-tipAxisX * 1.4, -0.8, -tipAxisZ * 1.4);
    this.bodies[SEG.R_UPPER_ARM].angVel.set(-tipAxisX * 1.4, 0.8, -tipAxisZ * 1.4);

    this.mode = 'LIMP';
    this.allowAutoGetUp = false;
    this.limpTimer = 0;
    this.limpSettleTimer = 0;
    this.limpAirTime = 0;
    this.anyGroundTouched = true;
    this.impactStunTimer = 0.65;
    this.getUpTimer = 0;
    this.getUpFinishedFlag = false;
    this.impactPeakSpeed = 0;
    this.currentYaw = yaw;
    this.lastGroundCheckY = pelFloor;

    this.cacheNearbyColliders();
    this.syncBonesToRig();
  }

  public restoreProceduralRigFrame(): void {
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
      obj.rotation.set(0, 0, 0);
      obj.quaternion.identity();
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

  public applyHitImpulse(
    _impWorldX: number,
    _impWorldZ: number,
    _strength: number,
    _isHigh: boolean,
    _impWorldY = 0,
    _strikeType?: PunchStrikeType
  ): void {
    // Punch-triggered ragdoll removed; ragdoll is dedicated solely to RAGDOLL_FALL.
  }

  private cacheNearbyColliders(): void {
    const pel = this.bodies[SEG.PELVIS].pos;
    this.nearbyColliders.length = 0;
    const minX = pel.x - 2.4;
    const maxX = pel.x + 2.4;
    const minY = pel.y - 3.2;
    const maxY = pel.y + 3.0;
    const minZ = pel.z - 2.4;
    const maxZ = pel.z + 2.4;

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

  private sampleLocalGround(x: number, z: number, refY: number): number {
    let maxFloor = this.baseGroundSampler ? this.baseGroundSampler(x, z) : 0.02;
    for (let i = 0; i < this.nearbyColliders.length; i++) {
      const box = this.nearbyColliders[i];
      if (x >= box.minX && x <= box.maxX && z >= box.minZ && z <= box.maxZ) {
        if (box.maxY <= refY + 0.36 && box.maxY > maxFloor) {
          maxFloor = box.maxY;
        }
      }
    }
    return maxFloor;
  }

  public resolveCylinderObstacle(cx: number, cz: number, cr: number, minY: number, maxY: number): void {
    if (this.mode === 'CALM') return;
    const indices = [SEG.PELVIS, SEG.CHEST, SEG.HEAD];
    for (let k = 0; k < indices.length; k++) {
      const b = this.bodies[indices[k]];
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
          b.vel.x -= 1.02 * into * nx;
          b.vel.z -= 1.02 * into * nz;
        }
      }
    }
  }

  public step(dt: number): void {
    if (this.mode === 'CALM') return;

    const safeDt = Math.min(dt, 0.033);
    if (safeDt <= 1e-6) return;

    this.cacheNearbyColliders();
    this.computeCenterOfMass();

    if (this.impactStunTimer > 0) {
      this.impactStunTimer = Math.max(0, this.impactStunTimer - safeDt);
    }

    if (this.mode === 'LIMP') {
      this.limpTimer += safeDt;
      let anyTouched = false;
      let maxSpdSq = 0;
      for (let i = 0; i < SEG_COUNT; i++) {
        const b = this.bodies[i];
        if (b.touchedGround) anyTouched = true;
        const spSq = b.vel.lengthSq();
        if (spSq > maxSpdSq) maxSpdSq = spSq;
      }

      if (anyTouched) {
        this.anyGroundTouched = true;
      } else {
        this.limpAirTime += safeDt;
      }

      if (this.anyGroundTouched && maxSpdSq < 0.18) {
        this.limpSettleTimer += safeDt;
      } else {
        this.limpSettleTimer = Math.max(0, this.limpSettleTimer - safeDt * 1.5);
      }

      // Dead/wasted ragdoll settles cleanly to motionless sleep once resting on the floor
      if (!this.allowAutoGetUp && this.anyGroundTouched && this.limpSettleTimer > 1.4 && maxSpdSq < 0.018) {
        for (let i = 0; i < SEG_COUNT; i++) {
          this.bodies[i].vel.set(0, 0, 0);
          this.bodies[i].angVel.set(0, 0, 0);
        }
        return;
      }

      if (
        this.allowAutoGetUp &&
        this.anyGroundTouched &&
        this.limpTimer > 1.05 &&
        (this.limpSettleTimer > 0.38 || this.limpTimer > 2.25)
      ) {
        this.mode = 'GET_UP';
        this.getUpTimer = 0;
        this.currentYaw = this.extractSettledYaw(this.currentYaw);
      }
    } else if (this.mode === 'GET_UP') {
      this.getUpTimer += safeDt;
      if (this.getUpTimer >= this.getUpDuration) {
        this.snapBodiesToIdleStand(this.bodies[SEG.PELVIS].pos.x, this.bodies[SEG.PELVIS].pos.z, this.currentYaw);
        this.getUpFinishedFlag = true;
        this.syncBonesToRig();
        return;
      }
    }

    const subSteps = 2;
    const subDt = safeDt / subSteps;
    for (let s = 0; s < subSteps; s++) {
      this.applyForcesAndDamping(subDt);
      this.integratePredict(subDt);
      this.solveXPBDConstraints();
      this.commitVelocities(subDt);
    }

    const pel = this.bodies[SEG.PELVIS].pos;
    this.lastGroundCheckY = this.sampleLocalGround(pel.x, pel.z, pel.y + 0.4);
    this.computeCenterOfMass();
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

  private extractSettledYaw(fallbackYaw: number): number {
    // Derive upright facing from chest/pelvis forward projected horizontally
    const ch = this.bodies[SEG.CHEST];
    this._v1.set(0, 0, 1).applyQuaternion(ch.quat);
    this._v1.y = 0;
    if (this._v1.lengthSq() > 0.08) {
      return Math.atan2(this._v1.x, this._v1.z);
    }
    this._v1.set(0, 1, 0).applyQuaternion(ch.quat);
    this._v1.y = 0;
    if (this._v1.lengthSq() > 0.08) {
      return Math.atan2(this._v1.x, this._v1.z);
    }
    return fallbackYaw;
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
    const linAirDrag = Math.exp(-0.42 * dt);
    const angAirDrag = Math.exp(-1.55 * dt);

    for (let i = 0; i < SEG_COUNT; i++) {
      const b = this.bodies[i];
      b.vel.y -= GRAVITY * dt;
      b.vel.x *= linAirDrag;
      b.vel.z *= linAirDrag;
      b.angVel.multiplyScalar(angAirDrag);
    }

    // Heavy GTA viscoelastic muscle resistance across every anatomical joint (eliminates floppy spin)
    const jDamp = this.mode === 'LIMP' ? 8.5 : 12.0;
    this.applyViscousJointDamping(SEG.PELVIS, SEG.CHEST, jDamp, dt);
    this.applyViscousJointDamping(SEG.CHEST, SEG.HEAD, jDamp, dt);
    this.applyViscousJointDamping(SEG.CHEST, SEG.L_UPPER_ARM, jDamp * 0.85, dt);
    this.applyViscousJointDamping(SEG.L_UPPER_ARM, SEG.L_FORE_ARM, jDamp * 0.9, dt);
    this.applyViscousJointDamping(SEG.CHEST, SEG.R_UPPER_ARM, jDamp * 0.85, dt);
    this.applyViscousJointDamping(SEG.R_UPPER_ARM, SEG.R_FORE_ARM, jDamp * 0.9, dt);
    this.applyViscousJointDamping(SEG.PELVIS, SEG.L_THIGH, jDamp, dt);
    this.applyViscousJointDamping(SEG.L_THIGH, SEG.L_SHIN, jDamp * 0.95, dt);
    this.applyViscousJointDamping(SEG.PELVIS, SEG.R_THIGH, jDamp, dt);
    this.applyViscousJointDamping(SEG.R_THIGH, SEG.R_SHIN, jDamp * 0.95, dt);

    if (this.mode === 'LIMP') {
      // Euphoria-style mid-air self-preservation brace (only when airborne, not wasted, not stun-impacted)
      if (!this.anyGroundTouched && this.allowAutoGetUp && this.impactStunTimer <= 0 && this.limpAirTime < 1.1) {
        const wave = Math.sin(this.limpAirTime * 7.2);
        this.applyJointTorqueToward(SEG.CHEST, SEG.HEAD, 0.25, 0, 0, 1.4, 0.35, dt, 3.5);
        this.applyJointTorqueToward(SEG.CHEST, SEG.L_UPPER_ARM, -0.65 + wave * 0.22, 0, 0.55, 1.8, 0.4, dt, 4.5);
        this.applyJointTorqueToward(SEG.L_UPPER_ARM, SEG.L_FORE_ARM, -0.85, 0, 0, 1.6, 0.35, dt, 4.0);
        this.applyJointTorqueToward(SEG.CHEST, SEG.R_UPPER_ARM, -0.55 - wave * 0.22, 0, -0.55, 1.8, 0.4, dt, 4.5);
        this.applyJointTorqueToward(SEG.R_UPPER_ARM, SEG.R_FORE_ARM, -0.78, 0, 0, 1.6, 0.35, dt, 4.0);
        this.applyJointTorqueToward(SEG.PELVIS, SEG.L_THIGH, -0.45 - wave * 0.14, 0, 0.12, 2.2, 0.5, dt, 6.0);
        this.applyJointTorqueToward(SEG.L_THIGH, SEG.L_SHIN, 0.65, 0, 0, 2.2, 0.45, dt, 5.5);
        this.applyJointTorqueToward(SEG.PELVIS, SEG.R_THIGH, -0.35 + wave * 0.14, 0, -0.12, 2.2, 0.5, dt, 6.0);
        this.applyJointTorqueToward(SEG.R_THIGH, SEG.R_SHIN, 0.55, 0, 0, 2.2, 0.45, dt, 5.5);
      }
      return;
    }

    // === GET_UP MODE (GTA staged floor brace -> push-up -> smooth stand) ===
    const p = THREE.MathUtils.clamp(this.getUpTimer / this.getUpDuration, 0, 1);
    const muscleRamp = THREE.MathUtils.smoothstep(p, 0.05, 0.88);
    const standPhase = THREE.MathUtils.smoothstep(p, 0.28, 0.94);

    const pel = this.bodies[SEG.PELVIS];
    const chest = this.bodies[SEG.CHEST];
    const floorY = this.sampleLocalGround(pel.pos.x, pel.pos.z, pel.pos.y + 0.5);
    const targetPelY = floorY + THREE.MathUtils.lerp(0.32, 0.94, standPhase);

    // Lift pelvis & chest smoothly upright
    const vyErr = 145 * (targetPelY - pel.pos.y) - 20 * pel.vel.y;
    pel.vel.y += THREE.MathUtils.clamp(vyErr * muscleRamp, -45, 58) * dt;
    pel.vel.x *= Math.exp(-8.0 * muscleRamp * dt);
    pel.vel.z *= Math.exp(-8.0 * muscleRamp * dt);

    // Orient pelvis & chest upright toward currentYaw
    this._q1.setFromAxisAngle(this._axisUp, this.currentYaw);
    const orientBodyToQuat = (b: RigidSegment, targetQ: THREE.Quaternion, k: number, c: number) => {
      this._qRel.copy(b.quat).invert();
      this._qRel.premultiply(targetQ);
      if (this._qRel.w < 0) this._qRel.set(-this._qRel.x, -this._qRel.y, -this._qRel.z, -this._qRel.w);
      const sH = Math.hypot(this._qRel.x, this._qRel.y, this._qRel.z);
      if (sH > 1e-4) {
        const ang = 2 * Math.atan2(sH, THREE.MathUtils.clamp(this._qRel.w, -1, 1));
        const sc = (ang * k) / sH;
        this._v1.set(this._qRel.x * sc - c * b.angVel.x, this._qRel.y * sc - c * b.angVel.y, this._qRel.z * sc - c * b.angVel.z);
      } else {
        this._v1.set(-c * b.angVel.x, -c * b.angVel.y, -c * b.angVel.z);
      }
      const m = this._v1.length();
      if (m > 42) this._v1.multiplyScalar(42 / m);
      b.angVel.addScaledVector(this._v1, dt);
    };

    const leanPitch = (1 - standPhase) * 0.42;
    this._q2.setFromAxisAngle(this._axisX, leanPitch);
    this._q2.premultiply(this._q1);
    orientBodyToQuat(pel, this._q2, 95 * muscleRamp, 14 * muscleRamp);
    orientBodyToQuat(chest, this._q2, 110 * muscleRamp, 15 * muscleRamp);

    const crouchLeg = (1 - standPhase) * 0.85;
    this.applyJointTorqueToward(SEG.CHEST, SEG.HEAD, -leanPitch * 0.6, 0, 0, 26 * muscleRamp, 4.5, dt, 12);
    this.applyJointTorqueToward(SEG.PELVIS, SEG.L_THIGH, -crouchLeg * 0.6, 0, 0.04, 34 * muscleRamp, 5.5, dt, 18);
    this.applyJointTorqueToward(SEG.L_THIGH, SEG.L_SHIN, crouchLeg * 1.15, 0, 0, 34 * muscleRamp, 5.5, dt, 18);
    this.applyJointTorqueToward(SEG.PELVIS, SEG.R_THIGH, -crouchLeg * 0.5, 0, -0.04, 34 * muscleRamp, 5.5, dt, 18);
    this.applyJointTorqueToward(SEG.R_THIGH, SEG.R_SHIN, crouchLeg * 1.05, 0, 0, 34 * muscleRamp, 5.5, dt, 18);
    this.applyJointTorqueToward(SEG.CHEST, SEG.L_UPPER_ARM, -0.25 * (1 - standPhase), 0, 0.08, 22 * muscleRamp, 4.0, dt, 10);
    this.applyJointTorqueToward(SEG.L_UPPER_ARM, SEG.L_FORE_ARM, -0.45 * (1 - standPhase) - 0.1, 0, 0, 20 * muscleRamp, 4.0, dt, 10);
    this.applyJointTorqueToward(SEG.CHEST, SEG.R_UPPER_ARM, -0.25 * (1 - standPhase), 0, -0.08, 22 * muscleRamp, 4.0, dt, 10);
    this.applyJointTorqueToward(SEG.R_UPPER_ARM, SEG.R_FORE_ARM, -0.45 * (1 - standPhase) - 0.1, 0, 0, 20 * muscleRamp, 4.0, dt, 10);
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

    // 1. Floor contact
    const floorY = this.sampleLocalGround(wx, wz, wy + 0.35);
    if (wy - rad < floorY) {
      const pen = floorY + rad - wy;
      b.touchedGround = true;

      if (recordImpact && this.mode === 'LIMP') {
        const ptVelY = b.preVel.y + (b.angVel.z * this._rA.x - b.angVel.x * this._rA.z);
        if (-ptVelY > this.impactPeakSpeed) {
          this.impactPeakSpeed = -ptVelY;
        }
      }

      this.applyWorldPushToPoint(b, this._rA, 0, 1, 0, pen);
    }

    // 2. Nearby box walls/obstacles
    for (let i = 0; i < this.nearbyColliders.length; i++) {
      const box = this.nearbyColliders[i];
      if (wy + rad <= box.minY || wy - rad >= box.maxY) continue;
      if (wy - rad >= box.maxY - 0.045) continue;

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
        this.applyWorldPushToPoint(b, this._rA, nx, 0, nz, pen);
      }
    }

    // 3. Arena perimeter bounds
    if (wx < -46 + rad) {
      this.applyWorldPushToPoint(b, this._rA, 1, 0, 0, -46 + rad - wx);
    } else if (wx > 25 - rad) {
      this.applyWorldPushToPoint(b, this._rA, -1, 0, 0, wx - (25 - rad));
    }
    if (wz < -22 + rad) {
      this.applyWorldPushToPoint(b, this._rA, 0, 0, 1, -22 + rad - wz);
    } else if (wz > 22 - rad) {
      this.applyWorldPushToPoint(b, this._rA, 0, 0, -1, wz - (22 - rad));
    }
  }

  private solveAllWorldContacts(): void {
    // Pelvis (COM + hips)
    const pel = this.bodies[SEG.PELVIS];
    this.solveProbeWorldContact(pel, this._ptZero, 0.115, true);
    this.solveProbeWorldContact(pel, this._vecPelvisToLHip, 0.088, false);
    this.solveProbeWorldContact(pel, this._vecPelvisToRHip, 0.088, false);

    // Chest (lower/upper/shoulders)
    const ch = this.bodies[SEG.CHEST];
    this.solveProbeWorldContact(ch, this._ptChestBot, 0.132, true);
    this.solveProbeWorldContact(ch, this._ptChestTop, 0.138, true);
    this.solveProbeWorldContact(ch, this._vecChestToLSh, 0.078, false);
    this.solveProbeWorldContact(ch, this._vecChestToRSh, 0.078, false);

    // Head (skull center + crown + chin)
    const hd = this.bodies[SEG.HEAD];
    this.solveProbeWorldContact(hd, this._ptZero, 0.115, true);
    this.solveProbeWorldContact(hd, this._ptHeadCrown, 0.095, true);
    this.solveProbeWorldContact(hd, this._ptHeadChin, 0.078, false);

    // Arms (elbows + hands)
    this.solveProbeWorldContact(this.bodies[SEG.L_UPPER_ARM], this._vecUpperArmBot, 0.048, false);
    this.solveProbeWorldContact(this.bodies[SEG.L_FORE_ARM], this._ptHandEnd, 0.036, false);
    this.solveProbeWorldContact(this.bodies[SEG.R_UPPER_ARM], this._vecUpperArmBot, 0.048, false);
    this.solveProbeWorldContact(this.bodies[SEG.R_FORE_ARM], this._ptHandEnd, 0.036, false);

    // Legs (knees + ankles + toes)
    this.solveProbeWorldContact(this.bodies[SEG.L_THIGH], this._vecThighBot, 0.064, false);
    this.solveProbeWorldContact(this.bodies[SEG.L_SHIN], this._ptFootAnkle, 0.068, false);
    this.solveProbeWorldContact(this.bodies[SEG.L_SHIN], this._ptFootToe, 0.044, false);
    this.solveProbeWorldContact(this.bodies[SEG.R_THIGH], this._vecThighBot, 0.064, false);
    this.solveProbeWorldContact(this.bodies[SEG.R_SHIN], this._ptFootAnkle, 0.068, false);
    this.solveProbeWorldContact(this.bodies[SEG.R_SHIN], this._ptFootToe, 0.044, false);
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
      this.solveConeTwistJoint(SEG.PELVIS, SEG.CHEST, this._axisUp, 0.62, 0.34, 0.44, 0.44, 0, -0.38, 0.38);
      this.solveConeTwistJoint(SEG.CHEST, SEG.HEAD, this._axisUp, 0.68, 0.52, 0.56, 0.56, 0, -0.68, 0.68);
      this.solveConeTwistJoint(SEG.CHEST, SEG.L_UPPER_ARM, this._axisDown, 1.75, 0.68, 1.95, 0.85, 1, -0.95, 0.95);
      this.solveConeTwistJoint(SEG.CHEST, SEG.R_UPPER_ARM, this._axisDown, 1.75, 0.68, 1.95, 0.85, -1, -0.95, 0.95);
      this.solveConeTwistJoint(SEG.PELVIS, SEG.L_THIGH, this._axisDown, 1.82, 0.44, 0.82, 0.28, 1, -0.42, 0.42);
      this.solveConeTwistJoint(SEG.PELVIS, SEG.R_THIGH, this._axisDown, 1.82, 0.44, 0.82, 0.28, -1, -0.42, 0.42);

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
        // Heavy GTA zero-bounce ground thud + strong Coulomb friction
        const maxBounce =
          this.mode === 'LIMP' && b.preVel.y < -4.2
            ? Math.min(0.42, -b.preVel.y * 0.055)
            : 0.025;
        if (b.vel.y > maxBounce) {
          b.vel.y = maxBounce;
        }
        const dragLin = Math.exp(-10.5 * dt);
        const dragAng = Math.exp(-12.5 * dt);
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
  fallDamageApplied: boolean;
  peakDownSpeed: number;
}

export interface PlayerRagdollStepCallbacks {
  getFloorHeightUnder: (x: number, z: number, currentY: number) => { y: number; surface: SurfaceType };
  onFallDamage: (impactSpeed: number, surface: SurfaceType) => void;
  onFloorImpact: (x: number, floorY: number, z: number, slapScale: number) => void;
  onWastedTimeout: () => void;
  onRecovered: (pelvisX: number, floorY: number, pelvisZ: number, recoveredYaw: number) => void;
}

export type PlayerRagdollStepResult = 'ACTIVE' | 'WASTED_RESET' | 'RECOVERED';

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
    fallDamageApplied: false,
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
    this.playerState.fallDamageApplied = false;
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
    damageAlreadyApplied: boolean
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
    this.playerState.fallDamageApplied = damageAlreadyApplied;
    this.playerState.peakDownSpeed = Math.max(0, -fallVelY);

    joints.root.position.set(pos.x, pos.y, pos.z);
    joints.root.rotation.y = currentRotation;
    playerRagdoll.enterLimpFromLiveRig(
      fallVelX,
      fallVelY,
      fallVelZ,
      nx,
      nz,
      currentRotation,
      !wasted
    );
  }

  public stepPlayerFall(
    playerRagdoll: ActiveHumanoidRagdoll,
    dt: number,
    pos: THREE.Vector3,
    vel: THREE.Vector3,
    rotationRef: { currentRotation: number; surface: SurfaceType; grounded: boolean; wastedTimer: number },
    dummies: FightingDummy[],
    wasted: boolean,
    callbacks: PlayerRagdollStepCallbacks
  ): PlayerRagdollStepResult {
    playerRagdoll.allowAutoGetUp = !wasted;

    for (const dummy of dummies) {
      if (dummy.health <= 0) continue;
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
    this.playerState.peakDownSpeed = Math.max(this.playerState.peakDownSpeed, -vel.y);

    const ragFloor = callbacks.getFloorHeightUnder(
      this.pelvisTmp.x,
      this.pelvisTmp.z,
      this.pelvisTmp.y
    );
    rotationRef.surface = ragFloor.surface;
    const pelClearance = this.pelvisTmp.y - ragFloor.y;
    const peakSlap = playerRagdoll.consumeImpactPeakSpeed();
    if (peakSlap > 4.2) {
      if (!this.playerState.fallDamageApplied) {
        callbacks.onFallDamage(Math.max(peakSlap, this.playerState.peakDownSpeed), ragFloor.surface);
        this.playerState.fallDamageApplied = true;
      }
      if (!this.playerState.onGround) {
        const slapScale = THREE.MathUtils.clamp((peakSlap - 2.0) / 7.5, 0.55, 1.3);
        callbacks.onFloorImpact(this.pelvisTmp.x, ragFloor.y, this.pelvisTmp.z, slapScale);
      }
    }

    this.playerState.onGround =
      playerRagdoll.mode === 'GET_UP' ||
      (playerRagdoll.mode === 'LIMP' && pelClearance < 0.48);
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
    } else if (wasted) {
      rotationRef.wastedTimer -= dt;
      if (rotationRef.wastedTimer <= 0) {
        callbacks.onWastedTimeout();
        return 'WASTED_RESET';
      }
    } else if (playerRagdoll.hasFinishedRecovery()) {
      this.playerState.active = false;
      this.playerState.onGround = false;
      const recoveredYaw = normalizeAngleRad(playerRagdoll.getCurrentYaw());
      playerRagdoll.restoreProceduralRigFrame();
      callbacks.onRecovered(this.pelvisTmp.x, ragFloor.y, this.pelvisTmp.z, recoveredYaw);
      return 'RECOVERED';
    }

    return 'ACTIVE';
  }
}
