import * as THREE from 'three';
import { PlayerJoints } from '../playerModel';
import { PunchStrikeType, WorldBoxCollider } from '../types';
import { HUMANOID_BONE_SPEC } from './spec';

/**
 * Lightweight, zero-ragdoll procedural boxing guard & hit-reaction animator for the human dummy.
 * Combines the immediate full-body directional recoil & spring rebound of the pre-ragdoll dummy
 * with sharp, punch-specific head snap, torso twist/crunch, reactive guard flinch, and a
 * grounded knockback stagger step—with zero ragdoll physics while alive.
 */
export class HumanDummyBoxingStance {
  private readonly joints: PlayerJoints;
  private homeX: number;
  private baseY: number;
  private homeZ: number;
  private yaw: number;
  private readonly colliders: WorldBoxCollider[];

  private clock = 0;

  // Pre-ragdoll style full-body directional rock (world impulse projected to local Fwd/Left)
  private tiltFwd = 0;
  private tiltFwdVel = 0;
  private tiltLeft = 0;
  private tiltLeftVel = 0;

  // Grounded knockback stagger step offset in world X/Z (springs smoothly back to home anchor)
  private staggerX = 0;
  private staggerZ = 0;
  private staggerVelX = 0;
  private staggerVelZ = 0;
  private staggerHoldTimer = 0;

  // 2nd-order damped spring channels (head whip, torso twist/crunch, reactive guard & stance absorb)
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

  private hipDrop = 0;
  private hipDropVel = 0;
  private upPop = 0;
  private upPopVel = 0;
  private comboHeat = 0;
  private hurtHoldTimer = 0;
  private hurtZone: 'none' | 'head' | 'liver' | 'body' = 'none';
  private liverDowned = false;
  private liverFallProgress = 0;
  private guardBlend = 1;

  private readonly _tmpVec = new THREE.Vector3();
  private readonly _tmpQuat = new THREE.Quaternion();

