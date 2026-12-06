import * as THREE from 'three';
import { AirBangHit, PHYSICS_CONSTANTS, PhysicsWorldData, WallCollisionHit } from './types';
import { WorldQuerySolver } from './worldQueries';

/**
 * Handles AABB/capsule ceiling and horizontal collider resolution,
 * including pre-step penetration recovery and high-speed wall-slam / air-bang contact tracking.
 */
export class CollisionResolver {
  public readonly wallCollisionHit: WallCollisionHit = {
    hit: false,
    nx: 0,
    nz: 0,
    inwardSpeed: 0,
    dirDot: 0,
    maxBoxY: 0,
    minBoxY: 0,
  };

  public readonly airBangHit: AirBangHit = {
    hit: false,
    kind: 'wall',
    obstacleRelTop: 1.8,
    obstacleRelBot: 0,
    nx: 0,
    ny: 0,
    nz: 0,
    inwardSpeed: 0,
    preVx: 0,
    preVy: 0,
    preVz: 0,
    contactX: 0,
    contactY: 0,
    contactZ: 0,
  };

  private readonly queries: WorldQuerySolver;

  constructor(queries: WorldQuerySolver) {
    this.queries = queries;
  }

  public resetWallCollisionHit(): void {
    this.wallCollisionHit.hit = false;
    this.wallCollisionHit.inwardSpeed = 0;
    this.airBangHit.hit = false;
    this.airBangHit.inwardSpeed = 0;
    this.airBangHit.doorBlocked = false;
    this.airBangHit.obstacleRelTop = 1.8;
    this.airBangHit.obstacleRelBot = 0;
  }

  public resolveCeilingCollisions(
    world: PhysicsWorldData,
    pos: THREE.Vector3,
    vel: THREE.Vector3,
    height: number,
    trackAirBang = false
  ): void {
    if (vel.y <= 0) return;
    const r = PHYSICS_CONSTANTS.PLAYER_RADIUS * 0.86;
    const preVx = vel.x;
    const preVy = vel.y;
    const preVz = vel.z;
    for (const box of world.colliders) {
      if (this.queries.circleOverlapsBox(pos.x, pos.z, r, box)) {
        if (box.minY >= pos.y + 0.32 && pos.y + height > box.minY && pos.y < box.minY) {
          if (trackAirBang && preVy >= 2.2 && (!this.airBangHit.hit || preVy > this.airBangHit.inwardSpeed)) {
            this.airBangHit.hit = true;
            this.airBangHit.kind = 'ceiling';
            this.airBangHit.obstacleRelTop = box.maxY - pos.y;
            this.airBangHit.obstacleRelBot = box.minY - pos.y;
            this.airBangHit.nx = 0;
            this.airBangHit.ny = -1;
            this.airBangHit.nz = 0;
            this.airBangHit.inwardSpeed = preVy;
            this.airBangHit.preVx = preVx;
            this.airBangHit.preVy = preVy;
            this.airBangHit.preVz = preVz;
            this.airBangHit.contactX = pos.x;
            this.airBangHit.contactY = box.minY;
            this.airBangHit.contactZ = pos.z;
          }
          pos.y = box.minY - height;
          vel.y = 0;
        }
      }
    }
  }

