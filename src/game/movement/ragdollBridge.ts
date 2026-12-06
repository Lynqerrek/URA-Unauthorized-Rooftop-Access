import * as THREE from 'three';
import { CombatEngine } from '../combatEngine';
import { PHYSICS_CONSTANTS, PhysicsEngine } from '../physicsEngine';
import { AnimRuntimeState } from '../playerAnims';
import { PlayerRig } from '../playerModel';
import { ActiveHumanoidRagdoll, RagdollEngine } from '../ragdoll';
import { MovementState } from '../types';
import { StaminaSprintController } from './staminaSprint';
import { MovementRuntimeState, MovementStepContext } from './types';

const { PLAYER_RADIUS, STAND_HEIGHT, CROUCH_HEIGHT, STEP_UP_MAX_AIR } = PHYSICS_CONSTANTS;

/**
 * Coordinates player ragdoll activation, Euphoria fall/get-up stepping,
 * rotating sweeper impacts, and high-speed sprint wall slams.
 */
export class RagdollBridgeController {
  private readonly staminaSprint: StaminaSprintController;

  constructor(staminaSprint: StaminaSprintController) {
    this.staminaSprint = staminaSprint;
  }

  public startFallRagdoll(
    state: MovementRuntimeState,
    ragdollEngine: RagdollEngine,
    playerRagdoll: ActiveHumanoidRagdoll,
    playerRig: PlayerRig,
    dirX: number,
    dirZ: number,
    fallVelX = state.vel.x,
    fallVelY = state.vel.y,
    fallVelZ = state.vel.z,
    damageAlreadyApplied = false,
    wallSlam = false
  ): void {
    ragdollEngine.startPlayerFall(
      playerRagdoll,
      playerRig.joints,
      state.pos,
      state.currentRotation,
      dirX,
      dirZ,
      fallVelX,
      fallVelY,
      fallVelZ,
      state.wasted,
      damageAlreadyApplied,
      wallSlam
    );

    state.grounded = false;
    state.visualStepOffsetY = 0;
    state.airborneTime = 0;
    state.jumpedIntoAir = false;
    state.crouching = false;
    state.crouchWanted = false;
    state.moveBlendRatio = 0;
    state.state = 'RAGDOLL_FALL';
  }

  public triggerManualRagdoll(
    state: MovementRuntimeState,
    ragdollEngine: RagdollEngine,
    combat: CombatEngine,
    playerRagdoll: ActiveHumanoidRagdoll,
    playerRig: PlayerRig
  ): void {
    combat.cancel();
    state.wallSlamTimer = 0;
    state.skidTimer = 0;
    state.jumpLaunchPending = false;
    state.jumpQueued = false;
    state.spaceMountQueued = false;
    const fwdX = Math.sin(state.currentRotation);
    const fwdZ = Math.cos(state.currentRotation);
    const hSpd = Math.hypot(state.vel.x, state.vel.z);
    const dirX = hSpd > 0.2 ? state.vel.x / hSpd : fwdX;
    const dirZ = hSpd > 0.2 ? state.vel.z / hSpd : fwdZ;
    const diveBoost = hSpd > 0.8 ? 1.25 : 0.35;
    const fallVx = state.vel.x * 0.85 + dirX * diveBoost;
    const fallVy = state.grounded ? 0.35 : state.vel.y;
    const fallVz = state.vel.z * 0.85 + dirZ * diveBoost;
    state.sprintMeter = 0;
    this.startFallRagdoll(
      state,
      ragdollEngine,
      playerRagdoll,
      playerRig,
      dirX,
      dirZ,
      fallVx,
      fallVy,
      fallVz,
      false
    );
  }

  public triggerWallSlam(
    state: MovementRuntimeState,
    ragdollEngine: RagdollEngine,
    wallNx: number,
    wallNz: number,
    impactSpeed: number,
    playerRagdoll: ActiveHumanoidRagdoll,
    playerRig: PlayerRig,
    animRuntime: AnimRuntimeState,
    onCameraImpactVel: (delta: number) => void,
    onSpawnImpactFx: (x: number, y: number, z: number, strength: number) => void
  ): void {
    const len = Math.hypot(wallNx, wallNz);
    const nx = len > 1e-4 ? wallNx / len : -Math.sin(state.currentRotation);
    const nz = len > 1e-4 ? wallNz / len : -Math.cos(state.currentRotation);

    state.currentRotation = Math.atan2(-nx, -nz);
    state.aimingRotation = state.currentRotation;

    state.sprintMeter = 0;
    state.moveBlendRatio = 0;
    state.lastResolvedSpeed = 0;
    state.skidTimer = 0;
    state.jumpLaunchPending = false;
    state.jumpQueued = false;
    state.spaceMountQueued = false;
    animRuntime.turnLean = 0;

    const hitStrength = THREE.MathUtils.clamp((impactSpeed - 2.6) / 3.8, 0.55, 1.15);
    const wallTouchX = state.pos.x - nx * (PLAYER_RADIUS * 0.9);
    const wallTouchZ = state.pos.z - nz * (PLAYER_RADIUS * 0.9);
    onSpawnImpactFx(wallTouchX, state.pos.y + 0.95, wallTouchZ, hitStrength * 0.92);

    const dmg = Math.min(Math.max(0, state.health - 25), 10);
    state.health = Math.max(Math.min(state.health, 25), state.health - dmg);
    if (dmg > 0) {
      state.recentDamage = dmg;
      state.recentDamageTimer = 0.85;
    }

    // Nudge minimally clear of the wall surface and slump straight down into GTA 5 Euphoria ragdoll
    state.pos.x += nx * 0.03;
    state.pos.z += nz * 0.03;
    const reboundHoriz = THREE.MathUtils.clamp(impactSpeed * 0.14, 0.35, 0.68);
    const fallVelX = nx * reboundHoriz;
    const fallVelY = -0.35;
    const fallVelZ = nz * reboundHoriz;

    state.wallSlamTimer = 0;
    onCameraImpactVel(-(3.2 + hitStrength * 1.8));
    this.startFallRagdoll(
      state,
      ragdollEngine,
      playerRagdoll,
      playerRig,
      nx,
      nz,
      fallVelX,
      fallVelY,
      fallVelZ,
      true,
      true
    );
  }

