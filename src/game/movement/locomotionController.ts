import * as THREE from 'three';
import { CombatEngine } from '../combat';
import { LOCOMOTION_CONSTANTS } from '../locomotion/spec';
import {
  CharacterSweepResult,
  normalizeAngle,
  PHYSICS_CONSTANTS,
  PhysicsEngine,
  shortestAngleDiff,
} from '../physics';
import { getPhysiqueModifiers } from '../physique';
import { AnimRuntimeState } from '../playerAnims';
import { RAGDOLL_RECOVER_DURATION, RagdollEngine } from '../ragdoll';
import { ControllerSettings } from '../types';
import { ClimbController } from './climbController';
import { LadderController } from './ladderController';
import { RagdollBridgeController } from './ragdollBridge';
import { StaminaSprintController } from './staminaSprint';
import {
  DirectionalInput,
  JUMP_STAMINA_COST,
  MovementRuntimeState,
  MovementStepContext,
  WallContactResult,
} from './types';

const {
  STAND_HEIGHT,
  CROUCH_HEIGHT,
  STEP_UP_MAX_GROUNDED,
  JUMP_FORCE_BASE,
  MOVE_BLEND_RAMP_RATE,
  PLAYER_SPRINT_THRESHOLD,
} = PHYSICS_CONSTANTS;

/**
 * Handles core on-foot locomotion: camera-relative directional input, wall-slide resolution,
 * jump launch, crouch clearance, move-blend & speed curves, rotation & skid turns,
 * landing impacts, head look IK, high-altitude freefall handoff, and state classification.
 */
export class LocomotionController {
  private readonly staminaSprint: StaminaSprintController;
  private readonly climb: ClimbController;
  private readonly ladder: LadderController;
  private readonly ragdollBridge: RagdollBridgeController;

  constructor(
    staminaSprint: StaminaSprintController,
    climb: ClimbController,
    ladder: LadderController,
    ragdollBridge: RagdollBridgeController
  ) {
    this.staminaSprint = staminaSprint;
    this.climb = climb;
    this.ladder = ladder;
    this.ragdollBridge = ragdollBridge;
  }

  public resolveDirectionalInput(
    state: MovementRuntimeState,
    keys: ReadonlySet<string>,
    camYaw: number
  ): DirectionalInput {
    let inputZ = 0;
    let inputX = 0;
    if (keys.has('KeyW') || keys.has('ArrowUp')) inputZ += 1;
    if (keys.has('KeyS') || keys.has('ArrowDown')) inputZ -= 1;
    if (keys.has('KeyD') || keys.has('ArrowRight')) inputX += 1;
    if (keys.has('KeyA') || keys.has('ArrowLeft')) inputX -= 1;

    const hasMoveInput = inputX !== 0 || inputZ !== 0;
    const movingBackward = hasMoveInput && inputZ < 0;
    state.movingBackward = movingBackward;
    state.hasActiveMoveInput = hasMoveInput;
    let desiredDirX = 0;
    let desiredDirZ = 0;
    let normFwd = 0;
    let normSide = 0;
    if (hasMoveInput) {
      const len = Math.hypot(inputX, inputZ);
      const nx = inputX / len;
      const nz = inputZ / len;
      normFwd = nz;
      normSide = Math.abs(nx);
      state.lastMoveFwd = nz;
      state.lastMoveLeft = -nx;
      const fwdX = Math.sin(camYaw);
      const fwdZ = Math.cos(camYaw);
      const rightX = -fwdZ;
      const rightZ = fwdX;

      desiredDirX = fwdX * nz + rightX * nx;
      desiredDirZ = fwdZ * nz + rightZ * nx;
      const dLen = Math.hypot(desiredDirX, desiredDirZ);
      if (dLen > 1e-5) {
        desiredDirX /= dLen;
        desiredDirZ /= dLen;
      }
    }

    return {
      inputX,
      inputZ,
      hasMoveInput,
      movingBackward,
      desiredDirX,
      desiredDirZ,
      normFwd,
      normSide,
    };
  }

