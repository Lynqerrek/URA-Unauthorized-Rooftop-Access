import * as THREE from 'three';
import {
  normalizeAngle,
  PHYSICS_CONSTANTS,
  PhysicsEngine,
  shortestAngleDiff,
} from '../physics';
import { PunchStrikeType } from '../types';
import { ImpactEvaluator } from './impactEvaluator';
import { StrikeSelector } from './strikeSelector';
import { TargetLockController } from './targetLock';
import { canEnterCombatMode, CombatContext, CombatRuntimeState } from './types';

const { PLAYER_RADIUS } = PHYSICS_CONSTANTS;

/**
 * Handles active strike lifecycle: attack input queuing, strike initiation,
 * lunge velocity computation, hit-stop timing, target rotation tracking,
 * pocket collision clamping, and combo chaining.
 */
export class StrikeExecutionController {
  public handlePrimaryAttackPressed(
    state: CombatRuntimeState,
    targetLock: TargetLockController,
    strikeSelector: StrikeSelector,
    physics: PhysicsEngine,
    ctx: CombatContext
  ): void {
    if (!state.attackModeHeld || !canEnterCombatMode(ctx)) return;
    if (state.punchTimer > 0) {
      const p = 1 - state.punchTimer / Math.max(0.01, state.punchDuration);
      if (p >= 0.20) {
        state.punchQueued = true;
        state.punchQueuedKind = 'punch';
      }
    } else {
      const nextStrike = strikeSelector.selectNextStrike(
        state,
        targetLock,
        physics,
        ctx,
        state.punchComboWindowTimer > 0
      );
      this.startPunch(state, targetLock, physics, ctx, nextStrike);
    }
  }

  public handleKickAttackPressed(
    state: CombatRuntimeState,
    targetLock: TargetLockController,
    strikeSelector: StrikeSelector,
    physics: PhysicsEngine,
    ctx: CombatContext
  ): void {
    if (!canEnterCombatMode(ctx)) return;
    if (state.punchTimer > 0) {
      const p = 1 - state.punchTimer / Math.max(0.01, state.punchDuration);
      if (p >= 0.20) {
        state.punchQueued = true;
        state.punchQueuedKind = 'kick';
      }
    } else {
      const nextKick = strikeSelector.selectNextKickStrike(state, targetLock, physics, ctx);
      this.startPunch(state, targetLock, physics, ctx, nextKick);
    }
  }