  constructor(
    joints: PlayerJoints,
    x: number,
    baseY: number,
    z: number,
    yaw: number,
    colliders: WorldBoxCollider[] = []
  ) {
    this.joints = joints;
    this.homeX = x;
    this.baseY = baseY;
    this.homeZ = z;
    this.yaw = yaw;
    this.colliders = colliders;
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
    this.guardBlend = smoothGuardRaise ? 0 : 1;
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

    j.root.position.set(this.homeX, this.baseY, this.homeZ);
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
    strikeType?: PunchStrikeType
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

    const hitAlongFwd = wx * fwdX + wz * fwdZ; // negative when punched in face from front
    const hitAlongLeft = wx * leftX + wz * leftZ; // positive when knocked toward dummy's left

    // Gentle body rock if player walks into dummy without punching
    if (!strikeType) {
      const bump = THREE.MathUtils.clamp(strength * 0.65, 0.35, 1.8);
      this.tiltFwdVel += hitAlongFwd * bump * 1.15;
      this.tiltLeftVel += hitAlongLeft * bump * 1.15;
      this.torsoPitchVel += hitAlongFwd * bump * 0.7;
      this.torsoRollVel -= hitAlongLeft * bump * 0.7;
      this.staggerVelX += wx * bump * 0.45;
      this.staggerVelZ += wz * bump * 0.45;
      return false;
    }

    // Track hurt-spot clutching without overriding real death ragdoll
    if (strikeType === 'RIGHT_BODY_HOOK' || strikeType === 'LEFT_BODY_HOOK' || !isHigh) {
      this.hurtZone = 'body';
      this.hurtHoldTimer = 0.7;
    } else if (strength >= 4.2) {
      this.hurtZone = 'head';
      this.hurtHoldTimer = 0.55;
    }

    const isJab = strikeType === 'JAB';
    const isUppercut = strikeType === 'RIGHT_UPPERCUT' || strikeType === 'LEFT_UPPERCUT';
    const isOverhand = strikeType === 'RIGHT_OVERHAND' || strikeType === 'LEFT_OVERHAND';
    const isBodyHook = strikeType === 'RIGHT_BODY_HOOK' || strikeType === 'LEFT_BODY_HOOK';
    const isHook =
      strikeType === 'RIGHT_HOOK' ||
      strikeType === 'LEFT_HOOK' ||
      strikeType === 'RIGHT_ELBOW' ||
      strikeType === 'LEFT_ELBOW';
    const isRightStrike =
      strikeType === 'RIGHT_CROSS' ||
      strikeType === 'RIGHT_HOOK' ||
      strikeType === 'RIGHT_BODY_HOOK' ||
      strikeType === 'RIGHT_OVERHAND' ||
      strikeType === 'RIGHT_UPPERCUT' ||
      strikeType === 'RIGHT_ELBOW';

    const sideSign = isRightStrike ? 1 : -1;
    const power = THREE.MathUtils.clamp(strength / 4.2, 0.65, 1.48);
    this.comboHeat = Math.min(1, this.comboHeat + (isJab ? 0.22 : 0.38));
    const comboMult = 1 + this.comboHeat * 0.28;

    // 1. Pre-ragdoll style immediate directional whole-body tilt & knockback stagger step
    const rockGain = (isJab ? 2.8 : isOverhand ? 5.6 : isHook || isUppercut ? 4.8 : 4.4) * power * comboMult;
    this.tiltFwdVel += hitAlongFwd * rockGain;
    this.tiltLeftVel += hitAlongLeft * rockGain;

    const pushSpd = (isJab ? 0.95 : isOverhand ? 2.55 : isUppercut ? 1.65 : 2.15) * power * comboMult;
    this.staggerVelX += wx * pushSpd;
    this.staggerVelZ += wz * pushSpd;
    this.staggerHoldTimer = Math.max(this.staggerHoldTimer, isJab ? 0.08 : 0.16);

    // 2. Crisp per-strike upper-body, neck, guard & leg shock reactions
    if (isBodyHook || !isHigh) {
      // Body shot: abdomen crunches forward, ribs twist away, guard clamps down over ribs, knees buckle
      this.torsoPitchVel += 11.5 * power * comboMult;
      this.torsoYawVel += sideSign * 10.5 * power * comboMult;
      this.torsoRollVel -= hitAlongLeft * 7.2 * power * comboMult;
      this.headPitchVel += 7.5 * power * comboMult;
      this.headRollVel -= sideSign * 4.5 * power * comboMult;
      this.guardDropVel -= 4.8 * power; // elbows pull down tight to protect ribs
      this.hipDropVel -= 1.8 * power;
      if (isRightStrike) {
        this.armShockLVel += 6.5 * power;
      } else {
        this.armShockRVel += 4.4 * power;
      }
      this.hipDropVel -= 1.25 * power;
    } else if (isUppercut) {
      // Uppercut: chin snaps sharply upward/back, chest arches, heels pop slightly, arms jolt open
      this.headPitchVel -= 19.5 * power * comboMult;
      this.headYawVel += sideSign * 6.2 * power * comboMult;
      this.headRollVel -= sideSign * 5.2 * power * comboMult;
      this.torsoPitchVel += hitAlongFwd * 10.5 * power * comboMult;
      this.torsoYawVel += sideSign * 5.8 * power * comboMult;
      this.guardDropVel += 7.8 * power;
      this.armShockLVel += 7.2 * power;
      this.armShockRVel += 7.2 * power;
      this.upPopVel += 0.85 * power;
    } else if (isOverhand) {
      // Overhand: heavy crashing impact—head whips down-and-sideways, knees buckle deeply, arms shock wide
      this.headPitchVel += 13.0 * power * comboMult;
      this.headYawVel += sideSign * 15.0 * power * comboMult;
      this.headRollVel -= sideSign * 12.0 * power * comboMult;
      this.torsoPitchVel += 8.5 * power * comboMult;
      this.torsoYawVel += sideSign * 11.5 * power * comboMult;
      this.torsoRollVel -= sideSign * 8.0 * power * comboMult;
      this.guardDropVel += 8.8 * power;
      this.armShockLVel += (isRightStrike ? 9.2 : 5.4) * power;
      this.armShockRVel += (isRightStrike ? 5.4 : 9.2) * power;
      this.hipDropVel -= 2.1 * power;
    } else if (isHook) {
      // Hook / elbow: violent lateral jaw snap, shoulder twist, hit-side arm flares out
      this.headYawVel += sideSign * 17.5 * power * comboMult;
      this.headRollVel -= sideSign * 10.2 * power * comboMult;
      this.headPitchVel += hitAlongFwd * 6.8 * power * comboMult;
      this.torsoYawVel += sideSign * 12.5 * power * comboMult;
      this.torsoPitchVel += hitAlongFwd * 7.2 * power * comboMult;
      this.torsoRollVel -= hitAlongLeft * 6.8 * power * comboMult;
      this.guardDropVel += 7.2 * power;
      if (isRightStrike) {
        this.armShockLVel += 9.0 * power;
        this.armShockRVel += 3.5 * power;
      } else {
        this.armShockRVel += 9.0 * power;
        this.armShockLVel += 3.5 * power;
      }
      this.hipDropVel -= 1.25 * power;
    } else {
      // Straight jab or heavy cross: head whips back along punch line, guard shocks back
      const jabScale = isJab ? 0.78 : 1.35;
      this.headPitchVel += hitAlongFwd * 14.5 * jabScale * power * comboMult;
      this.headYawVel += (hitAlongLeft * 7.8 + sideSign * 4.4) * jabScale * power * comboMult;
      this.headRollVel -= hitAlongLeft * 5.8 * jabScale * power * comboMult;
      this.torsoPitchVel += hitAlongFwd * 9.2 * jabScale * power * comboMult;
      this.torsoYawVel += sideSign * 6.8 * jabScale * power * comboMult;
      this.torsoRollVel -= hitAlongLeft * 4.8 * jabScale * power * comboMult;
      this.guardDropVel += 5.4 * jabScale * power;
      this.armShockLVel += (isJab ? 3.8 : 6.8) * power;
      this.armShockRVel += (isJab ? 3.2 : 7.2) * power;
      this.hipDropVel -= 0.95 * jabScale * power;
    }
    return false;
  }

