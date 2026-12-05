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

/**
 * Procedural boxing guard, multi-step stagger & localized hit-reaction animator for the human dummy.
 * Combines full-body directional rock & knockback stagger steps with localized limb shocks
 * (head whip, sternum rock, gut crunch, struck arm flare, struck leg knee-buckle) and door/wall clearance.
 */
export class HumanDummyBoxingStance {
  private readonly joints: PlayerJoints;
  private homeX: number;
  private baseY: number;
  private homeZ: number;
  private yaw: number;
  private readonly colliders: WorldBoxCollider[];
  private readonly doors: SwingingDoor[];

  private clock = 0;

  // Full-body directional rock (world impulse projected to local Fwd/Left)
  private tiltFwd = 0;
  private tiltFwdVel = 0;
  private tiltLeft = 0;
  private tiltLeftVel = 0;

  // Grounded knockback stagger step offset in world X/Z
  private staggerX = 0;
  private staggerZ = 0;
  private staggerVelX = 0;
  private staggerVelZ = 0;
  private staggerHoldTimer = 0;
  private stumbleCycle = 0;
  private stumbleWeight = 0;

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

  private readonly _tmpVec = new THREE.Vector3();
  private readonly _tmpVecB = new THREE.Vector3();
  private readonly _tmpQuat = new THREE.Quaternion();

