import * as THREE from 'three';
import { PlayerJoints } from '../playerModel';
import {
  HitBodyPart,
  HitBodyPartPoints,
  PunchStrikeType,
  SwingingDoor,
  WorldBoxCollider,
} from '../types';
import { HUMANOID_BONE_SPEC } from './spec';

const DUMMY_THIGH_LEN = 0.415;
const DUMMY_SHIN_LEN = 0.395;
const DUMMY_FOOT_SOLE_HEIGHT = 0.075;

function normalizeAngleRad(a: number): number {
  while (a > Math.PI) a -= Math.PI * 2;
  while (a < -Math.PI) a += Math.PI * 2;
  return a;
}

function shortestAngleDiffRad(from: number, to: number): number {
  return normalizeAngleRad(to - from);
}

interface DummyFootState {
  worldX: number;
  worldZ: number;
  worldYaw: number;
  stepping: boolean;
  stepT: number;
  stepDuration: number;
  startX: number;
  startZ: number;
  startYaw: number;
  goalX: number;
  goalZ: number;
  goalYaw: number;
  arcHeight: number;
  surfaceY: number;
  liftY: number;
  pitch: number;
}

/**
 * Procedural boxing guard, 2-bone Foot IK balance stepping, multi-step stagger & hit-reaction animator for the human dummy.
 * Combines full-body directional rock, reactive yaw turns & ground-pinned Foot IK steps with localized limb shocks
 * (head whip, sternum rock, gut crunch, struck arm flare, struck leg knee-buckle) and trip detection.
 */
export class HumanDummyBoxingStance {
  private readonly joints: PlayerJoints;
  private homeX: number;
  private baseY: number;
  private homeZ: number;
  private yaw: number;
  private readonly colliders: WorldBoxCollider[];
  private readonly doors: SwingingDoor[];
  private readonly sampleGround: (x: number, z: number, refY: number) => number;

  private clock = 0;

  // Full-body directional rock (world impulse projected to local Fwd/Left)
  private tiltFwd = 0;
  private tiltFwdVel = 0;
  private tiltLeft = 0;
  private tiltLeftVel = 0;

  // Grounded knockback stagger step offset + persistent back-up velocity in world X/Z
  private staggerX = 0;
  private staggerZ = 0;
  private staggerVelX = 0;
  private staggerVelZ = 0;
  private backStepVelX = 0;
  private backStepVelZ = 0;
  private yawOffset = 0;
  private yawOffsetVel = 0;
  private staggerHoldTimer = 0;
  private stumbleCycle = 0;
  private stumbleWeight = 0;
  private panicBalanceTimer = 0;
  private balanceLoss = 0;
  private balanceTimer = 0;
  private hitObstacleThisStep = false;
  private balanceSpinDir: 1 | -1 = 1;
  private pelvisIkDrop = 0;

  // 2nd-order damped spring channels (head whip, torso twist/crunch, reactive guard, localized limbs)
  private headPitch = 0;
  private headPitchVel = 0;
  private headYaw = 0;
  private headYawVel = 0;
  private headRoll = 0;
  private headRollVel = 0;

  private torsoPitch = 0;
  private torsoPitchVel = 0;
  private torsoYaw = 0;
  private torsoYawVel = 0;
  private torsoRoll = 0;
  private torsoRollVel = 0;

  private guardDrop = 0;
  private guardDropVel = 0;
  private armShockL = 0;
  private armShockLVel = 0;
  private armShockR = 0;
  private armShockRVel = 0;
  private legBuckleL = 0;
  private legBuckleLVel = 0;
  private legBuckleR = 0;
  private legBuckleRVel = 0;

  private hipDrop = 0;
  private hipDropVel = 0;
  private upPop = 0;
  private upPopVel = 0;
  private comboHeat = 0;
  private hurtHoldTimer = 0;
  private hurtZone: 'none' | 'head' | 'liver' | 'body' | 'l_arm' | 'r_arm' | 'l_leg' | 'r_leg' = 'none';
  private liverDowned = false;
  private liverFallProgress = 0;
  private guardBlend = 1;

  private readonly lFoot: DummyFootState = {
    worldX: 0,
    worldZ: 0,
    worldYaw: 0,
    stepping: false,
    stepT: 0,
    stepDuration: 0.2,
    startX: 0,
    startZ: 0,
    startYaw: 0,
    goalX: 0,
    goalZ: 0,
    goalYaw: 0,
    arcHeight: 0.08,
    surfaceY: 0,
    liftY: 0,
    pitch: 0,
  };
  private readonly rFoot: DummyFootState = {
    worldX: 0,
    worldZ: 0,
    worldYaw: 0,
    stepping: false,
    stepT: 0,
    stepDuration: 0.2,
    startX: 0,
    startZ: 0,
    startYaw: 0,
    goalX: 0,
    goalZ: 0,
    goalYaw: 0,
    arcHeight: 0.08,
    surfaceY: 0,
    liftY: 0,
    pitch: 0,
  };

  private readonly _tmpVec = new THREE.Vector3();
  private readonly _tmpVecB = new THREE.Vector3();
  private readonly _tmpQuat = new THREE.Quaternion();

  // Zero-GC 2-bone analytical Leg IK scratch math
  private readonly _lAnkleTargetWorld = new THREE.Vector3();
  private readonly _rAnkleTargetWorld = new THREE.Vector3();
  private readonly _lHipWorld = new THREE.Vector3();
  private readonly _rHipWorld = new THREE.Vector3();
  private readonly _ikHipWorld = new THREE.Vector3();
  private readonly _ikLocalT = new THREE.Vector3();
  private readonly _ikDir = new THREE.Vector3();
  private readonly _ikPole = new THREE.Vector3();
  private readonly _ikH0 = new THREE.Vector3();
  private readonly _ikA1 = new THREE.Vector3();
  private readonly _ikA2 = new THREE.Vector3();
  private readonly _ikA3 = new THREE.Vector3();
  private readonly _ikB1 = new THREE.Vector3();
  private readonly _ikB2 = new THREE.Vector3();
  private readonly _ikB3 = new THREE.Vector3();
  private readonly _ikMa = new THREE.Matrix4();
  private readonly _ikMb = new THREE.Matrix4();
  private readonly _ikR = new THREE.Matrix4();
  private readonly _ikQuat = new THREE.Quaternion();
  private readonly _rootWorldQ = new THREE.Quaternion();
  private readonly _kneeWorldQ = new THREE.Quaternion();
  private readonly _desiredFootWorldQ = new THREE.Quaternion();
  private readonly _targetFootLocalQ = new THREE.Quaternion();
  private readonly _footEuler = new THREE.Euler(0, 0, 0, 'YXZ');

  constructor(
    joints: PlayerJoints,
    x: number,
    baseY: number,
    z: number,
    yaw: number,
    colliders: WorldBoxCollider[] = [],
    doors: SwingingDoor[] = [],
    sampleGround?: (x: number, z: number, refY: number) => number
  ) {
    this.joints = joints;
    this.homeX = x;
    this.baseY = baseY;
    this.homeZ = z;
    this.yaw = yaw;
    this.colliders = colliders;
    this.doors = doors;
    this.sampleGround = sampleGround ?? (() => this.baseY);
    this.reset();
  }

  public getYaw(): number {
    return normalizeAngleRad(this.yaw + this.yawOffset);
  }

  public getStumbleVelocity(out: THREE.Vector3): THREE.Vector3 {
    return out.set(
      this.backStepVelX + this.staggerVelX,
      0,
      this.backStepVelZ + this.staggerVelZ
    );
  }

  public getStumbleLeanDirection(out: THREE.Vector3): THREE.Vector3 {
    const effYaw = this.yaw + this.yawOffset;
    const fwdX = Math.sin(effYaw);
    const fwdZ = Math.cos(effYaw);
    const leftX = Math.cos(effYaw);
    const leftZ = -Math.sin(effYaw);
    out.set(
      fwdX * this.tiltFwd + leftX * this.tiltLeft + (this.backStepVelX + this.staggerVelX) * 0.35,
      0,
      fwdZ * this.tiltFwd + leftZ * this.tiltLeft + (this.backStepVelZ + this.staggerVelZ) * 0.35
    );
    if (out.lengthSq() < 1e-6) {
      out.set(-fwdX, 0, -fwdZ);
    } else {
      out.normalize();
    }
    return out;
  }

  public reset(): void {
    this.clock = 0;
    this.tiltFwd = 0;
    this.tiltFwdVel = 0;
    this.tiltLeft = 0;
    this.tiltLeftVel = 0;
    this.staggerX = 0;
    this.staggerZ = 0;
    this.staggerVelX = 0;
    this.staggerVelZ = 0;
    this.backStepVelX = 0;
    this.backStepVelZ = 0;
    this.yawOffset = 0;
    this.yawOffsetVel = 0;
    this.staggerHoldTimer = 0;
    this.stumbleCycle = 0;
    this.stumbleWeight = 0;
    this.panicBalanceTimer = 0;
    this.balanceLoss = 0;
    this.balanceTimer = 0;
    this.hitObstacleThisStep = false;
    this.pelvisIkDrop = 0;

    this.headPitch = 0;
    this.headPitchVel = 0;
    this.headYaw = 0;
    this.headYawVel = 0;
    this.headRoll = 0;
    this.headRollVel = 0;

    this.torsoPitch = 0;
    this.torsoPitchVel = 0;
    this.torsoYaw = 0;
    this.torsoYawVel = 0;
    this.torsoRoll = 0;
    this.torsoRollVel = 0;

    this.guardDrop = 0;
    this.guardDropVel = 0;
    this.armShockL = 0;
    this.armShockLVel = 0;
    this.armShockR = 0;
    this.armShockRVel = 0;
    this.legBuckleL = 0;
    this.legBuckleLVel = 0;
    this.legBuckleR = 0;
    this.legBuckleRVel = 0;

    this.hipDrop = 0;
    this.hipDropVel = 0;
    this.upPop = 0;
    this.upPopVel = 0;
    this.comboHeat = 0;
    this.hurtHoldTimer = 0;
    this.hurtZone = 'none';
    this.liverDowned = false;
    this.liverFallProgress = 0;
    this.guardBlend = 1;

    this.resetFootIKState();
    this.restoreRestOffsets();
    this.applyPose();
  }

