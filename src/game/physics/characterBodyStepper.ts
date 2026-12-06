import * as THREE from 'three';
import { SurfaceType } from '../types';
import { CollisionResolver } from './collisionResolver';
import { DoorPhysicsSolver } from './doorPhysics';
import { DummyAndSweeperPhysics } from './dummyAndSweeperPhysics';
import {
  CharacterSweepParams,
  CharacterSweepResult,
  DoorBargeEvent,
  HorizontalVelocityParams,
  PHYSICS_CONSTANTS,
  PhysicsWorldData,
} from './types';
import { WorldQuerySolver } from './worldQueries';

/**
 * Handles character rigid-body velocity integration, sub-stepped wall-slam motion,
 * and sub-stepped floor/ceiling/wall/door/dummy sweep resolution.
 */
export class CharacterBodyStepper {
  private readonly queries: WorldQuerySolver;
  private readonly collisions: CollisionResolver;
  private readonly doors: DoorPhysicsSolver;
  private readonly dummiesAndSweepers: DummyAndSweeperPhysics;

  constructor(
    queries: WorldQuerySolver,
    collisions: CollisionResolver,
    doors: DoorPhysicsSolver,
    dummiesAndSweepers: DummyAndSweeperPhysics
  ) {
    this.queries = queries;
    this.collisions = collisions;
    this.doors = doors;
    this.dummiesAndSweepers = dummiesAndSweepers;
  }

  public integrateHorizontalVelocity(
    vel: THREE.Vector3,
    params: HorizontalVelocityParams,
    dt: number
  ): void {
    if (params.grounded) {
      if (params.blockedAgainstWall) {
        vel.x = 0;
        vel.z = 0;
      } else {
        const accel = params.hasMoveInput ? (params.skidActive ? 13 : 18.0) : 19.0;
        const lungeScale = params.hasMoveInput ? 0.35 : 1.0;
        const desiredVx = params.desiredDirX * params.targetSpeed + params.punchLungeVelX * lungeScale;
        const desiredVz = params.desiredDirZ * params.targetSpeed + params.punchLungeVelZ * lungeScale;
        vel.x = THREE.MathUtils.damp(vel.x, desiredVx, accel, dt);
        vel.z = THREE.MathUtils.damp(vel.z, desiredVz, accel, dt);
      }
    } else if (params.hasMoveInput) {
      vel.x = THREE.MathUtils.damp(
        vel.x,
        params.desiredDirX * Math.max(params.targetSpeed, params.currentHorizSpeed),
        2.4,
        dt
      );
      vel.z = THREE.MathUtils.damp(
        vel.z,
        params.desiredDirZ * Math.max(params.targetSpeed, params.currentHorizSpeed),
        2.4,
        dt
      );
    }
  }

