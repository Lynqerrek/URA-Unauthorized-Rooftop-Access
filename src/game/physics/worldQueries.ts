import * as THREE from 'three';
import { SurfaceType, WorldBoxCollider } from '../types';
import { PHYSICS_CONSTANTS, PhysicsWorldData, WallBlockInfo } from './types';

export function sampleSupportGroundHeight(
  colliders: WorldBoxCollider[],
  getBaseSurfaceAt: (x: number, z: number) => SurfaceType,
  x: number,
  z: number,
  refY: number,
  supportRadius: number = PHYSICS_CONSTANTS.SUPPORT_RADIUS
): number {
  let maxFloor = getBaseSurfaceAt(x, z) === 'asphalt' ? 0.022 : 0.0;
  const rSq = supportRadius * supportRadius;
  for (let i = 0; i < colliders.length; i++) {
    const box = colliders[i];
    const cx = THREE.MathUtils.clamp(x, box.minX, box.maxX);
    const cz = THREE.MathUtils.clamp(z, box.minZ, box.maxZ);
    const dx = x - cx;
    const dz = z - cz;
    if (dx * dx + dz * dz <= rSq) {
      // Reject vertical walls/crates rising above stair step height (0.36m covers both 0.14m and 0.28m stairs)
      if (box.maxY <= refY + 0.36 && box.maxY > maxFloor) {
        maxFloor = box.maxY;
      }
    }
  }
  return maxFloor;
}

export function sampleWorldGroundHeight(
  colliders: WorldBoxCollider[],
  getBaseSurfaceAt: (x: number, z: number) => SurfaceType,
  x: number,
  z: number,
  refY: number
): number {
  return sampleSupportGroundHeight(
    colliders,
    getBaseSurfaceAt,
    x,
    z,
    refY,
    PHYSICS_CONSTANTS.SUPPORT_RADIUS
  );
}

/**
 * Handles spatial world queries: ground/support height sampling, overhead clearance,
 * point occlusion, wall-contact probing, jump obstruction, and climb-path obstruction.
 */
export class WorldQuerySolver {
  private readonly wallBlockOut: WallBlockInfo = {
    blockedHeadOn: false,
    hasContact: false,
    nx: 0,
    nz: 0,
    maxBoxY: 0,
    minBoxY: 0,
  };

  public getBaseFloorY(world: PhysicsWorldData, x: number, z: number): number {
    return world.getBaseSurfaceAt(x, z) === 'asphalt' ? 0.022 : 0.0;
  }

  public circleOverlapsBox(x: number, z: number, r: number, box: WorldBoxCollider): boolean {
    const cx = THREE.MathUtils.clamp(x, box.minX, box.maxX);
    const cz = THREE.MathUtils.clamp(z, box.minZ, box.maxZ);
    const dx = x - cx;
    const dz = z - cz;
    return dx * dx + dz * dz <= r * r;
  }

  public getFloorHeightUnder(
    world: PhysicsWorldData,
    x: number,
    z: number,
    currentY: number,
    stepAllowance: number
  ): { y: number; surface: SurfaceType } {
    let maxFloor = 0.0;
    let surface: SurfaceType = world.getBaseSurfaceAt(x, z);
    if (surface === 'asphalt') maxFloor = 0.022;

    for (const box of world.colliders) {
      if (this.circleOverlapsBox(x, z, PHYSICS_CONSTANTS.SUPPORT_RADIUS, box)) {
        if (box.maxY <= currentY + stepAllowance + 0.02 && box.maxY > maxFloor) {
          maxFloor = box.maxY;
          surface = box.surface;
        }
      }
    }
    for (const dummy of world.dummies) {
      const rag = dummy.getActiveRagdoll?.();
      if (rag && (rag.mode === 'LIMP' || rag.mode === 'GET_UP')) {
        const bodyTop = rag.sampleBodySupportHeight(
          x,
          z,
          PHYSICS_CONSTANTS.SUPPORT_RADIUS + 0.04,
          currentY + stepAllowance + 0.06
        );
        if (bodyTop > maxFloor) {
          maxFloor = bodyTop;
        }
      }
    }
    return { y: maxFloor, surface };
  }

  public sampleSurfaceAtFoot(world: PhysicsWorldData, x: number, z: number, refY: number): number {
    return sampleWorldGroundHeight(world.colliders, world.getBaseSurfaceAt, x, z, refY);
  }

  public hasOverheadClearance(
    world: PhysicsWorldData,
    x: number,
    y: number,
    z: number,
    targetHeight: number
  ): boolean {
    const r = PHYSICS_CONSTANTS.PLAYER_RADIUS * 0.86;
    for (const box of world.colliders) {
      if (this.circleOverlapsBox(x, z, r, box)) {
        if (box.minY >= y + 0.32 && box.minY < y + targetHeight) {
          return false;
        }
      }
    }
    return true;
  }

