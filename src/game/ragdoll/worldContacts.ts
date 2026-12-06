import * as THREE from 'three';
import { getGetUpVulnerability } from './getUpRecovery';
import { applyStandingImpulse, interruptGetUp, tryInterruptGetUp } from './impulses';
import {
  RagdollInternalContext,
  RigidSegment,
  SEG,
  SEG_COUNT,
} from './types';
import { applyBodyDeltaQuat } from './xpbdSolver';

export function cacheNearbyColliders(ctx: RagdollInternalContext): void {
  const pel = ctx.bodies[SEG.PELVIS].pos;
  ctx.nearbyColliders.length = 0;
  const minX = pel.x - 3.0;
  const maxX = pel.x + 3.0;
  const minY = pel.y - 3.4;
  const maxY = pel.y + 3.2;
  const minZ = pel.z - 3.0;
  const maxZ = pel.z + 3.2;

  for (let i = 0; i < ctx.colliders.length; i++) {
    const b = ctx.colliders[i];
    if (
      b.maxX >= minX &&
      b.minX <= maxX &&
      b.maxY >= minY &&
      b.minY <= maxY &&
      b.maxZ >= minZ &&
      b.minZ <= maxZ
    ) {
      ctx.nearbyColliders.push(b);
    }
  }
}

export function sampleLocalGround(
  ctx: RagdollInternalContext,
  x: number,
  z: number,
  refY: number,
  maxStepUp = 0.36,
  supportRadius = 0.04,
  outSlopeNormal?: { ny: number; nz: number }
): number {
  let maxFloor = ctx.baseGroundSampler ? ctx.baseGroundSampler(x, z) : 0.02;
  if (outSlopeNormal) {
    outSlopeNormal.ny = 1;
    outSlopeNormal.nz = 0;
  }
  const rSq = supportRadius * supportRadius;
  for (let i = 0; i < ctx.nearbyColliders.length; i++) {
    const box = ctx.nearbyColliders[i];
    if (box.stairRamp) {
      const ramp = box.stairRamp;
      if (
        x >= ramp.minX - supportRadius &&
        x <= ramp.maxX + supportRadius &&
        z >= ramp.minZ - supportRadius &&
        z <= ramp.maxZ + supportRadius
      ) {
        const spanZ = Math.max(0.01, ramp.maxZ - ramp.minZ);
        const t = THREE.MathUtils.clamp((ramp.maxZ - z) / spanZ, 0, 1);
        const rampY = THREE.MathUtils.lerp(ramp.startY, ramp.endY, t);
        if (rampY <= refY + maxStepUp && rampY > maxFloor) {
          maxFloor = rampY;
          if (outSlopeNormal) {
            const slope = (ramp.endY - ramp.startY) / spanZ;
            const invLen = 1 / Math.sqrt(1 + slope * slope);
            outSlopeNormal.ny = invLen;
            outSlopeNormal.nz = slope * invLen;
          }
        }
      }
    }
    if (box.isStairStep) continue;
    const cx = THREE.MathUtils.clamp(x, box.minX, box.maxX);
    const cz = THREE.MathUtils.clamp(z, box.minZ, box.maxZ);
    const dx = x - cx;
    const dz = z - cz;
    if (dx * dx + dz * dz <= rSq) {
      if (box.maxY <= refY + maxStepUp && box.maxY > maxFloor) {
        maxFloor = box.maxY;
        if (outSlopeNormal) {
          outSlopeNormal.ny = 1;
          outSlopeNormal.nz = 0;
        }
      }
    }
  }
  return maxFloor;
}