  public setBaseY(baseY: number): void {
    this.baseY = baseY;
  }

  public applyExternalPush(dx: number, dz: number, pushVelX = 0, pushVelZ = 0): void {
    this.homeX = THREE.MathUtils.clamp(this.homeX + dx, -44, 44);
    this.homeZ = THREE.MathUtils.clamp(this.homeZ + dz, -44, 44);
    this.backStepVelX += pushVelX;
    this.backStepVelZ += pushVelZ;
    this.clampStaggerAgainstWorld();
  }

  public setHomePosition(x: number, baseY: number, z: number, yaw: number, smoothGuardRaise = false): void {
    this.homeX = x;
    this.baseY = baseY;
    this.homeZ = z;
    this.yaw = yaw;
    this.staggerX = 0;
    this.staggerZ = 0;
    this.staggerVelX = 0;
    this.staggerVelZ = 0;
    this.backStepVelX = 0;
    this.backStepVelZ = 0;
    this.yawOffset = 0;
    this.yawOffsetVel = 0;
    this.staggerHoldTimer = 0;
    this.stumbleWeight = 0;
    this.panicBalanceTimer = 0;
    this.balanceLoss = 0;
    this.balanceTimer = 0;
    this.hitObstacleThisStep = false;
    this.pelvisIkDrop = 0;
    this.guardBlend = smoothGuardRaise ? 0 : 1;
    this.clampStaggerAgainstWorld();
    this.resetFootIKState();
    this.restoreRestOffsets();
    this.applyPose();
  }

  private resetFootIKState(): void {
    const cx = this.homeX + this.staggerX;
    const cz = this.homeZ + this.staggerZ;
    const effYaw = this.yaw + this.yawOffset;
    const fwdX = Math.sin(effYaw);
    const fwdZ = Math.cos(effYaw);
    const leftX = Math.cos(effYaw);
    const leftZ = -Math.sin(effYaw);

    const initFoot = (f: DummyFootState, locX: number, locZ: number, locYaw: number) => {
      const wx = cx + leftX * locX + fwdX * locZ;
      const wz = cz + leftZ * locX + fwdZ * locZ;
      f.worldX = wx;
      f.worldZ = wz;
      f.worldYaw = normalizeAngleRad(effYaw + locYaw);
      f.stepping = false;
      f.stepT = 0;
      f.stepDuration = 0.2;
      f.startX = wx;
      f.startZ = wz;
      f.startYaw = f.worldYaw;
      f.goalX = wx;
      f.goalZ = wz;
      f.goalYaw = f.worldYaw;
      f.arcHeight = 0.08;
      f.surfaceY = this.sampleGround(wx, wz, this.baseY);
      f.liftY = 0;
      f.pitch = 0;
    };

    initFoot(this.lFoot, 0.135, 0.165, 0.18);
    initFoot(this.rFoot, -0.145, -0.175, -0.34);
  }

  private restoreRestOffsets(): void {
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

    j.root.position.set(this.homeX + this.staggerX, this.baseY, this.homeZ + this.staggerZ);
    j.root.rotation.set(0, this.yaw, 0);
    j.contactShadow.position.set(0, 0.015, 0);
    j.contactShadow.scale.setScalar(1);
    (j.contactShadow.material as THREE.MeshBasicMaterial).opacity = 0.56;
  }