  public resolveWallContact(
    state: MovementRuntimeState,
    physics: PhysicsEngine,
    dir: DirectionalInput
  ): WallContactResult {
    let { desiredDirX, desiredDirZ } = dir;
    let blockedAgainstWall = false;
    let wallContact = false;
    let wallBlockNx = 0;
    let wallBlockNz = 0;
    let wallBlockMaxBoxY = 0;
    let wallBlockMinBoxY = 0;

    if (
      state.grounded &&
      dir.hasMoveInput &&
      state.climbTimer <= 0 &&
      !state.jumpLaunchPending &&
      state.wallSlamTimer <= 0
    ) {
      const activeCheckHeight = state.crouching ? CROUCH_HEIGHT : STAND_HEIGHT;
      const blockInfo = physics.getWallBlockInfo(
        state.pos,
        desiredDirX,
        desiredDirZ,
        activeCheckHeight,
        STEP_UP_MAX_GROUNDED
      );
      wallContact = blockInfo.hasContact;
      wallBlockNx = blockInfo.nx;
      wallBlockNz = blockInfo.nz;
      wallBlockMaxBoxY = blockInfo.maxBoxY;
      wallBlockMinBoxY = blockInfo.minBoxY;
      if (blockInfo.blockedHeadOn) {
        blockedAgainstWall = true;
      } else if (blockInfo.hasContact) {
        // Project angled input onto wall tangent for smooth wall-sliding, then verify tangent isn't also corner-blocked
        const dot = desiredDirX * blockInfo.nx + desiredDirZ * blockInfo.nz;
        if (dot < 0) {
          const slideX = desiredDirX - dot * blockInfo.nx;
          const slideZ = desiredDirZ - dot * blockInfo.nz;
          const slideLen = Math.hypot(slideX, slideZ);
          if (slideLen > 0.15) {
            desiredDirX = slideX / slideLen;
            desiredDirZ = slideZ / slideLen;
            const secondCheck = physics.getWallBlockInfo(
              state.pos,
              desiredDirX,
              desiredDirZ,
              activeCheckHeight,
              STEP_UP_MAX_GROUNDED
            );
            if (secondCheck.blockedHeadOn) {
              blockedAgainstWall = true;
              wallBlockNx = secondCheck.nx;
              wallBlockNz = secondCheck.nz;
              wallBlockMaxBoxY = secondCheck.maxBoxY;
              wallBlockMinBoxY = secondCheck.minBoxY;
            }
          } else {
            blockedAgainstWall = true;
          }
        }
      }
    }

    return {
      desiredDirX,
      desiredDirZ,
      blockedAgainstWall,
      wallContact,
      wallBlockNx,
      wallBlockNz,
      wallBlockMaxBoxY,
      wallBlockMinBoxY,
    };
  }

  public stepWallSlamState(
    state: MovementRuntimeState,
    physics: PhysicsEngine,
    combat: CombatEngine,
    dt: number,
    animRuntime: AnimRuntimeState
  ): boolean {
    if (state.wallSlamTimer <= 0) return false;

    combat.cancel();
    state.wallSlamTimer = Math.max(0, state.wallSlamTimer - dt);
    const slamRes = physics.stepWallSlamBody(
      state.pos,
      state.vel,
      state.grounded,
      state.crouching,
      state.currentRotation,
      dt
    );
    state.grounded = slamRes.grounded;
    state.currentSurface = slamRes.surface;

    state.sprintMeter = 0;
    state.moveBlendRatio = 0;
    state.lastResolvedSpeed = 0;
    animRuntime.turnLean = THREE.MathUtils.damp(animRuntime.turnLean, 0, 12, dt);
    state.jumpQueued = false;
    state.spaceMountQueued = false;
    state.state = 'WALL_SLAM';
    return true;
  }