  constructor(
    joints: PlayerJoints,
    x: number,
    baseY: number,
    z: number,
    yaw: number,
    colliders: WorldBoxCollider[] = [],
    doors: SwingingDoor[] = []
  ) {
    this.joints = joints;
    this.homeX = x;
    this.baseY = baseY;
    this.homeZ = z;
    this.yaw = yaw;
    this.colliders = colliders;
    this.doors = doors;
    this.reset();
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
    this.staggerHoldTimer = 0;
    this.stumbleCycle = 0;
    this.stumbleWeight = 0;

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

    this.restoreRestOffsets();
    this.applyPose();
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
    this.staggerHoldTimer = 0;
    this.stumbleWeight = 0;
    this.guardBlend = smoothGuardRaise ? 0 : 1;
    this.clampStaggerAgainstWorld();
    this.restoreRestOffsets();
    this.applyPose();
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

    // Project incoming world impulse into dummy local frame (+Z forward, +X left)
    const fwdX = Math.sin(this.yaw);
    const fwdZ = Math.cos(this.yaw);
    const leftX = Math.cos(this.yaw);
    const leftZ = -Math.sin(this.yaw);

    const hitAlongFwd = wx * fwdX + wz * fwdZ; // negative when punched from front
    const hitAlongLeft = wx * leftX + wz * leftZ; // positive when knocked toward dummy's left

    // Body shove / door sweep without punch strikeType
    if (!strikeType) {
      const bump = THREE.MathUtils.clamp(strength * 0.95, 0.45, 2.6);
      this.tiltFwdVel += hitAlongFwd * bump * 1.45;
      this.tiltLeftVel += hitAlongLeft * bump * 1.45;
      this.torsoPitchVel += hitAlongFwd * bump * 1.05;
      this.torsoRollVel -= hitAlongLeft * bump * 0.95;
      this.staggerVelX += wx * bump * 0.72;
      this.staggerVelZ += wz * bump * 0.72;
      this.staggerHoldTimer = Math.max(this.staggerHoldTimer, 0.14);
      this.stumbleWeight = Math.min(1, this.stumbleWeight + bump * 0.25);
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
      strikeType === 'RIGHT_ELBOW';

    const sideSign = isRightStrike ? 1 : -1;
    const power = THREE.MathUtils.clamp(strength / 3.7, 0.85, 1.85);
    this.comboHeat = Math.min(1, this.comboHeat + (isJab ? 0.25 : 0.42));
    const comboMult = 1 + this.comboHeat * 0.36;

    // 1. Strong upper-body directional rock + planted-pocket weight shift (never backs away out of reach)
    const rockGain =
      (isJab
        ? 4.0
        : isOverhand
        ? 7.8
        : isShovelHook
        ? 6.8
        : isHook || isUppercut || isBodyHook || isBodyCross
        ? 6.5
        : 5.8) *
      power *
      comboMult;
    this.tiltFwdVel += hitAlongFwd * rockGain;
    this.tiltLeftVel += hitAlongLeft * rockGain;

    // Micro in-pocket weight shift only (no backward skating away from the boxer)
    const microShift = (isJab ? 0.35 : isOverhand ? 0.85 : 0.65) * power;
    this.staggerVelX += wx * microShift;
    this.staggerVelZ += wz * microShift;
    this.staggerHoldTimer = Math.max(this.staggerHoldTimer, 0.10);
    this.stumbleWeight = Math.min(1, this.stumbleWeight + (isJab ? 0.38 : 0.78));

    // 2. Localized limb & region impulses based on exact struck body part + punch archetype
    if (part === 'L_LEG' || part === 'R_LEG') {
      // Low shot sweeps & buckles the struck leg, drops pelvis toward hit side, flairs arms for balance
      const isLeftLeg = part === 'L_LEG';
      if (isLeftLeg) {
        this.legBuckleLVel += 12.5 * power * comboMult;
        this.legBuckleRVel += 2.6 * power;
      } else {
        this.legBuckleRVel += 12.5 * power * comboMult;
        this.legBuckleLVel += 2.6 * power;
      }
      this.hipDropVel -= 2.45 * power * comboMult;
      this.torsoRollVel += (isLeftLeg ? -1 : 1) * 8.5 * power;
      this.torsoPitchVel += 6.2 * power;
      this.torsoYawVel += (isLeftLeg ? -1 : 1) * 7.8 * power;
      this.headRollVel += (isLeftLeg ? 1 : -1) * 5.2 * power;
      this.guardDropVel += 6.4 * power;
      this.armShockLVel += 7.5 * power;
      this.armShockRVel += 7.5 * power;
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
      // Overhand to HEAD: massive downward/sideways whip, guard smashed wide, knees sag deeply
      this.headPitchVel += 16.5 * power * comboMult;
      this.headYawVel += sideSign * 18.8 * power * comboMult;
      this.headRollVel -= sideSign * 14.5 * power * comboMult;
      this.torsoPitchVel += 10.8 * power * comboMult;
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
      this.headPitchVel += hitAlongFwd * 8.4 * power * comboMult;
      this.torsoYawVel += sideSign * 15.2 * power * comboMult;
      this.torsoPitchVel += hitAlongFwd * 8.8 * power * comboMult;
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
    return false;
  }

  public step(dt: number): void {
    const safeDt = Math.min(dt, 0.033);
    if (safeDt <= 1e-6) return;
    this.clock += safeDt;
    this.comboHeat = Math.max(0, this.comboHeat - safeDt * 0.42);
    if (this.hurtHoldTimer > 0) {
      this.hurtHoldTimer = Math.max(0, this.hurtHoldTimer - safeDt);
      if (this.hurtHoldTimer === 0) this.hurtZone = 'none';
    }
    if (this.staggerHoldTimer > 0) {
      this.staggerHoldTimer = Math.max(0, this.staggerHoldTimer - safeDt);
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

    // Full-body directional rock
    [this.tiltFwd, this.tiltFwdVel] = stepSpring(this.tiltFwd, this.tiltFwdVel, 38, 5.4, -0.84, 0.84);
    [this.tiltLeft, this.tiltLeftVel] = stepSpring(this.tiltLeft, this.tiltLeftVel, 38, 5.4, -0.80, 0.80);

    // Planted-pocket spring-return: shifts weight subtly in place and rebounds back into pocket without backing up
    const kPocket = 28.0;
    const cPocket = 9.5;
    this.staggerVelX += (-kPocket * this.staggerX - cPocket * this.staggerVelX) * safeDt;
    this.staggerVelZ += (-kPocket * this.staggerZ - cPocket * this.staggerVelZ) * safeDt;
    this.staggerX += this.staggerVelX * safeDt;
    this.staggerZ += this.staggerVelZ * safeDt;
    const stagOffMag = Math.hypot(this.staggerX, this.staggerZ);
    if (stagOffMag > 0.13) {
      const cap = 0.13 / stagOffMag;
      this.staggerX *= cap;
      this.staggerZ *= cap;
    }
    const stagSpd = Math.hypot(this.staggerVelX, this.staggerVelZ);
    if (stagOffMag < 0.002 && stagSpd < 0.01) {
      this.staggerX = 0;
      this.staggerZ = 0;
      this.staggerVelX = 0;
      this.staggerVelZ = 0;
    }
    if (stagSpd > 0.08 || this.comboHeat > 0.1 || this.stumbleWeight > 0.05) {
      this.stumbleCycle += (5.2 + stagSpd * 3.4 + this.comboHeat * 2.2) * safeDt;
    }
    const targetStumble = THREE.MathUtils.clamp(
      Math.max(stagSpd / 1.15, this.comboHeat * 0.72),
      0,
      1
    );
    this.stumbleWeight = THREE.MathUtils.damp(
      this.stumbleWeight,
      targetStumble,
      targetStumble > this.stumbleWeight ? 11 : 5.4,
      safeDt
    );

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

    this.applyPose();
  }

  private clampStaggerAgainstWorld(): void {
    const r = 0.34;
    let wx = this.homeX + this.staggerX;
    let wz = this.homeZ + this.staggerZ;

    // 1. Box colliders
    for (let i = 0; i < this.colliders.length; i++) {
      const box = this.colliders[i];
      if (this.baseY + 1.82 <= box.minY || this.baseY + 0.15 >= box.maxY) continue;
      const cx = THREE.MathUtils.clamp(wx, box.minX, box.maxX);
      const cz = THREE.MathUtils.clamp(wz, box.minZ, box.maxZ);
      const dx = wx - cx;
      const dz = wz - cz;
      const dSq = dx * dx + dz * dz;
      if (dSq < r * r) {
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

    this.staggerX = THREE.MathUtils.clamp(wx, -44, 44) - this.homeX;
    this.staggerZ = THREE.MathUtils.clamp(wz, -44, 44) - this.homeZ;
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
    j.root.rotation.set(0, this.yaw, 0);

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
    const armFlailBal = this.stumbleWeight * 0.32;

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
          armFlailBal * Math.max(0, stumbleStep),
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
        -1.58 + guardOpen * 0.64 - bodyTuck * 0.38 + this.armShockL * 0.56 - clutchBody * 0.25 - clutchHead * 0.35,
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
          armFlailBal * Math.max(0, -stumbleStep),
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
        -1.68 + guardOpen * 0.66 - bodyTuck * 0.38 + this.armShockR * 0.56 - (clutchLiver + clutchBody) * 0.32,
        gb
      ),
      -0.18 * gb,
      0.22 * gb
    );
    j.rightHand.rotation.set(0, 0, -0.18 * gb);

    // Dynamic staggering footwork + localized knee-buckle reactions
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

    j.contactShadow.position.set(rockShiftX * 0.65, 0.015, rockShiftZ * 0.65);
    j.contactShadow.scale.setScalar(1);
    (j.contactShadow.material as THREE.MeshBasicMaterial).opacity = 0.56;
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