  public applyHitImpulse(
    impWorldX: number,
    impWorldZ: number,
    strength: number,
    isHigh: boolean,
    _impWorldY = 0,
    strikeType?: PunchStrikeType,
    hitBodyPart?: HitBodyPart
  ): boolean {
    const rawHoriz = Math.hypot(impWorldX, impWorldZ);
    const horizLen = rawHoriz || 1;
    const wx = impWorldX / horizLen;
    const wz = impWorldZ / horizLen;

    const effYaw = this.yaw + this.yawOffset;
    // Project incoming world impulse into dummy current local frame (+Z forward, +X left)
    const fwdX = Math.sin(effYaw);
    const fwdZ = Math.cos(effYaw);
    const leftX = Math.cos(effYaw);
    const leftZ = -Math.sin(effYaw);

    const hitAlongFwd = wx * fwdX + wz * fwdZ; // negative when punched from front
    const hitAlongLeft = wx * leftX + wz * leftZ; // positive when knocked toward dummy's left
    const tiltAbs = Math.hypot(this.tiltFwd, this.tiltLeft);
    const curbUneven = Math.abs(this.lFoot.surfaceY - this.rFoot.surfaceY) > 0.055;

    // Body shove / walking into dummy / door sweep without punch strikeType
    if (!strikeType) {
      const bump = THREE.MathUtils.clamp(strength, 0.55, 6.2);
      const isHeavyShove = bump >= 3.0;
      const alreadyOffBalance =
        tiltAbs > 0.34 ||
        this.balanceLoss > 0.56 ||
        (this.stumbleWeight > 0.68 && this.panicBalanceTimer > 0.35);

      // Immediate trip only on violent sprint slams, heavy shoves while stumbling, or deep curb trips (~1.7x rarer)
      let tripProb = 0;
      if (bump >= 5.25) {
        tripProb = 0.75;
      } else if (bump >= 4.15) {
        tripProb = 0.32;
      } else if (isHeavyShove) {
        tripProb = alreadyOffBalance || curbUneven ? 0.19 : 0.045;
      } else if (curbUneven && alreadyOffBalance && tiltAbs > 0.38 && bump >= 1.85) {
        tripProb = 0.105;
      }
      if (tripProb > 0 && Math.random() < tripProb) {
        return true;
      }

      // Asymmetric rotational spin so walking into him turns him while he scrambles his feet
      const spinSign = Math.abs(hitAlongLeft) > 0.12 ? (hitAlongLeft > 0 ? 1 : -1) : this.balanceSpinDir;
      this.balanceSpinDir = (spinSign > 0 ? -1 : 1) as 1 | -1;

      this.tiltFwdVel += hitAlongFwd * bump * 1.65;
      this.tiltLeftVel += hitAlongLeft * bump * 1.65;
      this.torsoPitchVel += hitAlongFwd * bump * 1.35;
      this.torsoRollVel -= hitAlongLeft * bump * 1.25;
      this.yawOffsetVel += hitAlongLeft * bump * 2.45 + spinSign * bump * 1.95;
      this.torsoYawVel += hitAlongLeft * bump * 2.7 + spinSign * bump * 2.0;
      this.headYawVel += hitAlongLeft * bump * 2.9 + spinSign * bump * 1.5;

      // GTA 5 lose-balance destabilization (1.7x less frequent collapse triggers)
      const lossGain = bump * (alreadyOffBalance ? 0.095 : 0.07);
      const maxBumpLoss = bump < 2.6 ? 0.62 : 1.16;
      this.balanceLoss = THREE.MathUtils.clamp(this.balanceLoss + lossGain, 0, Math.max(this.balanceLoss, maxBumpLoss));

      const pushDist = THREE.MathUtils.clamp(bump * 0.12, 0.09, 0.44);
      this.backStepVelX += wx * pushDist * 8.0;
      this.backStepVelZ += wz * pushDist * 8.0;
      this.staggerVelX += wx * bump * 0.95;
      this.staggerVelZ += wz * bump * 0.95;
      this.staggerHoldTimer = Math.max(this.staggerHoldTimer, 0.26);
      this.panicBalanceTimer = Math.max(this.panicBalanceTimer, 0.52 + Math.min(0.45, this.balanceLoss * 0.35));
      this.stumbleWeight = Math.min(1, Math.max(this.stumbleWeight + bump * 0.28, 0.48));
      this.guardDropVel += bump * 2.6;
      this.armShockLVel += bump * 2.8;
      this.armShockRVel += bump * 2.8;
      this.hipDropVel -= bump * 0.48;
      if (bump > 1.55) {
        if (spinSign > 0) this.legBuckleLVel += bump * 1.45;
        else this.legBuckleRVel += bump * 1.45;
      }
      return false;
    }

    const part: HitBodyPart =
      hitBodyPart ??
      (strikeType === 'RIGHT_BODY_HOOK' || strikeType === 'LEFT_BODY_HOOK' || !isHigh
        ? 'STOMACH'
        : 'HEAD');

    if (part === 'STOMACH') {
      this.hurtZone = strikeType === 'LEFT_BODY_HOOK' ? 'liver' : 'body';
      this.hurtHoldTimer = 0.92;
    } else if (part === 'HEAD') {
      this.hurtZone = 'head';
      this.hurtHoldTimer = 0.72;
    } else if (part === 'L_ARM') {
      this.hurtZone = 'l_arm';
      this.hurtHoldTimer = 0.65;
    } else if (part === 'R_ARM') {
      this.hurtZone = 'r_arm';
      this.hurtHoldTimer = 0.65;
    } else if (part === 'L_LEG') {
      this.hurtZone = 'l_leg';
      this.hurtHoldTimer = 0.75;
    } else if (part === 'R_LEG') {
      this.hurtZone = 'r_leg';
      this.hurtHoldTimer = 0.75;
    } else {
      this.hurtZone = 'body';
      this.hurtHoldTimer = 0.65;
    }

    const isJab = strikeType === 'JAB';
    const isBodyCross = strikeType === 'RIGHT_BODY_CROSS';
    const isShovelHook = strikeType === 'LEFT_SHOVEL_HOOK';
    const isUppercut = strikeType === 'RIGHT_UPPERCUT' || strikeType === 'LEFT_UPPERCUT';
    const isOverhand = strikeType === 'RIGHT_OVERHAND' || strikeType === 'LEFT_OVERHAND';
    const isFrontPushKick = strikeType === 'FRONT_PUSH_KICK';
    const isRoundhouseKick = strikeType === 'ROUNDHOUSE_KICK';
    const isLowLegKick = strikeType === 'LOW_LEG_KICK';
    const isClinchKnee = strikeType === 'CLINCH_KNEE';
    const isKick = isFrontPushKick || isRoundhouseKick || isLowLegKick || isClinchKnee;
    const isBodyHook =
      strikeType === 'RIGHT_BODY_HOOK' || strikeType === 'LEFT_BODY_HOOK' || isShovelHook;
    const isElbow = strikeType === 'RIGHT_ELBOW' || strikeType === 'LEFT_ELBOW';
    const isHook = strikeType === 'RIGHT_HOOK' || strikeType === 'LEFT_HOOK' || isElbow;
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
    const power = THREE.MathUtils.clamp(strength / 3.7, 0.85, 1.85);
    this.comboHeat = Math.min(1, this.comboHeat + (isJab ? 0.25 : 0.42));
    const comboMult = 1 + this.comboHeat * 0.36;

    // 1. Strong upper-body directional rock, reactive rotation, & grounded back-up step on every strike
    const rockPower = THREE.MathUtils.clamp(strength / 4.5, 0.72, 1.42);
    const rockGain =
      (isJab
        ? 4.2
        : isFrontPushKick
        ? 6.4
        : isRoundhouseKick
        ? 6.8
        : isOverhand
        ? 6.5
        : isLowLegKick || isClinchKnee
        ? 5.2
        : isShovelHook
        ? 5.8
        : isHook || isUppercut || isBodyHook || isBodyCross
        ? 5.6
        : 5.2) *
      rockPower *
      (1 + this.comboHeat * 0.22);
    this.tiltFwdVel += hitAlongFwd * rockGain;
    this.tiltLeftVel += hitAlongLeft * rockGain;
    // Prevent a single fresh strike from spiking rotational velocity into an instant one-hit topple
    if (this.balanceLoss < 0.48) {
      const tiltVelMag = Math.hypot(this.tiltFwdVel, this.tiltLeftVel);
      const maxFreshVel = 5.4;
      if (tiltVelMag > maxFreshVel) {
        const s = maxFreshVel / tiltVelMag;
        this.tiltFwdVel *= s;
        this.tiltLeftVel *= s;
      }
    }

    // Persistent back-up step velocity (damped at 9.5/s -> ~0.16m on jabs, ~0.23m-0.48m on heavy punches/kicks)
    const backStepDist =
      (isJab
        ? 0.16
        : isFrontPushKick
        ? 0.48
        : isRoundhouseKick
        ? 0.40
        : isOverhand
        ? 0.31
        : isClinchKnee
        ? 0.24
        : isLowLegKick
        ? 0.20
        : isUppercut || isHook || isBodyCross
        ? 0.25
        : isBodyHook || isShovelHook
        ? 0.22
        : 0.26) *
      THREE.MathUtils.clamp(0.85 + (power - 0.85) * 0.45, 0.85, 1.32) *
      (1 + this.comboHeat * 0.12);
    const backStepImpulse = backStepDist * 9.5;
    this.backStepVelX += wx * backStepImpulse;
    this.backStepVelZ += wz * backStepImpulse;

    // Whole-body reactive yaw turn on impact (spins slightly off-line, then rotates back into stance)
    const yawKick = isRoundhouseKick
      ? -sideSign * 4.8 + hitAlongLeft * 2.8
      : isLowLegKick
      ? -sideSign * 3.2 + hitAlongLeft * 2.0
      : isFrontPushKick || isClinchKnee
      ? hitAlongLeft * 1.6
      : isOverhand
      ? -sideSign * 3.8 + hitAlongLeft * 2.2
      : isHook
      ? -sideSign * 4.4 + hitAlongLeft * 2.6
      : isBodyHook || isBodyCross
      ? -sideSign * 2.4 + hitAlongLeft * 1.6
      : isJab
      ? hitAlongLeft * 1.4 + 1.15
      : -sideSign * 2.2 + hitAlongLeft * 1.8;
    this.yawOffsetVel += yawKick * power * comboMult;

    // Dynamic in-step footwork sway
    const swayShift = (isJab ? 0.52 : isFrontPushKick || isRoundhouseKick ? 1.18 : isOverhand ? 1.05 : 0.82) * power;
    this.staggerVelX += wx * swayShift;
    this.staggerVelZ += wz * swayShift;
    this.staggerHoldTimer = Math.max(this.staggerHoldTimer, isKick ? 0.24 : 0.14);
    this.stumbleWeight = Math.min(1, this.stumbleWeight + (isJab ? 0.48 : isKick ? 0.92 : 0.84));

    // 2. Localized limb & region impulses based on exact struck body part + strike archetype
    if (isLowLegKick || part === 'L_LEG' || part === 'R_LEG') {
      // Low shot sweeps & buckles the struck leg, drops pelvis toward hit side, flairs arms for balance
      const isLeftLeg = part === 'L_LEG' || (part !== 'R_LEG' && sideSign > 0);
      const kickMult = isLowLegKick ? 1.24 : 1.0;
      if (isLeftLeg) {
        this.legBuckleLVel += 12.5 * kickMult * power * comboMult;
        this.legBuckleRVel += 2.6 * power;
      } else {
        this.legBuckleRVel += 12.5 * kickMult * power * comboMult;
        this.legBuckleLVel += 2.6 * power;
      }
      this.hipDropVel -= 2.45 * kickMult * power * comboMult;
      this.torsoRollVel += (isLeftLeg ? -1 : 1) * 8.8 * power;
      this.torsoPitchVel += 6.5 * power;
      this.torsoYawVel += (isLeftLeg ? -1 : 1) * 8.2 * power;
      this.headRollVel += (isLeftLeg ? 1 : -1) * 5.4 * power;
      this.guardDropVel += 6.8 * power;
      this.armShockLVel += 8.2 * power;
      this.armShockRVel += 8.2 * power;
    } else if (isClinchKnee) {
      // Muay Thai clinch knee to solar plexus: violent jackknife fold & wind-knocked drop
      this.torsoPitchVel += 17.5 * power * comboMult;
      this.torsoYawVel += hitAlongLeft * 6.5 * power;
      this.headPitchVel += 11.8 * power * comboMult;
      this.guardDropVel -= 7.2 * power;
      this.hipDropVel -= 3.1 * power * comboMult;
      this.upPopVel += 0.9 * power;
      this.legBuckleLVel += 5.4 * power;
      this.legBuckleRVel += 5.4 * power;
      this.armShockLVel += 8.5 * power;
      this.armShockRVel += 8.5 * power;
    } else if (isFrontPushKick) {
      // Teep push kick blasts chest/sternum straight back while shoulders & arms windmill
      this.torsoPitchVel += hitAlongFwd * 15.6 * power * comboMult;
      this.torsoYawVel += hitAlongLeft * 8.2 * power;
      this.torsoRollVel -= hitAlongLeft * 6.8 * power;
      this.headPitchVel += hitAlongFwd * 10.8 * power * comboMult;
      this.guardDropVel += 9.8 * power;
      this.armShockLVel += 10.6 * power;
      this.armShockRVel += 10.6 * power;
      this.hipDropVel -= 1.45 * power;
    } else if (isRoundhouseKick) {
      // Heavy roundhouse whip to temple/ribs
      this.headYawVel += sideSign * 22.8 * power * comboMult;
      this.headRollVel -= sideSign * 14.5 * power * comboMult;
      this.headPitchVel += hitAlongFwd * 11.8 * power * comboMult;
      this.torsoYawVel += sideSign * 16.4 * power * comboMult;
      this.torsoPitchVel += hitAlongFwd * 11.2 * power * comboMult;
      this.torsoRollVel -= hitAlongLeft * 9.8 * power * comboMult;
      this.guardDropVel += 11.0 * power;
      this.armShockLVel += 11.5 * power;
      this.armShockRVel += 7.2 * power;
      this.hipDropVel -= 1.95 * power;
    } else if (part === 'L_ARM' || part === 'R_ARM') {
      // Struck arm flies back violently, spinning shoulder & breaking half the guard
      const isLeftArm = part === 'L_ARM';
      if (isLeftArm) {
        this.armShockLVel += 15.8 * power * comboMult;
        this.armShockRVel += 2.4 * power;
      } else {
        this.armShockRVel += 15.8 * power * comboMult;
        this.armShockLVel += 2.4 * power;
      }
      this.guardDropVel += 6.8 * power;
      this.torsoYawVel += (isLeftArm ? -1 : 1) * 14.5 * power * comboMult;
      this.torsoRollVel -= hitAlongLeft * 7.5 * power;
      this.headYawVel += (isLeftArm ? -1 : 1) * 7.2 * power;
      this.hipDropVel -= 0.95 * power;
    } else if (part === 'STOMACH' || isBodyHook || isBodyCross) {
      // Deep solar plexus / liver fold: abdomen jackknifes, ribs twist, elbows clamp down, knees sag in place
      const digMult = isShovelHook ? 1.22 : isBodyCross ? 1.15 : 1.0;
      this.torsoPitchVel += 15.2 * digMult * power * comboMult;
      this.torsoYawVel += sideSign * 13.4 * digMult * power * comboMult;
      this.torsoRollVel -= hitAlongLeft * 9.0 * digMult * power * comboMult;
      this.headPitchVel += (isShovelHook ? -4.5 : 10.2) * power * comboMult;
      this.headRollVel -= sideSign * 6.0 * power * comboMult;
      this.guardDropVel -= 6.4 * power;
      this.hipDropVel -= 2.75 * digMult * power * comboMult;
      this.legBuckleLVel += 4.8 * power;
      this.legBuckleRVel += 4.8 * power;
      if (isRightStrike) {
        this.armShockLVel += 8.2 * power;
      } else {
        this.armShockRVel += 7.2 * power;
      }
    } else if (part === 'CHEST') {
      // Sternum / chest blast: upper chest drives backward, shoulders flare out, knees bend
      this.torsoPitchVel += hitAlongFwd * 13.8 * power * comboMult;
      this.torsoYawVel += sideSign * 10.5 * power * comboMult;
      this.torsoRollVel -= hitAlongLeft * 7.2 * power;
      this.headPitchVel += hitAlongFwd * 9.8 * power * comboMult;
      this.headYawVel += sideSign * 6.5 * power;
      this.guardDropVel += 8.6 * power;
      this.armShockLVel += 9.2 * power;
      this.armShockRVel += 9.2 * power;
      this.hipDropVel -= 1.65 * power;
      this.legBuckleLVel += 2.8 * power;
      this.legBuckleRVel += 2.8 * power;
    } else if (isUppercut) {
      // Uppercut to HEAD/chin: violent upward skull snap, arched chest, heels pop
      this.headPitchVel -= 23.5 * power * comboMult;
      this.headYawVel += sideSign * 7.8 * power * comboMult;
      this.headRollVel -= sideSign * 6.8 * power * comboMult;
      this.torsoPitchVel += hitAlongFwd * 12.8 * power * comboMult;
      this.torsoYawVel += sideSign * 7.4 * power * comboMult;
      this.guardDropVel += 10.2 * power;
      this.armShockLVel += 9.4 * power;
      this.armShockRVel += 9.4 * power;
      this.upPopVel += 1.05 * power;
    } else if (isOverhand) {
      // Overhand to HEAD: violent sideways whip & backward rock, guard smashed wide, knees sag deeply
      this.headPitchVel += 12.5 * power * comboMult;
      this.headYawVel += sideSign * 18.8 * power * comboMult;
      this.headRollVel -= sideSign * 14.5 * power * comboMult;
      this.torsoPitchVel += (hitAlongFwd * 5.2 + 4.4) * power * comboMult;
      this.torsoYawVel += sideSign * 13.8 * power * comboMult;
      this.torsoRollVel -= sideSign * 9.8 * power * comboMult;
      this.guardDropVel += 11.2 * power;
      this.armShockLVel += (isRightStrike ? 11.5 : 6.8) * power;
      this.armShockRVel += (isRightStrike ? 6.8 : 11.5) * power;
      this.hipDropVel -= 2.6 * power;
      this.legBuckleLVel += 3.5 * power;
      this.legBuckleRVel += 3.5 * power;
    } else if (isHook) {
      // Hook or elbow to HEAD: explosive jaw spin, ear-to-shoulder snap, opposite arm shock
      this.headYawVel += sideSign * 21.5 * power * comboMult;
      this.headRollVel -= sideSign * 12.8 * power * comboMult;
      this.headPitchVel += hitAlongFwd * 11.4 * power * comboMult;
      this.torsoYawVel += sideSign * 15.2 * power * comboMult;
      this.torsoPitchVel += hitAlongFwd * 10.6 * power * comboMult;
      this.torsoRollVel -= hitAlongLeft * 8.4 * power * comboMult;
      this.guardDropVel += 9.6 * power;
      if (isRightStrike) {
        this.armShockLVel += 11.2 * power;
        this.armShockRVel += 4.6 * power;
      } else {
        this.armShockRVel += 11.2 * power;
        this.armShockLVel += 4.6 * power;
      }
      this.hipDropVel -= 1.65 * power;
    } else {
      // Straight jab or cross to HEAD: sharp head whip along punch vector
      const jabScale = isJab ? 0.85 : 1.48;
      this.headPitchVel += hitAlongFwd * 17.5 * jabScale * power * comboMult;
      this.headYawVel += (hitAlongLeft * 9.5 + sideSign * 5.6) * jabScale * power * comboMult;
      this.headRollVel -= hitAlongLeft * 7.2 * jabScale * power * comboMult;
      this.torsoPitchVel += hitAlongFwd * 11.4 * jabScale * power * comboMult;
      this.torsoYawVel += sideSign * 8.2 * jabScale * power * comboMult;
      this.torsoRollVel -= hitAlongLeft * 6.0 * jabScale * power * comboMult;
      this.guardDropVel += 6.8 * jabScale * power;
      this.armShockLVel += (isJab ? 4.8 : 8.4) * power;
      this.armShockRVel += (isJab ? 4.2 : 8.8) * power;
      this.hipDropVel -= 1.2 * jabScale * power;
    }

    // GTA 5 balance deficit: single punches rock/stagger; 2-3 punches or heavy kicks break balance
    const balanceHitAdd =
      isLowLegKick || part === 'L_LEG' || part === 'R_LEG'
        ? 0.36 * power
        : isRoundhouseKick || isFrontPushKick
        ? 0.32 * power
        : isClinchKnee
        ? 0.28 * power
        : isOverhand || isHook
        ? 0.22 * power
        : isJab
        ? 0.10 * power
        : 0.18 * power;
    this.balanceLoss = THREE.MathUtils.clamp(this.balanceLoss + balanceHitAdd, 0, 1.45);
    if (this.balanceLoss > 0.45) {
      this.panicBalanceTimer = Math.max(this.panicBalanceTimer, 0.36 + this.balanceLoss * 0.26);
    }

    // Never drop on a single light/fresh hit, but combos, heavy kicks, and over-rotation reliably topple
    let punchTripProb = 0;
    const yawAbs = Math.abs(this.yawOffset);
    if (this.balanceLoss > 0.46 || tiltAbs > 0.42 || yawAbs > 0.65) {
      if (isLowLegKick || part === 'L_LEG' || part === 'R_LEG') {
        punchTripProb = tiltAbs > 0.42 || this.balanceLoss > 0.72 || yawAbs > 0.65 ? 0.36 : 0.16;
      } else if (isRoundhouseKick || isFrontPushKick) {
        if (tiltAbs > 0.44 || this.balanceLoss > 0.76 || yawAbs > 0.65) {
          punchTripProb = 0.28;
        } else if (curbUneven && this.balanceLoss > 0.62) {
          punchTripProb = 0.18;
        }
      } else if (!isJab && ((tiltAbs > 0.48 && this.balanceLoss > 0.80) || (curbUneven && this.balanceLoss > 0.68))) {
        punchTripProb = isOverhand || isHook || isUppercut ? 0.18 : 0.10;
      }
    }
    if (punchTripProb > 0 && Math.random() < punchTripProb) {
      return true;
    }
    return false;
  }