  public step(dt: number): void {
    const safeDt = Math.min(dt, 0.033);
    if (safeDt <= 1e-6) return;
    this.clock += safeDt;
    this.comboHeat = Math.max(0, this.comboHeat - safeDt * 0.45);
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

    // Full-body directional rock (heavy GTA-style lurch/tumble)
    [this.tiltFwd, this.tiltFwdVel] = stepSpring(this.tiltFwd, this.tiltFwdVel, 42, 5.8, -0.78, 0.78);
    [this.tiltLeft, this.tiltLeftVel] = stepSpring(this.tiltLeft, this.tiltLeftVel, 42, 5.8, -0.75, 0.75);

    // Positional stagger knockback with ground friction (stays displaced like GTA 5)
    const staggerC = this.staggerHoldTimer > 0 ? 4.2 : 8.5;
    this.staggerVelX -= staggerC * this.staggerVelX * safeDt;
    this.staggerVelZ -= staggerC * this.staggerVelZ * safeDt;
    this.staggerX += this.staggerVelX * safeDt;
    this.staggerZ += this.staggerVelZ * safeDt;
    if (Math.hypot(this.staggerVelX, this.staggerVelZ) < 0.01) {
      this.staggerVelX = 0;
      this.staggerVelZ = 0;
    }
    this.clampStaggerAgainstColliders();

    // Crisp articulated upper-body & reactive arm springs
    [this.headPitch, this.headPitchVel] = stepSpring(this.headPitch, this.headPitchVel, 88, 9.8, -0.82, 0.64);
    [this.headYaw, this.headYawVel] = stepSpring(this.headYaw, this.headYawVel, 84, 9.4, -0.95, 0.95);
    [this.headRoll, this.headRollVel] = stepSpring(this.headRoll, this.headRollVel, 88, 9.8, -0.68, 0.68);

    [this.torsoPitch, this.torsoPitchVel] = stepSpring(this.torsoPitch, this.torsoPitchVel, 68, 9.0, -0.48, 0.58);
    [this.torsoYaw, this.torsoYawVel] = stepSpring(this.torsoYaw, this.torsoYawVel, 72, 9.2, -0.78, 0.78);
    [this.torsoRoll, this.torsoRollVel] = stepSpring(this.torsoRoll, this.torsoRollVel, 74, 9.4, -0.45, 0.45);

    [this.guardDrop, this.guardDropVel] = stepSpring(this.guardDrop, this.guardDropVel, 72, 9.6, -0.38, 0.92);
    [this.armShockL, this.armShockLVel] = stepSpring(this.armShockL, this.armShockLVel, 78, 9.2, -0.25, 0.95);
    [this.armShockR, this.armShockRVel] = stepSpring(this.armShockR, this.armShockRVel, 78, 9.2, -0.25, 0.95);

    [this.hipDrop, this.hipDropVel] = stepSpring(this.hipDrop, this.hipDropVel, 92, 11.8, -0.18, 0.04);
    [this.upPop, this.upPopVel] = stepSpring(this.upPop, this.upPopVel, 145, 13.5, -0.01, 0.055);

    this.applyPose();
  }

