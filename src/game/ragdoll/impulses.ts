import * as THREE from 'three';
import { HitBodyPart, PunchStrikeType } from '../types';
import { getGetUpVulnerability } from './getUpRecovery';
import {
  LimpEntryStyle,
  normalizeAngleRad,
  RagdollInternalContext,
  SEG,
  SEG_COUNT,
} from './types';

export function interruptGetUp(
  ctx: RagdollInternalContext,
  impWorldX: number,
  impWorldY: number,
  impWorldZ: number,
  strength = 2.0,
  hitBodyPart?: HitBodyPart
): boolean {
  if (ctx.mode !== 'GET_UP') return false;
  const len = Math.hypot(impWorldX, impWorldZ) || 1;
  const dx = impWorldX / len;
  const dz = impWorldZ / len;
  const tipAxisX = dz;
  const tipAxisZ = -dx;
  const pwr = THREE.MathUtils.clamp(strength / 3.4, 0.5, 2.2);

  ctx.mode = 'LIMP';
  ctx.getUpTimer = 0;
  ctx.getUpFinishedFlag = false;
  ctx.limpTimer = 0;
  ctx.limpSettleTimer = 0;
  ctx.limpAirTime = 0;
  ctx.postStunTimer = 0;
  ctx.impactStunTimer = Math.max(ctx.impactStunTimer, 0.55);

  ctx.bodies[SEG.PELVIS].vel.x += dx * 1.15 * pwr;
  ctx.bodies[SEG.PELVIS].vel.z += dz * 1.15 * pwr;
  ctx.bodies[SEG.PELVIS].vel.y = Math.min(ctx.bodies[SEG.PELVIS].vel.y, -0.85) + Math.min(0, impWorldY * 0.25);
  ctx.bodies[SEG.CHEST].vel.x += dx * 2.1 * pwr;
  ctx.bodies[SEG.CHEST].vel.z += dz * 2.1 * pwr;
  ctx.bodies[SEG.CHEST].vel.y += Math.max(-0.4, impWorldY * 0.18);
  ctx.bodies[SEG.HEAD].vel.x += dx * 2.4 * pwr;
  ctx.bodies[SEG.HEAD].vel.z += dz * 2.4 * pwr;
  ctx.bodies[SEG.CHEST].angVel.set(tipAxisX * 2.8 * pwr, 0, tipAxisZ * 2.8 * pwr);
  ctx.bodies[SEG.HEAD].angVel.set(tipAxisX * 3.6 * pwr, 0, tipAxisZ * 3.6 * pwr);

  if (hitBodyPart === 'L_LEG' || hitBodyPart === 'R_LEG') {
    const thigh = hitBodyPart === 'L_LEG' ? SEG.L_THIGH : SEG.R_THIGH;
    const shin = hitBodyPart === 'L_LEG' ? SEG.L_SHIN : SEG.R_SHIN;
    ctx.bodies[thigh].vel.x += dx * 2.6 * pwr;
    ctx.bodies[thigh].vel.z += dz * 2.6 * pwr;
    ctx.bodies[shin].vel.x += dx * 3.2 * pwr;
    ctx.bodies[shin].vel.z += dz * 3.2 * pwr;
  } else {
    ctx.bodies[SEG.L_THIGH].angVel.set(-tipAxisX * 1.9 * pwr, 0, -tipAxisZ * 1.9 * pwr);
    ctx.bodies[SEG.R_THIGH].angVel.set(-tipAxisX * 1.7 * pwr, 0, -tipAxisZ * 1.7 * pwr);
  }
  return true;
}

/**
 * Evaluates whether an impact/shove during GET_UP ragdolls the character back into LIMP.
 * Uses the Get-Up Vulnerability meter (1.0 -> 0.0 as get-up nears completion):
 * the lower the meter, the closer the ragdoll probability is to when he is just standing.
 */
export function tryInterruptGetUp(
  ctx: RagdollInternalContext,
  impWorldX: number,
  impWorldY: number,
  impWorldZ: number,
  strength = 2.0,
  hitBodyPart?: HitBodyPart,
  strikeType?: PunchStrikeType
): boolean {
  if (ctx.mode !== 'GET_UP') return false;

  const isLowLegKick = strikeType === 'LOW_LEG_KICK';
  const isFrontPushKick = strikeType === 'FRONT_PUSH_KICK';
  const isRoundhouseKick = strikeType === 'ROUNDHOUSE_KICK';
  const isOverhand = strikeType === 'RIGHT_OVERHAND' || strikeType === 'LEFT_OVERHAND';

  const deficitAdd = !strikeType
    ? Math.min(0.32, strength * 0.085)
    : strikeType === 'JAB'
    ? 0.24
    : isLowLegKick || hitBodyPart === 'L_LEG' || hitBodyPart === 'R_LEG'
    ? 0.56
    : isFrontPushKick || isRoundhouseKick || isOverhand
    ? 0.52
    : 0.38;
  ctx.standBalanceDeficit = Math.min(1.5, ctx.standBalanceDeficit + deficitAdd);

  let standingProb = 0;
  if (strikeType) {
    const legSweepDrop =
      (hitBodyPart === 'L_LEG' || hitBodyPart === 'R_LEG') &&
      ctx.standBalanceDeficit >= 0.78 &&
      strength >= 5.6;
    const heavyHeadDrop =
      hitBodyPart === 'HEAD' &&
      ctx.standBalanceDeficit >= 0.86 &&
      strength >= 6.0;
    const slamDrop = ctx.standBalanceDeficit >= 0.98;

    if (legSweepDrop || heavyHeadDrop || slamDrop) {
      standingProb = 1.0;
    } else if (strikeType === 'JAB') {
      standingProb = ctx.standBalanceDeficit > 0.55 ? 0.10 : 0.0;
    } else if (isLowLegKick || hitBodyPart === 'L_LEG' || hitBodyPart === 'R_LEG') {
      standingProb = ctx.standBalanceDeficit > 0.50 ? 0.32 : 0.14;
    } else if (isFrontPushKick || isRoundhouseKick || isOverhand) {
      standingProb = ctx.standBalanceDeficit > 0.50 ? 0.26 : 0.10;
    } else {
      standingProb = ctx.standBalanceDeficit > 0.55 ? 0.16 : 0.03;
    }
  } else {
    if (ctx.standBalanceDeficit >= 0.98) {
      standingProb = 1.0;
    } else if (strength >= 4.15) {
      standingProb = 0.32;
    } else if (strength >= 3.0) {
      standingProb = ctx.standBalanceDeficit > 0.50 ? 0.19 : 0.045;
    } else {
      standingProb = 0.0;
    }
  }

  const earlyGetUpProb = strikeType
    ? 1.0
    : THREE.MathUtils.clamp((strength - 1.1) / 1.35, 0.25, 0.98);
  const meter = getGetUpVulnerability(ctx);
  const ragdollProb = THREE.MathUtils.lerp(standingProb, earlyGetUpProb, meter);

  if (Math.random() < ragdollProb) {
    return interruptGetUp(ctx, impWorldX, impWorldY, impWorldZ, strength, hitBodyPart);
  }

  ctx.standStaggerTimer = Math.max(ctx.standStaggerTimer, strikeType ? 0.36 : 0.24);
  return false;
}