  public step(dt: number): boolean {
    const safeDt = Math.min(dt, 0.033);
    if (safeDt <= 1e-6) return false;
    this.clock += safeDt;
    this.comboHeat = Math.max(0, this.comboHeat - safeDt * 0.42);
    if (this.hurtHoldTimer > 0) {
      this.hurtHoldTimer = Math.max(0, this.hurtHoldTimer - safeDt);
      if (this.hurtHoldTimer === 0) this.hurtZone = 'none';
    }
    if (this.staggerHoldTimer > 0) {
      this.staggerHoldTimer = Math.max(0, this.staggerHoldTimer - safeDt);
    }
    if (this.panicBalanceTimer > 0) {
      this.panicBalanceTimer = Math.max(0, this.panicBalanceTimer - safeDt);
    }
    if (this.liverDowned && this.liverFallProgress < 1) {
      this.liverFallProgress = Math.min(1, this.liverFallProgress + safeDt * 2.4);
    }
    if (this.guardBlend < 1) {
      this.guardBlend = THREE.MathUtils.damp(this.guardBlend, 1, 6.2, safeDt);
      if (this.guardBlend > 0.996) this.guardBlend = 1;
    }

    const stepSpring = (
      val: number,
      vel: number,
      k: number,
      c: number,
      minV: number,
      maxV: number
    ): [number, number] => {
      const acc = -k * val - c * vel;
      const nextVel = vel + acc * safeDt;
      let nextVal = val + nextVel * safeDt;
      let clampedVel = nextVel;
      if (nextVal < minV) {
        nextVal = minV;
        if (clampedVel < 0) clampedVel *= -0.2;
      } else if (nextVal > maxV) {
        nextVal = maxV;
        if (clampedVel > 0) clampedVel *= -0.2;
      }
      if (Math.abs(nextVal) < 0.0004 && Math.abs(clampedVel) < 0.002) {
        return [0, 0];
      }
      return [nextVal, clampedVel];
    };

    // GTA 5 Euphoria-style lose-balance controller (tuned 1.7x less likely to lose balance):
    const lossBlend = THREE.MathUtils.clamp((this.balanceLoss - 0.35) / 0.72, 0, 1);
    if (lossBlend > 0.08) {
      this.balanceTimer += safeDt;
      // Inverted-pendulum gravity topple torque pulls lean outward before foot catch-steps arrest it
      const toppleGain = 4.6 * lossBlend;
      this.tiltFwdVel += this.tiltFwd * toppleGain * safeDt;
      this.tiltLeftVel += this.tiltLeft * toppleGain * safeDt;

      // Upper body lean drives horizontal COM stumble drift (chasing his falling center of mass)
      const effYaw = this.yaw + this.yawOffset;
      const fwdX = Math.sin(effYaw);
      const fwdZ = Math.cos(effYaw);
      const leftX = Math.cos(effYaw);
      const leftZ = -Math.sin(effYaw);
      const leanDriveX = (fwdX * this.tiltFwd + leftX * this.tiltLeft) * (1.4 + lossBlend * 1.55);
      const leanDriveZ = (fwdZ * this.tiltFwd + leftZ * this.tiltLeft) * (1.4 + lossBlend * 1.55);
      this.backStepVelX += leanDriveX * safeDt * 4.6;
      this.backStepVelZ += leanDriveZ * safeDt * 4.6;
    } else {
      this.balanceTimer = 0;
    }

    // IRL excessive-rotation destabilization: over-twisting or fast spin tangles feet & throws COM outward
    const yawAbsPre = Math.abs(this.yawOffset);
    const yawRateAbsPre = Math.abs(this.yawOffsetVel);
    const excessRot =
      Math.max(0, yawAbsPre - 0.46) * 0.75 + Math.max(0, yawRateAbsPre - 3.0) * 0.15;
    if (excessRot > 0) {
      this.balanceLoss = Math.min(1.48, this.balanceLoss + excessRot * safeDt);
      const spinSign = this.yawOffset >= 0 ? 1 : -1;
      this.tiltLeftVel += spinSign * excessRot * 2.8 * safeDt;
      this.tiltFwdVel -= Math.min(1.6, excessRot * 1.4) * safeDt;
      if (yawAbsPre > 0.62) {
        this.panicBalanceTimer = Math.max(this.panicBalanceTimer, 0.35);
      }
    }

    // Balance recovers naturally once feet catch underneath (slower during active panic stumble)
    const bothFeetPlanted = !this.lFoot.stepping && !this.rFoot.stepping;
    const recoveryRate =
      this.panicBalanceTimer > 0
        ? bothFeetPlanted
          ? 0.28
          : 0.14
        : bothFeetPlanted
        ? 0.44
        : 0.22;
    this.balanceLoss = Math.max(0, this.balanceLoss - safeDt * recoveryRate);

    // Upright spring stiffness drops during lose-balance so lean hangs realistically while stepping
    const tiltK = THREE.MathUtils.lerp(24, 10.5, lossBlend);
    const tiltC = THREE.MathUtils.lerp(4.6, 3.0, lossBlend);
    [this.tiltFwd, this.tiltFwdVel] = stepSpring(this.tiltFwd, this.tiltFwdVel, tiltK, tiltC, -1.05, 0.96);
    [this.tiltLeft, this.tiltLeftVel] = stepSpring(this.tiltLeft, this.tiltLeftVel, tiltK + 2.5, tiltC + 0.2, -0.96, 0.96);
    [this.yawOffset, this.yawOffsetVel] = stepSpring(
      this.yawOffset,
      this.yawOffsetVel,
      THREE.MathUtils.lerp(20, 10.5, lossBlend),
      THREE.MathUtils.lerp(5.1, 3.4, lossBlend),
      -1.32,
      1.32
    );

    // Persistent back-up / stumble step integration into world home position
    const stepDamp = THREE.MathUtils.lerp(9.5, 4.4, lossBlend);
    this.backStepVelX = THREE.MathUtils.damp(this.backStepVelX, 0, stepDamp, safeDt);
    this.backStepVelZ = THREE.MathUtils.damp(this.backStepVelZ, 0, stepDamp, safeDt);
    if (Math.hypot(this.backStepVelX, this.backStepVelZ) < 0.005) {
      this.backStepVelX = 0;
      this.backStepVelZ = 0;
    }
    this.homeX += this.backStepVelX * safeDt;
    this.homeZ += this.backStepVelZ * safeDt;

    // Grounded stagger footwork spring-return around updated home position
    const kPocket = 24.0;
    const cPocket = 8.8;
    this.staggerVelX += (-kPocket * this.staggerX - cPocket * this.staggerVelX) * safeDt;
    this.staggerVelZ += (-kPocket * this.staggerZ - cPocket * this.staggerVelZ) * safeDt;
    this.staggerX += this.staggerVelX * safeDt;
    this.staggerZ += this.staggerVelZ * safeDt;
    const stagOffMag = Math.hypot(this.staggerX, this.staggerZ);
    if (stagOffMag > 0.18) {
      const cap = 0.18 / stagOffMag;
      this.staggerX *= cap;
      this.staggerZ *= cap;
    }
    const stagSpd = Math.hypot(
      this.staggerVelX + this.backStepVelX,
      this.staggerVelZ + this.backStepVelZ
    );
    if (stagOffMag < 0.002 && Math.hypot(this.staggerVelX, this.staggerVelZ) < 0.01) {
      this.staggerX = 0;
      this.staggerZ = 0;
      this.staggerVelX = 0;
      this.staggerVelZ = 0;
    }
    if (stagSpd > 0.06 || this.comboHeat > 0.1 || this.stumbleWeight > 0.05) {
      this.stumbleCycle += (5.2 + stagSpd * 3.8 + this.comboHeat * 2.2) * safeDt;
    }
    const targetStumble = THREE.MathUtils.clamp(
      Math.max(stagSpd / 1.15, this.comboHeat * 0.72, this.balanceLoss * 0.85),
      0,
      1
    );
    this.stumbleWeight = THREE.MathUtils.damp(
      this.stumbleWeight,
      targetStumble,
      targetStumble > this.stumbleWeight ? 12 : 5.2,
      safeDt
    );

    this.hitObstacleThisStep = false;
    this.clampStaggerAgainstWorld();

    // Articulated upper-body, guard & localized leg buckle springs
    [this.headPitch, this.headPitchVel] = stepSpring(this.headPitch, this.headPitchVel, 82, 9.2, -0.88, 0.72);
    [this.headYaw, this.headYawVel] = stepSpring(this.headYaw, this.headYawVel, 78, 8.8, -1.04, 1.04);
    [this.headRoll, this.headRollVel] = stepSpring(this.headRoll, this.headRollVel, 82, 9.2, -0.74, 0.74);

    [this.torsoPitch, this.torsoPitchVel] = stepSpring(this.torsoPitch, this.torsoPitchVel, 62, 8.5, -0.52, 0.68);
    [this.torsoYaw, this.torsoYawVel] = stepSpring(this.torsoYaw, this.torsoYawVel, 66, 8.8, -0.88, 0.88);
    [this.torsoRoll, this.torsoRollVel] = stepSpring(this.torsoRoll, this.torsoRollVel, 68, 9.0, -0.52, 0.52);

    [this.guardDrop, this.guardDropVel] = stepSpring(this.guardDrop, this.guardDropVel, 66, 9.0, -0.44, 1.02);
    [this.armShockL, this.armShockLVel] = stepSpring(this.armShockL, this.armShockLVel, 70, 8.6, -0.30, 1.18);
    [this.armShockR, this.armShockRVel] = stepSpring(this.armShockR, this.armShockRVel, 70, 8.6, -0.30, 1.18);

    [this.legBuckleL, this.legBuckleLVel] = stepSpring(this.legBuckleL, this.legBuckleLVel, 66, 8.6, -0.1, 0.85);
    [this.legBuckleR, this.legBuckleRVel] = stepSpring(this.legBuckleR, this.legBuckleRVel, 66, 8.6, -0.1, 0.85);

    [this.hipDrop, this.hipDropVel] = stepSpring(this.hipDrop, this.hipDropVel, 84, 10.8, -0.22, 0.05);
    [this.upPop, this.upPopVel] = stepSpring(this.upPop, this.upPopVel, 145, 13.5, -0.01, 0.062);

    this.stepFootBalanceStepping(safeDt, stagSpd);
    this.applyPose();

    // Mid-stumble GTA 5 balance failure detection -> collapses into ragdoll from combos, kicks, or excessive rotation
    const tiltAbs = Math.hypot(this.tiltFwd, this.tiltLeft);
    const yawAbs = Math.abs(this.yawOffset);
    const yawRateAbs = Math.abs(this.yawOffsetVel);
    const curbDiff = Math.abs(this.lFoot.surfaceY - this.rFoot.surfaceY);
    const overTipped = (this.balanceLoss > 0.42 && tiltAbs > 0.84) || (this.balanceLoss > 1.12 && tiltAbs > 0.62);
    const spinOutTrip =
      yawAbs > 1.06 ||
      (yawAbs > 0.88 && (yawRateAbs > 2.2 || this.balanceLoss > 0.50 || stagSpd > 0.68));
    const curbTrip =
      curbDiff > 0.08 &&
      this.balanceLoss > 0.72 &&
      (this.lFoot.stepping || this.rFoot.stepping) &&
      stagSpd > 0.95;
    const obstacleTrip = this.hitObstacleThisStep && this.balanceLoss > 0.80 && stagSpd > 1.15;
    return overTipped || spinOutTrip || curbTrip || obstacleTrip;
  }

