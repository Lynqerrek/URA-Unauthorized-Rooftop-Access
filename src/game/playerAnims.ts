import * as THREE from 'three';
import {
  computeFootKineticStep,
  computeSpeedMatchedGaitFreq,
  FootKineticSample,
} from './locomotion/footKinetics';
import { PlayerJoints } from './playerModel';
import { KickObstacleHit } from './physics';
import { ClimbMode, MovementState, PunchStrikeType } from './types';

export interface LadderPoseInfo {
  rungX: number;
  rungZ: number;
  outX: number;
  outZ: number;
  railHalfWidth: number;
  baseY: number;
  topY: number;
  rungYs: number[];
  exitProgress: number; // 0 during normal rung climb, 0..1 during top deck step-off
  mountBlend?: number; // 0..1 smooth IK entry blend from approach
  isTopMount?: boolean; // true when stepping onto ladder from upper deck
  airCatchProgress?: number; // 0..1 mid-air catch & barely-holding-on recovery
  airCatchSide?: 1 | -1; // 1 = left hand catches first, -1 = right hand catches first
  airCatchSeverity?: number; // 0..1 scaled by incoming downward velocity
  sliding?: boolean; // fast rail-slide descent while holding sprint/shift
}

export interface DoorReachInfo {
  targetX: number;
  targetY: number;
  targetZ: number;
  weight: number;
  side: 1 | -1; // 1 = left arm, -1 = right arm
}

export interface AnimRuntimeState {
  gaitPhase: number;
  idleTime: number;
  stateTime: number;
  lastState: MovementState;
  transitionTimer: number;
  transitionDuration: number;
  idleQuirkType: number; // 0: LOOK_AROUND, 1: SCRATCH_HEAD
  jumpLaunchFoot: number; // 0: left, 1: right
  climbProgress: number; // 0..1
  climbMode: ClimbMode;
  climbFromAir: boolean;
  climbMirror: 1 | -1;
  climbVariant: number; // 0..1 subtle organic pacing/style variation
  climbLeftHandWorld: THREE.Vector3;
  climbRightHandWorld: THREE.Vector3;
  climbTrailFootStartWorld: THREE.Vector3;
  climbLeadFootTopWorld: THREE.Vector3;
  climbTrailFootEndWorld: THREE.Vector3;
  climbStartY: number;
  climbLedgeTopY: number;
  climbRelTop: number;
  turnLean: number;
  headLookYaw: number;
  smoothSpeed: number;
  smoothMoveFwd: number;
  smoothMoveLeft: number;
  basePelvisY: number;
  pelvisIkDrop: number;
  lFootSurfaceY: number;
  rFootSurfaceY: number;
  lFootTargetY: number;
  rFootTargetY: number;
  lFootIkBlend: number;
  rFootIkBlend: number;
  lInSwing: boolean;
  rInSwing: boolean;
  lSwingStartSurfY: number;
  rSwingStartSurfY: number;
  lStanceLockSurfY: number;
  rStanceLockSurfY: number;
  smoothStairSlope: number;
  ikInitialized: boolean;
  // World-space Foot Kinetics stance lock (prevents ground sliding during live movement)
  rootPosInit: boolean;
  lastRootPosX: number;
  lastRootPosZ: number;
  lWorldPinX: number;
  lWorldPinZ: number;
  lPinValid: boolean;
  lSwingOriginX: number;
  lSwingOriginZ: number;
  lWasSwinging: boolean;
  rWorldPinX: number;
  rWorldPinZ: number;
  rPinValid: boolean;
  rSwingOriginX: number;
  rSwingOriginZ: number;
  rWasSwinging: boolean;
  // Landing & foot-fall 2nd-order impact spring
  landSpring: number;
  landSpringVel: number;
  prevLandingImpact: number;
  // Dynamic physics ragdoll state
  ragPitch: number;
  ragYaw: number;
  ragRoll: number;
  ragPitchVel: number;
  ragYawVel: number;
  ragRollVel: number;
  ragSettlePitch: number;
  ragSettleRoll: number;
  ragInitialized: boolean;
  ragLandImpactRecorded: boolean;
  ragBounceInit: boolean;
  ragSlapFired: boolean;
  ragImpactY: number;
  ragImpactVelY: number;
  ragSlapAmt: number;
  // Duffel bag 2nd-order spring-damper physics
  bagPitch: number;
  bagPitchVel: number;
  bagRoll: number;
  bagRollVel: number;
  bagYaw: number;
  bagYawVel: number;
  bagY: number;
  bagYVel: number;
  bagX: number;
  bagXVel: number;
  bagZ: number;
  bagZVel: number;
  prevVelX: number;
  prevVelY: number;
  prevVelZ: number;
  bagPrevChestY: number;
  bagInit: boolean;
  // Swinging door reach IK state
  doorReachWeight: number;
  doorReachSide: 1 | -1;
  doorHandInit: boolean;
  doorHandTarget: THREE.Vector3;
  // Ladder fast-descent rail slide blend
  ladderSlideBlend: number;
  // GTA-style boxing guard & active-ragdoll spring-driven arms
  combatGuardBlend: number;
  armSpringInit: boolean;
  lArmSpringPos: THREE.Vector3;
  lArmSpringVel: THREE.Vector3;
  rArmSpringPos: THREE.Vector3;
  rArmSpringVel: THREE.Vector3;
  combatTorsoPitchSpring: number;
  combatTorsoPitchVel: number;
  combatTorsoYawSpring: number;
  combatTorsoYawVel: number;
  combatPrevVelX: number;
  combatPrevVelZ: number;
  combatVelInit: boolean;
  lStandFootOffX: number;
  lStandFootOffZ: number;
  rStandFootOffX: number;
  rStandFootOffZ: number;
  lastCombatStrikeId: number;
  lastCombatImpactSeq: number;
  combatSlipBlend: number;
  lastKickStrikeId: number;
  lastKickImpactSeq: number;
  kickHitActive: boolean;
  kickHitAtP: number;
  kickHitPointWorld: THREE.Vector3;
  kickHitNormalWorld: THREE.Vector3;
  rLegRecoilPos: THREE.Vector3;
  rLegRecoilVel: THREE.Vector3;
}

export interface AnimPoseInput {
  state: MovementState;
  moveBlendRatio: number;
  sprintMeter: number;
  velX: number;
  velZ: number;
  verticalSpeed: number;
  yawRate: number;
  muscle: number;
  fat: number;
  dt: number;
  playerWorldY: number;
  physicsWorldY: number;
  landingImpact: number;
  landingImpactSide: number;
  landHardDuration: number;
  ragdollDirX: number;
  ragdollDirZ: number;
  ragdollOnGround: boolean;
  ragdollAirTime: number;
  ragdollRecoverTime: number;
  ragdollRecoverDuration: number;
  ragdollImpactSpeed: number;
  wallSlamSide?: 1 | -1;
  ladder: LadderPoseInfo | null;
  doorReach?: DoorReachInfo | null;
  doorBargeProgress?: number;
  doorBargeSide?: 1 | -1;
  doorBargeStrength?: number;
  combatGuard?: boolean;
  punchProgress?: number;
  punchType?: PunchStrikeType;
  combatTargetWorld?: THREE.Vector3 | null;
  combatStrikeId?: number;
  combatImpactSeq?: number;
  combatImpactSide?: 1 | -1;
  combatImpactDirWorld?: THREE.Vector3 | null;
  combatImpactStrength?: number;
  combatTargetLower?: boolean;
  combatSlip?: -1 | 0 | 1;
  forceMoveFwd?: number;
  forceMoveLeft?: number;
  forceSpeed?: number;
  sampleSurfaceHeight?: (x: number, z: number, refY: number) => number;
  sampleKickObstacle?: (
    from: THREE.Vector3,
    to: THREE.Vector3,
    radius: number,
    floorIgnoreY: number,
    out: KickObstacleHit
  ) => KickObstacleHit;
  updateDuffelPhysics?: (
    pitch: number,
    roll: number,
    yaw: number,
    bounceY: number,
    swayX: number,
    swayZ: number
  ) => void;
}

interface JointTargets {
  pelvisX: number;
  pelvisY: number;
  pelvisYaw: number;
  pelvisPitch: number;
  pelvisRoll: number;
  spinePitch: number;
  spineYaw: number;
  chestPitch: number;
  chestYaw: number;
  chestRoll: number;
  headPitch: number;
  headYaw: number;
  lShoulderX: number;
  lShoulderZ: number;
  lElbowX: number;
  lHandX: number;
  rShoulderX: number;
  rShoulderZ: number;
  rElbowX: number;
  rHandX: number;
  lHipX: number;
  lHipY: number;
  lHipZ: number;
  lKneeX: number;
  lFootX: number;
  rHipX: number;
  rHipY: number;
  rHipZ: number;
  rKneeX: number;
  rFootX: number;
  rollPivotY: number;
  rollPivotX: number;
  rollPivotYRot: number;
  rollPivotZ: number;
}

const TARGET: JointTargets = {
  pelvisX: 0,
  pelvisY: 0,
  pelvisYaw: 0,
  pelvisPitch: 0,
  pelvisRoll: 0,
  spinePitch: 0,
  spineYaw: 0,
  chestPitch: 0,
  chestYaw: 0,
  chestRoll: 0,
  headPitch: 0,
  headYaw: 0,
  lShoulderX: 0,
  lShoulderZ: 0.08,
  lElbowX: -0.2,
  lHandX: 0,
  rShoulderX: 0,
  rShoulderZ: -0.08,
  rElbowX: -0.2,
  rHandX: 0,
  lHipX: 0,
  lHipY: 0,
  lHipZ: 0,
  lKneeX: 0.05,
  lFootX: 0,
  rHipX: 0,
  rHipY: 0,
  rHipZ: 0,
  rKneeX: 0.05,
  rFootX: 0,
  rollPivotY: 0.94,
  rollPivotX: 0,
  rollPivotYRot: 0,
  rollPivotZ: 0,
};

// Rig bone lengths (must match playerModel.ts)
const UPPER_ARM_LEN = 0.265;
const FOREARM_GRIP_LEN = 0.275;
const THIGH_LEN = 0.415;
const SHIN_LEN = 0.395;
const FOOT_SOLE_HEIGHT = 0.078;

// Zero-GC scratch objects
const _ikLocalT = new THREE.Vector3();
const _ikDir = new THREE.Vector3();
const _ikH0 = new THREE.Vector3();
const _ikPole = new THREE.Vector3();
const _ikA1 = new THREE.Vector3();
const _ikA2 = new THREE.Vector3();
const _ikA3 = new THREE.Vector3();
const _ikB1 = new THREE.Vector3();
const _ikB2 = new THREE.Vector3();
const _ikB3 = new THREE.Vector3();
const _ikMa = new THREE.Matrix4();
const _ikMb = new THREE.Matrix4();
const _ikR = new THREE.Matrix4();
const _ikQuat = new THREE.Quaternion();

const _hipWorld = new THREE.Vector3();
const _lHipWorld = new THREE.Vector3();
const _rHipWorld = new THREE.Vector3();
const _lFootWorld = new THREE.Vector3();
const _rFootWorld = new THREE.Vector3();
const _lTargetWorld = new THREE.Vector3();
const _rTargetWorld = new THREE.Vector3();
const _lhTargetWorld = new THREE.Vector3();
const _rhTargetWorld = new THREE.Vector3();
const _catchLeadHand = new THREE.Vector3();
const _catchTrailHand = new THREE.Vector3();
const _slideLHand = new THREE.Vector3();
const _slideRHand = new THREE.Vector3();
const _slideLFoot = new THREE.Vector3();
const _slideRFoot = new THREE.Vector3();
const _catchArmPoleL = new THREE.Vector3(0.65, -0.35, -0.68);
const _catchArmPoleR = new THREE.Vector3(-0.65, -0.35, -0.68);
const _doorArmPoleL = new THREE.Vector3(0.45, -0.58, -0.62);
const _doorArmPoleR = new THREE.Vector3(-0.45, -0.58, -0.62);
const _doorFkHandWorld = new THREE.Vector3();
const _combatAnchorWorld = new THREE.Vector3();
const _combatLShWorld = new THREE.Vector3();
const _combatRShWorld = new THREE.Vector3();
const _combatFwd = new THREE.Vector3();
const _combatLeft = new THREE.Vector3();
const _combatPoleL = new THREE.Vector3();
const _combatPoleR = new THREE.Vector3();
const _combatTargetDelta = new THREE.Vector3();
const _combatStrikeDesL = new THREE.Vector3();
const _combatStrikeDesR = new THREE.Vector3();
const _fwdVec = new THREE.Vector3();
const _sideVec = new THREE.Vector3();
const _ragLocalDir = new THREE.Vector3();
const _rootInvQ = new THREE.Quaternion();
const _rootWorldQ = new THREE.Quaternion();
const _kneeWorldQ = new THREE.Quaternion();
const _desiredFootWorldQ = new THREE.Quaternion();
const _footEuler = new THREE.Euler();
const _targetFootLocalQ = new THREE.Quaternion();
const _chestWorldQ = new THREE.Quaternion();
const _chestInvQ = new THREE.Quaternion();
const _chestWorldPos = new THREE.Vector3();
const _pelvisInvQ = new THREE.Quaternion();
const _kickPoleWorld = new THREE.Vector3();
const _kickPoleLocal = new THREE.Vector3();
const _kickAimVec = new THREE.Vector3();
const _kickImpactPosTmp = new THREE.Vector3();
const _kickObstacleHit: KickObstacleHit = {
  hit: false,
  t: 1,
  pointX: 0,
  pointY: 0,
  pointZ: 0,
  normalX: 0,
  normalY: 1,
  normalZ: 0,
  surface: 'concrete',
};
const _bagGravLocal = new THREE.Vector3();
const _bagVelLocal = new THREE.Vector3();
const _bagAccLocal = new THREE.Vector3();
const _rollAxisX = new THREE.Vector3(1, 0, 0);
const _rollTiltEuler = new THREE.Euler();
const _rollTiltQ = new THREE.Quaternion();
const _rollSpinQ = new THREE.Quaternion();
const _rollFinalQ = new THREE.Quaternion();
const _rollOutEuler = new THREE.Euler();
const _lKinetic: FootKineticSample = {
  localX: 0,
  localZ: 0,
  liftY: 0,
  footPitch: 0,
  footYaw: 0,
  stanceWeight: 1,
  swingProgress: 0,
};
const _rKinetic: FootKineticSample = {
  localX: 0,
  localZ: 0,
  liftY: 0,
  footPitch: 0,
  footYaw: 0,
  stanceWeight: 1,
  swingProgress: 0,
};
const _flatFloorSampler = (_x: number, _z: number, refY: number) => refY;
const _travelDirWorld = new THREE.Vector3();

interface FootprintSampleResult {
  surfaceY: number;
  hardFloorY: number;
  nudgeFwd: number;
}

const _footprintResultL: FootprintSampleResult = { surfaceY: 0, hardFloorY: 0, nudgeFwd: 0 };
const _footprintResultR: FootprintSampleResult = { surfaceY: 0, hardFloorY: 0, nudgeFwd: 0 };

function sampleStairAwareFootprint(
  sampleSurfaceHeight: (x: number, z: number, refY: number) => number,
  footPos: THREE.Vector3,
  fwdVec: THREE.Vector3,
  sideVec: THREE.Vector3,
  refY: number,
  lowBoundY: number,
  highBoundY: number,
  out: FootprintSampleResult
): FootprintSampleResult {
  const clampValid = (h: number, fallback: number) =>
    h >= lowBoundY && h <= highBoundY ? h : fallback;

  const hMid = clampValid(sampleSurfaceHeight(footPos.x, footPos.z, refY), refY);
  const hHeel = clampValid(
    sampleSurfaceHeight(footPos.x - fwdVec.x * 0.055, footPos.z - fwdVec.z * 0.055, refY),
    hMid
  );
  const hBall = clampValid(
    sampleSurfaceHeight(footPos.x + fwdVec.x * 0.075, footPos.z + fwdVec.z * 0.075, refY),
    hMid
  );
  const hToe = clampValid(
    sampleSurfaceHeight(footPos.x + fwdVec.x * 0.155, footPos.z + fwdVec.z * 0.155, refY),
    hMid
  );
  const hEdgeL = clampValid(
    sampleSurfaceHeight(
      footPos.x + fwdVec.x * 0.04 + sideVec.x * 0.036,
      footPos.z + fwdVec.z * 0.04 + sideVec.z * 0.036,
      refY
    ),
    hMid
  );
  const hEdgeR = clampValid(
    sampleSurfaceHeight(
      footPos.x + fwdVec.x * 0.04 - sideVec.x * 0.036,
      footPos.z + fwdVec.z * 0.04 - sideVec.z * 0.036,
      refY
    ),
    hMid
  );

  // Weight-bearing sole spans ankle (mid) to ball of foot
  let treadY = Math.max(hMid, hBall);
  let nudgeFwd = 0;

  // Accept lateral sole edges only if they aren't a narrow side curb/wall spike
  const latMax = Math.max(
    hEdgeL <= treadY + 0.12 ? hEdgeL : treadY,
    hEdgeR <= treadY + 0.12 ? hEdgeR : treadY
  );
  treadY = Math.max(treadY, latMax);

  // Going down stairs (or stepping backward up): ankle/ball are on lower tread while heel overhangs upper lip
  if (hHeel > treadY + 0.04 && hMid <= hBall + 0.03) {
    nudgeFwd = 0.048;
  } else if (hHeel > treadY + 0.04 && hBall > hMid + 0.04) {
    treadY = hHeel;
  }

  // Going up stairs (or stepping backward down): toe grazes higher riser while ankle/ball are below
  if (hToe > treadY + 0.04) {
    if (hBall > hMid + 0.04) {
      treadY = hToe;
      nudgeFwd = 0.042;
    } else {
      nudgeFwd = -0.052;
    }
  }

  out.surfaceY = treadY;
  out.hardFloorY = hMid;
  out.nudgeFwd = nudgeFwd;
  return out;
}

function getRequiredAnkleClearance(footPitch: number): number {
  const toeDrop = footPitch > 0 ? 0.19 * Math.sin(Math.min(footPitch, 1.1)) : 0;
  const heelDrop = footPitch < 0 ? 0.065 * Math.sin(Math.min(-footPitch, 1.1)) : 0;
  return FOOT_SOLE_HEIGHT + Math.max(toeDrop, heelDrop) + 0.004;
}

function clampRungIndex(rungYs: number[], idx: number): number {
  return Math.max(0, Math.min(rungYs.length - 1, idx));
}

function applyTwoBoneArmIK(
  chest: THREE.Object3D,
  shoulder: THREE.Object3D,
  elbow: THREE.Object3D,
  hand: THREE.Object3D,
  targetWorld: THREE.Vector3,
  sideSign: 1 | -1,
  weight: number,
  handPitchTarget: number,
  poleHint?: THREE.Vector3,
  handYawTarget = 0,
  handRollTarget = 0,
  softReachMargin = 0.004
): void {
  if (weight <= 0.001) return;

  _ikLocalT.copy(targetWorld);
  chest.worldToLocal(_ikLocalT);

  _ikDir.subVectors(_ikLocalT, shoulder.position);
  const rawDist = _ikDir.length();
  if (rawDist < 1e-4) return;
  _ikDir.divideScalar(rawDist);

  const maxReach = UPPER_ARM_LEN + FOREARM_GRIP_LEN - softReachMargin;
  const softStart = maxReach - 0.022;
  let dist = rawDist;
  if (softReachMargin > 0.005 && dist > softStart) {
    const excess = dist - softStart;
    dist = softStart + 0.022 * Math.tanh(excess / 0.022);
  }
  dist = THREE.MathUtils.clamp(dist, 0.09, maxReach);

  const cosInterior = THREE.MathUtils.clamp(
    (UPPER_ARM_LEN * UPPER_ARM_LEN + FOREARM_GRIP_LEN * FOREARM_GRIP_LEN - dist * dist) /
      (2 * UPPER_ARM_LEN * FOREARM_GRIP_LEN),
    -1,
    1
  );
  const elbowFlex = Math.PI - Math.acos(cosInterior);

  _ikH0.set(
    0,
    -UPPER_ARM_LEN - FOREARM_GRIP_LEN * Math.cos(elbowFlex),
    FOREARM_GRIP_LEN * Math.sin(elbowFlex)
  );
  _ikA3.set(1, 0, 0);
  _ikA1.copy(_ikH0).normalize();
  _ikA2.crossVectors(_ikA3, _ikA1).normalize();

  if (poleHint) {
    _ikPole.copy(poleHint).normalize();
  } else {
    _ikPole.set(sideSign * 0.45, -0.45, -0.78).normalize();
  }
  _ikB1.copy(_ikDir);
  _ikB2.copy(_ikPole).addScaledVector(_ikB1, -_ikPole.dot(_ikB1));
  if (_ikB2.lengthSq() < 1e-4) {
    _ikPole.set(sideSign * 0.7, 0.1, -0.7).normalize();
    _ikB2.copy(_ikPole).addScaledVector(_ikB1, -_ikPole.dot(_ikB1));
  }
  _ikB2.normalize();
  _ikB3.crossVectors(_ikB1, _ikB2).normalize();

  _ikMa.makeBasis(_ikA3, _ikA1, _ikA2).transpose();
  _ikMb.makeBasis(_ikB3, _ikB1, _ikB2);
  _ikR.multiplyMatrices(_ikMb, _ikMa);
  _ikQuat.setFromRotationMatrix(_ikR);

  shoulder.quaternion.slerp(_ikQuat, weight);
  elbow.rotation.x = THREE.MathUtils.lerp(elbow.rotation.x, -elbowFlex, weight);
  hand.rotation.x = THREE.MathUtils.lerp(hand.rotation.x, handPitchTarget, weight);
  hand.rotation.y = THREE.MathUtils.lerp(hand.rotation.y, handYawTarget, weight);
  hand.rotation.z = THREE.MathUtils.lerp(hand.rotation.z, handRollTarget, weight);
}

function applyTwoBoneLegIK(
  root: THREE.Object3D,
  pelvis: THREE.Object3D,
  hip: THREE.Object3D,
  knee: THREE.Object3D,
  foot: THREE.Object3D,
  targetAnkleWorld: THREE.Vector3,
  sideSign: 1 | -1,
  weight: number,
  footLevelWeight: number,
  footPitch: number,
  footYaw: number,
  clampAboveHip = true,
  poleOutward = 0.02,
  poleLocalOverride?: THREE.Vector3 | null
): void {
  if (weight <= 0.002) return;

  hip.getWorldPosition(_hipWorld);
  const hipClearance = 0.18;
  const safeTargetY = clampAboveHip
    ? Math.min(targetAnkleWorld.y, _hipWorld.y - hipClearance)
    : targetAnkleWorld.y;
  _ikLocalT.set(targetAnkleWorld.x, safeTargetY, targetAnkleWorld.z);
  pelvis.worldToLocal(_ikLocalT);

  _ikDir.subVectors(_ikLocalT, hip.position);
  const rawDist = _ikDir.length();
  if (rawDist < 1e-4) return;
  _ikDir.divideScalar(rawDist);

  const maxReach = THIGH_LEN + SHIN_LEN - 0.006;
  const dist = THREE.MathUtils.clamp(rawDist, 0.16, maxReach);

  const cosInterior = THREE.MathUtils.clamp(
    (THIGH_LEN * THIGH_LEN + SHIN_LEN * SHIN_LEN - dist * dist) / (2 * THIGH_LEN * SHIN_LEN),
    -1,
    1
  );
  const kneeFlex = Math.PI - Math.acos(cosInterior);

  _ikH0.set(0, -THIGH_LEN - SHIN_LEN * Math.cos(kneeFlex), -SHIN_LEN * Math.sin(kneeFlex));
  _ikA3.set(-1, 0, 0);
  _ikA1.copy(_ikH0).normalize();
  _ikA2.crossVectors(_ikA3, _ikA1).normalize();

  if (poleLocalOverride && poleLocalOverride.lengthSq() > 1e-5) {
    _ikPole.copy(poleLocalOverride).normalize();
  } else {
    const highLift = THREE.MathUtils.clamp((_ikDir.y + 0.25) / 1.1, 0, 1);
    _ikPole
      .set(
        sideSign * (poleOutward + highLift * 0.04),
        0.22 + highLift * 0.92,
        Math.max(0.18, 0.98 - highLift * 0.72)
      )
      .normalize();
  }
  _ikB1.copy(_ikDir);
  _ikB2.copy(_ikPole).addScaledVector(_ikB1, -_ikPole.dot(_ikB1));
  if (_ikB2.lengthSq() < 1e-4) {
    _ikPole.set(sideSign * 0.05, 0.98, 0.08).normalize();
    _ikB2.copy(_ikPole).addScaledVector(_ikB1, -_ikPole.dot(_ikB1));
  }
  _ikB2.normalize();
  _ikB3.crossVectors(_ikB1, _ikB2).normalize();

  _ikMa.makeBasis(_ikA3, _ikA1, _ikA2).transpose();
  _ikMb.makeBasis(_ikB3, _ikB1, _ikB2);
  _ikR.multiplyMatrices(_ikMb, _ikMa);
  _ikQuat.setFromRotationMatrix(_ikR);

  hip.quaternion.slerp(_ikQuat, weight);
  knee.rotation.x = THREE.MathUtils.lerp(knee.rotation.x, kneeFlex, weight);

  if (footLevelWeight > 0.002) {
    hip.updateMatrixWorld(true);
    root.getWorldQuaternion(_rootWorldQ);
    knee.getWorldQuaternion(_kneeWorldQ);
    _footEuler.set(footPitch, footYaw, 0, 'YXZ');
    _desiredFootWorldQ.setFromEuler(_footEuler);
    _desiredFootWorldQ.premultiply(_rootWorldQ);
    _targetFootLocalQ.copy(_kneeWorldQ).invert().multiply(_desiredFootWorldQ);
    foot.quaternion.slerp(_targetFootLocalQ, footLevelWeight);
  }
}

function resetTargets() {
  TARGET.pelvisX = 0;
  TARGET.pelvisY = 0;
  TARGET.pelvisYaw = 0;
  TARGET.pelvisPitch = 0;
  TARGET.pelvisRoll = 0;
  TARGET.spinePitch = 0;
  TARGET.spineYaw = 0;
  TARGET.chestPitch = 0;
  TARGET.chestYaw = 0;
  TARGET.chestRoll = 0;
  TARGET.headPitch = 0;
  TARGET.headYaw = 0;
  TARGET.lShoulderX = 0;
  TARGET.lShoulderZ = 0.08;
  TARGET.lElbowX = -0.2;
  TARGET.lHandX = 0;
  TARGET.rShoulderX = 0;
  TARGET.rShoulderZ = -0.08;
  TARGET.rElbowX = -0.2;
  TARGET.rHandX = 0;
  TARGET.lHipX = 0;
  TARGET.lHipY = 0;
  TARGET.lHipZ = 0;
  TARGET.lKneeX = 0.04;
  TARGET.lFootX = 0;
  TARGET.rHipX = 0;
  TARGET.rHipY = 0;
  TARGET.rHipZ = 0;
  TARGET.rKneeX = 0.04;
  TARGET.rFootX = 0;
  TARGET.rollPivotY = 0.94;
  TARGET.rollPivotX = 0;
  TARGET.rollPivotYRot = 0;
  TARGET.rollPivotZ = 0;
}

export function createAnimRuntime(): AnimRuntimeState {
  return {
    gaitPhase: 0,
    idleTime: 0,
    stateTime: 0,
    lastState: 'IDLE',
    transitionTimer: 0,
    transitionDuration: 0.2,
    idleQuirkType: 0,
    jumpLaunchFoot: 0,
    climbProgress: 0,
    climbMode: 'TALL',
    climbFromAir: false,
    climbMirror: 1,
    climbVariant: 0,
    climbLeftHandWorld: new THREE.Vector3(),
    climbRightHandWorld: new THREE.Vector3(),
    climbTrailFootStartWorld: new THREE.Vector3(),
    climbLeadFootTopWorld: new THREE.Vector3(),
    climbTrailFootEndWorld: new THREE.Vector3(),
    climbStartY: 0,
    climbLedgeTopY: 0,
    climbRelTop: 0,
    turnLean: 0,
    headLookYaw: 0,
    smoothSpeed: 0,
    smoothMoveFwd: 1,
    smoothMoveLeft: 0,
    basePelvisY: 0,
    pelvisIkDrop: 0,
    lFootSurfaceY: 0,
    rFootSurfaceY: 0,
    lFootTargetY: 0,
    rFootTargetY: 0,
    lFootIkBlend: 0,
    rFootIkBlend: 0,
    lInSwing: false,
    rInSwing: false,
    lSwingStartSurfY: 0,
    rSwingStartSurfY: 0,
    lStanceLockSurfY: 0,
    rStanceLockSurfY: 0,
    smoothStairSlope: 0,
    ikInitialized: false,
    rootPosInit: false,
    lastRootPosX: 0,
    lastRootPosZ: 0,
    lWorldPinX: 0,
    lWorldPinZ: 0,
    lPinValid: false,
    lSwingOriginX: 0,
    lSwingOriginZ: 0,
    lWasSwinging: false,
    rWorldPinX: 0,
    rWorldPinZ: 0,
    rPinValid: false,
    rSwingOriginX: 0,
    rSwingOriginZ: 0,
    rWasSwinging: false,
    landSpring: 0,
    landSpringVel: 0,
    prevLandingImpact: 0,
    ragPitch: 0,
    ragYaw: 0,
    ragRoll: 0,
    ragPitchVel: 0,
    ragYawVel: 0,
    ragRollVel: 0,
    ragSettlePitch: 0,
    ragSettleRoll: 0,
    ragInitialized: false,
    ragLandImpactRecorded: false,
    ragBounceInit: false,
    ragSlapFired: false,
    ragImpactY: 0,
    ragImpactVelY: 0,
    ragSlapAmt: 0,
    bagPitch: 0,
    bagPitchVel: 0,
    bagRoll: 0,
    bagRollVel: 0,
    bagYaw: 0,
    bagYawVel: 0,
    bagY: 0,
    bagYVel: 0,
    bagX: 0,
    bagXVel: 0,
    bagZ: 0,
    bagZVel: 0,
    prevVelX: 0,
    prevVelY: 0,
    prevVelZ: 0,
    bagPrevChestY: 0,
    bagInit: false,
    doorReachWeight: 0,
    doorReachSide: -1,
    doorHandInit: false,
    doorHandTarget: new THREE.Vector3(),
    ladderSlideBlend: 0,
    combatGuardBlend: 0,
    armSpringInit: false,
    lArmSpringPos: new THREE.Vector3(0.08, 0.175, 0.21),
    lArmSpringVel: new THREE.Vector3(),
    rArmSpringPos: new THREE.Vector3(-0.095, 0.155, 0.145),
    rArmSpringVel: new THREE.Vector3(),
    combatTorsoPitchSpring: 0,
    combatTorsoPitchVel: 0,
    combatTorsoYawSpring: 0,
    combatTorsoYawVel: 0,
    combatPrevVelX: 0,
    combatPrevVelZ: 0,
    combatVelInit: false,
    lStandFootOffX: 0,
    lStandFootOffZ: 0,
    rStandFootOffX: 0,
    rStandFootOffZ: 0,
    lastCombatStrikeId: 0,
    lastCombatImpactSeq: 0,
    combatSlipBlend: 0,
    lastKickStrikeId: 0,
    lastKickImpactSeq: 0,
    kickHitActive: false,
    kickHitAtP: 1,
    kickHitPointWorld: new THREE.Vector3(),
    kickHitNormalWorld: new THREE.Vector3(0, 0, -1),
    rLegRecoilPos: new THREE.Vector3(),
    rLegRecoilVel: new THREE.Vector3(),
  };
}