  private clampStaggerAgainstColliders(): void {
    const r = 0.34;
    let wx = this.homeX + this.staggerX;
    let wz = this.homeZ + this.staggerZ;
    for (let i = 0; i < this.colliders.length; i++) {
      const box = this.colliders[i];
      if (this.baseY + 1.82 <= box.minY || this.baseY + 0.15 >= box.maxY) continue;
      const cx = THREE.MathUtils.clamp(wx, box.minX, box.maxX);
      const cz = THREE.MathUtils.clamp(wz, box.minZ, box.maxZ);
      const dx = wx - cx;
      const dz = wz - cz;
      const dSq = dx * dx + dz * dz;
      if (dSq < r * r && dSq > 1e-6) {
        const d = Math.sqrt(dSq);
        const pen = r - d;
        wx += (dx / d) * pen;
        wz += (dz / d) * pen;
      }
    }
    this.staggerX = wx - this.homeX;
    this.staggerZ = wz - this.homeZ;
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
    const kneeFlex = 0.24 + crouchAmt * 2.25 + tiltAbs * 0.42;

    j.root.position.set(this.homeX + this.staggerX, this.baseY, this.homeZ + this.staggerZ);
    j.root.rotation.set(0, this.yaw, 0);

    const liverDown = this.liverFallProgress * this.liverFallProgress;

    const gb = this.guardBlend * this.guardBlend * (3 - 2 * this.guardBlend);

    // Shift pelvis slightly along directional tilt & lower proportionally so feet stay planted flush
    const rockShiftZ = this.tiltFwd * 0.22;
    const rockShiftX = this.tiltLeft * 0.18;
    const rockSinkY = Math.min(0.11, (this.tiltFwd * this.tiltFwd + this.tiltLeft * this.tiltLeft) * 0.46);
    const standY = THREE.MathUtils.lerp(0.938, 0.91 - crouchAmt * 0.65 - rockSinkY + this.upPop + breathe * 0.25, gb);
    j.rollPivot.position.set(
      rockShiftX,
      THREE.MathUtils.lerp(standY, 0.26, liverDown),
      rockShiftZ
    );
    j.rollPivot.rotation.set(liverDown * 1.32, 0, liverDown * 0.42);

    // Pelvis carries full-body directional tilt (+rx leans forward, -rz leans left) + hip counter-twist
    j.pelvis.position.set(0, 0, 0);
    j.pelvis.rotation.set(
      (0.04 + crouchAmt * 0.35 + this.tiltFwd * 0.56) * gb,
      THREE.MathUtils.lerp(-0.11, 0.16 + this.torsoYaw * 0.26 + stanceSway, gb),
      (-this.tiltLeft * 0.48 + this.torsoRoll * 0.2) * gb
    );

    // Spine + chest combine body rock follow-through with sharp upper-body torso snap
    j.spine.rotation.set(
      THREE.MathUtils.lerp(0.015, 0.06 + this.tiltFwd * 0.24 + this.torsoPitch * 0.46 + liverDown * 0.55, gb),
      THREE.MathUtils.lerp(0.055, this.torsoYaw * 0.42, gb),
      (-this.tiltLeft * 0.24 + this.torsoRoll * 0.4 - liverDown * 0.18) * gb
    );
    j.chest.rotation.set(
      THREE.MathUtils.lerp(0.019, 0.08 + this.tiltFwd * 0.24 + this.torsoPitch * 0.54 + breathe + liverDown * 0.45, gb),
      THREE.MathUtils.lerp(0.055, -0.08 + this.torsoYaw * 0.58, gb),
      (-this.tiltLeft * 0.24 + this.torsoRoll * 0.44 - liverDown * 0.15) * gb
    );

    // Neck + head whip cleanly on head/jaw strikes
    j.neck.rotation.set((0.06 + this.headPitch * 0.38) * gb, this.headYaw * 0.36 * gb, this.headRoll * 0.36 * gb);
    j.head.rotation.set((0.05 + this.headPitch * 0.62) * gb, THREE.MathUtils.lerp(0.03, this.headYaw * 0.64, gb), this.headRoll * 0.64 * gb);

    // Compact upright boxing guard that crisply shocks open/outward or clutches hurt spots
    const flinch = this.guardDrop;
    const bodyTuck = Math.max(0, -flinch);
    const guardOpen = Math.max(0, flinch);
    const hurtBlend = this.hurtHoldTimer > 0 ? Math.min(1, this.hurtHoldTimer * 2.2) : 0;
    const clutchLiver = this.hurtZone === 'liver' ? hurtBlend : 0;
    const clutchBody = this.hurtZone === 'body' ? hurtBlend : 0;
    const clutchHead = this.hurtZone === 'head' ? hurtBlend : 0;

    j.leftShoulder.rotation.set(
      THREE.MathUtils.lerp(0.025, -0.78 + guardOpen * 0.52 + bodyTuck * 0.25 + this.armShockL * 0.36 + breathe * 1.2 + clutchBody * 0.38 - clutchHead * 0.45, gb),
      (0.28 - guardOpen * 0.22 + this.armShockL * 0.22 + clutchBody * 0.35) * gb,
      THREE.MathUtils.lerp(0.08, 0.24 + guardOpen * 0.42 - bodyTuck * 0.16 + this.armShockL * 0.58 - clutchBody * 0.22, gb)
    );
    j.leftElbow.rotation.set(
      THREE.MathUtils.lerp(-0.26, -1.58 + guardOpen * 0.62 - bodyTuck * 0.38 + this.armShockL * 0.44 - clutchBody * 0.25 - clutchHead * 0.35, gb),
      0.15 * gb,
      -0.22 * gb
    );
    j.leftHand.rotation.set(0, 0, 0.18 * gb);

    j.rightShoulder.rotation.set(
      THREE.MathUtils.lerp(-0.035, -0.84 + guardOpen * 0.55 + bodyTuck * 0.25 + this.armShockR * 0.36 - breathe * 1.2 + (clutchLiver + clutchBody) * 0.48, gb),
      (-0.32 + guardOpen * 0.22 - this.armShockR * 0.22 + clutchLiver * 0.62 - clutchBody * 0.35) * gb,
      THREE.MathUtils.lerp(-0.08, -0.22 - guardOpen * 0.42 + bodyTuck * 0.16 - this.armShockR * 0.58 + clutchLiver * 0.45 + clutchBody * 0.22, gb)
    );
    j.rightElbow.rotation.set(
      THREE.MathUtils.lerp(-0.22, -1.68 + guardOpen * 0.64 - bodyTuck * 0.38 + this.armShockR * 0.44 - (clutchLiver + clutchBody) * 0.32, gb),
      -0.18 * gb,
      0.22 * gb
    );
    j.rightHand.rotation.set(0, 0, -0.18 * gb);

    // Planted athletic boxing stance legs with dynamic brace & stagger footwork
    const stepShift = THREE.MathUtils.clamp(-stagAlongFwd * 0.72, -0.22, 0.34);
    const latStep = THREE.MathUtils.clamp(stagAlongLeft * 0.35, -0.18, 0.18);
    const backTiltComp = Math.max(0, -this.tiltFwd) * 0.36;

    j.leftHip.rotation.set(
      THREE.MathUtils.lerp(-0.055, -0.26 - kneeFlex * 0.45 + stepShift * 0.55 + backTiltComp, gb),
      0.08 * gb,
      THREE.MathUtils.lerp(0.024, 0.08 - latStep * 0.45 + this.tiltLeft * 0.22, gb)
    );
    j.leftKnee.rotation.set(THREE.MathUtils.lerp(0.10, kneeFlex + 0.04 + stepShift * 0.32 - backTiltComp * 0.45, gb), 0, 0);
    j.leftFoot.rotation.set((-kneeFlex * 0.52 + 0.22 - this.upPop * 3.8) * gb, 0, -0.06 * gb);

    j.rightHip.rotation.set(
      THREE.MathUtils.lerp(0.055, 0.06 - kneeFlex * 0.42 - stepShift * 0.85 - backTiltComp * 0.3, gb),
      -0.14 * gb,
      THREE.MathUtils.lerp(-0.024, -0.08 - latStep * 0.45 + this.tiltLeft * 0.22, gb)
    );
    j.rightKnee.rotation.set(THREE.MathUtils.lerp(0.07, kneeFlex + 0.06 + Math.abs(stepShift) * 0.35 + backTiltComp * 0.45, gb), 0, 0);
    j.rightFoot.rotation.set((-kneeFlex * 0.55 - 0.10 - this.upPop * 4.2) * gb, 0, 0.06 * gb);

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
    // Offset upward along head bone +Y to skull center
    this._tmpVec.set(0, 0.105, 0.02).applyQuaternion(j.head.getWorldQuaternion(this._tmpQuat));
    outHead.add(this._tmpVec);

    j.chest.getWorldPosition(outChest);
    this._tmpVec.set(0, 0.12, 0.05).applyQuaternion(j.chest.getWorldQuaternion(this._tmpQuat));
    outChest.add(this._tmpVec);
  }
}
