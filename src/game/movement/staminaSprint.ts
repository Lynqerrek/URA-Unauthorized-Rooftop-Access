import * as THREE from 'three';
import { CombatEngine } from '../combat';
import { PHYSICS_CONSTANTS } from '../physics';
import { getPhysiqueModifiers } from '../physique';
import { ControllerSettings, SurfaceType } from '../types';
import {
  isBackwardInputHeld,
  MAX_STAMINA,
  MovementRuntimeState,
} from './types';

const { FALL_SAFE_SPEED, PLAYER_SPRINT_THRESHOLD } = PHYSICS_CONSTANTS;

/**
 * Manages player stamina, sprint meter (hold & tap-sprint), exhaustion recovery,
 * physique-scaled max health, and fall damage calculation.
 */
export class StaminaSprintController {
  public initHealth(state: MovementRuntimeState, muscle: number, fat: number): void {
    const initPhys = getPhysiqueModifiers(muscle, fat);
    state.maxHealth = initPhys.maxHealth;
    state.health = state.maxHealth;
  }

  public updatePhysique(state: MovementRuntimeState, muscle: number, fat: number): void {
    const phys = getPhysiqueModifiers(muscle, fat);
    const prevMax = state.maxHealth;
    state.maxHealth = phys.maxHealth;
    if (!state.wasted && prevMax > 0) {
      const ratio = state.health / prevMax;
      state.health = THREE.MathUtils.clamp(Math.round(ratio * state.maxHealth), 1, state.maxHealth);
    }
  }

  public spendCombatStamina(
    state: MovementRuntimeState,
    combat: CombatEngine,
    amount: number,
    infiniteStamina: boolean
  ): void {
    if (!infiniteStamina && amount > 0) {
      state.stamina = Math.max(0, state.stamina - amount);
      combat.punchStaminaDelay = 0.60;
      if (state.stamina <= 0.1) {
        state.exhaustedTimer = 2.4;
        state.sprintMeter = 0;
        combat.punchQueued = false;
      }
    }
  }

  public spendActionStamina(
    state: MovementRuntimeState,
    baseCost: number,
    staminaDrainMult: number,
    infiniteStamina: boolean
  ): void {
    if (!infiniteStamina) {
      state.stamina = Math.max(0, state.stamina - baseCost * staminaDrainMult);
      if (state.stamina <= 0.1) {
        state.exhaustedTimer = 2.4;
        state.sprintMeter = 0;
      }
    }
  }

  public getStaminaClimbSpeedFactor(
    state: MovementRuntimeState,
    settings: ControllerSettings
  ): number {
    if (settings.infiniteStamina || state.stamina >= 100) {
      return 1.0;
    }
    const s = THREE.MathUtils.clamp(state.stamina, 0, 100);
    if (s >= 10) {
      const t = (100 - s) / 90;
      return 1.0 - 0.45 * Math.pow(t, 1.15);
    }
    const lowT = (10 - s) / 10;
    return 0.55 - 0.35 * Math.pow(lowT, 1.25);
  }

  public handleSprintPressed(
    state: MovementRuntimeState,
    keys: ReadonlySet<string>,
    combat?: CombatEngine,
    ragdollActive = false
  ): void {
    state.sprintHeld = true;
    if (
      state.wasted ||
      state.exhaustedTimer > 0 ||
      ragdollActive ||
      state.wallSlamTimer > 0 ||
      state.landHardTimer > 0 ||
      state.climbTimer > 0 ||
      state.jumpLaunchPending
    ) {
      return;
    }

    if (state.activeLadder) {
      if (state.ladderMountTimer > 0 || state.ladderExitTimer > 0) {
        return;
      }
      const climbUp = keys.has('KeyW') || keys.has('ArrowUp');
      const climbDown = keys.has('KeyS') || keys.has('ArrowDown');
      if (climbUp !== climbDown) {
        state.sprintMeter = Math.min(10.0, state.sprintMeter + 4.0);
      }
      return;
    }

    if (
      state.grounded &&
      !state.crouching &&
      (!combat || (!combat.attackModeActive && combat.punchTimer <= 0)) &&
      !isBackwardInputHeld(keys) &&
      state.lastResolvedSpeed >= 1.2
    ) {
      state.sprintMeter = Math.min(10.0, state.sprintMeter + 4.0);
    }
  }

  public decaySprintMeter(
    state: MovementRuntimeState,
    timeStep: number,
    fastDecay = false
  ): void {
    const decayRate = fastDecay ? 0.34 : 0.14;
    state.sprintMeter = Math.max(0.0, state.sprintMeter - decayRate * timeStep);
  }

  public stepLadderSprintMeter(
    state: MovementRuntimeState,
    climbDir: number,
    timeStep: number
  ): void {
    if (climbDir !== 0 && state.sprintHeld && state.exhaustedTimer <= 0) {
      if (state.sprintMeter < PLAYER_SPRINT_THRESHOLD) {
        state.sprintMeter = Math.min(
          PLAYER_SPRINT_THRESHOLD,
          state.sprintMeter + 0.22 * timeStep
        );
      } else {
        state.sprintMeter = Math.max(
          PLAYER_SPRINT_THRESHOLD,
          state.sprintMeter - 0.08 * timeStep
        );
      }
    } else {
      this.decaySprintMeter(state, timeStep, false);
    }
  }

