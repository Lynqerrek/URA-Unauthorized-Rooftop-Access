import * as THREE from 'three';
import { KickObstacleHit, PhysicsEngine } from '../physics';
import { HitBodyPart, HitBodyPartPoints } from '../types';
import { TargetLockController } from './targetLock';
import {
  CombatContext,
  CombatRuntimeState,
  createHitBodyPartPoints,
  HIT_BODY_PARTS,
  PUNCH_BODY_DAMAGE_TABLE,
} from './types';

/**
 * Evaluates strike collision: samples active striking joint world position,
 * scores multi-part dummy hits, detects wall/box/door impacts on kicks,
 * applies physique-scaled damage, combo telemetry, directional impulses,
 * hit-stop, camera recoil, and stamina cost.
 */
export class ImpactEvaluator {
  private readonly combatPartsTmp: HitBodyPartPoints = createHitBodyPartPoints();
  private readonly combatFistWorldTmp = new THREE.Vector3();
  private readonly combatKneeWorldTmp = new THREE.Vector3();
  private readonly combatShinWorldTmp = new THREE.Vector3();
  private readonly combatTipWorldTmp = new THREE.Vector3();
  private readonly combatImpactPtTmp = new THREE.Vector3();
  private readonly combatHipOriginTmp = new THREE.Vector3();
  private readonly combatProbeEndTmp = new THREE.Vector3();
  private readonly kickObstacleHitTmp: KickObstacleHit = {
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

  public evaluateLegStrikeStep(
    state: CombatRuntimeState,
    targetLock: TargetLockController,
    physics: PhysicsEngine,
    ctx: CombatContext,
    p: number,
    hitPeak: number
  ): void {
    if (!ctx.grounded || state.punchHitApplied) return;

    const hit = this.runStrikeEvaluation(
      state,
      targetLock,
      physics,
      ctx,
      p >= hitPeak,
      p >= 0.20,
      p >= 0.45
    );
    if (hit || p >= 0.45) {
      state.punchHitApplied = true;
    }
  }

  public evaluatePunchImpact(
    state: CombatRuntimeState,
    targetLock: TargetLockController,
    physics: PhysicsEngine,
    ctx: CombatContext
  ): void {
    if (!ctx.grounded || state.punchHitApplied) return;
    state.punchHitApplied = true;
    this.runStrikeEvaluation(state, targetLock, physics, ctx, true, true, true);
  }

  private runStrikeEvaluation(
    state: CombatRuntimeState,
    targetLock: TargetLockController,
    physics: PhysicsEngine,
    ctx: CombatContext,
    allowFullRangeDummy: boolean,
    allowEarlyDummyTouch: boolean,
    allowWhiffStamina: boolean
  ): boolean {
    const fwdX = Math.sin(ctx.currentRotation);
    const fwdZ = Math.cos(ctx.currentRotation);
    const leftX = Math.cos(ctx.currentRotation);
    const leftZ = -Math.sin(ctx.currentRotation);
    const muscleFactor = THREE.MathUtils.clamp(ctx.muscle / 100, 0, 1);
    const punchHeightBottom = ctx.pos.y - 0.15;
    const punchHeightTop = ctx.pos.y + (ctx.crouching ? 1.25 : 1.92);

    const isElbow = state.punchType === 'RIGHT_ELBOW' || state.punchType === 'LEFT_ELBOW';
    const isJab = state.punchType === 'JAB';
    const isBodyCross = state.punchType === 'RIGHT_BODY_CROSS';
    const isShovelHook = state.punchType === 'LEFT_SHOVEL_HOOK';
    const isOverhand =
      state.punchType === 'RIGHT_OVERHAND' || state.punchType === 'LEFT_OVERHAND';
    const isUppercut =
      state.punchType === 'RIGHT_UPPERCUT' || state.punchType === 'LEFT_UPPERCUT';
    const isBodyHook =
      state.punchType === 'RIGHT_BODY_HOOK' ||
      state.punchType === 'LEFT_BODY_HOOK' ||
      isShovelHook;
    const isHook =
      state.punchType === 'RIGHT_HOOK' || state.punchType === 'LEFT_HOOK' || isBodyHook;
    const isFrontPushKick = state.punchType === 'FRONT_PUSH_KICK';
    const isRoundhouseKick = state.punchType === 'ROUNDHOUSE_KICK';
    const isLowLegKick = state.punchType === 'LOW_LEG_KICK';
    const isClinchKnee = state.punchType === 'CLINCH_KNEE';
    const isKick = isFrontPushKick || isRoundhouseKick || isLowLegKick;
    const isLegStrike = isKick || isClinchKnee;
    const isLeftSide =
      isJab ||
      state.punchType === 'LEFT_HOOK' ||
      state.punchType === 'LEFT_BODY_HOOK' ||
      isShovelHook ||
      state.punchType === 'LEFT_OVERHAND' ||
      state.punchType === 'LEFT_UPPERCUT' ||
      state.punchType === 'LEFT_ELBOW';
    const strikeSide: 1 | -1 = isLeftSide ? 1 : -1;

    const strikeReachPad = isKick
      ? 1.82
      : isElbow
      ? 1.04
      : isClinchKnee
      ? 1.36
      : isUppercut || isBodyHook
      ? 1.28
      : isHook
      ? 1.36
      : 1.54;

    let hitSomething = false;
    let doorOrWallHit = false;
    let staminaSpent = 0;

    // Sample world coordinates of the actual striking joint (foot, knee, elbow, or fist)
    const strikeJoint = isKick
      ? ctx.rightFootJoint
      : isClinchKnee
      ? ctx.rightKneeJoint
      : isElbow
      ? isLeftSide
        ? ctx.leftElbowJoint
        : ctx.rightElbowJoint
      : isLeftSide
      ? ctx.leftHandJoint
      : ctx.rightHandJoint;
    strikeJoint.updateWorldMatrix(true, false);
    strikeJoint.getWorldPosition(this.combatFistWorldTmp);
    if (isKick) {
      ctx.rightKneeJoint.updateWorldMatrix(true, false);
      ctx.rightKneeJoint.getWorldPosition(this.combatKneeWorldTmp);
      this.combatShinWorldTmp.lerpVectors(this.combatKneeWorldTmp, this.combatFistWorldTmp, 0.56);
    }

    if (allowFullRangeDummy || allowEarlyDummyTouch) {
      for (const dummy of physics.world.dummies) {
        const dummyRag = dummy.getActiveRagdoll?.();
        const isGettingUp = dummyRag?.mode === 'GET_UP';
        const isActiveLimp = dummyRag?.mode === 'LIMP';
        if (dummy.health <= 0 && !isGettingUp && !isActiveLimp) continue;
        if (punchHeightTop < dummy.baseY || punchHeightBottom > dummy.baseY + dummy.height) {
          continue;
        }
        const dx = dummy.x - ctx.pos.x;
        const dz = dummy.z - ctx.pos.z;
        const dist = Math.hypot(dx, dz);
        const maxReach = (ctx.crouching ? strikeReachPad - 0.1 : strikeReachPad) + dummy.radius;
        if (dist > maxReach) continue;

        const dot = dist > 1e-4 ? (dx * fwdX + dz * fwdZ) / dist : 1;
        const minDot = dummy === state.lockedTargetDummy ? 0.24 : 0.42;
        if (dot < minDot) continue;

        if (isKick) {
          const dirX = dist > 1e-4 ? dx / dist : fwdX;
          const dirZ = dist > 1e-4 ? dz / dist : fwdZ;
          const tipX = isRoundhouseKick ? fwdX * 0.55 + dirX * 0.45 : dirX;
          const tipZ = isRoundhouseKick ? fwdZ * 0.55 + dirZ * 0.45 : dirZ;
          const tipLen = Math.hypot(tipX, tipZ) || 1;
          this.combatTipWorldTmp.set(
            this.combatFistWorldTmp.x + (tipX / tipLen) * 0.16,
            this.combatFistWorldTmp.y + (isFrontPushKick ? 0.02 : 0),
            this.combatFistWorldTmp.z + (tipZ / tipLen) * 0.16
          );
        }

        // Resolve exact struck body part on this dummy from limb proximity + aim/posture bias
        targetLock.sampleDummyBodyParts(dummy, this.combatPartsTmp);
        const isStandingDummy = dummy.height >= 1.0;
        const strikeReachPad3D = isKick
          ? 0.36
          : isClinchKnee
          ? 0.24
          : isElbow
          ? 0.14
          : isHook || isUppercut
          ? 0.18
          : 0.24;
        const getPartHitRadius = (part: HitBodyPart): number => {
          const base =
            part === 'CHEST'
              ? 0.36
              : part === 'STOMACH'
              ? 0.34
              : part === 'HEAD'
              ? 0.30
              : 0.28;
          return base + strikeReachPad3D;
        };

        let hitBodyPart: HitBodyPart | null = null;
        let bestPartScore = Infinity;
        this.combatImpactPtTmp.copy(this.combatFistWorldTmp);
        for (const part of HIT_BODY_PARTS) {
          const pt = this.combatPartsTmp[part];
          const ankleDist = this.combatFistWorldTmp.distanceTo(pt);
          let fistDist = ankleDist;
          let samplePt = this.combatFistWorldTmp;
          if (isKick) {
            const tipDist = this.combatTipWorldTmp.distanceTo(pt);
            const shinDist = this.combatShinWorldTmp.distanceTo(pt);
            if (tipDist < fistDist) {
              fistDist = tipDist;
              samplePt = this.combatTipWorldTmp;
            }
            if (shinDist < fistDist) {
              fistDist = shinDist;
              samplePt = this.combatShinWorldTmp;
            }
          }

          if (!allowFullRangeDummy) {
            // Early-frame contact triggers only when the striking foot/shin/knee physically touches the part
            const earlyRadius = isKick ? 0.34 : 0.28;
            if (fistDist > earlyRadius) continue;
          } else {
            const horizDist = Math.hypot(samplePt.x - pt.x, samplePt.z - pt.z);
            const vertDist = Math.abs(samplePt.y - pt.y);
            const lowRecoveringHit =
              (isGettingUp || isActiveLimp || pt.y < ctx.pos.y + 1.10) &&
              horizDist <= getPartHitRadius(part) + 0.18 &&
              vertDist <= 0.78;
            if (isStandingDummy) {
              if (fistDist > getPartHitRadius(part) && !lowRecoveringHit) {
                continue;
              }
            } else {
              if (fistDist > getPartHitRadius(part) + 0.20 && !lowRecoveringHit) {
                continue;
              }
            }
          }

          let score = fistDist;
          if (dummy === state.lockedTargetDummy && part === state.lockedTargetPart) {
            score -= 0.08;
          }
          if (ctx.crouching) {
            if (part === 'STOMACH' || part === 'L_LEG' || part === 'R_LEG') score -= 0.12;
            else if (part === 'HEAD') score += 0.26;
          }
          if (isLowLegKick) {
            if (part === 'L_LEG' || part === 'R_LEG') score -= 0.34;
            else score += 0.22;
          } else if (isClinchKnee || isFrontPushKick) {
            if (part === 'STOMACH') score -= 0.18;
            else if (part === 'CHEST') score -= 0.10;
          } else if (isRoundhouseKick) {
            if (part === 'HEAD') score -= 0.10;
            else if (part === 'CHEST' || part === 'STOMACH') score -= 0.06;
          } else if (isBodyHook || isBodyCross) {
            if (part === 'STOMACH') score -= 0.14;
            else if (part === 'CHEST') score -= 0.05;
          } else if (isUppercut) {
            if (part === 'HEAD') score -= 0.06;
            else if (part === 'STOMACH') score -= 0.04;
          } else if (isOverhand && part === 'HEAD') {
            score -= 0.08;
          }
          if (score < bestPartScore) {
            bestPartScore = score;
            hitBodyPart = part;
            this.combatImpactPtTmp.copy(samplePt);
          }
        }

        if (!hitBodyPart) continue;

        const baseDmg = PUNCH_BODY_DAMAGE_TABLE[state.punchType][hitBodyPart];
        const dmg = Math.max(2, Math.round(baseDmg * (0.90 + muscleFactor * 0.20)));

        if (!dummy.infiniteHealth) {
          dummy.health = Math.max(0, dummy.health - dmg);
        } else {
          dummy.health = dummy.maxHealth;
        }
        dummy.lastDamageDealt = dmg;
        dummy.lastHitBodyPart = hitBodyPart;
        dummy.totalDamageDealt = (dummy.totalDamageDealt ?? 0) + dmg;
        dummy.damageFlashTimer = 1.45;
        dummy.updateHealthBar();

        state.combatComboCount += 1;
        state.combatComboDamage += dmg;
        state.combatComboResetTimer = 2.4;
        state.lastStrikeLandedType = state.punchType;
        state.lastStrikeLandedPart = hitBodyPart;
        state.lastStrikeLandedDamage = dmg;

        // 1:1 stamina drain matching damage dealt
        staminaSpent += dmg;

        const knockDirX = dist > 1e-4 ? dx / dist : fwdX;
        const knockDirZ = dist > 1e-4 ? dz / dist : fwdZ;
        const partImpactMult =
          hitBodyPart === 'HEAD'
            ? 1.18
            : hitBodyPart === 'STOMACH'
            ? 1.10
            : hitBodyPart === 'L_LEG' || hitBodyPart === 'R_LEG'
            ? 1.08
            : 1.0;
        const knockStrength =
          (isJab
            ? 3.8
            : isFrontPushKick
            ? 9.2
            : isRoundhouseKick
            ? 8.8
            : isLowLegKick
            ? 7.2
            : isClinchKnee
            ? 7.6
            : isOverhand
            ? 7.8
            : isUppercut || isShovelHook
            ? 6.8
            : isBodyHook || isBodyCross
            ? 6.4
            : isHook || isElbow
            ? 6.8
            : 6.0) *
          (0.92 + muscleFactor * 0.30) *
          partImpactMult;

        const lateralWhip =
          state.punchType === 'RIGHT_HOOK' ||
          state.punchType === 'RIGHT_BODY_HOOK' ||
          state.punchType === 'RIGHT_ELBOW' ||
          state.punchType === 'RIGHT_OVERHAND' ||
          isRoundhouseKick
            ? isRoundhouseKick
              ? 4.6
              : 3.2
            : state.punchType === 'LEFT_HOOK' ||
              state.punchType === 'LEFT_BODY_HOOK' ||
              isShovelHook ||
              state.punchType === 'LEFT_ELBOW' ||
              state.punchType === 'LEFT_OVERHAND'
            ? -3.2
            : isLowLegKick
            ? 2.8
            : hitBodyPart === 'L_ARM' || hitBodyPart === 'L_LEG'
            ? -1.6
            : hitBodyPart === 'R_ARM' || hitBodyPart === 'R_LEG'
            ? 1.6
            : 0;

        const impWorldY = isUppercut
          ? 5.6
          : isClinchKnee
          ? 4.2
          : isShovelHook
          ? 2.2
          : isOverhand
          ? -4.4
          : isLowLegKick
          ? -2.8
          : isFrontPushKick
          ? 0.45
          : isRoundhouseKick
          ? 1.65
          : isBodyHook || isBodyCross || hitBodyPart === 'STOMACH'
          ? -2.1
          : hitBodyPart === 'HEAD'
          ? 1.15
          : hitBodyPart === 'L_LEG' || hitBodyPart === 'R_LEG'
          ? -1.4
          : -0.75;

        const impWorldX = knockDirX * knockStrength + leftX * lateralWhip;
        const impWorldZ = knockDirZ * knockStrength + leftZ * lateralWhip;
        if (dummy.applyHitImpulse) {
          dummy.applyHitImpulse(
            impWorldX,
            impWorldZ,
            knockStrength,
            hitBodyPart === 'HEAD' || hitBodyPart === 'CHEST',
            impWorldY,
            state.punchType,
            hitBodyPart
          );
        } else {
          dummy.tiltVelX += impWorldX;
          dummy.tiltVelZ += impWorldZ;
        }

        const targetPartPt = this.combatPartsTmp[hitBodyPart];
        const contactX = THREE.MathUtils.lerp(this.combatImpactPtTmp.x, targetPartPt.x, 0.55);
        const contactY = THREE.MathUtils.lerp(this.combatImpactPtTmp.y, targetPartPt.y, 0.55);
        const contactZ = THREE.MathUtils.lerp(this.combatImpactPtTmp.z, targetPartPt.z, 0.55);

        ctx.onSpawnImpactFx(
          contactX,
          contactY,
          contactZ,
          isJab
            ? 0.45
            : isRoundhouseKick || isFrontPushKick || isOverhand
            ? 0.96
            : isElbow || isUppercut || isClinchKnee
            ? 0.88
            : isBodyHook || isBodyCross || isLowLegKick
            ? 0.80
            : 0.74
        );

        // Spring-driven limb collision recoil + hit-stop + heavy camera recoil
        state.combatImpactSeq++;
        state.combatImpactSide = strikeSide;
        state.combatImpactDirWorld.set(impWorldX, impWorldY * 0.35, impWorldZ).normalize();
        state.combatImpactStrength = isJab
          ? 0.65
          : isRoundhouseKick || isFrontPushKick || isOverhand
          ? 1.55
          : isUppercut || isShovelHook || isClinchKnee
          ? 1.35
          : 1.15;

        state.punchHitStopTimer = isJab
          ? 0.018
          : isOverhand || isElbow || isRoundhouseKick || isFrontPushKick
          ? 0.048
          : isUppercut || isBodyHook || isBodyCross || isClinchKnee || isLowLegKick
          ? 0.040
          : 0.032;

        ctx.onCameraImpactVel(
          -(isJab
            ? 1.1
            : isOverhand || isRoundhouseKick || isFrontPushKick
            ? 2.6
            : isUppercut || isBodyHook || isBodyCross || isClinchKnee
            ? 2.2
            : 1.95)
        );
        state.camFovKick += isJab
          ? 0.9
          : isOverhand || isRoundhouseKick || isFrontPushKick
          ? 2.4
          : isUppercut || isBodyHook || isBodyCross || isClinchKnee
          ? 1.9
          : 1.6;
        state.camPunchRollVel +=
          strikeSide * (isJab ? 0.14 : isOverhand || isRoundhouseKick ? 0.38 : 0.26);
        hitSomething = true;
      }
    }

    if (!hitSomething && isLegStrike) {
      this.combatHipOriginTmp.set(ctx.pos.x, ctx.pos.y + 0.90, ctx.pos.z);
      const kickProbeRadius = isFrontPushKick ? 0.145 : isClinchKnee ? 0.115 : 0.135;

      // 1) Sweep from hip through live foot/knee (+ tiny forward toe pad) to catch walls & doors cleanly
      this.combatProbeEndTmp.copy(this.combatFistWorldTmp);
      const toJointLen = this.combatProbeEndTmp.distanceTo(this.combatHipOriginTmp);
      if (toJointLen > 0.05) {
        this.combatProbeEndTmp.addScaledVector(
          this.combatTipWorldTmp.subVectors(this.combatFistWorldTmp, this.combatHipOriginTmp).normalize(),
          0.075
        );
      } else {
        this.combatProbeEndTmp.set(
          ctx.pos.x + fwdX * 0.72,
          ctx.pos.y + (isLowLegKick ? 0.45 : 1.0),
          ctx.pos.z + fwdZ * 0.72
        );
      }

      let obsHit = physics.sweepKickObstacle(
        this.combatHipOriginTmp,
        this.combatProbeEndTmp,
        kickProbeRadius,
        ctx.pos.y,
        this.kickObstacleHitTmp
      );

      // 2) At full extension peak, also check expected forward kick reach so 1-frame lag never misses a wall
      if (!obsHit.hit && allowFullRangeDummy) {
        const reachDist = isClinchKnee ? 0.56 : 0.86;
        const reachY = isLowLegKick
          ? ctx.pos.y + 0.44
          : isRoundhouseKick
          ? ctx.pos.y + 1.24
          : isFrontPushKick
          ? ctx.pos.y + 1.02
          : ctx.pos.y + 0.90;
        this.combatProbeEndTmp.set(ctx.pos.x + fwdX * reachDist, reachY, ctx.pos.z + fwdZ * reachDist);
        obsHit = physics.sweepKickObstacle(
          this.combatHipOriginTmp,
          this.combatProbeEndTmp,
          0.125,
          ctx.pos.y,
          this.kickObstacleHitTmp
        );
      }

      if (obsHit.hit) {
        if (obsHit.surface === 'door' && obsHit.door) {
          const pushAlongNorm = -(obsHit.doorNormSign ?? 1);
          const leverage = Math.max(0.32, obsHit.doorProj ?? 0.5);
          const impulse = (6.2 * (0.9 + muscleFactor * 0.3)) / leverage;
          obsHit.door.angularVel += pushAlongNorm * impulse;
        }

        const fxX = obsHit.pointX - obsHit.normalX * 0.07;
        const fxY = obsHit.pointY - obsHit.normalY * 0.07;
        const fxZ = obsHit.pointZ - obsHit.normalZ * 0.07;
        ctx.onSpawnImpactFx(fxX, fxY, fxZ, isLowLegKick ? 0.62 : 0.82);

        state.combatImpactSeq++;
        state.combatImpactSide = strikeSide;
        state.combatImpactDirWorld.set(-obsHit.normalX, -obsHit.normalY, -obsHit.normalZ);
        if (state.combatImpactDirWorld.lengthSq() < 1e-5) {
          state.combatImpactDirWorld.set(fwdX, 0, fwdZ);
        } else {
          state.combatImpactDirWorld.normalize();
        }
        state.combatImpactStrength = isLowLegKick ? 1.0 : 1.32;
        state.punchHitStopTimer = obsHit.surface === 'door' ? 0.026 : 0.038;

        ctx.onCameraImpactVel(isLowLegKick ? -1.25 : -1.70);
        state.camFovKick += isLowLegKick ? 1.0 : 1.45;
        state.camPunchRollVel += strikeSide * 0.22;

        // Cancel inward lunge into the wall and add slight push-off bounce
        const inward = state.punchLungeVelX * obsHit.normalX + state.punchLungeVelZ * obsHit.normalZ;
        if (inward < 0) {
          state.punchLungeVelX -= obsHit.normalX * inward;
          state.punchLungeVelZ -= obsHit.normalZ * inward;
        }
        if (obsHit.surface !== 'door') {
          state.punchLungeVelX += obsHit.normalX * 0.95;
          state.punchLungeVelZ += obsHit.normalZ * 0.95;
        }

        staminaSpent = isLowLegKick ? 3.5 : 4.5;
        doorOrWallHit = true;
      }
    }

    if (!hitSomething && !doorOrWallHit && allowFullRangeDummy) {
      const probeDist = isElbow || isClinchKnee ? 0.65 : isKick ? 1.05 : 0.92;
      const fistX = ctx.pos.x + fwdX * probeDist;
      const fistZ = ctx.pos.z + fwdZ * probeDist;
      for (const door of physics.world.doors) {
        if (punchHeightTop < door.baseY || punchHeightBottom > door.baseY + door.height) {
          continue;
        }
        const c = Math.cos(door.angle);
        const s = Math.sin(door.angle);
        const leafX = door.closedDirX * c + door.closedDirZ * s;
        const leafZ = -door.closedDirX * s + door.closedDirZ * c;
        const normX = leafZ;
        const normZ = -leafX;

        const relX = fistX - door.hingeX;
        const relZ = fistZ - door.hingeZ;
        const proj = relX * leafX + relZ * leafZ;
        const perp = relX * normX + relZ * normZ;

        if (proj >= 0.12 && proj <= door.width + 0.12 && Math.abs(perp) <= 0.40) {
          const sideSign =
            (ctx.pos.x - door.hingeX) * normX + (ctx.pos.z - door.hingeZ) * normZ >= 0 ? 1 : -1;
          const pushAlongNorm = -sideSign;
          const leverage = Math.max(0.32, proj);
          const impulse = ((isJab ? 3.2 : 5.6) * (0.9 + muscleFactor * 0.3)) / leverage;
          door.angularVel += pushAlongNorm * impulse;
          ctx.onSpawnImpactFx(fistX, ctx.pos.y + (ctx.crouching ? 0.85 : 1.28), fistZ, 0.45);
          state.combatImpactSeq++;
          state.combatImpactSide = strikeSide;
          state.combatImpactDirWorld.set(fwdX, 0, fwdZ);
          state.combatImpactStrength = isJab ? 0.55 : 0.95;
          state.punchHitStopTimer = 0.022;
          ctx.onCameraImpactVel(-0.95);
          state.camFovKick += 1.0;
          state.camPunchRollVel += strikeSide * 0.18;
          doorOrWallHit = true;
          break;
        }
      }
      if (doorOrWallHit) {
        staminaSpent = isJab ? 4 : 6;
      } else if (allowWhiffStamina) {
        staminaSpent = isJab ? 2.5 : isOverhand ? 5.5 : 4.0;
      }
    }

    if (!ctx.infiniteStamina && staminaSpent > 0) {
      state.punchStaminaDelay = 0.60;
      ctx.onSpendStamina(staminaSpent);
    }

    return hitSomething || doorOrWallHit;
  }
}