  private stepFootBalanceStepping(dt: number, stagSpd: number): void {
    const cx = this.homeX + this.staggerX;
    const cz = this.homeZ + this.staggerZ;
    const effYaw = this.yaw + this.yawOffset;
    const fwdX = Math.sin(effYaw);
    const fwdZ = Math.cos(effYaw);
    const leftX = Math.cos(effYaw);
    const leftZ = -Math.sin(effYaw);

    const comVelX = this.backStepVelX + this.staggerVelX;
    const comVelZ = this.backStepVelZ + this.staggerVelZ;
    const tiltAbs = Math.hypot(this.tiltFwd, this.tiltLeft);
    const panicMix = THREE.MathUtils.clamp(this.panicBalanceTimer / 0.55, 0, 1);
    const urgency = THREE.MathUtils.clamp(
      stagSpd / 1.35 + tiltAbs * 0.78 + Math.abs(this.yawOffsetVel) * 0.22 + panicMix * 0.55,
      0,
      1.8
    );
    const panicSpread = Math.min(0.065, this.stumbleWeight * 0.045 + panicMix * 0.025);

    const leanWorldX = fwdX * this.tiltFwd * 0.14 + leftX * this.tiltLeft * 0.14;
    const leanWorldZ = fwdZ * this.tiltFwd * 0.14 + leftZ * this.tiltLeft * 0.14;

    const computeIdeal = (locX: number, locZ: number, locYaw: number) => ({
      x: cx + leftX * locX + fwdX * locZ + leanWorldX,
      z: cz + leftZ * locX + fwdZ * locZ + leanWorldZ,
      yaw: normalizeAngleRad(effYaw + locYaw),
    });

    const lIdeal = computeIdeal(0.135 + panicSpread, 0.165, 0.18);
    const rIdeal = computeIdeal(-0.145 - panicSpread, -0.175, -0.34);

    // Advance active step swings
    const advanceFoot = (f: DummyFootState) => {
      if (f.stepping) {
        f.stepT = Math.min(1, f.stepT + dt / Math.max(0.08, f.stepDuration));
        const s = f.stepT * f.stepT * (3 - 2 * f.stepT);
        f.worldX = THREE.MathUtils.lerp(f.startX, f.goalX, s);
        f.worldZ = THREE.MathUtils.lerp(f.startZ, f.goalZ, s);
        f.worldYaw = normalizeAngleRad(
          f.startYaw + shortestAngleDiffRad(f.startYaw, f.goalYaw) * s
        );
        const stepFwd = (f.goalX - f.startX) * fwdX + (f.goalZ - f.startZ) * fwdZ;
        f.liftY = Math.sin(f.stepT * Math.PI) * f.arcHeight;
        f.pitch = Math.sin(f.stepT * Math.PI) * (stepFwd >= 0 ? -0.2 : 0.24);
        if (f.stepT >= 1) {
          f.stepping = false;
          f.stepT = 0;
          f.liftY = 0;
          f.pitch = 0;
        }
      }
      const groundY = this.sampleGround(f.worldX, f.worldZ, this.baseY);
      f.surfaceY = THREE.MathUtils.damp(f.surfaceY, groundY, 22, dt);
    };

    advanceFoot(this.lFoot);
    advanceFoot(this.rFoot);

    // Evaluate stance error for triggering balance-catching steps
    const lErr = Math.hypot(lIdeal.x - this.lFoot.worldX, lIdeal.z - this.lFoot.worldZ);
    const rErr = Math.hypot(rIdeal.x - this.rFoot.worldX, rIdeal.z - this.rFoot.worldZ);
    const lYawErr = Math.abs(shortestAngleDiffRad(this.lFoot.worldYaw, lIdeal.yaw));
    const rYawErr = Math.abs(shortestAngleDiffRad(this.rFoot.worldYaw, rIdeal.yaw));

    const distThresh = THREE.MathUtils.lerp(0.14, 0.075, Math.min(1, urgency));
    const yawThresh = THREE.MathUtils.lerp(0.32, 0.20, Math.min(1, urgency));

    const lScore = lErr / distThresh + lYawErr / yawThresh;
    const rScore = rErr / distThresh + rYawErr / yawThresh;

    const triggerStep = (f: DummyFootState, ideal: { x: number; z: number; yaw: number }) => {
      const leadTime = THREE.MathUtils.lerp(0.06, 0.13, Math.min(1, urgency));
      const goalX = ideal.x + comVelX * leadTime;
      const goalZ = ideal.z + comVelZ * leadTime;
      const goalSurf = this.sampleGround(goalX, goalZ, this.baseY);
      f.stepping = true;
      f.stepT = 0;
      f.stepDuration = THREE.MathUtils.lerp(0.22, 0.115, Math.min(1, urgency));
      f.startX = f.worldX;
      f.startZ = f.worldZ;
      f.startYaw = f.worldYaw;
      f.goalX = goalX;
      f.goalZ = goalZ;
      f.goalYaw = ideal.yaw;
      f.arcHeight =
        THREE.MathUtils.lerp(0.065, 0.135, Math.min(1, urgency)) +
        Math.max(0, goalSurf - f.surfaceY) * 0.45;
    };

    const lCanStep = !this.lFoot.stepping && (!this.rFoot.stepping || (urgency > 0.65 && this.rFoot.stepT >= 0.72));
    const rCanStep = !this.rFoot.stepping && (!this.lFoot.stepping || (urgency > 0.65 && this.lFoot.stepT >= 0.72));

    if (lScore > 1.0 && lCanStep && (lScore >= rScore || !rCanStep)) {
      triggerStep(this.lFoot, lIdeal);
    } else if (rScore > 1.0 && rCanStep) {
      triggerStep(this.rFoot, rIdeal);
    }

    // Hard safety tether: if world root jumped or dragged >0.42m away from a foot, pull goal swiftly
    const clampFootPull = (f: DummyFootState, ideal: { x: number; z: number; yaw: number }) => {
      if (Math.hypot(ideal.x - f.worldX, ideal.z - f.worldZ) > 0.44) {
        f.worldX = THREE.MathUtils.lerp(f.worldX, ideal.x, 0.35);
        f.worldZ = THREE.MathUtils.lerp(f.worldZ, ideal.z, 0.35);
        f.goalX = ideal.x;
        f.goalZ = ideal.z;
      }
    };
    clampFootPull(this.lFoot, lIdeal);
    clampFootPull(this.rFoot, rIdeal);
  }

