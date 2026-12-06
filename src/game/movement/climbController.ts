import * as THREE from 'three';
import { CombatEngine } from '../combat';
import { normalizeAngle, PHYSICS_CONSTANTS, PhysicsEngine, shortestAngleDiff } from '../physics';
import { getPhysiqueModifiers } from '../physique';
import { AnimRuntimeState } from '../playerAnims';
import { ClimbMode, ControllerSettings, WorldBoxCollider } from '../types';
import { StaminaSprintController } from './staminaSprint';
import { ClimbPlan, MovementRuntimeState, MovementStepContext } from './types';

const {
  PLAYER_RADIUS,
  SUPPORT_RADIUS,
  STAND_HEIGHT,
  STEP_UP_MAX_GROUNDED,
  GRAVITY,
} = PHYSICS_CONSTANTS;

/**
 * Handles CTaskSimpleClimb ledge detection, thin-wall vaulting, stair-style LOW step-up,
 * TALL ledge hoisting, and C1-smooth Catmull-Rom climb trajectory evaluation.
 */
export class ClimbController {
  private readonly staminaSprint: StaminaSprintController;

  constructor(staminaSprint: StaminaSprintController) {
    this.staminaSprint = staminaSprint;
  }

  public tryFindClimbableLedge(
    state: MovementRuntimeState,
    physics: PhysicsEngine,
    fromAir: boolean,
    settings: ControllerSettings
  ): ClimbPlan | null {
    const fwdX = Math.sin(state.currentRotation);
    const fwdZ = Math.cos(state.currentRotation);
    const probeDist = fromAir ? PLAYER_RADIUS + 0.44 : PLAYER_RADIUS + 0.42;
    const probeX = state.pos.x + fwdX * probeDist;
    const probeZ = state.pos.z + fwdZ * probeDist;

    let best: WorldBoxCollider | null = null;
    let bestTop = -Infinity;

    for (const box of physics.world.colliders) {
      if (!box.climbable) continue;
      // Never climb or vault onto a platform the player is already standing on or above
      const alreadyOnBoxXZ =
        state.pos.x >= box.minX - (SUPPORT_RADIUS + 0.08) &&
        state.pos.x <= box.maxX + (SUPPORT_RADIUS + 0.08) &&
        state.pos.z >= box.minZ - (SUPPORT_RADIUS + 0.08) &&
        state.pos.z <= box.maxZ + (SUPPORT_RADIUS + 0.08);
      const relTop = box.maxY - state.pos.y;
      if (alreadyOnBoxXZ && relTop < 0.25) continue;

      if (
        probeX >= box.minX - 0.12 &&
        probeX <= box.maxX + 0.12 &&
        probeZ >= box.minZ - 0.12 &&
        probeZ <= box.maxZ + 0.12
      ) {
        const minRel = fromAir ? 0.14 : 0.22;
        const maxRel = fromAir ? 1.82 : 2.18;
        if (relTop >= minRel && relTop <= maxRel && box.maxY > bestTop) {
          if (
            physics.hasOverheadClearance(probeX, box.maxY, probeZ, STAND_HEIGHT) &&
            !physics.isClimbPathBlocked(state.pos, box, probeX, probeZ)
          ) {
            best = box;
            bestTop = box.maxY;
          }
        }
      }
    }

    if (!best) return null;

    const edgeX = THREE.MathUtils.clamp(state.pos.x, best.minX, best.maxX);
    const edgeZ = THREE.MathUtils.clamp(state.pos.z, best.minZ, best.maxZ);
    let inX = edgeX - state.pos.x;
    let inZ = edgeZ - state.pos.z;
    const distToEdge = Math.hypot(inX, inZ);
    if (distToEdge > 1e-4) {
      inX /= distToEdge;
      inZ /= distToEdge;
    } else {
      inX = fwdX;
      inZ = fwdZ;
    }

    if (inX * fwdX + inZ * fwdZ < 0.25) {
      return null;
    }

    const targetYaw = Math.atan2(inX, inZ);
    const relTop = best.maxY - state.pos.y;

    const statSpeed = getPhysiqueModifiers(settings.muscle, settings.fat).climbSpeedMult;

    // Only narrow walls/fences (thickness <= 0.65m along approach axis) can trigger cross-over VAULT
    const boxSizeX = best.maxX - best.minX;
    const boxSizeZ = best.maxZ - best.minZ;
    const spanAlongApproach = Math.abs(inX) >= Math.abs(inZ) ? boxSizeX : boxSizeZ;
    const farProbeX = edgeX + inX * 0.72;
    const farProbeZ = edgeZ + inZ * 0.72;
    const isThinObstacle =
      spanAlongApproach <= 0.65 &&
      (farProbeX < best.minX ||
        farProbeX > best.maxX ||
        farProbeZ < best.minZ ||
        farProbeZ > best.maxZ);

    const tanX = inZ;
    const tanZ = -inX;
    const clampToBoxEdge = (wx: number, wz: number, inset: number): [number, number] => {
      const marginX = Math.min(inset, (best.maxX - best.minX) * 0.25);
      const marginZ = Math.min(inset, (best.maxZ - best.minZ) * 0.25);
      return [
        THREE.MathUtils.clamp(wx, best.minX + marginX, best.maxX - marginX),
        THREE.MathUtils.clamp(wz, best.minZ + marginZ, best.maxZ - marginZ),
      ];
    };

    const gripInset = isThinObstacle ? 0.08 : 0.05;
    const [lx, lz] = clampToBoxEdge(
      edgeX + tanX * 0.21 + inX * gripInset,
      edgeZ + tanZ * 0.21 + inZ * gripInset,
      0.04
    );
    const [rx, rz] = clampToBoxEdge(
      edgeX - tanX * 0.21 + inX * gripInset,
      edgeZ - tanZ * 0.21 + inZ * gripInset,
      0.04
    );
    const leftHandWorld = new THREE.Vector3(lx, best.maxY + 0.012, lz);
    const rightHandWorld = new THREE.Vector3(rx, best.maxY + 0.012, rz);
    const startFloor = physics.getFloorHeightUnder(
      state.pos.x,
      state.pos.z,
      state.pos.y,
      STEP_UP_MAX_GROUNDED
    ).y;

    if (isThinObstacle && relTop <= 1.65) {
      const landX = edgeX + inX * 0.9;
      const landZ = edgeZ + inZ * 0.9;
      const farFloor = physics.getFloorHeightUnder(landX, landZ, best.maxY, STEP_UP_MAX_GROUNDED);
      const dropH = best.maxY - farFloor.y;
      if (
        dropH > 0.35 &&
        dropH <= 2.4 &&
        physics.hasOverheadClearance(landX, farFloor.y, landZ, STAND_HEIGHT)
      ) {
        const isLowVault = relTop <= 0.95;
        const hangPos = new THREE.Vector3(
          THREE.MathUtils.lerp(state.pos.x, edgeX - inX * 0.22, 0.55),
          Math.max(
            startFloor,
            isLowVault
              ? Math.max(state.pos.y, best.maxY - 0.55)
              : THREE.MathUtils.clamp(state.pos.y, best.maxY - 1.05, best.maxY - 0.25)
          ),
          THREE.MathUtils.lerp(state.pos.z, edgeZ - inZ * 0.22, 0.55)
        );
        const edgePos = new THREE.Vector3(
          edgeX + inX * 0.18,
          isLowVault ? Math.max(startFloor, best.maxY - 0.14) : best.maxY + 0.1,
          edgeZ + inZ * 0.18
        );
        const endPos = new THREE.Vector3(landX, farFloor.y, landZ);
        return {
          box: best,
          mode: isLowVault ? 'VAULT_LOW' : 'VAULT',
          fromAir,
          duration: (isLowVault ? (fromAir ? 0.58 : 0.68) : fromAir ? 0.86 : 0.98) / statSpeed,
          targetYaw,
          startPos: state.pos.clone(),
          hangPos,
          edgePos,
          endPos,
          leftHandWorld,
          rightHandWorld,
          ledgeTopY: best.maxY,
          startFloorY: startFloor,
        };
      }
    }

    // Allow generous stair-style step-ups up to 1.48m (grounded) / 1.38m (from air)
    const mode: ClimbMode = relTop > (fromAir ? 1.38 : 1.48) ? 'TALL' : 'LOW';
    const baseDuration =
      mode === 'TALL'
        ? fromAir
          ? THREE.MathUtils.clamp(0.88 + relTop * 0.34, 0.98, 1.52)
          : 1.52
        : fromAir
        ? THREE.MathUtils.clamp(0.56 + Math.max(0, relTop) * 0.32, 0.62, 1.02)
        : THREE.MathUtils.clamp(0.58 + relTop * 0.38, 0.68, 1.16);

    const [endX, endZ] = clampToBoxEdge(edgeX + inX * 0.38, edgeZ + inZ * 0.38, 0.16);

    // For stair-style LOW step-up, hangPos holds root slightly back/low while planted trail foot stays on lower platform & lead foot steps on top
    const hangPos =
      mode === 'TALL'
        ? new THREE.Vector3(
            THREE.MathUtils.lerp(state.pos.x, edgeX - inX * 0.3, 0.72),
            fromAir
              ? THREE.MathUtils.clamp(
                  state.pos.y + 0.12,
                  Math.max(startFloor, best.maxY - 1.75),
                  best.maxY - 0.68
                )
              : Math.max(startFloor + 0.08, best.maxY - 1.76),
            THREE.MathUtils.lerp(state.pos.z, edgeZ - inZ * 0.3, 0.72)
          )
        : new THREE.Vector3(
            THREE.MathUtils.lerp(state.pos.x, edgeX - inX * 0.24, 0.75),
            fromAir
              ? Math.max(startFloor, Math.min(state.pos.y + 0.08, best.maxY - 0.34))
              : startFloor + Math.min(0.11, Math.max(0.03, relTop * 0.09)),
            THREE.MathUtils.lerp(state.pos.z, edgeZ - inZ * 0.24, 0.75)
          );

    const edgePos =
      mode === 'TALL'
        ? new THREE.Vector3(
            edgeX - inX * 0.16,
            Math.max(hangPos.y + 0.28, best.maxY - 0.46),
            edgeZ - inZ * 0.16
          )
        : new THREE.Vector3(
            edgeX + inX * 0.14,
            THREE.MathUtils.lerp(hangPos.y, best.maxY, 0.82),
            edgeZ + inZ * 0.14
          );

    const endPos = new THREE.Vector3(endX, best.maxY, endZ);

    return {
      box: best,
      mode,
      fromAir,
      duration: baseDuration / statSpeed,
      targetYaw,
      startPos: state.pos.clone(),
      hangPos,
      edgePos,
      endPos,
      leftHandWorld,
      rightHandWorld,
      ledgeTopY: best.maxY,
      startFloorY: startFloor,
    };
  }