  public executeJumpLaunch(
    state: MovementRuntimeState,
    physics: PhysicsEngine,
    hasMoveInput: boolean,
    desiredDirX: number,
    desiredDirZ: number,
    movingBackward: boolean,
    settings: ControllerSettings,
    animRuntime: AnimRuntimeState
  ): void {
    const climbPlan = this.climb.tryFindClimbableLedge(state, physics, false, settings);
    if (climbPlan) {
      this.climb.startClimb(state, climbPlan, animRuntime);
      return;
    }

    const phys = getPhysiqueModifiers(settings.muscle, settings.fat);
    const statModifier = phys.jumpMult;
    this.staminaSprint.spendActionStamina(
      state,
      JUMP_STAMINA_COST,
      phys.staminaDrainMult,
      settings.infiniteStamina
    );

    const blocked = physics.isJumpBlockedAhead(state.pos, state.currentRotation);
    state.vel.y = JUMP_FORCE_BASE * statModifier;
    state.grounded = false;
    state.jumpedIntoAir = true;
    state.airborneTime = 0;

    if (blocked) {
      state.vel.x = 0;
      state.vel.z = 0;
    } else if (!hasMoveInput && state.moveBlendRatio < 0.25) {
      // Standing jump without directional input hops vertically in place (never flings over railings)
      state.vel.x *= 0.25;
      state.vel.z *= 0.25;
    } else {
      let horizJump = 3.2;
      if (state.moveBlendRatio > 2.0) {
        horizJump = 7.0;
      } else if (state.moveBlendRatio > 1.2) {
        horizJump = 5.2;
      }
      if (movingBackward) {
        horizJump = Math.min(horizJump, 2.5);
      }
      horizJump *= statModifier;

      const curHoriz = Math.hypot(state.vel.x, state.vel.z);
      if (curHoriz < horizJump) {
        const dirLen = Math.hypot(desiredDirX, desiredDirZ);
        const jx = dirLen > 1e-4 ? desiredDirX / dirLen : Math.sin(state.currentRotation);
        const jz = dirLen > 1e-4 ? desiredDirZ / dirLen : Math.cos(state.currentRotation);
        state.vel.x = jx * horizJump;
        state.vel.z = jz * horizJump;
      }
    }
  }

  public stepJumpLaunchDelay(
    state: MovementRuntimeState,
    physics: PhysicsEngine,
    combat: CombatEngine,
    hasMoveInput: boolean,
    desiredDirX: number,
    desiredDirZ: number,
    movingBackward: boolean,
    dt: number,
    ctx: MovementStepContext
  ): boolean {
    if (!state.jumpLaunchPending) return false;

    combat.cancel();
    state.jumpLaunchTimer -= dt;
    state.state = 'JUMP_LAUNCH';
    if (state.jumpLaunchTimer <= 0) {
      state.jumpLaunchPending = false;
      this.executeJumpLaunch(
        state,
        physics,
        hasMoveInput,
        desiredDirX,
        desiredDirZ,
        movingBackward,
        ctx.settings,
        ctx.animRuntime
      );
    }
    state.jumpQueued = false;
    return true;
  }

  public enforceCrouchClearance(state: MovementRuntimeState, physics: PhysicsEngine): void {
    if (state.crouchWanted) {
      state.crouching = true;
    } else if (state.crouching) {
      if (physics.hasOverheadClearance(state.pos.x, state.pos.y, state.pos.z, STAND_HEIGHT)) {
        state.crouching = false;
      }
    }
  }