export function applyLimpEntryImpulses(
  ctx: RagdollInternalContext,
  fallVelX: number,
  fallVelY: number,
  fallVelZ: number,
  slipDirX: number,
  slipDirZ: number,
  yaw: number,
  allowAutoGetUp: boolean,
  wallSlam = false,
  diveTackle = false,
  style: LimpEntryStyle = 'STANDARD',
  obstacleRelTop = 1.0
): void {
  const effectiveStyle: LimpEntryStyle =
    style !== 'STANDARD'
      ? style
      : wallSlam
      ? 'WALL_SLAM'
      : diveTackle
      ? 'DIVE_TACKLE'
      : 'STANDARD';

  const len = Math.hypot(slipDirX, slipDirZ) || 1;
  const dx = slipDirX / len;
  const dz = slipDirZ / len;
  const sideX = -dz;
  const sideZ = dx;

  const baseVx = THREE.MathUtils.clamp(fallVelX, -10.5, 10.5);
  const baseVy = THREE.MathUtils.clamp(fallVelY, -55.0, 6.5);
  const baseVz = THREE.MathUtils.clamp(fallVelZ, -10.5, 10.5);

  for (let i = 0; i < SEG_COUNT; i++) {
    const b = ctx.bodies[i];
    b.vel.set(baseVx, baseVy, baseVz);
    b.preVel.copy(b.vel);
    b.angVel.set(0, 0, 0);
    b.touchedGround = false;
  }

  const pelFloor = ctx.sampleGround(
    ctx.bodies[SEG.PELVIS].pos.x,
    ctx.bodies[SEG.PELVIS].pos.z,
    ctx.bodies[SEG.PELVIS].pos.y + 0.5
  );
  const nearFloor = ctx.bodies[SEG.PELVIS].pos.y - pelFloor < 1.25;
  const asymSign =
    Math.sin(yaw * 17.3 + ctx.bodies[SEG.PELVIS].pos.x * 5.1 + ctx.bodies[SEG.PELVIS].pos.z * 3.7) >= 0
      ? 1
      : -1;
  // Right-hand pitch axes relative to (dx, dz):
  // tipTowardDir = (+dz, 0, -dx) tips +Y toward (+dx, +dz)
  // tipOppositeDir = (-dz, 0, +dx) tips +Y toward (-dx, -dz)
  const tipTowardX = dz;
  const tipTowardZ = -dx;
  const tipOppX = -dz;
  const tipOppZ = dx;

  if (effectiveStyle === 'LOW_TRIP') {
    // Railing / low wall / crate clip: lower legs & shins get blocked while chest, head & arms keep forward momentum over the rail
    const railH = THREE.MathUtils.clamp((obstacleRelTop - 0.22) / 1.10, 0, 1);
    const shinKeep = THREE.MathUtils.lerp(0.14, 0.04, railH);
    const thighKeep = THREE.MathUtils.lerp(0.30, 0.10, railH);
    const pelKeep = THREE.MathUtils.lerp(0.56, 0.24, railH);
    const chestKeep = THREE.MathUtils.lerp(0.98, 0.84, railH);
    const headKeep = THREE.MathUtils.lerp(1.04, 0.90, railH);

    ctx.bodies[SEG.L_SHIN].vel.set(
      baseVx * shinKeep - dx * 0.22,
      Math.min(-0.35, baseVy * 0.25 - 0.45),
      baseVz * shinKeep - dz * 0.22
    );
    ctx.bodies[SEG.R_SHIN].vel.set(
      baseVx * shinKeep - dx * 0.22,
      Math.min(-0.35, baseVy * 0.25 - 0.45),
      baseVz * shinKeep - dz * 0.22
    );
    ctx.bodies[SEG.L_THIGH].vel.set(
      baseVx * thighKeep,
      Math.max(-0.45, baseVy * 0.35),
      baseVz * thighKeep
    );
    ctx.bodies[SEG.R_THIGH].vel.set(
      baseVx * thighKeep,
      Math.max(-0.45, baseVy * 0.35),
      baseVz * thighKeep
    );
    ctx.bodies[SEG.PELVIS].vel.set(
      baseVx * pelKeep,
      Math.max(0.28, baseVy * 0.42 + 0.52),
      baseVz * pelKeep
    );
    ctx.bodies[SEG.CHEST].vel.set(
      baseVx * chestKeep + dx * 0.48 + sideX * asymSign * 0.28,
      Math.max(-0.5, baseVy * 0.55 + 0.55 + railH * 0.35),
      baseVz * chestKeep + dz * 0.48 + sideZ * asymSign * 0.28
    );
    ctx.bodies[SEG.HEAD].vel.set(
      baseVx * headKeep + dx * 0.65 + sideX * asymSign * 0.34,
      Math.max(-0.4, baseVy * 0.52 + 0.45 + railH * 0.30),
      baseVz * headKeep + dz * 0.65 + sideZ * asymSign * 0.34
    );

    const armVelX = baseVx * 0.94 + dx * 0.42;
    const armVelY = Math.max(-0.4, baseVy * 0.52 + 0.42);
    const armVelZ = baseVz * 0.94 + dz * 0.42;
    ctx.bodies[SEG.L_UPPER_ARM].vel.set(armVelX + sideX * 0.28, armVelY, armVelZ + sideZ * 0.28);
    ctx.bodies[SEG.L_FORE_ARM].vel.set(armVelX + sideX * 0.38, armVelY, armVelZ + sideZ * 0.38);
    ctx.bodies[SEG.R_UPPER_ARM].vel.set(armVelX - sideX * 0.28, armVelY, armVelZ - sideZ * 0.28);
    ctx.bodies[SEG.R_FORE_ARM].vel.set(armVelX - sideX * 0.38, armVelY, armVelZ - sideZ * 0.38);

    const pitchSpin = 3.4 + railH * 1.6;
    ctx.bodies[SEG.PELVIS].angVel.set(tipTowardX * (2.2 + railH * 1.3), asymSign * 1.05, tipTowardZ * (2.2 + railH * 1.3));
    ctx.bodies[SEG.CHEST].angVel.set(tipTowardX * pitchSpin, asymSign * 1.65, tipTowardZ * pitchSpin);
    ctx.bodies[SEG.HEAD].angVel.set(tipTowardX * 3.8, -asymSign * 1.15, tipTowardZ * 3.8);
    ctx.bodies[SEG.L_UPPER_ARM].angVel.set(tipTowardX * 3.3, -1.1 * asymSign, tipTowardZ * 3.3);
    ctx.bodies[SEG.R_UPPER_ARM].angVel.set(tipTowardX * 2.9, 1.1 * asymSign, tipTowardZ * 2.9);
    ctx.bodies[SEG.L_THIGH].angVel.set(tipOppX * (asymSign > 0 ? 2.6 : 2.1), 0, tipOppZ * (asymSign > 0 ? 2.6 : 2.1));
    ctx.bodies[SEG.R_THIGH].angVel.set(tipOppX * (asymSign > 0 ? 2.1 : 2.6), 0, tipOppZ * (asymSign > 0 ? 2.1 : 2.6));
    ctx.bodies[SEG.L_SHIN].angVel.set(tipOppX * (3.2 + railH * 1.4), 0, tipOppZ * (3.2 + railH * 1.4));
    ctx.bodies[SEG.R_SHIN].angVel.set(tipOppX * (2.8 + railH * 1.4), 0, tipOppZ * (2.8 + railH * 1.4));
  } else if (effectiveStyle === 'UPPER_BONK') {
    // Overhead beam / ceiling bonk: head & chest stop/snap back while pelvis & legs swing forward underneath
    ctx.bodies[SEG.HEAD].vel.set(
      -dx * 0.85 + sideX * asymSign * 0.30,
      -0.90,
      -dz * 0.85 + sideZ * asymSign * 0.30
    );
    ctx.bodies[SEG.CHEST].vel.set(
      baseVx * 0.14 - dx * 0.65 + sideX * asymSign * 0.24,
      -0.65,
      baseVz * 0.14 - dz * 0.65 + sideZ * asymSign * 0.24
    );
    ctx.bodies[SEG.L_UPPER_ARM].vel.multiplyScalar(0.28);
    ctx.bodies[SEG.L_FORE_ARM].vel.multiplyScalar(0.28);
    ctx.bodies[SEG.R_UPPER_ARM].vel.multiplyScalar(0.28);
    ctx.bodies[SEG.R_FORE_ARM].vel.multiplyScalar(0.28);

    ctx.bodies[SEG.PELVIS].vel.set(
      baseVx * 0.58 + dx * 0.22,
      Math.min(0, baseVy * 0.45 - 0.15),
      baseVz * 0.58 + dz * 0.22
    );
    for (const legIdx of [SEG.L_THIGH, SEG.R_THIGH, SEG.L_SHIN, SEG.R_SHIN]) {
      ctx.bodies[legIdx].vel.set(
        baseVx * 0.74 + dx * 0.35,
        Math.min(0, baseVy * 0.40),
        baseVz * 0.74 + dz * 0.35
      );
    }

    ctx.bodies[SEG.HEAD].angVel.set(tipOppX * 4.0, -asymSign * 1.25, tipOppZ * 4.0);
    ctx.bodies[SEG.CHEST].angVel.set(tipOppX * 2.9, asymSign * 1.4, tipOppZ * 2.9);
    ctx.bodies[SEG.PELVIS].angVel.set(tipTowardX * 1.6, asymSign * 0.8, tipTowardZ * 1.6);
    ctx.bodies[SEG.L_THIGH].angVel.set(tipTowardX * 2.6, 0, tipTowardZ * 2.6);
    ctx.bodies[SEG.R_THIGH].angVel.set(tipTowardX * 2.2, 0, tipTowardZ * 2.2);
    ctx.bodies[SEG.L_UPPER_ARM].angVel.set(tipOppX * 2.3, -1.0, tipOppZ * 2.3);
    ctx.bodies[SEG.R_UPPER_ARM].angVel.set(tipOppX * 2.0, 1.0, tipOppZ * 2.0);
  } else if (effectiveStyle === 'DIVE_TACKLE') {
    // GTA 5 mid-air NPC / open-door collision: keep forward travel momentum, shoulder-tuck & dive forward over legs
    ctx.bodies[SEG.CHEST].vel.x += dx * 0.62 + sideX * asymSign * 0.35;
    ctx.bodies[SEG.CHEST].vel.z += dz * 0.62 + sideZ * asymSign * 0.35;
    ctx.bodies[SEG.HEAD].vel.x += dx * 0.72 + sideX * asymSign * 0.42;
    ctx.bodies[SEG.HEAD].vel.z += dz * 0.72 + sideZ * asymSign * 0.42;
    ctx.bodies[SEG.PELVIS].angVel.set(tipTowardX * 1.45, asymSign * 1.15, tipTowardZ * 1.45);
    ctx.bodies[SEG.CHEST].angVel.set(tipTowardX * 2.85, asymSign * 1.75, tipTowardZ * 2.85);
    ctx.bodies[SEG.HEAD].angVel.set(tipTowardX * 2.45, -asymSign * 1.15, tipTowardZ * 2.45);
    ctx.bodies[SEG.L_UPPER_ARM].angVel.set(tipTowardX * 2.75, -1.15 * asymSign, tipTowardZ * 2.75);
    ctx.bodies[SEG.R_UPPER_ARM].angVel.set(tipTowardX * 2.35, 1.15 * asymSign, tipTowardZ * 2.35);
    ctx.bodies[SEG.L_THIGH].angVel.set(tipOppX * (asymSign > 0 ? 2.45 : 1.85), 0, tipOppZ * (asymSign > 0 ? 2.45 : 1.85));
    ctx.bodies[SEG.R_THIGH].angVel.set(tipOppX * (asymSign > 0 ? 1.85 : 2.45), 0, tipOppZ * (asymSign > 0 ? 1.85 : 2.45));
    ctx.bodies[SEG.L_SHIN].angVel.set(tipTowardX * 3.15, 0, tipTowardZ * 3.15);
    ctx.bodies[SEG.R_SHIN].angVel.set(tipTowardX * 2.65, 0, tipTowardZ * 2.65);
  } else if (effectiveStyle === 'WALL_SLAM') {
    // GTA 5 wall-slam crumple: minimal backward rebound, preserves tangential scrape & shoulder twist, knees buckle down
    const tanSign = (baseVx * sideX + baseVz * sideZ) >= 0 ? 1 : -1;
    const tanSpd = Math.hypot(baseVx - (baseVx * dx + baseVz * dz) * dx, baseVz - (baseVx * dx + baseVz * dz) * dz);
    const twistSign = tanSpd > 0.6 ? tanSign : asymSign;
    const upperVert = baseVy > 0.4 ? Math.min(1.4, baseVy * 0.45) : -0.18;

    ctx.bodies[SEG.PELVIS].vel.set(baseVx * 0.65, Math.min(-0.35, baseVy * 0.35 - 0.35), baseVz * 0.65);
    ctx.bodies[SEG.CHEST].vel.set(
      baseVx * 0.82 + dx * 0.22 + sideX * twistSign * 0.24,
      upperVert,
      baseVz * 0.82 + dz * 0.22 + sideZ * twistSign * 0.24
    );
    ctx.bodies[SEG.HEAD].vel.set(
      baseVx * 0.88 + dx * 0.36 + sideX * twistSign * 0.30,
      upperVert + 0.12,
      baseVz * 0.88 + dz * 0.36 + sideZ * twistSign * 0.30
    );
    ctx.bodies[SEG.L_THIGH].vel.y = Math.min(-0.45, baseVy * 0.35 - 0.45);
    ctx.bodies[SEG.R_THIGH].vel.y = Math.min(-0.45, baseVy * 0.35 - 0.45);
    ctx.bodies[SEG.L_SHIN].vel.y = Math.min(-0.55, baseVy * 0.35 - 0.55);
    ctx.bodies[SEG.R_SHIN].vel.y = Math.min(-0.55, baseVy * 0.35 - 0.55);

    ctx.bodies[SEG.PELVIS].angVel.set(tipOppX * 0.95, twistSign * 1.15, tipOppZ * 0.95);
    ctx.bodies[SEG.CHEST].angVel.set(tipTowardX * 2.15, twistSign * (1.85 + Math.min(1.5, tanSpd * 0.45)), tipTowardZ * 2.15);
    ctx.bodies[SEG.HEAD].angVel.set(tipTowardX * 3.45, -twistSign * 1.35, tipTowardZ * 3.45);
    ctx.bodies[SEG.L_THIGH].angVel.set(tipTowardX * (asymSign > 0 ? 2.4 : 1.7), 0, tipTowardZ * (asymSign > 0 ? 2.4 : 1.7));
    ctx.bodies[SEG.R_THIGH].angVel.set(tipTowardX * (asymSign > 0 ? 1.7 : 2.4), 0, tipTowardZ * (asymSign > 0 ? 1.7 : 2.4));
    ctx.bodies[SEG.L_SHIN].angVel.set(tipOppX * 3.6, 0, tipOppZ * 3.6);
    ctx.bodies[SEG.R_SHIN].angVel.set(tipOppX * 3.2, 0, tipOppZ * 3.2);
    ctx.bodies[SEG.L_UPPER_ARM].angVel.set(tipTowardX * 2.3, -0.85 * twistSign, tipTowardZ * 2.3);
    ctx.bodies[SEG.R_UPPER_ARM].angVel.set(tipTowardX * 1.9, 0.85 * twistSign, tipTowardZ * 1.9);
  } else if (nearFloor) {
    // Floor-impact stumble fold with organic asymmetry
    ctx.bodies[SEG.PELVIS].vel.y = Math.max(-3.5, baseVy * 0.25);
    ctx.bodies[SEG.CHEST].vel.x += dx * 1.35 + sideX * asymSign * 0.42;
    ctx.bodies[SEG.CHEST].vel.z += dz * 1.35 + sideZ * asymSign * 0.42;
    ctx.bodies[SEG.HEAD].vel.x += dx * 1.55 + sideX * asymSign * 0.52;
    ctx.bodies[SEG.HEAD].vel.z += dz * 1.55 + sideZ * asymSign * 0.52;
    ctx.bodies[SEG.CHEST].angVel.set(tipTowardX * 2.35, asymSign * 0.65, tipTowardZ * 2.35);
    ctx.bodies[SEG.HEAD].angVel.set(tipTowardX * 2.8, -asymSign * 0.5, tipTowardZ * 2.8);
    ctx.bodies[SEG.L_THIGH].angVel.set(tipOppX * (asymSign > 0 ? 2.9 : 2.2), 0, tipOppZ * (asymSign > 0 ? 2.9 : 2.2));
    ctx.bodies[SEG.R_THIGH].angVel.set(tipOppX * (asymSign > 0 ? 2.2 : 2.9), 0, tipOppZ * (asymSign > 0 ? 2.2 : 2.9));
    ctx.bodies[SEG.L_SHIN].angVel.set(tipTowardX * 3.6, 0, tipTowardZ * 3.6);
    ctx.bodies[SEG.R_SHIN].angVel.set(tipTowardX * 3.1, 0, tipTowardZ * 3.1);
  } else {
    // Mid-air freefall entry: natural off-balance GTA 5 pitch/roll + asymmetric Euphoria flail
    ctx.bodies[SEG.PELVIS].angVel.set(tipOppX * 1.05, asymSign * 0.48, tipOppZ * 1.05);
    ctx.bodies[SEG.CHEST].angVel.set(tipOppX * 1.4, asymSign * 0.55, tipOppZ * 1.4);
    ctx.bodies[SEG.HEAD].angVel.set(tipOppX * 1.75, -asymSign * 0.45, tipOppZ * 1.75);
    ctx.bodies[SEG.L_UPPER_ARM].angVel.set(tipTowardX * 2.2, -0.85, tipTowardZ * 2.2);
    ctx.bodies[SEG.R_UPPER_ARM].angVel.set(tipTowardX * 1.7, 0.85, tipTowardZ * 1.7);
    ctx.bodies[SEG.L_THIGH].angVel.set(tipTowardX * 1.35, 0.25, tipTowardZ * 1.35);
    ctx.bodies[SEG.R_THIGH].angVel.set(tipOppX * 0.95, -0.25, tipOppZ * 0.95);
  }

  const keepAirborne = effectiveStyle !== 'STANDARD';
  ctx.mode = 'LIMP';
  ctx.allowAutoGetUp = allowAutoGetUp;
  ctx.limpTimer = 0;
  ctx.limpSettleTimer = 0;
  ctx.limpAirTime = nearFloor && !keepAirborne ? 0 : 0.16;
  ctx.anyGroundTouched =
    ctx.bodies[SEG.PELVIS].pos.y - pelFloor < 1.08 && !keepAirborne;
  ctx.impactStunTimer =
    effectiveStyle === 'WALL_SLAM'
      ? 0.34
      : effectiveStyle === 'LOW_TRIP' || effectiveStyle === 'UPPER_BONK' || effectiveStyle === 'DIVE_TACKLE'
      ? 0.20
      : nearFloor
      ? 0.5
      : 0;
  ctx.postStunTimer = 0;
  ctx.getUpTimer = 0;
  ctx.getUpFinishedFlag = false;
  ctx.impactPeakSpeed = 0;
  ctx.airbornePeakSpeed = nearFloor && !keepAirborne ? 0 : Math.max(0, -baseVy);
  ctx.flailSeed = (Math.abs(yaw) * 3.7 + Math.abs(baseVx - baseVz)) % (Math.PI * 2);
  ctx.currentYaw = yaw;
  ctx.lastGroundCheckY = pelFloor;
}