export function resolveHorizontalStandClearance(
  ctx: RagdollInternalContext,
  x: number,
  z: number,
  floorY: number,
  radius = 0.34
): [number, number] {
  let rx = THREE.MathUtils.clamp(x, -44, 44);
  let rz = THREE.MathUtils.clamp(z, -44, 44);

  for (let pass = 0; pass < 2; pass++) {
    for (let i = 0; i < ctx.nearbyColliders.length; i++) {
      const box = ctx.nearbyColliders[i];
      if (box.isStairStep) continue;
      if (box.maxY <= floorY + 0.32 || box.minY >= floorY + 1.82) continue;
      const cx = THREE.MathUtils.clamp(rx, box.minX, box.maxX);
      const cz = THREE.MathUtils.clamp(rz, box.minZ, box.maxZ);
      const dx = rx - cx;
      const dz = rz - cz;
      const dSq = dx * dx + dz * dz;
      if (dSq < radius * radius) {
        if (dSq > 1e-6) {
          const d = Math.sqrt(dSq);
          const pen = radius - d;
          rx += (dx / d) * pen;
          rz += (dz / d) * pen;
        } else {
          const penL = Math.abs(rx - box.minX);
          const penR = Math.abs(box.maxX - rx);
          const penF = Math.abs(rz - box.minZ);
          const penB = Math.abs(box.maxZ - rz);
          const m = Math.min(penL, penR, penF, penB);
          if (m === penL) rx = box.minX - radius;
          else if (m === penR) rx = box.maxX + radius;
          else if (m === penF) rz = box.minZ - radius;
          else rz = box.maxZ + radius;
        }
      }
    }

    for (let i = 0; i < ctx.doors.length; i++) {
      const door = ctx.doors[i];
      if (door.baseY + door.height <= floorY + 0.16 || door.baseY >= floorY + 1.82) continue;
      const c = Math.cos(door.angle);
      const s = Math.sin(door.angle);
      const leafX = door.closedDirX * c + door.closedDirZ * s;
      const leafZ = -door.closedDirX * s + door.closedDirZ * c;
      const normX = leafZ;
      const normZ = -leafX;
      const relX = rx - door.hingeX;
      const relZ = rz - door.hingeZ;
      const rProj = THREE.MathUtils.clamp(relX * leafX + relZ * leafZ, 0, door.width);
      const cx = door.hingeX + leafX * rProj;
      const cz = door.hingeZ + leafZ * rProj;
      const dx = rx - cx;
      const dz = rz - cz;
      const dist = Math.hypot(dx, dz);
      const minD = radius + door.thickness * 0.5;
      if (dist < minD) {
        const sideSign = relX * normX + relZ * normZ >= 0 ? 1 : -1;
        const nx = dist > 1e-5 ? dx / dist : normX * sideSign;
        const nz = dist > 1e-5 ? dz / dist : normZ * sideSign;
        rx += nx * (minD - dist);
        rz += nz * (minD - dist);
      }
    }
  }

  return [THREE.MathUtils.clamp(rx, -44, 44), THREE.MathUtils.clamp(rz, -44, 44)];
}

export interface CylinderObstaclePush {
  pushX: number;
  pushZ: number;
  speed: number;
}

export function resolveCylinderObstacle(
  ctx: RagdollInternalContext,
  cx: number,
  cz: number,
  cr: number,
  minY: number,
  maxY: number,
  softYield = 0
): CylinderObstaclePush | null {
  if (ctx.mode === 'CALM') return null;
  let pushX = 0;
  let pushZ = 0;
  let maxInto = 0;
  let hadHit = false;
  const bodyResScale = 1 - THREE.MathUtils.clamp(softYield, 0, 0.8);

  for (let k = 0; k < SEG_COUNT; k++) {
    const b = ctx.bodies[k];
    if (b.pos.y + b.radius < minY || b.pos.y - b.radius > maxY) continue;
    const dx = b.pos.x - cx;
    const dz = b.pos.z - cz;
    const minD = b.radius + cr;
    const d = Math.hypot(dx, dz);
    if (d < minD) {
      const nx = d > 1e-4 ? dx / d : 1;
      const nz = d > 1e-4 ? dz / d : 0;
      const pen = minD - d;
      b.pos.x += nx * pen * bodyResScale;
      b.pos.z += nz * pen * bodyResScale;
      b.touchedCollider = true;
      const into = b.vel.x * nx + b.vel.z * nz;
      if (into < 0) {
        b.vel.x -= (1.05 * bodyResScale) * into * nx;
        b.vel.z -= (1.05 * bodyResScale) * into * nz;
        if (-into > maxInto) {
          maxInto = -into;
        }
        recordRagdollImpact(ctx, b, -into);
      }
      pushX -= nx * pen;
      pushZ -= nz * pen;
      hadHit = true;
    }
  }
  return hadHit ? { pushX, pushZ, speed: maxInto } : null;
}

function recordRagdollImpact(
  ctx: RagdollInternalContext,
  b: RigidSegment,
  inwardSpeed: number
): void {
  if (ctx.mode !== 'LIMP' && ctx.mode !== 'GET_UP') return;
  const isCore =
    b === ctx.bodies[SEG.PELVIS] ||
    b === ctx.bodies[SEG.CHEST] ||
    b === ctx.bodies[SEG.HEAD];
  const weighted = inwardSpeed * (isCore ? 1.0 : 0.88);
  if (weighted > 4.2 && weighted > ctx.impactPeakSpeed) {
    ctx.impactPeakSpeed = weighted;
  }
}

export function sampleBodySupportHeight(
  ctx: RagdollInternalContext,
  x: number,
  z: number,
  supportRadius: number,
  maxSupportY: number
): number {
  if (ctx.mode !== 'LIMP' && ctx.mode !== 'GET_UP') return -Infinity;
  let maxH = -Infinity;
  for (let i = 0; i < SEG_COUNT; i++) {
    const b = ctx.bodies[i];
    if (b.radius < 0.048) continue;
    const topY = b.pos.y + b.radius * 0.88;
    if (topY > maxSupportY) continue;
    const dx = x - b.pos.x;
    const dz = z - b.pos.z;
    const r = b.radius + supportRadius + 0.05;
    if (dx * dx + dz * dz <= r * r && topY > maxH) {
      maxH = topY;
    }
  }
  return maxH;
}