  private applySprintStaminaDrain(
    state: MovementRuntimeState,
    staminaDrainMult: number,
    dt: number
  ): void {
    const tapExtra = Math.max(0, state.sprintMeter / PLAYER_SPRINT_THRESHOLD - 1.0);
    const drain = (31.25 + tapExtra * 16.25) * staminaDrainMult;
    state.stamina = Math.max(0, state.stamina - drain * dt);
    if (state.stamina <= 0.1) {
      state.exhaustedTimer = 2.4;
      state.sprintMeter = 0;
    }
  }

  public stepLadderStamina(
    state: MovementRuntimeState,
    params: {
      climbDir: number;
      staminaDrainMult: number;
      infiniteStamina: boolean;
      dt: number;
    }
  ): void {
    const { climbDir, staminaDrainMult, infiniteStamina, dt } = params;
    const isLadderSprintActive =
      climbDir !== 0 &&
      state.exhaustedTimer <= 0 &&
      (state.sprintHeld || state.sprintMeter >= 1.0);

    if (isLadderSprintActive && !infiniteStamina) {
      this.applySprintStaminaDrain(state, staminaDrainMult, dt);
    } else {
      const regen = climbDir === 0 ? 14.0 : 7.5;
      state.stamina = Math.min(MAX_STAMINA, state.stamina + regen * dt);
    }
  }

  public applyFallDamage(
    state: MovementRuntimeState,
    impactSpeed: number,
    settings: ControllerSettings,
    surface: SurfaceType = state.currentSurface,
    onWasted?: () => void
  ): void {
    if (impactSpeed <= FALL_SAFE_SPEED || state.wasted) return;
    const phys = getPhysiqueModifiers(settings.muscle, settings.fat);
    const vSafeSq = FALL_SAFE_SPEED * FALL_SAFE_SPEED;
    const vLethalSq = 21.8 * 21.8;
    const energyRatio = Math.max(0, (impactSpeed * impactSpeed - vSafeSq) / (vLethalSq - vSafeSq));
    const surfaceMult = surface === 'grass' ? 0.82 : surface === 'wood' ? 0.9 : 1.0;
    const baseDmg = Math.pow(energyRatio, 1.12) * 100.0 * surfaceMult;
    const dmg = Math.min(state.maxHealth, Math.max(1, Math.round(baseDmg * phys.fallDamageMult)));
    state.health = Math.max(0, state.health - dmg);
    state.recentDamage = dmg;
    state.recentDamageTimer = 0.85;
    if (state.health <= 0) {
      state.wasted = true;
      state.wastedTimer = 0;
      onWasted?.();
    }
  }

  public stepSprintAndStamina(
    state: MovementRuntimeState,
    combat: CombatEngine,
    params: {
      hasMoveInput: boolean;
      blockedAgainstWall: boolean;
      movingBackward: boolean;
      staminaDrainMult: number;
      infiniteStamina: boolean;
      timeStep: number;
      dt: number;
    }
  ): boolean {
    const {
      hasMoveInput,
      blockedAgainstWall,
      movingBackward,
      staminaDrainMult,
      infiniteStamina,
      timeStep,
      dt,
    } = params;

    // Backward movement is strictly walk/crouch-only; combat stance also stays in controlled footwork (no sprint).
    const canSprintNow =
      hasMoveInput &&
      !blockedAgainstWall &&
      !movingBackward &&
      !state.crouching &&
      !combat.attackModeActive &&
      combat.punchTimer <= 0 &&
      state.grounded &&
      state.exhaustedTimer <= 0;

    if (state.sprintHeld && canSprintNow && state.lastResolvedSpeed >= 1.8) {
      if (state.sprintMeter < PLAYER_SPRINT_THRESHOLD) {
        state.sprintMeter = Math.min(
          PLAYER_SPRINT_THRESHOLD,
          state.sprintMeter + 0.22 * timeStep
        );
      } else {
        state.sprintMeter = Math.max(
          PLAYER_SPRINT_THRESHOLD,
          state.sprintMeter - 0.08 * timeStep
        );
      }
    } else {
      this.decaySprintMeter(state, timeStep, movingBackward || blockedAgainstWall);
    }

    const isSprintingActive =
      canSprintNow && (state.sprintHeld || state.sprintMeter >= 1.0);
    const hasSprintSpeed = state.lastResolvedSpeed >= 2.2;

    if (isSprintingActive && hasSprintSpeed && !infiniteStamina) {
      this.applySprintStaminaDrain(state, staminaDrainMult, dt);
    } else if (
      state.grounded &&
      combat.punchTimer <= 0 &&
      combat.punchStaminaDelay <= 0
    ) {
      const movingFastEnoughToSlowRegen =
        hasMoveInput &&
        !blockedAgainstWall &&
        state.lastResolvedSpeed >= 1.25 &&
        state.moveBlendRatio > 1.25;
      const regen =
        state.exhaustedTimer > 0
          ? 24.0
          : hasMoveInput && !blockedAgainstWall && state.lastResolvedSpeed > 0.2
          ? movingFastEnoughToSlowRegen
            ? 7.5
            : 14.0
          : 28.0;
      state.stamina = Math.min(MAX_STAMINA, state.stamina + regen * dt);
    }

    return isSprintingActive;
  }
}