  public computeMoveBlendAndTargetSpeed(
    state: MovementRuntimeState,
    combat: CombatEngine,
    params: {
      keys: ReadonlySet<string>;
      hasMoveInput: boolean;
      blockedAgainstWall: boolean;
      movingBackward: boolean;
      isSprintingActive: boolean;
      normFwd: number;
      normSide: number;
      fatSpeedMult: number;
      dt: number;
    }
  ): number {
    const {
      keys,
      hasMoveInput,
      blockedAgainstWall,
      movingBackward,
      isSprintingActive,
      normFwd,
      normSide,
      fatSpeedMult,
      dt,
    } = params;

    const walkMod = keys.has('AltLeft') || keys.has('AltRight') || state.walkToggle;
    let targetBlendRatio = 0.0;

    if (state.landHardTimer > 0) {
      const p = THREE.MathUtils.clamp(
        1 - state.landHardTimer / Math.max(0.01, state.landHardDuration),
        0,
        1
      );
      if (blockedAgainstWall) {
        state.moveBlendRatio = 0.0;
        return 0;
      }
      if (p < 0.56) {
        state.moveBlendRatio =
          hasMoveInput && !movingBackward
            ? THREE.MathUtils.damp(state.moveBlendRatio, 1.35, 8, dt)
            : 0.0;
        const rollFactor = THREE.MathUtils.lerp(1.0, 0.74, p / 0.56);
        return state.landRollSpeed * rollFactor;
      }
      if (hasMoveInput && !movingBackward) {
        const exitBlend = state.crouching
          ? 1.0
          : walkMod
          ? 1.0
          : isSprintingActive
          ? 2.15
          : 1.75;
        const exitSpeed = state.crouching
          ? LOCOMOTION_CONSTANTS.speeds.crouchForward * fatSpeedMult
          : walkMod
          ? LOCOMOTION_CONSTANTS.speeds.walkForward * fatSpeedMult
          : (isSprintingActive ? 4.35 : 3.25) * fatSpeedMult;
        const tExit = THREE.MathUtils.smoothstep(p, 0.56, 0.96);
        state.moveBlendRatio = THREE.MathUtils.lerp(state.moveBlendRatio, exitBlend, tExit);
        return THREE.MathUtils.lerp(state.landRollSpeed * 0.74, exitSpeed, tExit);
      }
      const decelT = THREE.MathUtils.smoothstep(p, 0.56, 0.92);
      state.moveBlendRatio = 0.0;
      return state.landRollSpeed * 0.74 * (1 - decelT);
    }

    if (!hasMoveInput) {
      state.moveBlendRatio = 0.0;
    } else if (blockedAgainstWall) {
      state.moveBlendRatio = THREE.MathUtils.damp(state.moveBlendRatio, 0, 24, dt);
      if (state.moveBlendRatio < 0.02) state.moveBlendRatio = 0;
    } else {
      if (state.crouching || state.exhaustedTimer > 0 || walkMod || movingBackward) {
        targetBlendRatio = 1.0;
      } else if (combat.attackModeActive || combat.punchTimer > 0) {
        targetBlendRatio = 1.38;
      } else if (isSprintingActive) {
        targetBlendRatio = 2.5;
      } else {
        targetBlendRatio = 1.8;
      }

      const maxStep =
        MOVE_BLEND_RAMP_RATE * dt * (movingBackward && state.moveBlendRatio > 1.0 ? 2.4 : 1.0);
      const delta = targetBlendRatio - state.moveBlendRatio;
      if (Math.abs(delta) <= maxStep) {
        state.moveBlendRatio = targetBlendRatio;
      } else {
        state.moveBlendRatio += Math.sign(delta) * maxStep;
      }
    }

    let targetSpeed = 0;
    if (hasMoveInput && !blockedAgainstWall) {
      if (state.crouching) {
        const crouchSpd = movingBackward
          ? LOCOMOTION_CONSTANTS.speeds.crouchBackward
          : THREE.MathUtils.lerp(
              LOCOMOTION_CONSTANTS.speeds.crouchForward,
              LOCOMOTION_CONSTANTS.speeds.crouchSideways,
              normSide
            );
        targetSpeed = crouchSpd * fatSpeedMult;
      } else if (state.exhaustedTimer > 0) {
        targetSpeed = LOCOMOTION_CONSTANTS.speeds.exhaustedWalk * fatSpeedMult;
      } else if (movingBackward) {
        const backSpd = THREE.MathUtils.lerp(
          LOCOMOTION_CONSTANTS.speeds.walkBackward,
          LOCOMOTION_CONSTANTS.speeds.walkSideways,
          normSide * 0.45
        );
        targetSpeed = Math.min(1.0, state.moveBlendRatio) * backSpd * fatSpeedMult;
      } else if (state.moveBlendRatio <= 1.0) {
        const walkSpd = THREE.MathUtils.lerp(
          LOCOMOTION_CONSTANTS.speeds.walkForward,
          LOCOMOTION_CONSTANTS.speeds.walkSideways,
          normSide * (normFwd >= 0 ? 1 : 0)
        );
        targetSpeed = state.moveBlendRatio * walkSpd * fatSpeedMult;
      } else if (state.moveBlendRatio <= 1.8) {
        const t = (state.moveBlendRatio - 1.0) / 0.8;
        targetSpeed = THREE.MathUtils.lerp(1.28, 3.35, t) * fatSpeedMult;
      } else {
        const t = THREE.MathUtils.clamp((state.moveBlendRatio - 1.8) / 0.7, 0, 1);
        const sprintBase = THREE.MathUtils.lerp(3.35, 5.05, t);
        const sprintProgress = Math.max(0, state.sprintMeter / PLAYER_SPRINT_THRESHOLD - 1.0);
        const tapMult = 1.0 + 0.24 * sprintProgress;
        targetSpeed = sprintBase * tapMult * fatSpeedMult;
      }
    }

    return targetSpeed;
  }

