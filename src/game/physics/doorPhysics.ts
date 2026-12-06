import * as THREE from 'three';
import {
  AirBangHit,
  DoorBargeEvent,
  DoorCollisionOptions,
  PHYSICS_CONSTANTS,
  PhysicsWorldData,
} from './types';

/**
 * Handles swinging door hinge spring-damper dynamics, dummy-door deflection/shoving,
 * and character door collisions (high-speed shoulder barge, hand-first push, and capsule fallback).
 */
export class DoorPhysicsSolver {
  public stepDoors(world: PhysicsWorldData, dt: number): void {
    for (const door of world.doors) {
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
      for (const dummy of world.dummies) {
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

  public resolveDoorCollisions(
    world: PhysicsWorldData,
    pos: THREE.Vector3,
    vel: THREE.Vector3,
    currentRotation: number,
    height: number,
    opts: DoorCollisionOptions,
    airBangOut?: AirBangHit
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

    for (const door of world.doors) {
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
        const preVx = vel.x;
        const preVy = vel.y;
        const preVz = vel.z;
        const sideSign = relX * normX + relZ * normZ >= 0 ? 1 : -1;
        const nx = dist > 1e-5 ? dx / dist : normX * sideSign;
        const nz = dist > 1e-5 ? dz / dist : normZ * sideSign;
        const pen = minDist - dist;
        const preInward = -(preVx * nx + preVz * nz);

        let doorSwung = false;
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
          doorSwung = Math.abs(actualStep) > 1e-4;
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

        const sideSign2 = relX2 * normX2 + relZ2 * normZ2 >= 0 ? 1 : -1;
        const nx2 = dist2 > 1e-5 ? dx2 / dist2 : normX2 * sideSign2;
        const nz2 = dist2 > 1e-5 ? dz2 / dist2 : normZ2 * sideSign2;

        if (dist2 < minDist) {
          const remPen = minDist - dist2;
          pos.x += nx2 * remPen;
          pos.z += nz2 * remPen;

          const dot2 = vel.x * nx2 + vel.z * nz2;
          if (dot2 < 0) {
            vel.x -= dot2 * nx2;
            vel.z -= dot2 * nz2;
          }
        }

        const doorBlocked = !doorSwung || (dist2 < minDist && r2 <= 0.20);
        const minDoorAirSpd = doorBlocked ? 2.25 : 2.95;
        if (
          opts.airBangEligible &&
          airBangOut &&
          preInward >= minDoorAirSpd &&
          (!airBangOut.hit || preInward > airBangOut.inwardSpeed)
        ) {
          airBangOut.hit = true;
          airBangOut.kind = 'door';
          airBangOut.doorBlocked = doorBlocked;
          airBangOut.obstacleRelTop = door.baseY + door.height - pos.y;
          airBangOut.obstacleRelBot = door.baseY - pos.y;
          airBangOut.nx = nx2;
          airBangOut.ny = 0;
          airBangOut.nz = nz2;
          airBangOut.inwardSpeed = preInward;
          airBangOut.preVx = preVx;
          airBangOut.preVy = preVy;
          airBangOut.preVz = preVz;
          airBangOut.contactX = cx2;
          airBangOut.contactY = THREE.MathUtils.clamp(
            pos.y + 0.95,
            door.baseY + 0.1,
            door.baseY + door.height - 0.1
          );
          airBangOut.contactZ = cz2;
        }
      }
    }

    return bargeEvent;
  }
}