  public stepWallSlamBody(
    world: PhysicsWorldData,
    pos: THREE.Vector3,
    vel: THREE.Vector3,
    grounded: boolean,
    crouching: boolean,
    currentRotation: number,
    dt: number,
    worldTime: number
  ): { grounded: boolean; surface: SurfaceType } {
    vel.x = THREE.MathUtils.damp(vel.x, 0, 5.8, dt);
    vel.z = THREE.MathUtils.damp(vel.z, 0, 5.8, dt);
    vel.y = Math.max(
      PHYSICS_CONSTANTS.TERMINAL_FALL_SPEED,
      vel.y - PHYSICS_CONSTANTS.GRAVITY * dt
    );

    const activeHeight = crouching ? PHYSICS_CONSTANTS.CROUCH_HEIGHT : PHYSICS_CONSTANTS.STAND_HEIGHT;
    const stepAllowance = grounded
      ? PHYSICS_CONSTANTS.STEP_UP_MAX_GROUNDED
      : PHYSICS_CONSTANTS.STEP_UP_MAX_AIR;
    const slamMove = Math.hypot(vel.x * dt, vel.y * dt, vel.z * dt);
    const subSteps = Math.max(1, Math.ceil(slamMove / 0.08));
    const subDt = dt / subSteps;
    let floor = this.queries.getFloorHeightUnder(world, pos.x, pos.z, pos.y, stepAllowance);
    let nextGrounded = grounded;

    for (let s = 0; s < subSteps; s++) {
      const preX = pos.x;
      const preY = pos.y;
      const preZ = pos.z;
      pos.x += vel.x * subDt;
      pos.z += vel.z * subDt;
      pos.y += vel.y * subDt;
      this.collisions.resolveCeilingCollisions(world, pos, vel, activeHeight);
      floor = this.queries.getFloorHeightUnder(world, pos.x, pos.z, Math.max(preY, pos.y), stepAllowance);
      if (pos.y <= floor.y + 0.08 && vel.y <= 0.15) {
        pos.y = floor.y;
        vel.y = 0;
        nextGrounded = true;
      }
      this.collisions.resolveHorizontalCollisions(
        world,
        pos,
        vel,
        activeHeight,
        stepAllowance,
        0,
        preX,
        preZ
      );
      this.doors.resolveDoorCollisions(world, pos, vel, currentRotation, activeHeight, {
        allowPush: true,
        allowHandPush: false,
        allowBarge: false,
        grounded: nextGrounded,
        activeLadder: false,
        climbActive: false,
        ragdollActive: false,
        wallSlamActive: true,
        crouching,
        doorBargeCooldown: 1,
        sprintMeter: 0,
      });
      this.dummiesAndSweepers.resolveDummyCollisions(
        world,
        pos,
        vel,
        currentRotation,
        activeHeight,
        subDt,
        worldTime
      );
    }

    floor = this.queries.getFloorHeightUnder(world, pos.x, pos.z, pos.y, stepAllowance);
    if (pos.y <= floor.y + 0.08 && vel.y <= 0.15) {
      pos.y = floor.y;
      vel.y = 0;
      nextGrounded = true;
    } else {
      nextGrounded = false;
    }

    return { grounded: nextGrounded, surface: floor.surface };
  }

