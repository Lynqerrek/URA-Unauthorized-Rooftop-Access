import * as THREE from 'three';
import {
  FightingDummy,
  LadderVolume,
  SurfaceType,
  SwingingDoor,
  WorldBoxCollider,
  WorldSweeper,
} from './types';

export const PHYSICS_CONSTANTS = {
  PLAYER_RADIUS: 0.26,
  SUPPORT_RADIUS: 0.14,
  STAND_HEIGHT: 1.8,
  CROUCH_HEIGHT: 0.95,
  STEP_UP_MAX_GROUNDED: 0.30,
  STEP_DOWN_MAX_GROUNDED: 0.34,
  STEP_UP_MAX_AIR: 0.02,
  FALL_SAFE_SPEED: 10.5,
  // Exact gta-reversed physics constants (CTimer::GetTimeStep() = dt * 50.0f)
  GRAVITY: 20.0, // CPhysical::ApplyGravity: 0.008f * 50 * 50 = 20.0 m/s^2
  TERMINAL_FALL_SPEED: -55.0,
  JUMP_FORCE_BASE: (8.5 / 70.0) * 50.0, // CTaskSimpleJump::Launch: 8.5f / m_fMass(70) * 50 = 6.0714 m/s
  MOVE_BLEND_RAMP_RATE: 0.07 * 50.0, // CTaskSimplePlayerOnFoot: CTimer::GetTimeStep() * 0.07f = 3.5 / sec
  PLAYER_SPRINT_THRESHOLD: 5.0, // PLAYER_SPRINT_SET[SPRINT_GROUND]
} as const;

export interface PhysicsWorldData {
  colliders: WorldBoxCollider[];
  doors: SwingingDoor[];
  dummies: FightingDummy[];
  ladders?: LadderVolume[];
  sweepers?: WorldSweeper[];
  getBaseSurfaceAt: (x: number, z: number) => SurfaceType;
}

export interface SweeperHitResult {
  dirX: number;
  dirZ: number;
  velX: number;
  velY: number;
  velZ: number;
  contactX: number;
  contactY: number;
  contactZ: number;
  strength: number;
}

export interface WallBlockInfo {
  blockedHeadOn: boolean;
  hasContact: boolean;
  nx: number;
  nz: number;
  maxBoxY: number;
  minBoxY: number;
}

export interface WallCollisionHit {
  hit: boolean;
  nx: number;
  nz: number;
  inwardSpeed: number;
  dirDot: number;
  maxBoxY: number;
  minBoxY: number;
}

export interface DoorCollisionOptions {
  allowPush?: boolean;
  allowHandPush?: boolean;
  allowBarge?: boolean;
  grounded: boolean;
  activeLadder: boolean;
  climbActive: boolean;
  ragdollActive: boolean;
  wallSlamActive: boolean;
  crouching: boolean;
  doorBargeCooldown: number;
  sprintMeter: number;
}

export interface DoorBargeEvent {
  side: 1 | -1;
  strength: number;
  contactX: number;
  contactY: number;
  contactZ: number;
  nextSprintMeter: number;
}

export interface HorizontalVelocityParams {
  grounded: boolean;
  blockedAgainstWall: boolean;
  hasMoveInput: boolean;
  skidActive: boolean;
  desiredDirX: number;
  desiredDirZ: number;
  targetSpeed: number;
  currentHorizSpeed: number;
  punchLungeVelX: number;
  punchLungeVelZ: number;
}

export interface CharacterSweepParams {
  wasGrounded: boolean;
  crouching: boolean;
  jumpLaunchPending: boolean;
  currentRotation: number;
  activeLadder: boolean;
  climbActive: boolean;
  ragdollActive: boolean;
  wallSlamActive: boolean;
  doorBargeCooldown: number;
  sprintMeter: number;
  preImpactSprintMeter: number;
}

export interface CharacterSweepResult {
  wallSlamHit: { nx: number; nz: number; inwardSpeed: number } | null;
  doorBargeEvent: DoorBargeEvent | null;
  floor: { y: number; surface: SurfaceType };
  supported: boolean;
  prevVelY: number;
  preStepX: number;
  preStepY: number;
  preStepZ: number;
}

export function normalizeAngle(a: number): number {
  while (a > Math.PI) a -= Math.PI * 2;
  while (a < -Math.PI) a += Math.PI * 2;
  return a;
}

