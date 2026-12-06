import * as THREE from 'three';
import { CombatEngine } from '../combat';
import { normalizeAngle, PHYSICS_CONSTANTS, PhysicsEngine, shortestAngleDiff } from '../physics';
import { getPhysiqueModifiers } from '../physique';
import { LadderPoseInfo } from '../playerAnims';
import { RagdollEngine } from '../ragdoll';
import { ControllerSettings, LadderVolume } from '../types';
import { StaminaSprintController } from './staminaSprint';
import { LADDER_JUMP_STAMINA_COST, MovementRuntimeState, MovementStepContext } from './types';

const { STEP_UP_MAX_AIR, PLAYER_SPRINT_THRESHOLD } = PHYSICS_CONSTANTS;

/**
 * Handles watchtower ladder proximity checks, Space-to-mount (bottom/mid/top deck),
 * mid-air ladder catch & arrest sag/rebound, climbing/sliding, stamina recovery on idle rungs,
 * and ladder jump/drop/exit transitions.
 */
export class LadderController {
  private readonly staminaSprint: StaminaSprintController;

  constructor(staminaSprint: StaminaSprintController) {
    this.staminaSprint = staminaSprint;
  }

  public buildLadderPoseInfo(state: MovementRuntimeState): LadderPoseInfo | null {
    if (!state.activeLadder) return null;
    const mountProg =
      state.ladderMountTimer > 0
        ? THREE.MathUtils.clamp(1 - state.ladderMountTimer / state.ladderMountDuration, 0, 1)
        : 1;
    return {
      rungX: state.activeLadder.rungX,
      rungZ: state.activeLadder.rungZ,
      outX: state.activeLadder.outX,
      outZ: state.activeLadder.outZ,
      railHalfWidth: state.activeLadder.railHalfWidth,
      baseY: state.activeLadder.baseY,
      topY: state.activeLadder.topY,
      rungYs: state.activeLadder.rungYs,
      exitProgress:
        state.ladderExitTimer > 0
          ? THREE.MathUtils.clamp(1 - state.ladderExitTimer / state.ladderExitDuration, 0, 1)
          : 0,
      mountBlend: state.ladderMountTimer > 0 ? THREE.MathUtils.clamp(mountProg, 0, 1) : 1,
      isTopMount: state.ladderMountTimer > 0 && state.ladderTopMount ? true : undefined,
      airCatchProgress:
        state.ladderAirCatch && state.ladderMountTimer > 0 ? mountProg : undefined,
      airCatchSide: state.ladderAirCatch ? state.ladderAirCatchSide : undefined,
      airCatchSeverity: state.ladderAirCatch
        ? THREE.MathUtils.clamp(0.42 + Math.max(0, -state.ladderAirCatchEntryVelY) * 0.06, 0.42, 1)
        : undefined,
      sliding: state.ladderSliding,
    };
  }

  public isNearAnyLadder(state: MovementRuntimeState, physics: PhysicsEngine): boolean {
    const fwdX = Math.sin(state.currentRotation);
    const fwdZ = Math.cos(state.currentRotation);
    for (const ladder of physics.world.ladders ?? []) {
      if (state.pos.y < ladder.baseY + 0.3 || state.pos.y > ladder.topY + 0.15) continue;
      const dx = state.pos.x - ladder.rungX;
      const dz = state.pos.z - ladder.rungZ;
      const outDist = dx * ladder.outX + dz * ladder.outZ;
      const latDist = Math.abs(dx * -ladder.outZ + dz * ladder.outX);
      const facingLadderDot = fwdX * -ladder.outX + fwdZ * -ladder.outZ;
      if (outDist >= -0.15 && outDist <= 0.95 && latDist <= 0.55 && facingLadderDot > 0.05) {
        return true;
      }
    }
    return false;
  }

