import * as THREE from 'three';
import { SurfaceType, WorldBoxCollider } from '../types';
import { CharacterBodyStepper } from './characterBodyStepper';
import { CollisionResolver } from './collisionResolver';
import { DoorPhysicsSolver } from './doorPhysics';
import { DummyAndSweeperPhysics } from './dummyAndSweeperPhysics';
import {
  CameraObstacleHit,
  CharacterSweepParams,
  CharacterSweepResult,
  DoorBargeEvent,
  DoorCollisionOptions,
  HorizontalVelocityParams,
  KickObstacleHit,
  PhysicsWorldData,
  SweeperHitResult,
  WallBlockInfo,
} from './types';
import { WorldQuerySolver } from './worldQueries';

/**
 * Unified World & Character Physics Engine.
 * Coordinates modular physics subsystems: WorldQuerySolver, CollisionResolver,
 * DoorPhysicsSolver, DummyAndSweeperPhysics, and CharacterBodyStepper.
 */
export class PhysicsEngine {
  public readonly world: PhysicsWorldData;

  private readonly queries = new WorldQuerySolver();
  private readonly collisions = new CollisionResolver(this.queries);
  private readonly doors = new DoorPhysicsSolver();
  private readonly dummiesAndSweepers = new DummyAndSweeperPhysics();
  private readonly bodyStepper = new CharacterBodyStepper(
    this.queries,
    this.collisions,
    this.doors,
    this.dummiesAndSweepers
  );

  private worldTime = 0;

  constructor(world: PhysicsWorldData) {
    this.world = world;
  }

  public getBaseFloorY(x: number, z: number): number {
    return this.queries.getBaseFloorY(this.world, x, z);
  }

  public circleOverlapsBox(x: number, z: number, r: number, box: WorldBoxCollider): boolean {
    return this.queries.circleOverlapsBox(x, z, r, box);
  }

  public getFloorHeightUnder(
    x: number,
    z: number,
    currentY: number,
    stepAllowance: number
  ): { y: number; surface: SurfaceType } {
    return this.queries.getFloorHeightUnder(this.world, x, z, currentY, stepAllowance);
  }

  public sampleSurfaceAtFoot = (x: number, z: number, refY: number): number => {
    return this.queries.sampleSurfaceAtFoot(this.world, x, z, refY);
  };

  public hasOverheadClearance(x: number, y: number, z: number, targetHeight: number): boolean {
    return this.queries.hasOverheadClearance(this.world, x, y, z, targetHeight);
  }

  public isPointBlockedByCollider(x: number, y: number, z: number, pad = 0.18): boolean {
    return this.queries.isPointBlockedByCollider(this.world, x, y, z, pad);
  }

  public sweepKickObstacle = (
    from: THREE.Vector3,
    to: THREE.Vector3,
    radius: number,
    floorIgnoreY: number,
    out: KickObstacleHit
  ): KickObstacleHit => {
    return this.queries.sweepKickObstacle(this.world, from, to, radius, floorIgnoreY, out);
  };

  public sweepCameraObstacle(
    from: THREE.Vector3,
    to: THREE.Vector3,
    radius: number,
    out: CameraObstacleHit
  ): CameraObstacleHit {
    return this.queries.sweepCameraObstacle(this.world, from, to, radius, out);
  }

  public resolveCeilingCollisions(pos: THREE.Vector3, vel: THREE.Vector3, height: number): void {
    this.collisions.resolveCeilingCollisions(this.world, pos, vel, height);
  }

  public resolveHorizontalCollisions(
    pos: THREE.Vector3,
    vel: THREE.Vector3,
    height: number,
    stepAllowance: number,
    bounceFactor = 0,
    prevX = pos.x,
    prevZ = pos.z
  ): void {
    this.collisions.resolveHorizontalCollisions(
      this.world,
      pos,
      vel,
      height,
      stepAllowance,
      bounceFactor,
      prevX,
      prevZ
    );
  }

  public stepDoors(dt: number): void {
    this.doors.stepDoors(this.world, dt);
  }

  public stepDummies(dt: number): void {
    this.dummiesAndSweepers.stepDummies(this.world, dt);
  }

  public stepSweepers(dt: number): void {
    this.dummiesAndSweepers.stepSweepers(this.world, dt, this.worldTime);
  }

  public checkPlayerSweeperHit(
    pos: THREE.Vector3,
    vel: THREE.Vector3,
    height: number
  ): SweeperHitResult | null {
    return this.dummiesAndSweepers.checkPlayerSweeperHit(this.world, pos, vel, height);
  }

  public resolveDummyPairCollisions(): void {
    this.dummiesAndSweepers.resolveDummyPairCollisions(this.world);
  }

  public stepWorld(dt: number): void {
    this.worldTime += dt;
    this.stepDoors(dt);
    this.stepSweepers(dt);
    this.stepDummies(dt);
    this.resolveDummyPairCollisions();
  }

  public resolveDummyCollisions(
    pos: THREE.Vector3,
    vel: THREE.Vector3,
    currentRotation: number,
    height: number,
    dt = 1 / 60
  ): void {
    this.dummiesAndSweepers.resolveDummyCollisions(
      this.world,
      pos,
      vel,
      currentRotation,
      height,
      dt,
      this.worldTime
    );
  }

  public resolveDoorCollisions(
    pos: THREE.Vector3,
    vel: THREE.Vector3,
    currentRotation: number,
    height: number,
    opts: DoorCollisionOptions
  ): DoorBargeEvent | null {
    return this.doors.resolveDoorCollisions(
      this.world,
      pos,
      vel,
      currentRotation,
      height,
      opts
    );
  }

  public getWallBlockInfo(
    pos: THREE.Vector3,
    dirX: number,
    dirZ: number,
    height: number,
    stepAllowance: number
  ): WallBlockInfo {
    return this.queries.getWallBlockInfo(this.world, pos, dirX, dirZ, height, stepAllowance);
  }

  public isJumpBlockedAhead(pos: THREE.Vector3, currentRotation: number): boolean {
    return this.queries.isJumpBlockedAhead(this.world, pos, currentRotation);
  }

  public isClimbPathBlocked(
    pos: THREE.Vector3,
    targetBox: WorldBoxCollider,
    targetX: number,
    targetZ: number
  ): boolean {
    return this.queries.isClimbPathBlocked(this.world, pos, targetBox, targetX, targetZ);
  }

  public integrateHorizontalVelocity(
    vel: THREE.Vector3,
    params: HorizontalVelocityParams,
    dt: number
  ): void {
    this.bodyStepper.integrateHorizontalVelocity(vel, params, dt);
  }

  public stepWallSlamBody(
    pos: THREE.Vector3,
    vel: THREE.Vector3,
    grounded: boolean,
    crouching: boolean,
    currentRotation: number,
    dt: number
  ): { grounded: boolean; surface: SurfaceType } {
    return this.bodyStepper.stepWallSlamBody(
      this.world,
      pos,
      vel,
      grounded,
      crouching,
      currentRotation,
      dt,
      this.worldTime
    );
  }

  public stepCharacterBody(
    pos: THREE.Vector3,
    vel: THREE.Vector3,
    params: CharacterSweepParams,
    dt: number
  ): CharacterSweepResult {
    return this.bodyStepper.stepCharacterBody(
      this.world,
      pos,
      vel,
      params,
      dt,
      this.worldTime
    );
  }
}