export interface PlayerPushAirBangContact {
  nx: number;
  nz: number;
  relInto: number;
  preVx: number;
  preVy: number;
  preVz: number;
  contactX: number;
  contactY: number;
  contactZ: number;
}

export function resolveStandingPlayerPush(
  ctx: RagdollInternalContext,
  pos: THREE.Vector3,
  vel: THREE.Vector3,
  playerRadius: number,
  playerHeight: number,
  dt: number,
  airborne = false
): PlayerPushAirBangContact | null {
  if (ctx.mode === 'CALM' || ctx.mode === 'ACTIVE_STAND') return null;

  const pel = ctx.bodies[SEG.PELVIS];
  const chest = ctx.bodies[SEG.CHEST];
  const head = ctx.bodies[SEG.HEAD];
  const minCoreY = Math.min(pel.pos.y, chest.pos.y, head.pos.y);

  // 1. Check if player is standing ON or directly OVER the NPC (adds weight & probably ragdolls rising GET_UP)
  let standingOver = false;
  const coreIndices = [SEG.PELVIS, SEG.CHEST, SEG.HEAD, SEG.L_THIGH, SEG.R_THIGH];
  for (let k = 0; k < coreIndices.length; k++) {
    const b = ctx.bodies[coreIndices[k]];
    const dx = pos.x - b.pos.x;
    const dz = pos.z - b.pos.z;
    const overRadius = playerRadius + b.radius + 0.12;
    if (
      dx * dx + dz * dz <= overRadius * overRadius &&
      pos.y >= b.pos.y - 0.05 &&
      pos.y <= b.pos.y + b.radius + 0.45 &&
      pos.y + playerHeight >= minCoreY - 0.12
    ) {
      standingOver = true;
      break;
    }
  }

  if (standingOver) {
    ctx.pinnedByPlayerTimer = Math.max(ctx.pinnedByPlayerTimer, 0.25);
    if (ctx.mode === 'GET_UP') {
      const p = ctx.getUpTimer / Math.max(0.1, ctx.getUpDuration);
      if (ctx.getUpTimer >= 0.18 && p < 0.96 && ctx.pinCollapseCooldown <= 0) {
        ctx.pinCollapseCooldown = 0.24;
        const meter = getGetUpVulnerability(ctx);
        const pinRagdollProb = THREE.MathUtils.lerp(0.38, 0.88, meter);
        if (Math.random() < pinRagdollProb) {
          interruptGetUp(ctx, vel.x * 0.4, -2.0, vel.z * 0.4, 2.2);
        } else {
          ctx.standBalanceDeficit = Math.min(1.5, ctx.standBalanceDeficit + 0.16);
        }
      }
    }
    // Push down overlapped core segments into the ground under player's weight
    for (let k = 0; k < coreIndices.length; k++) {
      const b = ctx.bodies[coreIndices[k]];
      const dx = b.pos.x - pos.x;
      const dz = b.pos.z - pos.z;
      const r = playerRadius + b.radius + 0.14;
      if (dx * dx + dz * dz <= r * r && b.pos.y <= pos.y + 0.36) {
        const floorY = sampleLocalGround(ctx, b.pos.x, b.pos.z, b.pos.y + 0.15, 0.08);
        if (b.pos.y > floorY + b.radius + 0.025) {
          b.vel.y = Math.min(b.vel.y, -1.2) - 10.5 * dt;
          b.pos.y = Math.max(floorY + b.radius, b.pos.y - Math.min(0.03, 0.45 * dt));
        } else {
          b.vel.y = Math.min(b.vel.y, 0);
        }
        // Drag slightly if player walks/twists on top
        b.vel.x += vel.x * Math.min(1, 3.2 * dt);
        b.vel.z += vel.z * Math.min(1, 3.2 * dt);
      }
    }
  }

  // 2. Horizontal walking/sprinting/jumping push & collision across all 11 segments
  const playerSpeed = Math.hypot(vel.x, vel.z);
  let airBangContact: PlayerPushAirBangContact | null = null;
  const preVx = vel.x;
  const preVy = vel.y;
  const preVz = vel.z;
  const preMode = ctx.mode;

  for (let i = 0; i < SEG_COUNT; i++) {
    const b = ctx.bodies[i];
    if (b.pos.y + b.radius <= pos.y || b.pos.y - b.radius >= pos.y + playerHeight) {
      continue;
    }
    const dx = b.pos.x - pos.x;
    const dz = b.pos.z - pos.z;
    const minD = playerRadius + b.radius + 0.03;
    const dist = Math.hypot(dx, dz);
    if (dist >= minD) continue;

    const nx = dist > 1e-4 ? dx / dist : Math.sin(ctx.currentYaw);
    const nz = dist > 1e-4 ? dz / dist : Math.cos(ctx.currentYaw);
    const pen = minD - dist;
    const isAtFootStepHeight = b.pos.y <= pos.y + 0.30;

    if (isAtFootStepHeight) {
      // Player feet either step on top of torso OR nudge/kick lying limbs forward
      const footAboveCore = pos.y >= b.pos.y + b.radius * 0.45;
      if (!footAboveCore && playerSpeed > 0.18) {
        const pushScale = THREE.MathUtils.clamp(playerSpeed * 0.72, 0.55, 3.8);
        b.pos.x += nx * pen * 0.65;
        b.pos.z += nz * pen * 0.65;
        b.vel.x += nx * pushScale * Math.min(1, dt * 16) + vel.x * Math.min(0.45, dt * 9);
        b.vel.z += nz * pushScale * Math.min(1, dt * 16) + vel.z * Math.min(0.45, dt * 9);
        b.vel.y += Math.min(0.45, playerSpeed * 0.08);
        ctx.limpSettleTimer = 0;
      }
    } else {
      // Mid/upper body obstacle (e.g. rising GET_UP body or airborne/against-wall ragdoll): true two-way push
      b.pos.x += nx * pen * 0.78;
      b.pos.z += nz * pen * 0.78;
      pos.x -= nx * pen * 0.22;
      pos.z -= nz * pen * 0.22;

      const relInto = vel.x * nx + vel.z * nz - (b.vel.x * nx + b.vel.z * nz);
      if (relInto > 0) {
        const imp = relInto * 0.92;
        b.vel.x += nx * imp + vel.x * 0.18;
        b.vel.z += nz * imp + vel.z * 0.18;
        vel.x -= nx * relInto * 0.28;
        vel.z -= nz * relInto * 0.28;
        ctx.limpSettleTimer = 0;

        if (preMode === 'GET_UP') {
          if (airborne && relInto >= 1.55) {
            if (ctx.getUpBumpCooldown <= 0) {
              ctx.getUpBumpCooldown = 0.25;
              tryInterruptGetUp(
                ctx,
                nx * relInto * 1.45,
                -0.4,
                nz * relInto * 1.45,
                Math.max(2.4, relInto * 1.2)
              );
            }
            if (!airBangContact || relInto > airBangContact.relInto) {
              airBangContact = {
                nx: -nx,
                nz: -nz,
                relInto,
                preVx,
                preVy,
                preVz,
                contactX: b.pos.x - nx * b.radius,
                contactY: b.pos.y,
                contactZ: b.pos.z - nz * b.radius,
              };
            }
          } else if (relInto > 2.8 && ctx.getUpBumpCooldown <= 0) {
            ctx.getUpBumpCooldown = 0.25;
            tryInterruptGetUp(ctx, nx * relInto * 1.4, -0.4, nz * relInto * 1.4, relInto * 1.15);
          }
        }
      }
    }
  }

  return airBangContact;
}