  public isPointBlockedByCollider(
    world: PhysicsWorldData,
    x: number,
    y: number,
    z: number,
    pad = 0.18
  ): boolean {
    for (const box of world.colliders) {
      if (
        x >= box.minX - pad &&
        x <= box.maxX + pad &&
        y >= box.minY - pad &&
        y <= box.maxY + pad &&
        z >= box.minZ - pad &&
        z <= box.maxZ + pad
      ) {
        return true;
      }
    }
    return false;
  }

  public getWallBlockInfo(
    world: PhysicsWorldData,
    pos: THREE.Vector3,
    dirX: number,
    dirZ: number,
    height: number,
    stepAllowance: number
  ): WallBlockInfo {
    const probeDist = 0.045;
    const probeX = pos.x + dirX * probeDist;
    const probeZ = pos.z + dirZ * probeDist;
    const checkRadius = PHYSICS_CONSTANTS.PLAYER_RADIUS + 0.015;
    const checkRadiusSq = checkRadius * checkRadius;

    let minDot = 1;
    let bestNx = 0;
    let bestNz = 0;
    let bestMaxY = 0;
    let bestMinY = 0;
    let hasContact = false;

    for (const box of world.colliders) {
      if (box.maxY <= pos.y + stepAllowance || box.minY >= pos.y + height) {
        continue;
      }

      const closestX = THREE.MathUtils.clamp(probeX, box.minX, box.maxX);
      const closestZ = THREE.MathUtils.clamp(probeZ, box.minZ, box.maxZ);
      const dx = probeX - closestX;
      const dz = probeZ - closestZ;
      const distSq = dx * dx + dz * dz;

      if (distSq < checkRadiusSq) {
        let nx = 0;
        let nz = 0;
        if (distSq > 1e-8) {
          const dist = Math.sqrt(distSq);
          nx = dx / dist;
          nz = dz / dist;
        } else {
          const penLeft = Math.abs(pos.x - box.minX);
          const penRight = Math.abs(box.maxX - pos.x);
          const penFront = Math.abs(pos.z - box.minZ);
          const penBack = Math.abs(box.maxZ - pos.z);
          const minPen = Math.min(penLeft, penRight, penFront, penBack);
          if (minPen === penLeft) nx = -1;
          else if (minPen === penRight) nx = 1;
          else if (minPen === penFront) nz = -1;
          else nz = 1;
        }

        const dot = dirX * nx + dirZ * nz;
        if (dot < -0.15) {
          hasContact = true;
          if (dot < minDot) {
            minDot = dot;
            bestNx = nx;
            bestNz = nz;
            bestMaxY = box.maxY;
            bestMinY = box.minY;
          }
        }
      }
    }

    this.wallBlockOut.blockedHeadOn = hasContact && minDot < -0.78;
    this.wallBlockOut.hasContact = hasContact;
    this.wallBlockOut.nx = bestNx;
    this.wallBlockOut.nz = bestNz;
    this.wallBlockOut.maxBoxY = bestMaxY;
    this.wallBlockOut.minBoxY = bestMinY;
    return this.wallBlockOut;
  }

  public isJumpBlockedAhead(
    world: PhysicsWorldData,
    pos: THREE.Vector3,
    currentRotation: number
  ): boolean {
    const fwdX = Math.sin(currentRotation);
    const fwdZ = Math.cos(currentRotation);
    const px = pos.x + fwdX * 0.42;
    const pz = pos.z + fwdZ * 0.42;
    const py = pos.y + 1.05;

    for (const box of world.colliders) {
      if (
        px >= box.minX - 0.18 &&
        px <= box.maxX + 0.18 &&
        pz >= box.minZ - 0.18 &&
        pz <= box.maxZ + 0.18 &&
        py >= box.minY &&
        py <= box.maxY
      ) {
        return true;
      }
    }
    return false;
  }

  public isClimbPathBlocked(
    world: PhysicsWorldData,
    pos: THREE.Vector3,
    targetBox: WorldBoxCollider,
    targetX: number,
    targetZ: number
  ): boolean {
    const steps = 6;
    for (let i = 1; i < steps; i++) {
      const t = i / steps;
      const sx = pos.x + (targetX - pos.x) * t;
      const sz = pos.z + (targetZ - pos.z) * t;
      for (const other of world.colliders) {
        if (other === targetBox) continue;
        // A taller wall between the player and the target ledge blocks climbing through it.
        if (
          other.maxY > targetBox.maxY + 0.05 &&
          other.maxY > pos.y + 0.35 &&
          other.minY < targetBox.maxY + 0.5 &&
          sx >= other.minX - 0.05 &&
          sx <= other.maxX + 0.05 &&
          sz >= other.minZ - 0.05 &&
          sz <= other.maxZ + 0.05
        ) {
          return true;
        }
      }
    }
    return false;
  }
}
