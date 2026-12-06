import * as THREE from 'three';
import { CombatEngine } from '../combatEngine';
import { CharacterSweepResult, PHYSICS_CONSTANTS, PhysicsEngine } from '../physicsEngine';
import { DoorReachInfo } from '../playerAnims';
import { RagdollEngine } from '../ragdoll';
import { SwingingDoor } from '../types';
import { MovementRuntimeState, MovementStepContext } from './types';

const { STAND_HEIGHT, PLAYER_SPRINT_THRESHOLD } = PHYSICS_CONSTANTS;

/**
 * Handles swinging door hand-reach IK pose computation and sprint door-barge feedback.
 */
export class DoorInteractionController {
  public computeDoorReachPose(
    state: MovementRuntimeState,
    physics: PhysicsEngine,
    ragdollEngine: RagdollEngine,
    combat: CombatEngine
  ): DoorReachInfo | null {
    if (
      state.climbTimer > 0 ||
      state.activeLadder ||
      ragdollEngine.playerState.active ||
      state.wallSlamTimer > 0 ||
      state.doorBargeTimer > 0 ||
      state.doorBargeCooldown > 0 ||
      combat.attackModeActive ||
      combat.punchTimer > 0 ||
      state.sprintMeter > PLAYER_SPRINT_THRESHOLD ||
      !state.grounded
    ) {
      return null;
    }

    const fwdX = Math.sin(state.currentRotation);
    const fwdZ = Math.cos(state.currentRotation);
    const leftX = Math.cos(state.currentRotation);
    const leftZ = -Math.sin(state.currentRotation);
    const horizSpeed = Math.hypot(state.vel.x, state.vel.z);

    let bestDoor: SwingingDoor | null = null;
    let bestWeight = 0;
    let bestX = 0;
    let bestY = 0;
    let bestZ = 0;
    let bestSide: 1 | -1 = -1;

    for (const door of physics.world.doors) {
      if (state.pos.y + STAND_HEIGHT < door.baseY || state.pos.y > door.baseY + door.height) {
        continue;
      }

      const c = Math.cos(door.angle);
      const s = Math.sin(door.angle);
      const leafX = door.closedDirX * c + door.closedDirZ * s;
      const leafZ = -door.closedDirX * s + door.closedDirZ * c;
      const normX = leafZ;
      const normZ = -leafX;

      const relX = state.pos.x - door.hingeX;
      const relZ = state.pos.z - door.hingeZ;
      const proj = relX * leafX + relZ * leafZ;
      if (proj < -0.20 || proj > door.width + 0.22) continue;

      const perp = relX * normX + relZ * normZ;
      const sideSign = perp >= 0 ? 1 : -1;
      const r = THREE.MathUtils.clamp(
        proj * 0.55 + door.width * 0.72 * 0.45,
        0.34,
        door.width - 0.10
      );
      const surfaceOffset = door.thickness * 0.5 + 0.035;

      const targetX = door.hingeX + leafX * r + normX * sideSign * surfaceOffset;
      const targetZ = door.hingeZ + leafZ * r + normZ * sideSign * surfaceOffset;
      const handHeight = state.crouching ? 0.76 : 1.15;
      const targetY = THREE.MathUtils.clamp(
        state.pos.y + handHeight,
        door.baseY + 0.42,
        door.baseY + door.height - 0.28
      );

      const chestOriginX = state.pos.x + fwdX * 0.08;
      const chestOriginZ = state.pos.z + fwdZ * 0.08;
      const toTX = targetX - chestOriginX;
      const toTZ = targetZ - chestOriginZ;
      const toTDist = Math.hypot(toTX, toTZ);
      if (toTDist > 0.90) continue;

      const fwdDotTarget = toTDist > 1e-4 ? (toTX * fwdX + toTZ * fwdZ) / toTDist : 1;
      const facePlaneDot = -(fwdX * normX * sideSign + fwdZ * normZ * sideSign);
      const effectiveFacing = Math.max(fwdDotTarget, facePlaneDot * 0.90);

      const distW = 1 - THREE.MathUtils.smoothstep(toTDist, 0.44, 0.86);
      const facingW = THREE.MathUtils.smoothstep(effectiveFacing, 0.18, 0.62);
      const closeW = 1 - THREE.MathUtils.smoothstep(toTDist, 0.52, 0.64);
      const moveW = THREE.MathUtils.smoothstep(horizSpeed, 0.12, 0.75);
      const intentW = Math.max(closeW, moveW);
      const weight = distW * facingW * intentW;

      if (weight > bestWeight) {
        bestWeight = weight;
        bestDoor = door;
        bestX = targetX;
        bestY = targetY;
        bestZ = targetZ;
        const latOffset = (targetX - state.pos.x) * leftX + (targetZ - state.pos.z) * leftZ;
        bestSide = latOffset > 0.12 ? 1 : -1;
      }
    }

    if (!bestDoor || bestWeight <= 0.01) return null;

    state.doorReachPose.targetX = bestX;
    state.doorReachPose.targetY = bestY;
    state.doorReachPose.targetZ = bestZ;
    state.doorReachPose.weight = bestWeight;
    state.doorReachPose.side = bestSide;
    return state.doorReachPose;
  }

  public applyDoorBargeEvent(
    state: MovementRuntimeState,
    barge: NonNullable<CharacterSweepResult['doorBargeEvent']>,
    ctx: MovementStepContext
  ): void {
    state.sprintMeter = barge.nextSprintMeter;
    state.doorBargeSide = barge.side;
    state.doorBargeStrength = barge.strength;
    state.doorBargeTimer = state.doorBargeDuration;
    state.doorBargeCooldown = 0.45;
    ctx.onCameraImpactVel(-(3.2 + barge.strength * 2.1));
    ctx.onSpawnImpactFx(barge.contactX, barge.contactY, barge.contactZ, barge.strength * 1.1);
  }
}