function applyWorldPushToPoint(
  ctx: RagdollInternalContext,
  b: RigidSegment,
  r: THREE.Vector3,
  nx: number,
  ny: number,
  nz: number,
  pen: number
): void {
  // Generalized inverse mass along normal n = (nx, ny, nz)
  const cx = r.y * nz - r.z * ny;
  const cy = r.z * nx - r.x * nz;
  const cz = r.x * ny - r.y * nx;
  const w = b.invMass + (cx * cx + cy * cy + cz * cz) * b.invInertia;
  if (w <= 1e-8) return;

  const corr = pen / w;
  b.pos.x += nx * corr * b.invMass;
  b.pos.y += ny * corr * b.invMass;
  b.pos.z += nz * corr * b.invMass;

  const iScale = corr * b.invInertia * 0.72;
  applyBodyDeltaQuat(ctx, b, cx * iScale, cy * iScale, cz * iScale);
}

function solveProbeWorldContact(
  ctx: RagdollInternalContext,
  b: RigidSegment,
  localPt: THREE.Vector3,
  rad: number,
  recordImpact = true
): void {
  ctx._rA.copy(localPt).applyQuaternion(b.quat);
  const wx = b.pos.x + ctx._rA.x;
  const wy = b.pos.y + ctx._rA.y;
  const wz = b.pos.z + ctx._rA.z;

  // 1. Floor & stair ramp contact (measure from probe bottom so spheres never snap up 14-22cm onto higher steps)
  const prevBottomY = b.prevPos.y + ctx._rA.y - rad;
  const curBottomY = wy - rad;
  const isStandFoot =
    ctx.mode === 'ACTIVE_STAND' &&
    (b === ctx.bodies[SEG.L_SHIN] || b === ctx.bodies[SEG.R_SHIN]);
  const floorY = sampleLocalGround(
    ctx,
    wx,
    wz,
    Math.max(curBottomY, prevBottomY),
    isStandFoot ? 0.30 : 0.045,
    isStandFoot ? 0.08 : 0.03,
    ctx._floorNormalTmp
  );
  const fnY = ctx._floorNormalTmp.ny;
  const fnZ = ctx._floorNormalTmp.nz;
  const distAboveFloorPlane = (wy - floorY) * fnY;
  if (distAboveFloorPlane < rad) {
    const pen = rad - distAboveFloorPlane;
    b.touchedGround = true;

    if (recordImpact && (ctx.mode === 'LIMP' || ctx.mode === 'GET_UP')) {
      const probeInward = -(b.preVel.y * fnY + b.preVel.z * fnZ);
      const comInward = -(ctx._comVel.y * fnY + ctx._comVel.z * fnZ);
      recordRagdollImpact(ctx, b, probeInward);
      if (comInward > 4.2 && comInward > ctx.impactPeakSpeed) {
        ctx.impactPeakSpeed = comInward;
      }
    }

    applyWorldPushToPoint(ctx, b, ctx._rA, 0, fnY, fnZ, pen);
  }

  // 2. Nearby box walls/obstacles (skip individual stair risers inside stairRamp corridor; bevel top 6cm lip)
  for (let i = 0; i < ctx.nearbyColliders.length; i++) {
    const box = ctx.nearbyColliders[i];
    if (box.isStairStep && wy >= box.minY - 0.05) {
      continue;
    }
    if (wy + rad <= box.minY || wy - rad >= box.maxY) continue;
    if (wy - rad >= box.maxY - 0.045) continue;
    if (isStandFoot && box.maxY <= ctx.lastGroundCheckY + 0.32) continue;

    const cx = THREE.MathUtils.clamp(wx, box.minX, box.maxX);
    const cz = THREE.MathUtils.clamp(wz, box.minZ, box.maxZ);
    const bevelTop = wy >= box.maxY - 0.06;
    const cy = bevelTop ? THREE.MathUtils.clamp(wy, box.minY, box.maxY) : wy;
    const dx = wx - cx;
    const dy = wy - cy;
    const dz = wz - cz;
    const dSq = dx * dx + dy * dy + dz * dz;
    if (dSq < rad * rad) {
      let nx = 0;
      let ny = 0;
      let nz = 0;
      let pen = 0;
      if (dSq > 1e-8) {
        const d = Math.sqrt(dSq);
        nx = dx / d;
        ny = dy / d;
        nz = dz / d;
        pen = rad - d;
      } else {
        const penL = Math.abs(wx - box.minX);
        const penR = Math.abs(box.maxX - wx);
        const penF = Math.abs(wz - box.minZ);
        const penB = Math.abs(box.maxZ - wz);
        const m = Math.min(penL, penR, penF, penB);
        if (m === penL) nx = -1;
        else if (m === penR) nx = 1;
        else if (m === penF) nz = -1;
        else nz = 1;
        pen = rad + m;
      }

      b.touchedCollider = true;
      if (recordImpact && (ctx.mode === 'LIMP' || ctx.mode === 'GET_UP')) {
        const inwardSpd = -(b.preVel.x * nx + b.preVel.y * ny + b.preVel.z * nz);
        const comInward = -(ctx._comVel.x * nx + ctx._comVel.y * ny + ctx._comVel.z * nz);
        recordRagdollImpact(ctx, b, inwardSpd);
        if (comInward > 4.2 && comInward > ctx.impactPeakSpeed) {
          ctx.impactPeakSpeed = comInward;
        }
      }

      applyWorldPushToPoint(ctx, b, ctx._rA, nx, ny, nz, pen);
    }
  }

  // 2b. Swinging door contacts (ragdolls & active standing ragdolls push & collide with doors)
  for (let i = 0; i < ctx.doors.length; i++) {
    const door = ctx.doors[i];
    if (wy + rad <= door.baseY || wy - rad >= door.baseY + door.height) continue;

    const c = Math.cos(door.angle);
    const s = Math.sin(door.angle);
    const leafX = door.closedDirX * c + door.closedDirZ * s;
    const leafZ = -door.closedDirX * s + door.closedDirZ * c;
    const normX = leafZ;
    const normZ = -leafX;

    const relX = wx - door.hingeX;
    const relZ = wz - door.hingeZ;
    const proj = relX * leafX + relZ * leafZ;
    const rProj = THREE.MathUtils.clamp(proj, 0, door.width);
    const closestX = door.hingeX + leafX * rProj;
    const closestZ = door.hingeZ + leafZ * rProj;
    const dx = wx - closestX;
    const dz = wz - closestZ;
    const dist = Math.hypot(dx, dz);
    const minDist = rad + door.thickness * 0.5;

    if (dist < minDist) {
      b.touchedCollider = true;
      const sideSign = relX * normX + relZ * normZ >= 0 ? 1 : -1;
      const nx = dist > 1e-5 ? dx / dist : normX * sideSign;
      const nz = dist > 1e-5 ? dz / dist : normZ * sideSign;
      const pen = minDist - dist;
      const pushAlongNorm = -(nx * normX + nz * normZ);
      const leverage = Math.max(0.28, rProj);
      const doorVelIntoBody = door.angularVel * rProj * (nx * normX + nz * normZ);

      if (recordImpact && (ctx.mode === 'LIMP' || ctx.mode === 'GET_UP')) {
        const inwardSpd = -(b.preVel.x * nx + b.preVel.z * nz) + Math.max(0, doorVelIntoBody);
        recordRagdollImpact(ctx, b, inwardSpd);
      }

      let swung = false;
      if (rProj > 0.12 && Math.abs(pushAlongNorm) > 0.2) {
        const prevAngle = door.angle;
        const massFactor = THREE.MathUtils.clamp(0.065 / Math.max(0.02, b.invMass), 0.18, 1.0);
        const swingStep = (pushAlongNorm * pen * 0.72 * massFactor) / leverage;
        door.angle = THREE.MathUtils.clamp(prevAngle + swingStep, door.minAngle, door.maxAngle);
        door.pivot.rotation.y = door.angle;
        swung = Math.abs(door.angle - prevAngle) > 1e-5;

        const inwardSpeed = -(b.preVel.x * nx + b.preVel.z * nz);
        if (inwardSpeed > 0.1) {
          const targetAngVel = (pushAlongNorm * inwardSpeed * 0.95 * massFactor) / leverage;
          if (pushAlongNorm > 0) {
            door.angularVel = Math.max(door.angularVel, targetAngVel);
          } else {
            door.angularVel = Math.min(door.angularVel, targetAngVel);
          }
        }
      }

      if (doorVelIntoBody > 1.8) {
        b.vel.x += nx * doorVelIntoBody * 0.55;
        b.vel.z += nz * doorVelIntoBody * 0.55;
        if (ctx.mode === 'GET_UP' && doorVelIntoBody > 2.4 && ctx.getUpBumpCooldown <= 0) {
          ctx.getUpBumpCooldown = 0.25;
          tryInterruptGetUp(
            ctx,
            nx * doorVelIntoBody * 1.4,
            0.2,
            nz * doorVelIntoBody * 1.4,
            doorVelIntoBody * 1.1
          );
        }
      }

      const c2 = Math.cos(door.angle);
      const s2 = Math.sin(door.angle);
      const leafX2 = door.closedDirX * c2 + door.closedDirZ * s2;
      const leafZ2 = -door.closedDirX * s2 + door.closedDirZ * c2;
      const normX2 = leafZ2;
      const normZ2 = -leafX2;
      const relX2 = wx - door.hingeX;
      const relZ2 = wz - door.hingeZ;
      const r2 = THREE.MathUtils.clamp(relX2 * leafX2 + relZ2 * leafZ2, 0, door.width);
      const cx2 = door.hingeX + leafX2 * r2;
      const cz2 = door.hingeZ + leafZ2 * r2;
      const dx2 = wx - cx2;
      const dz2 = wz - cz2;
      const dist2 = Math.hypot(dx2, dz2);
      if (dist2 < minDist) {
        const sideSign2 = relX2 * normX2 + relZ2 * normZ2 >= 0 ? 1 : -1;
        const nx2 = dist2 > 1e-5 ? dx2 / dist2 : normX2 * sideSign2;
        const nz2 = dist2 > 1e-5 ? dz2 / dist2 : normZ2 * sideSign2;
        const remPen = minDist - dist2;
        applyWorldPushToPoint(ctx, b, ctx._rA, nx2, 0, nz2, swung ? remPen * 0.85 : remPen);
      }
    }
  }

  // 3. Arena perimeter bounds (matches world.ts perimeter walls at ±48, inner face ±47.4)
  if (wx < -47.35 + rad) {
    b.touchedCollider = true;
    if (recordImpact) recordRagdollImpact(ctx, b, -b.preVel.x);
    applyWorldPushToPoint(ctx, b, ctx._rA, 1, 0, 0, -47.35 + rad - wx);
  } else if (wx > 47.35 - rad) {
    b.touchedCollider = true;
    if (recordImpact) recordRagdollImpact(ctx, b, b.preVel.x);
    applyWorldPushToPoint(ctx, b, ctx._rA, -1, 0, 0, wx - (47.35 - rad));
  }
  if (wz < -47.35 + rad) {
    b.touchedCollider = true;
    if (recordImpact) recordRagdollImpact(ctx, b, -b.preVel.z);
    applyWorldPushToPoint(ctx, b, ctx._rA, 0, 0, 1, -47.35 + rad - wz);
  } else if (wz > 47.35 - rad) {
    b.touchedCollider = true;
    if (recordImpact) recordRagdollImpact(ctx, b, b.preVel.z);
    applyWorldPushToPoint(ctx, b, ctx._rA, 0, 0, -1, wz - (47.35 - rad));
  }
}