  public startPunch(
    state: CombatRuntimeState,
    targetLock: TargetLockController,
    physics: PhysicsEngine,
    ctx: CombatContext,
    type: PunchStrikeType
  ): void {
    if (!canEnterCombatMode(ctx)) return;
    if (!ctx.infiniteStamina && (ctx.exhaustedTimer > 0 || ctx.stamina <= 0.1)) return;
    if (!state.lockedTargetDummy) {
      targetLock.findCombatTarget(state, physics, ctx);
    }

    // Pause stamina regeneration during strike; actual stamina drain matches damage landed 1:1
    if (!ctx.infiniteStamina) {
      state.punchStaminaDelay = 0.60;
    }

    // Consume slip-counter burst once punch fires
    state.lastSlipCounterWindow = 0;
    state.combatSlipDir = 0;
    state.combatSlipTimer = 0;

    state.punchType = type;
    state.punchDuration =
      type === 'JAB'
        ? 0.26
        : type === 'RIGHT_ELBOW'
        ? 0.33
        : type === 'LEFT_ELBOW'
        ? 0.35
        : type === 'RIGHT_CROSS' || type === 'RIGHT_BODY_CROSS'
        ? 0.34
        : type === 'LEFT_BODY_HOOK' || type === 'LEFT_SHOVEL_HOOK'
        ? 0.36
        : type === 'RIGHT_BODY_HOOK' || type === 'CLINCH_KNEE'
        ? 0.38
        : type === 'LEFT_UPPERCUT'
        ? 0.37
        : type === 'RIGHT_UPPERCUT'
        ? 0.39
        : type === 'LEFT_HOOK'
        ? 0.38
        : type === 'RIGHT_HOOK'
        ? 0.40
        : type === 'LOW_LEG_KICK'
        ? 0.42
        : type === 'FRONT_PUSH_KICK' || type === 'LEFT_OVERHAND'
        ? 0.44
        : type === 'ROUNDHOUSE_KICK'
        ? 0.48
        : 0.46; // RIGHT_OVERHAND
    state.punchTimer = state.punchDuration;
    state.punchQueued = false;
    state.punchHitApplied = false;
    state.punchHitStopTimer = 0;
    state.punchComboWindowTimer = 0.90;
    ctx.onClearIdleQuirk();
    state.attackModeActive = true;
    state.combatStrikeId++;

    if (state.lockedTargetDummy) {
      const isFlooredTarget =
        state.lockedTargetHeadWorld.y - ctx.pos.y < 0.78 &&
        state.lockedTargetChestWorld.y - ctx.pos.y < 0.78;
      if (isFlooredTarget) {
        state.lockedTargetWorld.copy(state.lockedTargetParts[state.lockedTargetPart]);
      } else if (type === 'LOW_LEG_KICK') {
        state.lockedTargetWorld.copy(
          state.lockedTargetPart === 'R_LEG'
            ? state.lockedTargetParts.R_LEG
            : state.lockedTargetParts.L_LEG
        );
      } else if (
        (type === 'LEFT_BODY_HOOK' ||
          type === 'RIGHT_BODY_HOOK' ||
          type === 'LEFT_SHOVEL_HOOK' ||
          type === 'RIGHT_BODY_CROSS' ||
          type === 'CLINCH_KNEE' ||
          type === 'FRONT_PUSH_KICK') &&
        (state.lockedTargetPart === 'HEAD' || state.lockedTargetPart === 'CHEST')
      ) {
        state.lockedTargetWorld.copy(state.lockedTargetParts.STOMACH);
      } else if (
        type === 'ROUNDHOUSE_KICK' &&
        state.lockedTargetPart === 'CHEST'
      ) {
        state.lockedTargetWorld.copy(state.lockedTargetParts.HEAD);
      } else {
        state.lockedTargetWorld.copy(state.lockedTargetParts[state.lockedTargetPart]);
      }
    }

    let nextRotation = ctx.currentRotation;
    if (state.lockedTargetDummy) {
      const toTargetYaw = Math.atan2(
        state.lockedTargetDummy.x - ctx.pos.x,
        state.lockedTargetDummy.z - ctx.pos.z
      );
      const yawDiff = shortestAngleDiff(nextRotation, toTargetYaw);
      const isKickOrKnee =
        type === 'FRONT_PUSH_KICK' ||
        type === 'ROUNDHOUSE_KICK' ||
        type === 'LOW_LEG_KICK' ||
        type === 'CLINCH_KNEE';
      nextRotation = normalizeAngle(nextRotation + yawDiff * (isKickOrKnee ? 0.94 : 0.86));
    } else {
      const yawDiff = shortestAngleDiff(nextRotation, ctx.camYaw);
      nextRotation = normalizeAngle(nextRotation + yawDiff * 0.65);
    }
    ctx.setRotation(nextRotation);

    const fwdX = Math.sin(nextRotation);
    const fwdZ = Math.cos(nextRotation);
    const crouchScale = ctx.crouching ? 0.58 : 1.0;

    const baseLunge =
      type === 'RIGHT_OVERHAND' || type === 'LEFT_OVERHAND'
        ? 2.85
        : type === 'RIGHT_CROSS' || type === 'RIGHT_BODY_CROSS'
        ? 2.45
        : type === 'ROUNDHOUSE_KICK' || type === 'FRONT_PUSH_KICK' || type === 'LOW_LEG_KICK'
        ? 2.20
        : type === 'CLINCH_KNEE'
        ? 2.35
        : type === 'RIGHT_UPPERCUT' || type === 'LEFT_UPPERCUT'
        ? 2.10
        : type === 'RIGHT_HOOK' ||
          type === 'LEFT_HOOK' ||
          type === 'RIGHT_BODY_HOOK' ||
          type === 'LEFT_BODY_HOOK' ||
          type === 'LEFT_SHOVEL_HOOK'
        ? 2.05
        : type === 'JAB'
        ? 1.95
        : 1.55;

    let lungeSpd = baseLunge;
    if (state.lockedTargetDummy) {
      const dist = Math.hypot(
        state.lockedTargetDummy.x - ctx.pos.x,
        state.lockedTargetDummy.z - ctx.pos.z
      );
      const surfaceGap = Math.max(0, dist - state.lockedTargetDummy.radius);
      const idealPocket =
        type === 'RIGHT_ELBOW' ||
        type === 'LEFT_ELBOW' ||
        type === 'CLINCH_KNEE' ||
        type === 'RIGHT_UPPERCUT' ||
        type === 'LEFT_UPPERCUT' ||
        type === 'RIGHT_BODY_HOOK' ||
        type === 'LEFT_BODY_HOOK' ||
        type === 'LEFT_SHOVEL_HOOK'
          ? 0.40
          : type === 'RIGHT_HOOK' ||
            type === 'LEFT_HOOK' ||
            type === 'LEFT_OVERHAND' ||
            type === 'RIGHT_OVERHAND'
          ? 0.48
          : type === 'FRONT_PUSH_KICK' ||
            type === 'ROUNDHOUSE_KICK' ||
            type === 'LOW_LEG_KICK'
          ? 0.68
          : 0.54;
      const gapDelta = Math.max(0, surfaceGap - idealPocket);
      const steppingIn = ctx.hasActiveMoveInput && ctx.lastMoveFwd > 0.25;
      const steppingBack = ctx.hasActiveMoveInput && ctx.lastMoveFwd < -0.25;
      if (steppingIn) {
        const targetCloseSpeed = THREE.MathUtils.clamp(gapDelta * 3.8, 0.40, 2.15);
        lungeSpd =
          surfaceGap <= idealPocket + 0.06
            ? 0.65
            : Math.min(3.65, baseLunge * 0.72 + targetCloseSpeed);
      } else if (steppingBack) {
        lungeSpd = 0.28;
      } else {
        // Stationary strike steps into pocket weight-transfer so punches/kicks connect cleanly against backing-up targets
        const stationaryClose = THREE.MathUtils.clamp(gapDelta * 3.1, 0.35, 2.25);
        lungeSpd =
          surfaceGap <= idealPocket + 0.06
            ? 0.42
            : Math.min(3.15, baseLunge * 0.62 + stationaryClose);
      }
    }

    lungeSpd *= crouchScale;
    state.punchLungeVelX = fwdX * lungeSpd;
    state.punchLungeVelZ = fwdZ * lungeSpd;
  }