  public updateRotationAndSkid(
    state: MovementRuntimeState,
    combat: CombatEngine,
    params: {
      hasMoveInput: boolean;
      blockedAgainstWall: boolean;
      movingBackward: boolean;
      currentHorizSpeed: number;
      targetSpeed: number;
      camYaw: number;
      dt: number;
      animRuntime: AnimRuntimeState;
    }
  ): number {
    const {
      hasMoveInput,
      blockedAgainstWall,
      movingBackward,
      currentHorizSpeed,
      camYaw,
      dt,
      animRuntime,
    } = params;
    let { targetSpeed } = params;

    if (state.skidTimer > 0) {
      state.skidTimer = Math.max(0, state.skidTimer - dt);
      const diff = shortestAngleDiff(state.currentRotation, state.skidTargetYaw);
      state.currentRotation = normalizeAngle(state.currentRotation + diff * Math.min(1, 16 * dt));
      targetSpeed *= 0.38;
    } else if (state.landHardTimer > 0) {
      const rollP = THREE.MathUtils.clamp(
        1 - state.landHardTimer / Math.max(0.01, state.landHardDuration),
        0,
        1
      );
      if (rollP >= 0.78 && hasMoveInput && !movingBackward) {
        state.aimingRotation = camYaw;
        const angleDiff = shortestAngleDiff(state.currentRotation, state.aimingRotation);
        state.currentRotation = normalizeAngle(
          state.currentRotation + angleDiff * Math.min(1, 6.5 * dt)
        );
      }
      animRuntime.turnLean = THREE.MathUtils.damp(animRuntime.turnLean, 0, 14, dt);
    } else if (hasMoveInput) {
      let desiredYaw = camYaw;
      if (
        (combat.attackModeActive || combat.punchTimer > 0) &&
        combat.lockedTargetDummy
      ) {
        desiredYaw = combat.getSoftLockYaw(
          state.pos,
          state.currentRotation,
          camYaw,
          false
        );
      }
      state.aimingRotation = desiredYaw;
      const angleDiff = shortestAngleDiff(state.currentRotation, state.aimingRotation);

      if (
        state.grounded &&
        !blockedAgainstWall &&
        !movingBackward &&
        !combat.attackModeActive &&
        combat.punchTimer <= 0 &&
        currentHorizSpeed > 4.2 &&
        Math.abs(angleDiff) > 2.35
      ) {
        state.skidTimer = 0.18;
        state.skidTargetYaw = state.aimingRotation;
      } else {
        const turnRate = !state.grounded
          ? 12.5
          : currentHorizSpeed < 1.8
          ? 20.0
          : currentHorizSpeed > 4.8
          ? 15.5
          : 18.0;
        state.currentRotation = normalizeAngle(
          state.currentRotation + angleDiff * Math.min(1, turnRate * dt)
        );
        animRuntime.turnLean =
          blockedAgainstWall || combat.attackModeActive || combat.punchTimer > 0
            ? THREE.MathUtils.damp(animRuntime.turnLean, 0, 14, dt)
            : THREE.MathUtils.clamp(angleDiff * 0.65, -1, 1);
      }
    } else if (combat.attackModeActive || combat.punchTimer > 0) {
      // GTA-style Attack Mode with slight soft-lock onto active enemy target
      const desiredYaw = combat.getSoftLockYaw(
        state.pos,
        state.currentRotation,
        camYaw,
        true
      );
      state.aimingRotation = desiredYaw;
      const angleDiff = shortestAngleDiff(state.currentRotation, state.aimingRotation);
      state.currentRotation = normalizeAngle(
        state.currentRotation + angleDiff * Math.min(1, 15.5 * dt)
      );
      animRuntime.turnLean = THREE.MathUtils.damp(animRuntime.turnLean, 0, 14, dt);
    } else {
      // Stationary freelook: keep body facing fixed when stopped
      animRuntime.turnLean = THREE.MathUtils.damp(animRuntime.turnLean, 0, 12, dt);
    }

    return targetSpeed;
  }