  private clampStaggerAgainstWorld(): void {
    const r = 0.34;
    let wx = this.homeX + this.staggerX;
    let wz = this.homeZ + this.staggerZ;

    // 1. Box colliders (allow 0.32m step-up for 0.14m sidewalks and 0.28m stairs, block crates/walls above 0.32m)
    for (let i = 0; i < this.colliders.length; i++) {
      const box = this.colliders[i];
      if (this.baseY + 1.82 <= box.minY || this.baseY + 0.32 >= box.maxY) continue;
      const cx = THREE.MathUtils.clamp(wx, box.minX, box.maxX);
      const cz = THREE.MathUtils.clamp(wz, box.minZ, box.maxZ);
      const dx = wx - cx;
      const dz = wz - cz;
      const dSq = dx * dx + dz * dz;
      if (dSq < r * r) {
        this.hitObstacleThisStep = true;
        if (dSq > 1e-6) {
          const d = Math.sqrt(dSq);
          const pen = r - d;
          const nx = dx / d;
          const nz = dz / d;
          wx += nx * pen;
          wz += nz * pen;
          const into = this.staggerVelX * nx + this.staggerVelZ * nz;
          if (into < 0) {
            this.staggerVelX -= into * nx;
            this.staggerVelZ -= into * nz;
          }
        } else {
          const penL = Math.abs(wx - box.minX);
          const penR = Math.abs(box.maxX - wx);
          const penF = Math.abs(wz - box.minZ);
          const penB = Math.abs(box.maxZ - wz);
          const m = Math.min(penL, penR, penF, penB);
          if (m === penL) wx = box.minX - r;
          else if (m === penR) wx = box.maxX + r;
          else if (m === penF) wz = box.minZ - r;
          else wz = box.maxZ + r;
        }
      }
    }

    // 2. Swinging doors (push open if staggered into door, and block penetration at hinge limits)
    for (let i = 0; i < this.doors.length; i++) {
      const door = this.doors[i];
      if (this.baseY + 1.82 <= door.baseY || this.baseY >= door.baseY + door.height) continue;
      let c = Math.cos(door.angle);
      let s = Math.sin(door.angle);
      let leafX = door.closedDirX * c + door.closedDirZ * s;
      let leafZ = -door.closedDirX * s + door.closedDirZ * c;
      let normX = leafZ;
      let normZ = -leafX;

      let relX = wx - door.hingeX;
      let relZ = wz - door.hingeZ;
      let proj = relX * leafX + relZ * leafZ;
      const minDist = r + door.thickness * 0.5;
      const clampProj = THREE.MathUtils.clamp(proj, 0, door.width);
      const closestX = door.hingeX + leafX * clampProj;
      const closestZ = door.hingeZ + leafZ * clampProj;
      const dx = wx - closestX;
      const dz = wz - closestZ;
      const dist = Math.hypot(dx, dz);

      if (dist < minDist) {
        const sideSign = relX * normX + relZ * normZ >= 0 ? 1 : -1;
        const nx = dist > 1e-5 ? dx / dist : normX * sideSign;
        const nz = dist > 1e-5 ? dz / dist : normZ * sideSign;
        const pen = minDist - dist;
        const pushAlongNorm = -(nx * normX + nz * normZ);
        const leverage = Math.max(0.28, clampProj);

        if (clampProj > 0.12 && Math.abs(pushAlongNorm) > 0.2) {
          const prevAngle = door.angle;
          const swingStep = (pushAlongNorm * pen * 1.1) / leverage;
          door.angle = THREE.MathUtils.clamp(prevAngle + swingStep, door.minAngle, door.maxAngle);
          door.pivot.rotation.y = door.angle;

          const inwardSpeed = -(this.staggerVelX * nx + this.staggerVelZ * nz);
          if (inwardSpeed > 0) {
            const targetAngVel = (pushAlongNorm * inwardSpeed * 1.15) / leverage;
            if (pushAlongNorm > 0) {
              door.angularVel = Math.max(door.angularVel, targetAngVel);
            } else {
              door.angularVel = Math.min(door.angularVel, targetAngVel);
            }
            const resist = Math.abs(door.angle - prevAngle) > 1e-5 ? 0.25 : 1.0;
            this.staggerVelX += nx * inwardSpeed * resist;
            this.staggerVelZ += nz * inwardSpeed * resist;
          }
        }

        // Re-evaluate leaf position after swinging and guarantee dummy stays clear of door slab
        c = Math.cos(door.angle);
        s = Math.sin(door.angle);
        leafX = door.closedDirX * c + door.closedDirZ * s;
        leafZ = -door.closedDirX * s + door.closedDirZ * c;
        normX = leafZ;
        normZ = -leafX;
        relX = wx - door.hingeX;
        relZ = wz - door.hingeZ;
        const r2 = THREE.MathUtils.clamp(relX * leafX + relZ * leafZ, 0, door.width);
        const cx2 = door.hingeX + leafX * r2;
        const cz2 = door.hingeZ + leafZ * r2;
        const dx2 = wx - cx2;
        const dz2 = wz - cz2;
        const dist2 = Math.hypot(dx2, dz2);
        if (dist2 < minDist) {
          this.hitObstacleThisStep = true;
          const sideSign2 = relX * normX + relZ * normZ >= 0 ? 1 : -1;
          const nx2 = dist2 > 1e-5 ? dx2 / dist2 : normX * sideSign2;
          const nz2 = dist2 > 1e-5 ? dz2 / dist2 : normZ * sideSign2;
          const remPen = minDist - dist2;
          wx += nx2 * remPen;
          wz += nz2 * remPen;
          const into2 = this.staggerVelX * nx2 + this.staggerVelZ * nz2;
          if (into2 < 0) {
            this.staggerVelX -= into2 * nx2;
            this.staggerVelZ -= into2 * nz2;
          }
        }
      }
    }

    const rawWx = this.homeX + this.staggerX;
    const rawWz = this.homeZ + this.staggerZ;
    const clampedWx = THREE.MathUtils.clamp(wx, -44, 44);
    const clampedWz = THREE.MathUtils.clamp(wz, -44, 44);
    const pushX = clampedWx - rawWx;
    const pushZ = clampedWz - rawWz;
    if (Math.abs(pushX) > 1e-6 || Math.abs(pushZ) > 1e-6) {
      this.homeX += pushX;
      this.homeZ += pushZ;
      const pLen = Math.hypot(pushX, pushZ);
      if (pLen > 1e-6) {
        const nx = pushX / pLen;
        const nz = pushZ / pLen;
        const intoBack = this.backStepVelX * nx + this.backStepVelZ * nz;
        if (intoBack < 0) {
          this.backStepVelX -= intoBack * nx;
          this.backStepVelZ -= intoBack * nz;
        }
      }
    }
    this.staggerX = clampedWx - this.homeX;
    this.staggerZ = clampedWz - this.homeZ;
  }