  public startClimb(
    state: MovementRuntimeState,
    plan: ClimbPlan,
    animRuntime: AnimRuntimeState
  ): void {
    state.climbCounter += 1;
    const mir: 1 | -1 = state.climbCounter % 2 === 0 ? 1 : -1;
    state.climbMode = plan.mode;
    state.climbFromAir = plan.fromAir;
    state.climbDuration = plan.duration;
    state.climbTimer = plan.duration;
    state.climbTargetYaw = plan.targetYaw;
    state.climbStartPos.copy(plan.startPos);
    const inX = Math.sin(plan.targetYaw);
    const inZ = Math.cos(plan.targetYaw);
    const tanX = inZ;
    const tanZ = -inX;
    let vx = state.vel.x;
    let vz = state.vel.z;
    if (plan.mode === 'TALL') {
      const inward = vx * inX + vz * inZ;
      if (inward > 0) {
        vx -= inward * 0.85 * inX;
        vz -= inward * 0.85 * inZ;
      }
    }
    const hSpeed = Math.hypot(vx, vz);
    const hScale = hSpeed > 3.6 ? 3.6 / hSpeed : 1.0;
    state.climbStartVel.set(
      vx * hScale,
      THREE.MathUtils.clamp(state.vel.y, -1.8, 4.2),
      vz * hScale
    );
    state.climbHangPos.copy(plan.hangPos);
    state.climbEdgePos.copy(plan.edgePos);
    state.climbEndPos.copy(plan.endPos);
    state.climbLeftHandWorld.copy(plan.leftHandWorld);
    state.climbRightHandWorld.copy(plan.rightHandWorld);
    state.climbInDir.set(inX, 0, inZ);
    state.climbLedgeTopY = plan.ledgeTopY;

    // Exact lower-platform & upper-platform stair footholds for stair-style LOW climbing
    const edgeX = THREE.MathUtils.clamp(plan.startPos.x, plan.box.minX, plan.box.maxX);
    const edgeZ = THREE.MathUtils.clamp(plan.startPos.z, plan.box.minZ, plan.box.maxZ);
    const clampTop = (wx: number, wz: number): [number, number] => {
      const mx = Math.min(0.14, (plan.box.maxX - plan.box.minX) * 0.22);
      const mz = Math.min(0.14, (plan.box.maxZ - plan.box.minZ) * 0.22);
      return [
        THREE.MathUtils.clamp(wx, plan.box.minX + mx, plan.box.maxX - mx),
        THREE.MathUtils.clamp(wz, plan.box.minZ + mz, plan.box.maxZ - mz),
      ];
    };
    const leadSide = mir; // +1 = left foot leads, -1 = right foot leads
    const [leadTopX, leadTopZ] = clampTop(
      edgeX + inX * 0.24 + tanX * leadSide * 0.1,
      edgeZ + inZ * 0.24 + tanZ * leadSide * 0.1
    );
    const [trailTopX, trailTopZ] = clampTop(
      edgeX + inX * 0.38 - tanX * leadSide * 0.1,
      edgeZ + inZ * 0.38 - tanZ * leadSide * 0.1
    );

    animRuntime.climbMode = plan.mode;
    animRuntime.climbFromAir = plan.fromAir;
    animRuntime.climbMirror = mir;
    animRuntime.climbVariant = (state.climbCounter * 0.37) % 1;
    animRuntime.climbProgress = 0;
    animRuntime.climbLeftHandWorld.copy(plan.leftHandWorld);
    animRuntime.climbRightHandWorld.copy(plan.rightHandWorld);
    animRuntime.climbStartY = plan.startFloorY;
    animRuntime.climbLedgeTopY = plan.ledgeTopY;
    animRuntime.climbRelTop = plan.ledgeTopY - plan.startPos.y;
    animRuntime.climbTrailFootStartWorld.set(
      plan.startPos.x - tanX * leadSide * 0.105 - inX * 0.05,
      plan.startFloorY + 0.078,
      plan.startPos.z - tanZ * leadSide * 0.105 - inZ * 0.05
    );
    animRuntime.climbLeadFootTopWorld.set(leadTopX, plan.ledgeTopY + 0.078, leadTopZ);
    animRuntime.climbTrailFootEndWorld.set(trailTopX, plan.ledgeTopY + 0.078, trailTopZ);

    state.vel.set(0, 0, 0);
    state.grounded = false;
    state.crouching = false;
    state.crouchWanted = false;
  }