export function shortestAngleDiff(from: number, to: number): number {
  return normalizeAngle(to - from);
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
 * Unified World & Character Physics Engine.
 * Handles AABB/capsule collision resolution, floor/ceiling sweeps, step-up/step-down,
 * swinging door rigid dynamics, training dummy spring dynamics, and wall/obstacle queries.
 */
export class PhysicsEngine {
  public readonly world: PhysicsWorldData;

  private readonly wallBlockOut: WallBlockInfo = {
    blockedHeadOn: false,
    hasContact: false,
    nx: 0,
    nz: 0,
    maxBoxY: 0,
    minBoxY: 0,
  };

  private readonly wallCollisionHit: WallCollisionHit = {
    hit: false,
    nx: 0,
    nz: 0,
    inwardSpeed: 0,
    dirDot: 0,
    maxBoxY: 0,
    minBoxY: 0,
  };

  private worldTime = 0;
  private readonly dummyBumpNextTime = new WeakMap<FightingDummy, number>();
  private readonly dummySweeperNextTime = new WeakMap<FightingDummy, number>();

  constructor(world: PhysicsWorldData) {
    this.world = world;
  }

  public getBaseFloorY(x: number, z: number): number {
    return this.world.getBaseSurfaceAt(x, z) === 'asphalt' ? 0.022 : 0.0;
  }

  public circleOverlapsBox(x: number, z: number, r: number, box: WorldBoxCollider): boolean {
    const cx = THREE.MathUtils.clamp(x, box.minX, box.maxX);
    const cz = THREE.MathUtils.clamp(z, box.minZ, box.maxZ);
    const dx = x - cx;
    const dz = z - cz;
    return dx * dx + dz * dz <= r * r;
  }

  public getFloorHeightUnder(
    x: number,
    z: number,
    currentY: number,
    stepAllowance: number
  ): { y: number; surface: SurfaceType } {
    let maxFloor = 0.0;
    let surface: SurfaceType = this.world.getBaseSurfaceAt(x, z);
    if (surface === 'asphalt') maxFloor = 0.022;

    for (const box of this.world.colliders) {
      if (this.circleOverlapsBox(x, z, PHYSICS_CONSTANTS.SUPPORT_RADIUS, box)) {
        if (box.maxY <= currentY + stepAllowance + 0.02 && box.maxY > maxFloor) {
          maxFloor = box.maxY;
          surface = box.surface;
        }
      }
    }
    for (const dummy of this.world.dummies) {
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

  public sampleSurfaceAtFoot = (x: number, z: number, refY: number): number => {
    return sampleWorldGroundHeight(
      this.world.colliders,
      this.world.getBaseSurfaceAt,
      x,
      z,
      refY
    );
  };

  public hasOverheadClearance(x: number, y: number, z: number, targetHeight: number): boolean {
    const r = PHYSICS_CONSTANTS.PLAYER_RADIUS * 0.86;
    for (const box of this.world.colliders) {
      if (this.circleOverlapsBox(x, z, r, box)) {
        if (box.minY >= y + 0.32 && box.minY < y + targetHeight) {
          return false;
        }
      }
    }
    return true;
  }

  public isPointBlockedByCollider(x: number, y: number, z: number, pad = 0.18): boolean {
    for (const box of this.world.colliders) {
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

  public resolveCeilingCollisions(pos: THREE.Vector3, vel: THREE.Vector3, height: number): void {
    if (vel.y <= 0) return;
    const r = PHYSICS_CONSTANTS.PLAYER_RADIUS * 0.86;
    for (const box of this.world.colliders) {
      if (this.circleOverlapsBox(pos.x, pos.z, r, box)) {
        if (box.minY >= pos.y + 0.32 && pos.y + height > box.minY && pos.y < box.minY) {
          pos.y = box.minY - height;
          vel.y = 0;
        }
      }
    }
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
    const radius = PHYSICS_CONSTANTS.PLAYER_RADIUS;
    const rSq = radius * radius;

    for (let pass = 0; pass < 3; pass++) {
      for (const box of this.world.colliders) {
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

  public stepDoors(dt: number): void {
    for (const door of this.world.doors) {
      const kSpring = 4.6;
      const cDamp = 3.1;
      const angAcc = -kSpring * door.angle - cDamp * door.angularVel;
      door.angularVel += angAcc * dt;
      door.angle += door.angularVel * dt;
      if (door.angle < door.minAngle) {
        door.angle = door.minAngle;
        if (door.angularVel < 0) {
          const bounce = Math.abs(door.angularVel) > 5.0 ? -0.32 : -0.15;
          door.angularVel *= bounce;
        }
      } else if (door.angle > door.maxAngle) {
        door.angle = door.maxAngle;
        if (door.angularVel > 0) {
          const bounce = Math.abs(door.angularVel) > 5.0 ? -0.32 : -0.15;
          door.angularVel *= bounce;
        }
      }
      if (Math.abs(door.angle) < 0.0015 && Math.abs(door.angularVel) < 0.01) {
        door.angle = 0;
        door.angularVel = 0;
      }

      // Prevent swinging door from passing through living dummies and shove human dummies on fast swing
      for (const dummy of this.world.dummies) {
        const rag = dummy.getActiveRagdoll?.();
        if (rag && rag.mode !== 'CALM') continue;
        if (dummy.health <= 0) continue;
        if (dummy.baseY + dummy.height <= door.baseY || dummy.baseY >= door.baseY + door.height) {
          continue;
        }
        const c = Math.cos(door.angle);
        const s = Math.sin(door.angle);
        const leafX = door.closedDirX * c + door.closedDirZ * s;
        const leafZ = -door.closedDirX * s + door.closedDirZ * c;
        const normX = leafZ;
        const normZ = -leafX;

        const relX = dummy.x - door.hingeX;
        const relZ = dummy.z - door.hingeZ;
        const r = THREE.MathUtils.clamp(relX * leafX + relZ * leafZ, 0, door.width);
        const cx = door.hingeX + leafX * r;
        const cz = door.hingeZ + leafZ * r;
        const dx = dummy.x - cx;
        const dz = dummy.z - cz;
        const dist = Math.hypot(dx, dz);
        const minDist = dummy.radius + door.thickness * 0.5;

        if (dist < minDist) {
          const sideSign = relX * normX + relZ * normZ >= 0 ? 1 : -1;
          const nx = dist > 1e-5 ? dx / dist : normX * sideSign;
          const nz = dist > 1e-5 ? dz / dist : normZ * sideSign;
          const pen = minDist - dist;
          const doorDirSign = normX * nx + normZ * nz;
          const doorVelTowardDummy = door.angularVel * r * doorDirSign;

          if (dummy.kind !== 'human') {
            // Fixed training post: deflect door back cleanly
            if (r > 0.14 && Math.abs(doorDirSign) > 0.2) {
              const leverage = Math.max(0.28, r);
              const backSign = doorDirSign >= 0 ? -1 : 1;
              door.angle = THREE.MathUtils.clamp(
                door.angle + (backSign * pen) / leverage,
                door.minAngle,
                door.maxAngle
              );
              if (doorVelTowardDummy > 0) {
                door.angularVel *= -0.25;
              }
            }
          } else if (doorVelTowardDummy > 0.75 && dummy.applyHitImpulse) {
            const shove = THREE.MathUtils.clamp(doorVelTowardDummy * 1.15, 1.4, 5.2);
            dummy.applyHitImpulse(nx * shove, nz * shove, shove, false, 0.2, undefined, 'CHEST');
            door.angularVel *= 0.55;
          } else if (doorVelTowardDummy > 0.05 && r > 0.16 && Math.abs(doorDirSign) > 0.25) {
            const leverage = Math.max(0.32, r);
            const backSign = doorDirSign >= 0 ? -1 : 1;
            door.angle = THREE.MathUtils.clamp(
              door.angle + (backSign * pen * 0.35) / leverage,
              door.minAngle,
              door.maxAngle
            );
            door.angularVel *= 0.72;
          }
        }
      }

      door.pivot.rotation.y = door.angle;
    }
  }

  public stepDummies(dt: number): void {
    for (const dummy of this.world.dummies) {
      if (dummy.stepArticulation) {
        dummy.stepArticulation(dt);
        continue;
      }
      const kSpring = 88.0;
      const cDamp = 9.2;
      dummy.tiltVelX += (-kSpring * dummy.tiltX - cDamp * dummy.tiltVelX) * dt;
      dummy.tiltVelZ += (-kSpring * dummy.tiltZ - cDamp * dummy.tiltVelZ) * dt;
      dummy.tiltX = THREE.MathUtils.clamp(dummy.tiltX + dummy.tiltVelX * dt, -0.45, 0.45);
      dummy.tiltZ = THREE.MathUtils.clamp(dummy.tiltZ + dummy.tiltVelZ * dt, -0.45, 0.45);
      if (
        Math.abs(dummy.tiltX) < 0.0005 &&
        Math.abs(dummy.tiltZ) < 0.0005 &&
        Math.abs(dummy.tiltVelX) < 0.002 &&
        Math.abs(dummy.tiltVelZ) < 0.002
      ) {
        dummy.tiltX = 0;
        dummy.tiltZ = 0;
        dummy.tiltVelX = 0;
        dummy.tiltVelZ = 0;
      }
      dummy.bodyPivot.rotation.set(dummy.tiltZ, 0, -dummy.tiltX);
    }
  }

  public stepSweepers(dt: number): void {
    const sweepers = this.world.sweepers;
    if (!sweepers || sweepers.length === 0) return;

    for (const sw of sweepers) {
      sw.angle += sw.angularSpeed * dt;
      if (sw.angle > Math.PI * 2) sw.angle -= Math.PI * 2;
      else if (sw.angle < -Math.PI * 2) sw.angle += Math.PI * 2;
      sw.pivot.rotation.y = sw.angle;
      if (sw.cooldown > 0) {
        sw.cooldown = Math.max(0, sw.cooldown - dt);
      }

      // Check spinning sweeper arm against articulated dummies (such as Standing Ragdoll)
      const armDirX = Math.cos(sw.angle);
      const armDirZ = -Math.sin(sw.angle);
      const armY = sw.baseY + sw.armHeight;

      for (const dummy of this.world.dummies) {
        const rag = dummy.getActiveRagdoll?.();
        if (rag && rag.mode !== 'CALM') continue;
        if (dummy.health <= 0 || !dummy.applyHitImpulse) continue;
        if (dummy.baseY + dummy.height < armY - sw.armRadius || dummy.baseY > armY + sw.armRadius) {
          continue;
        }
        const relX = dummy.x - sw.x;
        const relZ = dummy.z - sw.z;
        const proj = THREE.MathUtils.clamp(relX * armDirX + relZ * armDirZ, sw.postRadius, sw.armLength);
        const cx = sw.x + armDirX * proj;
        const cz = sw.z + armDirZ * proj;
        const dist = Math.hypot(dummy.x - cx, dummy.z - cz);
        if (dist < dummy.radius + sw.armRadius) {
          const nextAllowed = this.dummySweeperNextTime.get(dummy) ?? 0;
          if (this.worldTime >= nextAllowed) {
            const tanSign = sw.angularSpeed >= 0 ? 1 : -1;
            const tanX = -Math.sin(sw.angle) * tanSign;
            const tanZ = -Math.cos(sw.angle) * tanSign;
            const tipSpeed = Math.abs(sw.angularSpeed) * proj;
            const hitStrength = THREE.MathUtils.clamp(tipSpeed * 1.15, 2.2, 6.2);
            dummy.applyHitImpulse(tanX * hitStrength, tanZ * hitStrength, hitStrength, false, 0.8, undefined);
            this.dummySweeperNextTime.set(dummy, this.worldTime + 0.30);
          }
        }
      }
    }
  }

  public checkPlayerSweeperHit(
    pos: THREE.Vector3,
    vel: THREE.Vector3,
    height: number
  ): SweeperHitResult | null {
    const sweepers = this.world.sweepers;
    if (!sweepers || sweepers.length === 0) return null;

    for (const sw of sweepers) {
      if (sw.cooldown > 0) continue;
      const armY = sw.baseY + sw.armHeight;
      if (pos.y + height < armY - sw.armRadius || pos.y > armY + sw.armRadius) {
        continue;
      }

      const armDirX = Math.cos(sw.angle);
      const armDirZ = -Math.sin(sw.angle);
      const relX = pos.x - sw.x;
      const relZ = pos.z - sw.z;
      const proj = THREE.MathUtils.clamp(
        relX * armDirX + relZ * armDirZ,
        sw.postRadius * 0.85,
        sw.armLength
      );
      const cx = sw.x + armDirX * proj;
      const cz = sw.z + armDirZ * proj;
      const dx = pos.x - cx;
      const dz = pos.z - cz;
      const dist = Math.hypot(dx, dz);
      const hitDist = PHYSICS_CONSTANTS.PLAYER_RADIUS + sw.armRadius;

      if (dist < hitDist) {
        sw.cooldown = 0.85;
        const tanSign = sw.angularSpeed >= 0 ? 1 : -1;
        const tanX = -Math.sin(sw.angle) * tanSign;
        const tanZ = -Math.cos(sw.angle) * tanSign;
        const outLen = Math.hypot(dx, dz);
        const outX = outLen > 1e-4 ? dx / outLen : tanX;
        const outZ = outLen > 1e-4 ? dz / outLen : tanZ;

        const dirX = tanX * 0.82 + outX * 0.18;
        const dirZ = tanZ * 0.82 + outZ * 0.18;
        const dLen = Math.hypot(dirX, dirZ) || 1;
        const nx = dirX / dLen;
        const nz = dirZ / dLen;

        const armSpeed = Math.abs(sw.angularSpeed) * proj;
        const launchHoriz = THREE.MathUtils.clamp(armSpeed * 0.88, 2.2, 5.2);

        // Nudge slightly out of bar cylinder before entering ragdoll
        const push = hitDist - dist + 0.04;
        pos.x += outX * push;
        pos.z += outZ * push;

        return {
          dirX: nx,
          dirZ: nz,
          velX: nx * launchHoriz + vel.x * 0.2,
          velY: THREE.MathUtils.clamp(armSpeed * 0.24, 0.75, 1.8),
          velZ: nz * launchHoriz + vel.z * 0.2,
          contactX: cx,
          contactY: armY,
          contactZ: cz,
          strength: THREE.MathUtils.clamp(armSpeed / 4.2, 0.6, 1.35),
        };
      }
    }
    return null;
  }

  public resolveDummyPairCollisions(): void {
    const dummies = this.world.dummies;
    for (let i = 0; i < dummies.length; i++) {
      const a = dummies[i];
      const ragA = a.getActiveRagdoll?.() ?? null;
      const activeA = Boolean(ragA && ragA.mode !== 'CALM');

      for (let j = i + 1; j < dummies.length; j++) {
        const b = dummies[j];
        const ragB = b.getActiveRagdoll?.() ?? null;
        const activeB = Boolean(ragB && ragB.mode !== 'CALM');

        if (activeA && activeB) {
          // Handled via 11-segment rigid-body collisions in RagdollEngine.resolveAllInterRagdollCollisions()
          continue;
        }

        if (activeA && !activeB && ragA) {
          if (b.health <= 0) continue;
          ragA.resolveCylinderObstacle(b.x, b.z, b.radius, b.baseY, b.baseY + b.height);
          continue;
        }

        if (!activeA && activeB && ragB) {
          if (a.health <= 0) continue;
          ragB.resolveCylinderObstacle(a.x, a.z, a.radius, a.baseY, a.baseY + a.height);
          continue;
        }

        // Neither is an active ragdoll: procedural/post dummy horizontal separation
        if (a.health <= 0 || b.health <= 0) continue;
        if (a.baseY + a.height <= b.baseY || a.baseY >= b.baseY + b.height) continue;

        const dx = b.x - a.x;
        const dz = b.z - a.z;
        const dist = Math.hypot(dx, dz);
        const minDist = a.radius + b.radius;
        if (dist < minDist) {
          const nx = dist > 1e-5 ? dx / dist : 1;
          const nz = dist > 1e-5 ? dz / dist : 0;
          const pen = minDist - dist;
          const nudgeA = a.kind === 'human' && a.applyExternalNudge ? a.applyExternalNudge : null;
          const nudgeB = b.kind === 'human' && b.applyExternalNudge ? b.applyExternalNudge : null;
          if (nudgeA && nudgeB) {
            nudgeA(-nx * pen * 0.5, -nz * pen * 0.5);
            nudgeB(nx * pen * 0.5, nz * pen * 0.5);
          } else if (nudgeA) {
            nudgeA(-nx * pen, -nz * pen);
          } else if (nudgeB) {
            nudgeB(nx * pen, nz * pen);
          }
        }
      }
    }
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
    for (const dummy of this.world.dummies) {
      const rag = dummy.getActiveRagdoll?.();
      if (rag && (rag.mode === 'LIMP' || rag.mode === 'GET_UP')) {
        rag.resolveStandingPlayerPush(pos, vel, PHYSICS_CONSTANTS.PLAYER_RADIUS, height, dt);
        continue;
      }
      if (dummy.health <= 0) continue;
      if (pos.y + height <= dummy.baseY || pos.y >= dummy.baseY + dummy.height) {
        continue;
      }
      const dx = pos.x - dummy.x;
      const dz = pos.z - dummy.z;
      const dist = Math.hypot(dx, dz);
      const minDist = PHYSICS_CONSTANTS.PLAYER_RADIUS + dummy.radius;
      if (dist < minDist) {
        const nx = dist > 1e-5 ? dx / dist : Math.sin(currentRotation);
        const nz = dist > 1e-5 ? dz / dist : Math.cos(currentRotation);
        const pen = minDist - dist;
        pos.x += nx * pen;
        pos.z += nz * pen;

        const dot = vel.x * nx + vel.z * nz;
        if (dot < -0.05) {
          const nextAllowed = this.dummyBumpNextTime.get(dummy) ?? 0;
          if (this.worldTime >= nextAllowed) {
            const isSprintBump = -dot > 3.9;
            const bump = isSprintBump
              ? THREE.MathUtils.clamp(-dot * 0.88, 3.0, 4.9)
              : THREE.MathUtils.clamp(-dot * 0.62 + pen * 9.0, 0.75, 2.15);
            const tangDot = vel.x * -nz + vel.z * nx;
            const rawImpX = -nx * bump + -nz * tangDot * 0.45;
            const rawImpZ = -nz * bump + nx * tangDot * 0.45;
            const rawLen = Math.hypot(rawImpX, rawImpZ) || 1;
            const impX = (rawImpX / rawLen) * bump;
            const impZ = (rawImpZ / rawLen) * bump;

            if (dummy.applyHitImpulse) {
              const strengthScale = dummy.kind === 'human' ? 1.0 : 0.65;
              dummy.applyHitImpulse(impX, impZ, bump * strengthScale, false, 0, undefined);
            } else {
              dummy.tiltVelX += impX;
              dummy.tiltVelZ += impZ;
            }
            this.dummyBumpNextTime.set(dummy, this.worldTime + (isSprintBump ? 0.32 : 0.30));
          }
          vel.x -= dot * nx;
          vel.z -= dot * nz;
        }
      }
    }
  }

  public resolveDoorCollisions(
    pos: THREE.Vector3,
    vel: THREE.Vector3,
    currentRotation: number,
    height: number,
    opts: DoorCollisionOptions
  ): DoorBargeEvent | null {
    const allowPush = opts.allowPush ?? true;
    const allowHandPush = opts.allowHandPush ?? false;
    const allowBarge = opts.allowBarge ?? false;

    const fwdX = Math.sin(currentRotation);
    const fwdZ = Math.cos(currentRotation);
    const canInteract =
      allowPush &&
      allowHandPush &&
      opts.grounded &&
      !opts.activeLadder &&
      !opts.climbActive &&
      !opts.ragdollActive &&
      !opts.wallSlamActive;
    const canBarge =
      canInteract &&
      allowBarge &&
      !opts.crouching &&
      opts.doorBargeCooldown <= 0;
    const canHandPush =
      canInteract &&
      !allowBarge &&
      opts.doorBargeCooldown <= 0;

    let bargeEvent: DoorBargeEvent | null = null;

    for (const door of this.world.doors) {
      if (pos.y + height <= door.baseY || pos.y >= door.baseY + door.height) {
        continue;
      }

      let c = Math.cos(door.angle);
      let s = Math.sin(door.angle);
      let leafX = door.closedDirX * c + door.closedDirZ * s;
      let leafZ = -door.closedDirX * s + door.closedDirZ * c;
      let normX = leafZ;
      let normZ = -leafX;

      let relX = pos.x - door.hingeX;
      let relZ = pos.z - door.hingeZ;
      let proj = relX * leafX + relZ * leafZ;

      // 0. High-speed shoulder barge when sprintMeter > 5.0
      if (canBarge && !bargeEvent && proj >= 0.12 && proj <= door.width + 0.08) {
        const perp = relX * normX + relZ * normZ;
        const sideSign = perp >= 0 ? 1 : -1;
        const absPerp = Math.abs(perp);
        const bargeMinDist = PHYSICS_CONSTANTS.PLAYER_RADIUS + door.thickness * 0.5 + 0.09;
        const faceDot = -(fwdX * normX * sideSign + fwdZ * normZ * sideSign);
        const inwardSpeed = -(vel.x * normX * sideSign + vel.z * normZ * sideSign);
        const pushAlongNorm = -sideSign;
        const rContact = THREE.MathUtils.clamp(proj, 0.26, door.width - 0.06);
        const doorAwaySpeed = door.angularVel * pushAlongNorm * rContact;
        const hasRoomToSwing =
          pushAlongNorm > 0
            ? door.angle < door.maxAngle - 0.08
            : door.angle > door.minAngle + 0.08;

        if (
          faceDot > 0.20 &&
          absPerp < bargeMinDist &&
          inwardSpeed >= 2.2 &&
          hasRoomToSwing &&
          inwardSpeed > doorAwaySpeed + 0.8
        ) {
          const bargeStrength = THREE.MathUtils.clamp(
            (inwardSpeed - 2.2) / 3.6 +
              Math.max(0, opts.sprintMeter - PHYSICS_CONSTANTS.PLAYER_SPRINT_THRESHOLD) * 0.08,
            0.72,
            1.38
          );
          const leverage = Math.max(0.38, rContact);
          const pen = Math.max(0.04, bargeMinDist - absPerp);
          const swingStep = (pushAlongNorm * pen * 1.45) / leverage;
          door.angle = THREE.MathUtils.clamp(door.angle + swingStep, door.minAngle, door.maxAngle);
          door.pivot.rotation.y = door.angle;

          const bargeAngVel =
            (pushAlongNorm * Math.max(inwardSpeed * 2.4, 9.5) * (0.85 + bargeStrength * 0.25)) /
            leverage;
          if (pushAlongNorm > 0) {
            door.angularVel = Math.max(door.angularVel, bargeAngVel);
          } else {
            door.angularVel = Math.min(door.angularVel, bargeAngVel);
          }

          const slowAmount = inwardSpeed * 0.58;
          vel.x += normX * sideSign * slowAmount;
          vel.z += normZ * sideSign * slowAmount;
          const nextSprintMeter = Math.max(0, opts.sprintMeter - 4.2);

          const leftX = Math.cos(currentRotation);
          const leftZ = -Math.sin(currentRotation);
          const contactX = door.hingeX + leafX * rContact + normX * sideSign * (door.thickness * 0.5);
          const contactZ = door.hingeZ + leafZ * rContact + normZ * sideSign * (door.thickness * 0.5);
          const lat = (contactX - pos.x) * leftX + (contactZ - pos.z) * leftZ;

          bargeEvent = {
            side: lat > 0.04 ? 1 : -1,
            strength: bargeStrength,
            contactX,
            contactY: pos.y + 1.08,
            contactZ,
            nextSprintMeter,
          };

          c = Math.cos(door.angle);
          s = Math.sin(door.angle);
          leafX = door.closedDirX * c + door.closedDirZ * s;
          leafZ = -door.closedDirX * s + door.closedDirZ * c;
          normX = leafZ;
          normZ = -leafX;
          relX = pos.x - door.hingeX;
          relZ = pos.z - door.hingeZ;
          proj = relX * leafX + relZ * leafZ;
        }
      }

      // 1. Hand-first door push at arm's reach ahead of the torso
      if (canHandPush && proj >= 0.14 && proj <= door.width + 0.08) {
        const perp = relX * normX + relZ * normZ;
        const sideSign = perp >= 0 ? 1 : -1;
        const absPerp = Math.abs(perp);
        const handMinDist = (opts.crouching ? 0.46 : 0.52) + door.thickness * 0.5;
        const faceDot = -(fwdX * normX * sideSign + fwdZ * normZ * sideSign);

        if (faceDot > 0.25 && absPerp < handMinDist && absPerp > 0.08) {
          const pen = Math.min(handMinDist - absPerp, 0.09);
          const pushAlongNorm = -sideSign;
          const rHand = THREE.MathUtils.clamp(
            proj * 0.55 + door.width * 0.72 * 0.45,
            0.34,
            door.width - 0.10
          );
          const leverage = Math.max(0.32, rHand);
          const prevAngle = door.angle;
          const swingStep = (pushAlongNorm * pen * 0.96) / leverage;
          const nextAngle = THREE.MathUtils.clamp(
            prevAngle + swingStep,
            door.minAngle,
            door.maxAngle
          );
          const actualStep = nextAngle - prevAngle;
          door.angle = nextAngle;
          door.pivot.rotation.y = door.angle;

          const inwardSpeed = -(vel.x * normX * sideSign + vel.z * normZ * sideSign);
          if (inwardSpeed > 0) {
            const targetAngVel = (pushAlongNorm * inwardSpeed * 1.18) / leverage;
            if (pushAlongNorm > 0) {
              door.angularVel = Math.max(door.angularVel, targetAngVel);
            } else {
              door.angularVel = Math.min(door.angularVel, targetAngVel);
            }
            if (Math.abs(actualStep) > 1e-5) {
              vel.x += normX * sideSign * inwardSpeed * 0.04;
              vel.z += normZ * sideSign * inwardSpeed * 0.04;
            }
          }

          c = Math.cos(door.angle);
          s = Math.sin(door.angle);
          leafX = door.closedDirX * c + door.closedDirZ * s;
          leafZ = -door.closedDirX * s + door.closedDirZ * c;
          normX = leafZ;
          normZ = -leafX;
          relX = pos.x - door.hingeX;
          relZ = pos.z - door.hingeZ;
          proj = relX * leafX + relZ * leafZ;
        }
      }

      // 2. Body capsule collision fallback (side/back bumps, ragdoll, or door at hinge stop)
      const minDist = PHYSICS_CONSTANTS.PLAYER_RADIUS + door.thickness * 0.5;
      const r = THREE.MathUtils.clamp(proj, 0, door.width);
      const closestX = door.hingeX + leafX * r;
      const closestZ = door.hingeZ + leafZ * r;
      const dx = pos.x - closestX;
      const dz = pos.z - closestZ;
      const dist = Math.hypot(dx, dz);

      if (dist < minDist) {
        const sideSign = relX * normX + relZ * normZ >= 0 ? 1 : -1;
        const nx = dist > 1e-5 ? dx / dist : normX * sideSign;
        const nz = dist > 1e-5 ? dz / dist : normZ * sideSign;
        const pen = minDist - dist;

        const pushAlongNorm = -(nx * normX + nz * normZ);
        const leverage = Math.max(0.28, r);
        if (allowPush && r > 0.12 && Math.abs(pushAlongNorm) > 0.2) {
          const prevAngle = door.angle;
          const swingStep = (pushAlongNorm * pen * 1.15) / leverage;
          const nextAngle = THREE.MathUtils.clamp(
            prevAngle + swingStep,
            door.minAngle,
            door.maxAngle
          );
          const actualStep = nextAngle - prevAngle;
          door.angle = nextAngle;
          door.pivot.rotation.y = door.angle;

          const inwardSpeed = -(vel.x * nx + vel.z * nz);
          if (inwardSpeed > 0) {
            const targetAngVel = (pushAlongNorm * inwardSpeed * 1.18) / leverage;
            if (pushAlongNorm > 0) {
              door.angularVel = Math.max(door.angularVel, targetAngVel);
            } else {
              door.angularVel = Math.min(door.angularVel, targetAngVel);
            }
            const resist = Math.abs(actualStep) > 1e-5 ? 0.12 : 1.0;
            vel.x += nx * inwardSpeed * resist;
            vel.z += nz * inwardSpeed * resist;
          }
        }

        const c2 = Math.cos(door.angle);
        const s2 = Math.sin(door.angle);
        const leafX2 = door.closedDirX * c2 + door.closedDirZ * s2;
        const leafZ2 = -door.closedDirX * s2 + door.closedDirZ * c2;
        const normX2 = leafZ2;
        const normZ2 = -leafX2;
        const relX2 = pos.x - door.hingeX;
        const relZ2 = pos.z - door.hingeZ;
        const r2 = THREE.MathUtils.clamp(relX2 * leafX2 + relZ2 * leafZ2, 0, door.width);
        const cx2 = door.hingeX + leafX2 * r2;
        const cz2 = door.hingeZ + leafZ2 * r2;
        const dx2 = pos.x - cx2;
        const dz2 = pos.z - cz2;
        const dist2 = Math.hypot(dx2, dz2);

        if (dist2 < minDist) {
          const sideSign2 = relX2 * normX2 + relZ2 * normZ2 >= 0 ? 1 : -1;
          const nx2 = dist2 > 1e-5 ? dx2 / dist2 : normX2 * sideSign2;
          const nz2 = dist2 > 1e-5 ? dz2 / dist2 : normZ2 * sideSign2;
          const remPen = minDist - dist2;
          pos.x += nx2 * remPen;
          pos.z += nz2 * remPen;

          const dot2 = vel.x * nx2 + vel.z * nz2;
          if (dot2 < 0) {
            vel.x -= dot2 * nx2;
            vel.z -= dot2 * nz2;
          }
        }
      }
    }

    return bargeEvent;
  }

  public getWallBlockInfo(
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

    for (const box of this.world.colliders) {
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

  public isJumpBlockedAhead(pos: THREE.Vector3, currentRotation: number): boolean {
    const fwdX = Math.sin(currentRotation);
    const fwdZ = Math.cos(currentRotation);
    const px = pos.x + fwdX * 0.42;
    const pz = pos.z + fwdZ * 0.42;
    const py = pos.y + 1.05;

    for (const box of this.world.colliders) {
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
      for (const other of this.world.colliders) {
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
    pos: THREE.Vector3,
    vel: THREE.Vector3,
    grounded: boolean,
    crouching: boolean,
    currentRotation: number,
    dt: number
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
    let floor = this.getFloorHeightUnder(pos.x, pos.z, pos.y, stepAllowance);
    let nextGrounded = grounded;

    for (let s = 0; s < subSteps; s++) {
      const preX = pos.x;
      const preY = pos.y;
      const preZ = pos.z;
      pos.x += vel.x * subDt;
      pos.z += vel.z * subDt;
      pos.y += vel.y * subDt;
      this.resolveCeilingCollisions(pos, vel, activeHeight);
      floor = this.getFloorHeightUnder(pos.x, pos.z, Math.max(preY, pos.y), stepAllowance);
      if (pos.y <= floor.y + 0.08 && vel.y <= 0.15) {
        pos.y = floor.y;
        vel.y = 0;
        nextGrounded = true;
      }
      this.resolveHorizontalCollisions(pos, vel, activeHeight, stepAllowance, 0, preX, preZ);
      this.resolveDoorCollisions(pos, vel, currentRotation, activeHeight, {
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
      this.resolveDummyCollisions(pos, vel, currentRotation, activeHeight, subDt);
    }

    floor = this.getFloorHeightUnder(pos.x, pos.z, pos.y, stepAllowance);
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
    pos: THREE.Vector3,
    vel: THREE.Vector3,
    params: CharacterSweepParams,
    dt: number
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

    let floor = this.getFloorHeightUnder(pos.x, pos.z, pos.y, stepAllowance);
    let landedInStep = false;
    this.wallCollisionHit.hit = false;
    this.wallCollisionHit.inwardSpeed = 0;

    let localDoorCooldown = params.doorBargeCooldown;
    let localSprintMeter = params.sprintMeter;
    let doorBargeEvent: DoorBargeEvent | null = null;

    for (let s = 0; s < subSteps; s++) {
      const preX = pos.x;
      const preY = pos.y;
      const preZ = pos.z;
      pos.x += vel.x * subDt;
      pos.z += vel.z * subDt;
      pos.y += vel.y * subDt;
      this.resolveCeilingCollisions(pos, vel, activeHeight);

      // Resolve vertical support BEFORE horizontal box push-out so landing never sinks below a deck/pad and ejects sideways
      const preHorizVelY = vel.y;
      let snappedInSubstep = false;
      floor = this.getFloorHeightUnder(pos.x, pos.z, Math.max(preY, pos.y), stepAllowance);
      if ((wasGrounded || vel.y <= 0) && pos.y <= floor.y + (wasGrounded ? 0.08 : 0.0)) {
        pos.y = floor.y;
        vel.y = 0;
        snappedInSubstep = true;
      }

      this.resolveHorizontalCollisions(pos, vel, activeHeight, stepAllowance, 0, preX, preZ);

      // If horizontal collision pushed a falling player off a wall/trunk edge into open air, restore downward fall speed
      if (snappedInSubstep) {
        const postHorizFloor = this.getFloorHeightUnder(pos.x, pos.z, pos.y, stepAllowance);
        if (pos.y <= postHorizFloor.y + (wasGrounded ? 0.08 : 0.03)) {
          landedInStep = true;
        } else {
          vel.y = preHorizVelY;
        }
      }

      const barge = this.resolveDoorCollisions(pos, vel, params.currentRotation, activeHeight, {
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
      });
      if (barge) {
        doorBargeEvent = barge;
        localDoorCooldown = 0.45;
        localSprintMeter = barge.nextSprintMeter;
      }
      this.resolveDummyCollisions(pos, vel, params.currentRotation, activeHeight, subDt);
    }

    if (
      wasGrounded &&
      !params.crouching &&
      params.preImpactSprintMeter > 5.0 &&
      this.wallCollisionHit.hit &&
      this.wallCollisionHit.inwardSpeed >= 2.75 &&
      this.wallCollisionHit.dirDot < -0.68 &&
      this.wallCollisionHit.maxBoxY >= pos.y + 1.62 &&
      this.wallCollisionHit.minBoxY <= pos.y + 1.48
    ) {
      return {
        wallSlamHit: {
          nx: this.wallCollisionHit.nx,
          nz: this.wallCollisionHit.nz,
          inwardSpeed: this.wallCollisionHit.inwardSpeed,
        },
        doorBargeEvent,
        floor,
        supported: true,
        prevVelY,
        preStepX,
        preStepY,
        preStepZ,
      };
    }

    floor = this.getFloorHeightUnder(pos.x, pos.z, pos.y, stepAllowance);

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