export function applyKnockoutEntryImpulses(
  ctx: RagdollInternalContext,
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
    const b = ctx.bodies[i];
    b.vel.set(extraVelX * 0.85 + dx * 0.85 * pwr, -0.35, extraVelZ * 0.85 + dz * 0.85 * pwr);
    b.preVel.copy(b.vel);
    b.angVel.set(0, 0, 0);
    b.touchedGround = false;
  }

  const pelFloor = ctx.sampleGround(
    ctx.bodies[SEG.PELVIS].pos.x,
    ctx.bodies[SEG.PELVIS].pos.z,
    ctx.bodies[SEG.PELVIS].pos.y + 0.5
  );

  if (isTrip && !strikeType) {
    // Natural GTA 5 stumble/lose-balance trip: feet snag underneath while torso carries stumble velocity over them
    const asym = Math.sin(yaw * 13.7 + extraVelX * 4.1 - extraVelZ * 3.3) >= 0 ? 1 : -1;
    ctx.bodies[SEG.PELVIS].vel.set(extraVelX * 0.9 + dx * 0.95 * pwr, -0.85, extraVelZ * 0.9 + dz * 0.95 * pwr);
    ctx.bodies[SEG.CHEST].vel.set(extraVelX * 1.25 + dx * 1.65 * pwr, -0.25, extraVelZ * 1.25 + dz * 1.65 * pwr);
    ctx.bodies[SEG.HEAD].vel.set(extraVelX * 1.35 + dx * 1.85 * pwr, -0.15, extraVelZ * 1.35 + dz * 1.85 * pwr);
    ctx.bodies[SEG.CHEST].angVel.set(tipAxisX * 3.1 * pwr, asym * 2.4, tipAxisZ * 3.1 * pwr);
    ctx.bodies[SEG.HEAD].angVel.set(tipAxisX * 3.6 * pwr, asym * 2.1, tipAxisZ * 3.6 * pwr);
    const tripLeg = hitBodyPart === 'R_LEG' ? SEG.R_SHIN : SEG.L_SHIN;
    const tripThigh = hitBodyPart === 'R_LEG' ? SEG.R_THIGH : SEG.L_THIGH;
    ctx.bodies[tripLeg].vel.set(extraVelX * 0.25 - dx * 0.65, 0.45, extraVelZ * 0.25 - dz * 0.65);
    ctx.bodies[tripThigh].vel.set(extraVelX * 0.45, -0.2, extraVelZ * 0.45);
  } else if (hitBodyPart === 'L_LEG' || hitBodyPart === 'R_LEG') {
    const thighIdx = hitBodyPart === 'L_LEG' ? SEG.L_THIGH : SEG.R_THIGH;
    const shinIdx = hitBodyPart === 'L_LEG' ? SEG.L_SHIN : SEG.R_SHIN;
    ctx.bodies[thighIdx].vel.set(extraVelX + dx * 3.1 * pwr, 0.35, extraVelZ + dz * 3.1 * pwr);
    ctx.bodies[shinIdx].vel.set(extraVelX + dx * 3.8 * pwr, 0.65, extraVelZ + dz * 3.8 * pwr);
    ctx.bodies[SEG.PELVIS].vel.set(extraVelX * 0.8 + dx * 0.45 * pwr, -1.65, extraVelZ * 0.8 + dz * 0.45 * pwr);
    ctx.bodies[SEG.CHEST].angVel.set(-tipAxisX * 1.9 * pwr, (hitBodyPart === 'L_LEG' ? -1 : 1) * 2.2, -tipAxisZ * 1.9 * pwr);
  } else if (hitBodyPart === 'STOMACH' || isBodyHook) {
    ctx.bodies[SEG.PELVIS].vel.set(extraVelX + dx * 0.8 * pwr, -1.55, extraVelZ + dz * 0.8 * pwr);
    ctx.bodies[SEG.CHEST].vel.set(extraVelX + dx * 1.35 * pwr, -0.7, extraVelZ + dz * 1.35 * pwr);
    ctx.bodies[SEG.CHEST].angVel.set(-tipAxisX * 2.5 * pwr, sideSign * 1.8, -tipAxisZ * 2.5 * pwr);
    ctx.bodies[SEG.HEAD].angVel.set(-tipAxisX * 2.8 * pwr, sideSign * 1.6, -tipAxisZ * 2.8 * pwr);
  } else if (isUppercut) {
    ctx.bodies[SEG.PELVIS].vel.set(extraVelX + dx * 0.95 * pwr, -0.85, extraVelZ + dz * 0.95 * pwr);
    ctx.bodies[SEG.CHEST].vel.set(extraVelX + dx * 1.85 * pwr, 0.65, extraVelZ + dz * 1.85 * pwr);
    ctx.bodies[SEG.HEAD].vel.set(extraVelX + dx * 2.55 * pwr, 1.55 + Math.max(0, impWorldY * 0.08), extraVelZ + dz * 2.55 * pwr);
    ctx.bodies[SEG.CHEST].angVel.set(tipAxisX * 2.8 * pwr, sideSign * 1.4, tipAxisZ * 2.8 * pwr);
    ctx.bodies[SEG.HEAD].angVel.set(tipAxisX * 4.8 * pwr, sideSign * 1.8, tipAxisZ * 4.8 * pwr);
  } else if (isOverhand) {
    ctx.bodies[SEG.PELVIS].vel.set(extraVelX + dx * 1.15 * pwr, -1.35, extraVelZ + dz * 1.15 * pwr);
    ctx.bodies[SEG.CHEST].vel.set(extraVelX + dx * 1.95 * pwr, -1.05, extraVelZ + dz * 1.95 * pwr);
    ctx.bodies[SEG.HEAD].vel.set(extraVelX + dx * 2.45 * pwr, -1.45, extraVelZ + dz * 2.45 * pwr);
    ctx.bodies[SEG.CHEST].angVel.set(tipAxisX * 2.5 * pwr, sideSign * 2.4, tipAxisZ * 2.5 * pwr);
    ctx.bodies[SEG.HEAD].angVel.set(tipAxisX * 4.2 * pwr, sideSign * 3.1, tipAxisZ * 4.2 * pwr);
  } else {
    ctx.bodies[SEG.PELVIS].vel.set(extraVelX + dx * 1.15 * pwr, -0.6, extraVelZ + dz * 1.15 * pwr);
    ctx.bodies[SEG.CHEST].vel.set(extraVelX + dx * 2.05 * pwr, 0.15, extraVelZ + dz * 2.05 * pwr);
    ctx.bodies[SEG.HEAD].vel.set(extraVelX + dx * 2.75 * pwr, 0.3, extraVelZ + dz * 2.75 * pwr);
    ctx.bodies[SEG.CHEST].angVel.set(tipAxisX * 2.9 * pwr, sideSign * 1.9, tipAxisZ * 2.9 * pwr);
    ctx.bodies[SEG.HEAD].angVel.set(tipAxisX * 4.5 * pwr, sideSign * 2.8, tipAxisZ * 4.5 * pwr);
  }

  if (hitBodyPart === 'L_ARM') {
    ctx.bodies[SEG.L_UPPER_ARM].vel.set(dx * 3.2 * pwr, 0.7, dz * 3.2 * pwr);
    ctx.bodies[SEG.L_FORE_ARM].vel.set(dx * 3.8 * pwr, 0.9, dz * 3.8 * pwr);
  } else if (hitBodyPart === 'R_ARM') {
    ctx.bodies[SEG.R_UPPER_ARM].vel.set(dx * 3.2 * pwr, 0.7, dz * 3.2 * pwr);
    ctx.bodies[SEG.R_FORE_ARM].vel.set(dx * 3.8 * pwr, 0.9, dz * 3.8 * pwr);
  }

  // Natural knee-buckle collapse on fall/KO
  ctx.bodies[SEG.L_THIGH].angVel.set(-tipAxisX * 2.3, 0.25, -tipAxisZ * 2.3);
  ctx.bodies[SEG.R_THIGH].angVel.set(-tipAxisX * 2.0, -0.25, -tipAxisZ * 2.0);
  ctx.bodies[SEG.L_SHIN].angVel.set(tipAxisX * 3.2, 0, tipAxisZ * 3.2);
  ctx.bodies[SEG.R_SHIN].angVel.set(tipAxisX * 2.9, 0, tipAxisZ * 2.9);
  if (hitBodyPart !== 'L_ARM') {
    ctx.bodies[SEG.L_UPPER_ARM].angVel.set(-tipAxisX * 1.6, -0.9, -tipAxisZ * 1.6);
  }
  if (hitBodyPart !== 'R_ARM') {
    ctx.bodies[SEG.R_UPPER_ARM].angVel.set(-tipAxisX * 1.6, 0.9, -tipAxisZ * 1.6);
  }

  ctx.mode = 'LIMP';
  ctx.allowAutoGetUp = false;
  ctx.limpTimer = 0;
  ctx.limpSettleTimer = 0;
  ctx.limpAirTime = 0;
  ctx.anyGroundTouched = !isTrip;
  ctx.impactStunTimer = isTrip ? 0.16 : 0.65;
  ctx.getUpTimer = 0;
  ctx.getUpFinishedFlag = false;
  ctx.impactPeakSpeed = 0;
  ctx.currentYaw = yaw;
  ctx.lastGroundCheckY = pelFloor;
  ctx.flailSeed = (Math.abs(yaw) * 3.7 + Math.abs(impWorldX - impWorldZ)) % (Math.PI * 2);
}