  private startAirCatchLadder(
    state: MovementRuntimeState,
    ladder: LadderVolume,
    latSigned: number,
    settings: ControllerSettings,
    onCameraImpactVel: (delta: number) => void
  ): void {
    const downwardSpeed = Math.max(0, -state.vel.y);
    const catchStartY = THREE.MathUtils.clamp(state.pos.y, ladder.baseY + 0.02, ladder.topY - 0.26);

    const climbMult = getPhysiqueModifiers(settings.muscle, settings.fat).climbSpeedMult;
    const catchDuration =
      downwardSpeed < 3.4
        ? THREE.MathUtils.lerp(1.04, 1.22, downwardSpeed / 3.4)
        : THREE.MathUtils.clamp(1.22 + (downwardSpeed - 3.4) * 0.035, 1.22, 1.56);
    const sagDist =
      downwardSpeed < 3.4
        ? THREE.MathUtils.lerp(0.16, 0.28, downwardSpeed / 3.4)
        : THREE.MathUtils.clamp(0.28 + (downwardSpeed - 3.4) * 0.036, 0.28, 0.58);
    const peakSagY = Math.max(ladder.baseY, catchStartY - sagDist);
    const pullUpBack = Math.min(0.24, (catchStartY - peakSagY) * 0.54);
    const settledEndY = THREE.MathUtils.clamp(
      peakSagY + pullUpBack,
      ladder.baseY,
      ladder.topY - 0.26
    );

    state.activeLadder = ladder;
    state.ladderAirCatch = true;
    state.ladderTopMount = false;
    state.ladderAirCatchEntryVelY = state.vel.y;
    state.ladderAirCatchPeakSagY = peakSagY;
    state.ladderAirCatchSide =
      Math.abs(latSigned) > 0.04
        ? latSigned >= 0
          ? 1
          : -1
        : ++state.climbCounter % 2 === 0
        ? 1
        : -1;
    state.ladderMountDuration = catchDuration;
    state.ladderMountTimer = catchDuration;
    state.ladderMountStartPos.set(state.pos.x, catchStartY, state.pos.z);
    state.ladderMountEndPos.set(
      ladder.rungX + ladder.outX * 0.34,
      settledEndY,
      ladder.rungZ + ladder.outZ * 0.34
    );
    state.ladderExitTimer = 0;
    state.ladderClimbSpeed = 0;
    state.ladderDropQueued = false;
    state.crouching = false;
    state.crouchWanted = false;
    state.vel.set(0, 0, 0);
    state.grounded = false;
    state.jumpedIntoAir = false;
    state.airborneTime = 0;
    state.visualStepOffsetY = 0;
    state.moveBlendRatio = 0;
    onCameraImpactVel(
      -THREE.MathUtils.clamp(
        (0.95 + downwardSpeed * 0.28) / Math.max(0.75, climbMult),
        0.95,
        4.1
      )
    );
  }

  public tryAutoGrabLadderInAir(
    state: MovementRuntimeState,
    physics: PhysicsEngine,
    ragdollEngine: RagdollEngine,
    settings: ControllerSettings,
    onCameraImpactVel: (delta: number) => void,
    floorY?: number
  ): LadderVolume | null {
    if (
      state.ladderCooldownTimer > 0 ||
      state.grounded ||
      state.wasted ||
      ragdollEngine.playerState.active ||
      state.climbTimer > 0 ||
      state.activeLadder
    ) {
      return null;
    }

    const fwdX = Math.sin(state.currentRotation);
    const fwdZ = Math.cos(state.currentRotation);
    const curFloorY =
      floorY ??
      physics.getFloorHeightUnder(state.pos.x, state.pos.z, state.pos.y, STEP_UP_MAX_AIR).y;

    for (const ladder of physics.world.ladders ?? []) {
      const meaningfullyAirborne =
        state.jumpedIntoAir || state.airborneTime > 0.14 || state.pos.y - curFloorY >= 0.24;
      if (!meaningfullyAirborne) continue;

      const dx = state.pos.x - ladder.rungX;
      const dz = state.pos.z - ladder.rungZ;
      const outDist = dx * ladder.outX + dz * ladder.outZ;
      const latSigned = dx * -ladder.outZ + dz * ladder.outX;
      const latDist = Math.abs(latSigned);
      const facingLadderDot = fwdX * -ladder.outX + fwdZ * -ladder.outZ;

      if (
        state.pos.y >= ladder.baseY + 0.45 &&
        state.pos.y <= ladder.topY + 0.04 &&
        (state.pos.y <= ladder.topY - 0.18 || state.vel.y <= 0.8) &&
        state.vel.y >= -15.5 &&
        outDist >= -0.06 &&
        outDist <= 0.86 &&
        latDist <= 0.44 &&
        facingLadderDot > 0.15
      ) {
        this.startAirCatchLadder(state, ladder, latSigned, settings, onCameraImpactVel);
        return ladder;
      }
    }
    return null;
  }

