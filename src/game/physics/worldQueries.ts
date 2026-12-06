import * as THREE from 'three';
import { SurfaceType, WorldBoxCollider } from '../types';
import {
  CameraObstacleHit,
  KickObstacleHit,
  PHYSICS_CONSTANTS,
  PhysicsWorldData,
  WallBlockInfo,
} from './types';

function testExpandedAabb(
  ox: number,
  oy: number,
  oz: number,
  vx: number,
  vy: number,
  vz: number,
  minX: number,
  maxX: number,
  minY: number,
  maxY: number,
  minZ: number,
  maxZ: number
): { t: number; nx: number; ny: number; nz: number } | null {
  let tMin = 0;
  let tMax = 1;
  let hitNx = 0;
  let hitNy = 0;
  let hitNz = 0;

  // X slab
  if (Math.abs(vx) < 1e-7) {
    if (ox < minX || ox > maxX) return null;
  } else {
    const inv = 1 / vx;
    let t1 = (minX - ox) * inv;
    let t2 = (maxX - ox) * inv;
    let nSign = -1;
    if (t1 > t2) {
      const tmp = t1;
      t1 = t2;
      t2 = tmp;
      nSign = 1;
    }
    if (t1 > tMin) {
      tMin = t1;
      hitNx = nSign;
      hitNy = 0;
      hitNz = 0;
    }
    if (t2 < tMax) tMax = t2;
    if (tMin > tMax) return null;
  }

  // Y slab
  if (Math.abs(vy) < 1e-7) {
    if (oy < minY || oy > maxY) return null;
  } else {
    const inv = 1 / vy;
    let t1 = (minY - oy) * inv;
    let t2 = (maxY - oy) * inv;
    let nSign = -1;
    if (t1 > t2) {
      const tmp = t1;
      t1 = t2;
      t2 = tmp;
      nSign = 1;
    }
    if (t1 > tMin) {
      tMin = t1;
      hitNx = 0;
      hitNy = nSign;
      hitNz = 0;
    }
    if (t2 < tMax) tMax = t2;
    if (tMin > tMax) return null;
  }

  // Z slab
  if (Math.abs(vz) < 1e-7) {
    if (oz < minZ || oz > maxZ) return null;
  } else {
    const inv = 1 / vz;
    let t1 = (minZ - oz) * inv;
    let t2 = (maxZ - oz) * inv;
    let nSign = -1;
    if (t1 > t2) {
      const tmp = t1;
      t1 = t2;
      t2 = tmp;
      nSign = 1;
    }
    if (t1 > tMin) {
      tMin = t1;
      hitNx = 0;
      hitNy = 0;
      hitNz = nSign;
    }
    if (t2 < tMax) tMax = t2;
    if (tMin > tMax) return null;
  }

  // Segment starts inside expanded box: pick outward normal of closest face only if moving deeper
  if (tMin === 0 && hitNx === 0 && hitNy === 0 && hitNz === 0) {
    const dLeft = Math.abs(ox - minX);
    const dRight = Math.abs(maxX - ox);
    const dBot = Math.abs(oy - minY);
    const dTop = Math.abs(maxY - oy);
    const dFront = Math.abs(oz - minZ);
    const dBack = Math.abs(maxZ - oz);
    const minD = Math.min(dLeft, dRight, dBot, dTop, dFront, dBack);
    if (minD === dLeft) hitNx = -1;
    else if (minD === dRight) hitNx = 1;
    else if (minD === dBot) hitNy = -1;
    else if (minD === dTop) hitNy = 1;
    else if (minD === dFront) hitNz = -1;
    else hitNz = 1;
    if (vx * hitNx + vy * hitNy + vz * hitNz >= -1e-4) {
      return null;
    }
  }

  return { t: tMin, nx: hitNx, ny: hitNy, nz: hitNz };
}

