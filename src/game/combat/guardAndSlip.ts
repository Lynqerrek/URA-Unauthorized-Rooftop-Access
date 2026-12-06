import * as THREE from 'three';
import {
  canEnterCombatMode,
  CombatContext,
  CombatModeCheckContext,
  CombatRuntimeState,
} from './types';

/**
 * Manages boxing guard stance, Q/E head-slip dodges, slip-counter windows,
 * combat cooldown/combo timers, and camera punch recoil springs.
 */
export class GuardAndSlipController {
  public handleSlipKeyPressed(
    state: CombatRuntimeState,
    slipDir: -1 | 1,
    ctx: CombatModeCheckContext
  ): void {
    if (!state.attackModeHeld || !canEnterCombatMode(ctx)) return;
    state.combatSlipDir = slipDir;
    state.combatSlipTimer = 0.34;
    state.lastSlipSide = slipDir;
    state.lastSlipCounterWindow = 0.55;
  }

  public tickTimers(state: CombatRuntimeState, dt: number): void {
    if (state.punchComboWindowTimer > 0) {
      state.punchComboWindowTimer = Math.max(0, state.punchComboWindowTimer - dt);
    }
    if (state.punchStaminaDelay > 0) {
      state.punchStaminaDelay = Math.max(0, state.punchStaminaDelay - dt);
    }
    if (state.lastSlipCounterWindow > 0) {
      state.lastSlipCounterWindow = Math.max(0, state.lastSlipCounterWindow - dt);
      if (state.lastSlipCounterWindow === 0) {
        state.lastSlipSide = 0;
      }
    }
    if (state.combatComboResetTimer > 0) {
      state.combatComboResetTimer = Math.max(0, state.combatComboResetTimer - dt);
      if (state.combatComboResetTimer === 0) {
        state.combatComboCount = 0;
        state.combatComboDamage = 0;
      }
    }
  }

  public updateCameraRecoil(state: CombatRuntimeState, dt: number): void {
    const camRollAcc = -145 * state.camPunchRoll - 13.5 * state.camPunchRollVel;
    state.camPunchRollVel += camRollAcc * dt;
    state.camPunchRoll = THREE.MathUtils.clamp(
      state.camPunchRoll + state.camPunchRollVel * dt,
      -0.06,
      0.06
    );
    if (Math.abs(state.camPunchRoll) < 0.0005 && Math.abs(state.camPunchRollVel) < 0.005) {
      state.camPunchRoll = 0;
      state.camPunchRollVel = 0;
    }
    state.camFovKick = THREE.MathUtils.damp(state.camFovKick, 0, 12, dt);
  }

  public stepSlipStance(state: CombatRuntimeState, ctx: CombatContext, dt: number): void {
    if (state.attackModeActive && state.punchTimer <= 0) {
      const qHeld = Boolean(ctx.qHeld);
      const eHeld = Boolean(ctx.eHeld);
      if (qHeld && !eHeld) {
        state.combatSlipDir = -1;
        state.lastSlipSide = -1;
        state.lastSlipCounterWindow = Math.max(state.lastSlipCounterWindow, 0.38);
      } else if (eHeld && !qHeld) {
        state.combatSlipDir = 1;
        state.lastSlipSide = 1;
        state.lastSlipCounterWindow = Math.max(state.lastSlipCounterWindow, 0.38);
      } else if (state.combatSlipTimer > 0) {
        state.combatSlipTimer = Math.max(0, state.combatSlipTimer - dt);
        if (state.combatSlipTimer === 0) {
          state.combatSlipDir = 0;
        }
      } else {
        state.combatSlipDir = 0;
      }
    } else {
      state.combatSlipDir = 0;
      state.combatSlipTimer = 0;
    }
  }
}