export function updatePlayerAnimation(
  joints: PlayerJoints,
  anim: AnimRuntimeState,
  input: AnimPoseInput
): void {
  const {
    state,
    moveBlendRatio,
    sprintMeter,
    velX,
    velZ,
    verticalSpeed,
    yawRate,
    muscle,
    fat,
    dt,
    playerWorldY,
    physicsWorldY,
    landingImpact,
    landingImpactSide,
    landHardDuration,
    ragdollDirX,
    ragdollDirZ,
    ragdollOnGround,
    ragdollRecoverTime,
    ragdollRecoverDuration,
    ragdollImpactSpeed,
    ladder,
    doorReach,
    doorBargeProgress = 0,
    doorBargeSide = -1,
    doorBargeStrength = 1,
    combatGuard = false,
    punchProgress = 0,
    punchType = 'RIGHT_CROSS',
    combatTargetWorld = null,
    combatStrikeId = 0,
    combatImpactSeq = 0,
    combatImpactSide = -1,
    combatImpactDirWorld = null,
    combatImpactStrength = 0,
    combatTargetLower = false,
    combatSlip = 0,
    sampleSurfaceHeight,
    sampleKickObstacle,
    updateDuffelPhysics,
  } = input;

  if (state !== anim.lastState) {
    const prev = anim.lastState;
    const isAction = (s: MovementState) =>
      s === 'CROUCH_IDLE' ||
      s === 'CROUCH_WALK' ||
      s === 'LADDER_CLIMB' ||
      s === 'RAGDOLL_FALL' ||
      s === 'JUMP' ||
      s === 'FALL' ||
      s === 'EXHAUSTED' ||
      s === 'EXHAUSTED_WALK';
    if (prev === 'LAND_HARD' && state !== 'LAND_HARD') {
      const wrapPi = (a: number) => Math.atan2(Math.sin(a), Math.cos(a));
      joints.rollPivot.rotation.x = wrapPi(joints.rollPivot.rotation.x);
      joints.rollPivot.rotation.y = wrapPi(joints.rollPivot.rotation.y);
      joints.rollPivot.rotation.z = wrapPi(joints.rollPivot.rotation.z);
    }
    let transDur = 0.24;
    if (
      state === 'JUMP_LAUNCH' ||
      state === 'LAND_HARD' ||
      state === 'SKID_TURN' ||
      state === 'WALL_SLAM'
    ) {
      transDur = state === 'WALL_SLAM' ? 0.05 : 0.08;
    } else if (prev === 'LAND_HARD') {
      transDur = 0.16;
    } else if (state === 'CLIMB' || state === 'CLIMB_VAULT') {
      transDur = 0.09;
    } else if ((prev === 'WALK' && state === 'RUN') || (prev === 'RUN' && state === 'WALK')) {
      transDur = 0.22;
    } else if (isAction(state) || isAction(prev)) {
      transDur = 0.26;
    }
    anim.transitionDuration = transDur;
    anim.transitionTimer = transDur;
    anim.stateTime = 0;
    anim.lastState = state;
    if (state !== 'RAGDOLL_FALL') {
      anim.ragInitialized = false;
      anim.ragLandImpactRecorded = false;
      anim.ragBounceInit = false;
      anim.ragSlapFired = false;
      anim.ragImpactY = 0;
      anim.ragImpactVelY = 0;
      anim.ragSlapAmt = 0;
    }
  } else {
    anim.stateTime += dt;
  }
  if (anim.transitionTimer > 0) {
    anim.transitionTimer = Math.max(0, anim.transitionTimer - dt);
  }
  anim.idleTime += dt;
  anim.ladderSlideBlend = THREE.MathUtils.damp(
    anim.ladderSlideBlend,
    state === 'LADDER_CLIMB' && ladder?.sliding ? 1 : 0,
    12,
    dt
  );
  if (anim.ladderSlideBlend < 0.004) anim.ladderSlideBlend = 0;

  resetTargets();

  const muscleFactor = muscle / 100;
  const fatFactor = fat / 100;
  const latFlare = 0.048 + muscleFactor * 0.155 + fatFactor * 0.21;
  TARGET.lShoulderZ = latFlare;
  TARGET.rShoulderZ = -latFlare;

  let blendLambda = 16;
  let climbHandWeight = 0;
  let climbHandPitch = 0;
  let useDirectRagdollOrientation = false;
  let useDirectRagdollHeight = false;

  let footIkMode: 'NONE' | 'STAND' | 'GAIT' | 'CLIMB_LOW' | 'CLIMB_TALL' | 'VAULT_LOW' = 'NONE';
  let kineticGaitWeight = 0;
  let kineticCrouching = false;
  let kineticAmplitude = 1;
  let kineticPoleOutward = 0.03;
  let kineticDuty = 0.56;
  let kineticRunMix = 0;

  // Track smooth speed & body-relative movement direction for fluid locomotion blending
  const horizSpeed = input.forceSpeed !== undefined ? input.forceSpeed : Math.hypot(velX, velZ);
  anim.smoothSpeed =
    input.forceSpeed !== undefined
      ? input.forceSpeed
      : THREE.MathUtils.damp(anim.smoothSpeed, horizSpeed, 11, dt);

  if (input.forceMoveFwd !== undefined && input.forceMoveLeft !== undefined) {
    anim.smoothMoveFwd = input.forceMoveFwd;
    anim.smoothMoveLeft = input.forceMoveLeft;
  } else if (horizSpeed > 0.14) {
    const rootYaw = joints.root.rotation.y;
    const sinY = Math.sin(rootYaw);
    const cosY = Math.cos(rootYaw);
    const invSpeed = 1 / horizSpeed;
    const rawFwd = THREE.MathUtils.clamp((velX * sinY + velZ * cosY) * invSpeed, -1, 1);
    const rawLeft = THREE.MathUtils.clamp((velX * cosY - velZ * sinY) * invSpeed, -1, 1);
    anim.smoothMoveFwd = THREE.MathUtils.damp(anim.smoothMoveFwd, rawFwd, 12, dt);
    anim.smoothMoveLeft = THREE.MathUtils.damp(anim.smoothMoveLeft, rawLeft, 12, dt);
  } else {
    anim.smoothMoveFwd = THREE.MathUtils.damp(anim.smoothMoveFwd, 1, 7, dt);
    anim.smoothMoveLeft = THREE.MathUtils.damp(anim.smoothMoveLeft, 0, 7, dt);
  }

  // Detect stair/ramp slope along travel direction (+ = ascending, - = descending)
  let rawStairSlope = 0;
  if (
    sampleSurfaceHeight &&
    (horizSpeed > 0.08 ||
      state === 'WALK' ||
      state === 'RUN' ||
      state === 'CROUCH_WALK' ||
      state === 'EXHAUSTED_WALK')
  ) {
    const rootYaw = joints.root.rotation.y;
    const sinY = Math.sin(rootYaw);
    const cosY = Math.cos(rootYaw);
    const tDirX = sinY * anim.smoothMoveFwd + cosY * anim.smoothMoveLeft;
    const tDirZ = cosY * anim.smoothMoveFwd - sinY * anim.smoothMoveLeft;
    const tLen = Math.hypot(tDirX, tDirZ);
    if (tLen > 0.05) {
      const dx = tDirX / tLen;
      const dz = tDirZ / tLen;
      _travelDirWorld.set(dx, 0, dz);
      const rx = joints.root.position.x;
      const rz = joints.root.position.z;
      const refY = Math.max(playerWorldY, physicsWorldY);
      const hAhead = sampleSurfaceHeight(rx + dx * 0.44, rz + dz * 0.44, refY);
      const hBehind = sampleSurfaceHeight(rx - dx * 0.44, rz - dz * 0.44, refY);
      const validAhead = hAhead >= refY - 0.54 && hAhead <= refY + 0.42 ? hAhead : refY;
      const validBehind = hBehind >= refY - 0.54 && hBehind <= refY + 0.42 ? hBehind : refY;
      rawStairSlope = THREE.MathUtils.clamp((validAhead - validBehind) / 0.88, -1, 1);
      if (Math.abs(rawStairSlope) < 0.08) rawStairSlope = 0;
    }
  } else {
    _travelDirWorld.set(Math.sin(joints.root.rotation.y), 0, Math.cos(joints.root.rotation.y));
  }
  anim.smoothStairSlope = THREE.MathUtils.damp(anim.smoothStairSlope, rawStairSlope, 10, dt);

  switch (state) {
    case 'IDLE': {
      // Relaxed GTA San Andreas street stance with subtle organic weight shift & breath lag
      const breath = Math.sin(anim.idleTime * 1.65);
      const breathLag = Math.sin(anim.idleTime * 1.65 - 0.45);
      const sway = Math.sin(anim.idleTime * 0.68);
      TARGET.pelvisX = -0.011 + sway * 0.007;
      TARGET.pelvisY = -0.012 + breath * 0.005;
      TARGET.pelvisRoll = -0.014 + sway * 0.018;
      TARGET.pelvisYaw = -0.11 + sway * 0.025;
      TARGET.spineYaw = 0.065 - sway * 0.015;
      TARGET.spinePitch = 0.018 - muscleFactor * 0.018;
      TARGET.chestPitch = 0.016 - muscleFactor * 0.042 + breath * 0.013;
      TARGET.chestYaw = 0.045;
      TARGET.chestRoll = 0.01 - sway * 0.012;
      TARGET.headYaw = 0.03 + anim.headLookYaw * 0.58;
      TARGET.headPitch = breath * 0.014;

      TARGET.lShoulderX = 0.025 + breathLag * 0.016;
      TARGET.rShoulderX = -0.035 + breathLag * 0.016;
      TARGET.lElbowX = -0.26 + breathLag * 0.025;
      TARGET.rElbowX = -0.22 - breathLag * 0.02;
      TARGET.lHandX = 0.08 + breathLag * 0.02;
      TARGET.rHandX = 0.06 - breathLag * 0.02;

      TARGET.lHipX = -0.055;
      TARGET.lHipY = 0.04;
      TARGET.lHipZ = 0.024;
      TARGET.lKneeX = 0.1;
      TARGET.lFootX = -0.04;

      TARGET.rHipX = 0.055;
      TARGET.rHipY = -0.04;
      TARGET.rHipZ = -0.024;
      TARGET.rKneeX = 0.07;
      TARGET.rFootX = -0.045;

      blendLambda = 9.5;
      footIkMode = 'STAND';
      break;
    }

    case 'IDLE_QUIRK': {
      const prog = THREE.MathUtils.clamp(anim.stateTime / 2.2, 0, 1);
      const envelope = Math.sin(prog * Math.PI);
      const look = Math.sin(prog * Math.PI * 2);

      TARGET.pelvisY = -0.014;
      TARGET.pelvisYaw = -0.15;
      TARGET.spineYaw = 0.1;
      TARGET.lHipX = -0.05;
      TARGET.lHipY = 0.035;
      TARGET.lHipZ = 0.022;
      TARGET.lKneeX = 0.11;
      TARGET.rHipX = 0.05;
      TARGET.rHipY = -0.035;
      TARGET.rHipZ = -0.022;
      TARGET.rKneeX = 0.08;
      TARGET.lElbowX = -0.22;
      TARGET.rElbowX = -0.19;

      if (anim.idleQuirkType % 2 === 0) {
        TARGET.headYaw = look * 0.24;
        TARGET.chestYaw = 0.04 + look * 0.045;
      } else {
        const lift =
          THREE.MathUtils.smoothstep(prog, 0.08, 0.28) * (1 - THREE.MathUtils.smoothstep(prog, 0.72, 0.94));
        const scratch = Math.sin(anim.stateTime * 11.0) * 0.08 * lift;
        TARGET.headYaw = -0.12 * envelope;
        TARGET.headPitch = 0.08 * envelope;
        TARGET.rShoulderX = -1.68 * lift + scratch * 0.35;
        TARGET.rShoulderZ = -latFlare - 0.14 * lift;
        TARGET.rElbowX = -0.19 - 1.48 * lift + scratch;
        TARGET.rHandX = 0.25 * lift;
      }
      blendLambda = 8;
      footIkMode = 'STAND';
      break;
    }

    case 'WALK':
    case 'RUN': {
      // Continuous San Andreas swagger + 2D directional Foot-Kinetics locomotion (fwd, back, left, right, diagonals)
      const speedVal = Math.max(anim.smoothSpeed, moveBlendRatio * 0.72);
      const backMix = THREE.MathUtils.smoothstep(-anim.smoothMoveFwd, 0.12, 0.55);
      const strafeMix = THREE.MathUtils.clamp(Math.abs(anim.smoothMoveLeft) * 1.15, 0, 1);
      const strafeDom = THREE.MathUtils.clamp(
        Math.abs(anim.smoothMoveLeft) - Math.abs(anim.smoothMoveFwd) * 0.45,
        0,
        1
      );

      // Backward movement is strictly capped to walk (no running backwards)
      const rawRunMix =
        state === 'WALK'
          ? THREE.MathUtils.smoothstep(speedVal, 1.5, 2.95) * 0.25
          : THREE.MathUtils.smoothstep(speedVal, 1.38, 2.95);
      const runMix = rawRunMix * (1 - backMix * 0.96);

      const walkAmp = THREE.MathUtils.clamp(speedVal / 1.18, 0.42, 1.02);
      const amp = THREE.MathUtils.lerp(walkAmp, 1.0, runMix);

      const dutyStance = THREE.MathUtils.lerp(0.56, 0.42, runMix);
      const strideFwdCur = THREE.MathUtils.lerp(0.305, 0.39, runMix);
      const strideBackCur = 0.265;
      const strideSideCur = THREE.MathUtils.lerp(0.185, 0.255, runMix);

      // Match gait cadence cleanly to ground travel speed so planted feet never slide
      const baseFreq = THREE.MathUtils.clamp(
        computeSpeedMatchedGaitFreq(
          Math.max(0.45, speedVal),
          anim.smoothMoveFwd,
          anim.smoothMoveLeft,
          strideFwdCur,
          strideBackCur,
          strideSideCur,
          dutyStance,
          amp
        ),
        3.8,
        16.5
      );
      anim.gaitPhase += dt * baseFreq;

      // In computeFootKineticStep: left foot is at +stride when cos(phase)=+1 and mid-stance when sin(phase)=+1
      const s = Math.sin(anim.gaitPhase);
      const c = Math.cos(anim.gaitPhase);
      const sTorso = Math.sin(anim.gaitPhase - 0.18);
      const cTorso = Math.cos(anim.gaitPhase - 0.18);
      const cArm = Math.cos(anim.gaitPhase - 0.24);
      const sElbow = Math.sin(anim.gaitPhase - 0.42);
      const cWrist = Math.cos(anim.gaitPhase - 0.56);

      // Direction sign flips upper-body swing naturally when backpedaling
      const fwdSwingSign = THREE.MathUtils.lerp(1, -0.78, backMix) * (1 - strafeDom * 0.62);
      const dirLeft = anim.smoothMoveLeft;

      // Walk upper-body & pelvis targets (lower pelvis guarantees knees stay flexed at full stride reach)
      const wPelvisX = s * 0.022 * amp + dirLeft * 0.014 * strafeMix;
      const wPelvisY =
        -0.072 +
        Math.abs(s) * 0.024 * amp -
        backMix * 0.014 -
        strafeDom * 0.01;
      const wPelvisRoll =
        -s * 0.036 * amp + dirLeft * 0.058 * strafeDom;
      const wPelvisYaw =
        c * 0.105 * amp * fwdSwingSign + dirLeft * 0.26 * strafeDom;

      const wSpinePitch =
        THREE.MathUtils.lerp(0.024 - muscleFactor * 0.012, -0.052, backMix) +
        strafeDom * 0.022;
      const wSpineYaw = -dirLeft * 0.13 * strafeDom;
      const wChestPitch =
        THREE.MathUtils.lerp(0.014 - muscleFactor * 0.03, -0.018, backMix);
      const wChestYaw =
        -cTorso * 0.135 * amp * fwdSwingSign +
        backMix * 0.08 -
        dirLeft * 0.14 * strafeDom;
      const wChestRoll =
        sTorso * 0.03 * amp - dirLeft * 0.042 * strafeDom;

      const wHeadPitch = THREE.MathUtils.lerp(-0.012, 0.04, backMix);
      const wHeadYaw =
        backMix * 0.16 + anim.headLookYaw * THREE.MathUtils.lerp(0.5, 0.35, backMix);

      // Fallback FK leg targets (Foot Kinetics IK overrides hips/knees/ankles with exact 2-bone IK)
      const wLHipX = -c * 0.38 * amp * fwdSwingSign;
      const wLKneeX = 0.14 + Math.max(0, -s) * 0.42 * amp;
      const wLFootX = c * 0.18 * amp * fwdSwingSign;
      const wRHipX = c * 0.38 * amp * fwdSwingSign;
      const wRKneeX = 0.14 + Math.max(0, s) * 0.42 * amp;
      const wRFootX = -c * 0.18 * amp * fwdSwingSign;

      // Expressive arms: forward swagger vs backward balance guard vs sideways lateral counter-balance
      const armAmp = THREE.MathUtils.lerp(0.3, 0.2, backMix) * (1 - strafeDom * 0.45);
      const wArmBaseX = THREE.MathUtils.lerp(0.015, -0.08, backMix) - strafeDom * 0.04;
      const wElbowBase = THREE.MathUtils.lerp(-0.24, -0.46, backMix) - strafeDom * 0.12;
      const wLShoulderX = cArm * armAmp * amp + wArmBaseX;
      const wLElbowX = wElbowBase - Math.max(0, -sElbow) * 0.12 * amp;
      const wLHandX = 0.07 + cWrist * 0.07 * amp;
      const wRShoulderX = -cArm * armAmp * amp + wArmBaseX;
      const wRElbowX = wElbowBase - Math.max(0, sElbow) * 0.12 * amp;
      const wRHandX = 0.07 - cWrist * 0.07 * amp;

      // Run targets (forward / diagonal / sideways jog; backward never reaches run)
      const rPelvisX = s * 0.024 + anim.turnLean * 0.016;
      const rPelvisY = -0.106 + Math.abs(s) * 0.044;
      const rPelvisRoll = -s * 0.042 + anim.turnLean * 0.11 + dirLeft * 0.05 * strafeDom;
      const rPelvisYaw = c * 0.135 * (1 - strafeDom * 0.5) + dirLeft * 0.32 * strafeDom;
      const rSpinePitch = 0.105 * (1 - strafeDom * 0.35);
      const rChestPitch = 0.032 - muscleFactor * 0.02;
      const rChestYaw = -cTorso * 0.19 * (1 - strafeDom * 0.45) - dirLeft * 0.18 * strafeDom;
      const rChestRoll = sTorso * 0.036 - anim.turnLean * 0.06 - dirLeft * 0.04 * strafeDom;
      const rHeadPitch = -0.09;

      const rSagScale = 1 - strafeDom * 0.46;
      const rLHipX = -c * 0.67 * rSagScale - 0.045;
      const rLKneeX = Math.max(0.14, 0.38 - s * 0.5 + Math.max(0, -c) * 0.14);
      const rLFootX = c * 0.25 - s * 0.07 - 0.06;
      const rRHipX = c * 0.67 * rSagScale - 0.045;
      const rRKneeX = Math.max(0.14, 0.38 + s * 0.5 + Math.max(0, c) * 0.14);
      const rRFootX = -c * 0.25 + s * 0.07 - 0.06;

      const rLShoulderX = cArm * 0.54 * rSagScale + 0.04;
      const rLElbowX = -0.58 - Math.max(0, -sElbow) * 0.3 + Math.max(0, sElbow) * 0.14;
      const rLHandX = 0.06 + cWrist * 0.11;
      const rRShoulderX = -cArm * 0.54 * rSagScale + 0.04;
      const rRElbowX = -0.58 - Math.max(0, sElbow) * 0.3 + Math.max(0, -sElbow) * 0.14;
      const rRHandX = 0.06 - cWrist * 0.11;

      const L = THREE.MathUtils.lerp;
      TARGET.pelvisX = L(wPelvisX, rPelvisX, runMix);
      TARGET.pelvisY = L(wPelvisY, rPelvisY, runMix);
      TARGET.pelvisRoll = L(wPelvisRoll, rPelvisRoll, runMix);
      TARGET.pelvisYaw = L(wPelvisYaw, rPelvisYaw, runMix);
      const stairLean = anim.smoothStairSlope * 0.14;
      TARGET.spinePitch = L(wSpinePitch, rSpinePitch, runMix) + stairLean;
      TARGET.spineYaw = L(wSpineYaw, -dirLeft * 0.14 * strafeDom, runMix);
      TARGET.chestPitch = L(wChestPitch, rChestPitch, runMix) + stairLean * 0.35;
      TARGET.chestYaw = L(wChestYaw, rChestYaw, runMix);
      TARGET.chestRoll = L(wChestRoll, rChestRoll, runMix);
      TARGET.headPitch = L(wHeadPitch, rHeadPitch, runMix) - stairLean * 0.65;
      TARGET.headYaw = L(wHeadYaw, anim.headLookYaw * 0.35, runMix);

      const footOutBias = L(0.055, 0.03, runMix);
      TARGET.lHipX = L(wLHipX, rLHipX, runMix);
      TARGET.lHipY = footOutBias;
      TARGET.lHipZ = 0.024 + Math.max(0, c * dirLeft) * 0.18 * strafeDom;
      TARGET.lKneeX = L(wLKneeX, rLKneeX, runMix);
      TARGET.lFootX = L(wLFootX, rLFootX, runMix);

      TARGET.rHipX = L(wRHipX, rRHipX, runMix);
      TARGET.rHipY = -footOutBias;
      TARGET.rHipZ = -0.024 - Math.max(0, -c * dirLeft) * 0.18 * strafeDom;
      TARGET.rKneeX = L(wRKneeX, rRKneeX, runMix);
      TARGET.rFootX = L(wRFootX, rRFootX, runMix);

      const armFlareExtra = backMix * 0.045 + strafeDom * 0.065;
      TARGET.lShoulderX = L(wLShoulderX, rLShoulderX, runMix);
      TARGET.lShoulderZ = latFlare + armFlareExtra + L(0, 0.02, runMix) + s * 0.018 * (1 - runMix * 0.4);
      TARGET.lElbowX = L(wLElbowX, rLElbowX, runMix);
      TARGET.lHandX = L(wLHandX, rLHandX, runMix);

      TARGET.rShoulderX = L(wRShoulderX, rRShoulderX, runMix);
      TARGET.rShoulderZ = -latFlare - armFlareExtra - L(0, 0.02, runMix) + s * 0.018 * (1 - runMix * 0.4);
      TARGET.rElbowX = L(wRElbowX, rRElbowX, runMix);
      TARGET.rHandX = L(wRHandX, rRHandX, runMix);

      blendLambda = L(13.5, 17.5, runMix);
      footIkMode = 'GAIT';
      kineticGaitWeight = 1.0;
      kineticCrouching = false;
      kineticAmplitude = amp;
      kineticPoleOutward = 0.035 + strafeDom * 0.065;
      kineticDuty = dutyStance;
      kineticRunMix = runMix;
      break;
    }

    case 'SPRINT':
    case 'TAP_SPRINT': {
      const sprintBonus = Math.max(0, sprintMeter / 5.0 - 1.0);
      const isTap = state === 'TAP_SPRINT';
      const sprintSpeed = Math.max(isTap ? 5.6 : 4.5, anim.smoothSpeed);
      const sprintDuty = 0.35;
      const sprintStride = 0.415;
      const freq = THREE.MathUtils.clamp(
        computeSpeedMatchedGaitFreq(
          sprintSpeed,
          anim.smoothMoveFwd,
          anim.smoothMoveLeft,
          sprintStride,
          0.265,
          0.26,
          sprintDuty,
          1.0
        ),
        11.0,
        18.2
      );
      anim.gaitPhase += dt * freq;

      // Aligned strictly with computeFootKineticStep: c=+1 left foot leads, s=+1 left mid-stance
      const s = Math.sin(anim.gaitPhase);
      const c = Math.cos(anim.gaitPhase);
      const cTorso = Math.cos(anim.gaitPhase - 0.2);
      const cArm = Math.cos(anim.gaitPhase - 0.26);
      const sElbow = Math.sin(anim.gaitPhase - 0.52);
      const sWrist = Math.sin(anim.gaitPhase - 0.62);

      TARGET.pelvisX = s * 0.026 + anim.turnLean * 0.02;
      TARGET.pelvisY = -0.125 + Math.abs(s) * 0.056;
      TARGET.pelvisYaw = c * 0.165;
      TARGET.pelvisRoll = -s * 0.038 + anim.turnLean * 0.17;
      TARGET.spinePitch = (isTap ? 0.28 : 0.22) + anim.smoothStairSlope * 0.12;
      TARGET.chestPitch = 0.09;
      TARGET.chestYaw = -cTorso * 0.24;
      TARGET.chestRoll = s * 0.034 - anim.turnLean * 0.08;
      TARGET.headPitch = isTap ? -0.24 : -0.19;

      const stride = 0.92 + sprintBonus * 0.14;
      TARGET.lHipX = -c * stride - 0.1;
      TARGET.lKneeX = Math.max(0.14, 0.48 - s * 0.64);
      TARGET.lFootX = c * 0.3 - 0.1;

      TARGET.rHipX = c * stride - 0.1;
      TARGET.rKneeX = Math.max(0.14, 0.48 + s * 0.64);
      TARGET.rFootX = -c * 0.3 - 0.1;

      const armSwing = 0.88 + sprintBonus * 0.14;
      TARGET.lShoulderX = cArm * armSwing;
      TARGET.lElbowX = -0.58 - Math.max(0, -sElbow) * 0.36 + Math.max(0, sElbow) * 0.12;
      TARGET.lHandX = 0.06 + sWrist * 0.14;
      TARGET.rShoulderX = -cArm * armSwing;
      TARGET.rElbowX = -0.58 - Math.max(0, sElbow) * 0.36 + Math.max(0, -sElbow) * 0.12;
      TARGET.rHandX = 0.06 - sWrist * 0.14;
      blendLambda = 20;
      footIkMode = 'GAIT';
      kineticGaitWeight = 1.0;
      kineticCrouching = false;
      kineticAmplitude = 1.0;
      kineticPoleOutward = 0.045;
      kineticDuty = sprintDuty;
      kineticRunMix = 1.0;
      break;
    }

    case 'SKID_TURN': {
      TARGET.pelvisY = -0.13;
      TARGET.spinePitch = 0.22;
      TARGET.chestYaw = 0.3;
      TARGET.headPitch = -0.16;
      TARGET.lHipX = -0.42;
      TARGET.lKneeX = 0.52;
      TARGET.rHipX = 0.32;
      TARGET.rKneeX = 0.32;
      TARGET.lShoulderX = 0.42;
      TARGET.lShoulderZ = 0.38;
      TARGET.lElbowX = -0.65;
      TARGET.rShoulderX = -0.42;
      TARGET.rShoulderZ = -0.38;
      TARGET.rElbowX = -0.65;
      blendLambda = 20;
      footIkMode = 'STAND';
      break;
    }

    case 'EXHAUSTED': {
      const pant = Math.sin(anim.idleTime * 6.5);
      TARGET.pelvisY = -0.1;
      TARGET.spinePitch = 0.44 + pant * 0.04;
      TARGET.chestPitch = 0.22 + pant * 0.05;
      TARGET.headPitch = -0.34;
      TARGET.lShoulderX = -0.52;
      TARGET.lElbowX = -0.58;
      TARGET.rShoulderX = -0.52;
      TARGET.rElbowX = -0.58;
      TARGET.lHipX = -0.32;
      TARGET.lKneeX = 0.48;
      TARGET.rHipX = -0.2;
      TARGET.rKneeX = 0.35;
      blendLambda = 10;
      footIkMode = 'STAND';
      break;
    }

    case 'EXHAUSTED_WALK': {
      const exSpd = Math.max(0.85, anim.smoothSpeed || 1.35);
      const exDuty = 0.58;
      const freq = THREE.MathUtils.clamp(
        computeSpeedMatchedGaitFreq(
          exSpd,
          anim.smoothMoveFwd,
          anim.smoothMoveLeft,
          0.285,
          0.25,
          0.175,
          exDuty,
          0.92
        ),
        5.5,
        12.5
      );
      anim.gaitPhase += dt * freq;
      const s = Math.sin(anim.gaitPhase);
      const c = Math.cos(anim.gaitPhase);
      const pant = Math.sin(anim.idleTime * 6.2);
      const backMix = THREE.MathUtils.smoothstep(-anim.smoothMoveFwd, 0.12, 0.55);
      const strafeDom = THREE.MathUtils.clamp(
        Math.abs(anim.smoothMoveLeft) - Math.abs(anim.smoothMoveFwd) * 0.45,
        0,
        1
      );
      const fwdSwingSign = THREE.MathUtils.lerp(1, -0.75, backMix) * (1 - strafeDom * 0.55);

      TARGET.pelvisX = s * 0.024;
      TARGET.pelvisY = -0.105 + Math.abs(s) * 0.026;
      TARGET.pelvisRoll = -s * 0.058 + anim.smoothMoveLeft * 0.04 * strafeDom;
      TARGET.pelvisYaw = c * 0.095 * fwdSwingSign + anim.smoothMoveLeft * 0.18 * strafeDom;
      TARGET.spinePitch = THREE.MathUtils.lerp(0.36, 0.18, backMix) + pant * 0.03;
      TARGET.chestPitch = THREE.MathUtils.lerp(0.18, 0.08, backMix) + pant * 0.035;
      TARGET.chestYaw = -c * 0.13 * fwdSwingSign - anim.smoothMoveLeft * 0.12 * strafeDom;
      TARGET.headPitch = THREE.MathUtils.lerp(-0.3, -0.14, backMix);

      TARGET.lHipX = -c * 0.3 * fwdSwingSign - 0.1;
      TARGET.lKneeX = Math.max(0.18, 0.38 - s * 0.3);
      TARGET.lFootX = c * 0.14 * fwdSwingSign - 0.12;

      TARGET.rHipX = c * 0.3 * fwdSwingSign - 0.1;
      TARGET.rKneeX = Math.max(0.18, 0.38 + s * 0.3);
      TARGET.rFootX = -c * 0.14 * fwdSwingSign - 0.12;

      TARGET.lShoulderX = 0.14 + c * 0.22;
      TARGET.lElbowX = -0.28;
      TARGET.rShoulderX = 0.14 - c * 0.22;
      TARGET.rElbowX = -0.28;

      blendLambda = 12;
      footIkMode = 'GAIT';
      kineticGaitWeight = 0.96;
      kineticCrouching = false;
      kineticAmplitude = 0.92;
      kineticPoleOutward = 0.04;
      kineticDuty = exDuty;
      kineticRunMix = 0;
      break;
    }

    case 'CROUCH_IDLE': {
      // Deeper crouch & more angled forward/side torso rotation
      const breath = Math.sin(anim.idleTime * 2.3);
      TARGET.pelvisY = -0.51 + breath * 0.008;
      TARGET.pelvisYaw = -0.24;
      TARGET.spinePitch = 0.56;
      TARGET.spineYaw = 0.08;
      TARGET.chestPitch = 0.24;
      TARGET.chestYaw = 0.16;
      TARGET.headPitch = -0.62;
      TARGET.headYaw = anim.headLookYaw * 0.35 - 0.08;
      TARGET.lHipX = -1.26;
      TARGET.lHipZ = 0.1;
      TARGET.lKneeX = 2.18;
      TARGET.lFootX = -0.92;
      TARGET.rHipX = -1.08;
      TARGET.rHipZ = -0.1;
      TARGET.rKneeX = 2.02;
      TARGET.rFootX = -0.94;
      TARGET.lShoulderX = -0.28;
      TARGET.lElbowX = -0.92;
      TARGET.rShoulderX = -0.28;
      TARGET.rElbowX = -0.92;
      blendLambda = 14;
      footIkMode = 'STAND';
      kineticPoleOutward = 0.16;
      break;
    }

    case 'CROUCH_WALK': {
      // Directional stealth crouch walk (forward, backward, sideways, diagonals) driven by Foot Kinetics IK
      const backMix = THREE.MathUtils.smoothstep(-anim.smoothMoveFwd, 0.12, 0.55);
      const strafeDom = THREE.MathUtils.clamp(
        Math.abs(anim.smoothMoveLeft) - Math.abs(anim.smoothMoveFwd) * 0.45,
        0,
        1
      );
      const crouchSpd = Math.max(0.75, anim.smoothSpeed || 1.38);
      const crouchDuty = 0.58;
      const freq = THREE.MathUtils.clamp(
        computeSpeedMatchedGaitFreq(
          crouchSpd,
          anim.smoothMoveFwd,
          anim.smoothMoveLeft,
          0.255,
          0.22,
          0.16,
          crouchDuty,
          1.0
        ),
        6.0,
        14.2
      );
      anim.gaitPhase += dt * freq;
      const s = Math.sin(anim.gaitPhase);
      const c = Math.cos(anim.gaitPhase);
      const fwdSwingSign = THREE.MathUtils.lerp(1, -0.82, backMix) * (1 - strafeDom * 0.55);
      const dirLeft = anim.smoothMoveLeft;

      TARGET.pelvisX = s * 0.026 + dirLeft * 0.018 * strafeDom;
      TARGET.pelvisY =
        -0.505 +
        Math.abs(s) * 0.024 -
        backMix * 0.022 -
        strafeDom * 0.012;
      TARGET.pelvisRoll =
        -s * 0.038 + dirLeft * 0.072 * strafeDom;
      TARGET.pelvisYaw =
        THREE.MathUtils.lerp(-0.12, 0.06, backMix) +
        c * 0.14 * fwdSwingSign +
        dirLeft * 0.24 * strafeDom;

      TARGET.spinePitch = THREE.MathUtils.lerp(0.56, 0.4, backMix) + strafeDom * 0.02;
      TARGET.spineYaw = 0.05 - dirLeft * 0.12 * strafeDom;
      TARGET.chestPitch = THREE.MathUtils.lerp(0.24, 0.15, backMix);
      TARGET.chestYaw =
        THREE.MathUtils.lerp(0.12, 0.16, backMix) -
        c * 0.18 * fwdSwingSign -
        dirLeft * 0.16 * strafeDom;
      TARGET.chestRoll = s * 0.03 - dirLeft * 0.055 * strafeDom;

      TARGET.headPitch = THREE.MathUtils.lerp(-0.62, -0.45, backMix);
      TARGET.headYaw =
        backMix * 0.18 + anim.headLookYaw * THREE.MathUtils.lerp(0.35, 0.25, backMix);

      // Fallback FK crouch targets (Foot Kinetics IK overrides legs & ankles precisely)
      TARGET.lHipX = -1.22 - c * 0.34 * fwdSwingSign;
      TARGET.lHipZ = 0.09 + Math.max(0, dirLeft) * 0.06 * strafeDom;
      TARGET.lKneeX = 2.12 - s * 0.22;
      TARGET.lFootX = -0.88 + c * 0.18 * fwdSwingSign;

      TARGET.rHipX = -1.22 + c * 0.34 * fwdSwingSign;
      TARGET.rHipZ = -0.09 - Math.max(0, -dirLeft) * 0.06 * strafeDom;
      TARGET.rKneeX = 2.12 + s * 0.22;
      TARGET.rFootX = -0.88 - c * 0.18 * fwdSwingSign;

      const armSwing = THREE.MathUtils.lerp(0.3, 0.2, backMix) * (1 - strafeDom * 0.5);
      const baseShX = THREE.MathUtils.lerp(-0.24, -0.36, backMix);
      const baseElbX = THREE.MathUtils.lerp(-0.9, -1.04, backMix) + strafeDom * 0.1;
      TARGET.lShoulderX = baseShX + c * armSwing;
      TARGET.lShoulderZ = latFlare + strafeDom * 0.08 + backMix * 0.04;
      TARGET.lElbowX = baseElbX;
      TARGET.rShoulderX = baseShX - c * armSwing;
      TARGET.rShoulderZ = -latFlare - strafeDom * 0.08 - backMix * 0.04;
      TARGET.rElbowX = baseElbX;

      blendLambda = 16;
      footIkMode = 'GAIT';
      kineticGaitWeight = 1.0;
      kineticCrouching = true;
      kineticAmplitude = 1.0;
      kineticPoleOutward = 0.16;
      kineticDuty = crouchDuty;
      kineticRunMix = 0;
      break;
    }

    case 'JUMP_LAUNCH': {
      const rightFoot = anim.jumpLaunchFoot === 1;
      TARGET.pelvisY = -0.17;
      TARGET.spinePitch = 0.26;
      TARGET.lHipX = rightFoot ? -0.35 : -0.74;
      TARGET.lKneeX = rightFoot ? 0.64 : 1.18;
      TARGET.rHipX = rightFoot ? -0.74 : -0.35;
      TARGET.rKneeX = rightFoot ? 1.18 : 0.64;
      TARGET.lShoulderX = 0.36;
      TARGET.rShoulderX = 0.36;
      TARGET.lElbowX = -0.72;
      TARGET.rElbowX = -0.72;
      blendLambda = 28;
      break;
    }

    case 'JUMP': {
      const rise = THREE.MathUtils.clamp(verticalSpeed / 6.1, -0.4, 1);
      const rightFoot = anim.jumpLaunchFoot === 1;
      TARGET.pelvisY = 0.06;
      TARGET.spinePitch = 0.14;
      TARGET.headPitch = -0.08;
      TARGET.lHipX = rightFoot ? -0.26 : -0.94 * Math.max(0.35, rise);
      TARGET.lKneeX = rightFoot ? 0.56 : 1.28;
      TARGET.rHipX = rightFoot ? -0.94 * Math.max(0.35, rise) : -0.26;
      TARGET.rKneeX = rightFoot ? 1.28 : 0.56;
      TARGET.lShoulderX = -0.92;
      TARGET.lShoulderZ = 0.38;
      TARGET.lElbowX = -0.62;
      TARGET.rShoulderX = -0.62;
      TARGET.rShoulderZ = -0.36;
      TARGET.rElbowX = -0.8;
      blendLambda = 20;
      break;
    }

    case 'FALL': {
      const flail = Math.sin(anim.stateTime * 11.5) * 0.24;
      TARGET.pelvisY = 0.02;
      TARGET.spinePitch = 0.14;
      TARGET.headPitch = 0.18;
      TARGET.lHipX = -0.48 + flail * 0.55;
      TARGET.lKneeX = 0.78 + flail * 0.25;
      TARGET.rHipX = -0.34 - flail * 0.55;
      TARGET.rKneeX = 0.64 - flail * 0.25;
      TARGET.lShoulderX = -2.05 + flail;
      TARGET.lShoulderZ = 0.56;
      TARGET.lElbowX = -0.38;
      TARGET.rShoulderX = -1.95 - flail;
      TARGET.rShoulderZ = -0.56;
      TARGET.rElbowX = -0.38;
      blendLambda = 15;
      break;
    }

    case 'LADDER_CLIMB': {
      const rungPhase = ladder ? (playerWorldY - ladder.baseY) / 0.34 : 0;
      const sway = Math.sin(rungPhase * Math.PI);
      const exitP = ladder ? ladder.exitProgress : 0;
      const catchP = ladder?.airCatchProgress;

      if (exitP > 0) {
        const s1 = THREE.MathUtils.smoothstep(exitP, 0, 0.55);
        const s2 = THREE.MathUtils.smoothstep(exitP, 0.45, 1.0);
        TARGET.pelvisY = -0.08 * Math.sin(exitP * Math.PI);
        TARGET.spinePitch = 0.28 * (1 - s2);
        TARGET.chestPitch = 0.08 * (1 - s2);
        TARGET.headPitch = -0.15 * (1 - s2);
        TARGET.lHipX = -0.85 * Math.sin(s1 * Math.PI);
        TARGET.lKneeX = 1.25 * Math.sin(s1 * Math.PI) + 0.08;
        TARGET.rHipX = -0.65 * Math.sin(s2 * Math.PI);
        TARGET.rKneeX = 0.95 * Math.sin(s2 * Math.PI) + 0.08;
        TARGET.lShoulderX = -0.55 * (1 - s2);
        TARGET.rShoulderX = -0.55 * (1 - s2);
        blendLambda = 24;
      } else if (catchP !== undefined) {
        const p = THREE.MathUtils.clamp(catchP, 0, 1);
        const side = ladder?.airCatchSide ?? 1;
        const sev = ladder?.airCatchSeverity ?? 0.72;
        const leadIsLeft = side === 1;

        // Real-time snappy action beats (no slow-motion):
        // 1) 0.00-0.16: Fast arrest whip -> 2) 0.14-0.56: Dangle, sharp slip jolt, rapid scramble -> 3) 0.52-0.76: Foot plant & heave -> 4) 0.74-1.0: Crisp hoist
        const whipArc = Math.sin(THREE.MathUtils.clamp(p / 0.16, 0, 1) * Math.PI);
        const hangHold =
          THREE.MathUtils.smoothstep(p, 0.01, 0.1) * (1 - THREE.MathUtils.smoothstep(p, 0.68, 0.96));
        const oneArmTwist =
          THREE.MathUtils.smoothstep(p, 0.0, 0.09) * (1 - THREE.MathUtils.smoothstep(p, 0.34, 0.52));
        const slipJolt = Math.sin(THREE.MathUtils.clamp((p - 0.28) / 0.13, 0, 1) * Math.PI);
        const kickSwing = Math.sin(THREE.MathUtils.clamp((p - 0.08) / 0.32, 0, 1) * Math.PI);
        const hangSway = Math.sin(p * Math.PI * 5.5) * hangHold;
        const settleClimb = THREE.MathUtils.smoothstep(p, 0.72, 1.0);
        const chestHeave = Math.sin(p * Math.PI * 8.5) * 0.05 * hangHold;

        TARGET.pelvisX = THREE.MathUtils.lerp(
          side * 0.036 * oneArmTwist + Math.sin(p * Math.PI * 4.2) * 0.02 * hangHold,
          0,
          settleClimb
        );
        TARGET.pelvisY =
          THREE.MathUtils.lerp(-0.19 - sev * 0.06, -0.04, settleClimb) *
            (0.42 + 0.58 * hangHold + 0.58 * settleClimb) -
          slipJolt * 0.045;
        TARGET.pelvisPitch = 0.28 * whipArc - 0.24 * kickSwing * (1 - settleClimb);
        TARGET.pelvisRoll =
          side * (0.22 + sev * 0.08) * oneArmTwist +
          hangSway * 0.07 +
          sway * 0.045 * settleClimb;
        TARGET.pelvisYaw =
          -side * (0.38 + sev * 0.12) * oneArmTwist +
          hangSway * 0.085 -
          sway * 0.06 * settleClimb;

        TARGET.spinePitch = THREE.MathUtils.lerp(
          -0.26 * whipArc + 0.32 * kickSwing + slipJolt * 0.1,
          0.09,
          settleClimb
        );
        TARGET.chestPitch = THREE.MathUtils.lerp(0.22 * whipArc + chestHeave, 0.05, settleClimb);
        TARGET.chestYaw = side * 0.36 * oneArmTwist - hangSway * 0.065 + sway * 0.08 * settleClimb;
        TARGET.chestRoll = -side * 0.18 * oneArmTwist;
        TARGET.headPitch = THREE.MathUtils.lerp(-0.6 - slipJolt * 0.1, -0.24, settleClimb);
        TARGET.headYaw = side * 0.26 * oneArmTwist;

        // Free trailing arm whips wide on arrest before quickly snatching & slapping a lower rung
        const freeArmFlail = 1 - THREE.MathUtils.smoothstep(p, 0.1, 0.34);
        const leadShX = -2.68;
        const leadShZ = side * (latFlare + 0.06);
        const leadElbX = -0.14 - 0.22 * settleClimb;

        const trailShX = THREE.MathUtils.lerp(
          -2.45,
          -1.1 + Math.sin(p * Math.PI * 7.5) * 0.28,
          freeArmFlail
        );
        const trailShZ = -side * (latFlare + 0.12 + 0.56 * freeArmFlail);
        const trailElbX = THREE.MathUtils.lerp(-0.24, -0.62, freeArmFlail);

        TARGET.lShoulderX = leadIsLeft ? leadShX : trailShX;
        TARGET.lShoulderZ = leadIsLeft ? leadShZ : trailShZ;
        TARGET.lElbowX = leadIsLeft ? leadElbX : trailElbX;
        TARGET.rShoulderX = leadIsLeft ? trailShX : leadShX;
        TARGET.rShoulderZ = leadIsLeft ? trailShZ : leadShZ;
        TARGET.rElbowX = leadIsLeft ? trailElbX : leadElbX;

        // Legs whip backward fast on arrest, double-pedal energetically while hanging, then kick onto rungs
        const legStruggle = Math.sin(p * Math.PI * 7.4) * 0.26 * hangHold;
        const whipBack = Math.sin(THREE.MathUtils.clamp(p / 0.15, 0, 1) * Math.PI);
        const swingFwd = THREE.MathUtils.smoothstep(p, 0.11, 0.38) * (1 - settleClimb);

        const leadHipDangle =
          0.5 * whipBack - 0.54 * swingFwd + legStruggle - 0.36 * settleClimb;
        const trailHipDangle =
          0.34 * whipBack - 0.38 * swingFwd - legStruggle * 0.9 - 0.3 * settleClimb;
        const leadKneeDangle =
          0.24 + 0.94 * swingFwd + Math.max(0, -legStruggle) * 0.5 + slipJolt * 0.2;
        const trailKneeDangle =
          0.18 + 0.8 * swingFwd + Math.max(0, legStruggle) * 0.5 + slipJolt * 0.16;

        TARGET.lHipX = leadIsLeft ? leadHipDangle : trailHipDangle;
        TARGET.lHipZ = 0.09 * hangHold;
        TARGET.lKneeX = leadIsLeft ? leadKneeDangle : trailKneeDangle;
        TARGET.lFootX = 0.48 * hangHold;

        TARGET.rHipX = leadIsLeft ? trailHipDangle : leadHipDangle;
        TARGET.rHipZ = -0.09 * hangHold;
        TARGET.rKneeX = leadIsLeft ? trailKneeDangle : leadKneeDangle;
        TARGET.rFootX = 0.48 * hangHold;

        blendLambda = 28;
      } else if (ladder && (ladder.mountBlend ?? 1) < 0.995) {
        const m = THREE.MathUtils.clamp(ladder.mountBlend ?? 1, 0, 1);
        const arc = Math.sin(m * Math.PI);
        if (ladder.isTopMount) {
          TARGET.pelvisY = -0.04 - 0.2 * arc;
          TARGET.pelvisRoll = sway * 0.045 * m;
          TARGET.spinePitch = 0.34 * arc + 0.09 * m;
          TARGET.chestPitch = 0.12 * arc + 0.05 * m;
          TARGET.headPitch = 0.24 * arc - 0.24 * m;
          TARGET.lHipX = -0.68 * arc;
          TARGET.lKneeX = 1.12 * arc;
          TARGET.rHipX = -0.52 * arc;
          TARGET.rKneeX = 0.92 * arc;
          TARGET.lShoulderX = -1.25 * m;
          TARGET.rShoulderX = -1.25 * m;
        } else {
          TARGET.pelvisY = -0.04 - 0.06 * arc;
          TARGET.pelvisRoll = sway * 0.045 * m;
          TARGET.pelvisYaw = -0.1 * arc - sway * 0.06 * m;
          TARGET.spinePitch = 0.18 * arc + 0.09 * m;
          TARGET.chestPitch = 0.05;
          TARGET.chestYaw = 0.12 * arc + sway * 0.08 * m;
          TARGET.headPitch = -0.26 * Math.min(1, m * 1.4);
          TARGET.lShoulderX = -1.35 * m;
          TARGET.rShoulderX = -1.05 * m;
        }
        blendLambda = 24;
      } else {
        const sb = anim.ladderSlideBlend;
        TARGET.pelvisY = THREE.MathUtils.lerp(-0.04, -0.09, sb);
        TARGET.pelvisRoll = sway * 0.045 * (1 - sb);
        TARGET.pelvisYaw = -sway * 0.06 * (1 - sb);
        TARGET.spinePitch = THREE.MathUtils.lerp(0.09, -0.08, sb);
        TARGET.chestPitch = THREE.MathUtils.lerp(0.05, 0.09, sb);
        TARGET.chestYaw = sway * 0.08 * (1 - sb);
        TARGET.headPitch = THREE.MathUtils.lerp(-0.24, 0.22, sb);
        blendLambda = 24;
      }
      break;
    }

    case 'CLIMB': {
      const p = anim.climbProgress;
      const relTop = anim.climbRelTop;
      const fromAir = anim.climbFromAir;
      const mir = anim.climbMirror;
      const vary = anim.climbVariant;

      if (anim.climbMode === 'TALL') {
        const yawTwist = mir * (0.24 + vary * 0.14);
        const rollSway = mir * (0.17 + vary * 0.08);
        if (p < 0.24) {
          climbHandWeight = THREE.MathUtils.smoothstep(p, 0.01, 0.14);
          climbHandPitch = -0.58;
          const t = THREE.MathUtils.smoothstep(p / 0.24, 0, 1);
          const airSwing = fromAir ? Math.sin(t * Math.PI) : 0;
          TARGET.pelvisY = fromAir ? 0.05 * airSwing : -0.1 * t;
          TARGET.pelvisRoll = -rollSway * 0.85 * t;
          TARGET.pelvisYaw = -yawTwist * 0.4 * t;
          TARGET.spinePitch = 0.16 * t + 0.18 * airSwing;
          TARGET.spineYaw = yawTwist * 0.35 * t;
          TARGET.chestYaw = yawTwist * 0.65 * t;
          TARGET.chestRoll = rollSway * 0.72 * t;
          TARGET.headPitch = -0.34 * t;
          TARGET.lShoulderX = -2.35 * t;
          TARGET.rShoulderX = -2.35 * t;
          TARGET.lHipX = fromAir ? 0.3 * airSwing - 0.36 * t : -0.45 * t;
          TARGET.lKneeX = fromAir ? 0.42 + 0.34 * airSwing : 0.62 * t;
          TARGET.lFootX = 0.3 * t;
          TARGET.rHipX = fromAir ? 0.38 * airSwing - 0.2 * t : -0.32 * t;
          TARGET.rKneeX = fromAir ? 0.56 + 0.38 * airSwing : 0.46 * t;
          TARGET.rFootX = 0.26 * t;
        } else if (p < 0.58) {
          climbHandWeight = 1.0;
          climbHandPitch = -0.78;
          const t = THREE.MathUtils.smoothstep((p - 0.24) / 0.34, 0, 1);
          const brace = Math.sin(t * Math.PI);
          const swayWave = Math.sin(t * Math.PI * 1.35);
          TARGET.pelvisY = THREE.MathUtils.lerp(fromAir ? 0.0 : -0.1, 0.0, t);
          TARGET.pelvisYaw = -yawTwist * 0.78 * swayWave;
          TARGET.pelvisRoll = -rollSway * 1.12 * brace;
          TARGET.spinePitch = THREE.MathUtils.lerp(0.16, 0.45, t);
          TARGET.spineYaw = yawTwist * 0.48 * swayWave;
          TARGET.chestPitch = 0.1 * t;
          TARGET.chestYaw = yawTwist * 1.25 * swayWave;
          TARGET.chestRoll = rollSway * 1.05 * brace;
          TARGET.headPitch = THREE.MathUtils.lerp(-0.34, -0.22, t);
          TARGET.lHipX = -0.58 - brace * (0.3 + vary * 0.12);
          TARGET.lKneeX = 0.78 + brace * 0.46;
          TARGET.lFootX = 0.32;
          TARGET.rHipX = -0.38 - Math.sin(t * Math.PI * 0.72) * 0.24;
          TARGET.rKneeX = 0.58 + t * 0.44;
          TARGET.rFootX = 0.28;
        } else {
          climbHandWeight = 1.0 - THREE.MathUtils.smoothstep(p, 0.72, 0.88);
          climbHandPitch = -1.05;
          const t = THREE.MathUtils.smoothstep((p - 0.58) / 0.42, 0, 1);
          const stepArc = Math.sin(t * Math.PI);
          TARGET.pelvisY = -0.22 * (1 - t) * (1 - t);
          TARGET.pelvisYaw = yawTwist * 0.58 * stepArc - 0.14 * t;
          TARGET.pelvisRoll = rollSway * 1.02 * stepArc;
          TARGET.spinePitch = THREE.MathUtils.lerp(0.44, 0.04, t);
          TARGET.spineYaw = -yawTwist * 0.32 * stepArc;
          TARGET.chestYaw = -yawTwist * 0.65 * stepArc + 0.06 * t;
          TARGET.chestRoll = -rollSway * 0.72 * stepArc;
          TARGET.headPitch = -0.18 * (1 - t);
          TARGET.lShoulderX = -0.26 * stepArc;
          TARGET.rShoulderX = 0.24 * stepArc;
          TARGET.lElbowX = -0.24;
          TARGET.rElbowX = -0.24;
          TARGET.lHipX = -0.78 * (1 - t) - stepArc * 0.36 - 0.05 * t;
          TARGET.lKneeX = 1.06 * (1 - t) + stepArc * 0.26 + 0.1 * t;
          TARGET.lFootX = -0.22 * (1 - t);
          TARGET.rHipX = -0.56 * (1 - t) - stepArc * 0.28 + 0.05 * t;
          TARGET.rKneeX = 0.92 * (1 - t) + stepArc * 0.36 + 0.08 * t;
          TARGET.rFootX = -0.18 * (1 - t);
          footIkMode = 'CLIMB_TALL';
        }
      } else {
        // High-reach stair-style step-up with planted lower foot, upper step plant, follow-up & athletic body sway
        const needsHands = relTop > 0.95 && !fromAir ? true : relTop > 0.85 && fromAir;
        const stepHeightRatio = THREE.MathUtils.clamp(relTop / 1.35, 0.26, 1.08);
        const hopTilt = fromAir ? 0.14 : 0.0;
        const yawTwist = mir * (0.21 + vary * 0.12);
        const rollSway = mir * (0.17 + stepHeightRatio * 0.08);

        if (p < 0.46) {
          // Phase 1: Plant trailing foot on current platform, sway weight over stance leg, step lead leg high onto upper platform
          climbHandWeight = needsHands ? THREE.MathUtils.smoothstep(p, 0.06, 0.22) : 0;
          climbHandPitch = -0.98;
          const t = THREE.MathUtils.smoothstep(p / 0.46, 0, 1);
          const swayArc = Math.sin(t * Math.PI);
          TARGET.pelvisY = (fromAir ? 0.04 : -0.04) * swayArc;
          TARGET.pelvisRoll = -rollSway * 1.12 * Math.sin(t * Math.PI * 0.85);
          TARGET.pelvisYaw = -yawTwist * 0.82 * t;
          TARGET.spinePitch = ((needsHands ? 0.34 : 0.2) + stepHeightRatio * 0.12 + hopTilt) * t;
          TARGET.spineYaw = yawTwist * 0.44 * swayArc;
          TARGET.chestYaw = yawTwist * 1.2 * t;
          TARGET.chestRoll = rollSway * 0.95 * swayArc;
          TARGET.headPitch = -0.16 * t;
          if (!needsHands) {
            TARGET.lShoulderX = mir * (0.36 + stepHeightRatio * 0.12) * t;
            TARGET.rShoulderX = -mir * (0.38 + stepHeightRatio * 0.12) * t;
            TARGET.lElbowX = -0.24 - 0.14 * stepHeightRatio * t;
            TARGET.rElbowX = -0.24 - 0.14 * stepHeightRatio * t;
          }
          TARGET.lHipX = -1.08 * stepHeightRatio * t;
          TARGET.lKneeX = 1.42 * stepHeightRatio * t;
          TARGET.lFootX = -0.24 * t;
          TARGET.rHipX = (fromAir ? 0.2 : 0.1) * t;
          TARGET.rKneeX = (fromAir ? 0.44 : 0.14) * t;
        } else {
          // Phase 2: Shift weight across onto planted upper lead leg, drive torso up with counter-sway, bring trail foot up
          climbHandWeight = needsHands ? 1.0 - THREE.MathUtils.smoothstep(p, 0.62, 0.82) : 0;
          climbHandPitch = -0.9;
          const t = THREE.MathUtils.smoothstep((p - 0.46) / 0.54, 0, 1);
          const stride = Math.sin(t * Math.PI);
          TARGET.pelvisY = -0.07 * Math.sin(t * Math.PI * 0.85) * (1 - t * 0.5);
          TARGET.pelvisRoll =
            -rollSway * 0.5 * (1 - THREE.MathUtils.smoothstep(t, 0, 0.35)) +
            rollSway * 1.25 * stride * (1 - t * 0.25);
          TARGET.pelvisYaw = -yawTwist * 0.82 * (1 - t) + yawTwist * 0.55 * stride - 0.14 * t;
          TARGET.spinePitch =
            ((needsHands ? 0.34 : 0.2) + stepHeightRatio * 0.12 + hopTilt) * (1 - t) +
            0.09 * stride +
            0.02 * t;
          TARGET.spineYaw = -yawTwist * 0.38 * stride;
          TARGET.chestYaw = yawTwist * 1.2 * (1 - t) - yawTwist * 0.72 * stride + 0.05 * t;
          TARGET.chestRoll = -rollSway * 0.88 * stride;
          TARGET.headPitch = -0.16 * (1 - t);
          if (!needsHands) {
            TARGET.lShoulderX = mir * (0.38 * (1 - t) - 0.38 * stride);
            TARGET.rShoulderX = -mir * (0.38 * (1 - t) - 0.38 * stride);
            TARGET.lElbowX = -0.22 - 0.12 * stride;
            TARGET.rElbowX = -0.22 - 0.12 * stride;
          }
          TARGET.lHipX = -1.08 * stepHeightRatio * (1 - t) - 0.05 * t;
          TARGET.lKneeX = 1.42 * stepHeightRatio * (1 - t) + 0.1 * t;
          TARGET.lFootX = -0.2 * (1 - t);
          TARGET.rHipX = (0.1 - stride * (0.72 + vary * 0.16)) * (1 - t) + 0.05 * t;
          TARGET.rKneeX = (0.14 + stride * 0.96) * (1 - t) + 0.08 * t;
        }
        footIkMode = 'CLIMB_LOW';
      }

      if (mir < 0) {
        [TARGET.lHipX, TARGET.rHipX] = [TARGET.rHipX, TARGET.lHipX];
        [TARGET.lHipY, TARGET.rHipY] = [-TARGET.rHipY, -TARGET.lHipY];
        [TARGET.lHipZ, TARGET.rHipZ] = [-TARGET.rHipZ, -TARGET.lHipZ];
        [TARGET.lKneeX, TARGET.rKneeX] = [TARGET.rKneeX, TARGET.lKneeX];
        [TARGET.lFootX, TARGET.rFootX] = [TARGET.rFootX, TARGET.lFootX];
        [TARGET.lShoulderX, TARGET.rShoulderX] = [TARGET.rShoulderX, TARGET.lShoulderX];
        [TARGET.lElbowX, TARGET.rElbowX] = [TARGET.rElbowX, TARGET.lElbowX];
      }

      blendLambda = 22;
      break;
    }

    case 'CLIMB_VAULT': {
      const p = anim.climbProgress;
      const mir = anim.climbMirror;
      const fromAir = anim.climbFromAir;

      if (anim.climbMode === 'VAULT_LOW') {
        climbHandWeight = 0;
        footIkMode = 'VAULT_LOW';
        if (p < 0.48) {
          const t = THREE.MathUtils.smoothstep(p / 0.48, 0, 1);
          const lift = Math.sin(t * Math.PI);
          TARGET.pelvisY = 0.08 * lift;
          TARGET.spinePitch = (fromAir ? 0.22 : 0.14) * t;
          TARGET.chestYaw = -mir * 0.2 * lift;
          TARGET.pelvisRoll = mir * 0.12 * lift;
          TARGET.lShoulderX = 0.34 * lift;
          TARGET.rShoulderX = -0.32 * lift;
          TARGET.lElbowX = -0.22;
          TARGET.rElbowX = -0.22;
          TARGET.lHipX = -1.24 * lift - 0.28 * t;
          TARGET.lKneeX = 1.56 * lift + 0.18 * t;
          TARGET.lFootX = -0.2 * lift;
          TARGET.rHipX = (fromAir ? 0.3 : 0.18) * t;
          TARGET.rKneeX = (fromAir ? 0.36 : 0.14) * t;
        } else {
          const t = THREE.MathUtils.smoothstep((p - 0.48) / 0.52, 0, 1);
          const trailLift = Math.sin(t * Math.PI);
          TARGET.pelvisY = 0.04 * trailLift - 0.07 * Math.pow(t, 2) * (1 - t);
          TARGET.spinePitch = 0.14 * (1 - t);
          TARGET.chestYaw = mir * 0.16 * trailLift;
          TARGET.pelvisRoll = -mir * 0.1 * trailLift;
          TARGET.lShoulderX = -0.28 * trailLift;
          TARGET.rShoulderX = 0.32 * trailLift;
          TARGET.lElbowX = -0.22;
          TARGET.rElbowX = -0.22;
          TARGET.lHipX = -0.28 * (1 - t);
          TARGET.lKneeX = 0.18 * (1 - t) + 0.1 * trailLift;
          TARGET.rHipX = 0.18 * (1 - t) - 1.18 * trailLift;
          TARGET.rKneeX = 0.14 * (1 - t) + 1.52 * trailLift;
          TARGET.rFootX = -0.18 * trailLift;
        }
      } else {
        // High-rotation athletic side vault over fence/wall
        if (p < 0.24) {
          climbHandWeight = THREE.MathUtils.smoothstep(p, 0.02, 0.15);
          climbHandPitch = -1.0;
          const t = THREE.MathUtils.smoothstep(p / 0.24, 0, 1);
          TARGET.pelvisY = -0.08 * (1 - t);
          TARGET.pelvisRoll = mir * 0.26 * t;
          TARGET.pelvisYaw = -mir * 0.22 * t;
          TARGET.spinePitch = 0.38 * t;
          TARGET.lHipX = -0.78 * t;
          TARGET.lKneeX = 1.18 * t;
          TARGET.rHipX = -0.62 * t;
          TARGET.rKneeX = 0.96 * t;
        } else if (p < 0.74) {
          climbHandWeight = 1.0 - THREE.MathUtils.smoothstep(p, 0.62, 0.74);
          climbHandPitch = -1.15;
          const t = THREE.MathUtils.smoothstep((p - 0.24) / 0.5, 0, 1);
          const arc = Math.sin(t * Math.PI);
          TARGET.pelvisY = 0.1 * arc;
          TARGET.pelvisRoll = mir * (0.26 + 0.92 * arc);
          TARGET.pelvisYaw = -mir * (0.22 + 0.68 * arc);
          TARGET.spinePitch = THREE.MathUtils.lerp(0.38, 0.22, t);
          TARGET.chestYaw = mir * 0.44 * arc;
          TARGET.chestRoll = -mir * 0.24 * arc;
          TARGET.headYaw = -mir * 0.26 * arc;
          TARGET.lHipX = -0.96 - 0.68 * arc;
          TARGET.lKneeX = 1.32 + 0.68 * arc;
          TARGET.lHipZ = mir * 0.44 * arc;
          TARGET.rHipX = -0.78 - 0.56 * arc;
          TARGET.rKneeX = 1.1 + 0.58 * arc;
          TARGET.rHipZ = mir * 0.24 * arc;
        } else {
          climbHandWeight = 0;
          const t = THREE.MathUtils.smoothstep((p - 0.74) / 0.26, 0, 1);
          const absorb = Math.sin(t * Math.PI);
          TARGET.pelvisY = -0.14 * absorb;
          TARGET.pelvisRoll = mir * 0.26 * (1 - t);
          TARGET.pelvisYaw = -mir * 0.22 * (1 - t);
          TARGET.spinePitch = 0.2 * (1 - t) + 0.14 * absorb;
          TARGET.lShoulderX = 0.3 * (1 - t) - 0.18 * absorb;
          TARGET.rShoulderX = 0.26 * (1 - t) - 0.18 * absorb;
          TARGET.lElbowX = -0.28;
          TARGET.rElbowX = -0.28;
          TARGET.lHipX = -0.42 * (1 - t) - 0.26 * absorb;
          TARGET.lKneeX = THREE.MathUtils.lerp(0.74, 0.08, t) + 0.4 * absorb;
          TARGET.rHipX = -0.34 * (1 - t) - 0.2 * absorb;
          TARGET.rKneeX = THREE.MathUtils.lerp(0.64, 0.08, t) + 0.34 * absorb;
        }
      }

      if (anim.climbMode === 'VAULT_LOW' && mir < 0) {
        [TARGET.lHipX, TARGET.rHipX] = [TARGET.rHipX, TARGET.lHipX];
        [TARGET.lKneeX, TARGET.rKneeX] = [TARGET.rKneeX, TARGET.lKneeX];
        [TARGET.lFootX, TARGET.rFootX] = [TARGET.rFootX, TARGET.lFootX];
        [TARGET.lShoulderX, TARGET.rShoulderX] = [TARGET.rShoulderX, TARGET.lShoulderX];
      }

      blendLambda = 26;
      break;
    }

    case 'LAND_HARD': {
      // GTA V-style diagonal right-shoulder parkour roll & staggered athletic step-out
      const totalDur = Math.max(0.45, landHardDuration);
      const p = THREE.MathUtils.clamp(anim.stateTime / totalDur, 0, 1);

      const u = THREE.MathUtils.clamp(p / 0.86, 0, 1);
      const rollFrac = u + 0.12 * Math.sin(Math.PI * u) - 0.08 * Math.sin(2 * Math.PI * u);
      const rollAngle = rollFrac * Math.PI * 2;

      const tiltEnv = Math.sin(THREE.MathUtils.clamp(p / 0.84, 0, 1) * Math.PI);
      const tiltRoll = 0.34 * tiltEnv;
      const tiltYaw = 0.26 * tiltEnv;

      _rollTiltEuler.set(0, tiltYaw, tiltRoll, 'YXZ');
      _rollTiltQ.setFromEuler(_rollTiltEuler);
      _rollSpinQ.setFromAxisAngle(_rollAxisX, rollAngle);
      _rollFinalQ.multiplyQuaternions(_rollTiltQ, _rollSpinQ);
      _rollOutEuler.setFromQuaternion(_rollFinalQ, 'XYZ');

      useDirectRagdollOrientation = true;
      TARGET.rollPivotX = _rollOutEuler.x;
      TARGET.rollPivotYRot = _rollOutEuler.y;
      TARGET.rollPivotZ = _rollOutEuler.z;

      const dropIn = THREE.MathUtils.smoothstep(p, 0.0, 0.16);
      const riseUp = THREE.MathUtils.smoothstep(p, 0.56, 0.92);
      TARGET.rollPivotY = THREE.MathUtils.lerp(THREE.MathUtils.lerp(0.94, 0.37, dropIn), 0.94, riseUp);
      useDirectRagdollHeight = p < 0.78;

      const reach = Math.sin(THREE.MathUtils.clamp(p / 0.24, 0, 1) * Math.PI);
      const tuck =
        THREE.MathUtils.smoothstep(p, 0.04, 0.22) *
        (1 - THREE.MathUtils.smoothstep(p, 0.56, 0.80));
      const exitLunge =
        THREE.MathUtils.smoothstep(p, 0.56, 0.76) *
        (1 - THREE.MathUtils.smoothstep(p, 0.84, 1.0));
      const settle = THREE.MathUtils.smoothstep(p, 0.82, 1.0);

      TARGET.spinePitch = 0.76 * tuck + 0.34 * exitLunge + 0.04 * (1 - settle);
      TARGET.spineYaw = 0.18 * tuck - 0.08 * exitLunge;
      TARGET.chestPitch = 0.56 * tuck + 0.14 * exitLunge;
      TARGET.chestYaw = 0.16 * tuck;
      TARGET.chestRoll = 0.12 * tuck;
      TARGET.headPitch = 0.72 * tuck - 0.14 * exitLunge;
      TARGET.headYaw = 0.56 * tuck - 0.08 * exitLunge;

      // Right arm reaches diagonally down-forward to guide entry, then tucks tight; left arm tucks across chest/shin
      TARGET.rShoulderX = -1.32 * reach * (1 - tuck * 0.65) - 1.04 * tuck - 0.42 * exitLunge;
      TARGET.rShoulderZ = -latFlare + 0.16 * reach - 0.08 * tuck - 0.06 * exitLunge;
      TARGET.rElbowX = -0.22 - 0.26 * reach - 1.56 * tuck - 0.38 * exitLunge;

      TARGET.lShoulderX = -0.82 * reach * (1 - tuck * 0.6) - 0.98 * tuck - 0.54 * exitLunge;
      TARGET.lShoulderZ = latFlare + 0.12 * reach + 0.1 * tuck + 0.06 * exitLunge;
      TARGET.lElbowX = -0.22 - 1.15 * reach * (1 - tuck * 0.5) - 1.6 * tuck - 0.46 * exitLunge;

      // Deep knee tuck into chest, unfurling into GTA V's staggered left-foot-forward pop-up
      TARGET.lHipX = -0.82 * reach * (1 - tuck * 0.7) - 1.72 * tuck - 0.96 * exitLunge;
      TARGET.lHipZ = 0.08 * tuck + 0.04 * exitLunge;
      TARGET.lKneeX = 0.06 + 1.38 * reach * (1 - tuck * 0.7) + 2.18 * tuck + 1.44 * exitLunge;
      TARGET.lFootX = 0.28 * tuck - 0.24 * exitLunge;

      TARGET.rHipX = -0.74 * reach * (1 - tuck * 0.7) - 1.6 * tuck - 0.36 * exitLunge;
      TARGET.rHipZ = -0.06 * tuck - 0.04 * exitLunge;
      TARGET.rKneeX = 0.06 + 1.24 * reach * (1 - tuck * 0.7) + 2.1 * tuck + 0.94 * exitLunge;
      TARGET.rFootX = 0.28 * tuck + 0.18 * exitLunge;

      blendLambda = 28;
      footIkMode = p >= 0.78 ? 'STAND' : 'NONE';
      break;
    }

    case 'WALL_SLAM': {
      // Comedic yet realistic high-speed wall collision:
      // 1) Face/shoulder splat -> 2) Whiplash recoil & windmill back-stumble -> 3) Forehead/nose rub & dizzy head-shake -> 4) Recover
      const p = THREE.MathUtils.clamp(anim.stateTime / 0.82, 0, 1);
      const side = input.wallSlamSide ?? 1;

      const splat = Math.sin(THREE.MathUtils.clamp(p / 0.16, 0, 1) * Math.PI);
      const whiplash = Math.sin(THREE.MathUtils.clamp((p - 0.07) / 0.34, 0, 1) * Math.PI);
      const stumble =
        THREE.MathUtils.smoothstep(p, 0.1, 0.34) * (1 - THREE.MathUtils.smoothstep(p, 0.56, 0.86));
      const wince =
        THREE.MathUtils.smoothstep(p, 0.34, 0.48) * (1 - THREE.MathUtils.smoothstep(p, 0.78, 0.98));
      const rubOsc = Math.sin(p * Math.PI * 8.5) * wince;
      const dizzyShake = Math.sin(p * Math.PI * 5.2) * wince;

      TARGET.pelvisX = -side * 0.032 * splat + side * 0.038 * stumble;
      TARGET.pelvisY = -0.18 * splat - 0.095 * stumble - 0.035 * wince;
      TARGET.pelvisPitch = 0.22 * splat - 0.18 * whiplash;
      TARGET.pelvisYaw = -side * 0.28 * splat + side * 0.24 * whiplash - side * 0.08 * wince;
      TARGET.pelvisRoll = side * 0.12 * splat - side * 0.14 * whiplash;

      TARGET.spinePitch = 0.44 * splat - 0.34 * whiplash + 0.14 * wince;
      TARGET.spineYaw = side * 0.14 * splat - side * 0.1 * wince;
      TARGET.chestPitch = 0.24 * splat - 0.2 * whiplash + 0.09 * wince;
      TARGET.chestYaw = side * 0.34 * splat - side * 0.22 * whiplash;
      TARGET.chestRoll = -side * 0.11 * splat + side * 0.1 * whiplash;

      // Whiplash head snap into wall -> stunned skyward snap -> dizzy side shake
      TARGET.headPitch = 0.46 * splat - 0.48 * whiplash + 0.22 * wince;
      TARGET.headYaw = -side * 0.24 * splat + dizzyShake * 0.24;

      // Arms: slap wall -> windmill outward for balance -> one hand rubs bruised forehead/nose while other steadies
      const rubIsRight = side >= 0;
      const baseShLX = -1.48 * splat - 0.58 * whiplash;
      const baseShLZ = latFlare + 0.24 * splat + 0.56 * whiplash;
      const baseElbLX = -0.22 - 0.88 * splat - 0.42 * whiplash;
      const baseShRX = -1.24 * splat - 0.64 * whiplash;
      const baseShRZ = -latFlare - 0.22 * splat - 0.56 * whiplash;
      const baseElbRX = -0.22 - 0.82 * splat - 0.42 * whiplash;

      if (rubIsRight) {
        TARGET.lShoulderX = baseShLX + 0.12 * wince;
        TARGET.lShoulderZ = baseShLZ + 0.1 * wince;
        TARGET.lElbowX = baseElbLX - 0.24 * wince;
        TARGET.lHandX = -0.65 * splat + 0.16 * whiplash;

        TARGET.rShoulderX = THREE.MathUtils.lerp(baseShRX, -1.48 + rubOsc * 0.1, wince);
        TARGET.rShoulderZ = THREE.MathUtils.lerp(baseShRZ, -latFlare + 0.18, wince);
        TARGET.rElbowX = THREE.MathUtils.lerp(baseElbRX, -1.78 + rubOsc * 0.16, wince);
        TARGET.rHandX = THREE.MathUtils.lerp(-0.65 * splat, 0.32, wince);
      } else {
        TARGET.lShoulderX = THREE.MathUtils.lerp(baseShLX, -1.48 + rubOsc * 0.1, wince);
        TARGET.lShoulderZ = THREE.MathUtils.lerp(baseShLZ, latFlare - 0.18, wince);
        TARGET.lElbowX = THREE.MathUtils.lerp(baseElbLX, -1.78 + rubOsc * 0.16, wince);
        TARGET.lHandX = THREE.MathUtils.lerp(-0.65 * splat, 0.32, wince);

        TARGET.rShoulderX = baseShRX + 0.12 * wince;
        TARGET.rShoulderZ = baseShRZ - 0.1 * wince;
        TARGET.rElbowX = baseElbRX - 0.24 * wince;
        TARGET.rHandX = -0.65 * splat + 0.16 * whiplash;
      }

      // Legs: knee buckle on impact -> frantic back-step catch -> wobbly brace
      const stepOsc = Math.sin(THREE.MathUtils.clamp((p - 0.12) / 0.48, 0, 1) * Math.PI * 1.4);
      TARGET.lHipX = -0.46 * splat + 0.26 * stepOsc * stumble - 0.12 * wince;
      TARGET.lKneeX = 0.08 + 0.78 * splat + 0.36 * Math.max(0, stepOsc) * stumble + 0.22 * wince;
      TARGET.lFootX = -0.2 * splat;

      TARGET.rHipX = -0.22 * splat - 0.34 * stepOsc * stumble - 0.08 * wince;
      TARGET.rKneeX = 0.08 + 0.44 * splat + 0.54 * stumble + 0.18 * wince;
      TARGET.rFootX = -0.16 * splat;

      blendLambda = 28;
      footIkMode = 'STAND';
      break;
    }

    case 'RAGDOLL_FALL': {
      // Dynamic multi-limb rotational physics ragdoll + real surface-hugging impact & staged get-up
      _rootInvQ.copy(joints.root.quaternion).invert();
      _ragLocalDir.set(ragdollDirX, 0, ragdollDirZ).applyQuaternion(_rootInvQ);
      if (_ragLocalDir.lengthSq() > 1e-4) _ragLocalDir.normalize();
      else _ragLocalDir.set(1, 0, 0);

      if (!anim.ragInitialized) {
        const pSign = _ragLocalDir.z >= 0 ? 1 : -1;
        const rSign = _ragLocalDir.x >= 0 ? -1 : 1;
        if (ragdollOnGround) {
          anim.ragPitch = pSign * 0.72;
          anim.ragRoll = rSign * 0.24;
          anim.ragYaw = 0;
          anim.ragPitchVel = pSign * 5.2;
          anim.ragRollVel = rSign * 2.8;
          anim.ragYawVel = 0;
        } else {
          anim.ragPitch = 0.25 * pSign;
          anim.ragRoll = 0.1 * rSign;
          anim.ragYaw = 0;
          anim.ragPitchVel = _ragLocalDir.z * 3.4 + 1.1;
          anim.ragRollVel = -_ragLocalDir.x * 3.6;
          anim.ragYawVel = (_ragLocalDir.x >= 0 ? 1 : -1) * 1.8;
        }
        anim.ragInitialized = true;
        anim.ragLandImpactRecorded = false;
      }

      useDirectRagdollOrientation = true;

      if (!ragdollOnGround) {
        const drag = Math.exp(-0.75 * dt);
        anim.ragPitchVel *= drag;
        anim.ragRollVel *= drag;
        anim.ragYawVel *= drag;
        anim.ragPitch += anim.ragPitchVel * dt;
        anim.ragRoll += anim.ragRollVel * dt;
        anim.ragYaw += anim.ragYawVel * dt;

        const uprightProj = Math.abs(Math.cos(anim.ragPitch) * Math.cos(anim.ragRoll));
        const w1 = Math.sin(anim.stateTime * 9.5 + 0.4);
        const w2 = Math.cos(anim.stateTime * 11.2);
        TARGET.rollPivotY = THREE.MathUtils.lerp(0.14, 0.94, Math.pow(uprightProj, 1.3));
        TARGET.rollPivotX = anim.ragPitch;
        TARGET.rollPivotYRot = anim.ragYaw;
        TARGET.rollPivotZ = anim.ragRoll;

        TARGET.spinePitch = 0.18 + w1 * 0.16;
        TARGET.spineYaw = w2 * 0.18;
        TARGET.chestPitch = 0.1 - w1 * 0.12;
        TARGET.chestRoll = w2 * 0.14;
        TARGET.headPitch = -0.24 + w2 * 0.16;
        TARGET.headYaw = w1 * 0.22;

        TARGET.lShoulderX = -0.85 + w1 * 0.42;
        TARGET.lShoulderZ = 0.64 + Math.abs(w2) * 0.28;
        TARGET.lElbowX = -0.35 - Math.max(0, w1) * 0.45;
        TARGET.rShoulderX = -0.75 - w2 * 0.42;
        TARGET.rShoulderZ = -0.64 - Math.abs(w1) * 0.28;
        TARGET.rElbowX = -0.35 - Math.max(0, -w2) * 0.45;

        TARGET.lHipX = -0.34 + w2 * 0.26;
        TARGET.lHipZ = 0.1;
        TARGET.lKneeX = 0.56 + w1 * 0.24;
        TARGET.rHipX = 0.08 - w1 * 0.26;
        TARGET.rHipZ = -0.1;
        TARGET.rKneeX = 0.36 - w2 * 0.22;
        blendLambda = 14;
      } else {
        const wrapPi = (a: number) => Math.atan2(Math.sin(a), Math.cos(a));
        if (!anim.ragLandImpactRecorded) {
          anim.ragPitch = wrapPi(anim.ragPitch);
          anim.ragRoll = wrapPi(anim.ragRoll);
          anim.ragYaw = wrapPi(anim.ragYaw);

          const pitchSign = anim.ragPitch !== 0 ? Math.sign(anim.ragPitch) : _ragLocalDir.z >= 0 ? 1 : -1;
          const rollSign = anim.ragRoll !== 0 ? Math.sign(anim.ragRoll) : _ragLocalDir.x >= 0 ? -1 : 1;

          // Land firmly on a heavy shoulder/hip sprawl (always at least 0.28 rad side roll so body isn't rigid symmetric)
          const absPitch = Math.abs(anim.ragPitch);
          anim.ragSettlePitch = pitchSign * THREE.MathUtils.clamp(Math.max(absPitch, 1.48), 1.46, 1.6);
          const absRoll = Math.abs(anim.ragRoll);
          const minSideRoll = 0.28;
          anim.ragSettleRoll = rollSign * THREE.MathUtils.clamp(Math.max(absRoll, minSideRoll), minSideRoll, 0.92);
          anim.ragLandImpactRecorded = true;
        }

        const getBodyGroundClearance = (pitch: number, roll: number) => {
          const uprightProj = Math.abs(Math.cos(pitch) * Math.cos(roll));
          const flatPelvisHeight = 0.105 + (pitch < -0.25 ? 0.032 : 0);
          return THREE.MathUtils.lerp(flatPelvisHeight, 0.94, Math.pow(uprightProj, 1.35));
        };

        const faceDown = anim.ragSettlePitch >= 0;
        const sideSign = anim.ragSettleRoll >= 0 ? 1 : -1;

        if (!anim.ragBounceInit) {
          anim.ragBounceInit = true;
          anim.ragSlapFired = false;
          anim.ragImpactY = 0;
          anim.ragImpactVelY = 0;
          anim.ragSlapAmt = 0;
        }

        const totalRec = Math.max(0.5, ragdollRecoverDuration);
        const recP = THREE.MathUtils.clamp(ragdollRecoverTime / totalRec, 0, 1);

        // Limp sprawl pose shared directly between Stage 1 settle & Stage 2 push-up start (zero snap!)
        const s1SpinePitch = faceDown ? 0.22 : 0.26;
        const s1ChestPitch = faceDown ? 0.1 : 0.16;
        const s1HeadPitch = faceDown ? 0.16 : 0.24;
        const s1HeadYaw = sideSign * 0.56;

        const leadShX = faceDown ? -1.16 : -1.05;
        const leadShZ = sideSign * (latFlare + 0.62);
        const leadElbX = -0.58;
        const offShX = faceDown ? 0.24 : -0.18;
        const offShZ = -sideSign * (latFlare + 0.44);
        const offElbX = -1.08;

        const s1LShX = sideSign > 0 ? leadShX : offShX;
        const s1LShZ = sideSign > 0 ? leadShZ : offShZ;
        const s1LElbX = sideSign > 0 ? leadElbX : offElbX;
        const s1RShX = sideSign > 0 ? offShX : leadShX;
        const s1RShZ = sideSign > 0 ? offShZ : leadShZ;
        const s1RElbX = sideSign > 0 ? offElbX : leadElbX;

        const bentHipX = faceDown ? -0.2 : -0.66;
        const bentHipZ = sideSign * 0.28;
        const bentKneeX = faceDown ? 0.95 : 1.18;
        const trailHipX = faceDown ? 0.12 : -0.16;
        const trailHipZ = -sideSign * 0.12;
        const trailKneeX = faceDown ? 0.24 : 0.42;

        const s1LHipX = sideSign > 0 ? bentHipX : trailHipX;
        const s1LHipZ = sideSign > 0 ? bentHipZ : trailHipZ;
        const s1LKneeX = sideSign > 0 ? bentKneeX : trailKneeX;
        const s1RHipX = sideSign > 0 ? trailHipX : bentHipX;
        const s1RHipZ = sideSign > 0 ? trailHipZ : bentHipZ;
        const s1RKneeX = sideSign > 0 ? trailKneeX : bentKneeX;

        if (recP < 0.44) {
          // Stage 1: Fast gravitational body slap onto real ground contact + subtle damped rebound & sprawl
          const pAcc = 160 * (anim.ragSettlePitch - anim.ragPitch) - 18 * anim.ragPitchVel;
          const rAcc = 140 * (anim.ragSettleRoll - anim.ragRoll) - 16 * anim.ragRollVel;
          anim.ragPitchVel += pAcc * dt;
          anim.ragRollVel += rAcc * dt;
          anim.ragYawVel *= Math.exp(-5.0 * dt);
          anim.ragPitch = wrapPi(anim.ragPitch + anim.ragPitchVel * dt);
          anim.ragRoll = wrapPi(anim.ragRoll + anim.ragRollVel * dt);
          anim.ragYaw = wrapPi(anim.ragYaw + anim.ragYawVel * dt);

          const cosUpright = Math.abs(Math.cos(anim.ragPitch) * Math.cos(anim.ragRoll));
          const torsoTouchingFloor = cosUpright <= 0.28;
          if (torsoTouchingFloor && !anim.ragSlapFired && recP < 0.34) {
            anim.ragSlapFired = true;
            const impactSpd = Math.max(5.5, ragdollImpactSpeed);
            anim.ragImpactVelY = Math.min(2.1, impactSpd * 0.14);
            anim.ragSlapAmt = 1.0;
            anim.ragPitchVel = -Math.sign(anim.ragSettlePitch || 1) * Math.min(2.2, impactSpd * 0.14);
            anim.ragRollVel = -Math.sign(anim.ragSettleRoll || 1) * Math.min(1.6, impactSpd * 0.1);
          }
          if (anim.ragSlapFired) {
            anim.ragImpactVelY -= 24.0 * dt;
            anim.ragImpactY += anim.ragImpactVelY * dt;
            if (anim.ragImpactY <= 0) {
              if (anim.ragImpactVelY < -0.65) {
                anim.ragImpactVelY = -anim.ragImpactVelY * 0.24;
                anim.ragImpactY = 0;
              } else {
                anim.ragImpactY = 0;
                anim.ragImpactVelY = 0;
              }
            }
          }
          anim.ragSlapAmt = THREE.MathUtils.damp(anim.ragSlapAmt, 0.001, 10, dt);

          const slap = anim.ragSlapAmt;
          useDirectRagdollHeight = true;
          TARGET.rollPivotY =
            getBodyGroundClearance(anim.ragPitch, anim.ragRoll) + anim.ragImpactY * 0.15;
          TARGET.rollPivotX = anim.ragPitch;
          TARGET.rollPivotYRot = anim.ragYaw;
          TARGET.rollPivotZ = anim.ragRoll;

          TARGET.pelvisYaw = -sideSign * (0.18 + slap * 0.12);
          TARGET.pelvisRoll = sideSign * 0.12;
          TARGET.spinePitch = s1SpinePitch + slap * 0.24;
          TARGET.spineYaw = sideSign * (0.22 + slap * 0.1);
          TARGET.chestPitch = s1ChestPitch - slap * 0.14;
          TARGET.chestYaw = sideSign * 0.18;
          TARGET.chestRoll = -sideSign * 0.22;
          TARGET.headPitch = s1HeadPitch - slap * 0.36;
          TARGET.headYaw = s1HeadYaw + slap * sideSign * 0.18;

          TARGET.lShoulderX = s1LShX - slap * 0.34;
          TARGET.lShoulderZ = s1LShZ + sideSign * slap * 0.2;
          TARGET.lElbowX = s1LElbX - slap * 0.24;
          TARGET.lHandX = 0.2;
          TARGET.rShoulderX = s1RShX - slap * 0.34;
          TARGET.rShoulderZ = s1RShZ - sideSign * slap * 0.2;
          TARGET.rElbowX = s1RElbX - slap * 0.24;
          TARGET.rHandX = -0.2;

          TARGET.lHipX = s1LHipX - slap * 0.24;
          TARGET.lHipZ = s1LHipZ;
          TARGET.lKneeX = s1LKneeX + slap * 0.28;
          TARGET.lFootX = 0.25;
          TARGET.rHipX = s1RHipX - slap * 0.22;
          TARGET.rHipZ = s1RHipZ;
          TARGET.rKneeX = s1RKneeX + slap * 0.26;
          TARGET.rFootX = 0.28;
          blendLambda = 28;
        } else if (recP < 0.74) {
          // Stage 2: Winded push-up onto hands & knee directly from grounded sprawl
          const t = THREE.MathUtils.smoothstep((recP - 0.44) / 0.3, 0, 1);
          const curClearance = getBodyGroundClearance(joints.rollPivot.rotation.x, joints.rollPivot.rotation.z);
          TARGET.rollPivotY = THREE.MathUtils.lerp(curClearance, 0.58, t);
          TARGET.rollPivotX = THREE.MathUtils.lerp(anim.ragSettlePitch, 0.36, t);
          TARGET.rollPivotYRot = anim.ragYaw * (1 - t);
          TARGET.rollPivotZ = anim.ragSettleRoll * (1 - t);

          TARGET.pelvisYaw = -sideSign * 0.18 * (1 - t);
          TARGET.pelvisRoll = sideSign * 0.12 * (1 - t);
          TARGET.spinePitch = THREE.MathUtils.lerp(s1SpinePitch, 0.58, t);
          TARGET.spineYaw = sideSign * 0.22 * (1 - t);
          TARGET.chestPitch = s1ChestPitch * (1 - t);
          TARGET.chestYaw = sideSign * 0.18 * (1 - t);
          TARGET.chestRoll = -sideSign * 0.22 * (1 - t);
          TARGET.headPitch = THREE.MathUtils.lerp(s1HeadPitch, -0.44, t);
          TARGET.headYaw = s1HeadYaw * (1 - t);

          TARGET.lShoulderX = THREE.MathUtils.lerp(s1LShX, -0.82, t);
          TARGET.lShoulderZ = THREE.MathUtils.lerp(s1LShZ, latFlare + 0.12, t);
          TARGET.lElbowX = THREE.MathUtils.lerp(s1LElbX, -0.45, t);
          TARGET.rShoulderX = THREE.MathUtils.lerp(s1RShX, -0.82, t);
          TARGET.rShoulderZ = THREE.MathUtils.lerp(s1RShZ, -latFlare - 0.12, t);
          TARGET.rElbowX = THREE.MathUtils.lerp(s1RElbX, -0.42, t);

          TARGET.lHipX = THREE.MathUtils.lerp(s1LHipX, -0.95, t);
          TARGET.lHipZ = s1LHipZ * (1 - t);
          TARGET.lKneeX = THREE.MathUtils.lerp(s1LKneeX, 1.78, t);
          TARGET.rHipX = THREE.MathUtils.lerp(s1RHipX, -0.58, t);
          TARGET.rHipZ = s1RHipZ * (1 - t);
          TARGET.rKneeX = THREE.MathUtils.lerp(s1RKneeX, 1.18, t);
          blendLambda = 11;
        } else {
          // Stage 3: Heavy push off planted foot & finish upright
          const t = THREE.MathUtils.smoothstep((recP - 0.74) / 0.23, 0, 1);
          TARGET.rollPivotY = THREE.MathUtils.lerp(0.58, 0.94, t);
          TARGET.rollPivotX = 0.36 * (1 - t);
          TARGET.rollPivotYRot = 0;
          TARGET.rollPivotZ = 0;

          TARGET.spinePitch = 0.58 * (1 - t) + 0.02 * t;
          TARGET.headPitch = -0.44 * (1 - t);
          TARGET.lShoulderX = -0.82 * (1 - t);
          TARGET.rShoulderX = -0.82 * (1 - t);
          TARGET.lElbowX = -0.45 * (1 - t) - 0.22 * t;
          TARGET.rElbowX = -0.42 * (1 - t) - 0.19 * t;

          TARGET.lHipX = -0.95 * (1 - t) - 0.05 * t;
          TARGET.lHipY = 0.035 * t;
          TARGET.lHipZ = 0.022 * t;
          TARGET.lKneeX = 1.78 * (1 - t) + 0.1 * t;
          TARGET.rHipX = -0.58 * (1 - t) + 0.05 * t;
          TARGET.rHipY = -0.035 * t;
          TARGET.rHipZ = -0.022 * t;
          TARGET.rKneeX = 1.18 * (1 - t) + 0.07 * t;
          blendLambda = 14;
        }
      }
      break;
    }
  }

  // Trigger & advance 2nd-order spring-damper body-bash impact with elastic ground rebound bounce
  if (landingImpact > anim.prevLandingImpact + 0.03) {
    anim.landSpringVel += landingImpact * 21.0;
    anim.bagYVel -= landingImpact * 2.1;
    anim.bagPitchVel += landingImpact * 3.8;
    anim.bagZVel -= landingImpact * 0.48;
  }
  anim.prevLandingImpact = landingImpact;

  const landAcc = -132 * anim.landSpring - 8.2 * anim.landSpringVel;
  anim.landSpringVel += landAcc * dt;
  anim.landSpring = THREE.MathUtils.clamp(anim.landSpring + anim.landSpringVel * dt, -0.22, 1.38);
  if (Math.abs(anim.landSpring) < 0.002 && Math.abs(anim.landSpringVel) < 0.01 && landingImpact === 0) {
    anim.landSpring = 0;
    anim.landSpringVel = 0;
  }

  const landDip = anim.landSpring;
  if (
    Math.abs(landDip) > 0.003 &&
    state !== 'LAND_HARD' &&
    (footIkMode === 'STAND' || footIkMode === 'GAIT')
  ) {
    const isCrouchingState = state === 'CROUCH_IDLE' || state === 'CROUCH_WALK';
    const scale = isCrouchingState ? 0.32 : 1.0;
    const imp = landDip * scale;
    const posImp = Math.max(0, imp);
    TARGET.pelvisY -= imp * 0.24;
    TARGET.pelvisRoll += landingImpactSide * posImp * 0.12;
    TARGET.spinePitch += posImp * 0.36;
    TARGET.chestPitch += posImp * 0.2;
    TARGET.chestRoll -= landingImpactSide * posImp * 0.09;
    TARGET.headPitch -= posImp * 0.2;
    TARGET.lHipX -= posImp * 0.44;
    TARGET.lKneeX += posImp * 0.86;
    TARGET.rHipX -= posImp * 0.4;
    TARGET.rKneeX += posImp * 0.8;
    TARGET.lShoulderX -= posImp * 0.34;
    TARGET.lShoulderZ += posImp * 0.1;
    TARGET.rShoulderX -= posImp * 0.34;
    TARGET.rShoulderZ -= posImp * 0.1;
    TARGET.lElbowX -= posImp * 0.28;
    TARGET.rElbowX -= posImp * 0.28;
    blendLambda = Math.max(blendLambda, 24);
  }

  if (doorBargeProgress > 0 && doorBargeProgress < 1 && (footIkMode === 'STAND' || footIkMode === 'GAIT')) {
    const p = THREE.MathUtils.clamp(doorBargeProgress, 0, 1);
    const side = doorBargeSide;
    const str = THREE.MathUtils.clamp(doorBargeStrength, 0.6, 1.4);
    const crunch = Math.sin(THREE.MathUtils.clamp(p / 0.28, 0, 1) * Math.PI);
    const rebound =
      Math.sin(THREE.MathUtils.clamp((p - 0.16) / 0.56, 0, 1) * Math.PI) *
      (1 - THREE.MathUtils.smoothstep(p, 0.55, 1.0));

    TARGET.pelvisY -= (0.115 * crunch + 0.045 * rebound) * str;
    TARGET.pelvisYaw += -side * 0.24 * crunch + side * 0.14 * rebound;
    TARGET.pelvisRoll += -side * 0.1 * crunch + side * 0.08 * rebound;
    TARGET.spinePitch += (0.36 * crunch - 0.18 * rebound) * str;
    TARGET.chestYaw += -side * 0.42 * crunch + side * 0.2 * rebound;
    TARGET.chestRoll += side * 0.18 * crunch - side * 0.1 * rebound;
    TARGET.headPitch += 0.24 * crunch - 0.2 * rebound;
    TARGET.headYaw += side * 0.22 * crunch;

    if (side === 1) {
      TARGET.lShoulderX = THREE.MathUtils.lerp(TARGET.lShoulderX, -0.78, crunch * 0.92);
      TARGET.lShoulderZ = THREE.MathUtils.lerp(TARGET.lShoulderZ, -0.22, crunch * 0.85);
      TARGET.lElbowX = THREE.MathUtils.lerp(TARGET.lElbowX, -1.62, crunch * 0.95);
      TARGET.rShoulderX += 0.42 * crunch - 0.32 * rebound;
      TARGET.rShoulderZ -= 0.42 * crunch + 0.22 * rebound;
      TARGET.rElbowX = Math.min(TARGET.rElbowX, -0.45 - 0.35 * crunch);
    } else {
      TARGET.rShoulderX = THREE.MathUtils.lerp(TARGET.rShoulderX, -0.78, crunch * 0.92);
      TARGET.rShoulderZ = THREE.MathUtils.lerp(TARGET.rShoulderZ, 0.22, crunch * 0.85);
      TARGET.rElbowX = THREE.MathUtils.lerp(TARGET.rElbowX, -1.62, crunch * 0.95);
      TARGET.lShoulderX += 0.42 * crunch - 0.32 * rebound;
      TARGET.lShoulderZ += 0.42 * crunch + 0.22 * rebound;
      TARGET.lElbowX = Math.min(TARGET.lElbowX, -0.45 - 0.35 * crunch);
    }
    blendLambda = Math.max(blendLambda, 30);
  }

  // Tight Protective Boxing Guard + Uppercuts, Overhands & Procedural Footwork
  let standLFootPitch = 0;
  let standRFootPitch = 0;
  let standLFootYaw = 0.07;
  let standRFootYaw = -0.07;

  const canCombatOverlay =
    (footIkMode === 'STAND' || footIkMode === 'GAIT') &&
    state !== 'LAND_HARD' &&
    state !== 'SKID_TURN' &&
    doorBargeProgress <= 0;

  if (!canCombatOverlay) {
    anim.combatGuardBlend = 0;
    anim.armSpringInit = false;
    anim.combatVelInit = false;
    anim.lStandFootOffX = 0;
    anim.lStandFootOffZ = 0;
    anim.rStandFootOffX = 0;
    anim.rStandFootOffZ = 0;
  } else {
    const wantsGuard = combatGuard || (punchProgress > 0 && punchProgress < 1);
    const rate = wantsGuard ? 16.0 : 10.5;
    anim.combatGuardBlend = THREE.MathUtils.damp(anim.combatGuardBlend, wantsGuard ? 1 : 0, rate, dt);
    if (anim.combatGuardBlend < 0.004 && !wantsGuard) {
      anim.combatGuardBlend = 0;
      anim.armSpringInit = false;
      anim.combatVelInit = false;
    }
  }

  // Asymmetric boxing strike envelope: crisp chamber, explosive snap, impact hold, clean guard retract
  const strikeCurve = (
    u: number,
    loadEnd: number,
    snapEnd: number,
    holdEnd: number,
    retractEnd: number
  ): { load: number; drive: number } => {
    const load =
      THREE.MathUtils.smoothstep(u, 0, loadEnd) *
      (1 - THREE.MathUtils.smoothstep(u, loadEnd, snapEnd));
    let drive = 0;
    if (u >= loadEnd && u <= retractEnd) {
      if (u < snapEnd) {
        const t = THREE.MathUtils.clamp((u - loadEnd) / Math.max(0.01, snapEnd - loadEnd), 0, 1);
        drive = 1 - Math.pow(1 - t, 3);
      } else if (u <= holdEnd) {
        drive = 1;
      } else {
        drive = 1 - THREE.MathUtils.smoothstep(u, holdEnd, retractEnd);
      }
    }
    return { load, drive };
  };

  const guardW = anim.combatGuardBlend;
  const activeStrikeP = THREE.MathUtils.clamp(punchProgress, 0, 1);
  const hasActiveStrike = activeStrikeP > 0 && activeStrikeP < 1;
  const isFrontPushKick = hasActiveStrike && punchType === 'FRONT_PUSH_KICK';
  const isRoundhouseKick = hasActiveStrike && punchType === 'ROUNDHOUSE_KICK';
  const isLowLegKick = hasActiveStrike && punchType === 'LOW_LEG_KICK';
  const isClinchKnee = hasActiveStrike && punchType === 'CLINCH_KNEE';
  const isLegStrike = isFrontPushKick || isRoundhouseKick || isLowLegKick || isClinchKnee;

  // Track kick/knee impact recoil & early retreat state
  if (!isLegStrike) {
    anim.kickHitActive = false;
    anim.kickHitAtP = 1;
    anim.rLegRecoilPos.set(0, 0, 0);
    anim.rLegRecoilVel.set(0, 0, 0);
  } else {
    if (combatStrikeId > 0 && combatStrikeId !== anim.lastKickStrikeId) {
      anim.lastKickStrikeId = combatStrikeId;
      anim.kickHitActive = false;
      anim.kickHitAtP = 1;
      anim.rLegRecoilPos.set(0, 0, 0);
      anim.rLegRecoilVel.set(0, 0, 0);
    }
    if (combatImpactSeq > 0 && combatImpactSeq !== anim.lastKickImpactSeq) {
      anim.lastKickImpactSeq = combatImpactSeq;
      anim.kickHitActive = true;
      anim.kickHitAtP = activeStrikeP;

      joints.root.updateMatrixWorld(true);
      if (isClinchKnee) {
        joints.rightKnee.getWorldPosition(_kickImpactPosTmp);
      } else {
        joints.rightFoot.getWorldPosition(_kickImpactPosTmp);
      }
      anim.kickHitPointWorld.copy(_kickImpactPosTmp);

      if (combatImpactDirWorld && combatImpactDirWorld.lengthSq() > 1e-5) {
        anim.kickHitNormalWorld.copy(combatImpactDirWorld).negate().normalize();
      } else {
        anim.kickHitNormalWorld.set(-Math.sin(joints.root.rotation.y), 0, -Math.cos(joints.root.rotation.y));
      }

      const impStr = THREE.MathUtils.clamp(combatImpactStrength || 1, 0.5, 1.8);
      anim.rLegRecoilVel.copy(anim.kickHitNormalWorld).multiplyScalar(1.55 * impStr);
      anim.rLegRecoilVel.y += 0.42 * impStr;
      anim.combatTorsoPitchVel -= 0.95 * impStr;
      anim.combatTorsoYawVel += 1.05 * impStr;
    }

    const kLeg = 175;
    const cLeg = 24;
    const subLegDt = Math.min(0.025, dt);
    const accX = -kLeg * anim.rLegRecoilPos.x - cLeg * anim.rLegRecoilVel.x;
    const accY = -kLeg * anim.rLegRecoilPos.y - cLeg * anim.rLegRecoilVel.y;
    const accZ = -kLeg * anim.rLegRecoilPos.z - cLeg * anim.rLegRecoilVel.z;
    anim.rLegRecoilVel.x += accX * subLegDt;
    anim.rLegRecoilVel.y += accY * subLegDt;
    anim.rLegRecoilVel.z += accZ * subLegDt;
    anim.rLegRecoilPos.x = THREE.MathUtils.clamp(anim.rLegRecoilPos.x + anim.rLegRecoilVel.x * subLegDt, -0.28, 0.28);
    anim.rLegRecoilPos.y = THREE.MathUtils.clamp(anim.rLegRecoilPos.y + anim.rLegRecoilVel.y * subLegDt, -0.22, 0.28);
    anim.rLegRecoilPos.z = THREE.MathUtils.clamp(anim.rLegRecoilPos.z + anim.rLegRecoilVel.z * subLegDt, -0.28, 0.28);
  }

  const evalKickMotion = (
    loadEnd: number,
    snapEnd: number,
    holdEnd: number,
    retractEnd: number
  ): { load: number; drive: number; weight: number; hitRetreatT: number } => {
    if (!anim.kickHitActive) {
      const { load, drive } = strikeCurve(activeStrikeP, loadEnd, snapEnd, holdEnd, retractEnd);
      return { load, drive, weight: Math.max(load, drive), hitRetreatT: 0 };
    }
    const hitP = anim.kickHitAtP;
    const hitCurve = strikeCurve(hitP, loadEnd, snapEnd, holdEnd, retractEnd);
    const baseCurve = strikeCurve(activeStrikeP, loadEnd, snapEnd, holdEnd, retractEnd);
    const pauseEnd = hitP + 0.025;
    const retreatDoneP = Math.min(retractEnd, hitP + 0.30);
    const hitRetreatT =
      activeStrikeP <= pauseEnd
        ? 0
        : THREE.MathUtils.smoothstep(activeStrikeP, pauseEnd, Math.max(pauseEnd + 0.04, retreatDoneP));
    const drive = hitCurve.drive * (1 - hitRetreatT);
    const weightFade = THREE.MathUtils.smoothstep(
      activeStrikeP,
      pauseEnd + 0.06,
      Math.min(retractEnd, hitP + 0.38)
    );
    const weight = Math.max(baseCurve.load, hitCurve.drive) * (1 - weightFade);
    return { load: baseCurve.load, drive, weight, hitRetreatT };
  };

  const kickTargetLowness =
    isLegStrike && combatTargetWorld
      ? THREE.MathUtils.clamp((playerWorldY + 0.72 - combatTargetWorld.y) / 0.54, 0, 1)
      : 0;

  // Step 2nd-order torso impact recoil spring
  {
    const kTorso = 145;
    const cTorso = 15.5;
    anim.combatTorsoPitchVel += (-kTorso * anim.combatTorsoPitchSpring - cTorso * anim.combatTorsoPitchVel) * dt;
    anim.combatTorsoPitchSpring = THREE.MathUtils.clamp(
      anim.combatTorsoPitchSpring + anim.combatTorsoPitchVel * dt,
      -0.35,
      0.35
    );
    anim.combatTorsoYawVel += (-kTorso * anim.combatTorsoYawSpring - cTorso * anim.combatTorsoYawVel) * dt;
    anim.combatTorsoYawSpring = THREE.MathUtils.clamp(
      anim.combatTorsoYawSpring + anim.combatTorsoYawVel * dt,
      -0.42,
      0.42
    );
    if (Math.abs(anim.combatTorsoPitchSpring) < 0.001 && Math.abs(anim.combatTorsoPitchVel) < 0.01) {
      anim.combatTorsoPitchSpring = 0;
      anim.combatTorsoPitchVel = 0;
    }
    if (Math.abs(anim.combatTorsoYawSpring) < 0.001 && Math.abs(anim.combatTorsoYawVel) < 0.01) {
      anim.combatTorsoYawSpring = 0;
      anim.combatTorsoYawVel = 0;
    }
  }

  let lStepX = 0;
  let lStepZ = 0;
  let rStepX = 0;
  let rStepZ = 0;

  if (guardW > 0.004 && canCombatOverlay) {
    const isCrouchCombat = state === 'CROUCH_IDLE' || state === 'CROUCH_WALK';
    const isMovingCombat = footIkMode === 'GAIT';
    const isTiredCombat = state === 'EXHAUSTED' || state === 'EXHAUSTED_WALK';
    const weaveWave = Math.sin(anim.idleTime * 2.8);
    const bounceWave = Math.abs(Math.sin(anim.idleTime * 2.8));

    anim.combatSlipBlend = THREE.MathUtils.damp(
      anim.combatSlipBlend,
      hasActiveStrike ? 0 : combatSlip,
      18.0,
      dt
    );
    const slipVal = anim.combatSlipBlend;
    const slipMag = Math.abs(slipVal);

    // Upright, relaxed athletic orthodox boxing stance: bladed shoulders, chin tucked, NO squat & NO leg split
    let guardPelvisYaw = isMovingCombat ? -0.16 : -0.28 + weaveWave * 0.025;
    let guardChestYaw = isMovingCombat ? -0.10 : -0.20 + weaveWave * 0.032;
    let guardSpinePitch = isCrouchCombat ? 0.30 : isTiredCombat ? 0.20 : 0.042;
    let guardChestPitch = isCrouchCombat ? 0.14 : isTiredCombat ? 0.10 : 0.022;
    let guardChestRoll = 0.032 + weaveWave * 0.022;
    let guardHeadPitch = isCrouchCombat ? -0.28 : 0.095;
    let guardHeadYaw = isMovingCombat ? 0.24 : 0.44 - weaveWave * 0.045;

    if (slipMag > 0.005) {
      // Boxing head movement: slipVal = -1 (Slip Left: lean +X, chestRoll < 0), +1 (Slip Right: lean -X, chestRoll > 0)
      guardChestRoll += slipVal * 0.25;
      guardChestYaw += slipVal * 0.24;
      guardPelvisYaw += slipVal * 0.12;
      guardSpinePitch += slipMag * 0.13;
      guardChestPitch += slipMag * 0.05;
      guardHeadYaw -= slipVal * 0.26;
      guardHeadPitch -= slipMag * 0.06;
      if (!isCrouchCombat) {
        TARGET.pelvisY -= 0.034 * slipMag * guardW;
      }
      blendLambda = Math.max(blendLambda, 34);
    }

    if (!isCrouchCombat) {
      // Natural upright boxer poise (~1.1cm unlocked knees, zero crouch)
      TARGET.pelvisY -= (isMovingCombat ? 0.006 : 0.011 + bounceWave * 0.005) * guardW;
      TARGET.pelvisRoll += (0.012 + weaveWave * 0.008 + slipVal * 0.05) * guardW;
    }

    if (footIkMode === 'STAND' && !isCrouchCombat) {
      // Compact shoulder-width boxer stagger anchored cleanly around root (never splits)
      lStepX = 0.014;
      lStepZ = 0.068;
      rStepX = -0.024;
      rStepZ = -0.068;

      TARGET.lHipX = THREE.MathUtils.lerp(TARGET.lHipX, -0.055, guardW * 0.85);
      TARGET.lHipZ = THREE.MathUtils.lerp(TARGET.lHipZ, 0.022, guardW * 0.85);
      TARGET.lKneeX = THREE.MathUtils.lerp(TARGET.lKneeX, 0.10, guardW * 0.85);
      TARGET.rHipX = THREE.MathUtils.lerp(TARGET.rHipX, 0.055, guardW * 0.85);
      TARGET.rHipZ = THREE.MathUtils.lerp(TARGET.rHipZ, -0.022, guardW * 0.85);
      TARGET.rKneeX = THREE.MathUtils.lerp(TARGET.rKneeX, 0.10, guardW * 0.85);
      standLFootYaw = THREE.MathUtils.lerp(standLFootYaw, 0.14, guardW);
      standRFootYaw = THREE.MathUtils.lerp(standRFootYaw, -0.26, guardW);
    }

    // FK baseline matching tight boxing shell (Post-FK Spring-Driven 2-Bone IK handles final pose)
    TARGET.lShoulderX = THREE.MathUtils.lerp(TARGET.lShoulderX, -1.24, guardW);
    TARGET.lShoulderZ = THREE.MathUtils.lerp(TARGET.lShoulderZ, -0.12, guardW);
    TARGET.lElbowX = THREE.MathUtils.lerp(TARGET.lElbowX, -2.08, guardW);
    TARGET.lHandX = THREE.MathUtils.lerp(TARGET.lHandX, 0.04, guardW);

    TARGET.rShoulderX = THREE.MathUtils.lerp(TARGET.rShoulderX, -1.18, guardW);
    TARGET.rShoulderZ = THREE.MathUtils.lerp(TARGET.rShoulderZ, 0.14, guardW);
    TARGET.rElbowX = THREE.MathUtils.lerp(TARGET.rElbowX, -2.18, guardW);
    TARGET.rHandX = THREE.MathUtils.lerp(TARGET.rHandX, 0.04, guardW);

    // Upper-chest reach lean into outer-range strikes so punches & kicks visually connect cleanly
    let targetReachLean = 0;
    if (hasActiveStrike && combatTargetWorld) {
      const horizDistToTarget = Math.hypot(
        combatTargetWorld.x - joints.root.position.x,
        combatTargetWorld.z - joints.root.position.z
      );
      targetReachLean = THREE.MathUtils.clamp((horizDistToTarget - 0.56) / 0.58, 0, 1) * 0.14;
    }

    if (hasActiveStrike) {
      if (punchType === 'JAB') {
        const { load, drive } = strikeCurve(activeStrikeP, 0.05, 0.24, 0.34, 0.86);
        guardPelvisYaw = THREE.MathUtils.lerp(guardPelvisYaw, -0.22, load);
        guardPelvisYaw = THREE.MathUtils.lerp(guardPelvisYaw, -0.36, drive);
        guardChestYaw = THREE.MathUtils.lerp(guardChestYaw, -0.12, load);
        guardChestYaw = THREE.MathUtils.lerp(guardChestYaw, -0.44, drive);
        guardChestRoll = THREE.MathUtils.lerp(guardChestRoll, -0.05, drive);
        guardSpinePitch += (0.04 + targetReachLean) * drive;
        guardHeadYaw = THREE.MathUtils.lerp(guardHeadYaw, 0.70, drive);
        guardHeadPitch += 0.04 * drive;
        if (!isCrouchCombat) TARGET.pelvisY -= 0.006 * drive;

        if (footIkMode === 'STAND' && !isCrouchCombat) {
          lStepZ += 0.055 * drive;
          standLFootYaw += 0.08 * drive;
          standRFootPitch = THREE.MathUtils.lerp(standRFootPitch, 0.12, drive);
        }
        blendLambda = Math.max(blendLambda, 40);
      } else if (punchType === 'RIGHT_CROSS') {
        const { load, drive } = strikeCurve(activeStrikeP, 0.09, 0.28, 0.38, 0.90);
        guardPelvisYaw = THREE.MathUtils.lerp(guardPelvisYaw, -0.40, load);
        guardPelvisYaw = THREE.MathUtils.lerp(guardPelvisYaw, 0.44, drive);
        guardChestYaw = THREE.MathUtils.lerp(guardChestYaw, -0.24, load);
        guardChestYaw = THREE.MathUtils.lerp(guardChestYaw, 0.56, drive);
        guardChestRoll = THREE.MathUtils.lerp(guardChestRoll, -0.04, load);
        guardChestRoll = THREE.MathUtils.lerp(guardChestRoll, 0.10, drive);
        guardSpinePitch += (0.05 + targetReachLean) * drive;
        guardHeadYaw = THREE.MathUtils.lerp(guardHeadYaw, 0.54, load);
        guardHeadYaw = THREE.MathUtils.lerp(guardHeadYaw, -0.82, drive);
        guardHeadPitch += 0.04 * drive;
        if (!isCrouchCombat) TARGET.pelvisY -= 0.010 * drive;

        if (footIkMode === 'STAND' && !isCrouchCombat) {
          lStepZ += 0.035 * drive;
          rStepZ += 0.035 * drive;
          TARGET.rHipY -= 0.24 * drive;
          standRFootPitch = THREE.MathUtils.lerp(standRFootPitch, 0.28, drive);
          standRFootYaw = THREE.MathUtils.lerp(standRFootYaw, 0.36, drive);
          standLFootYaw = THREE.MathUtils.lerp(standLFootYaw, 0.06, drive);
        }
        blendLambda = Math.max(blendLambda, 42);
      } else if (punchType === 'RIGHT_OVERHAND') {
        const { load, drive } = strikeCurve(activeStrikeP, 0.14, 0.37, 0.47, 0.94);
        const crashW = Math.max(load * 0.45, drive);
        guardPelvisYaw = THREE.MathUtils.lerp(guardPelvisYaw, -0.46, load);
        guardPelvisYaw = THREE.MathUtils.lerp(guardPelvisYaw, 0.48, drive);
        guardChestYaw = THREE.MathUtils.lerp(guardChestYaw, -0.28, load);
        guardChestYaw = THREE.MathUtils.lerp(guardChestYaw, 0.58, drive);
        guardChestRoll = THREE.MathUtils.lerp(guardChestRoll, 0.12, load);
        guardChestRoll = THREE.MathUtils.lerp(guardChestRoll, 0.24, drive);
        guardSpinePitch += (0.08 + targetReachLean) * drive + 0.025 * load;
        guardChestPitch += 0.045 * drive;
        guardHeadYaw = THREE.MathUtils.lerp(guardHeadYaw, 0.60, load);
        guardHeadYaw = THREE.MathUtils.lerp(guardHeadYaw, -0.84, drive);
        guardHeadPitch += 0.05 * crashW;
        if (!isCrouchCombat) TARGET.pelvisY -= 0.014 * (load * 0.4 + drive);

        if (footIkMode === 'STAND' && !isCrouchCombat) {
          lStepX += 0.04 * crashW;
          lStepZ += 0.055 * crashW;
          rStepZ += 0.035 * drive;
          TARGET.rHipY -= 0.26 * drive;
          standRFootPitch = THREE.MathUtils.lerp(standRFootPitch, 0.30, drive);
          standRFootYaw = THREE.MathUtils.lerp(standRFootYaw, 0.38, drive);
        }
        blendLambda = Math.max(blendLambda, 38);
      } else if (punchType === 'LEFT_OVERHAND') {
        const { load, drive } = strikeCurve(activeStrikeP, 0.14, 0.37, 0.47, 0.94);
        const crashW = Math.max(load * 0.45, drive);
        guardPelvisYaw = THREE.MathUtils.lerp(guardPelvisYaw, -0.50, load);
        guardPelvisYaw = THREE.MathUtils.lerp(guardPelvisYaw, 0.22, drive);
        guardChestYaw = THREE.MathUtils.lerp(guardChestYaw, -0.32, load);
        guardChestYaw = THREE.MathUtils.lerp(guardChestYaw, -0.46, drive);
        guardChestRoll = THREE.MathUtils.lerp(guardChestRoll, -0.14, load);
        guardChestRoll = THREE.MathUtils.lerp(guardChestRoll, -0.22, drive);
        guardSpinePitch += (0.075 + targetReachLean) * drive + 0.025 * load;
        guardChestPitch += 0.04 * drive;
        guardHeadYaw = THREE.MathUtils.lerp(guardHeadYaw, 0.68, load);
        guardHeadYaw = THREE.MathUtils.lerp(guardHeadYaw, 0.52, drive);
        if (!isCrouchCombat) TARGET.pelvisY -= 0.012 * (load * 0.4 + drive);

        if (footIkMode === 'STAND' && !isCrouchCombat) {
          lStepX -= 0.028 * crashW;
          lStepZ += 0.05 * crashW;
          standLFootPitch = THREE.MathUtils.lerp(standLFootPitch, 0.16, drive);
        }
        blendLambda = Math.max(blendLambda, 38);
      } else if (punchType === 'RIGHT_UPPERCUT') {
        const { load, drive } = strikeCurve(activeStrikeP, 0.12, 0.32, 0.42, 0.91);
        const coilW = load;
        guardPelvisYaw = THREE.MathUtils.lerp(guardPelvisYaw, -0.44, coilW);
        guardPelvisYaw = THREE.MathUtils.lerp(guardPelvisYaw, 0.40, drive);
        guardChestYaw = THREE.MathUtils.lerp(guardChestYaw, -0.26, coilW);
        guardChestYaw = THREE.MathUtils.lerp(guardChestYaw, 0.48, drive);
        guardChestRoll = THREE.MathUtils.lerp(guardChestRoll, -0.14, coilW);
        guardChestRoll = THREE.MathUtils.lerp(guardChestRoll, 0.14, drive);
        guardSpinePitch += (combatTargetLower ? 0.09 : 0.035) * coilW + (combatTargetLower ? 0.05 : 0.0) * drive;
        guardChestPitch += 0.035 * coilW - 0.06 * drive;
        guardHeadYaw = THREE.MathUtils.lerp(guardHeadYaw, 0.54, coilW);
        guardHeadYaw = THREE.MathUtils.lerp(guardHeadYaw, -0.72, drive);
        if (!isCrouchCombat) {
          TARGET.pelvisY += -0.016 * coilW + 0.018 * drive;
        }

        if (footIkMode === 'STAND' && !isCrouchCombat) {
          lStepZ += 0.04 * drive;
          TARGET.rHipY -= 0.22 * drive;
          standRFootPitch = THREE.MathUtils.lerp(standRFootPitch, 0.26, drive);
          standRFootYaw = THREE.MathUtils.lerp(standRFootYaw, 0.32, drive);
        }
        blendLambda = Math.max(blendLambda, 40);
      } else if (punchType === 'LEFT_UPPERCUT') {
        const { load, drive } = strikeCurve(activeStrikeP, 0.12, 0.32, 0.42, 0.91);
        const coilW = load;
        guardPelvisYaw = THREE.MathUtils.lerp(guardPelvisYaw, -0.48, coilW);
        guardPelvisYaw = THREE.MathUtils.lerp(guardPelvisYaw, -0.14, drive);
        guardChestYaw = THREE.MathUtils.lerp(guardChestYaw, -0.32, coilW);
        guardChestYaw = THREE.MathUtils.lerp(guardChestYaw, 0.14, drive);
        guardChestRoll = THREE.MathUtils.lerp(guardChestRoll, 0.14, coilW);
        guardChestRoll = THREE.MathUtils.lerp(guardChestRoll, -0.10, drive);
        guardSpinePitch += (combatTargetLower ? 0.08 : 0.03) * coilW + (combatTargetLower ? 0.04 : 0.0) * drive;
        guardChestPitch += 0.03 * coilW - 0.05 * drive;
        guardHeadYaw = THREE.MathUtils.lerp(guardHeadYaw, 0.62, coilW);
        guardHeadYaw = THREE.MathUtils.lerp(guardHeadYaw, 0.18, drive);
        if (!isCrouchCombat) {
          TARGET.pelvisY += -0.015 * coilW + 0.016 * drive;
        }

        if (footIkMode === 'STAND' && !isCrouchCombat) {
          lStepZ += 0.04 * drive;
          standLFootPitch = THREE.MathUtils.lerp(standLFootPitch, 0.16, drive);
          standLFootYaw = THREE.MathUtils.lerp(standLFootYaw, -0.18, drive);
        }
        blendLambda = Math.max(blendLambda, 40);
      } else if (punchType === 'RIGHT_HOOK') {
        const { load, drive } = strikeCurve(activeStrikeP, 0.12, 0.33, 0.43, 0.92);
        guardPelvisYaw = THREE.MathUtils.lerp(guardPelvisYaw, -0.44, load);
        guardPelvisYaw = THREE.MathUtils.lerp(guardPelvisYaw, 0.46, drive);
        guardChestYaw = THREE.MathUtils.lerp(guardChestYaw, -0.24, load);
        guardChestYaw = THREE.MathUtils.lerp(guardChestYaw, 0.56, drive);
        guardChestRoll = THREE.MathUtils.lerp(guardChestRoll, -0.08, load);
        guardChestRoll = THREE.MathUtils.lerp(guardChestRoll, 0.14, drive);
        guardSpinePitch += (0.04 + targetReachLean * 0.5) * drive;
        guardHeadYaw = THREE.MathUtils.lerp(guardHeadYaw, 0.54, load);
        guardHeadYaw = THREE.MathUtils.lerp(guardHeadYaw, -0.80, drive);
        if (!isCrouchCombat) TARGET.pelvisY -= 0.010 * (load * 0.4 + drive);

        if (footIkMode === 'STAND' && !isCrouchCombat) {
          lStepZ += 0.04 * drive;
          TARGET.rHipY -= 0.24 * drive;
          standRFootPitch = THREE.MathUtils.lerp(standRFootPitch, 0.26, drive);
          standRFootYaw = THREE.MathUtils.lerp(standRFootYaw, 0.34, drive);
        }
        blendLambda = Math.max(blendLambda, 38);
      } else if (punchType === 'LEFT_HOOK') {
        const { load, drive } = strikeCurve(activeStrikeP, 0.12, 0.33, 0.43, 0.92);
        guardPelvisYaw = THREE.MathUtils.lerp(guardPelvisYaw, -0.48, load);
        guardPelvisYaw = THREE.MathUtils.lerp(guardPelvisYaw, 0.30, drive);
        guardChestYaw = THREE.MathUtils.lerp(guardChestYaw, -0.32, load);
        guardChestYaw = THREE.MathUtils.lerp(guardChestYaw, 0.46, drive);
        guardChestRoll = THREE.MathUtils.lerp(guardChestRoll, -0.10, load);
        guardChestRoll = THREE.MathUtils.lerp(guardChestRoll, 0.10, drive);
        guardSpinePitch += (0.04 + targetReachLean * 0.5) * drive;
        guardHeadYaw = THREE.MathUtils.lerp(guardHeadYaw, 0.60, load);
        guardHeadYaw = THREE.MathUtils.lerp(guardHeadYaw, -0.66, drive);
        if (!isCrouchCombat) TARGET.pelvisY -= 0.010 * (load * 0.4 + drive);

        if (footIkMode === 'STAND' && !isCrouchCombat) {
          lStepZ += 0.03 * drive;
          TARGET.lHipY -= 0.24 * drive;
          standLFootPitch = THREE.MathUtils.lerp(standLFootPitch, 0.18, drive);
          standLFootYaw = THREE.MathUtils.lerp(standLFootYaw, -0.30, drive);
        }
        blendLambda = Math.max(blendLambda, 38);
      } else if (punchType === 'RIGHT_BODY_HOOK') {
        const { load, drive } = strikeCurve(activeStrikeP, 0.12, 0.31, 0.41, 0.91);
        guardPelvisYaw = THREE.MathUtils.lerp(guardPelvisYaw, -0.42, load);
        guardPelvisYaw = THREE.MathUtils.lerp(guardPelvisYaw, 0.46, drive);
        guardChestYaw = THREE.MathUtils.lerp(guardChestYaw, -0.22, load);
        guardChestYaw = THREE.MathUtils.lerp(guardChestYaw, 0.54, drive);
        guardChestRoll = THREE.MathUtils.lerp(guardChestRoll, -0.14, load);
        guardChestRoll = THREE.MathUtils.lerp(guardChestRoll, 0.16, drive);
        guardSpinePitch += (0.075 + targetReachLean * 0.4) * drive + 0.04 * load;
        guardHeadYaw = THREE.MathUtils.lerp(guardHeadYaw, 0.52, load);
        guardHeadYaw = THREE.MathUtils.lerp(guardHeadYaw, -0.76, drive);
        if (!isCrouchCombat) TARGET.pelvisY -= 0.016 * (load * 0.5 + drive);

        if (footIkMode === 'STAND' && !isCrouchCombat) {
          lStepZ += 0.04 * drive;
          TARGET.rHipY -= 0.22 * drive;
          standRFootPitch = THREE.MathUtils.lerp(standRFootPitch, 0.26, drive);
          standRFootYaw = THREE.MathUtils.lerp(standRFootYaw, 0.32, drive);
        }
        blendLambda = Math.max(blendLambda, 38);
      } else if (punchType === 'LEFT_BODY_HOOK') {
        // Classic liver shot: slight left rib-slip without squatting, whips lead hook under ribcage
        const { load, drive } = strikeCurve(activeStrikeP, 0.12, 0.31, 0.41, 0.91);
        guardPelvisYaw = THREE.MathUtils.lerp(guardPelvisYaw, -0.48, load);
        guardPelvisYaw = THREE.MathUtils.lerp(guardPelvisYaw, 0.30, drive);
        guardChestYaw = THREE.MathUtils.lerp(guardChestYaw, -0.30, load);
        guardChestYaw = THREE.MathUtils.lerp(guardChestYaw, 0.46, drive);
        guardChestRoll = THREE.MathUtils.lerp(guardChestRoll, 0.14, load);
        guardChestRoll = THREE.MathUtils.lerp(guardChestRoll, -0.16, drive);
        guardSpinePitch += (0.07 + targetReachLean * 0.4) * drive + 0.035 * load;
        guardHeadYaw = THREE.MathUtils.lerp(guardHeadYaw, 0.58, load);
        guardHeadYaw = THREE.MathUtils.lerp(guardHeadYaw, -0.62, drive);
        if (!isCrouchCombat) TARGET.pelvisY -= 0.016 * (load * 0.5 + drive);

        if (footIkMode === 'STAND' && !isCrouchCombat) {
          lStepX += 0.03 * (load * 0.5 + drive);
          lStepZ += 0.045 * drive;
          TARGET.lHipY -= 0.22 * drive;
          standLFootPitch = THREE.MathUtils.lerp(standLFootPitch, 0.16, drive);
          standLFootYaw = THREE.MathUtils.lerp(standLFootYaw, -0.26, drive);
        }
        blendLambda = Math.max(blendLambda, 38);
      } else if (punchType === 'RIGHT_BODY_CROSS') {
        // Level-change rear straight spear to solar plexus while slipping head left off centerline
        const { load, drive } = strikeCurve(activeStrikeP, 0.08, 0.28, 0.38, 0.90);
        const dropW = Math.max(load * 0.55, drive);
        guardPelvisYaw = THREE.MathUtils.lerp(guardPelvisYaw, -0.42, load);
        guardPelvisYaw = THREE.MathUtils.lerp(guardPelvisYaw, 0.48, drive);
        guardChestYaw = THREE.MathUtils.lerp(guardChestYaw, -0.24, load);
        guardChestYaw = THREE.MathUtils.lerp(guardChestYaw, 0.62, drive);
        guardChestRoll = THREE.MathUtils.lerp(guardChestRoll, -0.16, dropW);
        guardSpinePitch += (0.14 + targetReachLean * 0.6) * drive + 0.055 * load;
        guardChestPitch += 0.05 * drive;
        guardHeadYaw = THREE.MathUtils.lerp(guardHeadYaw, 0.52, load);
        guardHeadYaw = THREE.MathUtils.lerp(guardHeadYaw, -0.78, drive);
        guardHeadPitch -= 0.05 * dropW;
        if (!isCrouchCombat) TARGET.pelvisY -= 0.048 * dropW;

        if (footIkMode === 'STAND' && !isCrouchCombat) {
          lStepZ += 0.065 * drive;
          rStepZ += 0.03 * drive;
          TARGET.rHipY -= 0.24 * drive;
          standRFootPitch = THREE.MathUtils.lerp(standRFootPitch, 0.28, drive);
          standRFootYaw = THREE.MathUtils.lerp(standRFootYaw, 0.36, drive);
          standLFootYaw = THREE.MathUtils.lerp(standLFootYaw, 0.06, drive);
        }
        blendLambda = Math.max(blendLambda, 42);
      } else if (punchType === 'LEFT_SHOVEL_HOOK') {
        // 45-degree diagonal upward-inward liver/chin shovel hook
        const { load, drive } = strikeCurve(activeStrikeP, 0.11, 0.30, 0.40, 0.91);
        guardPelvisYaw = THREE.MathUtils.lerp(guardPelvisYaw, -0.48, load);
        guardPelvisYaw = THREE.MathUtils.lerp(guardPelvisYaw, 0.34, drive);
        guardChestYaw = THREE.MathUtils.lerp(guardChestYaw, -0.32, load);
        guardChestYaw = THREE.MathUtils.lerp(guardChestYaw, 0.50, drive);
        guardChestRoll = THREE.MathUtils.lerp(guardChestRoll, -0.15, load);
        guardChestRoll = THREE.MathUtils.lerp(guardChestRoll, 0.16, drive);
        guardSpinePitch += (0.045 + targetReachLean * 0.35) * drive + 0.03 * load;
        guardChestPitch += 0.025 * load - 0.035 * drive;
        guardHeadYaw = THREE.MathUtils.lerp(guardHeadYaw, 0.60, load);
        guardHeadYaw = THREE.MathUtils.lerp(guardHeadYaw, -0.62, drive);
        if (!isCrouchCombat) {
          TARGET.pelvisY += -0.022 * load + 0.010 * drive;
        }

        if (footIkMode === 'STAND' && !isCrouchCombat) {
          lStepX += 0.028 * (load * 0.4 + drive);
          lStepZ += 0.042 * drive;
          TARGET.lHipY -= 0.24 * drive;
          standLFootPitch = THREE.MathUtils.lerp(standLFootPitch, 0.18, drive);
          standLFootYaw = THREE.MathUtils.lerp(standLFootYaw, -0.28, drive);
        }
        blendLambda = Math.max(blendLambda, 40);
      } else if (punchType === 'RIGHT_ELBOW') {
        const { load, drive } = strikeCurve(activeStrikeP, 0.10, 0.29, 0.39, 0.91);
        guardPelvisYaw = THREE.MathUtils.lerp(guardPelvisYaw, -0.38, load);
        guardPelvisYaw = THREE.MathUtils.lerp(guardPelvisYaw, 0.48, drive);
        guardChestYaw = THREE.MathUtils.lerp(guardChestYaw, -0.20, load);
        guardChestYaw = THREE.MathUtils.lerp(guardChestYaw, 0.58, drive);
        guardChestRoll = THREE.MathUtils.lerp(guardChestRoll, -0.05, load);
        guardChestRoll = THREE.MathUtils.lerp(guardChestRoll, 0.12, drive);
        guardSpinePitch += 0.045 * drive;
        guardHeadYaw = THREE.MathUtils.lerp(guardHeadYaw, 0.52, load);
        guardHeadYaw = THREE.MathUtils.lerp(guardHeadYaw, -0.82, drive);
        if (!isCrouchCombat) TARGET.pelvisY -= 0.010 * drive;

        if (footIkMode === 'STAND' && !isCrouchCombat) {
          lStepZ += 0.045 * drive;
          TARGET.rHipY -= 0.24 * drive;
          standRFootPitch = THREE.MathUtils.lerp(standRFootPitch, 0.24, drive);
          standRFootYaw = THREE.MathUtils.lerp(standRFootYaw, 0.34, drive);
        }
        blendLambda = Math.max(blendLambda, 40);
      } else if (punchType === 'LEFT_ELBOW') {
        const { load, drive } = strikeCurve(activeStrikeP, 0.10, 0.29, 0.39, 0.91);
        guardPelvisYaw = THREE.MathUtils.lerp(guardPelvisYaw, -0.46, load);
        guardPelvisYaw = THREE.MathUtils.lerp(guardPelvisYaw, 0.24, drive);
        guardChestYaw = THREE.MathUtils.lerp(guardChestYaw, -0.32, load);
        guardChestYaw = THREE.MathUtils.lerp(guardChestYaw, 0.26, drive);
        guardChestRoll = THREE.MathUtils.lerp(guardChestRoll, -0.08, load);
        guardChestRoll = THREE.MathUtils.lerp(guardChestRoll, 0.10, drive);
        guardSpinePitch += 0.045 * drive;
        guardHeadYaw = THREE.MathUtils.lerp(guardHeadYaw, 0.62, load);
        guardHeadYaw = THREE.MathUtils.lerp(guardHeadYaw, -0.44, drive);
        if (!isCrouchCombat) TARGET.pelvisY -= 0.010 * drive;

        if (footIkMode === 'STAND' && !isCrouchCombat) {
          lStepZ += 0.04 * drive;
          TARGET.lHipY -= 0.22 * drive;
          standLFootPitch = THREE.MathUtils.lerp(standLFootPitch, 0.16, drive);
          standLFootYaw = THREE.MathUtils.lerp(standLFootYaw, -0.28, drive);
        }
        blendLambda = Math.max(blendLambda, 40);
      } else if (punchType === 'FRONT_PUSH_KICK') {
        const { load, drive } = evalKickMotion(0.14, 0.34, 0.46, 0.92);
        const kickW = Math.max(load * 0.65, drive);
        guardPelvisYaw = THREE.MathUtils.lerp(
          guardPelvisYaw,
          THREE.MathUtils.lerp(0.22, 0.10, kickTargetLowness),
          kickW
        );
        guardChestYaw = THREE.MathUtils.lerp(
          guardChestYaw,
          THREE.MathUtils.lerp(-0.22, -0.08, kickTargetLowness),
          drive
        );
        guardChestRoll = THREE.MathUtils.lerp(
          guardChestRoll,
          THREE.MathUtils.lerp(0.09, 0.03, kickTargetLowness),
          drive
        );
        guardSpinePitch += THREE.MathUtils.lerp(-0.22, 0.24, kickTargetLowness) * drive;
        guardChestPitch += THREE.MathUtils.lerp(-0.10, 0.14, kickTargetLowness) * drive;
        guardHeadPitch += (0.14 + 0.20 * kickTargetLowness) * drive;
        if (!isCrouchCombat) {
          TARGET.pelvisY -= (0.018 + 0.044 * kickTargetLowness) * kickW;
          lStepX = -0.02 * kickW;
          lStepZ = -0.04 * kickW;
        }
        standLFootYaw = THREE.MathUtils.lerp(
          standLFootYaw,
          THREE.MathUtils.lerp(0.26, 0.14, kickTargetLowness),
          kickW
        );
        blendLambda = Math.max(blendLambda, 38);
      } else if (punchType === 'ROUNDHOUSE_KICK') {
        const { load, drive } = evalKickMotion(0.16, 0.37, 0.48, 0.94);
        const kickW = Math.max(load * 0.65, drive);
        guardPelvisYaw = THREE.MathUtils.lerp(
          guardPelvisYaw,
          THREE.MathUtils.lerp(1.08, 0.62, kickTargetLowness),
          kickW
        );
        guardChestYaw = THREE.MathUtils.lerp(guardChestYaw, 0.36, drive);
        guardChestRoll = THREE.MathUtils.lerp(
          guardChestRoll,
          THREE.MathUtils.lerp(0.30, 0.10, kickTargetLowness),
          drive
        );
        guardSpinePitch += THREE.MathUtils.lerp(-0.14, 0.20, kickTargetLowness) * drive;
        guardChestPitch += THREE.MathUtils.lerp(-0.06, 0.12, kickTargetLowness) * drive;
        guardHeadYaw = THREE.MathUtils.lerp(guardHeadYaw, -0.48, drive);
        guardHeadPitch += (0.10 + 0.22 * kickTargetLowness) * drive;
        if (!isCrouchCombat) {
          TARGET.pelvisY -= (0.020 + 0.042 * kickTargetLowness) * kickW;
          lStepX = 0.0;
          lStepZ = -0.03 * kickW;
        }
        standLFootYaw = THREE.MathUtils.lerp(
          standLFootYaw,
          THREE.MathUtils.lerp(1.04, 0.56, kickTargetLowness),
          kickW
        );
        blendLambda = Math.max(blendLambda, 38);
      } else if (punchType === 'LOW_LEG_KICK') {
        const { load, drive } = evalKickMotion(0.12, 0.33, 0.44, 0.90);
        const kickW = Math.max(load * 0.65, drive);
        guardPelvisYaw = THREE.MathUtils.lerp(
          guardPelvisYaw,
          THREE.MathUtils.lerp(0.90, 0.44, kickTargetLowness),
          kickW
        );
        guardChestYaw = THREE.MathUtils.lerp(
          guardChestYaw,
          THREE.MathUtils.lerp(0.28, 0.14, kickTargetLowness),
          drive
        );
        guardChestRoll = THREE.MathUtils.lerp(
          guardChestRoll,
          THREE.MathUtils.lerp(0.22, 0.07, kickTargetLowness),
          drive
        );
        guardSpinePitch += (0.03 + 0.22 * kickTargetLowness) * drive;
        guardChestPitch += 0.12 * kickTargetLowness * drive;
        guardHeadYaw = THREE.MathUtils.lerp(
          guardHeadYaw,
          THREE.MathUtils.lerp(-0.38, -0.16, kickTargetLowness),
          drive
        );
        guardHeadPitch += (0.06 + 0.24 * kickTargetLowness) * drive;
        if (!isCrouchCombat) {
          TARGET.pelvisY -= (0.042 + 0.038 * kickTargetLowness) * kickW;
          lStepX = 0.0;
          lStepZ = -0.02 * kickW;
        }
        standLFootYaw = THREE.MathUtils.lerp(
          standLFootYaw,
          THREE.MathUtils.lerp(0.82, 0.38, kickTargetLowness),
          kickW
        );
        blendLambda = Math.max(blendLambda, 40);
      } else {
        // CLINCH_KNEE
        const { load, drive } = evalKickMotion(0.11, 0.30, 0.42, 0.90);
        const kneeW = Math.max(load * 0.55, drive);
        guardPelvisYaw = THREE.MathUtils.lerp(guardPelvisYaw, 0.26, kneeW);
        guardChestYaw = THREE.MathUtils.lerp(guardChestYaw, -0.12, kneeW);
        guardChestRoll = THREE.MathUtils.lerp(guardChestRoll, 0.07, drive);
        guardSpinePitch -= 0.18 * drive - 0.07 * load;
        guardChestPitch -= 0.06 * drive;
        guardHeadPitch += 0.14 * drive;
        if (!isCrouchCombat) {
          TARGET.pelvisY += -0.016 * load + 0.030 * drive;
          lStepX = 0.0;
          lStepZ = -0.02 * kneeW;
        }
        standLFootPitch = THREE.MathUtils.lerp(standLFootPitch, 0.24, drive);
        blendLambda = Math.max(blendLambda, 42);
      }
    }

    TARGET.pelvisYaw = THREE.MathUtils.lerp(
      TARGET.pelvisYaw,
      guardPelvisYaw,
      guardW * (isMovingCombat ? 0.78 : 1.0)
    );
    TARGET.spineYaw = THREE.MathUtils.lerp(TARGET.spineYaw, 0.02, guardW);
    TARGET.chestYaw = THREE.MathUtils.lerp(
      TARGET.chestYaw,
      guardChestYaw + anim.combatTorsoYawSpring,
      guardW
    );
    TARGET.chestRoll = THREE.MathUtils.lerp(TARGET.chestRoll, guardChestRoll, guardW);
    TARGET.spinePitch = THREE.MathUtils.lerp(
      TARGET.spinePitch,
      guardSpinePitch + anim.combatTorsoPitchSpring * 0.45,
      guardW
    );
    TARGET.chestPitch = THREE.MathUtils.lerp(
      TARGET.chestPitch,
      guardChestPitch + anim.combatTorsoPitchSpring * 0.55,
      guardW
    );
    TARGET.headPitch = THREE.MathUtils.lerp(TARGET.headPitch, guardHeadPitch, guardW);
    TARGET.headYaw = THREE.MathUtils.lerp(TARGET.headYaw, guardHeadYaw, guardW);

    anim.lStandFootOffX = THREE.MathUtils.damp(anim.lStandFootOffX, lStepX, 22, dt);
    anim.lStandFootOffZ = THREE.MathUtils.damp(anim.lStandFootOffZ, lStepZ, 22, dt);
    anim.rStandFootOffX = THREE.MathUtils.damp(anim.rStandFootOffX, rStepX, 22, dt);
    anim.rStandFootOffZ = THREE.MathUtils.damp(anim.rStandFootOffZ, rStepZ, 22, dt);

    blendLambda = Math.max(blendLambda, 20);
  }

  const canReachDoor =
    doorBargeProgress <= 0 &&
    anim.combatGuardBlend < 0.05 &&
    punchProgress <= 0 &&
    (state === 'IDLE' ||
      state === 'IDLE_QUIRK' ||
      state === 'WALK' ||
      state === 'RUN' ||
      state === 'SPRINT' ||
      state === 'TAP_SPRINT' ||
      state === 'EXHAUSTED' ||
      state === 'EXHAUSTED_WALK' ||
      state === 'CROUCH_IDLE' ||
      state === 'CROUCH_WALK');

  const doorReachActive = Boolean(canReachDoor && doorReach && doorReach.weight > 0.01);
  if (doorReachActive && doorReach) {
    if (anim.doorReachWeight < 0.03) {
      anim.doorReachSide = doorReach.side;
    }
    const weightRate = doorReach.weight > anim.doorReachWeight ? 6.8 : 8.2;
    anim.doorReachWeight = THREE.MathUtils.damp(anim.doorReachWeight, doorReach.weight, weightRate, dt);
    TARGET.spinePitch += 0.075 * anim.doorReachWeight;
    TARGET.chestYaw += -anim.doorReachSide * 0.14 * anim.doorReachWeight;
  } else {
    anim.doorReachWeight = THREE.MathUtils.damp(anim.doorReachWeight, 0, 8.2, dt);
    if (anim.doorReachWeight < 0.004) anim.doorReachWeight = 0;
  }

  // GTA 5-style smooth cross-fade envelope between animation states (keep climb sway responsive!)
  let effLambda = blendLambda;
  if (anim.transitionTimer > 0) {
    const transProg = 1 - anim.transitionTimer / Math.max(0.01, anim.transitionDuration);
    const ease = transProg * transProg * (3 - 2 * transProg);
    const minCrossLambda = state === 'CLIMB' || state === 'CLIMB_VAULT' ? 14.0 : 6.8;
    effLambda = THREE.MathUtils.lerp(Math.min(blendLambda, minCrossLambda), blendLambda, ease);
  }

  const d = (cur: number, tgt: number) => THREE.MathUtils.damp(cur, tgt, effLambda, dt);

  anim.basePelvisY = d(anim.basePelvisY, TARGET.pelvisY);
  if (footIkMode === 'NONE') {
    anim.pelvisIkDrop = THREE.MathUtils.damp(anim.pelvisIkDrop, 0, 10, dt);
    anim.lFootIkBlend = THREE.MathUtils.damp(anim.lFootIkBlend, 0, 10, dt);
    anim.rFootIkBlend = THREE.MathUtils.damp(anim.rFootIkBlend, 0, 10, dt);
    // Clear stale surface/target heights & world stance pins whenever foot IK is inactive
    anim.ikInitialized = false;
    anim.rootPosInit = false;
    anim.lPinValid = false;
    anim.rPinValid = false;
    anim.lWasSwinging = false;
    anim.rWasSwinging = false;
  }

  joints.pelvis.position.x = d(joints.pelvis.position.x, TARGET.pelvisX);
  joints.pelvis.position.y = anim.basePelvisY + anim.pelvisIkDrop;
  joints.pelvis.position.z = 0;
  joints.rollPivot.position.x = 0;
  joints.rollPivot.position.y = useDirectRagdollHeight
    ? TARGET.rollPivotY
    : d(joints.rollPivot.position.y, TARGET.rollPivotY);
  joints.rollPivot.position.z = 0;

  if (useDirectRagdollOrientation) {
    joints.rollPivot.rotation.set(TARGET.rollPivotX, TARGET.rollPivotYRot, TARGET.rollPivotZ);
  } else {
    joints.rollPivot.rotation.x = d(joints.rollPivot.rotation.x, TARGET.rollPivotX);
    joints.rollPivot.rotation.y = d(joints.rollPivot.rotation.y, TARGET.rollPivotYRot);
    joints.rollPivot.rotation.z = d(joints.rollPivot.rotation.z, TARGET.rollPivotZ);
  }

  joints.pelvis.rotation.y = d(joints.pelvis.rotation.y, TARGET.pelvisYaw);
  joints.pelvis.rotation.x = d(joints.pelvis.rotation.x, TARGET.pelvisPitch);
  joints.pelvis.rotation.z = d(joints.pelvis.rotation.z, TARGET.pelvisRoll);

  joints.spine.rotation.x = d(joints.spine.rotation.x, TARGET.spinePitch);
  joints.spine.rotation.y = d(joints.spine.rotation.y, TARGET.spineYaw);
  joints.chest.rotation.x = d(joints.chest.rotation.x, TARGET.chestPitch);
  joints.chest.rotation.y = d(joints.chest.rotation.y, TARGET.chestYaw);
  joints.chest.rotation.z = d(joints.chest.rotation.z, TARGET.chestRoll);

  joints.head.rotation.x = d(joints.head.rotation.x, TARGET.headPitch);
  joints.head.rotation.y = d(joints.head.rotation.y, TARGET.headYaw);

  joints.leftShoulder.rotation.set(
    d(joints.leftShoulder.rotation.x, TARGET.lShoulderX),
    d(joints.leftShoulder.rotation.y, 0),
    d(joints.leftShoulder.rotation.z, TARGET.lShoulderZ)
  );
  joints.leftElbow.rotation.x = d(joints.leftElbow.rotation.x, TARGET.lElbowX);
  joints.leftHand.rotation.set(
    d(joints.leftHand.rotation.x, TARGET.lHandX),
    d(joints.leftHand.rotation.y, 0),
    d(joints.leftHand.rotation.z, 0)
  );

  joints.rightShoulder.rotation.set(
    d(joints.rightShoulder.rotation.x, TARGET.rShoulderX),
    d(joints.rightShoulder.rotation.y, 0),
    d(joints.rightShoulder.rotation.z, TARGET.rShoulderZ)
  );
  joints.rightElbow.rotation.x = d(joints.rightElbow.rotation.x, TARGET.rElbowX);
  joints.rightHand.rotation.set(
    d(joints.rightHand.rotation.x, TARGET.rHandX),
    d(joints.rightHand.rotation.y, 0),
    d(joints.rightHand.rotation.z, 0)
  );

  joints.leftHip.rotation.set(
    d(joints.leftHip.rotation.x, TARGET.lHipX),
    d(joints.leftHip.rotation.y, TARGET.lHipY),
    d(joints.leftHip.rotation.z, TARGET.lHipZ)
  );
  joints.leftKnee.rotation.x = d(joints.leftKnee.rotation.x, TARGET.lKneeX);
  joints.leftFoot.rotation.set(
    d(joints.leftFoot.rotation.x, TARGET.lFootX),
    d(joints.leftFoot.rotation.y, 0),
    d(joints.leftFoot.rotation.z, 0)
  );

  joints.rightHip.rotation.set(
    d(joints.rightHip.rotation.x, TARGET.rHipX),
    d(joints.rightHip.rotation.y, TARGET.rHipY),
    d(joints.rightHip.rotation.z, TARGET.rHipZ)
  );
  joints.rightKnee.rotation.x = d(joints.rightKnee.rotation.x, TARGET.rKneeX);
  joints.rightFoot.rotation.set(
    d(joints.rightFoot.rotation.x, TARGET.rFootX),
    d(joints.rightFoot.rotation.y, 0),
    d(joints.rightFoot.rotation.z, 0)
  );

  // 1) Precision 4-Limb Rung Grabbing IK on Ladder
  if (state === 'LADDER_CLIMB' && ladder && ladder.rungYs.length >= 2 && ladder.exitProgress <= 0) {
    joints.root.updateMatrixWorld(true);
    const rungYs = ladder.rungYs;
    const stepSpacing = 0.34;
    const u = Math.max(0, (playerWorldY - ladder.baseY) / stepSpacing);

    // Side tangent vector along ladder width (character's left = +X relative to facing direction)
    const inX = -ladder.outX;
    const inZ = -ladder.outZ;
    const leftX = inZ;
    const leftZ = -inX;

    const cycleFloat = u * 0.5;
    const basePair = Math.floor(cycleFloat);
    const phaseA = cycleFloat - basePair; // 0..1 for Left Foot & Right Hand
    const cycleFloatB = cycleFloat + 0.5;
    const basePairB = Math.floor(cycleFloatB);
    const phaseB = cycleFloatB - basePairB; // 0..1 for Right Foot & Left Hand

    const computeFootRungWorld = (
      out: THREE.Vector3,
      pairIdx: number,
      phase: number,
      sideSign: 1 | -1,
      evenOffset: number
    ) => {
      const rIdx0 = clampRungIndex(rungYs, pairIdx * 2 + evenOffset);
      const rIdx1 = clampRungIndex(rungYs, (pairIdx + 1) * 2 + evenOffset);
      const moveT = phase < 0.52 ? 0 : THREE.MathUtils.smoothstep((phase - 0.52) / 0.48, 0, 1);
      const liftArc = Math.sin(moveT * Math.PI);
      const y = THREE.MathUtils.lerp(rungYs[rIdx0], rungYs[rIdx1], moveT) + FOOT_SOLE_HEIGHT - 0.015;
      const pushOut = 0.045 + liftArc * 0.13;
      const lat = sideSign * 0.115;
      out.set(
        ladder.rungX + ladder.outX * pushOut + leftX * lat,
        y,
        ladder.rungZ + ladder.outZ * pushOut + leftZ * lat
      );
    };

    const computeHandRungWorld = (
      out: THREE.Vector3,
      pairIdx: number,
      phase: number,
      sideSign: 1 | -1,
      evenOffset: number
    ) => {
      const idx0 = pairIdx * 2 + evenOffset + 3;
      const idx1 = (pairIdx + 1) * 2 + evenOffset + 3;
      const lastRungIdx = rungYs.length - 1;
      const lastRungY = rungYs[lastRungIdx];
      const maxRailY = ladder.topY + 0.68;

      const getGripY = (idx: number) => {
        if (idx <= 0) return rungYs[0];
        if (idx <= lastRungIdx) return rungYs[idx];
        return Math.min(maxRailY, lastRungY + (idx - lastRungIdx) * 0.34);
      };
      const onRail0 = idx0 > lastRungIdx ? 1 : 0;
      const onRail1 = idx1 > lastRungIdx ? 1 : 0;

      const moveT = phase < 0.52 ? 0 : THREE.MathUtils.smoothstep((phase - 0.52) / 0.48, 0, 1);
      const arcOut = Math.sin(moveT * Math.PI);
      const y = THREE.MathUtils.lerp(getGripY(idx0), getGripY(idx1), moveT) + 0.015;
      const railBlend = THREE.MathUtils.lerp(onRail0, onRail1, moveT);
      const pushOut = 0.02 + arcOut * 0.12;
      const lat = sideSign * THREE.MathUtils.lerp(0.165, ladder.railHalfWidth, railBlend);
      out.set(
        ladder.rungX + ladder.outX * pushOut + leftX * lat,
        y,
        ladder.rungZ + ladder.outZ * pushOut + leftZ * lat
      );
    };

    computeFootRungWorld(_lTargetWorld, basePair, phaseA, 1, 1);
    computeFootRungWorld(_rTargetWorld, basePairB, phaseB, -1, 0);
    computeHandRungWorld(_lhTargetWorld, basePairB, phaseB, 1, 0);
    computeHandRungWorld(_rhTargetWorld, basePair, phaseA, -1, 1);

    const mountW = ladder.mountBlend ?? 1.0;
    const catchP = ladder.airCatchProgress;

    if (catchP !== undefined) {
      const p = THREE.MathUtils.clamp(catchP, 0, 1);
      const side = ladder.airCatchSide ?? 1;
      const leadIsLeft = side === 1;
      const lastRungY = rungYs[rungYs.length - 1];
      const maxRailY = ladder.topY + 0.68;

      const settledLeadHand = leadIsLeft ? _lhTargetWorld : _rhTargetWorld;
      const settledTrailHand = leadIsLeft ? _rhTargetWorld : _lhTargetWorld;

      // Primary hand snatches higher overhead rung & suffers brief slip dip before re-gripping
      const catchHighY = Math.min(maxRailY, settledLeadHand.y + 0.34);
      const catchHighRail = catchHighY > lastRungY + 0.02 ? 1 : 0;
      const catchHighLat =
        (leadIsLeft ? 1 : -1) * THREE.MathUtils.lerp(0.165, ladder.railHalfWidth, catchHighRail);
      const slipDip = Math.sin(THREE.MathUtils.clamp((p - 0.28) / 0.13, 0, 1) * Math.PI) * 0.065;
      _catchLeadHand.set(
        ladder.rungX + ladder.outX * 0.02 + leftX * catchHighLat,
        catchHighY - slipDip,
        ladder.rungZ + ladder.outZ * 0.02 + leftZ * catchHighLat
      );

      // Trailing hand flails fast (p < 0.14), lunges & misses slightly (0.14..0.28), slaps lower rung (0.28..0.42), then holds tight
      const catchLowY = Math.min(maxRailY, Math.max(rungYs[0], settledTrailHand.y));
      const catchLowRail = catchLowY > lastRungY + 0.02 ? 1 : 0;
      const catchLowLat =
        (leadIsLeft ? -1 : 1) * THREE.MathUtils.lerp(0.165, ladder.railHalfWidth, catchLowRail);

      let trailOut = 0.02;
      let trailY = catchLowY;
      let trailLatOff = 0;
      if (p < 0.14) {
        const flailT = THREE.MathUtils.smoothstep(p, 0, 0.14);
        trailOut = THREE.MathUtils.lerp(0.36, 0.28, flailT);
        trailY = catchLowY - 0.38 + flailT * 0.08;
        trailLatOff = -side * 0.16 * (1 - flailT * 0.3);
      } else if (p < 0.28) {
        const reachT = THREE.MathUtils.smoothstep(p, 0.14, 0.28);
        trailOut = THREE.MathUtils.lerp(0.28, 0.14, reachT);
        trailY = THREE.MathUtils.lerp(catchLowY - 0.3, catchLowY - 0.05, reachT);
        trailLatOff = -side * 0.11 * (1 - reachT * 0.5);
      } else {
        const slapT = THREE.MathUtils.smoothstep(p, 0.28, 0.42);
        trailOut = THREE.MathUtils.lerp(0.14, 0.02, slapT);
        trailY = THREE.MathUtils.lerp(catchLowY - 0.05, catchLowY, slapT);
        trailLatOff = -side * 0.055 * (1 - slapT);
      }

      _catchTrailHand.set(
        ladder.rungX + ladder.outX * trailOut + leftX * (catchLowLat + trailLatOff),
        trailY,
        ladder.rungZ + ladder.outZ * trailOut + leftZ * (catchLowLat + trailLatOff)
      );

      // Re-grab climb rungs crisply during the final pull-up (0.68..1.0)
      const leadRegrabT = THREE.MathUtils.smoothstep(p, 0.68, 0.94);
      const trailRegrabT = THREE.MathUtils.smoothstep(p, 0.76, 1.0);
      _catchLeadHand.lerp(settledLeadHand, leadRegrabT);
      _catchLeadHand.x += ladder.outX * Math.sin(leadRegrabT * Math.PI) * 0.11;
      _catchLeadHand.z += ladder.outZ * Math.sin(leadRegrabT * Math.PI) * 0.11;
      _catchTrailHand.lerp(settledTrailHand, trailRegrabT);
      _catchTrailHand.x += ladder.outX * Math.sin(trailRegrabT * Math.PI) * 0.07;
      _catchTrailHand.z += ladder.outZ * Math.sin(trailRegrabT * Math.PI) * 0.07;

      if (leadIsLeft) {
        _lhTargetWorld.copy(_catchLeadHand);
        _rhTargetWorld.copy(_catchTrailHand);
      } else {
        _rhTargetWorld.copy(_catchLeadHand);
        _lhTargetWorld.copy(_catchTrailHand);
      }

      // Quick sequential foot kicks onto rungs after hands secure grip
      const leadFootT = THREE.MathUtils.smoothstep(p, 0.46, 0.64);
      const trailFootT = THREE.MathUtils.smoothstep(p, 0.58, 0.76);
      const lFootT = leadIsLeft ? leadFootT : trailFootT;
      const rFootT = leadIsLeft ? trailFootT : leadFootT;

      // Arc feet outward while kicking onto rungs so boots clear rails cleanly
      _lTargetWorld.x += ladder.outX * Math.sin(lFootT * Math.PI) * 0.18;
      _lTargetWorld.z += ladder.outZ * Math.sin(lFootT * Math.PI) * 0.18;
      _rTargetWorld.x += ladder.outX * Math.sin(rFootT * Math.PI) * 0.18;
      _rTargetWorld.z += ladder.outZ * Math.sin(rFootT * Math.PI) * 0.18;

      applyTwoBoneLegIK(
        joints.root,
        joints.pelvis,
        joints.leftHip,
        joints.leftKnee,
        joints.leftFoot,
        _lTargetWorld,
        1,
        0.96 * lFootT,
        0.9 * lFootT,
        -0.08,
        0,
        false
      );
      applyTwoBoneLegIK(
        joints.root,
        joints.pelvis,
        joints.rightHip,
        joints.rightKnee,
        joints.rightFoot,
        _rTargetWorld,
        -1,
        0.96 * rFootT,
        0.9 * rFootT,
        -0.08,
        0,
        false
      );

      const leadHandW = THREE.MathUtils.lerp(0.72, 0.99, THREE.MathUtils.smoothstep(p, 0.0, 0.06));
      const trailHandW =
        p < 0.14
          ? 0.14
          : THREE.MathUtils.lerp(0.14, 0.98, THREE.MathUtils.smoothstep(p, 0.14, 0.42));
      const lhW = leadIsLeft ? leadHandW : trailHandW;
      const rhW = leadIsLeft ? trailHandW : leadHandW;

      joints.root.updateMatrixWorld(true);
      applyTwoBoneArmIK(
        joints.chest,
        joints.leftShoulder,
        joints.leftElbow,
        joints.leftHand,
        _lhTargetWorld,
        1,
        lhW,
        -0.55,
        _catchArmPoleL
      );
      applyTwoBoneArmIK(
        joints.chest,
        joints.rightShoulder,
        joints.rightElbow,
        joints.rightHand,
        _rhTargetWorld,
        -1,
        rhW,
        -0.55,
        _catchArmPoleR
      );
      return;
    }

    // Staggered athletic ground/top mount IK
    let lhMountW = 0.96;
    let rhMountW = 0.96;
    let lfMountW = 0.96;
    let rfMountW = 0.96;
    if (mountW < 0.995) {
      if (ladder.isTopMount) {
        const railGripW = THREE.MathUtils.smoothstep(mountW, 0.1, 0.45);
        const railBlendOut = 1 - THREE.MathUtils.smoothstep(mountW, 0.52, 0.96);
        const railGripY = ladder.topY + 0.16;
        _lhTargetWorld.y = THREE.MathUtils.lerp(_lhTargetWorld.y, railGripY, railBlendOut);
        _rhTargetWorld.y = THREE.MathUtils.lerp(_rhTargetWorld.y, railGripY, railBlendOut);
        _lhTargetWorld.x = THREE.MathUtils.lerp(
          _lhTargetWorld.x,
          ladder.rungX + ladder.outX * 0.04 + leftX * ladder.railHalfWidth,
          railBlendOut
        );
        _lhTargetWorld.z = THREE.MathUtils.lerp(
          _lhTargetWorld.z,
          ladder.rungZ + ladder.outZ * 0.04 + leftZ * ladder.railHalfWidth,
          railBlendOut
        );
        _rhTargetWorld.x = THREE.MathUtils.lerp(
          _rhTargetWorld.x,
          ladder.rungX + ladder.outX * 0.04 - leftX * ladder.railHalfWidth,
          railBlendOut
        );
        _rhTargetWorld.z = THREE.MathUtils.lerp(
          _rhTargetWorld.z,
          ladder.rungZ + ladder.outZ * 0.04 - leftZ * ladder.railHalfWidth,
          railBlendOut
        );
        lhMountW = 0.96 * railGripW;
        rhMountW = 0.96 * railGripW;
        lfMountW = 0.96 * THREE.MathUtils.smoothstep(mountW, 0.36, 0.85);
        rfMountW = 0.96 * THREE.MathUtils.smoothstep(mountW, 0.48, 0.96);
        _lTargetWorld.x += ladder.outX * Math.sin(lfMountW * Math.PI) * 0.12;
        _lTargetWorld.z += ladder.outZ * Math.sin(lfMountW * Math.PI) * 0.12;
        _rTargetWorld.x += ladder.outX * Math.sin(rfMountW * Math.PI) * 0.12;
        _rTargetWorld.z += ladder.outZ * Math.sin(rfMountW * Math.PI) * 0.12;
      } else {
        lhMountW = 0.96 * THREE.MathUtils.smoothstep(mountW, 0.0, 0.52);
        rhMountW = 0.96 * THREE.MathUtils.smoothstep(mountW, 0.16, 0.72);
        lfMountW = 0.96 * THREE.MathUtils.smoothstep(mountW, 0.14, 0.74);
        rfMountW = 0.96 * THREE.MathUtils.smoothstep(mountW, 0.42, 0.96);
        _lTargetWorld.x += ladder.outX * Math.sin(lfMountW * Math.PI) * 0.11;
        _lTargetWorld.z += ladder.outZ * Math.sin(lfMountW * Math.PI) * 0.11;
        _rTargetWorld.x += ladder.outX * Math.sin(rfMountW * Math.PI) * 0.11;
        _rTargetWorld.z += ladder.outZ * Math.sin(rfMountW * Math.PI) * 0.11;
      }
    }

    const sb = anim.ladderSlideBlend;
    if (sb > 0.005) {
      const maxSlideHandY = ladder.topY + 0.65;
      const minSlideHandY = rungYs[0] + 0.28;
      const lhSlideY = THREE.MathUtils.clamp(playerWorldY + 1.37, minSlideHandY, maxSlideHandY);
      const rhSlideY = THREE.MathUtils.clamp(playerWorldY + 1.43, minSlideHandY, maxSlideHandY);
      _slideLHand.set(
        ladder.rungX + ladder.outX * 0.025 + leftX * ladder.railHalfWidth,
        lhSlideY,
        ladder.rungZ + ladder.outZ * 0.025 + leftZ * ladder.railHalfWidth
      );
      _slideRHand.set(
        ladder.rungX + ladder.outX * 0.025 - leftX * ladder.railHalfWidth,
        rhSlideY,
        ladder.rungZ + ladder.outZ * 0.025 - leftZ * ladder.railHalfWidth
      );

      const footRailLat = ladder.railHalfWidth + 0.035;
      const lfSlideY = Math.max(ladder.baseY + FOOT_SOLE_HEIGHT, playerWorldY + 0.24);
      const rfSlideY = Math.max(ladder.baseY + FOOT_SOLE_HEIGHT, playerWorldY + 0.20);
      _slideLFoot.set(
        ladder.rungX + ladder.outX * 0.14 + leftX * footRailLat,
        lfSlideY,
        ladder.rungZ + ladder.outZ * 0.14 + leftZ * footRailLat
      );
      _slideRFoot.set(
        ladder.rungX + ladder.outX * 0.14 - leftX * footRailLat,
        rfSlideY,
        ladder.rungZ + ladder.outZ * 0.14 - leftZ * footRailLat
      );

      _lhTargetWorld.lerp(_slideLHand, sb);
      _rhTargetWorld.lerp(_slideRHand, sb);
      _lTargetWorld.lerp(_slideLFoot, sb);
      _rTargetWorld.lerp(_slideRFoot, sb);
    }

    const slideFootPitch = THREE.MathUtils.lerp(-0.08, 0.26, sb);
    applyTwoBoneLegIK(
      joints.root,
      joints.pelvis,
      joints.leftHip,
      joints.leftKnee,
      joints.leftFoot,
      _lTargetWorld,
      1,
      lfMountW,
      0.9 * (lfMountW / 0.96),
      slideFootPitch,
      0,
      false
    );
    applyTwoBoneLegIK(
      joints.root,
      joints.pelvis,
      joints.rightHip,
      joints.rightKnee,
      joints.rightFoot,
      _rTargetWorld,
      -1,
      rfMountW,
      0.9 * (rfMountW / 0.96),
      slideFootPitch,
      0,
      false
    );

    joints.root.updateMatrixWorld(true);
    applyTwoBoneArmIK(
      joints.chest,
      joints.leftShoulder,
      joints.leftElbow,
      joints.leftHand,
      _lhTargetWorld,
      1,
      lhMountW,
      -0.55
    );
    applyTwoBoneArmIK(
      joints.chest,
      joints.rightShoulder,
      joints.rightElbow,
      joints.rightHand,
      _rhTargetWorld,
      -1,
      rhMountW,
      -0.55
    );
    return;
  }

  // 2) Zero-Clip 2-Bone Analytical Leg & Foot Placement + Stair-Aware Foot Kinetics Gait Solver
  if (footIkMode !== 'NONE') {
    const heightSampler = sampleSurfaceHeight ?? _flatFloorSampler;
    joints.root.updateMatrixWorld(true);
    joints.leftHip.getWorldPosition(_lHipWorld);
    joints.rightHip.getWorldPosition(_rHipWorld);
    joints.leftFoot.getWorldPosition(_lFootWorld);
    joints.rightFoot.getWorldPosition(_rFootWorld);

    if (!anim.ikInitialized) {
      anim.lFootSurfaceY = playerWorldY;
      anim.rFootSurfaceY = playerWorldY;
      anim.lFootTargetY = _lFootWorld.y;
      anim.rFootTargetY = _rFootWorld.y;
      anim.lInSwing = false;
      anim.rInSwing = false;
      anim.lSwingStartSurfY = playerWorldY;
      anim.rSwingStartSurfY = playerWorldY;
      anim.lStanceLockSurfY = playerWorldY;
      anim.rStanceLockSurfY = playerWorldY;
      anim.ikInitialized = true;
    }

    _fwdVec.set(0, 0, 1).applyQuaternion(joints.root.quaternion);
    _sideVec.set(1, 0, 0).applyQuaternion(joints.root.quaternion);

    if (footIkMode === 'STAND' || footIkMode === 'GAIT') {
      const sampleRefY = Math.max(playerWorldY, physicsWorldY);
      const lowBoundY = Math.min(playerWorldY, physicsWorldY) - 0.58;
      const highBoundY = sampleRefY + 0.36;

      const strideFwd = kineticCrouching
        ? 0.255
        : THREE.MathUtils.lerp(0.305, 0.415, kineticRunMix);
      const strideBack = kineticCrouching ? 0.22 : 0.265;
      const strideSide = kineticCrouching
        ? 0.16
        : THREE.MathUtils.lerp(0.185, 0.26, kineticRunMix);
      const stanceHalfW = kineticCrouching ? 0.138 : 0.104;
      const swingH = kineticCrouching
        ? 0.105
        : THREE.MathUtils.lerp(0.155, 0.295, kineticRunMix);

      const useKineticGait = !isLegStrike && footIkMode === 'GAIT' && kineticGaitWeight > 0.01;
      if (useKineticGait) {
        computeFootKineticStep(
          {
            gaitPhase: anim.gaitPhase,
            sideSign: 1,
            moveFwd: anim.smoothMoveFwd,
            moveLeft: anim.smoothMoveLeft,
            amplitude: kineticAmplitude,
            crouching: kineticCrouching,
            strideFwd,
            strideBack,
            strideSide,
            stanceHalfWidth: stanceHalfW,
            swingHeight: swingH,
            stairSlope: anim.smoothStairSlope,
            dutyStance: kineticDuty,
            runMix: kineticRunMix,
          },
          _lKinetic
        );
        computeFootKineticStep(
          {
            gaitPhase: anim.gaitPhase,
            sideSign: -1,
            moveFwd: anim.smoothMoveFwd,
            moveLeft: anim.smoothMoveLeft,
            amplitude: kineticAmplitude,
            crouching: kineticCrouching,
            strideFwd,
            strideBack,
            strideSide,
            stanceHalfWidth: stanceHalfW,
            swingHeight: swingH,
            stairSlope: anim.smoothStairSlope,
            dutyStance: kineticDuty,
            runMix: kineticRunMix,
          },
          _rKinetic
        );

        const rx = joints.root.position.x;
        const rz = joints.root.position.z;
        let lKinWorldX = rx + _sideVec.x * _lKinetic.localX + _fwdVec.x * _lKinetic.localZ;
        let lKinWorldZ = rz + _sideVec.z * _lKinetic.localX + _fwdVec.z * _lKinetic.localZ;
        let rKinWorldX = rx + _sideVec.x * _rKinetic.localX + _fwdVec.x * _rKinetic.localZ;
        let rKinWorldZ = rz + _sideVec.z * _rKinetic.localX + _fwdVec.z * _rKinetic.localZ;

        // World-space Foot Locking during live movement: planted stance feet lock onto the ground spot
        const rootJumpDist = anim.rootPosInit
          ? Math.hypot(rx - anim.lastRootPosX, rz - anim.lastRootPosZ)
          : 99;
        if (!anim.rootPosInit || rootJumpDist > 1.0) {
          anim.rootPosInit = true;
          anim.lastRootPosX = rx;
          anim.lastRootPosZ = rz;
          anim.lPinValid = false;
          anim.rPinValid = false;
          anim.lWasSwinging = false;
          anim.rWasSwinging = false;
        }
        const useWorldPin = input.forceSpeed === undefined && horizSpeed > 0.14;
        if (useWorldPin) {
          const comfortLeg = THIGH_LEN + SHIN_LEN - 0.018;
          const approxHipY = playerWorldY + 0.94 + anim.basePelvisY + anim.pelvisIkDrop - 0.055;
          const approxFootBaseY = playerWorldY + FOOT_SOLE_HEIGHT;

          const solvePinnedFootXZ = (
            sideSign: 1 | -1,
            kinX: number,
            kinZ: number,
            swingProg: number,
            liftY: number,
            pinX: number,
            pinZ: number,
            pinValid: boolean,
            swingOrigX: number,
            swingOrigZ: number,
            wasSwinging: boolean
          ): [number, number, number, number, boolean, number, number, boolean] => {
            const hipX = rx + _sideVec.x * (sideSign * 0.096);
            const hipZ = rz + _sideVec.z * (sideSign * 0.096);
            const dy = Math.max(0.22, approxHipY - (approxFootBaseY + liftY));
            const maxReachXZ = Math.sqrt(Math.max(0.08, comfortLeg * comfortLeg - dy * dy));
            const isSwinging = swingProg > 0.015;

            if (!isSwinging) {
              let nextPinX = pinValid && !wasSwinging ? pinX : kinX;
              let nextPinZ = pinValid && !wasSwinging ? pinZ : kinZ;
              const dx = nextPinX - hipX;
              const dz = nextPinZ - hipZ;
              const dXZ = Math.hypot(dx, dz);
              if (dXZ > maxReachXZ && dXZ > 1e-4) {
                const s = maxReachXZ / dXZ;
                nextPinX = hipX + dx * s;
                nextPinZ = hipZ + dz * s;
              }
              return [nextPinX, nextPinZ, nextPinX, nextPinZ, true, nextPinX, nextPinZ, false];
            }

            let origX = wasSwinging ? swingOrigX : pinValid ? pinX : kinX;
            let origZ = wasSwinging ? swingOrigZ : pinValid ? pinZ : kinZ;
            const odx = origX - rx;
            const odz = origZ - rz;
            const oDist = Math.hypot(odx, odz);
            if (oDist > 0.65 && oDist > 1e-4) {
              origX = rx + (odx / oDist) * 0.65;
              origZ = rz + (odz / oDist) * 0.65;
            }
            const swingT = THREE.MathUtils.smoothstep(swingProg, 0, 1);
            const outX = THREE.MathUtils.lerp(origX, kinX, swingT);
            const outZ = THREE.MathUtils.lerp(origZ, kinZ, swingT);
            return [outX, outZ, pinX, pinZ, pinValid, origX, origZ, true];
          };

          const [lx, lz, lpx, lpz, lpv, lox, loz, lws] = solvePinnedFootXZ(
            1,
            lKinWorldX,
            lKinWorldZ,
            _lKinetic.swingProgress,
            _lKinetic.liftY,
            anim.lWorldPinX,
            anim.lWorldPinZ,
            anim.lPinValid,
            anim.lSwingOriginX,
            anim.lSwingOriginZ,
            anim.lWasSwinging
          );
          lKinWorldX = lx;
          lKinWorldZ = lz;
          anim.lWorldPinX = lpx;
          anim.lWorldPinZ = lpz;
          anim.lPinValid = lpv;
          anim.lSwingOriginX = lox;
          anim.lSwingOriginZ = loz;
          anim.lWasSwinging = lws;

          const [rxOut, rzOut, rpx, rpz, rpv, rox, roz, rws] = solvePinnedFootXZ(
            -1,
            rKinWorldX,
            rKinWorldZ,
            _rKinetic.swingProgress,
            _rKinetic.liftY,
            anim.rWorldPinX,
            anim.rWorldPinZ,
            anim.rPinValid,
            anim.rSwingOriginX,
            anim.rSwingOriginZ,
            anim.rWasSwinging
          );
          rKinWorldX = rxOut;
          rKinWorldZ = rzOut;
          anim.rWorldPinX = rpx;
          anim.rWorldPinZ = rpz;
          anim.rPinValid = rpv;
          anim.rSwingOriginX = rox;
          anim.rSwingOriginZ = roz;
          anim.rWasSwinging = rws;
          anim.lastRootPosX = rx;
          anim.lastRootPosZ = rz;
        } else {
          anim.lPinValid = false;
          anim.rPinValid = false;
          anim.lWasSwinging = false;
          anim.rWasSwinging = false;
          anim.lastRootPosX = rx;
          anim.lastRootPosZ = rz;
        }

        _lTargetWorld.set(
          THREE.MathUtils.lerp(_lFootWorld.x, lKinWorldX, kineticGaitWeight),
          _lFootWorld.y,
          THREE.MathUtils.lerp(_lFootWorld.z, lKinWorldZ, kineticGaitWeight)
        );
        _rTargetWorld.set(
          THREE.MathUtils.lerp(_rFootWorld.x, rKinWorldX, kineticGaitWeight),
          _rFootWorld.y,
          THREE.MathUtils.lerp(_rFootWorld.z, rKinWorldZ, kineticGaitWeight)
        );
      } else {
        const standGuardW = guardW > 0.004 && canCombatOverlay && !kineticCrouching ? guardW : 0;
        if (standGuardW > 0.004) {
          // Deterministic world-space boxer stance anchors (never feeds back into _lFootWorld/_rFootWorld)
          const rx = joints.root.position.x;
          const rz = joints.root.position.z;
          const lAnchorX =
            rx + _sideVec.x * (0.098 + anim.lStandFootOffX) + _fwdVec.x * anim.lStandFootOffZ;
          const lAnchorZ =
            rz + _sideVec.z * (0.098 + anim.lStandFootOffX) + _fwdVec.z * anim.lStandFootOffZ;
          const rAnchorX =
            rx + _sideVec.x * (-0.098 + anim.rStandFootOffX) + _fwdVec.x * anim.rStandFootOffZ;
          const rAnchorZ =
            rz + _sideVec.z * (-0.098 + anim.rStandFootOffX) + _fwdVec.z * anim.rStandFootOffZ;
          _lTargetWorld.set(
            THREE.MathUtils.lerp(_lFootWorld.x, lAnchorX, standGuardW),
            _lFootWorld.y,
            THREE.MathUtils.lerp(_lFootWorld.z, lAnchorZ, standGuardW)
          );
          _rTargetWorld.set(
            THREE.MathUtils.lerp(_rFootWorld.x, rAnchorX, standGuardW),
            _rFootWorld.y,
            THREE.MathUtils.lerp(_rFootWorld.z, rAnchorZ, standGuardW)
          );
        } else {
          _lTargetWorld.copy(_lFootWorld);
          _rTargetWorld.copy(_rFootWorld);
        }
        anim.lPinValid = false;
        anim.rPinValid = false;
        anim.lWasSwinging = false;
        anim.rWasSwinging = false;
      }

      sampleStairAwareFootprint(
        heightSampler,
        _lTargetWorld,
        _fwdVec,
        _sideVec,
        sampleRefY,
        lowBoundY,
        highBoundY,
        _footprintResultL
      );
      sampleStairAwareFootprint(
        heightSampler,
        _rTargetWorld,
        _fwdVec,
        _sideVec,
        sampleRefY,
        lowBoundY,
        highBoundY,
        _footprintResultR
      );

      // Gently nudge foot off stair risers / overhangs so toes and heels don't clip step faces
      if (_footprintResultL.nudgeFwd !== 0) {
        const nudgeW = footIkMode === 'STAND' ? 0.8 : Math.max(0.45, kineticGaitWeight);
        _lTargetWorld.x += _fwdVec.x * _footprintResultL.nudgeFwd * nudgeW;
        _lTargetWorld.z += _fwdVec.z * _footprintResultL.nudgeFwd * nudgeW;
      }
      if (_footprintResultR.nudgeFwd !== 0) {
        const nudgeW = footIkMode === 'STAND' ? 0.8 : Math.max(0.45, kineticGaitWeight);
        _rTargetWorld.x += _fwdVec.x * _footprintResultR.nudgeFwd * nudgeW;
        _rTargetWorld.z += _fwdVec.z * _footprintResultR.nudgeFwd * nudgeW;
      }

      const lTreadSurf = _footprintResultL.surfaceY;
      const rTreadSurf = _footprintResultR.surfaceY;
      const lRawHardFloorY = _footprintResultL.hardFloorY;
      const rRawHardFloorY = _footprintResultR.hardFloorY;

      let lDesiredSurfY = lTreadSurf;
      let rDesiredSurfY = rTreadSurf;
      let lExtraSwingArc = 0;
      let rExtraSwingArc = 0;

      if (footIkMode === 'STAND') {
        anim.lInSwing = false;
        anim.rInSwing = false;
        anim.lSwingStartSurfY = lTreadSurf;
        anim.rSwingStartSurfY = rTreadSurf;
        anim.lStanceLockSurfY = lTreadSurf;
        anim.rStanceLockSurfY = rTreadSurf;
      } else if (useKineticGait) {
        const rx = joints.root.position.x;
        const rz = joints.root.position.z;
        const strafeMag = THREE.MathUtils.clamp(Math.abs(anim.smoothMoveLeft), 0, 1);
        const stairMag = Math.min(1, Math.abs(anim.smoothStairSlope) * 1.9);
        const stairStrideScale = 1 - stairMag * 0.2;
        const sagStride =
          (anim.smoothMoveFwd >= 0 ? strideFwd : strideBack) * kineticAmplitude * stairStrideScale;
        const latStride = strideSide * kineticAmplitude * stairStrideScale;
        const effHalfW =
          stanceHalfW + strafeMag * (kineticCrouching ? 0.055 : 0.088 + kineticRunMix * 0.042);
        const fwdBias = kineticCrouching ? 0.04 : 0.015;

        const solveFootStairEnvelope = (
          sideSign: 1 | -1,
          swingProg: number,
          treadSurf: number,
          hardSurf: number,
          inSwing: boolean,
          swingStartSurf: number,
          stanceLockSurf: number,
          footTarget: THREE.Vector3
        ): {
          surfY: number;
          extraArc: number;
          nextInSwing: boolean;
          nextSwingStart: number;
          nextStanceLock: number;
        } => {
          const isSwinging = swingProg > 0.01;
          let nextInSwing = inSwing;
          let nextSwingStart = swingStartSurf;
          let nextStanceLock = THREE.MathUtils.clamp(stanceLockSurf, lowBoundY, highBoundY);

          if (isSwinging && !inSwing) {
            nextInSwing = true;
            nextSwingStart = THREE.MathUtils.clamp(nextStanceLock, lowBoundY, highBoundY);
          } else if (!isSwinging && inSwing) {
            nextInSwing = false;
            nextStanceLock = treadSurf;
          }

          if (!isSwinging) {
            // In stance: track minor slopes smoothly, lock discrete stair tread until lift-off
            if (Math.abs(treadSurf - nextStanceLock) <= 0.06) {
              nextStanceLock = treadSurf;
            }
            const stanceSurf = Math.max(hardSurf, nextStanceLock);
            return {
              surfY: stanceSurf,
              extraArc: 0,
              nextInSwing,
              nextSwingStart,
              nextStanceLock,
            };
          }

          // In swing: sample end-of-stride placement so foot arcs smoothly up onto the next step
          const lookDist = (1 - swingProg) * 0.07 * Math.min(1.2, anim.smoothSpeed);
          const endLocalX = sideSign * effHalfW + anim.smoothMoveLeft * latStride;
          const endLocalZ = anim.smoothMoveFwd * sagStride + fwdBias;
          const landX =
            rx + _sideVec.x * endLocalX + _fwdVec.x * endLocalZ + _travelDirWorld.x * lookDist;
          const landZ =
            rz + _sideVec.z * endLocalX + _fwdVec.z * endLocalZ + _travelDirWorld.z * lookDist;
          const rawLand = heightSampler(landX, landZ, sampleRefY);
          const landSurf =
            rawLand >= lowBoundY && rawLand <= highBoundY ? rawLand : treadSurf;

          const midX = (footTarget.x + landX) * 0.5;
          const midZ = (footTarget.z + landZ) * 0.5;
          const rawLip = heightSampler(midX, midZ, sampleRefY);
          const lipSurf =
            rawLip >= lowBoundY && rawLip <= highBoundY ? rawLip : treadSurf;

          const targetStepY = Math.min(landSurf + 0.14, Math.max(landSurf, lipSurf));
          const stepUpDelta = targetStepY - nextSwingStart;
          const stepDownDelta = nextSwingStart - treadSurf;

          let swingEnv = treadSurf;
          let extraArc = 0;

          if (stepUpDelta > 0.03) {
            // Stepping UP: smooth S-curve lift across swing instead of popping upward immediately
            const riseT = THREE.MathUtils.smoothstep(swingProg, 0.12, 0.88);
            const raised = THREE.MathUtils.lerp(nextSwingStart, targetStepY, riseT);
            const landLock = THREE.MathUtils.smoothstep(swingProg, 0.8, 1.0);
            swingEnv = THREE.MathUtils.lerp(raised, treadSurf, landLock);
            extraArc =
              Math.sin(THREE.MathUtils.smoothstep(swingProg, 0.08, 0.92) * Math.PI) *
              Math.min(0.085, stepUpDelta * 0.32);
            const hardProtectW = THREE.MathUtils.smoothstep(swingProg, 0.55, 0.92);
            return {
              surfY: THREE.MathUtils.lerp(swingEnv, Math.max(hardSurf, swingEnv), hardProtectW),
              extraArc,
              nextInSwing,
              nextSwingStart,
              nextStanceLock,
            };
          } else if (stepDownDelta > 0.04 && landSurf < nextSwingStart - 0.03) {
            // Stepping DOWN: clear upper stair lip first, then descend cleanly onto lower tread
            const descT = THREE.MathUtils.smoothstep(swingProg, 0.26, 0.96);
            swingEnv = THREE.MathUtils.lerp(nextSwingStart, treadSurf, descT);
            extraArc = Math.sin(swingProg * Math.PI) * Math.min(0.06, stepDownDelta * 0.22);
          }

          return {
            surfY: Math.max(hardSurf, swingEnv),
            extraArc,
            nextInSwing,
            nextSwingStart,
            nextStanceLock,
          };
        };

        const lRes = solveFootStairEnvelope(
          1,
          _lKinetic.swingProgress,
          lTreadSurf,
          lRawHardFloorY,
          anim.lInSwing,
          anim.lSwingStartSurfY,
          anim.lStanceLockSurfY,
          _lTargetWorld
        );
        anim.lInSwing = lRes.nextInSwing;
        anim.lSwingStartSurfY = lRes.nextSwingStart;
        anim.lStanceLockSurfY = lRes.nextStanceLock;
        lDesiredSurfY = lRes.surfY;
        lExtraSwingArc = lRes.extraArc;

        const rRes = solveFootStairEnvelope(
          -1,
          _rKinetic.swingProgress,
          rTreadSurf,
          rRawHardFloorY,
          anim.rInSwing,
          anim.rSwingStartSurfY,
          anim.rStanceLockSurfY,
          _rTargetWorld
        );
        anim.rInSwing = rRes.nextInSwing;
        anim.rSwingStartSurfY = rRes.nextSwingStart;
        anim.rStanceLockSurfY = rRes.nextStanceLock;
        rDesiredSurfY = rRes.surfY;
        rExtraSwingArc = rRes.extraArc;
      }

      // Smooth upward surface transitions gently so stepping onto stairs/curbs never pops immediately
      const lSurfRate =
        lDesiredSurfY > anim.lFootSurfaceY + 0.015
          ? useKineticGait
            ? 10.5
            : 9.5
          : useKineticGait
          ? 20
          : 14;
      const rSurfRate =
        rDesiredSurfY > anim.rFootSurfaceY + 0.015
          ? useKineticGait
            ? 10.5
            : 9.5
          : useKineticGait
          ? 20
          : 14;
      anim.lFootSurfaceY = THREE.MathUtils.damp(anim.lFootSurfaceY, lDesiredSurfY, lSurfRate, dt);
      anim.rFootSurfaceY = THREE.MathUtils.damp(anim.rFootSurfaceY, rDesiredSurfY, rSurfRate, dt);

      const lPoseClearance = Math.max(0, _lFootWorld.y - (playerWorldY + FOOT_SOLE_HEIGHT));
      const rPoseClearance = Math.max(0, _rFootWorld.y - (playerWorldY + FOOT_SOLE_HEIGHT));

      const lPitchOut =
        footIkMode === 'STAND'
          ? standLFootPitch
          : useKineticGait
          ? THREE.MathUtils.lerp(TARGET.lFootX * 0.85, _lKinetic.footPitch, kineticGaitWeight)
          : TARGET.lFootX * 0.85;
      const rPitchOut =
        footIkMode === 'STAND'
          ? standRFootPitch
          : useKineticGait
          ? THREE.MathUtils.lerp(TARGET.rFootX * 0.85, _rKinetic.footPitch, kineticGaitWeight)
          : TARGET.rFootX * 0.85;

      const lYawOut =
        footIkMode === 'STAND'
          ? standLFootYaw
          : useKineticGait
          ? THREE.MathUtils.lerp(0.04, _lKinetic.footYaw, kineticGaitWeight)
          : 0.04;
      const rYawOut =
        footIkMode === 'STAND'
          ? standRFootYaw
          : useKineticGait
          ? THREE.MathUtils.lerp(-0.04, _rKinetic.footYaw, kineticGaitWeight)
          : -0.04;

      const lReqClearance = getRequiredAnkleClearance(lPitchOut);
      const rReqClearance = getRequiredAnkleClearance(rPitchOut);

      const lAnkleSurfaceY = anim.lFootSurfaceY + lReqClearance;
      const rAnkleSurfaceY = anim.rFootSurfaceY + rReqClearance;
      const lMinHardAnkleY = lRawHardFloorY + lReqClearance;
      const rMinHardAnkleY = rRawHardFloorY + rReqClearance;

      let desiredLTargetY = _lFootWorld.y;
      let desiredRTargetY = _rFootWorld.y;
      let desiredLBlend = 0;
      let desiredRBlend = 0;
      let lLevelWeight = 0;
      let rLevelWeight = 0;

      if (footIkMode === 'STAND') {
        desiredLTargetY = lAnkleSurfaceY;
        desiredLBlend = 0.95;
        lLevelWeight = 0.9;
        desiredRTargetY = rAnkleSurfaceY;
        desiredRBlend = 0.95;
        rLevelWeight = 0.9;
      }

      if (footIkMode === 'GAIT') {
        const lStance = 1 - THREE.MathUtils.smoothstep(lPoseClearance, 0.01, 0.11);
        const rStance = 1 - THREE.MathUtils.smoothstep(rPoseClearance, 0.01, 0.11);

        const lMinNoClip = Math.max(_lFootWorld.y, lAnkleSurfaceY + 0.006, lMinHardAnkleY + 0.006);
        const lClipFix = lAnkleSurfaceY + 0.012 - _lFootWorld.y;
        const lFkTerrainY = THREE.MathUtils.lerp(
          lMinNoClip,
          lAnkleSurfaceY + lPoseClearance * 0.45,
          lStance
        );
        const lFkTerrainBlend = Math.max(
          lStance * 0.92,
          THREE.MathUtils.clamp(lClipFix * 10.0, 0, 0.95)
        );
        const lFkLevel = 0.56 * lStance + (lClipFix > 0 ? 0.32 : 0);

        const rMinNoClip = Math.max(_rFootWorld.y, rAnkleSurfaceY + 0.006, rMinHardAnkleY + 0.006);
        const rClipFix = rAnkleSurfaceY + 0.012 - _rFootWorld.y;
        const rFkTerrainY = THREE.MathUtils.lerp(
          rMinNoClip,
          rAnkleSurfaceY + rPoseClearance * 0.45,
          rStance
        );
        const rFkTerrainBlend = Math.max(
          rStance * 0.92,
          THREE.MathUtils.clamp(rClipFix * 10.0, 0, 0.95)
        );
        const rFkLevel = 0.56 * rStance + (rClipFix > 0 ? 0.32 : 0);

        if (useKineticGait) {
          const lHardProtect =
            _lKinetic.swingProgress > 0.01
              ? THREE.MathUtils.smoothstep(_lKinetic.swingProgress, 0.55, 0.92)
              : 1.0;
          const rHardProtect =
            _rKinetic.swingProgress > 0.01
              ? THREE.MathUtils.smoothstep(_rKinetic.swingProgress, 0.55, 0.92)
              : 1.0;
          const lBaseKinY = lAnkleSurfaceY + _lKinetic.liftY + lExtraSwingArc;
          const rBaseKinY = rAnkleSurfaceY + _rKinetic.liftY + rExtraSwingArc;
          const lKineticY = THREE.MathUtils.lerp(
            lBaseKinY,
            Math.max(lMinHardAnkleY, lBaseKinY),
            lHardProtect
          );
          const rKineticY = THREE.MathUtils.lerp(
            rBaseKinY,
            Math.max(rMinHardAnkleY, rBaseKinY),
            rHardProtect
          );
          desiredLTargetY = THREE.MathUtils.lerp(lFkTerrainY, lKineticY, kineticGaitWeight);
          desiredRTargetY = THREE.MathUtils.lerp(rFkTerrainY, rKineticY, kineticGaitWeight);
          desiredLBlend = THREE.MathUtils.lerp(lFkTerrainBlend, 0.96, kineticGaitWeight);
          desiredRBlend = THREE.MathUtils.lerp(rFkTerrainBlend, 0.96, kineticGaitWeight);
          lLevelWeight = THREE.MathUtils.lerp(lFkLevel, 0.92, kineticGaitWeight);
          rLevelWeight = THREE.MathUtils.lerp(rFkLevel, 0.92, kineticGaitWeight);
        } else {
          desiredLTargetY = lFkTerrainY;
          desiredRTargetY = rFkTerrainY;
          desiredLBlend = lFkTerrainBlend;
          desiredRBlend = rFkTerrainBlend;
          lLevelWeight = lFkLevel;
          rLevelWeight = rFkLevel;
        }
      }

      const lSteppingUp =
        lDesiredSurfY > anim.lFootSurfaceY + 0.02 || desiredLTargetY > anim.lFootTargetY + 0.06;
      const rSteppingUp =
        rDesiredSurfY > anim.rFootSurfaceY + 0.02 || desiredRTargetY > anim.rFootTargetY + 0.06;
      const lTargetRate = useKineticGait ? (lSteppingUp ? 14.5 : 34) : lSteppingUp ? 12 : 18;
      const rTargetRate = useKineticGait ? (rSteppingUp ? 14.5 : 34) : rSteppingUp ? 12 : 18;
      anim.lFootTargetY = THREE.MathUtils.damp(anim.lFootTargetY, desiredLTargetY, lTargetRate, dt);
      anim.rFootTargetY = THREE.MathUtils.damp(anim.rFootTargetY, desiredRTargetY, rTargetRate, dt);
      anim.lFootIkBlend = THREE.MathUtils.damp(anim.lFootIkBlend, desiredLBlend, 16, dt);
      anim.rFootIkBlend = THREE.MathUtils.damp(anim.rFootIkBlend, desiredRBlend, 16, dt);

      _lTargetWorld.y = anim.lFootTargetY;
      _rTargetWorld.y = anim.rFootTargetY;

      // Analytical reach-aware pelvis drop so feet descending stairs NEVER float at max leg extension
      const comfortReach = THIGH_LEN + SHIN_LEN - 0.028; // 0.782m keeps knees softly flexed
      const hipBaseY_L = _lHipWorld.y - anim.pelvisIkDrop;
      const hipBaseY_R = _rHipWorld.y - anim.pelvisIkDrop;
      const dXZ_L = Math.hypot(_lTargetWorld.x - _lHipWorld.x, _lTargetWorld.z - _lHipWorld.z);
      const dXZ_R = Math.hypot(_rTargetWorld.x - _rHipWorld.x, _rTargetWorld.z - _rHipWorld.z);
      const maxDropL = Math.sqrt(Math.max(0.04, comfortReach * comfortReach - dXZ_L * dXZ_L));
      const maxDropR = Math.sqrt(Math.max(0.04, comfortReach * comfortReach - dXZ_R * dXZ_R));
      const neededDropL = _lTargetWorld.y + maxDropL - hipBaseY_L;
      const neededDropR = _rTargetWorld.y + maxDropR - hipBaseY_R;
      const reachNeededDrop = Math.min(0, neededDropL, neededDropR);

      const lowerFootSurfaceY = Math.min(anim.lFootSurfaceY, anim.rFootSurfaceY);
      const higherFootSurfaceY = Math.max(anim.lFootSurfaceY, anim.rFootSurfaceY);
      const baseLowerDrop =
        Math.min(0, lowerFootSurfaceY - playerWorldY) * (footIkMode === 'STAND' ? 0.92 : 0.78);
      const crouchClimbLift = kineticCrouching
        ? Math.max(0, higherFootSurfaceY - playerWorldY) * 0.42
        : 0;
      const desiredDrop = THREE.MathUtils.clamp(
        Math.min(baseLowerDrop, reachNeededDrop) + crouchClimbLift,
        -0.44,
        0.14
      );
      anim.pelvisIkDrop = THREE.MathUtils.damp(anim.pelvisIkDrop, desiredDrop, 18, dt);

      joints.pelvis.position.y = anim.basePelvisY + anim.pelvisIkDrop;
      joints.root.updateMatrixWorld(true);

      let rPitchFinal = rPitchOut;
      let rYawFinal = rYawOut;
      let rLevelFinal = Math.min(1, rLevelWeight * anim.rFootIkBlend);
      let rBlendFinal = anim.rFootIkBlend;
      let rClampHip = true;
      let rPoleLocalOverride: THREE.Vector3 | null = null;

      if (isLegStrike && canCombatOverlay) {
        rClampHip = false;
        const rxRoot = joints.root.position.x;
        const rzRoot = joints.root.position.z;
        if (combatTargetWorld) {
          _kickAimVec.set(combatTargetWorld.x - rxRoot, 0, combatTargetWorld.z - rzRoot);
          const aimLen = _kickAimVec.length();
          if (aimLen > 1e-4 && (_kickAimVec.x * _fwdVec.x + _kickAimVec.z * _fwdVec.z) / aimLen > 0.25) {
            _kickAimVec.divideScalar(aimLen);
          } else {
            _kickAimVec.copy(_fwdVec).setY(0).normalize();
          }
        } else {
          _kickAimVec.copy(_fwdVec).setY(0).normalize();
        }
        const aimX = _kickAimVec.x;
        const aimZ = _kickAimVec.z;
        const kickLeftX = aimZ;
        const kickLeftZ = -aimX;

        const targetHorizDist = combatTargetWorld
          ? Math.hypot(combatTargetWorld.x - _rHipWorld.x, combatTargetWorld.z - _rHipWorld.z)
          : 0.72;

        let kickWeight = 0;
        if (isFrontPushKick) {
          const { load, drive, weight: w } = evalKickMotion(0.14, 0.34, 0.46, 0.92);
          kickWeight = w;
          const chX = _rHipWorld.x + aimX * 0.15 - kickLeftX * 0.03;
          const chY = THREE.MathUtils.lerp(
            Math.max(playerWorldY + 0.64, _rHipWorld.y - 0.14),
            playerWorldY + 0.34,
            kickTargetLowness
          );
          const chZ = _rHipWorld.z + aimZ * 0.15 - kickLeftZ * 0.03;

          const minDist = THREE.MathUtils.lerp(0.48, 0.32, kickTargetLowness);
          const extDist = THREE.MathUtils.clamp(targetHorizDist, minDist, 0.81);
          const minExtY = combatTargetWorld ? playerWorldY + 0.10 : playerWorldY + 0.66;
          const extY = THREE.MathUtils.clamp(
            combatTargetWorld ? combatTargetWorld.y : playerWorldY + 1.04,
            minExtY,
            playerWorldY + 1.34
          );
          const exX = _rHipWorld.x + aimX * extDist;
          const exZ = _rHipWorld.z + aimZ * extDist;

          const kX = THREE.MathUtils.lerp(chX, exX, drive);
          const kY = THREE.MathUtils.lerp(chY, extY, drive);
          const kZ = THREE.MathUtils.lerp(chZ, exZ, drive);
          _rTargetWorld.set(
            THREE.MathUtils.lerp(_rTargetWorld.x, kX, w),
            THREE.MathUtils.lerp(_rTargetWorld.y, kY, w),
            THREE.MathUtils.lerp(_rTargetWorld.z, kZ, w)
          );
          const drivePitch = THREE.MathUtils.lerp(-0.52, -0.14, kickTargetLowness);
          rPitchFinal = THREE.MathUtils.lerp(rPitchFinal, drivePitch * drive + 0.26 * load, w);
          rYawFinal = THREE.MathUtils.lerp(rYawFinal, 0.04, w);
          rBlendFinal = THREE.MathUtils.lerp(rBlendFinal, 0.99, w);
          rLevelFinal = THREE.MathUtils.lerp(rLevelFinal, 0.94, w);
          _kickPoleWorld.set(aimX * 0.45 - kickLeftX * 0.06, 0.96, aimZ * 0.45 - kickLeftZ * 0.06);
        } else if (isRoundhouseKick) {
          const { drive, weight: w, hitRetreatT } = evalKickMotion(0.16, 0.37, 0.48, 0.94);
          kickWeight = w;
          const chAng = -1.14;
          const chRad = 0.34;
          const chY = THREE.MathUtils.lerp(
            Math.max(playerWorldY + 0.76, _rHipWorld.y - 0.12),
            playerWorldY + 0.38,
            kickTargetLowness
          );

          const sweepP = anim.kickHitActive ? Math.min(activeStrikeP, anim.kickHitAtP) : activeStrikeP;
          const sweepIn = THREE.MathUtils.smoothstep(
            THREE.MathUtils.clamp((sweepP - 0.14) / 0.23, 0, 1),
            0,
            1
          );
          const retractOut = anim.kickHitActive
            ? hitRetreatT
            : THREE.MathUtils.smoothstep(activeStrikeP, 0.48, 0.92);
          const arcAng = THREE.MathUtils.lerp(
            THREE.MathUtils.lerp(chAng, 0.0, sweepIn),
            -0.68,
            retractOut
          );
          const minDist = THREE.MathUtils.lerp(0.48, 0.34, kickTargetLowness);
          const extDist = THREE.MathUtils.clamp(targetHorizDist, minDist, 0.81);
          const minExtY = combatTargetWorld ? playerWorldY + 0.12 : playerWorldY + 0.92;
          const extY = THREE.MathUtils.clamp(
            combatTargetWorld ? combatTargetWorld.y : playerWorldY + 1.28,
            minExtY,
            playerWorldY + 1.56
          );
          const curRad = THREE.MathUtils.lerp(chRad, extDist, drive);
          const dirX = aimX * Math.cos(arcAng) + kickLeftX * Math.sin(arcAng);
          const dirZ = aimZ * Math.cos(arcAng) + kickLeftZ * Math.sin(arcAng);

          const kX = _rHipWorld.x + dirX * curRad;
          const kY = THREE.MathUtils.lerp(chY, extY, drive);
          const kZ = _rHipWorld.z + dirZ * curRad;
          _rTargetWorld.set(
            THREE.MathUtils.lerp(_rTargetWorld.x, kX, w),
            THREE.MathUtils.lerp(_rTargetWorld.y, kY, w),
            THREE.MathUtils.lerp(_rTargetWorld.z, kZ, w)
          );
          rPitchFinal = THREE.MathUtils.lerp(
            rPitchFinal,
            THREE.MathUtils.lerp(0.68, 0.28, kickTargetLowness),
            drive
          );
          rYawFinal = THREE.MathUtils.lerp(rYawFinal, 0.58, w);
          rBlendFinal = THREE.MathUtils.lerp(rBlendFinal, 0.99, w);
          rLevelFinal = THREE.MathUtils.lerp(rLevelFinal, 0.90, w);
          _kickPoleWorld.set(
            -kickLeftX * 0.76 + aimX * 0.24,
            0.84,
            -kickLeftZ * 0.76 + aimZ * 0.24
          );
        } else if (isLowLegKick) {
          const { drive, weight: w, hitRetreatT } = evalKickMotion(0.12, 0.33, 0.44, 0.90);
          kickWeight = w;
          const chAng = THREE.MathUtils.lerp(-0.98, -0.58, kickTargetLowness);
          const chRad = THREE.MathUtils.lerp(0.32, 0.24, kickTargetLowness);
          const chY = THREE.MathUtils.lerp(
            playerWorldY + 0.46,
            playerWorldY + 0.23,
            kickTargetLowness
          );

          const sweepP = anim.kickHitActive ? Math.min(activeStrikeP, anim.kickHitAtP) : activeStrikeP;
          const sweepIn = THREE.MathUtils.smoothstep(
            THREE.MathUtils.clamp((sweepP - 0.10) / 0.23, 0, 1),
            0,
            1
          );
          const retractOut = anim.kickHitActive
            ? hitRetreatT
            : THREE.MathUtils.smoothstep(activeStrikeP, 0.44, 0.88);
          const arcAng = THREE.MathUtils.lerp(
            THREE.MathUtils.lerp(chAng, 0.0, sweepIn),
            -0.58,
            retractOut
          );
          const minDist = THREE.MathUtils.lerp(0.46, 0.30, kickTargetLowness);
          const extDist = THREE.MathUtils.clamp(targetHorizDist, minDist, 0.80);
          const minExtY = combatTargetWorld ? playerWorldY + 0.10 : playerWorldY + 0.30;
          const extY = THREE.MathUtils.clamp(
            combatTargetWorld ? combatTargetWorld.y : playerWorldY + 0.48,
            minExtY,
            playerWorldY + 0.72
          );
          const curRad = THREE.MathUtils.lerp(chRad, extDist, drive);
          const dirX = aimX * Math.cos(arcAng) + kickLeftX * Math.sin(arcAng);
          const dirZ = aimZ * Math.cos(arcAng) + kickLeftZ * Math.sin(arcAng);

          const kX = _rHipWorld.x + dirX * curRad;
          const kY = THREE.MathUtils.lerp(chY, extY, drive);
          const kZ = _rHipWorld.z + dirZ * curRad;
          _rTargetWorld.set(
            THREE.MathUtils.lerp(_rTargetWorld.x, kX, w),
            THREE.MathUtils.lerp(_rTargetWorld.y, kY, w),
            THREE.MathUtils.lerp(_rTargetWorld.z, kZ, w)
          );
          rPitchFinal = THREE.MathUtils.lerp(
            rPitchFinal,
            THREE.MathUtils.lerp(0.48, 0.22, kickTargetLowness),
            drive
          );
          rYawFinal = THREE.MathUtils.lerp(
            rYawFinal,
            THREE.MathUtils.lerp(0.44, 0.20, kickTargetLowness),
            w
          );
          rBlendFinal = THREE.MathUtils.lerp(rBlendFinal, 0.99, w);
          rLevelFinal = THREE.MathUtils.lerp(rLevelFinal, 0.90, w);
          const sidePoleW = THREE.MathUtils.lerp(0.64, 0.24, kickTargetLowness);
          const fwdPoleW = THREE.MathUtils.lerp(0.36, 0.68, kickTargetLowness);
          _kickPoleWorld.set(
            -kickLeftX * sidePoleW + aimX * fwdPoleW,
            0.78,
            -kickLeftZ * sidePoleW + aimZ * fwdPoleW
          );
        } else {
          // CLINCH_KNEE: fold shin tight behind thigh while thrusting knee forward-up into target
          const { drive, weight: w } = evalKickMotion(0.11, 0.30, 0.42, 0.90);
          kickWeight = w;
          const kneeTargetDist = THREE.MathUtils.clamp(targetHorizDist, 0.24, 0.48);
          const kneeTargetY = THREE.MathUtils.clamp(
            combatTargetWorld ? combatTargetWorld.y : playerWorldY + 1.02,
            playerWorldY + 0.82,
            playerWorldY + 1.24
          );
          const chX = _rHipWorld.x + aimX * 0.06;
          const chY = playerWorldY + 0.42;
          const chZ = _rHipWorld.z + aimZ * 0.06;

          const exX = _rHipWorld.x + aimX * (kneeTargetDist - 0.16);
          const exY = Math.max(playerWorldY + 0.34, kneeTargetY - 0.32);
          const exZ = _rHipWorld.z + aimZ * (kneeTargetDist - 0.16);

          const kX = THREE.MathUtils.lerp(chX, exX, drive);
          const kY = THREE.MathUtils.lerp(chY, exY, drive);
          const kZ = THREE.MathUtils.lerp(chZ, exZ, drive);
          _rTargetWorld.set(
            THREE.MathUtils.lerp(_rTargetWorld.x, kX, w),
            THREE.MathUtils.lerp(_rTargetWorld.y, kY, w),
            THREE.MathUtils.lerp(_rTargetWorld.z, kZ, w)
          );
          rPitchFinal = THREE.MathUtils.lerp(rPitchFinal, 0.84, drive);
          rYawFinal = THREE.MathUtils.lerp(rYawFinal, -0.05, w);
          rBlendFinal = THREE.MathUtils.lerp(rBlendFinal, 0.99, w);
          rLevelFinal = THREE.MathUtils.lerp(rLevelFinal, 0.94, w);
          _kickPoleWorld.set(aimX * 0.78 - kickLeftX * 0.05, 0.78, aimZ * 0.78 - kickLeftZ * 0.05);
        }

        // Apply post-impact spring bounce recoil off wall/dummy/door
        if (anim.kickHitActive && kickWeight > 0.005) {
          _rTargetWorld.addScaledVector(anim.rLegRecoilPos, kickWeight);
        }

        // Stop foot cleanly at walls, crates & closed doors so it never clips through obstacles
        if (sampleKickObstacle) {
          const obsRadius = isFrontPushKick ? 0.13 : isClinchKnee ? 0.10 : 0.115;
          const hit = sampleKickObstacle(
            _rHipWorld,
            _rTargetWorld,
            obsRadius,
            playerWorldY,
            _kickObstacleHit
          );
          if (hit.hit) {
            _rTargetWorld.set(
              hit.pointX + hit.normalX * 0.004,
              hit.pointY + hit.normalY * 0.004,
              hit.pointZ + hit.normalZ * 0.004
            );
          }
        }

        // Prevent low-kick foot target from dipping underneath the floor
        if (sampleSurfaceHeight) {
          const floorY = sampleSurfaceHeight(_rTargetWorld.x, _rTargetWorld.z, playerWorldY + 0.35);
          if (floorY <= playerWorldY + 0.38) {
            const minAnkleY = floorY + FOOT_SOLE_HEIGHT + 0.012;
            if (_rTargetWorld.y < minAnkleY) {
              _rTargetWorld.y = minAnkleY;
            }
          }
        }

        joints.pelvis.getWorldQuaternion(_pelvisInvQ);
        _pelvisInvQ.invert();
        _kickPoleLocal.copy(_kickPoleWorld).applyQuaternion(_pelvisInvQ).normalize();
        rPoleLocalOverride = _kickPoleLocal;
      }

      applyTwoBoneLegIK(
        joints.root,
        joints.pelvis,
        joints.leftHip,
        joints.leftKnee,
        joints.leftFoot,
        _lTargetWorld,
        1,
        anim.lFootIkBlend,
        Math.min(1, lLevelWeight * anim.lFootIkBlend),
        lPitchOut,
        lYawOut,
        true,
        kineticPoleOutward
      );
      applyTwoBoneLegIK(
        joints.root,
        joints.pelvis,
        joints.rightHip,
        joints.rightKnee,
        joints.rightFoot,
        _rTargetWorld,
        -1,
        rBlendFinal,
        rLevelFinal,
        rPitchFinal,
        rYawFinal,
        rClampHip,
        kineticPoleOutward,
        rPoleLocalOverride
      );
    } else if (footIkMode === 'VAULT_LOW') {
      const p = anim.climbProgress;
      const topAnkleY = anim.climbLedgeTopY + FOOT_SOLE_HEIGHT + 0.03;
      if (p > 0.14 && p < 0.56 && _lFootWorld.y < topAnkleY && _lHipWorld.y >= topAnkleY - 0.56) {
        const w = THREE.MathUtils.smoothstep(p, 0.14, 0.24) * (1 - THREE.MathUtils.smoothstep(p, 0.44, 0.56));
        _lTargetWorld.set(_lFootWorld.x, topAnkleY, _lFootWorld.z);
        applyTwoBoneLegIK(
          joints.root,
          joints.pelvis,
          joints.leftHip,
          joints.leftKnee,
          joints.leftFoot,
          _lTargetWorld,
          1,
          0.9 * w,
          0.85 * w,
          0,
          0.04
        );
      }
      if (p > 0.52 && p < 0.9 && _rFootWorld.y < topAnkleY && _rHipWorld.y >= topAnkleY - 0.56) {
        const w = THREE.MathUtils.smoothstep(p, 0.52, 0.62) * (1 - THREE.MathUtils.smoothstep(p, 0.8, 0.9));
        _rTargetWorld.set(_rFootWorld.x, topAnkleY, _rFootWorld.z);
        applyTwoBoneLegIK(
          joints.root,
          joints.pelvis,
          joints.rightHip,
          joints.rightKnee,
          joints.rightFoot,
          _rTargetWorld,
          -1,
          0.9 * w,
          0.85 * w,
          0,
          -0.04
        );
      }
      anim.lFootTargetY = _lFootWorld.y;
      anim.rFootTargetY = _rFootWorld.y;
    } else if (footIkMode === 'CLIMB_LOW') {
      const p = anim.climbProgress;
      const topAnkleY = anim.climbLedgeTopY + FOOT_SOLE_HEIGHT + 0.012;
      const startAnkleY = anim.climbStartY + FOOT_SOLE_HEIGHT + 0.004;
      const useRightLead = anim.climbMirror < 0;

      const trailHip = useRightLead ? joints.leftHip : joints.rightHip;
      const trailKnee = useRightLead ? joints.leftKnee : joints.rightKnee;
      const trailFoot = useRightLead ? joints.leftFoot : joints.rightFoot;
      const trailFootPos = useRightLead ? _lFootWorld : _rFootWorld;
      const trailTarget = useRightLead ? _lTargetWorld : _rTargetWorld;
      const trailSide: 1 | -1 = useRightLead ? 1 : -1;

      const leadHip = useRightLead ? joints.rightHip : joints.leftHip;
      const leadKnee = useRightLead ? joints.rightKnee : joints.leftKnee;
      const leadFoot = useRightLead ? joints.rightFoot : joints.leftFoot;
      const leadFootPos = useRightLead ? _rFootWorld : _lFootWorld;
      const leadTarget = useRightLead ? _rTargetWorld : _lTargetWorld;
      const leadSide: 1 | -1 = useRightLead ? -1 : 1;

      // 1) Lead leg: clears wall lip early, steps squarely onto upper platform foothold, holds weight through climb
      const leadYBlend = THREE.MathUtils.smoothstep(p, 0.02, 0.34);
      const leadXZBlend = THREE.MathUtils.smoothstep(p, 0.14, 0.42);
      const leadClearArc =
        p < 0.44
          ? Math.sin(THREE.MathUtils.clamp(p / 0.44, 0, 1) * Math.PI) *
            (0.16 + Math.min(0.12, Math.max(0, anim.climbRelTop) * 0.08))
          : 0;
      const leadWeight =
        THREE.MathUtils.smoothstep(p, 0.04, 0.18) * (1 - THREE.MathUtils.smoothstep(p, 0.88, 0.99));

      if (leadWeight > 0.005) {
        leadTarget.set(
          THREE.MathUtils.lerp(leadFootPos.x, anim.climbLeadFootTopWorld.x, leadXZBlend),
          THREE.MathUtils.lerp(Math.max(leadFootPos.y, startAnkleY), topAnkleY, leadYBlend) +
            leadClearArc,
          THREE.MathUtils.lerp(leadFootPos.z, anim.climbLeadFootTopWorld.z, leadXZBlend)
        );
        applyTwoBoneLegIK(
          joints.root,
          joints.pelvis,
          leadHip,
          leadKnee,
          leadFoot,
          leadTarget,
          leadSide,
          0.95 * leadWeight,
          0.88 * leadWeight,
          p < 0.38 ? -0.18 * (1 - leadXZBlend) : 0,
          leadSide * 0.04,
          false
        );
      }

      // 2) Trail leg: stays planted on current/lower platform during step-up (p < 0.48), then swings over lip onto top platform
      if (!anim.climbFromAir && p < 0.48) {
        const pushToeT = THREE.MathUtils.smoothstep(p, 0.26, 0.48);
        const plantFade = 1 - THREE.MathUtils.smoothstep(p, 0.43, 0.48);
        trailTarget.set(
          anim.climbTrailFootStartWorld.x,
          startAnkleY + pushToeT * 0.065,
          anim.climbTrailFootStartWorld.z
        );
        applyTwoBoneLegIK(
          joints.root,
          joints.pelvis,
          trailHip,
          trailKnee,
          trailFoot,
          trailTarget,
          trailSide,
          0.95 * plantFade,
          0.9 * plantFade,
          pushToeT * 0.32,
          trailSide * 0.04,
          false
        );
      } else if (p >= 0.45) {
        const swingXZ = THREE.MathUtils.smoothstep(p, 0.52, 0.88);
        const swingY = THREE.MathUtils.smoothstep(p, 0.46, 0.84);
        const edgeLift =
          Math.sin(THREE.MathUtils.clamp((p - 0.46) / 0.42, 0, 1) * Math.PI) *
          (0.18 + Math.min(0.12, Math.max(0, anim.climbRelTop) * 0.08));
        const trailFade =
          THREE.MathUtils.smoothstep(p, 0.45, 0.56) * (1 - THREE.MathUtils.smoothstep(p, 0.91, 0.99));
        const swingStartX = anim.climbFromAir
          ? trailFootPos.x
          : anim.climbTrailFootStartWorld.x;
        const swingStartZ = anim.climbFromAir
          ? trailFootPos.z
          : anim.climbTrailFootStartWorld.z;
        const swingStartY = anim.climbFromAir ? Math.max(trailFootPos.y, startAnkleY) : startAnkleY + 0.06;

        trailTarget.set(
          THREE.MathUtils.lerp(swingStartX, anim.climbTrailFootEndWorld.x, swingXZ),
          THREE.MathUtils.lerp(swingStartY, topAnkleY, swingY) + edgeLift,
          THREE.MathUtils.lerp(swingStartZ, anim.climbTrailFootEndWorld.z, swingXZ)
        );
        applyTwoBoneLegIK(
          joints.root,
          joints.pelvis,
          trailHip,
          trailKnee,
          trailFoot,
          trailTarget,
          trailSide,
          0.94 * trailFade,
          0.86 * trailFade,
          (1 - swingY) * 0.22,
          trailSide * 0.04,
          false
        );
      }

      anim.lFootTargetY = _lFootWorld.y;
      anim.rFootTargetY = _rFootWorld.y;
    } else if (footIkMode === 'CLIMB_TALL') {
      const p = anim.climbProgress;
      const topAnkleY = anim.climbLedgeTopY + FOOT_SOLE_HEIGHT + 0.015;
      const useRightLead = anim.climbMirror < 0;
      const leadHip = useRightLead ? joints.rightHip : joints.leftHip;
      const leadKnee = useRightLead ? joints.rightKnee : joints.leftKnee;
      const leadFoot = useRightLead ? joints.rightFoot : joints.leftFoot;
      const leadHipPos = useRightLead ? _rHipWorld : _lHipWorld;
      const leadFootPos = useRightLead ? _rFootWorld : _lFootWorld;
      const leadTarget = useRightLead ? _rTargetWorld : _lTargetWorld;
      const leadSide: 1 | -1 = useRightLead ? -1 : 1;

      if (p >= 0.64 && leadHipPos.y >= topAnkleY - 0.54 && leadFootPos.y < topAnkleY) {
        const easeW =
          THREE.MathUtils.smoothstep(p, 0.64, 0.78) * (1 - THREE.MathUtils.smoothstep(p, 0.88, 0.99));
        leadTarget.set(leadFootPos.x, topAnkleY, leadFootPos.z);
        applyTwoBoneLegIK(
          joints.root,
          joints.pelvis,
          leadHip,
          leadKnee,
          leadFoot,
          leadTarget,
          leadSide,
          0.85 * easeW,
          0.78 * easeW,
          0,
          leadSide * 0.04
        );
      }
      anim.lFootTargetY = _lFootWorld.y;
      anim.rFootTargetY = _rFootWorld.y;
    }
  }

  // 3) Procedural 2-Bone Analytical Hand-Grabbing IK on Tall Ledge / Fence Top + Hard-Landing Floor Palm Brace
  if (climbHandWeight > 0.001 && (state === 'CLIMB' || state === 'CLIMB_VAULT')) {
    joints.root.updateMatrixWorld(true);
    applyTwoBoneArmIK(
      joints.chest,
      joints.leftShoulder,
      joints.leftElbow,
      joints.leftHand,
      anim.climbLeftHandWorld,
      1,
      climbHandWeight,
      climbHandPitch
    );
    applyTwoBoneArmIK(
      joints.chest,
      joints.rightShoulder,
      joints.rightElbow,
      joints.rightHand,
      anim.climbRightHandWorld,
      -1,
      climbHandWeight,
      climbHandPitch
    );
  } else if (anim.doorReachWeight > 0.005 && canReachDoor) {
    joints.root.updateMatrixWorld(true);
    const isLeft = anim.doorReachSide === 1;
    const handJoint = isLeft ? joints.leftHand : joints.rightHand;
    handJoint.getWorldPosition(_doorFkHandWorld);
    if (!anim.doorHandInit) {
      anim.doorHandTarget.copy(_doorFkHandWorld);
      anim.doorHandInit = true;
    }
    if (doorReachActive && doorReach) {
      const followRate = THREE.MathUtils.lerp(
        10.5,
        24.0,
        THREE.MathUtils.clamp(anim.doorReachWeight, 0, 1)
      );
      anim.doorHandTarget.x = THREE.MathUtils.damp(anim.doorHandTarget.x, doorReach.targetX, followRate, dt);
      anim.doorHandTarget.y = THREE.MathUtils.damp(anim.doorHandTarget.y, doorReach.targetY, followRate, dt);
      anim.doorHandTarget.z = THREE.MathUtils.damp(anim.doorHandTarget.z, doorReach.targetZ, followRate, dt);
    } else {
      anim.doorHandTarget.x = THREE.MathUtils.damp(anim.doorHandTarget.x, _doorFkHandWorld.x, 12.0, dt);
      anim.doorHandTarget.y = THREE.MathUtils.damp(anim.doorHandTarget.y, _doorFkHandWorld.y, 12.0, dt);
      anim.doorHandTarget.z = THREE.MathUtils.damp(anim.doorHandTarget.z, _doorFkHandWorld.z, 12.0, dt);
    }
    applyTwoBoneArmIK(
      joints.chest,
      isLeft ? joints.leftShoulder : joints.rightShoulder,
      isLeft ? joints.leftElbow : joints.rightElbow,
      handJoint,
      anim.doorHandTarget,
      anim.doorReachSide,
      anim.doorReachWeight,
      -0.68,
      isLeft ? _doorArmPoleL : _doorArmPoleR
    );
  } else if (guardW > 0.004 && canCombatOverlay) {
    // 3a) Spring-Driven (Active-Ragdoll Style) Protective Guard + Shoulder-Aligned Straight & Power Punch IK
    joints.root.updateMatrixWorld(true);
    joints.chest.getWorldQuaternion(_chestWorldQ);
    _chestInvQ.copy(_chestWorldQ).invert();

    // Shoulder-line clavicle anchor + exact live shoulder world positions (handles chestYaw turn cleanly)
    _combatAnchorWorld.set(0, 0.21, 0);
    joints.chest.localToWorld(_combatAnchorWorld);
    joints.leftShoulder.getWorldPosition(_combatLShWorld);
    joints.rightShoulder.getWorldPosition(_combatRShWorld);

    _combatFwd.set(0, 0, 1).applyQuaternion(joints.root.quaternion);
    _combatLeft.set(1, 0, 0).applyQuaternion(joints.root.quaternion);

    // Live shoulder coords relative to _combatAnchorWorld along (_combatLeft, up, _combatFwd)
    _combatTargetDelta.subVectors(_combatLShWorld, _combatAnchorWorld);
    const lShL = _combatTargetDelta.dot(_combatLeft);
    const lShU = _combatTargetDelta.y;
    const lShF = _combatTargetDelta.dot(_combatFwd);

    _combatTargetDelta.subVectors(_combatRShWorld, _combatAnchorWorld);
    const rShL = _combatTargetDelta.dot(_combatLeft);
    const rShU = _combatTargetDelta.y;
    const rShF = _combatTargetDelta.dot(_combatFwd);

    const isMovingCombat = footIkMode === 'GAIT';
    const weaveX = Math.sin(anim.idleTime * 2.8) * (isMovingCombat ? 0.008 : 0.014);
    const weaveY = Math.abs(Math.sin(anim.idleTime * 2.8)) * (isMovingCombat ? 0.005 : 0.010);

    const slipValIk = anim.combatSlipBlend;
    const slipMagIk = Math.abs(slipValIk);

    // True Tight Protective High Boxing Guard (fists up at jaw/cheek height, elbows tucked protecting ribs)
    let lx = 0.092 + weaveX - slipValIk * 0.048;
    let ly = 0.184 + weaveY - slipMagIk * 0.042;
    let lz = 0.252 + slipMagIk * 0.015;
    let lHandPitch = 0.02;
    let lHandYaw = -0.45;
    let lHandRoll = 0.08;
    let lPoleX = 0.26;
    let lPoleY = -0.88;
    let lPoleZ = 0.26;

    let rx = -0.094 + weaveX * 0.65 - slipValIk * 0.048;
    let ry = 0.172 - weaveY * 0.45 - slipMagIk * 0.042;
    let rz = 0.192 + slipMagIk * 0.015;
    let rHandPitch = 0.02;
    let rHandYaw = 0.45;
    let rHandRoll = -0.08;
    let rPoleX = -0.24;
    let rPoleY = -0.90;
    let rPoleZ = 0.22;

    // Resolve soft-locked target position in character-local (_combatAnchorWorld) coordinates
    let hasLockCoords = false;
    let tgtL = 0;
    let tgtU = 0.08;
    let tgtF = 0.56;
    if (combatTargetWorld) {
      _combatTargetDelta.subVectors(combatTargetWorld, _combatAnchorWorld);
      tgtL = THREE.MathUtils.clamp(_combatTargetDelta.dot(_combatLeft), -0.34, 0.34);
      tgtU = THREE.MathUtils.clamp(_combatTargetDelta.y, -0.86, 0.36);
      tgtF = THREE.MathUtils.clamp(_combatTargetDelta.dot(_combatFwd), 0.22, 0.94);
      hasLockCoords = true;
    }

    // Helper: compute exact straight-arm punch endpoint from actual shoulder position
    const computeStraightEndpoint = (
      shL: number,
      shU: number,
      shF: number,
      reachLen: number
    ): [number, number, number] => {
      let dx: number;
      let dy: number;
      let dz: number;
      if (hasLockCoords && tgtF > shF + 0.12) {
        dx = tgtL - shL;
        dy = tgtU - shU;
        dz = tgtF - shF;
      } else {
        dx = -shL * 0.75;
        dy = 0.045;
        dz = 1.0;
      }
      const rawDist = Math.hypot(dx, dy, dz) || 1;
      const useDist = hasLockCoords
        ? THREE.MathUtils.clamp(rawDist, 0.42, reachLen)
        : reachLen;
      const scale = useDist / rawDist;
      return [shL + dx * scale, shU + dy * scale, shF + dz * scale];
    };

    let leftStriking = false;
    let rightStriking = false;
    let activeLoad = 0;
    let activeDrive = 0;
    let isStraightStrike = false;

    if (hasActiveStrike) {
      if (punchType === 'JAB') {
        leftStriking = true;
        isStraightStrike = true;
        const { load, drive } = strikeCurve(activeStrikeP, 0.05, 0.24, 0.34, 0.86);
        activeLoad = load;
        activeDrive = drive;
        const [hitL, hitU, hitF] = computeStraightEndpoint(lShL, lShU, lShF, 0.536);
        const cock = load * 0.012;
        lx = THREE.MathUtils.lerp(lx, hitL, drive);
        ly = THREE.MathUtils.lerp(ly, hitU, drive);
        lz = THREE.MathUtils.lerp(lz - cock, hitF, drive);
        lHandPitch = THREE.MathUtils.lerp(lHandPitch, 0.0, drive);
        lHandYaw = THREE.MathUtils.lerp(lHandYaw, -1.32, drive);
        lHandRoll = THREE.MathUtils.lerp(lHandRoll, 0.0, drive);
        lPoleX = THREE.MathUtils.lerp(lPoleX, 0.18, drive);
        lPoleY = THREE.MathUtils.lerp(lPoleY, -0.28, drive);
        lPoleZ = THREE.MathUtils.lerp(lPoleZ, -0.94, drive);

        rx = THREE.MathUtils.lerp(rx, -0.095, drive);
        ry = THREE.MathUtils.lerp(ry, 0.175, drive);
        rz = THREE.MathUtils.lerp(rz, 0.185, drive);
      } else if (punchType === 'RIGHT_CROSS') {
        rightStriking = true;
        isStraightStrike = true;
        const { load, drive } = strikeCurve(activeStrikeP, 0.09, 0.28, 0.38, 0.90);
        activeLoad = load;
        activeDrive = drive;
        const [hitL, hitU, hitF] = computeStraightEndpoint(rShL, rShU, rShF, 0.536);
        rx = THREE.MathUtils.lerp(rx, -0.105, load);
        rx = THREE.MathUtils.lerp(rx, hitL, drive);
        ry = THREE.MathUtils.lerp(ry, 0.165, load);
        ry = THREE.MathUtils.lerp(ry, hitU, drive);
        rz = THREE.MathUtils.lerp(rz, 0.155, load);
        rz = THREE.MathUtils.lerp(rz, hitF, drive);
        rHandPitch = THREE.MathUtils.lerp(rHandPitch, 0.0, drive);
        rHandYaw = THREE.MathUtils.lerp(rHandYaw, 1.35, drive);
        rHandRoll = THREE.MathUtils.lerp(rHandRoll, 0.0, drive);
        rPoleX = THREE.MathUtils.lerp(rPoleX, -0.16, drive);
        rPoleY = THREE.MathUtils.lerp(rPoleY, -0.26, drive);
        rPoleZ = THREE.MathUtils.lerp(rPoleZ, -0.95, drive);

        lx = THREE.MathUtils.lerp(lx, 0.095, drive);
        ly = THREE.MathUtils.lerp(ly, 0.18, drive);
        lz = THREE.MathUtils.lerp(lz, 0.19, drive);
        lPoleX = THREE.MathUtils.lerp(lPoleX, 0.26, drive);
        lPoleY = THREE.MathUtils.lerp(lPoleY, -0.88, drive);
      } else if (punchType === 'RIGHT_OVERHAND') {
        rightStriking = true;
        const { load, drive } = strikeCurve(activeStrikeP, 0.14, 0.37, 0.47, 0.94);
        activeLoad = load;
        activeDrive = drive;
        // Loop peaks cleanly mid-swing and arrives dead-on target at impact (activeStrikeP = 0.37)
        const loopArc = Math.sin(THREE.MathUtils.clamp((activeStrikeP - 0.14) / 0.23, 0, 1) * Math.PI);
        const crashW = Math.max(load * 0.45, drive);
        const [hitL, hitU, hitF] = computeStraightEndpoint(rShL, rShU, rShF, 0.532);

        rx = THREE.MathUtils.lerp(rx, -0.18, load);
        rx = THREE.MathUtils.lerp(rx, hitL, drive) - loopArc * 0.16;
        ry = THREE.MathUtils.lerp(ry, 0.19, load);
        ry = THREE.MathUtils.lerp(ry, hitU, drive) + loopArc * 0.21;
        rz = THREE.MathUtils.lerp(rz, 0.13, load);
        rz = THREE.MathUtils.lerp(rz, hitF, drive);

        rHandPitch = THREE.MathUtils.lerp(rHandPitch, 0.05, crashW);
        rHandYaw = THREE.MathUtils.lerp(rHandYaw, 1.18, crashW);
        rHandRoll = THREE.MathUtils.lerp(rHandRoll, 0.0, crashW);
        rPoleX = THREE.MathUtils.lerp(rPoleX, -0.78, crashW);
        rPoleY = THREE.MathUtils.lerp(rPoleY, 0.58, crashW);
        rPoleZ = THREE.MathUtils.lerp(rPoleZ, -0.24, crashW);

        lx = THREE.MathUtils.lerp(lx, 0.098, crashW);
        ly = THREE.MathUtils.lerp(ly, 0.18, crashW);
        lz = THREE.MathUtils.lerp(lz, 0.19, crashW);
      } else if (punchType === 'LEFT_OVERHAND') {
        leftStriking = true;
        const { load, drive } = strikeCurve(activeStrikeP, 0.14, 0.37, 0.47, 0.94);
        activeLoad = load;
        activeDrive = drive;
        const loopArc = Math.sin(THREE.MathUtils.clamp((activeStrikeP - 0.14) / 0.23, 0, 1) * Math.PI);
        const crashW = Math.max(load * 0.45, drive);
        const [hitL, hitU, hitF] = computeStraightEndpoint(lShL, lShU, lShF, 0.530);

        lx = THREE.MathUtils.lerp(lx, 0.18, load);
        lx = THREE.MathUtils.lerp(lx, hitL, drive) + loopArc * 0.15;
        ly = THREE.MathUtils.lerp(ly, 0.19, load);
        ly = THREE.MathUtils.lerp(ly, hitU, drive) + loopArc * 0.19;
        lz = THREE.MathUtils.lerp(lz, 0.14, load);
        lz = THREE.MathUtils.lerp(lz, hitF, drive);

        lHandPitch = THREE.MathUtils.lerp(lHandPitch, 0.05, crashW);
        lHandYaw = THREE.MathUtils.lerp(lHandYaw, -1.18, crashW);
        lHandRoll = THREE.MathUtils.lerp(lHandRoll, 0.0, crashW);
        lPoleX = THREE.MathUtils.lerp(lPoleX, 0.78, crashW);
        lPoleY = THREE.MathUtils.lerp(lPoleY, 0.56, crashW);
        lPoleZ = THREE.MathUtils.lerp(lPoleZ, -0.24, crashW);

        rx = THREE.MathUtils.lerp(rx, -0.095, crashW);
        ry = THREE.MathUtils.lerp(ry, 0.175, crashW);
        rz = THREE.MathUtils.lerp(rz, 0.185, crashW);
      } else if (punchType === 'RIGHT_UPPERCUT') {
        rightStriking = true;
        const { load, drive } = strikeCurve(activeStrikeP, 0.12, 0.32, 0.42, 0.91);
        activeLoad = load;
        activeDrive = drive;
        const scoopArc = Math.sin(THREE.MathUtils.clamp((activeStrikeP - 0.12) / 0.20, 0, 1) * Math.PI);
        const strikeW = Math.max(load, drive);
        const hitL = hasLockCoords ? THREE.MathUtils.clamp(tgtL, -0.18, 0.16) : 0.0;
        const hitU = hasLockCoords ? THREE.MathUtils.clamp(tgtU, -0.72, 0.20) : 0.14;
        const hitF = hasLockCoords ? THREE.MathUtils.clamp(tgtF, 0.34, rShF + 0.49) : rShF + 0.44;

        rx = THREE.MathUtils.lerp(rx, -0.14, load);
        rx = THREE.MathUtils.lerp(rx, hitL, drive);
        ry = THREE.MathUtils.lerp(ry, -0.16, load);
        ry = THREE.MathUtils.lerp(ry, hitU, drive) - scoopArc * 0.09;
        rz = THREE.MathUtils.lerp(rz, 0.16, load);
        rz = THREE.MathUtils.lerp(rz, hitF, drive);

        rHandPitch = THREE.MathUtils.lerp(rHandPitch, -0.10, strikeW);
        rHandYaw = THREE.MathUtils.lerp(rHandYaw, -0.32, strikeW);
        rHandRoll = THREE.MathUtils.lerp(rHandRoll, 0.0, strikeW);
        rPoleX = THREE.MathUtils.lerp(rPoleX, -0.18, strikeW);
        rPoleY = THREE.MathUtils.lerp(rPoleY, -0.94, strikeW);
        rPoleZ = THREE.MathUtils.lerp(rPoleZ, -0.28, strikeW);

        lx = THREE.MathUtils.lerp(lx, 0.096, strikeW);
        ly = THREE.MathUtils.lerp(ly, 0.182, strikeW);
        lz = THREE.MathUtils.lerp(lz, 0.19, strikeW);
      } else if (punchType === 'LEFT_UPPERCUT') {
        leftStriking = true;
        const { load, drive } = strikeCurve(activeStrikeP, 0.12, 0.32, 0.42, 0.91);
        activeLoad = load;
        activeDrive = drive;
        const scoopArc = Math.sin(THREE.MathUtils.clamp((activeStrikeP - 0.12) / 0.20, 0, 1) * Math.PI);
        const strikeW = Math.max(load, drive);
        const hitL = hasLockCoords ? THREE.MathUtils.clamp(tgtL, -0.16, 0.18) : 0.0;
        const hitU = hasLockCoords ? THREE.MathUtils.clamp(tgtU, -0.72, 0.20) : 0.14;
        const hitF = hasLockCoords ? THREE.MathUtils.clamp(tgtF, 0.34, lShF + 0.47) : lShF + 0.42;

        lx = THREE.MathUtils.lerp(lx, 0.14, load);
        lx = THREE.MathUtils.lerp(lx, hitL, drive);
        ly = THREE.MathUtils.lerp(ly, -0.15, load);
        ly = THREE.MathUtils.lerp(ly, hitU, drive) - scoopArc * 0.09;
        lz = THREE.MathUtils.lerp(lz, 0.17, load);
        lz = THREE.MathUtils.lerp(lz, hitF, drive);

        lHandPitch = THREE.MathUtils.lerp(lHandPitch, -0.10, strikeW);
        lHandYaw = THREE.MathUtils.lerp(lHandYaw, 0.32, strikeW);
        lHandRoll = THREE.MathUtils.lerp(lHandRoll, 0.0, strikeW);
        lPoleX = THREE.MathUtils.lerp(lPoleX, 0.18, strikeW);
        lPoleY = THREE.MathUtils.lerp(lPoleY, -0.94, strikeW);
        lPoleZ = THREE.MathUtils.lerp(lPoleZ, -0.28, strikeW);

        rx = THREE.MathUtils.lerp(rx, -0.095, strikeW);
        ry = THREE.MathUtils.lerp(ry, 0.175, strikeW);
        rz = THREE.MathUtils.lerp(rz, 0.185, strikeW);
      } else if (punchType === 'RIGHT_HOOK') {
        rightStriking = true;
        const { load, drive } = strikeCurve(activeStrikeP, 0.12, 0.33, 0.43, 0.92);
        activeLoad = load;
        activeDrive = drive;
        // Arc hits 0 right at snapEnd (0.33) so knuckles land flush on the jaw
        const arcFlare = Math.sin(THREE.MathUtils.clamp((activeStrikeP - 0.12) / 0.21, 0, 1) * Math.PI);
        const swingW = Math.max(load * 0.4, drive);
        const hitL = hasLockCoords ? THREE.MathUtils.clamp(tgtL + 0.02, -0.12, 0.20) : 0.07;
        const hitU = hasLockCoords ? THREE.MathUtils.clamp(tgtU, -0.72, 0.20) : 0.12;
        const hitF = hasLockCoords ? THREE.MathUtils.clamp(tgtF, 0.34, rShF + 0.49) : rShF + 0.44;

        rx = THREE.MathUtils.lerp(rx, -0.21, load);
        rx = THREE.MathUtils.lerp(rx, hitL, drive) - arcFlare * 0.22;
        ry = THREE.MathUtils.lerp(ry, hitU, swingW) + arcFlare * 0.02;
        rz = THREE.MathUtils.lerp(rz, 0.17, load);
        rz = THREE.MathUtils.lerp(rz, hitF, drive);
        rHandPitch = THREE.MathUtils.lerp(rHandPitch, 0.0, swingW);
        rHandYaw = THREE.MathUtils.lerp(rHandYaw, 0.74, swingW);
        rHandRoll = THREE.MathUtils.lerp(rHandRoll, -0.14, swingW);
        rPoleX = THREE.MathUtils.lerp(rPoleX, -0.94, swingW);
        rPoleY = THREE.MathUtils.lerp(rPoleY, 0.18, swingW);
        rPoleZ = THREE.MathUtils.lerp(rPoleZ, -0.22, swingW);

        lx = THREE.MathUtils.lerp(lx, 0.098, swingW);
        ly = THREE.MathUtils.lerp(ly, 0.182, swingW);
        lz = THREE.MathUtils.lerp(lz, 0.19, swingW);
      } else if (punchType === 'LEFT_HOOK') {
        leftStriking = true;
        const { load, drive } = strikeCurve(activeStrikeP, 0.12, 0.33, 0.43, 0.92);
        activeLoad = load;
        activeDrive = drive;
        const arcFlare = Math.sin(THREE.MathUtils.clamp((activeStrikeP - 0.12) / 0.21, 0, 1) * Math.PI);
        const swingW = Math.max(load * 0.4, drive);
        const hitL = hasLockCoords ? THREE.MathUtils.clamp(tgtL - 0.02, -0.20, 0.12) : -0.07;
        const hitU = hasLockCoords ? THREE.MathUtils.clamp(tgtU, -0.72, 0.20) : 0.12;
        const hitF = hasLockCoords ? THREE.MathUtils.clamp(tgtF, 0.34, lShF + 0.47) : lShF + 0.42;

        lx = THREE.MathUtils.lerp(lx, 0.21, load);
        lx = THREE.MathUtils.lerp(lx, hitL, drive) + arcFlare * 0.21;
        ly = THREE.MathUtils.lerp(ly, hitU, swingW) + arcFlare * 0.02;
        lz = THREE.MathUtils.lerp(lz, 0.19, load);
        lz = THREE.MathUtils.lerp(lz, hitF, drive);
        lHandPitch = THREE.MathUtils.lerp(lHandPitch, 0.0, swingW);
        lHandYaw = THREE.MathUtils.lerp(lHandYaw, -0.74, swingW);
        lHandRoll = THREE.MathUtils.lerp(lHandRoll, 0.14, swingW);
        lPoleX = THREE.MathUtils.lerp(lPoleX, 0.94, swingW);
        lPoleY = THREE.MathUtils.lerp(lPoleY, 0.18, swingW);
        lPoleZ = THREE.MathUtils.lerp(lPoleZ, -0.22, swingW);

        rx = THREE.MathUtils.lerp(rx, -0.095, swingW);
        ry = THREE.MathUtils.lerp(ry, 0.175, swingW);
        rz = THREE.MathUtils.lerp(rz, 0.185, swingW);
      } else if (punchType === 'RIGHT_BODY_HOOK') {
        rightStriking = true;
        const { load, drive } = strikeCurve(activeStrikeP, 0.12, 0.31, 0.41, 0.91);
        activeLoad = load;
        activeDrive = drive;
        const arcFlare = Math.sin(THREE.MathUtils.clamp((activeStrikeP - 0.12) / 0.19, 0, 1) * Math.PI);
        const swingW = Math.max(load * 0.4, drive);
        const hitL = hasLockCoords ? THREE.MathUtils.clamp(tgtL - 0.04, -0.14, 0.18) : 0.04;
        const hitU = hasLockCoords ? THREE.MathUtils.clamp(tgtU, -0.28, -0.04) : -0.14;
        const hitF = hasLockCoords ? THREE.MathUtils.clamp(tgtF, 0.34, rShF + 0.44) : rShF + 0.40;

        rx = THREE.MathUtils.lerp(rx, -0.20, load);
        rx = THREE.MathUtils.lerp(rx, hitL, drive) - arcFlare * 0.19;
        ry = THREE.MathUtils.lerp(ry, -0.10, load);
        ry = THREE.MathUtils.lerp(ry, hitU, drive) - arcFlare * 0.04;
        rz = THREE.MathUtils.lerp(rz, 0.17, load);
        rz = THREE.MathUtils.lerp(rz, hitF, drive);

        rHandPitch = THREE.MathUtils.lerp(rHandPitch, -0.12, swingW);
        rHandYaw = THREE.MathUtils.lerp(rHandYaw, 0.78, swingW);
        rHandRoll = THREE.MathUtils.lerp(rHandRoll, -0.16, swingW);
        rPoleX = THREE.MathUtils.lerp(rPoleX, -0.84, swingW);
        rPoleY = THREE.MathUtils.lerp(rPoleY, -0.44, swingW);
        rPoleZ = THREE.MathUtils.lerp(rPoleZ, -0.28, swingW);

        lx = THREE.MathUtils.lerp(lx, 0.098, swingW);
        ly = THREE.MathUtils.lerp(ly, 0.184, swingW);
        lz = THREE.MathUtils.lerp(lz, 0.195, swingW);
      } else if (punchType === 'LEFT_BODY_HOOK') {
        leftStriking = true;
        const { load, drive } = strikeCurve(activeStrikeP, 0.12, 0.31, 0.41, 0.91);
        activeLoad = load;
        activeDrive = drive;
        const arcFlare = Math.sin(THREE.MathUtils.clamp((activeStrikeP - 0.12) / 0.19, 0, 1) * Math.PI);
        const swingW = Math.max(load * 0.4, drive);
        const hitL = hasLockCoords ? THREE.MathUtils.clamp(tgtL + 0.04, -0.18, 0.14) : -0.04;
        const hitU = hasLockCoords ? THREE.MathUtils.clamp(tgtU, -0.28, -0.04) : -0.14;
        const hitF = hasLockCoords ? THREE.MathUtils.clamp(tgtF, 0.34, lShF + 0.42) : lShF + 0.38;

        lx = THREE.MathUtils.lerp(lx, 0.20, load);
        lx = THREE.MathUtils.lerp(lx, hitL, drive) + arcFlare * 0.19;
        ly = THREE.MathUtils.lerp(ly, -0.10, load);
        ly = THREE.MathUtils.lerp(ly, hitU, drive) - arcFlare * 0.04;
        lz = THREE.MathUtils.lerp(lz, 0.18, load);
        lz = THREE.MathUtils.lerp(lz, hitF, drive);

        lHandPitch = THREE.MathUtils.lerp(lHandPitch, -0.12, swingW);
        lHandYaw = THREE.MathUtils.lerp(lHandYaw, -0.78, swingW);
        lHandRoll = THREE.MathUtils.lerp(lHandRoll, 0.16, swingW);
        lPoleX = THREE.MathUtils.lerp(lPoleX, 0.84, swingW);
        lPoleY = THREE.MathUtils.lerp(lPoleY, -0.44, swingW);
        lPoleZ = THREE.MathUtils.lerp(lPoleZ, -0.28, swingW);

        rx = THREE.MathUtils.lerp(rx, -0.095, swingW);
        ry = THREE.MathUtils.lerp(ry, 0.178, swingW);
        rz = THREE.MathUtils.lerp(rz, 0.185, swingW);
      } else if (punchType === 'RIGHT_BODY_CROSS') {
        rightStriking = true;
        isStraightStrike = true;
        const { load, drive } = strikeCurve(activeStrikeP, 0.08, 0.28, 0.38, 0.90);
        activeLoad = load;
        activeDrive = drive;
        const dropW = Math.max(load * 0.5, drive);
        const bodyU = hasLockCoords ? THREE.MathUtils.clamp(tgtU, -0.34, -0.06) : -0.18;
        const bodyL = hasLockCoords ? THREE.MathUtils.clamp(tgtL, -0.18, 0.16) : 0.0;
        const bodyF = hasLockCoords ? THREE.MathUtils.clamp(tgtF, 0.36, rShF + 0.54) : rShF + 0.52;
        const dx = bodyL - rShL;
        const dy = bodyU - rShU;
        const dz = bodyF - rShF;
        const rawDist = Math.hypot(dx, dy, dz) || 1;
        const useDist = THREE.MathUtils.clamp(rawDist, 0.42, 0.536);
        const sc = useDist / rawDist;
        const hitL = rShL + dx * sc;
        const hitU = rShU + dy * sc;
        const hitF = rShF + dz * sc;

        rx = THREE.MathUtils.lerp(rx, -0.11, load);
        rx = THREE.MathUtils.lerp(rx, hitL, drive);
        ry = THREE.MathUtils.lerp(ry, -0.02, load);
        ry = THREE.MathUtils.lerp(ry, hitU, drive);
        rz = THREE.MathUtils.lerp(rz, 0.14, load);
        rz = THREE.MathUtils.lerp(rz, hitF, drive);
        rHandPitch = THREE.MathUtils.lerp(rHandPitch, -0.08, dropW);
        rHandYaw = THREE.MathUtils.lerp(rHandYaw, 1.32, drive);
        rHandRoll = THREE.MathUtils.lerp(rHandRoll, 0.0, drive);
        rPoleX = THREE.MathUtils.lerp(rPoleX, -0.18, drive);
        rPoleY = THREE.MathUtils.lerp(rPoleY, -0.38, drive);
        rPoleZ = THREE.MathUtils.lerp(rPoleZ, -0.90, drive);

        lx = THREE.MathUtils.lerp(lx, 0.098, dropW);
        ly = THREE.MathUtils.lerp(ly, 0.204, dropW);
        lz = THREE.MathUtils.lerp(lz, 0.205, dropW);
      } else if (punchType === 'LEFT_SHOVEL_HOOK') {
        leftStriking = true;
        const { load, drive } = strikeCurve(activeStrikeP, 0.11, 0.30, 0.40, 0.91);
        activeLoad = load;
        activeDrive = drive;
        const scoopArc = Math.sin(THREE.MathUtils.clamp((activeStrikeP - 0.11) / 0.19, 0, 1) * Math.PI);
        const swingW = Math.max(load * 0.4, drive);
        const hitL = hasLockCoords ? THREE.MathUtils.clamp(tgtL + 0.02, -0.18, 0.14) : -0.03;
        const hitU = hasLockCoords ? THREE.MathUtils.clamp(tgtU, -0.24, 0.04) : -0.08;
        const hitF = hasLockCoords ? THREE.MathUtils.clamp(tgtF, 0.34, lShF + 0.44) : lShF + 0.40;

        lx = THREE.MathUtils.lerp(lx, 0.19, load);
        lx = THREE.MathUtils.lerp(lx, hitL, drive) + scoopArc * 0.14;
        ly = THREE.MathUtils.lerp(ly, -0.14, load);
        ly = THREE.MathUtils.lerp(ly, hitU, drive) - scoopArc * 0.08;
        lz = THREE.MathUtils.lerp(lz, 0.17, load);
        lz = THREE.MathUtils.lerp(lz, hitF, drive);

        lHandPitch = THREE.MathUtils.lerp(lHandPitch, -0.08, swingW);
        lHandYaw = THREE.MathUtils.lerp(lHandYaw, -0.45, swingW);
        lHandRoll = THREE.MathUtils.lerp(lHandRoll, 0.28, swingW);
        lPoleX = THREE.MathUtils.lerp(lPoleX, 0.68, swingW);
        lPoleY = THREE.MathUtils.lerp(lPoleY, -0.68, swingW);
        lPoleZ = THREE.MathUtils.lerp(lPoleZ, -0.24, swingW);

        rx = THREE.MathUtils.lerp(rx, -0.095, swingW);
        ry = THREE.MathUtils.lerp(ry, 0.184, swingW);
        rz = THREE.MathUtils.lerp(rz, 0.19, swingW);
      } else if (punchType === 'RIGHT_ELBOW') {
        rightStriking = true;
        const { load, drive } = strikeCurve(activeStrikeP, 0.10, 0.29, 0.39, 0.91);
        activeLoad = load;
        activeDrive = drive;
        const strikeW = Math.max(load * 0.35, drive);
        rx = THREE.MathUtils.lerp(rx, -0.18, load);
        rx = THREE.MathUtils.lerp(rx, 0.12, drive);
        ry = THREE.MathUtils.lerp(ry, hasLockCoords ? THREE.MathUtils.clamp(tgtU * 0.55, 0.02, 0.16) : 0.08, strikeW);
        rz = THREE.MathUtils.lerp(rz, 0.15, load);
        rz = THREE.MathUtils.lerp(rz, 0.20, drive);
        rHandPitch = THREE.MathUtils.lerp(rHandPitch, -0.18, strikeW);
        rHandYaw = THREE.MathUtils.lerp(rHandYaw, 0.45, strikeW);
        rPoleX = THREE.MathUtils.lerp(rPoleX, -0.86, load);
        rPoleY = THREE.MathUtils.lerp(rPoleY, 0.16, load);
        rPoleZ = THREE.MathUtils.lerp(rPoleZ, 0.46, load);
        rPoleX = THREE.MathUtils.lerp(rPoleX, hasLockCoords ? THREE.MathUtils.clamp(tgtL + 0.15, -0.25, 0.45) : 0.20, drive);
        rPoleY = THREE.MathUtils.lerp(rPoleY, hasLockCoords ? THREE.MathUtils.clamp(tgtU, -0.1, 0.35) : 0.16, drive);
        rPoleZ = THREE.MathUtils.lerp(rPoleZ, 0.97, drive);

        lx = THREE.MathUtils.lerp(lx, 0.098, strikeW);
        ly = THREE.MathUtils.lerp(ly, 0.18, strikeW);
        lz = THREE.MathUtils.lerp(lz, 0.19, strikeW);
      } else if (punchType === 'LEFT_ELBOW') {
        leftStriking = true;
        const { load, drive } = strikeCurve(activeStrikeP, 0.10, 0.29, 0.39, 0.91);
        activeLoad = load;
        activeDrive = drive;
        const strikeW = Math.max(load * 0.35, drive);
        lx = THREE.MathUtils.lerp(lx, 0.19, load);
        lx = THREE.MathUtils.lerp(lx, -0.11, drive);
        ly = THREE.MathUtils.lerp(ly, hasLockCoords ? THREE.MathUtils.clamp(tgtU * 0.55, 0.02, 0.16) : 0.08, strikeW);
        lz = THREE.MathUtils.lerp(lz, 0.16, load);
        lz = THREE.MathUtils.lerp(lz, 0.20, drive);
        lHandPitch = THREE.MathUtils.lerp(lHandPitch, -0.18, strikeW);
        lHandYaw = THREE.MathUtils.lerp(lHandYaw, -0.45, strikeW);
        lPoleX = THREE.MathUtils.lerp(lPoleX, 0.86, load);
        lPoleY = THREE.MathUtils.lerp(lPoleY, 0.16, load);
        lPoleZ = THREE.MathUtils.lerp(lPoleZ, 0.46, load);
        lPoleX = THREE.MathUtils.lerp(lPoleX, hasLockCoords ? THREE.MathUtils.clamp(tgtL - 0.15, -0.45, 0.25) : -0.20, drive);
        lPoleY = THREE.MathUtils.lerp(lPoleY, hasLockCoords ? THREE.MathUtils.clamp(tgtU, -0.1, 0.35) : 0.18, drive);
        lPoleZ = THREE.MathUtils.lerp(lPoleZ, 0.96, drive);

        rx = THREE.MathUtils.lerp(rx, -0.095, strikeW);
        ry = THREE.MathUtils.lerp(ry, 0.175, strikeW);
        rz = THREE.MathUtils.lerp(rz, 0.185, strikeW);
      } else if (punchType === 'FRONT_PUSH_KICK') {
        const { load, drive } = strikeCurve(activeStrikeP, 0.14, 0.34, 0.46, 0.92);
        activeLoad = load;
        activeDrive = drive;
        const w = Math.max(load * 0.45, drive);
        rx = THREE.MathUtils.lerp(rx, -0.26, drive);
        ry = THREE.MathUtils.lerp(ry, -0.06, drive);
        rz = THREE.MathUtils.lerp(rz, -0.06, drive);
        rPoleX = THREE.MathUtils.lerp(rPoleX, -0.58, drive);
        rPoleY = THREE.MathUtils.lerp(rPoleY, -0.42, drive);
        lx = THREE.MathUtils.lerp(lx, 0.08, w);
        ly = THREE.MathUtils.lerp(ly, 0.22, w);
        lz = THREE.MathUtils.lerp(lz, 0.24, w);
      } else if (punchType === 'ROUNDHOUSE_KICK' || punchType === 'LOW_LEG_KICK') {
        const { load, drive } = strikeCurve(activeStrikeP, 0.14, 0.35, 0.46, 0.92);
        activeLoad = load;
        activeDrive = drive;
        const w = Math.max(load * 0.45, drive);
        rx = THREE.MathUtils.lerp(rx, -0.34, drive);
        ry = THREE.MathUtils.lerp(ry, -0.18, drive);
        rz = THREE.MathUtils.lerp(rz, -0.06, drive);
        rPoleX = THREE.MathUtils.lerp(rPoleX, -0.78, drive);
        rPoleY = THREE.MathUtils.lerp(rPoleY, -0.62, drive);
        lx = THREE.MathUtils.lerp(lx, 0.06, w);
        ly = THREE.MathUtils.lerp(ly, 0.23, w);
        lz = THREE.MathUtils.lerp(lz, 0.23, w);
      } else {
        // CLINCH_KNEE: Thai plum clinch reach forward pulling neck/collar into rising knee
        const { load, drive } = strikeCurve(activeStrikeP, 0.11, 0.30, 0.42, 0.90);
        activeLoad = load;
        activeDrive = drive;
        const w = Math.max(load * 0.55, drive);
        const reachZ = THREE.MathUtils.lerp(0.28, 0.48, load) - drive * 0.16;
        const reachY = THREE.MathUtils.lerp(0.20, 0.24, load) - drive * 0.20;
        lx = THREE.MathUtils.lerp(lx, 0.08, w);
        ly = THREE.MathUtils.lerp(ly, reachY, w);
        lz = THREE.MathUtils.lerp(lz, reachZ, w);
        rx = THREE.MathUtils.lerp(rx, -0.08, w);
        ry = THREE.MathUtils.lerp(ry, reachY, w);
        rz = THREE.MathUtils.lerp(rz, reachZ, w);
        lHandPitch = THREE.MathUtils.lerp(lHandPitch, -0.40, w);
        rHandPitch = THREE.MathUtils.lerp(rHandPitch, -0.40, w);
      }
    }

    // Active-Ragdoll 2nd-Order Spring-Damper Arm Integration (character-anchor frame)
    _combatStrikeDesL.set(lx, ly, lz);
    _combatStrikeDesR.set(rx, ry, rz);

    if (!anim.armSpringInit) {
      anim.lArmSpringPos.copy(_combatStrikeDesL);
      anim.lArmSpringVel.set(0, 0, 0);
      anim.rArmSpringPos.copy(_combatStrikeDesR);
      anim.rArmSpringVel.set(0, 0, 0);
      anim.armSpringInit = true;
    }

    if (!anim.combatVelInit) {
      anim.combatPrevVelX = velX;
      anim.combatPrevVelZ = velZ;
      anim.combatVelInit = true;
    }
    const safeCombatDt = Math.max(0.004, dt);
    const accelX = THREE.MathUtils.clamp((velX - anim.combatPrevVelX) / safeCombatDt, -24, 24);
    const accelZ = THREE.MathUtils.clamp((velZ - anim.combatPrevVelZ) / safeCombatDt, -24, 24);
    anim.combatPrevVelX = velX;
    anim.combatPrevVelZ = velZ;

    // Attenuate inertial lag on the active striking fist so punches stay locked on trajectory
    const accelLocalL = accelX * _combatLeft.x + accelZ * _combatLeft.z;
    const accelLocalF = accelX * _combatFwd.x + accelZ * _combatFwd.z;
    const inertL = -accelLocalL * 0.065 - yawRate * 0.04;
    const inertF = -accelLocalF * 0.075;
    const inertU = -Math.min(Math.max(verticalSpeed, -4), 4) * 0.035;
    const lInertScale = leftStriking ? 0.18 : 1.0;
    const rInertScale = rightStriking ? 0.18 : 1.0;

    anim.lArmSpringVel.x += inertL * lInertScale * dt * 12;
    anim.lArmSpringVel.y += inertU * lInertScale * dt * 12;
    anim.lArmSpringVel.z += inertF * lInertScale * dt * 12;
    anim.rArmSpringVel.x += inertL * rInertScale * dt * 12;
    anim.rArmSpringVel.y += inertU * rInertScale * dt * 12;
    anim.rArmSpringVel.z += inertF * rInertScale * dt * 12;

    // Punch launch impulse on strike initiation
    if (hasActiveStrike && combatStrikeId > 0 && combatStrikeId !== anim.lastCombatStrikeId) {
      anim.lastCombatStrikeId = combatStrikeId;
      if (rightStriking) {
        anim.rArmSpringVel.z += 1.55;
        if (punchType === 'RIGHT_UPPERCUT') anim.rArmSpringVel.y -= 1.05;
        if (punchType === 'RIGHT_BODY_HOOK') {
          anim.rArmSpringVel.x -= 0.65;
          anim.rArmSpringVel.y -= 0.75;
        }
        if (punchType === 'RIGHT_BODY_CROSS') {
          anim.rArmSpringVel.y -= 0.85;
        }
        if (punchType === 'RIGHT_OVERHAND') {
          anim.rArmSpringVel.x -= 0.75;
          anim.rArmSpringVel.y += 1.15;
        }
      } else if (leftStriking) {
        anim.lArmSpringVel.z += 1.45;
        if (punchType === 'LEFT_UPPERCUT') anim.lArmSpringVel.y -= 0.95;
        if (punchType === 'LEFT_BODY_HOOK') {
          anim.lArmSpringVel.x += 0.65;
          anim.lArmSpringVel.y -= 0.75;
        }
        if (punchType === 'LEFT_SHOVEL_HOOK') {
          anim.lArmSpringVel.x += 0.55;
          anim.lArmSpringVel.y -= 0.85;
        }
        if (punchType === 'LEFT_OVERHAND') {
          anim.lArmSpringVel.x += 0.75;
          anim.lArmSpringVel.y += 1.05;
        }
      }
    }

    // Physical impact recoil impulse when fist connects with dummy/door (skip arm flinch on kicks)
    if (combatImpactSeq > 0 && combatImpactSeq !== anim.lastCombatImpactSeq) {
      anim.lastCombatImpactSeq = combatImpactSeq;
      if (!isLegStrike) {
        const impStr = THREE.MathUtils.clamp(combatImpactStrength || 1, 0.35, 2.0);
        let recL = 0;
        let recU = 0.24 * impStr;
        let recF = -1.65 * impStr;
        if (combatImpactDirWorld) {
          recL = -combatImpactDirWorld.dot(_combatLeft) * 1.25 * impStr;
          recU = (-combatImpactDirWorld.y * 1.1 + 0.18) * impStr;
          recF = -Math.max(0.45, combatImpactDirWorld.dot(_combatFwd)) * 1.75 * impStr;
        }
        if (combatImpactSide === 1) {
          anim.lArmSpringVel.x += recL;
          anim.lArmSpringVel.y += recU;
          anim.lArmSpringVel.z += recF;
        } else {
          anim.rArmSpringVel.x += recL;
          anim.rArmSpringVel.y += recU;
          anim.rArmSpringVel.z += recF;
        }
        anim.combatTorsoPitchVel -= 1.35 * impStr;
        anim.combatTorsoYawVel -= combatImpactSide * 1.55 * impStr;
      }
    }

    const kGuard = 280;
    const cGuard = 26;
    const kStrike = activeDrive > 0.15 ? 780 : activeLoad > 0.1 ? 420 : 340;
    const cStrike = activeDrive > 0.15 ? 39 : 29;

    const kL = leftStriking ? kStrike : kGuard;
    const cL = leftStriking ? cStrike : cGuard;
    const kR = rightStriking ? kStrike : kGuard;
    const cR = rightStriking ? cStrike : cGuard;

    // 2 substeps for stiff, crisp, oscillation-safe 2nd-order arm springs
    const springSteps = 2;
    const subSpringDt = Math.min(0.025, dt) / springSteps;
    for (let s = 0; s < springSteps; s++) {
      const lAccX = kL * (_combatStrikeDesL.x - anim.lArmSpringPos.x) - cL * anim.lArmSpringVel.x;
      const lAccY = kL * (_combatStrikeDesL.y - anim.lArmSpringPos.y) - cL * anim.lArmSpringVel.y;
      const lAccZ = kL * (_combatStrikeDesL.z - anim.lArmSpringPos.z) - cL * anim.lArmSpringVel.z;
      anim.lArmSpringVel.x += lAccX * subSpringDt;
      anim.lArmSpringVel.y += lAccY * subSpringDt;
      anim.lArmSpringVel.z += lAccZ * subSpringDt;
      anim.lArmSpringPos.x += anim.lArmSpringVel.x * subSpringDt;
      anim.lArmSpringPos.y += anim.lArmSpringVel.y * subSpringDt;
      anim.lArmSpringPos.z += anim.lArmSpringVel.z * subSpringDt;

      const rAccX = kR * (_combatStrikeDesR.x - anim.rArmSpringPos.x) - cR * anim.rArmSpringVel.x;
      const rAccY = kR * (_combatStrikeDesR.y - anim.rArmSpringPos.y) - cR * anim.rArmSpringVel.y;
      const rAccZ = kR * (_combatStrikeDesR.z - anim.rArmSpringPos.z) - cR * anim.rArmSpringVel.z;
      anim.rArmSpringVel.x += rAccX * subSpringDt;
      anim.rArmSpringVel.y += rAccY * subSpringDt;
      anim.rArmSpringVel.z += rAccZ * subSpringDt;
      anim.rArmSpringPos.x += anim.rArmSpringVel.x * subSpringDt;
      anim.rArmSpringPos.y += anim.rArmSpringVel.y * subSpringDt;
      anim.rArmSpringPos.z += anim.rArmSpringVel.z * subSpringDt;
    }

    // Clamp max spring excursion cleanly around desired pose
    anim.lArmSpringPos.x = THREE.MathUtils.clamp(anim.lArmSpringPos.x, _combatStrikeDesL.x - 0.20, _combatStrikeDesL.x + 0.20);
    anim.lArmSpringPos.y = THREE.MathUtils.clamp(anim.lArmSpringPos.y, _combatStrikeDesL.y - 0.20, _combatStrikeDesL.y + 0.20);
    anim.lArmSpringPos.z = THREE.MathUtils.clamp(anim.lArmSpringPos.z, _combatStrikeDesL.z - 0.24, _combatStrikeDesL.z + 0.18);

    anim.rArmSpringPos.x = THREE.MathUtils.clamp(anim.rArmSpringPos.x, _combatStrikeDesR.x - 0.20, _combatStrikeDesR.x + 0.20);
    anim.rArmSpringPos.y = THREE.MathUtils.clamp(anim.rArmSpringPos.y, _combatStrikeDesR.y - 0.20, _combatStrikeDesR.y + 0.20);
    anim.rArmSpringPos.z = THREE.MathUtils.clamp(anim.rArmSpringPos.z, _combatStrikeDesR.z - 0.24, _combatStrikeDesR.z + 0.18);

    _lhTargetWorld
      .copy(_combatAnchorWorld)
      .addScaledVector(_combatLeft, anim.lArmSpringPos.x)
      .addScaledVector(_combatFwd, anim.lArmSpringPos.z);
    _lhTargetWorld.y += anim.lArmSpringPos.y;

    _rhTargetWorld
      .copy(_combatAnchorWorld)
      .addScaledVector(_combatLeft, anim.rArmSpringPos.x)
      .addScaledVector(_combatFwd, anim.rArmSpringPos.z);
    _rhTargetWorld.y += anim.rArmSpringPos.y;

    _combatPoleL
      .set(0, lPoleY, 0)
      .addScaledVector(_combatLeft, lPoleX)
      .addScaledVector(_combatFwd, lPoleZ)
      .applyQuaternion(_chestInvQ)
      .normalize();

    _combatPoleR
      .set(0, rPoleY, 0)
      .addScaledVector(_combatLeft, rPoleX)
      .addScaledVector(_combatFwd, rPoleZ)
      .applyQuaternion(_chestInvQ)
      .normalize();

    const lReachMargin = isStraightStrike && leftStriking ? 0.008 : 0.018;
    const rReachMargin = isStraightStrike && rightStriking ? 0.008 : 0.018;

    applyTwoBoneArmIK(
      joints.chest,
      joints.leftShoulder,
      joints.leftElbow,
      joints.leftHand,
      _lhTargetWorld,
      1,
      guardW,
      lHandPitch,
      _combatPoleL,
      lHandYaw,
      lHandRoll,
      lReachMargin
    );
    applyTwoBoneArmIK(
      joints.chest,
      joints.rightShoulder,
      joints.rightElbow,
      joints.rightHand,
      _rhTargetWorld,
      -1,
      guardW,
      rHandPitch,
      _combatPoleR,
      rHandYaw,
      rHandRoll,
      rReachMargin
    );
  }
  if (!canReachDoor || anim.doorReachWeight <= 0.005) {
    anim.doorHandInit = false;
    if (!canReachDoor) anim.doorReachWeight = 0;
  }

  // 3b) Post-FK ragdoll & parkour-roll real surface contact solver (prevents underground clipping)
  if (state === 'RAGDOLL_FALL' || (state === 'LAND_HARD' && footIkMode === 'NONE')) {
    joints.root.updateMatrixWorld(true);
    let maxPenetration = -Infinity;
    const floorRefY = sampleSurfaceHeight
      ? sampleSurfaceHeight(joints.root.position.x, joints.root.position.z, physicsWorldY + 0.35)
      : physicsWorldY;
    const checkPart = (obj: THREE.Object3D, pad: number) => {
      obj.getWorldPosition(_lTargetWorld);
      let surfY = floorRefY;
      if (sampleSurfaceHeight) {
        const s = sampleSurfaceHeight(_lTargetWorld.x, _lTargetWorld.z, physicsWorldY + 0.35);
        if (Math.abs(s - floorRefY) <= 0.45) surfY = s;
      }
      const pen = surfY - (_lTargetWorld.y - pad);
      if (pen > maxPenetration) maxPenetration = pen;
    };
    checkPart(joints.head, 0.105);
    checkPart(joints.chest, 0.11);
    checkPart(joints.pelvis, 0.095);
    checkPart(joints.leftShoulder, 0.07);
    checkPart(joints.rightShoulder, 0.07);
    checkPart(joints.leftElbow, 0.055);
    checkPart(joints.rightElbow, 0.055);
    checkPart(joints.leftHand, 0.042);
    checkPart(joints.rightHand, 0.042);
    checkPart(joints.leftKnee, 0.065);
    checkPart(joints.rightKnee, 0.065);
    checkPart(joints.leftFoot, 0.052);
    checkPart(joints.rightFoot, 0.052);

    const forceGroundSnap =
      state === 'RAGDOLL_FALL' &&
      ragdollOnGround &&
      ragdollRecoverTime / Math.max(0.5, ragdollRecoverDuration) < 0.44;
    if (maxPenetration > 0 || forceGroundSnap) {
      joints.rollPivot.position.y += maxPenetration;
      joints.root.updateMatrixWorld(true);
    }
  }

  // 4) Real-Time Spring-Damper Duffel Bag + Crossbody Strap Physics (restrained at side D-rings, bounces vertically)
  if (updateDuffelPhysics) {
    joints.chest.updateMatrixWorld(true);
    joints.chest.getWorldQuaternion(_chestWorldQ);
    joints.chest.getWorldPosition(_chestWorldPos);
    _chestInvQ.copy(_chestWorldQ).invert();

    if (!anim.bagInit) {
      anim.prevVelX = velX;
      anim.prevVelY = verticalSpeed;
      anim.prevVelZ = velZ;
      anim.bagPrevChestY = _chestWorldPos.y;
      anim.bagInit = true;
    }

    const safeDt = Math.max(0.004, dt);
    const rawAccX = THREE.MathUtils.clamp((velX - anim.prevVelX) / safeDt, -26, 26);
    const rawAccY = THREE.MathUtils.clamp((verticalSpeed - anim.prevVelY) / safeDt, -28, 28);
    const rawAccZ = THREE.MathUtils.clamp((velZ - anim.prevVelZ) / safeDt, -26, 26);
    const chestBounceVel = THREE.MathUtils.clamp(
      (_chestWorldPos.y - anim.bagPrevChestY) / safeDt - verticalSpeed,
      -4,
      4
    );

    anim.prevVelX = velX;
    anim.prevVelY = verticalSpeed;
    anim.prevVelZ = velZ;
    anim.bagPrevChestY = _chestWorldPos.y;

    _bagGravLocal.set(0, -1, 0).applyQuaternion(_chestInvQ);
    _bagVelLocal.set(velX, verticalSpeed, velZ).applyQuaternion(_chestInvQ);
    _bagAccLocal.set(rawAccX, rawAccY, rawAccZ).applyQuaternion(_chestInvQ);

    const gaitFreq = Math.sin(anim.gaitPhase * 2);
    const gaitSwing = Math.sin(anim.gaitPhase);
    const moveFactor = THREE.MathUtils.clamp(Math.hypot(velX, velZ) / 6.2, 0, 1.15);
    const climbSwayBoost =
      state === 'CLIMB' || state === 'CLIMB_VAULT' ? Math.sin(anim.climbProgress * Math.PI) : 0;
    const mirSway = anim.climbMirror;

    const leanOut = Math.max(0, -_bagGravLocal.z);
    const sideGrav = _bagGravLocal.x;
    const airLift = state === 'JUMP' || state === 'FALL' ? 0.08 : 0;

    // Strap connects at BOTH side D-rings: roll & yaw stay tight, while Y bounces up/down and pitch tilts mildly
    const tgtPitch = THREE.MathUtils.clamp(
      _bagVelLocal.z * 0.038 +
        _bagAccLocal.z * 0.014 +
        leanOut * 0.24 -
        THREE.MathUtils.clamp(_bagVelLocal.y, -9, 6) * 0.03 +
        gaitFreq * 0.052 * moveFactor +
        climbSwayBoost * 0.11 +
        airLift,
      -0.22,
      0.36
    );
    const tgtRoll = THREE.MathUtils.clamp(
      -anim.turnLean * 0.1 -
        yawRate * 0.01 -
        _bagAccLocal.x * 0.01 +
        sideGrav * 0.16 -
        gaitSwing * 0.036 * moveFactor +
        climbSwayBoost * mirSway * 0.07,
      -0.15,
      0.15
    );
    const tgtYaw = THREE.MathUtils.clamp(
      anim.turnLean * 0.09 +
        yawRate * 0.012 -
        _bagVelLocal.x * 0.02 +
        sideGrav * 0.08 +
        gaitSwing * 0.032 * moveFactor -
        climbSwayBoost * mirSway * 0.06,
      -0.11,
      0.11
    );
    const tgtY = THREE.MathUtils.clamp(
      -_bagAccLocal.y * 0.0056 -
        chestBounceVel * 0.026 -
        THREE.MathUtils.clamp(_bagVelLocal.y, -11, 7) * 0.0085 +
        leanOut * -0.025 +
        Math.abs(gaitFreq) * 0.018 * moveFactor,
      -0.092,
      0.086
    );
    const tgtX = THREE.MathUtils.clamp(
      -anim.turnLean * 0.022 -
        yawRate * 0.0028 -
        _bagVelLocal.x * 0.006 +
        sideGrav * 0.03 +
        gaitSwing * 0.012 * moveFactor,
      -0.048,
      0.048
    );
    const tgtZ = THREE.MathUtils.clamp(
      -_bagVelLocal.z * 0.006 -
        _bagAccLocal.z * 0.002 -
        leanOut * 0.036 -
        Math.abs(gaitFreq) * 0.012 * moveFactor -
        airLift * 0.16,
      -0.092,
      0.008
    );

    const kPitch = 58;
    const cPitch = 6.6;
    const kTilt = 96;
    const cTilt = 11.4;
    const kPos = 48;
    const cPos = 5.6;

    const stepSpring = (val: number, vel: number, tgt: number, k: number, c: number): [number, number] => {
      const acc = k * (tgt - val) - c * vel;
      const nVel = vel + acc * dt;
      return [val + nVel * dt, nVel];
    };

    [anim.bagPitch, anim.bagPitchVel] = stepSpring(anim.bagPitch, anim.bagPitchVel, tgtPitch, kPitch, cPitch);
    [anim.bagRoll, anim.bagRollVel] = stepSpring(anim.bagRoll, anim.bagRollVel, tgtRoll, kTilt, cTilt);
    [anim.bagYaw, anim.bagYawVel] = stepSpring(anim.bagYaw, anim.bagYawVel, tgtYaw, kTilt, cTilt);
    [anim.bagY, anim.bagYVel] = stepSpring(anim.bagY, anim.bagYVel, tgtY, kPos, cPos);
    [anim.bagX, anim.bagXVel] = stepSpring(anim.bagX, anim.bagXVel, tgtX, kPos, cPos);
    [anim.bagZ, anim.bagZVel] = stepSpring(anim.bagZ, anim.bagZVel, tgtZ, kPos, cPos);

    updateDuffelPhysics(
      anim.bagPitch,
      anim.bagRoll,
      anim.bagYaw,
      anim.bagY,
      anim.bagX,
      anim.bagZ
    );
  }
}