  public stepActiveStrike(
    state: CombatRuntimeState,
    targetLock: TargetLockController,
    strikeSelector: StrikeSelector,
    impactEvaluator: ImpactEvaluator,
    physics: PhysicsEngine,
    ctx: CombatContext,
    dt: number
  ): void {
    if (state.punchTimer > 0) {
      let combatDt = dt;
      if (state.punchHitStopTimer > 0) {
        state.punchHitStopTimer = Math.max(0, state.punchHitStopTimer - dt);
        combatDt = dt * 0.16;
      }

      state.punchTimer = Math.max(0, state.punchTimer - combatDt);
      const p = 1 - state.punchTimer / Math.max(0.01, state.punchDuration);
      const hitPeak =
        state.punchType === 'JAB'
          ? 0.24
          : state.punchType === 'RIGHT_ELBOW' || state.punchType === 'LEFT_ELBOW'
          ? 0.29
          : state.punchType === 'CLINCH_KNEE'
          ? 0.30
          : state.punchType === 'RIGHT_CROSS' || state.punchType === 'RIGHT_BODY_CROSS'
          ? 0.28
          : state.punchType === 'LEFT_SHOVEL_HOOK'
          ? 0.30
          : state.punchType === 'RIGHT_BODY_HOOK' || state.punchType === 'LEFT_BODY_HOOK'
          ? 0.31
          : state.punchType === 'RIGHT_UPPERCUT' || state.punchType === 'LEFT_UPPERCUT'
          ? 0.32
          : state.punchType === 'LOW_LEG_KICK'
          ? 0.33
          : state.punchType === 'FRONT_PUSH_KICK'
          ? 0.34
          : state.punchType === 'RIGHT_OVERHAND' ||
            state.punchType === 'LEFT_OVERHAND' ||
            state.punchType === 'ROUNDHOUSE_KICK'
          ? 0.37
          : 0.33;
      const isKickOrKnee =
        state.punchType === 'FRONT_PUSH_KICK' ||
        state.punchType === 'ROUNDHOUSE_KICK' ||
        state.punchType === 'LOW_LEG_KICK' ||
        state.punchType === 'CLINCH_KNEE';
      if (!state.punchHitApplied && p < hitPeak && state.lockedTargetDummy) {
        const toTargetYaw = Math.atan2(
          state.lockedTargetDummy.x - ctx.pos.x,
          state.lockedTargetDummy.z - ctx.pos.z
        );
        const trackYawDiff = shortestAngleDiff(ctx.currentRotation, toTargetYaw);
        const trackRate = isKickOrKnee ? 11.5 : 5.5;
        ctx.setRotation(
          normalizeAngle(
            ctx.currentRotation + trackYawDiff * Math.min(1, combatDt * trackRate)
          )
        );
      }
      if (!state.punchHitApplied) {
        if (isKickOrKnee) {
          if (p >= 0.15) {
            impactEvaluator.evaluateLegStrikeStep(state, targetLock, physics, ctx, p, hitPeak);
          }
        } else if (p >= hitPeak) {
          impactEvaluator.evaluatePunchImpact(state, targetLock, physics, ctx);
        }
      }

      // Preserve punch lunge momentum into impact peak, then plant crisply
      const lungeDamp = p < hitPeak ? 3.8 : 14.0;
      state.punchLungeVelX = THREE.MathUtils.damp(state.punchLungeVelX, 0, lungeDamp, combatDt);
      state.punchLungeVelZ = THREE.MathUtils.damp(state.punchLungeVelZ, 0, lungeDamp, combatDt);

      // Prevent lunging inward through locked target capsule
      if (state.lockedTargetDummy) {
        const dx = state.lockedTargetDummy.x - ctx.pos.x;
        const dz = state.lockedTargetDummy.z - ctx.pos.z;
        const dist = Math.hypot(dx, dz);
        const minPocket = PLAYER_RADIUS + state.lockedTargetDummy.radius + 0.06;
        if (dist <= minPocket && dist > 1e-4) {
          const nx = dx / dist;
          const nz = dz / dist;
          const inward = state.punchLungeVelX * nx + state.punchLungeVelZ * nz;
          if (inward > 0) {
            state.punchLungeVelX -= nx * inward;
            state.punchLungeVelZ -= nz * inward;
          }
        }
      }

      if ((state.punchQueued && p >= 0.80) || state.punchTimer === 0) {
        const canChainStamina = ctx.infiniteStamina || ctx.exhaustedTimer <= 0;
        const canChainInput = state.attackModeHeld || state.punchQueuedKind === 'kick';
        const shouldChain =
          state.punchQueued && canChainInput && canEnterCombatMode(ctx) && canChainStamina;
        const queuedKind = state.punchQueuedKind;
        state.punchQueued = false;
        state.punchQueuedKind = 'punch';
        if (shouldChain) {
          const nextStrike =
            queuedKind === 'kick'
              ? strikeSelector.selectNextKickStrike(state, targetLock, physics, ctx)
              : strikeSelector.selectNextStrike(state, targetLock, physics, ctx, true);
          this.startPunch(state, targetLock, physics, ctx, nextStrike);
        } else if (state.punchTimer === 0) {
          state.punchLungeVelX = 0;
          state.punchLungeVelZ = 0;
        }
      }
    } else {
      state.punchHitStopTimer = 0;
      state.punchLungeVelX = 0;
      state.punchLungeVelZ = 0;
    }
  }
}