  public tryMountLadderWithSpace(
    state: MovementRuntimeState,
    physics: PhysicsEngine,
    settings: ControllerSettings,
    onCameraImpactVel: (delta: number) => void
  ): LadderVolume | null {
    if (state.ladderCooldownTimer > 0 || state.crouching) return null;

    const fwdX = Math.sin(state.currentRotation);
    const fwdZ = Math.cos(state.currentRotation);

    for (const ladder of physics.world.ladders ?? []) {
      const dx = state.pos.x - ladder.rungX;
      const dz = state.pos.z - ladder.rungZ;
      const outDist = dx * ladder.outX + dz * ladder.outZ;
      const latSigned = dx * -ladder.outZ + dz * ladder.outX;
      const latDist = Math.abs(latSigned);
      const facingLadderDot = fwdX * -ladder.outX + fwdZ * -ladder.outZ;

      // 1) Ground or mid-air directly in front of ladder rungs & facing roughly toward tower
      if (
        state.pos.y >= ladder.baseY - 0.25 &&
        state.pos.y <= ladder.topY - 0.2 &&
        outDist >= -0.05 &&
        outDist <= 0.85 &&
        latDist <= 0.42 &&
        facingLadderDot > -0.15
      ) {
        if (!state.grounded) {
          this.startAirCatchLadder(state, ladder, latSigned, settings, onCameraImpactVel);
          return ladder;
        }
        const clampedY = THREE.MathUtils.clamp(state.pos.y, ladder.baseY, ladder.topY - 0.34);
        state.activeLadder = ladder;
        state.ladderAirCatch = false;
        state.ladderTopMount = false;
        state.ladderMountDuration = 0.42;
        state.ladderMountTimer = state.ladderMountDuration;
        state.ladderMountStartPos.copy(state.pos);
        state.ladderMountEndPos.set(
          ladder.rungX + ladder.outX * 0.34,
          clampedY,
          ladder.rungZ + ladder.outZ * 0.34
        );
        state.ladderExitTimer = 0;
        state.ladderClimbSpeed = 0;
        state.ladderDropQueued = false;
        state.vel.set(0, 0, 0);
        state.grounded = false;
        return ladder;
      }

      // 2) Top deck center opening only (not wing railings, and not while running/sprinting to leap off)
      if (
        state.grounded &&
        state.lastResolvedSpeed < 2.6 &&
        Math.abs(state.pos.y - ladder.topY) <= 0.18 &&
        outDist >= -0.78 &&
        outDist <= 0.02 &&
        latDist <= 0.42 &&
        facingLadderDot < -0.15
      ) {
        state.activeLadder = ladder;
        state.ladderAirCatch = false;
        state.ladderTopMount = true;
        state.ladderMountDuration = 0.56;
        state.ladderMountTimer = state.ladderMountDuration;
        state.ladderMountStartPos.copy(state.pos);
        state.ladderMountEndPos.set(
          ladder.rungX + ladder.outX * 0.34,
          ladder.topY - 0.36,
          ladder.rungZ + ladder.outZ * 0.34
        );
        state.ladderExitTimer = 0;
        state.ladderClimbSpeed = 0;
        state.ladderDropQueued = false;
        state.vel.set(0, 0, 0);
        state.grounded = false;
        return ladder;
      }
    }
    return null;
  }