  public handleSweepSupportAndLanding(
    state: MovementRuntimeState,
    physics: PhysicsEngine,
    ragdollEngine: RagdollEngine,
    combat: CombatEngine,
    sweep: CharacterSweepResult,
    wasGrounded: boolean,
    dt: number,
    ctx: MovementStepContext
  ): boolean {
    const { preStepY, prevVelY, floor } = sweep;
    state.currentSurface = floor.surface;

    if (sweep.supported) {
      if (!wasGrounded) {
        const impact = THREE.MathUtils.clamp((-prevVelY - 1.8) / 7.2, 0.28, 1.15);
        state.landingImpact = Math.max(state.landingImpact, impact);
        state.landingImpactSide = 0;
        this.staminaSprint.applyFallDamage(
          state,
          Math.abs(prevVelY),
          ctx.settings,
          floor.surface,
          ctx.onWasted
        );
        // Floor-only body impact: high-altitude drops (>= ~4.6m) or fatal falls slam into real multi-body ragdoll
        if (state.wasted || prevVelY <= -13.4) {
          const impactSpeed = Math.max(6.0, Math.abs(prevVelY));
          const fallVelX = state.vel.x * 0.65;
          const fallVelY = Math.max(-3.2, prevVelY * 0.22);
          const fallVelZ = state.vel.z * 0.65;
          state.pos.y = floor.y;
          state.vel.y = 0;
          state.vel.x *= 0.45;
          state.vel.z *= 0.45;
          const moveLen = Math.hypot(state.vel.x, state.vel.z);
          const dirX = moveLen > 0.15 ? state.vel.x / moveLen : Math.sin(state.currentRotation);
          const dirZ = moveLen > 0.15 ? state.vel.z / moveLen : Math.cos(state.currentRotation);
          this.ragdollBridge.startFallRagdoll(
            state,
            ragdollEngine,
            ctx.playerRagdoll,
            ctx.playerRig,
            dirX,
            dirZ,
            fallVelX,
            fallVelY,
            fallVelZ,
            true
          );
          ragdollEngine.playerState.onGround = true;
          ragdollEngine.playerState.impactSpeed = impactSpeed;
          ragdollEngine.playerState.recoverDuration = RAGDOLL_RECOVER_DURATION;
          state.grounded = true;
          const slamScale = THREE.MathUtils.clamp((impactSpeed - 5.0) / 7.5, 0.72, 1.35);
          ctx.onSpawnImpactFx(state.pos.x, floor.y, state.pos.z, slamScale);
          ctx.onCameraImpactVel(-THREE.MathUtils.clamp(impactSpeed * 0.34, 3.0, 5.2));
          state.jumpQueued = false;
          return true;
        }

        if (prevVelY < -3.6) {
          ctx.onCameraImpactVel(-(impact * 3.4));
        }
        if (prevVelY < -9.2) {
          ctx.onSpawnImpactFx(state.pos.x, floor.y, state.pos.z, impact * 0.75);
          state.landHardDuration = THREE.MathUtils.clamp(
            0.78 + (-prevVelY - 9.2) * 0.032,
            0.78,
            0.92
          );
          state.landHardTimer = state.landHardDuration;

          const entryHorizSpeed = Math.hypot(state.vel.x, state.vel.z);
          const faceDirX = Math.sin(state.currentRotation);
          const faceDirZ = Math.cos(state.currentRotation);
          if (entryHorizSpeed > 0.85) {
            const fwdDot = (state.vel.x * faceDirX + state.vel.z * faceDirZ) / entryHorizSpeed;
            if (fwdDot > 0.1) {
              const velYaw = Math.atan2(state.vel.x, state.vel.z);
              state.currentRotation = velYaw;
              state.aimingRotation = velYaw;
            }
          }

          const rollDirX = Math.sin(state.currentRotation);
          const rollDirZ = Math.cos(state.currentRotation);
          const dropBoost = THREE.MathUtils.clamp((-prevVelY - 9.2) * 0.35, 0, 1.45);
          const rollSpeed = THREE.MathUtils.clamp(
            Math.max(3.65 + dropBoost * 0.7, entryHorizSpeed * 0.94 + dropBoost * 0.4),
            3.65,
            5.85
          );
          state.landRollSpeed = rollSpeed;
          state.vel.x = rollDirX * rollSpeed;
          state.vel.z = rollDirZ * rollSpeed;
        } else if (prevVelY < -5.6) {
          state.vel.x *= 0.56;
          state.vel.z *= 0.56;
        }
        state.jumpedIntoAir = false;
        state.airborneTime = 0;
      }
      state.pos.y = floor.y;
      state.vel.y = 0;
      state.grounded = true;
      state.jumpedIntoAir = false;
      state.airborneTime = 0;

      // Feed step-height jump into visualStepOffsetY so torso glides up/down steps instead of snapping
      if (wasGrounded) {
        const stepDeltaY = state.pos.y - preStepY;
        if (Math.abs(stepDeltaY) > 0.002 && Math.abs(stepDeltaY) <= 0.42) {
          state.visualStepOffsetY = THREE.MathUtils.clamp(
            state.visualStepOffsetY - stepDeltaY,
            -0.48,
            0.48
          );
        }
      }
    } else {
      state.grounded = false;
      combat.cancel();
      state.airborneTime += dt;
      if (
        this.ladder.tryAutoGrabLadderInAir(
          state,
          physics,
          ragdollEngine,
          ctx.settings,
          ctx.onCameraImpactVel,
          floor.y
        )
      ) {
        state.state = 'LADDER_CLIMB';
        return true;
      }
    }

    return false;
  }

