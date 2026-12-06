import * as THREE from 'three';
import { PlayerJoints } from '../playerModel';
import {
  SurfaceType,
  SwingingDoor,
  WorldBoxCollider,
  WorldSweeper,
} from '../types';

export type GroundHeightSampler = (x: number, z: number, refY: number) => number;
export type BaseGroundHeightSampler = (x: number, z: number) => number;
export type ActiveRagdollMode = 'CALM' | 'ACTIVE_STAND' | 'REACTION' | 'LIMP' | 'GET_UP';
export type LimpEntryStyle =
  | 'STANDARD'
  | 'WALL_SLAM'
  | 'DIVE_TACKLE'
  | 'LOW_TRIP'
  | 'UPPER_BONK';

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

export interface RigidSegment {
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
  touchedCollider: boolean;
}

export const SEG = {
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

export const SEG_COUNT = 11;

export const BONE_DIM = {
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

export const GRAVITY = 20.0;
export const MAX_LIN_SPEED = 55.0;
export const MAX_ANG_SPEED = 8.5;

export function normalizeAngleRad(a: number): number {
  while (a > Math.PI) a -= Math.PI * 2;
  while (a < -Math.PI) a += Math.PI * 2;
  return a;
}

export function shortestAngleDiffRad(from: number, to: number): number {
  return normalizeAngleRad(to - from);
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
  impactDamageCooldown: number;
  impactFxCooldown: number;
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

export interface RagdollInternalContext {
  readonly joints: PlayerJoints;
  readonly sampleGround: GroundHeightSampler;
  readonly baseGroundSampler?: BaseGroundHeightSampler;
  readonly colliders: WorldBoxCollider[];
  readonly doors: SwingingDoor[];
  readonly sweepers: WorldSweeper[];

  readonly bodies: RigidSegment[];
  readonly nearbyColliders: WorldBoxCollider[];

  readonly spawnX: number;
  readonly spawnZ: number;
  readonly spawnYaw: number;

  allowAutoGetUp: boolean;
  mode: ActiveRagdollMode;

  // Dynamic rig bone offsets (matches current muscle/fat physique 1:1)
  lHipOffX: number;
  lHipOffY: number;
  rHipOffX: number;
  rHipOffY: number;
  lShOffX: number;
  lShOffY: number;
  rShOffX: number;
  rShOffY: number;

  limpTimer: number;
  limpSettleTimer: number;
  limpAirTime: number;
  anyGroundTouched: boolean;
  impactStunTimer: number;
  postStunTimer: number;
  getUpTimer: number;
  readonly getUpDuration: number;
  getUpFinishedFlag: boolean;
  getUpSupine: boolean;
  getUpRollSide: 1 | -1;
  getUpAnchorX: number;
  getUpAnchorZ: number;
  getUpFloorY: number;
  currentYaw: number;
  impactPeakSpeed: number;
  airbornePeakSpeed: number;
  flailSeed: number;
  lastGroundCheckY: number;
  returnToActiveStand: boolean;
  standAnchorX: number;
  standAnchorZ: number;
  activeStandClock: number;
  balanceStepPhase: number;
  standStaggerTimer: number;
  standBalanceDeficit: number;
  standSpinAccum: number;
  pinnedByPlayerTimer: number;
  pinCollapseCooldown: number;
  getUpBumpCooldown: number;
  sweeperHitCooldown: number;

  readonly getUpStartPos: THREE.Vector3[];
  readonly getUpStartQuat: THREE.Quaternion[];
  readonly getUpTargetPos: THREE.Vector3[];
  readonly getUpTargetQuat: THREE.Quaternion[];

  // Pre-allocated zero-GC scratch math
  readonly _v1: THREE.Vector3;
  readonly _v2: THREE.Vector3;
  readonly _v3: THREE.Vector3;
  readonly _v4: THREE.Vector3;
  readonly _vWorkA: THREE.Vector3;
  readonly _vWorkB: THREE.Vector3;
  readonly _rA: THREE.Vector3;
  readonly _rB: THREE.Vector3;
  readonly _pA: THREE.Vector3;
  readonly _pB: THREE.Vector3;
  readonly _dp: THREE.Vector3;
  readonly _cA: THREE.Vector3;
  readonly _cB: THREE.Vector3;
  readonly _dTheta: THREE.Vector3;
  readonly _aX: THREE.Vector3;
  readonly _bX: THREE.Vector3;
  readonly _aDown: THREE.Vector3;
  readonly _bDown: THREE.Vector3;
  readonly _comPos: THREE.Vector3;
  readonly _comVel: THREE.Vector3;

  readonly _q1: THREE.Quaternion;
  readonly _q2: THREE.Quaternion;
  readonly _qRel: THREE.Quaternion;
  readonly _qTwist: THREE.Quaternion;
  readonly _qDelta: THREE.Quaternion;
  readonly _qId: THREE.Quaternion;
  readonly _qStepA: THREE.Quaternion;
  readonly _qWorkA: THREE.Quaternion;
  readonly _qWorkB: THREE.Quaternion;
  readonly _qWorkC: THREE.Quaternion;
  readonly _euler: THREE.Euler;

  readonly _vecPelvisToLumbar: THREE.Vector3;
  readonly _vecChestToLumbar: THREE.Vector3;
  readonly _vecChestToNeck: THREE.Vector3;
  readonly _vecHeadToNeck: THREE.Vector3;
  readonly _vecChestToLSh: THREE.Vector3;
  readonly _vecChestToRSh: THREE.Vector3;
  readonly _vecPelvisToLHip: THREE.Vector3;
  readonly _vecPelvisToRHip: THREE.Vector3;
  readonly _vecUpperArmTop: THREE.Vector3;
  readonly _vecUpperArmBot: THREE.Vector3;
  readonly _vecForeArmTop: THREE.Vector3;
  readonly _vecThighTop: THREE.Vector3;
  readonly _vecThighBot: THREE.Vector3;
  readonly _vecShinTop: THREE.Vector3;

  readonly _axisUp: THREE.Vector3;
  readonly _axisDown: THREE.Vector3;
  readonly _axisX: THREE.Vector3;

  readonly _ptZero: THREE.Vector3;
  readonly _ptChestTop: THREE.Vector3;
  readonly _ptChestBot: THREE.Vector3;
  readonly _ptHeadCrown: THREE.Vector3;
  readonly _ptHeadChin: THREE.Vector3;
  readonly _ptHandEnd: THREE.Vector3;
  readonly _ptFootAnkle: THREE.Vector3;
  readonly _ptFootToe: THREE.Vector3;
  readonly _floorNormalTmp: { ny: number; nz: number };
}

export function createRagdollContext(
  joints: PlayerJoints,
  spawnX: number,
  spawnZ: number,
  spawnYaw: number,
  sampleGround: GroundHeightSampler,
  colliders: WorldBoxCollider[],
  options?: ActiveRagdollOptions
): RagdollInternalContext {
  const bodies: RigidSegment[] = [];
  const getUpStartPos: THREE.Vector3[] = [];
  const getUpStartQuat: THREE.Quaternion[] = [];
  const getUpTargetPos: THREE.Vector3[] = [];
  const getUpTargetQuat: THREE.Quaternion[] = [];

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
    bodies.push({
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
      touchedCollider: false,
    });
    getUpStartPos.push(new THREE.Vector3());
    getUpStartQuat.push(new THREE.Quaternion());
    getUpTargetPos.push(new THREE.Vector3());
    getUpTargetQuat.push(new THREE.Quaternion());
  }

  return {
    joints,
    sampleGround,
    baseGroundSampler: options?.baseGroundSampler,
    colliders,
    doors: options?.doors ?? [],
    sweepers: options?.sweepers ?? [],
    bodies,
    nearbyColliders: [],
    spawnX,
    spawnZ,
    spawnYaw,
    allowAutoGetUp: options?.autoGetUp ?? true,
    mode: 'CALM',

    lHipOffX: 0.096,
    lHipOffY: -0.055,
    rHipOffX: -0.096,
    rHipOffY: -0.055,
    lShOffX: 0.205,
    lShOffY: 0.21,
    rShOffX: -0.205,
    rShOffY: 0.21,

    limpTimer: 0,
    limpSettleTimer: 0,
    limpAirTime: 0,
    anyGroundTouched: false,
    impactStunTimer: 0,
    postStunTimer: 0,
    getUpTimer: 0,
    getUpDuration: 1.58,
    getUpFinishedFlag: false,
    getUpSupine: true,
    getUpRollSide: 1,
    getUpAnchorX: 0,
    getUpAnchorZ: 0,
    getUpFloorY: 0.022,
    currentYaw: spawnYaw,
    impactPeakSpeed: 0,
    airbornePeakSpeed: 0,
    flailSeed: 0,
    lastGroundCheckY: 0.022,
    returnToActiveStand:
      options?.returnToActiveStandAfterGetUp ?? options?.startMode === 'ACTIVE_STAND',
    standAnchorX: spawnX,
    standAnchorZ: spawnZ,
    activeStandClock: 0,
    balanceStepPhase: 0,
    standStaggerTimer: 0,
    standBalanceDeficit: 0,
    standSpinAccum: 0,
    pinnedByPlayerTimer: 0,
    pinCollapseCooldown: 0,
    getUpBumpCooldown: 0,
    sweeperHitCooldown: 0,

    getUpStartPos,
    getUpStartQuat,
    getUpTargetPos,
    getUpTargetQuat,

    _v1: new THREE.Vector3(),
    _v2: new THREE.Vector3(),
    _v3: new THREE.Vector3(),
    _v4: new THREE.Vector3(),
    _vWorkA: new THREE.Vector3(),
    _vWorkB: new THREE.Vector3(),
    _rA: new THREE.Vector3(),
    _rB: new THREE.Vector3(),
    _pA: new THREE.Vector3(),
    _pB: new THREE.Vector3(),
    _dp: new THREE.Vector3(),
    _cA: new THREE.Vector3(),
    _cB: new THREE.Vector3(),
    _dTheta: new THREE.Vector3(),
    _aX: new THREE.Vector3(),
    _bX: new THREE.Vector3(),
    _aDown: new THREE.Vector3(),
    _bDown: new THREE.Vector3(),
    _comPos: new THREE.Vector3(),
    _comVel: new THREE.Vector3(),

    _q1: new THREE.Quaternion(),
    _q2: new THREE.Quaternion(),
    _qRel: new THREE.Quaternion(),
    _qTwist: new THREE.Quaternion(),
    _qDelta: new THREE.Quaternion(),
    _qId: new THREE.Quaternion(),
    _qStepA: new THREE.Quaternion(),
    _qWorkA: new THREE.Quaternion(),
    _qWorkB: new THREE.Quaternion(),
    _qWorkC: new THREE.Quaternion(),
    _euler: new THREE.Euler(0, 0, 0, 'XYZ'),

    _vecPelvisToLumbar: new THREE.Vector3(0, BONE_DIM.PELVIS_TO_LUMBAR_Y, 0),
    _vecChestToLumbar: new THREE.Vector3(0, BONE_DIM.CHEST_TO_LUMBAR_Y, 0),
    _vecChestToNeck: new THREE.Vector3(0, BONE_DIM.CHEST_TO_NECK_Y, 0),
    _vecHeadToNeck: new THREE.Vector3(0, BONE_DIM.HEAD_TO_NECK_Y, 0),
    _vecChestToLSh: new THREE.Vector3(),
    _vecChestToRSh: new THREE.Vector3(),
    _vecPelvisToLHip: new THREE.Vector3(),
    _vecPelvisToRHip: new THREE.Vector3(),
    _vecUpperArmTop: new THREE.Vector3(0, BONE_DIM.UPPER_ARM * 0.5, 0),
    _vecUpperArmBot: new THREE.Vector3(0, -BONE_DIM.UPPER_ARM * 0.5, 0),
    _vecForeArmTop: new THREE.Vector3(0, BONE_DIM.FORE_ARM * 0.5, 0),
    _vecThighTop: new THREE.Vector3(0, BONE_DIM.THIGH * 0.5, 0),
    _vecThighBot: new THREE.Vector3(0, -BONE_DIM.THIGH * 0.5, 0),
    _vecShinTop: new THREE.Vector3(0, BONE_DIM.SHIN * 0.5, 0),

    _axisUp: new THREE.Vector3(0, 1, 0),
    _axisDown: new THREE.Vector3(0, -1, 0),
    _axisX: new THREE.Vector3(1, 0, 0),

    _ptZero: new THREE.Vector3(0, 0, 0),
    _ptChestTop: new THREE.Vector3(0, 0.14, 0),
    _ptChestBot: new THREE.Vector3(0, -0.14, 0),
    _ptHeadCrown: new THREE.Vector3(0, 0.08, 0),
    _ptHeadChin: new THREE.Vector3(0, -0.06, 0.045),
    _ptHandEnd: new THREE.Vector3(0, -BONE_DIM.FORE_ARM * 0.5 - 0.045, 0),
    _ptFootAnkle: new THREE.Vector3(0, -BONE_DIM.SHIN * 0.5, 0),
    _ptFootToe: new THREE.Vector3(0, -BONE_DIM.SHIN * 0.5 - 0.02, 0.135),
    _floorNormalTmp: { ny: 1, nz: 0 },
  };
}