  private applyPose(): void {
    const j = this.joints;
    const breathe = Math.sin(this.clock * 2.4) * 0.012;
    const stanceSway = Math.sin(this.clock * 1.45) * 0.018;

    const fwdX = Math.sin(this.yaw);
    const fwdZ = Math.cos(this.yaw);
    const leftX = Math.cos(this.yaw);
    const leftZ = -Math.sin(this.yaw);
    const stagAlongFwd = this.staggerX * fwdX + this.staggerZ * fwdZ;
    const stagAlongLeft = this.staggerX * leftX + this.staggerZ * leftZ;

    const crouchAmt = Math.max(0, -this.hipDrop);
    const tiltAbs = Math.hypot(this.tiltFwd, this.tiltLeft);
    const legBuckleDrop = Math.max(this.legBuckleL, this.legBuckleR) * 0.14;
    const kneeFlex = 0.24 + crouchAmt * 2.25 + tiltAbs * 0.42;

    j.root.position.set(this.homeX + this.staggerX, this.baseY, this.homeZ + this.staggerZ);
    j.root.rotation.set(0, this.yaw + this.yawOffset, 0);

    const liverDown = this.liverFallProgress * this.liverFallProgress;
    const gb = this.guardBlend * this.guardBlend * (3 - 2 * this.guardBlend);

    const rockShiftZ = this.tiltFwd * 0.24;
    const rockShiftX = this.tiltLeft * 0.20 + (this.legBuckleL - this.legBuckleR) * 0.06;
    const rockSinkY = Math.min(0.14, (this.tiltFwd * this.tiltFwd + this.tiltLeft * this.tiltLeft) * 0.48);
    const stumbleBounce = Math.abs(Math.sin(this.stumbleCycle)) * 0.032 * this.stumbleWeight;
    const standY = THREE.MathUtils.lerp(
      0.938,
      0.91 - crouchAmt * 0.65 - legBuckleDrop - rockSinkY - stumbleBounce + this.upPop + breathe * 0.25,
      gb
    );
    j.rollPivot.position.set(
      rockShiftX,
      THREE.MathUtils.lerp(standY, 0.26, liverDown),
      rockShiftZ
    );
    j.rollPivot.rotation.set(liverDown * 1.32, 0, liverDown * 0.42);

    const stumbleStep = Math.sin(this.stumbleCycle) * this.stumbleWeight;
    const pelvisHipTilt = (this.legBuckleL - this.legBuckleR) * 0.22;

    j.pelvis.position.set(0, 0, 0);
    j.pelvis.rotation.set(
      (0.04 + crouchAmt * 0.35 + this.tiltFwd * 0.56) * gb,
      THREE.MathUtils.lerp(-0.11, 0.16 + this.torsoYaw * 0.26 + stanceSway - stumbleStep * 0.14, gb),
      (-this.tiltLeft * 0.48 + this.torsoRoll * 0.2 + pelvisHipTilt) * gb
    );

    j.spine.rotation.set(
      THREE.MathUtils.lerp(
        0.015,
        0.06 + this.tiltFwd * 0.24 + this.torsoPitch * 0.48 + liverDown * 0.55,
        gb
      ),
      THREE.MathUtils.lerp(0.055, this.torsoYaw * 0.44, gb),
      (-this.tiltLeft * 0.24 + this.torsoRoll * 0.42 - liverDown * 0.18) * gb
    );
    j.chest.rotation.set(
      THREE.MathUtils.lerp(
        0.019,
        0.08 + this.tiltFwd * 0.24 + this.torsoPitch * 0.56 + breathe + liverDown * 0.45,
        gb
      ),
      THREE.MathUtils.lerp(0.055, -0.08 + this.torsoYaw * 0.60, gb),
      (-this.tiltLeft * 0.24 + this.torsoRoll * 0.46 - liverDown * 0.15) * gb
    );

    j.neck.rotation.set(
      (0.06 + this.headPitch * 0.38) * gb,
      this.headYaw * 0.36 * gb,
      this.headRoll * 0.36 * gb
    );
    j.head.rotation.set(
      (0.05 + this.headPitch * 0.64) * gb,
      THREE.MathUtils.lerp(0.03, this.headYaw * 0.66, gb),
      this.headRoll * 0.66 * gb
    );

    const flinch = this.guardDrop;
    const bodyTuck = Math.max(0, -flinch);
    const guardOpen = Math.max(0, flinch);
    const hurtBlend = this.hurtHoldTimer > 0 ? Math.min(1, this.hurtHoldTimer * 2.2) : 0;
    const clutchLiver = this.hurtZone === 'liver' ? hurtBlend : 0;
    const clutchBody = this.hurtZone === 'body' ? hurtBlend : 0;
    const clutchHead = this.hurtZone === 'head' ? hurtBlend : 0;
    const panicMix = THREE.MathUtils.clamp(
      Math.max(this.panicBalanceTimer / 0.55, this.balanceLoss * 0.95),
      0,
      1
    );
    const armFlailBal = this.stumbleWeight * 0.36 + panicMix * 0.55;
    const panicArmWave = Math.sin(this.stumbleCycle * 1.45) * panicMix * 0.58;

    j.leftShoulder.rotation.set(
      THREE.MathUtils.lerp(
        0.025,
        -0.78 +
          guardOpen * 0.54 +
          bodyTuck * 0.25 +
          this.armShockL * 0.44 +
          breathe * 1.2 +
          clutchBody * 0.38 -
          clutchHead * 0.45 -
          armFlailBal * Math.max(0, stumbleStep) +
          panicArmWave,
        gb
      ),
      (0.28 - guardOpen * 0.22 + this.armShockL * 0.28 + clutchBody * 0.35) * gb,
      THREE.MathUtils.lerp(
        0.08,
        0.24 + guardOpen * 0.44 - bodyTuck * 0.16 + this.armShockL * 0.72 + armFlailBal - clutchBody * 0.22,
        gb
      )
    );
    j.leftElbow.rotation.set(
      THREE.MathUtils.lerp(
        -0.26,
        -1.58 +
          guardOpen * 0.64 +
          panicMix * 0.52 -
          bodyTuck * 0.38 +
          this.armShockL * 0.56 -
          clutchBody * 0.25 -
          clutchHead * 0.35,
        gb
      ),
      0.15 * gb,
      -0.22 * gb
    );
    j.leftHand.rotation.set(0, 0, 0.18 * gb);

    j.rightShoulder.rotation.set(
      THREE.MathUtils.lerp(
        -0.035,
        -0.84 +
          guardOpen * 0.56 +
          bodyTuck * 0.25 +
          this.armShockR * 0.44 -
          breathe * 1.2 +
          (clutchLiver + clutchBody) * 0.48 -
          armFlailBal * Math.max(0, -stumbleStep) -
          panicArmWave,
        gb
      ),
      (-0.32 + guardOpen * 0.22 - this.armShockR * 0.28 + clutchLiver * 0.62 - clutchBody * 0.35) * gb,
      THREE.MathUtils.lerp(
        -0.08,
        -0.22 - guardOpen * 0.44 + bodyTuck * 0.16 - this.armShockR * 0.72 - armFlailBal + clutchLiver * 0.45 + clutchBody * 0.22,
        gb
      )
    );
    j.rightElbow.rotation.set(
      THREE.MathUtils.lerp(
        -0.22,
        -1.68 +
          guardOpen * 0.66 +
          panicMix * 0.52 -
          bodyTuck * 0.38 +
          this.armShockR * 0.56 -
          (clutchLiver + clutchBody) * 0.32,
        gb
      ),
      -0.18 * gb,
      0.22 * gb
    );
    j.rightHand.rotation.set(0, 0, -0.18 * gb);

    // Baseline FK leg fallback (overridden cleanly by 2-Bone Foot IK below)
    const stepShift = THREE.MathUtils.clamp(-stagAlongFwd * 0.45, -0.26, 0.38) + stumbleStep * 0.44;
    const latStep = THREE.MathUtils.clamp(stagAlongLeft * 0.38, -0.24, 0.24);
    const backTiltComp = Math.max(0, -this.tiltFwd) * 0.38;
    const lStumbleLift = Math.max(0, stumbleStep) * 0.34;
    const rStumbleLift = Math.max(0, -stumbleStep) * 0.34;

    j.leftHip.rotation.set(
      THREE.MathUtils.lerp(
        -0.055,
        -0.26 - kneeFlex * 0.45 + stepShift * 0.62 + backTiltComp - this.legBuckleL * 0.68 - lStumbleLift * 0.45,
        gb
      ),
      0.08 * gb,
      THREE.MathUtils.lerp(0.024, 0.08 - latStep * 0.48 + this.tiltLeft * 0.24 + this.legBuckleL * 0.18, gb)
    );
    j.leftKnee.rotation.set(
      THREE.MathUtils.lerp(
        0.10,
        kneeFlex + 0.04 + Math.abs(stepShift) * 0.32 - backTiltComp * 0.42 + this.legBuckleL * 1.15 + lStumbleLift * 0.75,
        gb
      ),
      0,
      0
    );
    j.leftFoot.rotation.set(
      (-kneeFlex * 0.52 + 0.22 - this.legBuckleL * 0.42 - this.upPop * 3.8) * gb,
      0,
      -0.06 * gb
    );

    j.rightHip.rotation.set(
      THREE.MathUtils.lerp(
        0.055,
        0.06 - kneeFlex * 0.42 - stepShift * 0.78 - backTiltComp * 0.3 - this.legBuckleR * 0.68 - rStumbleLift * 0.45,
        gb
      ),
      -0.14 * gb,
      THREE.MathUtils.lerp(-0.024, -0.08 - latStep * 0.48 + this.tiltLeft * 0.24 - this.legBuckleR * 0.18, gb)
    );
    j.rightKnee.rotation.set(
      THREE.MathUtils.lerp(
        0.07,
        kneeFlex + 0.06 + Math.abs(stepShift) * 0.36 + backTiltComp * 0.42 + this.legBuckleR * 1.15 + rStumbleLift * 0.75,
        gb
      ),
      0,
      0
    );
    j.rightFoot.rotation.set(
      (-kneeFlex * 0.55 - 0.10 - this.legBuckleR * 0.42 - this.upPop * 4.2) * gb,
      0,
      0.06 * gb
    );

    // 2-Bone Analytical Foot IK with reach-aware pelvis height adjustment
    const ikWeight = (1 - liverDown) * (0.35 + 0.65 * gb);
    if (ikWeight > 0.01) {
      this._lAnkleTargetWorld.set(
        this.lFoot.worldX,
        this.lFoot.surfaceY + DUMMY_FOOT_SOLE_HEIGHT + this.lFoot.liftY + this.legBuckleL * 0.04,
        this.lFoot.worldZ
      );
      this._rAnkleTargetWorld.set(
        this.rFoot.worldX,
        this.rFoot.surfaceY + DUMMY_FOOT_SOLE_HEIGHT + this.rFoot.liftY + this.legBuckleR * 0.04,
        this.rFoot.worldZ
      );

      j.root.updateMatrixWorld(true);
      j.leftHip.getWorldPosition(this._lHipWorld);
      j.rightHip.getWorldPosition(this._rHipWorld);

      const comfortReach = DUMMY_THIGH_LEN + DUMMY_SHIN_LEN - 0.025;
      const dXZ_L = Math.hypot(
        this._lAnkleTargetWorld.x - this._lHipWorld.x,
        this._lAnkleTargetWorld.z - this._lHipWorld.z
      );
      const dXZ_R = Math.hypot(
        this._rAnkleTargetWorld.x - this._rHipWorld.x,
        this._rAnkleTargetWorld.z - this._rHipWorld.z
      );
      const maxDropL = Math.sqrt(Math.max(0.04, comfortReach * comfortReach - dXZ_L * dXZ_L));
      const maxDropR = Math.sqrt(Math.max(0.04, comfortReach * comfortReach - dXZ_R * dXZ_R));
      const neededDropL = this._lAnkleTargetWorld.y + maxDropL - this._lHipWorld.y;
      const neededDropR = this._rAnkleTargetWorld.y + maxDropR - this._rHipWorld.y;
      const curbPelvisDrop = Math.min(0.16, Math.min(this.lFoot.surfaceY, this.rFoot.surfaceY) - this.baseY) * 0.85;
      const desiredIkDrop = THREE.MathUtils.clamp(
        Math.min(curbPelvisDrop, neededDropL, neededDropR),
        -0.34,
        0.16
      );
      this.pelvisIkDrop = THREE.MathUtils.lerp(this.pelvisIkDrop, desiredIkDrop, 0.35);
      const activeDrop = Math.min(this.pelvisIkDrop, desiredIkDrop);

      j.rollPivot.position.y += activeDrop * (1 - liverDown);
      j.root.updateMatrixWorld(true);

      const rootEffYaw = this.yaw + this.yawOffset;
      this.applyDummyLegIK(
        j.root,
        j.pelvis,
        j.leftHip,
        j.leftKnee,
        j.leftFoot,
        this._lAnkleTargetWorld,
        1,
        ikWeight,
        (this.lFoot.stepping ? 0.82 : 0.95) * ikWeight,
        this.lFoot.pitch * (1 - liverDown),
        shortestAngleDiffRad(rootEffYaw, this.lFoot.worldYaw),
        0.06
      );
      this.applyDummyLegIK(
        j.root,
        j.pelvis,
        j.rightHip,
        j.rightKnee,
        j.rightFoot,
        this._rAnkleTargetWorld,
        -1,
        ikWeight,
        (this.rFoot.stepping ? 0.82 : 0.95) * ikWeight,
        this.rFoot.pitch * (1 - liverDown),
        shortestAngleDiffRad(rootEffYaw, this.rFoot.worldYaw),
        0.06
      );
    }

    const avgFootY = (this.lFoot.surfaceY + this.rFoot.surfaceY) * 0.5;
    j.contactShadow.position.set(rockShiftX * 0.65, avgFootY - this.baseY + 0.015, rockShiftZ * 0.65);
    j.contactShadow.scale.setScalar(1);
    (j.contactShadow.material as THREE.MeshBasicMaterial).opacity = 0.56;
  }