function testExpandedVerticalCylinder(
  ox: number,
  oy: number,
  oz: number,
  dx: number,
  dy: number,
  dz: number,
  cx: number,
  cz: number,
  minY: number,
  maxY: number,
  radius: number
): { t: number; nx: number; ny: number; nz: number } | null {
  let tY0 = 0;
  let tY1 = 1;
  let nySign = 0;
  if (Math.abs(dy) < 1e-7) {
    if (oy < minY || oy > maxY) return null;
  } else {
    const invY = 1 / dy;
    tY0 = (minY - oy) * invY;
    tY1 = (maxY - oy) * invY;
    nySign = -1;
    if (tY0 > tY1) {
      const tmp = tY0;
      tY0 = tY1;
      tY1 = tmp;
      nySign = 1;
    }
  }

  const fx = ox - cx;
  const fz = oz - cz;
  const a = dx * dx + dz * dz;
  const c = fx * fx + fz * fz - radius * radius;
  let tC0 = 0;
  let tC1 = 1;
  if (a < 1e-8) {
    if (c > 0) return null;
  } else {
    const bHalf = fx * dx + fz * dz;
    const disc = bHalf * bHalf - a * c;
    if (disc < 0) return null;
    const sqrtD = Math.sqrt(disc);
    tC0 = (-bHalf - sqrtD) / a;
    tC1 = (-bHalf + sqrtD) / a;
  }

  const tMin = Math.max(0, tY0, tC0);
  const tMax = Math.min(1, tY1, tC1);
  if (tMin > tMax) return null;

  if (tMin === 0) {
    const distXZ = Math.hypot(fx, fz);
    const dSide = Math.max(0, radius - distXZ);
    const dBot = Math.max(0, oy - minY);
    const dTop = Math.max(0, maxY - oy);
    let nx = 0;
    let ny = 0;
    let nz = 0;
    if (dSide <= dBot && dSide <= dTop) {
      if (distXZ > 1e-5) {
        nx = fx / distXZ;
        nz = fz / distXZ;
      } else {
        nx = 1;
      }
    } else if (dTop < dBot) {
      ny = 1;
    } else {
      ny = -1;
    }
    if (dx * nx + dy * ny + dz * nz >= -1e-4) {
      return null;
    }
    return { t: 0, nx, ny, nz };
  }

  if (tMin === tY0 && tY0 > tC0) {
    return { t: tMin, nx: 0, ny: nySign, nz: 0 };
  }

  const hx = fx + dx * tMin;
  const hz = fz + dz * tMin;
  const hLen = Math.hypot(hx, hz) || 1;
  return { t: tMin, nx: hx / hLen, ny: 0, nz: hz / hLen };
}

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
  private readonly ragSphereTmp = { t: 1, nx: 0, ny: 1, nz: 0 };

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

  /**
   * Sweeps a sphere of `radius` along segment [from -> to] against world box colliders
   * and swinging doors, returning the earliest wall/obstacle/door contact and outward normal.
   */
  public sweepKickObstacle(
    world: PhysicsWorldData,
    from: THREE.Vector3,
    to: THREE.Vector3,
    radius: number,
    floorIgnoreY: number,
    out: KickObstacleHit
  ): KickObstacleHit {
    out.hit = false;
    out.t = 1;
    out.pointX = to.x;
    out.pointY = to.y;
    out.pointZ = to.z;
    out.normalX = 0;
    out.normalY = 1;
    out.normalZ = 0;
    out.surface = 'concrete';
    out.door = undefined;
    out.doorProj = undefined;
    out.doorNormSign = undefined;

    const dx = to.x - from.x;
    const dy = to.y - from.y;
    const dz = to.z - from.z;
    if (dx * dx + dy * dy + dz * dz < 1e-8) {
      return out;
    }

    let bestT = 1.0001;

    for (const box of world.colliders) {
      // Skip ground-level support slabs beneath kickable obstacle height
      if (box.maxY <= floorIgnoreY + 0.12) continue;

      const hit = testExpandedAabb(
        from.x,
        from.y,
        from.z,
        dx,
        dy,
        dz,
        box.minX - radius,
        box.maxX + radius,
        box.minY - radius,
        box.maxY + radius,
        box.minZ - radius,
        box.maxZ + radius
      );
      if (!hit || hit.t >= bestT) continue;
      // Ignore grazing top-down ground-step contact if box is low
      if (hit.ny > 0.65 && box.maxY <= floorIgnoreY + 0.18) continue;

      bestT = hit.t;
      out.hit = true;
      out.t = hit.t;
      out.pointX = from.x + dx * hit.t;
      out.pointY = from.y + dy * hit.t;
      out.pointZ = from.z + dz * hit.t;
      out.normalX = hit.nx;
      out.normalY = hit.ny;
      out.normalZ = hit.nz;
      out.surface = box.surface;
      out.door = undefined;
      out.doorProj = undefined;
      out.doorNormSign = undefined;
    }

    for (const door of world.doors) {
      const c = Math.cos(door.angle);
      const s = Math.sin(door.angle);
      const leafX = door.closedDirX * c + door.closedDirZ * s;
      const leafZ = -door.closedDirX * s + door.closedDirZ * c;
      const normX = leafZ;
      const normZ = -leafX;

      const relFromX = from.x - door.hingeX;
      const relFromZ = from.z - door.hingeZ;
      const ox = relFromX * leafX + relFromZ * leafZ;
      const oy = from.y;
      const oz = relFromX * normX + relFromZ * normZ;

      const vx = dx * leafX + dz * leafZ;
      const vy = dy;
      const vz = dx * normX + dz * normZ;

      const halfThick = door.thickness * 0.5;
      const hit = testExpandedAabb(
        ox,
        oy,
        oz,
        vx,
        vy,
        vz,
        0 - radius,
        door.width + radius,
        door.baseY - radius,
        door.baseY + door.height + radius,
        -halfThick - radius,
        halfThick + radius
      );
      if (!hit || hit.t >= bestT) continue;

      bestT = hit.t;
      out.hit = true;
      out.t = hit.t;
      out.pointX = from.x + dx * hit.t;
      out.pointY = from.y + dy * hit.t;
      out.pointZ = from.z + dz * hit.t;
      out.normalX = hit.nx * leafX + hit.nz * normX;
      out.normalY = hit.ny;
      out.normalZ = hit.nx * leafZ + hit.nz * normZ;
      out.surface = 'door';
      out.door = door;
      out.doorProj = THREE.MathUtils.clamp(ox + vx * hit.t, 0.05, door.width);
      out.doorNormSign = oz >= 0 ? 1 : -1;
    }

    return out;
  }

  /**
   * Continuous sphere-swept camera collision check against ALL world geometry:
   * base ground plane, walls/steps/crates/towers/palms/ladders (`colliders`),
   * swinging doors (`doors`), rotating sweeper arms (`sweepers`), and all dummies (`dummies`, including ragdolls).
   */
  public sweepCameraObstacle(
    world: PhysicsWorldData,
    from: THREE.Vector3,
    to: THREE.Vector3,
    radius: number,
    out: CameraObstacleHit
  ): CameraObstacleHit {
    out.hit = false;
    out.t = 1;
    out.pointX = to.x;
    out.pointY = to.y;
    out.pointZ = to.z;
    out.normalX = 0;
    out.normalY = 1;
    out.normalZ = 0;
    out.isGround = false;

    const dx = to.x - from.x;
    const dy = to.y - from.y;
    const dz = to.z - from.z;
    if (dx * dx + dy * dy + dz * dz < 1e-9) {
      return out;
    }

    let bestT = 1.0001;

    // 1. Base terrain floor plane (asphalt 0.022 / grass 0.0)
    if (dy < -1e-6) {
      const tEst = THREE.MathUtils.clamp((0.022 + radius - from.y) / dy, 0, 1);
      const baseFloor = this.getBaseFloorY(world, from.x + dx * tEst, from.z + dz * tEst);
      const tGround = Math.max(0, (baseFloor + radius - from.y) / dy);
      if (tGround < bestT) {
        bestT = tGround;
        out.hit = true;
        out.t = tGround;
        out.pointX = from.x + dx * tGround;
        out.pointY = from.y + dy * tGround;
        out.pointZ = from.z + dz * tGround;
        out.normalX = 0;
        out.normalY = 1;
        out.normalZ = 0;
        out.isGround = true;
      }
    }

    // 2. All static box colliders (walls, curbs, stairs, crates, tunnel, towers, ladders, palms, sweeper base)
    for (let i = 0; i < world.colliders.length; i++) {
      const box = world.colliders[i];
      const hit = testExpandedAabb(
        from.x,
        from.y,
        from.z,
        dx,
        dy,
        dz,
        box.minX - radius,
        box.maxX + radius,
        box.minY - radius,
        box.maxY + radius,
        box.minZ - radius,
        box.maxZ + radius
      );
      if (!hit || hit.t >= bestT) continue;

      bestT = hit.t;
      out.hit = true;
      out.t = hit.t;
      out.pointX = from.x + dx * hit.t;
      out.pointY = from.y + dy * hit.t;
      out.pointZ = from.z + dz * hit.t;
      out.normalX = hit.nx;
      out.normalY = hit.ny;
      out.normalZ = hit.nz;
      out.isGround = hit.ny > 0.7 && from.y >= box.maxY;
    }

    // 3. All swinging doors (oriented slabs at live door.angle)
    for (let i = 0; i < world.doors.length; i++) {
      const door = world.doors[i];
      const c = Math.cos(door.angle);
      const s = Math.sin(door.angle);
      const leafX = door.closedDirX * c + door.closedDirZ * s;
      const leafZ = -door.closedDirX * s + door.closedDirZ * c;
      const normX = leafZ;
      const normZ = -leafX;

      const relFromX = from.x - door.hingeX;
      const relFromZ = from.z - door.hingeZ;
      const ox = relFromX * leafX + relFromZ * leafZ;
      const oy = from.y;
      const oz = relFromX * normX + relFromZ * normZ;

      const vx = dx * leafX + dz * leafZ;
      const vy = dy;
      const vz = dx * normX + dz * normZ;

      const halfThick = door.thickness * 0.5;
      const hit = testExpandedAabb(
        ox,
        oy,
        oz,
        vx,
        vy,
        vz,
        0 - radius,
        door.width + radius,
        door.baseY - radius,
        door.baseY + door.height + radius,
        -halfThick - radius,
        halfThick + radius
      );
      if (!hit || hit.t >= bestT) continue;

      bestT = hit.t;
      out.hit = true;
      out.t = hit.t;
      out.pointX = from.x + dx * hit.t;
      out.pointY = from.y + dy * hit.t;
      out.pointZ = from.z + dz * hit.t;
      out.normalX = hit.nx * leafX + hit.nz * normX;
      out.normalY = hit.ny;
      out.normalZ = hit.nx * leafZ + hit.nz * normZ;
      out.isGround = false;
    }

    // 4. All rotating sweeper machines (bumper bar + rotor + counterweight)
    if (world.sweepers) {
      for (let i = 0; i < world.sweepers.length; i++) {
        const sw = world.sweepers[i];
        const armDirX = Math.cos(sw.angle);
        const armDirZ = -Math.sin(sw.angle);
        const armPerpX = Math.sin(sw.angle);
        const armPerpZ = Math.cos(sw.angle);

        const relFromX = from.x - sw.x;
        const relFromY = from.y - (sw.baseY + sw.armHeight);
        const relFromZ = from.z - sw.z;

        const ox = relFromX * armDirX + relFromZ * armDirZ;
        const oy = relFromY;
        const oz = relFromX * armPerpX + relFromZ * armPerpZ;

        const vx = dx * armDirX + dz * armDirZ;
        const vy = dy;
        const vz = dx * armPerpX + dz * armPerpZ;

        const armHalf = sw.armRadius + 0.02;
        const hitArm = testExpandedAabb(
          ox,
          oy,
          oz,
          vx,
          vy,
          vz,
          0 - radius,
          sw.armLength + radius,
          -armHalf - radius,
          armHalf + radius,
          -armHalf - radius,
          armHalf + radius
        );
        if (hitArm && hitArm.t < bestT) {
          bestT = hitArm.t;
          out.hit = true;
          out.t = hitArm.t;
          out.pointX = from.x + dx * hitArm.t;
          out.pointY = from.y + dy * hitArm.t;
          out.pointZ = from.z + dz * hitArm.t;
          out.normalX = hitArm.nx * armDirX + hitArm.nz * armPerpX;
          out.normalY = hitArm.ny;
          out.normalZ = hitArm.nx * armDirZ + hitArm.nz * armPerpZ;
          out.isGround = false;
        }

        const cwHalfZ = Math.max(0.15, sw.postRadius + 0.05);
        const hitCounter = testExpandedAabb(
          ox,
          oy,
          oz,
          vx,
          vy,
          vz,
          -(sw.postRadius + 0.48) - radius,
          sw.postRadius + 0.05 + radius,
          -0.13 - radius,
          0.13 + radius,
          -cwHalfZ - radius,
          cwHalfZ + radius
        );
        if (hitCounter && hitCounter.t < bestT) {
          bestT = hitCounter.t;
          out.hit = true;
          out.t = hitCounter.t;
          out.pointX = from.x + dx * hitCounter.t;
          out.pointY = from.y + dy * hitCounter.t;
          out.pointZ = from.z + dz * hitCounter.t;
          out.normalX = hitCounter.nx * armDirX + hitCounter.nz * armPerpX;
          out.normalY = hitCounter.ny;
          out.normalZ = hitCounter.nx * armDirZ + hitCounter.nz * armPerpZ;
          out.isGround = false;
        }
      }
    }

    // 5. All dummies (standing cylinders and 11-segment articulated ragdolls)
    for (let i = 0; i < world.dummies.length; i++) {
      const dummy = world.dummies[i];
      const rag = dummy.getActiveRagdoll?.();
      if (rag && rag.mode !== 'CALM') {
        if (
          rag.sweepSphereAgainstBodies(
            from.x,
            from.y,
            from.z,
            dx,
            dy,
            dz,
            radius,
            bestT,
            this.ragSphereTmp
          )
        ) {
          bestT = this.ragSphereTmp.t;
          out.hit = true;
          out.t = this.ragSphereTmp.t;
          out.pointX = from.x + dx * this.ragSphereTmp.t;
          out.pointY = from.y + dy * this.ragSphereTmp.t;
          out.pointZ = from.z + dz * this.ragSphereTmp.t;
          out.normalX = this.ragSphereTmp.nx;
          out.normalY = this.ragSphereTmp.ny;
          out.normalZ = this.ragSphereTmp.nz;
          out.isGround = false;
        }
        continue;
      }

      if (dummy.health <= 0) continue;
      const hitCyl = testExpandedVerticalCylinder(
        from.x,
        from.y,
        from.z,
        dx,
        dy,
        dz,
        dummy.x,
        dummy.z,
        dummy.baseY - radius * 0.4,
        dummy.baseY + dummy.height + radius,
        dummy.radius + radius
      );
      if (hitCyl && hitCyl.t < bestT) {
        bestT = hitCyl.t;
        out.hit = true;
        out.t = hitCyl.t;
        out.pointX = from.x + dx * hitCyl.t;
        out.pointY = from.y + dy * hitCyl.t;
        out.pointZ = from.z + dz * hitCyl.t;
        out.normalX = hitCyl.nx;
        out.normalY = hitCyl.ny;
        out.normalZ = hitCyl.nz;
        out.isGround = false;
      }
    }

    return out;
  }
}
