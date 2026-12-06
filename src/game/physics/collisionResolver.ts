import * as THREE from 'three';
import { PHYSICS_CONSTANTS, PhysicsWorldData, WallCollisionHit } from './types';
import { WorldQuerySolver } from './worldQueries';

/**
 * Handles AABB/capsule ceiling and horizontal collider resolution,
 * including pre-step penetration recovery and high-speed wall-slam contact tracking.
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

  private readonly queries: WorldQuerySolver;

  constructor(queries: WorldQuerySolver) {
    this.queries = queries;
  }

  public resetWallCollisionHit(): void {
    this.wallCollisionHit.hit = false;
    this.wallCollisionHit.inwardSpeed = 0;
  }

  public resolveCeilingCollisions(
    world: PhysicsWorldData,
    pos: THREE.Vector3,
    vel: THREE.Vector3,
    height: number
  ): void {
    if (vel.y <= 0) return;
    const r = PHYSICS_CONSTANTS.PLAYER_RADIUS * 0.86;
    for (const box of world.colliders) {
      if (this.queries.circleOverlapsBox(pos.x, pos.z, r, box)) {
        if (box.minY >= pos.y + 0.32 && pos.y + height > box.minY && pos.y < box.minY) {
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
    prevZ = pos.z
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
              const vLen = Math.hypot(vel.x, vel.z);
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
              vel.x -= (1 + bounceFactor) * dot * nx;
              vel.z -= (1 + bounceFactor) * dot * nz;
            }
          } else {
            // Center entered collider: always push back toward pre-step approach side, never through thin walls/railings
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
            const dot = vel.x * nx + vel.z * nz;
            if (
              dot < 0 &&
              -dot > this.wallCollisionHit.inwardSpeed &&
              box.maxY >= pos.y + 1.62 &&
              box.minY <= pos.y + 1.48
            ) {
              const vLen = Math.hypot(vel.x, vel.z);
              this.wallCollisionHit.hit = true;
              this.wallCollisionHit.nx = nx;
              this.wallCollisionHit.nz = nz;
              this.wallCollisionHit.inwardSpeed = -dot;
              this.wallCollisionHit.dirDot = vLen > 1e-4 ? dot / vLen : -1;
              this.wallCollisionHit.maxBoxY = box.maxY;
              this.wallCollisionHit.minBoxY = box.minY;
            }
          }
        }
      }
    }
  }
}