  public updateHeadLookAndResolveState(
    state: MovementRuntimeState,
    physics: PhysicsEngine,
    ragdollEngine: RagdollEngine,
    combat: CombatEngine,
    params: {
      preStepX: number;
      preStepZ: number;
      hasMoveInput: boolean;
      blockedAgainstWall: boolean;
      wallContact: boolean;
      movingBackward: boolean;
      isSprintingActive: boolean;
      dt: number;
      nowSec: number;
      ctx: MovementStepContext;
    }
  ): void {
    const {
      preStepX,
      preStepZ,
      hasMoveInput,
      blockedAgainstWall,
      wallContact,
      movingBackward,
      isSprintingActive,
      dt,
      nowSec,
      ctx,
    } = params;

    const stepSmoothRate = 11.5 + Math.hypot(state.vel.x, state.vel.z) * 1.35;
    state.visualStepOffsetY = THREE.MathUtils.damp(state.visualStepOffsetY, 0, stepSmoothRate, dt);
    state.lastYawRate = THREE.MathUtils.clamp(
      shortestAngleDiff(state.prevRotation, state.currentRotation) / Math.max(0.004, dt),
      -14,
      14
    );

    // 12. Head Look IK
    let targetHeadLook = 0;
    if (
      !isSprintingActive &&
      !ctx.lookBehind &&
      !combat.attackModeActive &&
      combat.punchTimer <= 0
    ) {
      const angle = shortestAngleDiff(state.currentRotation, ctx.camYaw);
      const absA = Math.abs(angle);
      if (absA > THREE.MathUtils.degToRad(30) && absA < THREE.MathUtils.degToRad(150)) {
        targetHeadLook = angle;
      }
    }
    ctx.animRuntime.headLookYaw = THREE.MathUtils.damp(
      ctx.animRuntime.headLookYaw,
      targetHeadLook,
      8,
      dt
    );

    // 13. Determine Movement State + Minimalistic PlayIdleAnimations (no FALL on small step-offs, no walk/run when speed is ~0)
    const displacedHorizSpeed =
      Math.hypot(state.pos.x - preStepX, state.pos.z - preStepZ) / Math.max(0.004, dt);
    const finalHorizSpeed = Math.hypot(state.vel.x, state.vel.z);
    let effectiveSpeed = state.grounded
      ? Math.min(displacedHorizSpeed, finalHorizSpeed)
      : finalHorizSpeed;

    if (
      state.grounded &&
      (blockedAgainstWall || (wallContact && displacedHorizSpeed < 0.16 && state.moveBlendRatio > 0.2))
    ) {
      state.vel.x = 0;
      state.vel.z = 0;
      state.moveBlendRatio = THREE.MathUtils.damp(state.moveBlendRatio, 0, 24, dt);
      if (state.moveBlendRatio < 0.02) state.moveBlendRatio = 0;
      effectiveSpeed = 0;
    }

    state.lastResolvedSpeed = effectiveSpeed;

    const dropFloor = physics.getFloorHeightUnder(state.pos.x, state.pos.z, state.pos.y, 0.02);
    // GTA-style high-altitude freefall ragdoll when dropping steeply off towers (> ~4.8m drop, unless lining up a ladder catch)
    if (
      !state.grounded &&
      state.vel.y <= -13.6 &&
      state.airborneTime > 0.68 &&
      state.pos.y - dropFloor.y > 2.0 &&
      !this.ladder.isNearAnyLadder(state, physics)
    ) {
      const moveLen = Math.hypot(state.vel.x, state.vel.z);
      const dirX = moveLen > 0.15 ? state.vel.x / moveLen : Math.sin(state.currentRotation);
      const dirZ = moveLen > 0.15 ? state.vel.z / moveLen : Math.cos(state.currentRotation);
      this.ragdollBridge.startFallRagdoll(
        state,
        ragdollEngine,
        ctx.playerRagdoll,
        ctx.playerRig,
        dirX,
        dirZ,
        state.vel.x,
        state.vel.y,
        state.vel.z,
        false
      );
      return;
    }

    const showAirAnim =
      !state.grounded &&
      (state.jumpedIntoAir ||
        state.airborneTime > 0.2 ||
        (state.pos.y - dropFloor.y > 0.56 && state.vel.y < -1.8));

    const isStationary =
      effectiveSpeed < 0.08 ||
      (effectiveSpeed < 0.22 &&
        (!hasMoveInput || blockedAgainstWall || wallContact || state.moveBlendRatio > 0.35));

    if (showAirAnim) {
      state.state = state.vel.y > 0.6 ? 'JUMP' : 'FALL';
    } else if (state.landHardTimer > 0) {
      state.state = 'LAND_HARD';
    } else if (state.skidTimer > 0) {
      state.state = 'SKID_TURN';
    } else if (state.crouching) {
      state.state = !isStationary && effectiveSpeed > 0.12 ? 'CROUCH_WALK' : 'CROUCH_IDLE';
    } else if (state.exhaustedTimer > 0 && !isStationary && effectiveSpeed > 0.14) {
      state.state = 'EXHAUSTED_WALK';
    } else if (isStationary) {
      if (state.exhaustedTimer > 0) {
        state.state = 'EXHAUSTED';
      } else if (
        !hasMoveInput &&
        !combat.attackModeActive &&
        combat.punchTimer <= 0 &&
        state.idleQuirkTimer > 0
      ) {
        state.idleQuirkTimer = Math.max(0, state.idleQuirkTimer - dt);
        state.state = 'IDLE_QUIRK';
      } else if (!hasMoveInput && !combat.attackModeActive && combat.punchTimer <= 0) {
        const untouched = nowSec - state.lastInputTime;
        if (untouched > state.nextQuirkAt) {
          ctx.animRuntime.idleQuirkType = (ctx.animRuntime.idleQuirkType + 1) % 2;
          state.idleQuirkTimer = 2.2;
          state.nextQuirkAt = untouched + 18.0;
          state.state = 'IDLE_QUIRK';
        } else {
          state.state = 'IDLE';
        }
      } else {
        state.idleQuirkTimer = 0;
        state.state = 'IDLE';
      }
    } else if (movingBackward || (state.moveBlendRatio <= 1.15 && effectiveSpeed < 1.95)) {
      state.idleQuirkTimer = 0;
      state.nextQuirkAt = 10.0;
      state.state = 'WALK';
    } else if (state.moveBlendRatio <= 1.95 && effectiveSpeed < 4.0) {
      state.idleQuirkTimer = 0;
      state.nextQuirkAt = 10.0;
      state.state = 'RUN';
    } else if (state.sprintMeter > 5.4 && isSprintingActive) {
      state.idleQuirkTimer = 0;
      state.nextQuirkAt = 10.0;
      state.state = 'TAP_SPRINT';
    } else {
      state.idleQuirkTimer = 0;
      state.nextQuirkAt = 10.0;
      state.state = 'SPRINT';
    }
  }
}