  public stepWastedAndActiveRagdoll(
    state: MovementRuntimeState,
    physics: PhysicsEngine,
    ragdollEngine: RagdollEngine,
    combat: CombatEngine,
    dt: number,
    ctx: MovementStepContext
  ): boolean {
    if (state.wasted) {
      state.wastedTimer += dt;
      if (!ragdollEngine.playerState.active) {
        const moveLen = Math.hypot(state.vel.x, state.vel.z);
        const dirX = moveLen > 0.15 ? state.vel.x / moveLen : Math.sin(state.currentRotation);
        const dirZ = moveLen > 0.15 ? state.vel.z / moveLen : Math.cos(state.currentRotation);
        this.startFallRagdoll(
          state,
          ragdollEngine,
          ctx.playerRagdoll,
          ctx.playerRig,
          dirX,
          dirZ,
          state.vel.x,
          state.vel.y,
          state.vel.z,
          true
        );
      }
    }

    // 0. Heavy GTA-Style 11-Segment Articulated Rigid-Body Ragdoll & Floor Get-Up
    if (ragdollEngine.playerState.active) {
      combat.cancel();
      const ragRef = {
        currentRotation: state.currentRotation,
        surface: state.currentSurface,
        grounded: state.grounded,
      };
      const ragResult = ragdollEngine.stepPlayerFall(
        ctx.playerRagdoll,
        dt,
        state.pos,
        state.vel,
        ragRef,
        physics.world.dummies,
        state.wasted,
        {
          getFloorHeightUnder: (x, z, y) =>
            physics.getFloorHeightUnder(x, z, y, STEP_UP_MAX_AIR),
          onFallDamage: (impactSpeed, surface) => {
            this.staminaSprint.applyFallDamage(
              state,
              impactSpeed,
              ctx.settings,
              surface,
              ctx.onWasted
            );
          },
          onFloorImpact: (x, floorY, z, slapScale) => {
            ctx.onSpawnImpactFx(x, floorY, z, slapScale);
            ctx.onCameraImpactVel(-(slapScale * 3.2));
          },
          onRecovered: (pelvisX, floorY, pelvisZ, recoveredYaw) => {
            state.currentRotation = recoveredYaw;
            ctx.playerRig.applyBodyStats(ctx.settings.muscle, ctx.settings.fat);
            state.pos.set(pelvisX, floorY, pelvisZ);
            state.vel.set(0, 0, 0);
            state.grounded = true;
            state.moveBlendRatio = 0;
            if (!physics.hasOverheadClearance(state.pos.x, state.pos.y, state.pos.z, STAND_HEIGHT)) {
              state.crouching = true;
              state.crouchWanted = true;
            }
            const nextState: MovementState = state.crouching ? 'CROUCH_IDLE' : 'IDLE';
            state.state = nextState;
            ctx.playerRig.joints.root.position.copy(state.pos);
            ctx.playerRig.joints.root.rotation.set(0, state.currentRotation, 0);
            ctx.resetAnimRuntime(nextState);
          },
        }
      );

      if (ctx.playerRagdoll.mode === 'GET_UP') {
        const swHit = physics.checkPlayerSweeperHit(state.pos, state.vel, 1.45);
        if (swHit) {
          ctx.playerRagdoll.interruptGetUp(
            swHit.velX,
            swHit.velY,
            swHit.velZ,
            Math.max(2.6, swHit.strength * 3.0)
          );
          ragdollEngine.playerState.onGround = false;
          ctx.onSpawnImpactFx(swHit.contactX, swHit.contactY, swHit.contactZ, swHit.strength);
          ctx.onCameraImpactVel(-(2.8 + swHit.strength * 1.4));
        }
      }

      ragdollEngine.resolveAllInterRagdollCollisions();

      state.currentSurface = ragRef.surface;
      if (ragResult === 'RECOVERED') {
        return true;
      }

      state.currentRotation = ragRef.currentRotation;
      state.grounded = ragRef.grounded;
      state.state = 'RAGDOLL_FALL';
      state.jumpQueued = false;
      return true;
    }

    return false;
  }

  public checkSweeperImpact(
    state: MovementRuntimeState,
    physics: PhysicsEngine,
    ragdollEngine: RagdollEngine,
    combat: CombatEngine,
    ctx: MovementStepContext
  ): boolean {
    if (!state.activeLadder && state.climbTimer <= 0) {
      const activeH = state.crouching ? CROUCH_HEIGHT : STAND_HEIGHT;
      const swHit = physics.checkPlayerSweeperHit(state.pos, state.vel, activeH);
      if (swHit) {
        combat.cancel();
        state.sprintMeter = 0;
        state.moveBlendRatio = 0;
        ctx.onSpawnImpactFx(swHit.contactX, swHit.contactY, swHit.contactZ, swHit.strength);
        ctx.onCameraImpactVel(-(2.8 + swHit.strength * 1.4));
        this.startFallRagdoll(
          state,
          ragdollEngine,
          ctx.playerRagdoll,
          ctx.playerRig,
          swHit.dirX,
          swHit.dirZ,
          swHit.velX,
          swHit.velY,
          swHit.velZ,
          false
        );
        return true;
      }
    }
    return false;
  }
}
