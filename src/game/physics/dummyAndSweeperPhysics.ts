import * as THREE from 'three';
import { FightingDummy, HitBodyPart } from '../types';
import { AirBangHit, PHYSICS_CONSTANTS, PhysicsWorldData, SweeperHitResult } from './types';

/**
 * Handles dynamic arena entities: fighting dummy spring/articulation stepping,
 * rotating sweeper machines, dummy-dummy pair separation, and player-dummy/sweeper collisions.
 */
export class DummyAndSweeperPhysics {
  private readonly dummyBumpNextTime = new WeakMap<FightingDummy, number>();
  private readonly dummySweeperNextTime = new WeakMap<FightingDummy, number>();

  public stepDummies(world: PhysicsWorldData, dt: number): void {
    for (const dummy of world.dummies) {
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

  public stepSweepers(world: PhysicsWorldData, dt: number, worldTime: number): void {
    const sweepers = world.sweepers;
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

      for (const dummy of world.dummies) {
        const rag = dummy.getActiveRagdoll?.();
        if (rag && rag.mode !== 'CALM') continue;
        if (dummy.health <= 0 || !dummy.applyHitImpulse) continue;
        if (dummy.baseY + dummy.height < armY - sw.armRadius || dummy.baseY > armY + sw.armRadius) {
          continue;
        }
        const relX = dummy.x - sw.x;
        const relZ = dummy.z - sw.z;
        const proj = THREE.MathUtils.clamp(
          relX * armDirX + relZ * armDirZ,
          sw.postRadius,
          sw.armLength
        );
        const cx = sw.x + armDirX * proj;
        const cz = sw.z + armDirZ * proj;
        const dist = Math.hypot(dummy.x - cx, dummy.z - cz);
        if (dist < dummy.radius + sw.armRadius) {
          const nextAllowed = this.dummySweeperNextTime.get(dummy) ?? 0;
          if (worldTime >= nextAllowed) {
            const tanSign = sw.angularSpeed >= 0 ? 1 : -1;
            const tanX = -Math.sin(sw.angle) * tanSign;
            const tanZ = -Math.cos(sw.angle) * tanSign;
            const tipSpeed = Math.abs(sw.angularSpeed) * proj;
            const hitStrength = THREE.MathUtils.clamp(tipSpeed * 1.15, 2.2, 6.2);
            dummy.applyHitImpulse(tanX * hitStrength, tanZ * hitStrength, hitStrength, false, 0.8, undefined);
            this.dummySweeperNextTime.set(dummy, worldTime + 0.30);
          }
        }
      }
    }
  }

  public checkPlayerSweeperHit(
    world: PhysicsWorldData,
    pos: THREE.Vector3,
    vel: THREE.Vector3,
    height: number
  ): SweeperHitResult | null {
    const sweepers = world.sweepers;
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

  public resolveDummyPairCollisions(world: PhysicsWorldData): void {
    const dummies = world.dummies;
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

  public resolveDummyCollisions(
    world: PhysicsWorldData,
    pos: THREE.Vector3,
    vel: THREE.Vector3,
    currentRotation: number,
    height: number,
    dt = 1 / 60,
    worldTime = 0,
    airBangEligible = false,
    airBangOut?: AirBangHit
  ): void {
    for (const dummy of world.dummies) {
      const rag = dummy.getActiveRagdoll?.();
      if (rag && (rag.mode === 'LIMP' || rag.mode === 'GET_UP')) {
        const ragHit = rag.resolveStandingPlayerPush(
          pos,
          vel,
          PHYSICS_CONSTANTS.PLAYER_RADIUS,
          height,
          dt,
          airBangEligible
        );
        if (
          airBangEligible &&
          ragHit &&
          airBangOut &&
          (!airBangOut.hit || ragHit.relInto > airBangOut.inwardSpeed)
        ) {
          airBangOut.hit = true;
          airBangOut.kind = 'dummy';
          airBangOut.dummyKind = dummy.kind;
          airBangOut.nx = ragHit.nx;
          airBangOut.ny = 0;
          airBangOut.nz = ragHit.nz;
          airBangOut.inwardSpeed = ragHit.relInto;
          airBangOut.preVx = ragHit.preVx;
          airBangOut.preVy = ragHit.preVy;
          airBangOut.preVz = ragHit.preVz;
          airBangOut.contactX = ragHit.contactX;
          airBangOut.contactY = ragHit.contactY;
          airBangOut.contactZ = ragHit.contactZ;
        }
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
        const preVx = vel.x;
        const preVy = vel.y;
        const preVz = vel.z;
        const nx = dist > 1e-5 ? dx / dist : Math.sin(currentRotation);
        const nz = dist > 1e-5 ? dz / dist : Math.cos(currentRotation);
        const pen = minDist - dist;

        const dot = preVx * nx + preVz * nz;
        const inwardSpeed = -dot;
        const horizSpeed = Math.hypot(preVx, preVz);
        const dirDot = horizSpeed > 1e-4 ? dot / horizSpeed : 0;

        const jumpHorizBang =
          airBangEligible &&
          ((inwardSpeed >= 1.45 && dirDot <= -0.35) || (horizSpeed >= 2.0 && inwardSpeed >= 0.95));
        const jumpDropOnTop =
          airBangEligible &&
          preVy < -1.4 &&
          pos.y >= dummy.baseY + dummy.height * 0.42 &&
          horizSpeed >= 0.6;

        if (jumpHorizBang || jumpDropOnTop) {
          if (dummy.kind === 'human') {
            // Soft separation so player continues forward into the two-body tackle instead of snapping backward
            pos.x += nx * pen * 0.22;
            pos.z += nz * pen * 0.22;
            if (dummy.applyExternalNudge) {
              dummy.applyExternalNudge(-nx * pen * 0.55, -nz * pen * 0.55, preVx * 0.45, preVz * 0.45);
            }
            vel.x *= 0.85;
            vel.z *= 0.85;
          } else {
            pos.x += nx * pen;
            pos.z += nz * pen;
            vel.x -= dot * nx;
            vel.z -= dot * nz;
          }

          const effectiveSpeed = Math.max(inwardSpeed, horizSpeed * 0.9, 1.8);
          const tackleBump = THREE.MathUtils.clamp(effectiveSpeed * 1.15 + 1.45, 3.4, 6.4);
          const tangDot = preVx * -nz + preVz * nx;
          const rawImpX = -nx * tackleBump + -nz * tangDot * 0.4;
          const rawImpZ = -nz * tackleBump + nx * tangDot * 0.4;
          const rawLen = Math.hypot(rawImpX, rawImpZ) || 1;
          const impX = (rawImpX / rawLen) * tackleBump;
          const impZ = (rawImpZ / rawLen) * tackleBump;
          const hitPart: HitBodyPart =
            pos.y + 0.95 >= dummy.baseY + 1.42
              ? 'HEAD'
              : pos.y + 0.85 >= dummy.baseY + 0.85
              ? 'CHEST'
              : 'STOMACH';

          if (dummy.applyHitImpulse) {
            const strengthScale = dummy.kind === 'human' ? 1.0 : 0.72;
            dummy.applyHitImpulse(
              impX,
              impZ,
              tackleBump * strengthScale,
              hitPart === 'HEAD' || hitPart === 'CHEST',
              preVy * 0.35,
              undefined,
              hitPart
            );
          } else {
            dummy.tiltVelX += impX;
            dummy.tiltVelZ += impZ;
          }
          this.dummyBumpNextTime.set(dummy, worldTime + 0.35);

          if (airBangOut && (!airBangOut.hit || effectiveSpeed > airBangOut.inwardSpeed)) {
            airBangOut.hit = true;
            airBangOut.kind = 'dummy';
            airBangOut.dummyKind = dummy.kind;
            airBangOut.nx = nx;
            airBangOut.ny = 0;
            airBangOut.nz = nz;
            airBangOut.inwardSpeed = effectiveSpeed;
            airBangOut.preVx = preVx;
            airBangOut.preVy = preVy;
            airBangOut.preVz = preVz;
            airBangOut.contactX = dummy.x + nx * dummy.radius;
            airBangOut.contactY = THREE.MathUtils.clamp(
              pos.y + 0.95,
              dummy.baseY + 0.3,
              dummy.baseY + dummy.height - 0.15
            );
            airBangOut.contactZ = dummy.z + nz * dummy.radius;
          }
          continue;
        }

        pos.x += nx * pen;
        pos.z += nz * pen;

        if (dot < -0.05) {
          const nextAllowed = this.dummyBumpNextTime.get(dummy) ?? 0;
          if (worldTime >= nextAllowed) {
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
            this.dummyBumpNextTime.set(dummy, worldTime + (isSprintBump ? 0.32 : 0.30));
          }
          vel.x -= dot * nx;
          vel.z -= dot * nz;
        }
      }
    }
  }
}