export function resolveSweeperGeometryContacts(ctx: RagdollInternalContext): void {
  if (ctx.sweepers.length === 0) return;
  for (let sIdx = 0; sIdx < ctx.sweepers.length; sIdx++) {
    const sw = ctx.sweepers[sIdx];
    const armDirX = Math.cos(sw.angle);
    const armDirZ = -Math.sin(sw.angle);
    const armY = sw.baseY + sw.armHeight;

    for (let i = 0; i < SEG_COUNT; i++) {
      const b = ctx.bodies[i];
      const segVert = b.radius + 0.04;
      if (Math.abs(b.pos.y - armY) > sw.armRadius + segVert) continue;

      const relX = b.pos.x - sw.x;
      const relZ = b.pos.z - sw.z;
      const proj = THREE.MathUtils.clamp(relX * armDirX + relZ * armDirZ, -0.70, sw.armLength);
      const cx = sw.x + armDirX * proj;
      const cz = sw.z + armDirZ * proj;
      const barRad = proj < -0.25 ? 0.20 : proj < 0 ? 0.14 : sw.armRadius;
      const dx = b.pos.x - cx;
      const dy = b.pos.y - armY;
      const dz = b.pos.z - cz;
      const dist = Math.hypot(dx, dy, dz);
      const minD = b.radius + barRad;
      if (dist < minD) {
        b.touchedCollider = true;
        const tanSign = sw.angularSpeed >= 0 ? 1 : -1;
        const tanX = -Math.sin(sw.angle) * tanSign * (proj >= 0 ? 1 : -1);
        const tanZ = -Math.cos(sw.angle) * tanSign * (proj >= 0 ? 1 : -1);
        const nx = dist > 1e-4 ? dx / dist : tanX;
        const ny = dist > 1e-4 ? dy / dist : 0;
        const nz = dist > 1e-4 ? dz / dist : tanZ;
        const pen = minD - dist;
        const tipSpd = Math.abs(sw.angularSpeed * proj);
        const barVx = tanX * tipSpd;
        const barVz = tanZ * tipSpd;
        const relInward = -((b.preVel.x - barVx) * nx + b.preVel.y * ny + (b.preVel.z - barVz) * nz);
        recordRagdollImpact(ctx, b, relInward);
        b.pos.x += nx * pen;
        b.pos.y += ny * pen;
        b.pos.z += nz * pen;
      }
    }
  }
}