  public stepActiveClimb(
    state: MovementRuntimeState,
    combat: CombatEngine,
    hasMoveInput: boolean,
    desiredDirX: number,
    desiredDirZ: number,
    dt: number,
    ctx: MovementStepContext
  ): boolean {
    if (state.climbTimer <= 0) return false;

    combat.cancel();
    this.staminaSprint.decaySprintMeter(state, dt * 50.0, false);
    const prevX = state.pos.x;
    const prevY = state.pos.y;
    const prevZ = state.pos.z;

    const climbSpeedFactor =
      state.climbMode === 'LOW' || state.climbMode === 'VAULT_LOW'
        ? 1.0
        : this.staminaSprint.getStaminaClimbSpeedFactor(state, ctx.settings);

    state.climbTimer = Math.max(0, state.climbTimer - dt * climbSpeedFactor);
    const p = 1 - state.climbTimer / state.climbDuration;
    ctx.animRuntime.climbProgress = p;
    ctx.animRuntime.climbMode = state.climbMode;

    const yawDiff = shortestAngleDiff(state.currentRotation, state.climbTargetYaw);
    state.currentRotation = normalizeAngle(state.currentRotation + yawDiff * Math.min(1, 12 * dt));

    const palmPush =
      state.climbMode === 'TALL' && p > 0.58
        ? THREE.MathUtils.smoothstep((p - 0.58) / 0.22, 0, 1) * 0.11
        : state.climbMode === 'LOW'
        ? 0.06
        : 0;
    ctx.animRuntime.climbLeftHandWorld
      .copy(state.climbLeftHandWorld)
      .addScaledVector(state.climbInDir, palmPush);
    ctx.animRuntime.climbRightHandWorld
      .copy(state.climbRightHandWorld)
      .addScaledVector(state.climbInDir, palmPush);

    // Evaluate smooth Catmull-Rom curve across control points (continuous position & velocity)
    const evalCatmull = (pts: THREE.Vector3[], u: number, out: THREE.Vector3) => {
      const n = pts.length - 1;
      const scaled = THREE.MathUtils.clamp(u, 0, 1) * n;
      const idx = Math.min(n - 1, Math.floor(scaled));
      const t = scaled - idx;
      const p0 = pts[Math.max(0, idx - 1)];
      const p1 = pts[idx];
      const p2 = pts[idx + 1];
      const p3 = pts[Math.min(n, idx + 2)];
      const t2 = t * t;
      const t3 = t2 * t;
      out.set(
        0.5 *
          (2 * p1.x +
            (-p0.x + p2.x) * t +
            (2 * p0.x - 5 * p1.x + 4 * p2.x - p3.x) * t2 +
            (-p0.x + 3 * p1.x - 3 * p2.x + p3.x) * t3),
        0.5 *
          (2 * p1.y +
            (-p0.y + p2.y) * t +
            (2 * p0.y - 5 * p1.y + 4 * p2.y - p3.y) * t2 +
            (-p0.y + 3 * p1.y - 3 * p2.y + p3.y) * t3),
        0.5 *
          (2 * p1.z +
            (-p0.z + p2.z) * t +
            (2 * p0.z - 5 * p1.z + 4 * p2.z - p3.z) * t2 +
            (-p0.z + 3 * p1.z - 3 * p2.z + p3.z) * t3)
      );
    };

    if (state.climbMode === 'VAULT_LOW') {
      evalCatmull([state.climbStartPos, state.climbEdgePos, state.climbEndPos], p, state.pos);
    } else {
      evalCatmull(
        [state.climbStartPos, state.climbHangPos, state.climbEdgePos, state.climbEndPos],
        p,
        state.pos
      );
    }

    // Blend entry inertia smoothly over the opening 0.24 fraction so velocity at p=0 matches pre-climb momentum
    if (p < 0.26) {
      const elapsed = p * state.climbDuration;
      const inertiaBlend = Math.pow(1 - p / 0.26, 2);
      const ix = state.climbStartPos.x + state.climbStartVel.x * elapsed;
      const iy =
        state.climbStartPos.y +
        state.climbStartVel.y * elapsed -
        0.5 * GRAVITY * 0.35 * elapsed * elapsed;
      const iz = state.climbStartPos.z + state.climbStartVel.z * elapsed;
      state.pos.x = THREE.MathUtils.lerp(state.pos.x, ix, inertiaBlend * 0.82);
      state.pos.y = THREE.MathUtils.lerp(
        state.pos.y,
        Math.max(state.climbStartPos.y - 0.05, iy),
        inertiaBlend * 0.72
      );
      state.pos.z = THREE.MathUtils.lerp(state.pos.z, iz, inertiaBlend * 0.82);
    }

    const safeDt = Math.max(0.004, dt);
    state.vel.set(
      (state.pos.x - prevX) / safeDt,
      (state.pos.y - prevY) / safeDt,
      (state.pos.z - prevZ) / safeDt
    );
    state.state =
      state.climbMode === 'VAULT' || state.climbMode === 'VAULT_LOW' ? 'CLIMB_VAULT' : 'CLIMB';

    if (state.climbTimer === 0) {
      state.pos.copy(state.climbEndPos);
      state.grounded = true;
      state.jumpedIntoAir = false;
      state.airborneTime = 0;
      state.visualStepOffsetY = 0;
      if (hasMoveInput) {
        state.vel.set(desiredDirX * 2.4, 0, desiredDirZ * 2.4);
        state.moveBlendRatio = 1.15;
      } else {
        state.vel.set(state.climbInDir.x * 0.42, 0, state.climbInDir.z * 0.42);
        state.moveBlendRatio = 0;
      }
    }
    state.jumpQueued = false;
    state.spaceMountQueued = false;
    return true;
  }
}
