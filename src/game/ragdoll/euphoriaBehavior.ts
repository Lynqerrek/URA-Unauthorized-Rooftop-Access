import * as THREE from 'three';
import {
  GRAVITY,
  RagdollInternalContext,
  SEG,
  SEG_COUNT,
} from './types';
import {
  resolveHorizontalStandClearance,
  sampleLocalGround,
} from './worldContacts';
import {
  applyJointTorqueToward,
  applyViscousJointDamping,
  computeCenterOfMass,
  orientBodyToQuat,
} from './xpbdSolver';

export function applyForcesAndDamping(ctx: RagdollInternalContext, dt: number): void {
  const linAirDrag = Math.exp(-0.14 * dt);
  const angAirDrag = Math.exp(-0.95 * dt);

  for (let i = 0; i < SEG_COUNT; i++) {
    const b = ctx.bodies[i];
    b.vel.y -= GRAVITY * dt;
    b.vel.x *= linAirDrag;
    b.vel.z *= linAirDrag;
    b.angVel.multiplyScalar(angAirDrag);
  }

  // GTA 5 Euphoria viscoelastic joint tone: whippy/loose on impact shock, responsive during get-up/balance
  if (ctx.mode === 'ACTIVE_STAND') {
    const jd = 10.5;
    applyViscousJointDamping(ctx, SEG.PELVIS, SEG.CHEST, jd, dt);
    applyViscousJointDamping(ctx, SEG.CHEST, SEG.HEAD, jd * 0.9, dt);
    applyViscousJointDamping(ctx, SEG.CHEST, SEG.L_UPPER_ARM, jd * 0.72, dt);
    applyViscousJointDamping(ctx, SEG.L_UPPER_ARM, SEG.L_FORE_ARM, jd * 0.78, dt);
    applyViscousJointDamping(ctx, SEG.CHEST, SEG.R_UPPER_ARM, jd * 0.72, dt);
    applyViscousJointDamping(ctx, SEG.R_UPPER_ARM, SEG.R_FORE_ARM, jd * 0.78, dt);
    applyViscousJointDamping(ctx, SEG.PELVIS, SEG.L_THIGH, jd * 0.85, dt);
    applyViscousJointDamping(ctx, SEG.L_THIGH, SEG.L_SHIN, jd * 0.82, dt);
    applyViscousJointDamping(ctx, SEG.PELVIS, SEG.R_THIGH, jd * 0.85, dt);
    applyViscousJointDamping(ctx, SEG.R_THIGH, SEG.R_SHIN, jd * 0.82, dt);
  } else if (ctx.mode === 'GET_UP') {
    const jd = 3.2;
    applyViscousJointDamping(ctx, SEG.PELVIS, SEG.CHEST, jd, dt);
    applyViscousJointDamping(ctx, SEG.CHEST, SEG.HEAD, jd * 0.85, dt);
    applyViscousJointDamping(ctx, SEG.CHEST, SEG.L_UPPER_ARM, jd * 0.7, dt);
    applyViscousJointDamping(ctx, SEG.L_UPPER_ARM, SEG.L_FORE_ARM, jd * 0.75, dt);
    applyViscousJointDamping(ctx, SEG.CHEST, SEG.R_UPPER_ARM, jd * 0.7, dt);
    applyViscousJointDamping(ctx, SEG.R_UPPER_ARM, SEG.R_FORE_ARM, jd * 0.75, dt);
    applyViscousJointDamping(ctx, SEG.PELVIS, SEG.L_THIGH, jd * 0.8, dt);
    applyViscousJointDamping(ctx, SEG.L_THIGH, SEG.L_SHIN, jd * 0.75, dt);
    applyViscousJointDamping(ctx, SEG.PELVIS, SEG.R_THIGH, jd * 0.8, dt);
    applyViscousJointDamping(ctx, SEG.R_THIGH, SEG.R_SHIN, jd * 0.75, dt);
  } else {
    const stunned = ctx.impactStunTimer > 0;
    applyViscousJointDamping(ctx, SEG.PELVIS, SEG.CHEST, stunned ? 3.4 : 5.6, dt);
    applyViscousJointDamping(ctx, SEG.CHEST, SEG.HEAD, stunned ? 2.0 : 3.4, dt);
    applyViscousJointDamping(ctx, SEG.CHEST, SEG.L_UPPER_ARM, stunned ? 1.8 : 3.0, dt);
    applyViscousJointDamping(ctx, SEG.L_UPPER_ARM, SEG.L_FORE_ARM, stunned ? 1.6 : 2.8, dt);
    applyViscousJointDamping(ctx, SEG.CHEST, SEG.R_UPPER_ARM, stunned ? 1.8 : 3.0, dt);
    applyViscousJointDamping(ctx, SEG.R_UPPER_ARM, SEG.R_FORE_ARM, stunned ? 1.6 : 2.8, dt);
    applyViscousJointDamping(ctx, SEG.PELVIS, SEG.L_THIGH, stunned ? 3.0 : 4.4, dt);
    applyViscousJointDamping(ctx, SEG.L_THIGH, SEG.L_SHIN, stunned ? 1.9 : 3.0, dt);
    applyViscousJointDamping(ctx, SEG.PELVIS, SEG.R_THIGH, stunned ? 3.0 : 4.4, dt);
    applyViscousJointDamping(ctx, SEG.R_THIGH, SEG.R_SHIN, stunned ? 1.9 : 3.0, dt);
  }

  if (ctx.mode === 'LIMP') {
    if (!ctx.allowAutoGetUp) {
      return;
    }

    const pel = ctx.bodies[SEG.PELVIS];
    const floorY = sampleLocalGround(ctx, pel.pos.x, pel.pos.z, pel.pos.y + 0.35, 0.35);
    const clearance = pel.pos.y - floorY;
    const asym = Math.sin(ctx.flailSeed) >= 0 ? 1 : -1;

    if (ctx.impactStunTimer > 0) {
      // During wall-slump / initial collapse while still above ground, subtle GTA 5 catchFall arm reach
      if (!ctx.anyGroundTouched && clearance > 0.32 && clearance < 1.15 && ctx.limpTimer < 0.45) {
        applyJointTorqueToward(ctx, SEG.CHEST, SEG.L_UPPER_ARM, -0.82, 0, 0.52, 2.0, 0.35, dt, 4.0);
        applyJointTorqueToward(ctx, SEG.L_UPPER_ARM, SEG.L_FORE_ARM, -0.82, 0, 0, 1.7, 0.3, dt, 3.2);
        applyJointTorqueToward(ctx, SEG.CHEST, SEG.R_UPPER_ARM, -0.72, 0, -0.46, 2.0, 0.35, dt, 4.0);
        applyJointTorqueToward(ctx, SEG.R_UPPER_ARM, SEG.R_FORE_ARM, -0.74, 0, 0, 1.7, 0.3, dt, 3.2);
      }
      return;
    }

    if (!ctx.anyGroundTouched && clearance > 0.35) {
      // GTA 5 Euphoria: mid-air flailing -> ground-proximity catchFall / BraceForImpact
      const isFallingDown = ctx._comVel.y < -2.4;
      const braceBlend = isFallingDown
        ? THREE.MathUtils.smoothstep(clearance, 2.5, 0.72)
        : 0;
      const flailBlend = 1 - braceBlend;
      const headLow = ctx.bodies[SEG.HEAD].pos.y < pel.pos.y ? 1 : 0;

      const t = ctx.limpAirTime * 9.0 + ctx.flailSeed;
      const waveL = Math.sin(t);
      const waveR = Math.sin(t + Math.PI * 0.85);
      const legWave = Math.sin(t * 0.85 + 0.55);

      // Spine & head: slight arch & twist during flail -> chin-tuck & curl during impact brace
      applyJointTorqueToward(
        ctx,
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
      applyJointTorqueToward(
        ctx,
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
      applyJointTorqueToward(
        ctx,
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
      applyJointTorqueToward(
        ctx,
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
      applyJointTorqueToward(
        ctx,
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
      applyJointTorqueToward(
        ctx,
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
      applyJointTorqueToward(
        ctx,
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
      applyJointTorqueToward(
        ctx,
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
      applyJointTorqueToward(
        ctx,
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
      applyJointTorqueToward(
        ctx,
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
    } else if (ctx.anyGroundTouched && ctx.postStunTimer > 0 && ctx.postStunTimer < 1.05) {
      // Post-impact GTA 5 Euphoria Writhe: subtle hurt curl & rib/head guard before rolling to stand
      const fade = 1 - ctx.postStunTimer / 1.05;
      const writheOsc = Math.sin(ctx.postStunTimer * 4.2);
      applyJointTorqueToward(
        ctx,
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
      applyJointTorqueToward(
        ctx,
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
      applyJointTorqueToward(ctx, SEG.CHEST, SEG.L_UPPER_ARM, -0.74, 0, 0.24, 1.9 * fade, 0.4, dt, 4.2);
      applyJointTorqueToward(ctx, SEG.L_UPPER_ARM, SEG.L_FORE_ARM, -1.28, 0, 0, 1.9 * fade, 0.4, dt, 3.8);
      applyJointTorqueToward(ctx, SEG.CHEST, SEG.R_UPPER_ARM, -0.48, 0, -0.38, 1.7 * fade, 0.4, dt, 3.8);
      applyJointTorqueToward(ctx, SEG.R_UPPER_ARM, SEG.R_FORE_ARM, -0.94, 0, 0, 1.7 * fade, 0.4, dt, 3.5);
      applyJointTorqueToward(ctx, SEG.PELVIS, SEG.L_THIGH, -0.54, 0, 0.10, 2.1 * fade, 0.5, dt, 4.8);
      applyJointTorqueToward(ctx, SEG.L_THIGH, SEG.L_SHIN, 0.86, 0, 0, 2.1 * fade, 0.5, dt, 4.8);
      applyJointTorqueToward(ctx, SEG.PELVIS, SEG.R_THIGH, -0.30, 0, -0.10, 1.7 * fade, 0.5, dt, 4.2);
    }
    return;
  }

  if (ctx.mode === 'ACTIVE_STAND') {
    const pel = ctx.bodies[SEG.PELVIS];
    const chest = ctx.bodies[SEG.CHEST];
    const floorY = sampleLocalGround(ctx, pel.pos.x, pel.pos.z, pel.pos.y - 0.82, 0.36, 0.14);
    const breathe = Math.sin(ctx.activeStandClock * 2.3) * 0.014;
    const targetPelY = floorY + 0.94 + breathe * 0.4;

    // Active Euphoria bodyBalance: soft anchor spring + dynamic stumbling recovery steps & arm windmilling
    const vyErr = 118 * (targetPelY - pel.pos.y) - 16.0 * pel.vel.y;
    pel.vel.y += THREE.MathUtils.clamp(vyErr, -34, 42) * dt;
    const vxErr = 11.5 * (ctx.standAnchorX - pel.pos.x) - 3.6 * pel.vel.x;
    const vzErr = 11.5 * (ctx.standAnchorZ - pel.pos.z) - 3.6 * pel.vel.z;
    pel.vel.x += THREE.MathUtils.clamp(vxErr, -24, 24) * dt;
    pel.vel.z += THREE.MathUtils.clamp(vzErr, -24, 24) * dt;

    // Project COM velocity onto facing frame for directional lean & recovery stepping
    const sinY = Math.sin(ctx.currentYaw);
    const cosY = Math.cos(ctx.currentYaw);
    const fwdDot = ctx._comVel.x * sinY + ctx._comVel.z * cosY;
    const leftDot = ctx._comVel.x * cosY - ctx._comVel.z * sinY;
    const stepIntensity = THREE.MathUtils.clamp(Math.hypot(fwdDot, leftDot) / 1.75, 0, 1);

    ctx._v2.set(0, 1, 0).applyQuaternion(chest.quat);
    const tiltAmt = THREE.MathUtils.clamp((0.97 - ctx._v2.y) * 3.6, 0, 1);
    const balanceEffort = Math.max(tiltAmt, stepIntensity, ctx.standStaggerTimer > 0 ? 0.35 : 0);

    ctx._q1.setFromAxisAngle(ctx._axisUp, ctx.currentYaw);
    // Lean chest slightly opposite velocity vector to counter fall
    const counterPitch = THREE.MathUtils.clamp(-fwdDot * 0.14, -0.32, 0.32);
    const counterRoll = THREE.MathUtils.clamp(leftDot * 0.14, -0.28, 0.28);
    ctx._euler.set(counterPitch, 0, counterRoll, 'XYZ');
    ctx._q2.setFromEuler(ctx._euler).premultiply(ctx._q1);

    orientBodyToQuat(ctx, pel, ctx._q1, 48, 8.6, dt);
    orientBodyToQuat(ctx, chest, ctx._q2, 62, 9.6, dt);

    const stepSin = Math.sin(ctx.balanceStepPhase) * balanceEffort;
    const stepDir = fwdDot >= -0.05 ? -1 : 1; // forward stumble reaches legs fwd (-X); back stumble steps back (+X)
    const latWidening = Math.abs(leftDot) * 0.16;

    applyJointTorqueToward(ctx, SEG.CHEST, SEG.HEAD, 0.05 + breathe - counterPitch * 0.6, 0, 0, 22, 3.8, dt, 10);
    applyJointTorqueToward(
      ctx,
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
    applyJointTorqueToward(
      ctx,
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
    applyJointTorqueToward(
      ctx,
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
    applyJointTorqueToward(
      ctx,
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
    applyJointTorqueToward(
      ctx,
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
    applyJointTorqueToward(ctx, SEG.L_UPPER_ARM, SEG.L_FORE_ARM, -0.34 - balanceEffort * 0.56, 0, 0, 14, 2.8, dt, 9);
    applyJointTorqueToward(
      ctx,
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
    applyJointTorqueToward(ctx, SEG.R_UPPER_ARM, SEG.R_FORE_ARM, -0.34 - balanceEffort * 0.52, 0, 0, 14, 2.8, dt, 9);
    return;
  }

  // === GET_UP MODE (early physics muscle drive toward evaluated prone/supine target pose) ===
  const p = THREE.MathUtils.clamp(ctx.getUpTimer / ctx.getUpDuration, 0, 1);
  const muscleDrive = THREE.MathUtils.smoothstep(p, 0.02, 0.55);
  orientBodyToQuat(ctx, ctx.bodies[SEG.PELVIS], ctx.getUpTargetQuat[SEG.PELVIS], 85 * muscleDrive, 9.5, dt);
  orientBodyToQuat(ctx, ctx.bodies[SEG.CHEST], ctx.getUpTargetQuat[SEG.CHEST], 95 * muscleDrive, 10.5, dt);
  orientBodyToQuat(ctx, ctx.bodies[SEG.HEAD], ctx.getUpTargetQuat[SEG.HEAD], 48 * muscleDrive, 7.0, dt);
  orientBodyToQuat(ctx, ctx.bodies[SEG.L_THIGH], ctx.getUpTargetQuat[SEG.L_THIGH], 62 * muscleDrive, 7.5, dt);
  orientBodyToQuat(ctx, ctx.bodies[SEG.L_SHIN], ctx.getUpTargetQuat[SEG.L_SHIN], 55 * muscleDrive, 7.0, dt);
  orientBodyToQuat(ctx, ctx.bodies[SEG.R_THIGH], ctx.getUpTargetQuat[SEG.R_THIGH], 62 * muscleDrive, 7.5, dt);
  orientBodyToQuat(ctx, ctx.bodies[SEG.R_SHIN], ctx.getUpTargetQuat[SEG.R_SHIN], 55 * muscleDrive, 7.0, dt);
  orientBodyToQuat(ctx, ctx.bodies[SEG.L_UPPER_ARM], ctx.getUpTargetQuat[SEG.L_UPPER_ARM], 44 * muscleDrive, 6.0, dt);
  orientBodyToQuat(ctx, ctx.bodies[SEG.L_FORE_ARM], ctx.getUpTargetQuat[SEG.L_FORE_ARM], 40 * muscleDrive, 5.5, dt);
  orientBodyToQuat(ctx, ctx.bodies[SEG.R_UPPER_ARM], ctx.getUpTargetQuat[SEG.R_UPPER_ARM], 44 * muscleDrive, 6.0, dt);
  orientBodyToQuat(ctx, ctx.bodies[SEG.R_FORE_ARM], ctx.getUpTargetQuat[SEG.R_FORE_ARM], 40 * muscleDrive, 5.5, dt);
}

export function stepActiveStandPostPhysics(
  ctx: RagdollInternalContext,
  safeDt: number,
  anyTouchedNow: boolean,
  pelClearance: number
): void {
  const pel = ctx.bodies[SEG.PELVIS];
  ctx.activeStandClock += safeDt;
  if (ctx.standStaggerTimer > 0) {
    ctx.standStaggerTimer = Math.max(0, ctx.standStaggerTimer - safeDt);
  }
  if (ctx.standBalanceDeficit > 0) {
    const deficitDecay = ctx.standStaggerTimer > 0.15 ? 0.10 : 0.26;
    ctx.standBalanceDeficit = Math.max(0, ctx.standBalanceDeficit - safeDt * deficitDecay);
  }
  ctx.anyGroundTouched = anyTouchedNow;
  ctx._v1.set(0, 1, 0).applyQuaternion(ctx.bodies[SEG.CHEST].quat);
  const chestUpY = ctx._v1.y;

  // Track excessive rotation / spin rate (like getting spun sideways IRL until feet tangle)
  ctx._v2.set(0, 0, 1).applyQuaternion(pel.quat);
  const pelHorizLen = Math.hypot(ctx._v2.x, ctx._v2.z) || 1;
  const pelYawDot = (ctx._v2.x * Math.sin(ctx.currentYaw) + ctx._v2.z * Math.cos(ctx.currentYaw)) / pelHorizLen;
  const spinRate = Math.max(Math.abs(pel.angVel.y), Math.abs(ctx.bodies[SEG.CHEST].angVel.y) * 0.85);
  if (spinRate > 2.3 || pelYawDot < 0.78) {
    const spinBuild = Math.max(0, spinRate - 2.2) * 0.26 + Math.max(0, 0.78 - pelYawDot) * 1.45;
    ctx.standSpinAccum = Math.min(1.6, ctx.standSpinAccum + spinBuild * safeDt);
    ctx.standBalanceDeficit = Math.min(1.5, ctx.standBalanceDeficit + spinBuild * 0.45 * safeDt);
  } else {
    ctx.standSpinAccum = Math.max(0, ctx.standSpinAccum - safeDt * 0.55);
  }

  const horizSpd = Math.hypot(ctx._comVel.x, ctx._comVel.z);
  if (horizSpd > 0.16 || chestUpY < 0.96 || ctx.standStaggerTimer > 0) {
    ctx.balanceStepPhase += (3.4 + horizSpd * 5.2) * safeDt;
  }
  // Dynamically step-capture anchor during stumbles so NPC staggers across space like GTA 5
  const anchorFollowRate =
    ctx.standStaggerTimer > 0 || horizSpd > 0.35 || chestUpY < 0.94 ? 3.8 : 0.85;
  if (anchorFollowRate > 0) {
    const lead = ctx.standStaggerTimer > 0 ? 0.08 : 0;
    const nextAnchorX = THREE.MathUtils.clamp(
      THREE.MathUtils.damp(ctx.standAnchorX, pel.pos.x + ctx._comVel.x * lead, anchorFollowRate, safeDt),
      -44,
      44
    );
    const nextAnchorZ = THREE.MathUtils.clamp(
      THREE.MathUtils.damp(ctx.standAnchorZ, pel.pos.z + ctx._comVel.z * lead, anchorFollowRate, safeDt),
      -44,
      44
    );
    [ctx.standAnchorX, ctx.standAnchorZ] = resolveHorizontalStandClearance(
      ctx,
      nextAnchorX,
      nextAnchorZ,
      ctx.lastGroundCheckY,
      0.32
    );
  }
  const spunOut =
    ctx.standSpinAccum >= 0.88 ||
    pelYawDot < 0.38 ||
    (spinRate > 5.8 && ctx.standBalanceDeficit > 0.45);
  if (
    chestUpY < 0.54 ||
    pelClearance < 0.50 ||
    pelClearance > 1.45 ||
    ctx._comVel.lengthSq() > 4.9 * 4.9 ||
    spunOut
  ) {
    ctx.mode = 'LIMP';
    ctx.standBalanceDeficit = 0;
    ctx.standSpinAccum = 0;
    ctx.limpTimer = 0;
    ctx.limpSettleTimer = 0;
    ctx.limpAirTime = pelClearance > 1.25 ? 0.1 : 0;
    ctx.anyGroundTouched = false;
    ctx.impactStunTimer = 0.24;
    ctx.postStunTimer = 0;
    ctx.flailSeed = (Math.abs(ctx.currentYaw) * 3.7 + Math.abs(pel.vel.x - pel.vel.z)) % (Math.PI * 2);
  }
}

export function stepLimpPostPhysics(
  ctx: RagdollInternalContext,
  safeDt: number,
  wasGroundedBeforeStep: boolean,
  anyTouchedNow: boolean,
  maxSpdSq: number,
  pelClearance: number,
  onBeginGetUp: (ctx: RagdollInternalContext) => void
): boolean {
  // If the body rolled off an elevated ledge/tree into open air, drop back into active freefall ragdoll
  if (!anyTouchedNow && pelClearance > 0.56) {
    ctx.anyGroundTouched = false;
    ctx.limpSettleTimer = 0;
    ctx.postStunTimer = 0;
    ctx.limpAirTime += safeDt;
  } else if (anyTouchedNow) {
    if (!wasGroundedBeforeStep) {
      const impactSpd = Math.max(ctx.impactPeakSpeed, ctx.airbornePeakSpeed);
      ctx.impactPeakSpeed = impactSpd;
      if (impactSpd > 5.0) {
        ctx.impactStunTimer = Math.max(
          ctx.impactStunTimer,
          THREE.MathUtils.clamp((impactSpd - 4.0) * 0.085, 0.32, 1.15)
        );
        ctx.postStunTimer = 0;
      }
      ctx.airbornePeakSpeed = 0;
    }
    ctx.anyGroundTouched = true;
    ctx.limpAirTime = 0;
  }

  if (ctx.mode === 'LIMP') {
    ctx.limpTimer += safeDt;

    if (anyTouchedNow && ctx.anyGroundTouched && ctx.impactStunTimer <= 0) {
      ctx.postStunTimer += safeDt;
    }

    if (anyTouchedNow && ctx.anyGroundTouched && maxSpdSq < 0.24) {
      ctx.limpSettleTimer += safeDt;
    } else {
      ctx.limpSettleTimer = Math.max(0, ctx.limpSettleTimer - safeDt * 1.5);
    }

    // Dead/wasted ragdoll settles cleanly to motionless sleep once resting on the floor
    if (!ctx.allowAutoGetUp && anyTouchedNow && ctx.anyGroundTouched && ctx.limpSettleTimer > 1.4 && maxSpdSq < 0.022) {
      for (let i = 0; i < SEG_COUNT; i++) {
        ctx.bodies[i].vel.set(0, 0, 0);
        ctx.bodies[i].angVel.set(0, 0, 0);
      }
      computeCenterOfMass(ctx);
      return true;
    }

    const minLimpTime = ctx.pinnedByPlayerTimer > 0 ? 1.45 : 1.15;
    const settleReady =
      ctx.limpSettleTimer > 0.42 ||
      (ctx.limpTimer > 2.65 && maxSpdSq < 1.1) ||
      (ctx.pinnedByPlayerTimer > 0 && ctx.limpTimer > 1.45 && maxSpdSq < 1.8);

    if (
      ctx.allowAutoGetUp &&
      anyTouchedNow &&
      ctx.anyGroundTouched &&
      pelClearance < 0.56 &&
      ctx.impactStunTimer <= 0 &&
      ctx.limpTimer > minLimpTime &&
      settleReady
    ) {
      onBeginGetUp(ctx);
    }
  }

  return false;
}