export function applySweeperImpulses(ctx: RagdollInternalContext): void {
  if (ctx.sweepers.length === 0) return;
  for (let sIdx = 0; sIdx < ctx.sweepers.length; sIdx++) {
    const sw = ctx.sweepers[sIdx];
    const armDirX = Math.cos(sw.angle);
    const armDirZ = -Math.sin(sw.angle);
    const armY = sw.baseY + sw.armHeight;
    let hitCount = 0;
    let avgVelX = 0;
    let avgVelZ = 0;
    let maxTipSpd = 0;

    for (let i = 0; i < SEG_COUNT; i++) {
      const b = ctx.bodies[i];
      const barRad = sw.armRadius + 0.03;
      if (Math.abs(b.pos.y - armY) > barRad + b.radius + 0.05) continue;
      const relX = b.pos.x - sw.x;
      const relZ = b.pos.z - sw.z;
      const proj = THREE.MathUtils.clamp(relX * armDirX + relZ * armDirZ, -0.70, sw.armLength);
      if (Math.abs(proj) < sw.postRadius * 0.7) continue;
      const cx = sw.x + armDirX * proj;
      const cz = sw.z + armDirZ * proj;
      const dist = Math.hypot(b.pos.x - cx, b.pos.y - armY, b.pos.z - cz);
      if (dist < b.radius + barRad) {
        const dirSign = proj >= 0 ? 1 : -1;
        const tanSign = (sw.angularSpeed >= 0 ? 1 : -1) * dirSign;
        const tanX = -Math.sin(sw.angle) * tanSign;
        const tanZ = -Math.cos(sw.angle) * tanSign;
        const tipSpd = Math.abs(sw.angularSpeed * proj);
        const intoArm = b.vel.x * tanX + b.vel.z * tanZ;
        recordRagdollImpact(ctx, b, tipSpd - intoArm);
        if (intoArm < tipSpd * 0.92) {
          const kick = tipSpd * 1.05 - intoArm;
          b.vel.x += tanX * kick * 0.65;
          b.vel.z += tanZ * kick * 0.65;
          b.vel.y += Math.min(1.4, tipSpd * 0.16);
          b.angVel.x += tanZ * tipSpd * 1.1;
          b.angVel.z -= tanX * tipSpd * 1.1;
          hitCount++;
          avgVelX += tanX * tipSpd;
          avgVelZ += tanZ * tipSpd;
          if (tipSpd > maxTipSpd) maxTipSpd = tipSpd;
        }
      }
    }

    if (hitCount > 0 && maxTipSpd > 1.2) {
      ctx.limpSettleTimer = 0;
      if (ctx.sweeperHitCooldown <= 0) {
        ctx.sweeperHitCooldown = 0.35;
        const ax = avgVelX / hitCount;
        const az = avgVelZ / hitCount;
        if (ctx.mode === 'GET_UP') {
          tryInterruptGetUp(ctx, ax, 0.55, az, Math.max(2.6, maxTipSpd));
        } else if (ctx.mode === 'ACTIVE_STAND' && maxTipSpd >= 2.2) {
          ctx.standBalanceDeficit = Math.min(1.5, ctx.standBalanceDeficit + 0.85);
          applyStandingImpulse(ctx, ax, 0.4, az, maxTipSpd * 1.45, false, undefined, 'STOMACH');
        }
      }
    }
  }
}