  public stepActiveLadder(
    state: MovementRuntimeState,
    combat: CombatEngine,
    dt: number,
    ctx: MovementStepContext
  ): boolean {
    if (!state.activeLadder) return false;

    combat.cancel();
    const ladder = state.activeLadder;
    const phys = getPhysiqueModifiers(ctx.settings.muscle, ctx.settings.fat);
    const physClimbMult = phys.climbSpeedMult;
    const staminaClimbFactor = this.staminaSprint.getStaminaClimbSpeedFactor(state, ctx.settings);
    const ladderClimbMult = physClimbMult * staminaClimbFactor;
    const yawDiff = shortestAngleDiff(state.currentRotation, ladder.facingYaw);
    state.currentRotation = normalizeAngle(state.currentRotation + yawDiff * Math.min(1, 12 * dt));

    if (state.ladderMountTimer > 0) {
      state.ladderSliding = false;
      this.staminaSprint.decaySprintMeter(state, dt * 50.0, false);
      const mountRate = state.ladderAirCatch
        ? physClimbMult * (0.45 + 0.55 * staminaClimbFactor)
        : state.ladderTopMount
        ? physClimbMult
        : ladderClimbMult;
      state.ladderMountTimer = Math.max(0, state.ladderMountTimer - dt * mountRate);
      const mountP = THREE.MathUtils.clamp(
        1 - state.ladderMountTimer / state.ladderMountDuration,
        0,
        1
      );

      if (state.ladderAirCatch) {
        // Snappy real-time arrest whip -> multi-beat hang/slip/scramble -> crisp hoist (zero slow-mo)
        const xzT = THREE.MathUtils.smoothstep(mountP, 0.0, 0.36);
        const leftX = -ladder.outZ;
        const leftZ = ladder.outX;
        const swayFade = 1 - THREE.MathUtils.smoothstep(mountP, 0.56, 0.86);
        const outSwing =
          Math.sin(THREE.MathUtils.clamp(mountP / 0.18, 0, 1) * Math.PI) * 0.11 -
          Math.sin(THREE.MathUtils.clamp((mountP - 0.14) / 0.28, 0, 1) * Math.PI) * 0.06 +
          Math.sin(mountP * Math.PI * 5.2) * 0.022 * swayFade;
        const latShift =
          state.ladderAirCatchSide *
          0.08 *
          Math.sin(THREE.MathUtils.clamp(mountP / 0.56, 0, 1) * Math.PI);
        state.pos.x =
          THREE.MathUtils.lerp(state.ladderMountStartPos.x, state.ladderMountEndPos.x, xzT) +
          ladder.outX * outSwing +
          leftX * latShift;
        state.pos.z =
          THREE.MathUtils.lerp(state.ladderMountStartPos.z, state.ladderMountEndPos.z, xzT) +
          ladder.outZ * outSwing +
          leftZ * latShift;

        if (mountP <= 0.15) {
          // Fast fall arrest (~0.18–0.23s) matching real gravity instead of slow-mo stretch
          const sagT = THREE.MathUtils.clamp(mountP / 0.15, 0, 1);
          const sagEase = 1 - Math.pow(1 - sagT, 2.2);
          state.pos.y = THREE.MathUtils.lerp(
            state.ladderMountStartPos.y,
            state.ladderAirCatchPeakSagY,
            sagEase
          );
        } else if (mountP <= 0.74) {
          // Elastic arrest rebound + sharp grip-slip jolt + trailing-hand catch tug while feet scramble
          const subT = (mountP - 0.15) / 0.59;
          const bounce =
            Math.sin(THREE.MathUtils.clamp(subT / 0.24, 0, 1) * Math.PI) * 0.052;
          const slip =
            Math.sin(THREE.MathUtils.clamp((subT - 0.26) / 0.2, 0, 1) * Math.PI) * -0.065;
          const tug =
            Math.sin(THREE.MathUtils.clamp((subT - 0.48) / 0.22, 0, 1) * Math.PI) * 0.032;
          state.pos.y = Math.max(ladder.baseY, state.ladderAirCatchPeakSagY + bounce + slip + tug);
        } else {
          // Crisp real-speed pull-up onto settled climbing rungs
          const recT = THREE.MathUtils.smoothstep((mountP - 0.74) / 0.26, 0, 1);
          state.pos.y = THREE.MathUtils.lerp(
            state.ladderAirCatchPeakSagY,
            state.ladderMountEndPos.y,
            recT
          );
        }

        if (mountP > 0.48 && (state.jumpQueued || state.ladderDropQueued)) {
          const isJumpOff = state.jumpQueued;
          state.jumpQueued = false;
          state.ladderDropQueued = false;
          state.spaceMountQueued = false;
          state.ladderMountTimer = 0;
          state.ladderAirCatch = false;
          state.ladderTopMount = false;
          if (isJumpOff) {
            const phys = getPhysiqueModifiers(ctx.settings.muscle, ctx.settings.fat);
            this.staminaSprint.spendActionStamina(
              state,
              LADDER_JUMP_STAMINA_COST,
              phys.staminaDrainMult,
              ctx.settings.infiniteStamina
            );
            state.vel.set(ladder.outX * 2.8, 3.8, ladder.outZ * 2.8);
            state.jumpedIntoAir = true;
            state.airborneTime = 0;
            state.state = 'JUMP';
          } else {
            state.vel.set(ladder.outX * 0.9, -0.35, ladder.outZ * 0.9);
            state.jumpedIntoAir = false;
            state.airborneTime = 0.18;
            state.state = 'FALL';
          }
          state.grounded = false;
          state.visualStepOffsetY = 0;
          state.activeLadder = null;
          state.ladderCooldownTimer = 1.05;
          return true;
        }
      } else if (state.ladderTopMount) {
        // Step cleanly out over tower deck lip before dropping feet onto top rungs
        const xzT = THREE.MathUtils.smoothstep(mountP, 0.0, 0.56);
        const yT = THREE.MathUtils.smoothstep(mountP, 0.24, 1.0);
        state.pos.x = THREE.MathUtils.lerp(state.ladderMountStartPos.x, state.ladderMountEndPos.x, xzT);
        state.pos.z = THREE.MathUtils.lerp(state.ladderMountStartPos.z, state.ladderMountEndPos.z, xzT);
        state.pos.y = THREE.MathUtils.lerp(state.ladderMountStartPos.y, state.ladderMountEndPos.y, yT);
      } else {
        const smoothT = THREE.MathUtils.smoothstep(mountP, 0, 1);
        state.pos.lerpVectors(state.ladderMountStartPos, state.ladderMountEndPos, smoothT);
      }

      if (state.ladderMountTimer === 0) {
        state.pos.copy(state.ladderMountEndPos);
        state.ladderAirCatch = false;
        state.ladderTopMount = false;
      }

      state.vel.set(0, 0, 0);
      state.state = 'LADDER_CLIMB';
      state.jumpQueued = false;
      state.ladderDropQueued = false;
      state.spaceMountQueued = false;
      return true;
    }

    if (state.ladderExitTimer > 0) {
      state.ladderSliding = false;
      this.staminaSprint.decaySprintMeter(state, dt * 50.0, false);
      state.ladderExitTimer = Math.max(0, state.ladderExitTimer - dt * ladderClimbMult);
      const exitP = THREE.MathUtils.clamp(
        1 - state.ladderExitTimer / state.ladderExitDuration,
        0,
        1
      );
      const xzT = THREE.MathUtils.smoothstep(exitP, 0.08, 1.0);
      const yT = THREE.MathUtils.smoothstep(exitP, 0.0, 0.72);
      state.pos.x = THREE.MathUtils.lerp(state.ladderExitStartPos.x, state.ladderExitEndPos.x, xzT);
      state.pos.z = THREE.MathUtils.lerp(state.ladderExitStartPos.z, state.ladderExitEndPos.z, xzT);
      state.pos.y = THREE.MathUtils.lerp(state.ladderExitStartPos.y, state.ladderExitEndPos.y, yT);
      state.vel.set(0, 0, 0);
      state.state = 'LADDER_CLIMB';
      if (state.ladderExitTimer === 0) {
        state.pos.copy(state.ladderExitEndPos);
        state.grounded = true;
        state.activeLadder = null;
        state.ladderAirCatch = false;
        state.ladderCooldownTimer = 1.0;
        state.moveBlendRatio = 0;
      }
      state.jumpQueued = false;
      state.ladderDropQueued = false;
      state.spaceMountQueued = false;
      return true;
    }

    const climbUp = ctx.keys.has('KeyW') || ctx.keys.has('ArrowUp');
    const climbDown = ctx.keys.has('KeyS') || ctx.keys.has('ArrowDown');
    const climbDir = (climbUp ? 1 : 0) - (climbDown ? 1 : 0);

    if (state.jumpQueued) {
      state.jumpQueued = false;
      state.ladderDropQueued = false;
      state.spaceMountQueued = false;
      state.ladderSliding = false;
      const phys = getPhysiqueModifiers(ctx.settings.muscle, ctx.settings.fat);
      this.staminaSprint.spendActionStamina(
        state,
        LADDER_JUMP_STAMINA_COST,
        phys.staminaDrainMult,
        ctx.settings.infiniteStamina
      );
      state.vel.set(ladder.outX * 2.8, 3.8, ladder.outZ * 2.8);
      state.grounded = false;
      state.jumpedIntoAir = true;
      state.airborneTime = 0;
      state.visualStepOffsetY = 0;
      state.activeLadder = null;
      state.ladderAirCatch = false;
      state.ladderCooldownTimer = 1.05;
      state.state = 'JUMP';
      return true;
    }
    if (state.ladderDropQueued) {
      state.ladderDropQueued = false;
      state.jumpQueued = false;
      state.spaceMountQueued = false;
      state.ladderSliding = false;
      state.vel.set(ladder.outX * 0.9, -0.35, ladder.outZ * 0.9);
      state.grounded = false;
      state.jumpedIntoAir = false;
      state.airborneTime = 0.18;
      state.visualStepOffsetY = 0;
      state.activeLadder = null;
      state.ladderAirCatch = false;
      state.ladderCooldownTimer = 1.05;
      state.state = 'FALL';
      return true;
    }
    state.spaceMountQueued = false;

    this.staminaSprint.stepLadderSprintMeter(state, climbDir, dt * 50.0);

    const isSliding = climbDir < 0 && state.sprintMeter > 0;
    state.ladderSliding = isSliding;

    const outDist = isSliding ? 0.38 : 0.34;
    const targetX = ladder.rungX + ladder.outX * outDist;
    const targetZ = ladder.rungZ + ladder.outZ * outDist;
    state.pos.x = THREE.MathUtils.damp(state.pos.x, targetX, 16, dt);
    state.pos.z = THREE.MathUtils.damp(state.pos.z, targetZ, 16, dt);

    this.staminaSprint.stepLadderStamina(state, {
      climbDir,
      staminaDrainMult: phys.staminaDrainMult,
      infiniteStamina: ctx.settings.infiniteStamina,
      dt,
    });
    const sprintHoldT = THREE.MathUtils.clamp(
      state.sprintMeter / PLAYER_SPRINT_THRESHOLD,
      0,
      1
    );
    const sprintTapExtra = Math.max(0, state.sprintMeter / PLAYER_SPRINT_THRESHOLD - 1.0);
    const speedUp =
      THREE.MathUtils.lerp(1.52, 2.15, sprintHoldT) *
      (1.0 + 0.24 * sprintTapExtra) *
      ladderClimbMult;
    const speedDown = isSliding
      ? 6.4 * Math.max(0.88, physClimbMult)
      : 1.78 * physClimbMult;
    const targetClimb = climbDir > 0 ? speedUp : climbDir < 0 ? -speedDown : 0;

    state.ladderClimbSpeed = THREE.MathUtils.damp(
      state.ladderClimbSpeed,
      targetClimb,
      isSliding ? 8.5 : 14,
      dt
    );
    state.pos.y = THREE.MathUtils.clamp(
      state.pos.y + state.ladderClimbSpeed * dt,
      ladder.baseY,
      ladder.topY - 0.24
    );
    state.vel.set(0, state.ladderClimbSpeed, 0);
    state.grounded = false;
    state.moveBlendRatio = 0;

    if (climbDir > 0 && state.pos.y >= ladder.topY - 0.26) {
      state.ladderSliding = false;
      state.ladderExitTimer = state.ladderExitDuration;
      state.ladderExitStartPos.copy(state.pos);
      state.ladderExitEndPos.set(
        ladder.rungX - ladder.outX * 0.56,
        ladder.topY,
        ladder.rungZ - ladder.outZ * 0.56
      );
    } else if (climbDir < 0 && state.pos.y <= ladder.baseY + (isSliding ? 0.05 : 0.035)) {
      if (state.ladderClimbSpeed < -3.2) {
        const slideImpact = THREE.MathUtils.clamp(
          (-state.ladderClimbSpeed - 2.6) / 4.2,
          0.25,
          0.72
        );
        state.landingImpact = Math.max(state.landingImpact, slideImpact);
        ctx.onCameraImpactVel(-(slideImpact * 2.2));
      }
      state.pos.set(
        ladder.rungX + ladder.outX * 0.44,
        ladder.baseY,
        ladder.rungZ + ladder.outZ * 0.44
      );
      state.vel.set(0, 0, 0);
      state.grounded = true;
      state.activeLadder = null;
      state.ladderAirCatch = false;
      state.ladderSliding = false;
      state.ladderCooldownTimer = 1.0;
    }

    state.state = 'LADDER_CLIMB';
    return true;
  }
}