export function applyStandingImpulse(
  ctx: RagdollInternalContext,
  impWorldX: number,
  impWorldY: number,
  impWorldZ: number,
  strength: number,
  isHigh: boolean,
  strikeType?: PunchStrikeType,
  hitBodyPart?: HitBodyPart
): void {
  if (ctx.mode === 'CALM') return;

  const len = Math.hypot(impWorldX, impWorldZ) || 1;
  const dx = impWorldX / len;
  const dz = impWorldZ / len;
  const tipAxisX = dz;
  const tipAxisZ = -dx;
  const pwr =
    ctx.mode === 'ACTIVE_STAND'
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
  ctx.standStaggerTimer = Math.max(ctx.standStaggerTimer, strikeType ? 0.42 : 0.56);

  if (!strikeType) {
    // Walk-into / shoulder shove: turns yaw & nudges COM into a catch-step without forcing an instant collapse
    const leftX = Math.cos(ctx.currentYaw);
    const leftZ = -Math.sin(ctx.currentYaw);
    const alongLeft = dx * leftX + dz * leftZ;
    const spinSign = Math.abs(alongLeft) > 0.12 ? (alongLeft > 0 ? 1 : -1) : 1;
    ctx.currentYaw = normalizeAngleRad(ctx.currentYaw + (alongLeft * 0.20 + spinSign * 0.12) * pwr);
    ctx.bodies[SEG.PELVIS].vel.x += dx * 1.45 * pwr;
    ctx.bodies[SEG.PELVIS].vel.z += dz * 1.45 * pwr;
    ctx.bodies[SEG.PELVIS].vel.y -= 0.25 * pwr;
    ctx.bodies[SEG.CHEST].vel.x += dx * 2.1 * pwr;
    ctx.bodies[SEG.CHEST].vel.z += dz * 2.1 * pwr;
    ctx.bodies[SEG.CHEST].angVel.x += tipAxisX * 2.6 * pwr;
    ctx.bodies[SEG.CHEST].angVel.y += spinSign * 2.8 * pwr;
    ctx.bodies[SEG.CHEST].angVel.z += tipAxisZ * 2.6 * pwr;
    ctx.bodies[SEG.HEAD].angVel.x += tipAxisX * 2.8 * pwr;
    ctx.bodies[SEG.HEAD].angVel.z += tipAxisZ * 2.8 * pwr;
  } else {
    // Planted pelvis absorbs shot downward + slight sway; chest & struck zone whip & twist dramatically
    ctx.bodies[SEG.PELVIS].vel.x += dx * 0.95 * pwr;
    ctx.bodies[SEG.PELVIS].vel.z += dz * 0.95 * pwr;
    ctx.bodies[SEG.PELVIS].vel.y -= 0.42 * pwr;
    ctx.bodies[SEG.CHEST].vel.x += dx * 2.35 * pwr;
    ctx.bodies[SEG.CHEST].vel.z += dz * 2.35 * pwr;
    ctx.bodies[SEG.CHEST].angVel.y += sideSign * 2.4 * pwr;

    if (part === 'HEAD') {
      ctx.bodies[SEG.HEAD].vel.x += dx * 5.6 * pwr;
      ctx.bodies[SEG.HEAD].vel.z += dz * 5.6 * pwr;
      ctx.bodies[SEG.HEAD].vel.y +=
        (isUppercut || isShovelHook ? 2.4 : isOverhand ? -1.5 : 0.85) * pwr +
        Math.max(0, impWorldY * 0.16);
      ctx.bodies[SEG.HEAD].angVel.x += tipAxisX * 7.2 * pwr;
      ctx.bodies[SEG.HEAD].angVel.y += sideSign * 4.2 * pwr;
      ctx.bodies[SEG.HEAD].angVel.z += tipAxisZ * 7.2 * pwr;
      ctx.bodies[SEG.CHEST].vel.x += dx * 1.1 * pwr;
      ctx.bodies[SEG.CHEST].vel.z += dz * 1.1 * pwr;
      ctx.bodies[SEG.CHEST].angVel.x += tipAxisX * 3.8 * pwr;
      ctx.bodies[SEG.CHEST].angVel.z += tipAxisZ * 3.8 * pwr;
    } else if (part === 'CHEST') {
      ctx.bodies[SEG.CHEST].vel.x += dx * 2.4 * pwr;
      ctx.bodies[SEG.CHEST].vel.z += dz * 2.4 * pwr;
      ctx.bodies[SEG.CHEST].vel.y += 0.45 * pwr;
      ctx.bodies[SEG.CHEST].angVel.x += tipAxisX * 4.8 * pwr;
      ctx.bodies[SEG.CHEST].angVel.y += sideSign * 3.4 * pwr;
      ctx.bodies[SEG.CHEST].angVel.z += tipAxisZ * 4.8 * pwr;
      ctx.bodies[SEG.HEAD].angVel.x -= tipAxisX * 3.2 * pwr;
      ctx.bodies[SEG.HEAD].angVel.z -= tipAxisZ * 3.2 * pwr;
    } else if (part === 'STOMACH') {
      const digMult = isShovelHook ? 1.25 : isBodyCross ? 1.15 : 1.0;
      ctx.bodies[SEG.PELVIS].vel.x += dx * 1.35 * digMult * pwr;
      ctx.bodies[SEG.PELVIS].vel.z += dz * 1.35 * digMult * pwr;
      ctx.bodies[SEG.PELVIS].vel.y -= 1.05 * digMult * pwr;
      ctx.bodies[SEG.CHEST].angVel.x -= tipAxisX * 4.8 * digMult * pwr;
      ctx.bodies[SEG.CHEST].angVel.y += sideSign * 4.0 * digMult * pwr;
      ctx.bodies[SEG.CHEST].angVel.z -= tipAxisZ * 4.8 * digMult * pwr;
      ctx.bodies[SEG.HEAD].angVel.x -= tipAxisX * 3.6 * digMult * pwr;
      ctx.bodies[SEG.HEAD].angVel.z -= tipAxisZ * 3.6 * digMult * pwr;
    } else if (part === 'L_ARM' || part === 'R_ARM') {
      const ua = part === 'L_ARM' ? SEG.L_UPPER_ARM : SEG.R_UPPER_ARM;
      const fa = part === 'L_ARM' ? SEG.L_FORE_ARM : SEG.R_FORE_ARM;
      const spinSign = part === 'L_ARM' ? -1 : 1;
      ctx.bodies[ua].vel.x += dx * 4.8 * pwr;
      ctx.bodies[ua].vel.z += dz * 4.8 * pwr;
      ctx.bodies[ua].vel.y += 1.2 * pwr;
      ctx.bodies[fa].vel.x += dx * 6.2 * pwr;
      ctx.bodies[fa].vel.z += dz * 6.2 * pwr;
      ctx.bodies[fa].vel.y += 1.6 * pwr;
      ctx.bodies[ua].angVel.x += tipAxisX * 5.2 * pwr;
      ctx.bodies[ua].angVel.y += spinSign * 4.4 * pwr;
      ctx.bodies[ua].angVel.z += tipAxisZ * 5.2 * pwr;
      ctx.bodies[SEG.CHEST].angVel.y += spinSign * 3.6 * pwr;
      ctx.bodies[SEG.CHEST].angVel.x += tipAxisX * 2.1 * pwr;
      ctx.bodies[SEG.CHEST].angVel.z += tipAxisZ * 2.1 * pwr;
    } else if (part === 'L_LEG' || part === 'R_LEG') {
      const thigh = part === 'L_LEG' ? SEG.L_THIGH : SEG.R_THIGH;
      const shin = part === 'L_LEG' ? SEG.L_SHIN : SEG.R_SHIN;
      const spinSign = part === 'L_LEG' ? -1 : 1;
      ctx.bodies[thigh].vel.x += dx * 4.6 * pwr;
      ctx.bodies[thigh].vel.z += dz * 4.6 * pwr;
      ctx.bodies[shin].vel.x += dx * 5.8 * pwr;
      ctx.bodies[shin].vel.z += dz * 5.8 * pwr;
      ctx.bodies[shin].vel.y += 0.9 * pwr;
      ctx.bodies[thigh].angVel.x -= tipAxisX * 4.5 * pwr;
      ctx.bodies[thigh].angVel.z -= tipAxisZ * 4.5 * pwr;
      ctx.bodies[shin].angVel.x += tipAxisX * 5.5 * pwr;
      ctx.bodies[shin].angVel.z += tipAxisZ * 5.5 * pwr;
      ctx.bodies[SEG.PELVIS].vel.y -= 1.05 * pwr;
      ctx.bodies[SEG.CHEST].angVel.x -= tipAxisX * 2.6 * pwr;
      ctx.bodies[SEG.CHEST].angVel.y += spinSign * 2.2 * pwr;
      ctx.bodies[SEG.CHEST].angVel.z -= tipAxisZ * 2.6 * pwr;
    }
  }

  if (ctx.mode === 'ACTIVE_STAND') {
    if (part !== 'L_ARM') {
      ctx.bodies[SEG.L_UPPER_ARM].angVel.set(-tipAxisX * 2.8 * pwr, -1.1, -tipAxisZ * 2.8 * pwr);
    }
    if (part !== 'R_ARM') {
      ctx.bodies[SEG.R_UPPER_ARM].angVel.set(-tipAxisX * 2.5 * pwr, 1.1, -tipAxisZ * 2.5 * pwr);
    }

    const deficitAdd = !strikeType
      ? strength >= 5.25
        ? Math.max(0.78, Math.min(1.1, strength * 0.19))
        : Math.min(0.32, strength * 0.085)
      : strikeType === 'JAB'
      ? 0.24
      : isLowLegKick || part === 'L_LEG' || part === 'R_LEG'
      ? 0.56
      : isFrontPushKick || strikeType === 'ROUNDHOUSE_KICK' || isOverhand
      ? 0.52
      : 0.38;
    ctx.standBalanceDeficit = Math.min(1.5, ctx.standBalanceDeficit + deficitAdd);

    const legSweepDrop =
      (part === 'L_LEG' || part === 'R_LEG') &&
      ctx.standBalanceDeficit >= 0.78 &&
      strength >= 5.6;
    const heavyHeadDrop =
      part === 'HEAD' &&
      ctx.standBalanceDeficit >= 0.86 &&
      strength >= 6.0;
    const slamDrop = ctx.standBalanceDeficit >= 0.98;
    if (legSweepDrop || heavyHeadDrop || slamDrop) {
      ctx.bodies[SEG.PELVIS].vel.y += legSweepDrop ? -0.45 : 0.2;
      ctx.bodies[SEG.L_THIGH].angVel.x += -tipAxisX * 2.2 * pwr;
      ctx.bodies[SEG.L_THIGH].angVel.z += -tipAxisZ * 2.2 * pwr;
      ctx.bodies[SEG.R_THIGH].angVel.x += -tipAxisX * 1.9 * pwr;
      ctx.bodies[SEG.R_THIGH].angVel.z += -tipAxisZ * 1.9 * pwr;
      ctx.bodies[SEG.L_SHIN].angVel.x += tipAxisX * 3.1 * pwr;
      ctx.bodies[SEG.L_SHIN].angVel.z += tipAxisZ * 3.1 * pwr;
      ctx.bodies[SEG.R_SHIN].angVel.x += tipAxisX * 2.7 * pwr;
      ctx.bodies[SEG.R_SHIN].angVel.z += tipAxisZ * 2.7 * pwr;
      ctx.mode = 'LIMP';
      ctx.standBalanceDeficit = 0;
      ctx.standSpinAccum = 0;
      ctx.limpTimer = 0;
      ctx.limpSettleTimer = 0;
      ctx.limpAirTime = 0;
      ctx.anyGroundTouched = false;
      ctx.impactStunTimer = 0.24;
      ctx.postStunTimer = 0;
      ctx.flailSeed = (Math.abs(ctx.currentYaw) * 3.7 + Math.abs(impWorldX - impWorldZ)) % (Math.PI * 2);
    }
  } else {
    if (ctx.mode === 'GET_UP') {
      if (Boolean(strikeType) || strength >= 1.45) {
        const interrupted = tryInterruptGetUp(
          ctx,
          impWorldX,
          impWorldY,
          impWorldZ,
          strength,
          hitBodyPart,
          strikeType
        );
        if (!interrupted) {
          ctx.limpSettleTimer = 0;
          return;
        }
      } else {
        ctx.standStaggerTimer = Math.max(ctx.standStaggerTimer, 0.20);
        return;
      }
    }
    ctx.limpSettleTimer = 0;
    ctx.impactStunTimer = Math.max(ctx.impactStunTimer, 0.52);
    ctx.postStunTimer = 0;
  }
}