  private applyDummyLegIK(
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
    poleOutward = 0.05
  ): void {
    if (weight <= 0.002) return;

    hip.getWorldPosition(this._ikHipWorld);
    const safeTargetY = Math.min(targetAnkleWorld.y, this._ikHipWorld.y - 0.18);
    this._ikLocalT.set(targetAnkleWorld.x, safeTargetY, targetAnkleWorld.z);
    pelvis.worldToLocal(this._ikLocalT);

    this._ikDir.subVectors(this._ikLocalT, hip.position);
    const rawDist = this._ikDir.length();
    if (rawDist < 1e-4) return;
    this._ikDir.divideScalar(rawDist);

    const maxReach = DUMMY_THIGH_LEN + DUMMY_SHIN_LEN - 0.006;
    const dist = THREE.MathUtils.clamp(rawDist, 0.16, maxReach);

    const cosInterior = THREE.MathUtils.clamp(
      (DUMMY_THIGH_LEN * DUMMY_THIGH_LEN + DUMMY_SHIN_LEN * DUMMY_SHIN_LEN - dist * dist) /
        (2 * DUMMY_THIGH_LEN * DUMMY_SHIN_LEN),
      -1,
      1
    );
    const kneeFlex = Math.PI - Math.acos(cosInterior);

    this._ikH0.set(0, -DUMMY_THIGH_LEN - DUMMY_SHIN_LEN * Math.cos(kneeFlex), -DUMMY_SHIN_LEN * Math.sin(kneeFlex));
    this._ikA3.set(-1, 0, 0);
    this._ikA1.copy(this._ikH0).normalize();
    this._ikA2.crossVectors(this._ikA3, this._ikA1).normalize();

    const highLift = THREE.MathUtils.clamp((this._ikDir.y + 0.25) / 1.1, 0, 1);
    this._ikPole
      .set(
        sideSign * (poleOutward + highLift * 0.04),
        0.22 + highLift * 0.92,
        Math.max(0.18, 0.98 - highLift * 0.72)
      )
      .normalize();
    this._ikB1.copy(this._ikDir);
    this._ikB2.copy(this._ikPole).addScaledVector(this._ikB1, -this._ikPole.dot(this._ikB1));
    if (this._ikB2.lengthSq() < 1e-4) {
      this._ikPole.set(sideSign * 0.05, 0.98, 0.08).normalize();
      this._ikB2.copy(this._ikPole).addScaledVector(this._ikB1, -this._ikPole.dot(this._ikB1));
    }
    this._ikB2.normalize();
    this._ikB3.crossVectors(this._ikB1, this._ikB2).normalize();

    this._ikMa.makeBasis(this._ikA3, this._ikA1, this._ikA2).transpose();
    this._ikMb.makeBasis(this._ikB3, this._ikB1, this._ikB2);
    this._ikR.multiplyMatrices(this._ikMb, this._ikMa);
    this._ikQuat.setFromRotationMatrix(this._ikR);

    hip.quaternion.slerp(this._ikQuat, weight);
    knee.rotation.x = THREE.MathUtils.lerp(knee.rotation.x, kneeFlex, weight);
    knee.rotation.y = 0;
    knee.rotation.z = 0;

    if (footLevelWeight > 0.002) {
      hip.updateMatrixWorld(true);
      root.getWorldQuaternion(this._rootWorldQ);
      knee.getWorldQuaternion(this._kneeWorldQ);
      this._footEuler.set(footPitch, footYaw, 0, 'YXZ');
      this._desiredFootWorldQ.setFromEuler(this._footEuler);
      this._desiredFootWorldQ.premultiply(this._rootWorldQ);
      this._targetFootLocalQ.copy(this._kneeWorldQ).invert().multiply(this._desiredFootWorldQ);
      foot.quaternion.slerp(this._targetFootLocalQ, footLevelWeight);
    }
  }

  public getWorldPosition(out: THREE.Vector3): THREE.Vector3 {
    return out.set(this.homeX + this.staggerX, this.baseY, this.homeZ + this.staggerZ);
  }

  public getCombatTargetPoints(outHead: THREE.Vector3, outChest: THREE.Vector3): void {
    const j = this.joints;
    j.root.updateMatrixWorld(true);
    j.head.getWorldPosition(outHead);
    this._tmpVec.set(0, 0.105, 0.02).applyQuaternion(j.head.getWorldQuaternion(this._tmpQuat));
    outHead.add(this._tmpVec);

    j.chest.getWorldPosition(outChest);
    this._tmpVec.set(0, 0.12, 0.05).applyQuaternion(j.chest.getWorldQuaternion(this._tmpQuat));
    outChest.add(this._tmpVec);
  }

  public getCombatBodyPartPoints(out: HitBodyPartPoints): void {
    const j = this.joints;
    j.root.updateMatrixWorld(true);

    j.head.getWorldPosition(out.HEAD);
    this._tmpVec.set(0, 0.105, 0.02).applyQuaternion(j.head.getWorldQuaternion(this._tmpQuat));
    out.HEAD.add(this._tmpVec);

    j.chest.getWorldPosition(out.CHEST);
    this._tmpVec.set(0, 0.11, 0.05).applyQuaternion(j.chest.getWorldQuaternion(this._tmpQuat));
    out.CHEST.add(this._tmpVec);

    j.pelvis.getWorldPosition(this._tmpVec);
    j.spine.getWorldPosition(this._tmpVecB);
    out.STOMACH.lerpVectors(this._tmpVec, this._tmpVecB, 0.65);
    this._tmpVec.set(0, 0.03, 0.07).applyQuaternion(j.spine.getWorldQuaternion(this._tmpQuat));
    out.STOMACH.add(this._tmpVec);

    j.leftElbow.getWorldPosition(out.L_ARM);
    j.leftHand.getWorldPosition(this._tmpVec);
    out.L_ARM.lerp(this._tmpVec, 0.42);

    j.rightElbow.getWorldPosition(out.R_ARM);
    j.rightHand.getWorldPosition(this._tmpVec);
    out.R_ARM.lerp(this._tmpVec, 0.42);

    j.leftHip.getWorldPosition(this._tmpVec);
    j.leftKnee.getWorldPosition(out.L_LEG);
    out.L_LEG.lerp(this._tmpVec, 0.38);

    j.rightHip.getWorldPosition(this._tmpVec);
    j.rightKnee.getWorldPosition(out.R_LEG);
    out.R_LEG.lerp(this._tmpVec, 0.38);
  }
}