  public stepCharacterBody(
    world: PhysicsWorldData,
    pos: THREE.Vector3,
    vel: THREE.Vector3,
    params: CharacterSweepParams,
    dt: number,
    worldTime: number
  ): CharacterSweepResult {
    const wasGrounded = params.wasGrounded;
    const preStepX = pos.x;
    const preStepY = pos.y;
    const preStepZ = pos.z;
    const prevVelY = vel.y;
    vel.y = Math.max(
      PHYSICS_CONSTANTS.TERMINAL_FALL_SPEED,
      vel.y - PHYSICS_CONSTANTS.GRAVITY * dt
    );

    const activeHeight = params.crouching
      ? PHYSICS_CONSTANTS.CROUCH_HEIGHT
      : PHYSICS_CONSTANTS.STAND_HEIGHT;
    const stepAllowance = wasGrounded
      ? PHYSICS_CONSTANTS.STEP_UP_MAX_GROUNDED
      : PHYSICS_CONSTANTS.STEP_UP_MAX_AIR;
    const moveDist = Math.hypot(vel.x * dt, vel.y * dt, vel.z * dt);
    const subSteps = Math.max(1, Math.ceil(moveDist / 0.08));
    const subDt = dt / subSteps;

    let floor = this.queries.getFloorHeightUnder(world, pos.x, pos.z, pos.y, stepAllowance);
    let landedInStep = false;
    this.collisions.resetWallCollisionHit();

    let localDoorCooldown = params.doorBargeCooldown;
    let localSprintMeter = params.sprintMeter;
    let doorBargeEvent: DoorBargeEvent | null = null;

    const airBangEligible =
      !wasGrounded &&
      (Boolean(params.jumpedIntoAir) || (params.airborneTime ?? 0) > 0.14) &&
      !params.crouching &&
      !params.activeLadder &&
      !params.climbActive &&
      !params.ragdollActive &&
      !params.wallSlamActive;

    for (let s = 0; s < subSteps; s++) {
      const preX = pos.x;
      const preY = pos.y;
      const preZ = pos.z;
      const preAirVy = vel.y;
      pos.x += vel.x * subDt;
      pos.z += vel.z * subDt;
      pos.y += vel.y * subDt;
      this.collisions.resolveCeilingCollisions(world, pos, vel, activeHeight, airBangEligible);

      // Resolve vertical support BEFORE horizontal box push-out so landing never sinks below a deck/pad and ejects sideways
      const preHorizVelY = vel.y;
      let snappedInSubstep = false;
      floor = this.queries.getFloorHeightUnder(world, pos.x, pos.z, Math.max(preY, pos.y), stepAllowance);
      if ((wasGrounded || vel.y <= 0) && pos.y <= floor.y + (wasGrounded ? 0.08 : 0.0)) {
        pos.y = floor.y;
        vel.y = 0;
        snappedInSubstep = true;
      }

      this.collisions.resolveHorizontalCollisions(
        world,
        pos,
        vel,
        activeHeight,
        stepAllowance,
        0,
        preX,
        preZ,
        airBangEligible,
        preAirVy
      );

      // If horizontal collision pushed a falling player off a wall/trunk edge into open air, restore downward fall speed
      if (snappedInSubstep) {
        const postHorizFloor = this.queries.getFloorHeightUnder(world, pos.x, pos.z, pos.y, stepAllowance);
        if (pos.y <= postHorizFloor.y + (wasGrounded ? 0.08 : 0.03)) {
          landedInStep = true;
        } else {
          vel.y = preHorizVelY;
        }
      }

      const barge = this.doors.resolveDoorCollisions(
        world,
        pos,
        vel,
        params.currentRotation,
        activeHeight,
        {
          allowPush: true,
          allowHandPush: true,
          allowBarge: params.preImpactSprintMeter > PHYSICS_CONSTANTS.PLAYER_SPRINT_THRESHOLD,
          grounded: wasGrounded,
          activeLadder: params.activeLadder,
          climbActive: params.climbActive,
          ragdollActive: params.ragdollActive,
          wallSlamActive: params.wallSlamActive,
          crouching: params.crouching,
          doorBargeCooldown: localDoorCooldown,
          sprintMeter: localSprintMeter,
          airBangEligible,
        },
        this.collisions.airBangHit
      );
      if (barge) {
        doorBargeEvent = barge;
        localDoorCooldown = 0.45;
        localSprintMeter = barge.nextSprintMeter;
      }
      this.dummiesAndSweepers.resolveDummyCollisions(
        world,
        pos,
        vel,
        params.currentRotation,
        activeHeight,
        subDt,
        worldTime,
        airBangEligible,
        this.collisions.airBangHit
      );

      if (airBangEligible && this.collisions.airBangHit.hit) {
        return {
          wallSlamHit: null,
          airBangHit: { ...this.collisions.airBangHit },
          doorBargeEvent,
          floor,
          supported: false,
          prevVelY,
          preStepX,
          preStepY,
          preStepZ,
        };
      }
    }

    const wallHit = this.collisions.wallCollisionHit;
    if (
      wasGrounded &&
      !params.crouching &&
      params.preImpactSprintMeter > 5.0 &&
      wallHit.hit &&
      wallHit.inwardSpeed >= 2.75 &&
      wallHit.dirDot < -0.68 &&
      wallHit.maxBoxY >= pos.y + 1.62 &&
      wallHit.minBoxY <= pos.y + 1.48
    ) {
      return {
        wallSlamHit: {
          nx: wallHit.nx,
          nz: wallHit.nz,
          inwardSpeed: wallHit.inwardSpeed,
        },
        airBangHit: null,
        doorBargeEvent,
        floor,
        supported: true,
        prevVelY,
        preStepX,
        preStepY,
        preStepZ,
      };
    }

    floor = this.queries.getFloorHeightUnder(world, pos.x, pos.z, pos.y, stepAllowance);

    // Smooth stair/curb step-down magnet so stepping down normal/big stairs stays grounded with feet
    const steppedDown =
      wasGrounded &&
      !params.jumpLaunchPending &&
      vel.y <= 0.15 &&
      pos.y > floor.y &&
      pos.y - floor.y <= PHYSICS_CONSTANTS.STEP_DOWN_MAX_GROUNDED;

    const finalOnFloor =
      (wasGrounded || vel.y <= 0.15) &&
      pos.y <= floor.y + (wasGrounded ? 0.08 : 0.02);

    const supported = (landedInStep && finalOnFloor) || steppedDown || finalOnFloor;

    return {
      wallSlamHit: null,
      airBangHit: null,
      doorBargeEvent,
      floor,
      supported,
      prevVelY,
      preStepX,
      preStepY,
      preStepZ,
    };
  }
}