export function solveAllWorldContacts(ctx: RagdollInternalContext): void {
  // Pelvis (COM + hips)
  const pel = ctx.bodies[SEG.PELVIS];
  solveProbeWorldContact(ctx, pel, ctx._ptZero, 0.115, true);
  solveProbeWorldContact(ctx, pel, ctx._vecPelvisToLHip, 0.088, true);
  solveProbeWorldContact(ctx, pel, ctx._vecPelvisToRHip, 0.088, true);

  // Chest (center + lower/upper/shoulders)
  const ch = ctx.bodies[SEG.CHEST];
  solveProbeWorldContact(ctx, ch, ctx._ptZero, 0.135, true);
  solveProbeWorldContact(ctx, ch, ctx._ptChestBot, 0.132, true);
  solveProbeWorldContact(ctx, ch, ctx._ptChestTop, 0.138, true);
  solveProbeWorldContact(ctx, ch, ctx._vecChestToLSh, 0.078, true);
  solveProbeWorldContact(ctx, ch, ctx._vecChestToRSh, 0.078, true);

  // Head (skull center + crown + chin)
  const hd = ctx.bodies[SEG.HEAD];
  solveProbeWorldContact(ctx, hd, ctx._ptZero, 0.115, true);
  solveProbeWorldContact(ctx, hd, ctx._ptHeadCrown, 0.095, true);
  solveProbeWorldContact(ctx, hd, ctx._ptHeadChin, 0.078, true);

  // Arms (midpoints + elbows + hands)
  solveProbeWorldContact(ctx, ctx.bodies[SEG.L_UPPER_ARM], ctx._ptZero, 0.052, true);
  solveProbeWorldContact(ctx, ctx.bodies[SEG.L_UPPER_ARM], ctx._vecUpperArmBot, 0.048, true);
  solveProbeWorldContact(ctx, ctx.bodies[SEG.L_FORE_ARM], ctx._ptZero, 0.044, true);
  solveProbeWorldContact(ctx, ctx.bodies[SEG.L_FORE_ARM], ctx._ptHandEnd, 0.036, true);
  solveProbeWorldContact(ctx, ctx.bodies[SEG.R_UPPER_ARM], ctx._ptZero, 0.052, true);
  solveProbeWorldContact(ctx, ctx.bodies[SEG.R_UPPER_ARM], ctx._vecUpperArmBot, 0.048, true);
  solveProbeWorldContact(ctx, ctx.bodies[SEG.R_FORE_ARM], ctx._ptZero, 0.044, true);
  solveProbeWorldContact(ctx, ctx.bodies[SEG.R_FORE_ARM], ctx._ptHandEnd, 0.036, true);

  // Legs (midpoints + knees + ankles + toes)
  solveProbeWorldContact(ctx, ctx.bodies[SEG.L_THIGH], ctx._ptZero, 0.072, true);
  solveProbeWorldContact(ctx, ctx.bodies[SEG.L_THIGH], ctx._vecThighBot, 0.064, true);
  solveProbeWorldContact(ctx, ctx.bodies[SEG.L_SHIN], ctx._ptZero, 0.058, true);
  solveProbeWorldContact(ctx, ctx.bodies[SEG.L_SHIN], ctx._ptFootAnkle, 0.068, true);
  solveProbeWorldContact(ctx, ctx.bodies[SEG.L_SHIN], ctx._ptFootToe, 0.044, true);
  solveProbeWorldContact(ctx, ctx.bodies[SEG.R_THIGH], ctx._ptZero, 0.072, true);
  solveProbeWorldContact(ctx, ctx.bodies[SEG.R_THIGH], ctx._vecThighBot, 0.064, true);
  solveProbeWorldContact(ctx, ctx.bodies[SEG.R_SHIN], ctx._ptZero, 0.058, true);
  solveProbeWorldContact(ctx, ctx.bodies[SEG.R_SHIN], ctx._ptFootAnkle, 0.068, true);
  solveProbeWorldContact(ctx, ctx.bodies[SEG.R_SHIN], ctx._ptFootToe, 0.044, true);

  resolveSweeperGeometryContacts(ctx);
}