  public resolveHorizontalCollisions(
    world: PhysicsWorldData,
    pos: THREE.Vector3,
    vel: THREE.Vector3,
    height: number,
    stepAllowance: number,
    bounceFactor = 0,
    prevX = pos.x,
    prevZ = pos.z,
    trackAirBang = false,
    preAirVy = vel.y
  ): void {
    const radius = PHYSICS_CONSTANTS.PLAYER_RADIUS;
    const rSq = radius * radius;

    for (let pass = 0; pass < 3; pass++) {
      for (const box of world.colliders) {
        if (box.maxY <= pos.y + stepAllowance || box.minY >= pos.y + height) {
          continue;
        }

        const closestX = THREE.MathUtils.clamp(pos.x, box.minX, box.maxX);
        const closestZ = THREE.MathUtils.clamp(pos.z, box.minZ, box.maxZ);
        const dx = pos.x - closestX;
        const dz = pos.z - closestZ;
        const distSq = dx * dx + dz * dz;

        if (distSq < rSq) {
          if (distSq > 1e-6) {
            const dist = Math.sqrt(distSq);
            const overlap = radius - dist;
            const nx = dx / dist;
            const nz = dz / dist;
            pos.x += nx * overlap;
            pos.z += nz * overlap;

            const dot = vel.x * nx + vel.z * nz;
            if (dot < 0) {
              const preVx = vel.x;
              const preVz = vel.z;
              const vLen = Math.hypot(preVx, preVz);
              const dirDot = vLen > 1e-4 ? dot / vLen : -1;
              if (
                -dot > this.wallCollisionHit.inwardSpeed &&
                box.maxY >= pos.y + 1.62 &&
                box.minY <= pos.y + 1.48
              ) {
                this.wallCollisionHit.hit = true;
                this.wallCollisionHit.nx = nx;
                this.wallCollisionHit.nz = nz;
                this.wallCollisionHit.inwardSpeed = -dot;
                this.wallCollisionHit.dirDot = dirDot;
                this.wallCollisionHit.maxBoxY = box.maxY;
                this.wallCollisionHit.minBoxY = box.minY;
              }
              const relTop = box.maxY - pos.y;
              const relBot = box.minY - pos.y;
              const isLowRailOrCrate = relTop >= 0.22 && relTop <= 1.32 && relBot < 0.85;
              const minAirBangSpd = isLowRailOrCrate ? 1.65 : 2.15;
              const minAirBangDot = isLowRailOrCrate ? -0.35 : -0.45;
              if (
                trackAirBang &&
                -dot >= minAirBangSpd &&
                dirDot <= minAirBangDot &&
                relTop >= 0.22 &&
                relBot <= height - 0.12 &&
                (!this.airBangHit.hit || -dot > this.airBangHit.inwardSpeed)
              ) {
                this.airBangHit.hit = true;
                this.airBangHit.kind = 'wall';
                this.airBangHit.obstacleRelTop = relTop;
                this.airBangHit.obstacleRelBot = relBot;
                this.airBangHit.nx = nx;
                this.airBangHit.ny = 0;
                this.airBangHit.nz = nz;
                this.airBangHit.inwardSpeed = -dot;
                this.airBangHit.preVx = preVx;
                this.airBangHit.preVy = preAirVy;
                this.airBangHit.preVz = preVz;
                this.airBangHit.contactX = pos.x - nx * radius;
                this.airBangHit.contactY = THREE.MathUtils.clamp(
                  pos.y + Math.min(0.95, Math.max(0.22, relTop * 0.72)),
                  box.minY + 0.05,
                  box.maxY - 0.05
                );
                this.airBangHit.contactZ = pos.z - nz * radius;
              }
              vel.x -= (1 + bounceFactor) * dot * nx;
              vel.z -= (1 + bounceFactor) * dot * nz;
            }
          } else {
            // Center entered collider: always push back toward pre-step approach side, never through thin walls/railings
            const preVx = vel.x;
            const preVz = vel.z;
            const penLeft = Math.abs(prevX - box.minX);
            const penRight = Math.abs(box.maxX - prevX);
            const penFront = Math.abs(prevZ - box.minZ);
            const penBack = Math.abs(box.maxZ - prevZ);
            const minPen = Math.min(penLeft, penRight, penFront, penBack);
            let nx = 0;
            let nz = 0;
            if (minPen === penLeft) {
              nx = -1;
              pos.x = box.minX - radius;
              if (vel.x > 0) vel.x *= -bounceFactor;
            } else if (minPen === penRight) {
              nx = 1;
              pos.x = box.maxX + radius;
              if (vel.x < 0) vel.x *= -bounceFactor;
            } else if (minPen === penFront) {
              nz = -1;
              pos.z = box.minZ - radius;
              if (vel.z > 0) vel.z *= -bounceFactor;
            } else {
              nz = 1;
              pos.z = box.maxZ + radius;
              if (vel.z < 0) vel.z *= -bounceFactor;
            }
            const dot = preVx * nx + preVz * nz;
            if (dot < 0) {
              const vLen = Math.hypot(preVx, preVz);
              const dirDot = vLen > 1e-4 ? dot / vLen : -1;
              if (
                -dot > this.wallCollisionHit.inwardSpeed &&
                box.maxY >= pos.y + 1.62 &&
                box.minY <= pos.y + 1.48
              ) {
                this.wallCollisionHit.hit = true;
                this.wallCollisionHit.nx = nx;
                this.wallCollisionHit.nz = nz;
                this.wallCollisionHit.inwardSpeed = -dot;
                this.wallCollisionHit.dirDot = dirDot;
                this.wallCollisionHit.maxBoxY = box.maxY;
                this.wallCollisionHit.minBoxY = box.minY;
              }
              const relTop = box.maxY - pos.y;
              const relBot = box.minY - pos.y;
              const isLowRailOrCrate = relTop >= 0.22 && relTop <= 1.32 && relBot < 0.85;
              const minAirBangSpd = isLowRailOrCrate ? 1.65 : 2.15;
              const minAirBangDot = isLowRailOrCrate ? -0.35 : -0.45;
              if (
                trackAirBang &&
                -dot >= minAirBangSpd &&
                dirDot <= minAirBangDot &&
                relTop >= 0.22 &&
                relBot <= height - 0.12 &&
                (!this.airBangHit.hit || -dot > this.airBangHit.inwardSpeed)
              ) {
                this.airBangHit.hit = true;
                this.airBangHit.kind = 'wall';
                this.airBangHit.obstacleRelTop = relTop;
                this.airBangHit.obstacleRelBot = relBot;
                this.airBangHit.nx = nx;
                this.airBangHit.ny = 0;
                this.airBangHit.nz = nz;
                this.airBangHit.inwardSpeed = -dot;
                this.airBangHit.preVx = preVx;
                this.airBangHit.preVy = preAirVy;
                this.airBangHit.preVz = preVz;
                this.airBangHit.contactX = pos.x - nx * radius;
                this.airBangHit.contactY = THREE.MathUtils.clamp(
                  pos.y + Math.min(0.95, Math.max(0.22, relTop * 0.72)),
                  box.minY + 0.05,
                  box.maxY - 0.05
                );
                this.airBangHit.contactZ = pos.z - nz * radius;
              }
            }
          }
        }
      }
    }
  }
}
