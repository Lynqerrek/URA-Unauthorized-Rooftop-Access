import * as THREE from 'three';
import {
  MAX_ANG_SPEED,
  MAX_LIN_SPEED,
  RagdollInternalContext,
  RigidSegment,
  SEG,
  SEG_COUNT,
} from './types';

export function computeCenterOfMass(ctx: RagdollInternalContext): void {
  let totalMass = 0;
  ctx._comPos.set(0, 0, 0);
  ctx._comVel.set(0, 0, 0);
  for (let i = 0; i < SEG_COUNT; i++) {
    const b = ctx.bodies[i];
    const m = 1 / b.invMass;
    totalMass += m;
    ctx._comPos.addScaledVector(b.pos, m);
    ctx._comVel.addScaledVector(b.vel, m);
  }
  const invM = 1 / totalMass;
  ctx._comPos.multiplyScalar(invM);
  ctx._comVel.multiplyScalar(invM);
}

export function applyJointTorqueToward(
  ctx: RagdollInternalContext,
  parentIdx: number,
  childIdx: number,
  targetLocalEulerX: number,
  targetLocalEulerY: number,
  targetLocalEulerZ: number,
  stiffness: number,
  damping: number,
  dt: number,
  maxTorque = 16
): void {
  const a = ctx.bodies[parentIdx];
  const b = ctx.bodies[childIdx];

  // Desired world quat = a.quat * targetLocalQuat
  ctx._euler.set(targetLocalEulerX, targetLocalEulerY, targetLocalEulerZ, 'XYZ');
  ctx._q1.setFromEuler(ctx._euler);
  ctx._q2.multiplyQuaternions(a.quat, ctx._q1);

  // Rotation from b.quat to targetWorld (_q2) = _q2 * inv(b.quat)
  ctx._qRel.copy(b.quat).invert();
  ctx._qRel.premultiply(ctx._q2);
  if (ctx._qRel.w < 0) {
    ctx._qRel.set(-ctx._qRel.x, -ctx._qRel.y, -ctx._qRel.z, -ctx._qRel.w);
  }

  const sinHalf = Math.hypot(ctx._qRel.x, ctx._qRel.y, ctx._qRel.z);
  if (sinHalf > 1e-4) {
    const ang = 2 * Math.atan2(sinHalf, THREE.MathUtils.clamp(ctx._qRel.w, -1, 1));
    const s = (ang * stiffness) / sinHalf;
    ctx._v1.set(ctx._qRel.x * s, ctx._qRel.y * s, ctx._qRel.z * s);
  } else {
    ctx._v1.set(0, 0, 0);
  }

  // Add relative angular velocity damping
  ctx._v1.x -= (b.angVel.x - a.angVel.x) * damping;
  ctx._v1.y -= (b.angVel.y - a.angVel.y) * damping;
  ctx._v1.z -= (b.angVel.z - a.angVel.z) * damping;

  const mag = ctx._v1.length();
  if (mag > maxTorque) {
    ctx._v1.multiplyScalar(maxTorque / mag);
  }

  const wSum = a.invInertia + b.invInertia;
  const impulseScale = dt / wSum;
  b.angVel.addScaledVector(ctx._v1, b.invInertia * impulseScale);
  a.angVel.addScaledVector(ctx._v1, -a.invInertia * impulseScale);
}

export function applyViscousJointDamping(
  ctx: RagdollInternalContext,
  parentIdx: number,
  childIdx: number,
  damping: number,
  dt: number
): void {
  const a = ctx.bodies[parentIdx];
  const b = ctx.bodies[childIdx];
  ctx._v1.subVectors(a.angVel, b.angVel);
  const fac = 1 - Math.exp(-damping * dt);
  const wSum = a.invInertia + b.invInertia;
  b.angVel.addScaledVector(ctx._v1, (b.invInertia / wSum) * fac);
  a.angVel.addScaledVector(ctx._v1, -(a.invInertia / wSum) * fac);
}

export function orientBodyToQuat(
  ctx: RagdollInternalContext,
  b: RigidSegment,
  targetQ: THREE.Quaternion,
  k: number,
  c: number,
  dt: number
): void {
  ctx._qRel.copy(b.quat).invert();
  ctx._qRel.premultiply(targetQ);
  if (ctx._qRel.w < 0) ctx._qRel.set(-ctx._qRel.x, -ctx._qRel.y, -ctx._qRel.z, -ctx._qRel.w);
  const sH = Math.hypot(ctx._qRel.x, ctx._qRel.y, ctx._qRel.z);
  if (sH > 1e-4) {
    const ang = 2 * Math.atan2(sH, THREE.MathUtils.clamp(ctx._qRel.w, -1, 1));
    const sc = (ang * k) / sH;
    ctx._v1.set(
      ctx._qRel.x * sc - c * b.angVel.x,
      ctx._qRel.y * sc - c * b.angVel.y,
      ctx._qRel.z * sc - c * b.angVel.z
    );
  } else {
    ctx._v1.set(-c * b.angVel.x, -c * b.angVel.y, -c * b.angVel.z);
  }
  const m = ctx._v1.length();
  if (m > 42) ctx._v1.multiplyScalar(42 / m);
  b.angVel.addScaledVector(ctx._v1, dt);
}

export function integratePredict(ctx: RagdollInternalContext, dt: number): void {
  for (let i = 0; i < SEG_COUNT; i++) {
    const b = ctx.bodies[i];
    b.preVel.copy(b.vel);
    b.prevPos.copy(b.pos);
    b.prevQuat.copy(b.quat);
    b.touchedGround = false;
    b.touchedCollider = false;

    b.pos.addScaledVector(b.vel, dt);

    // Explicit quaternion integration: q += 0.5 * [angVel, 0] * q * dt
    const hdt = 0.5 * dt;
    ctx._qDelta.set(b.angVel.x * hdt, b.angVel.y * hdt, b.angVel.z * hdt, 0).multiply(b.quat);
    b.quat.x += ctx._qDelta.x;
    b.quat.y += ctx._qDelta.y;
    b.quat.z += ctx._qDelta.z;
    b.quat.w += ctx._qDelta.w;
    b.quat.normalize();
  }
}

export function applyBodyDeltaQuat(
  ctx: RagdollInternalContext,
  b: RigidSegment,
  wx: number,
  wy: number,
  wz: number
): void {
  // Clamp per-iteration rotation magnitude to guarantee unconditional stability
  const lenSq = wx * wx + wy * wy + wz * wz;
  if (lenSq < 1e-12) return;
  let scale = 0.5;
  if (lenSq > 0.0625) {
    // max 0.25 rad per iteration
    scale = (0.25 / Math.sqrt(lenSq)) * 0.5;
  }
  ctx._qDelta.set(wx * scale, wy * scale, wz * scale, 0).multiply(b.quat);
  b.quat.x += ctx._qDelta.x;
  b.quat.y += ctx._qDelta.y;
  b.quat.z += ctx._qDelta.z;
  b.quat.w += ctx._qDelta.w;
  b.quat.normalize();
}

export function solveBallJoint(
  ctx: RagdollInternalContext,
  idxA: number,
  localA: THREE.Vector3,
  idxB: number,
  localB: THREE.Vector3
): void {
  const a = ctx.bodies[idxA];
  const b = ctx.bodies[idxB];

  ctx._rA.copy(localA).applyQuaternion(a.quat);
  ctx._rB.copy(localB).applyQuaternion(b.quat);
  ctx._pA.copy(a.pos).add(ctx._rA);
  ctx._pB.copy(b.pos).add(ctx._rB);

  ctx._dp.subVectors(ctx._pB, ctx._pA);
  const dist = ctx._dp.length();
  if (dist < 1e-6) return;

  ctx._dp.divideScalar(dist); // n = (pB - pA) / dist
  ctx._cA.crossVectors(ctx._rA, ctx._dp);
  ctx._cB.crossVectors(ctx._rB, ctx._dp);

  const wA = a.invMass + ctx._cA.lengthSq() * a.invInertia;
  const wB = b.invMass + ctx._cB.lengthSq() * b.invInertia;
  const wSum = wA + wB;
  if (wSum <= 1e-8) return;

  const corr = dist / wSum;

  a.pos.addScaledVector(ctx._dp, corr * a.invMass);
  b.pos.addScaledVector(ctx._dp, -corr * b.invMass);

  const aI = corr * a.invInertia;
  const bI = -corr * b.invInertia;
  applyBodyDeltaQuat(ctx, a, ctx._cA.x * aI, ctx._cA.y * aI, ctx._cA.z * aI);
  applyBodyDeltaQuat(ctx, b, ctx._cB.x * bI, ctx._cB.y * bI, ctx._cB.z * bI);
}

function applyAngularPairCorrection(
  ctx: RagdollInternalContext,
  a: RigidSegment,
  b: RigidSegment,
  wx: number,
  wy: number,
  wz: number,
  relax: number
): void {
  const wSum = a.invInertia + b.invInertia;
  if (wSum <= 1e-8) return;
  const fB = (b.invInertia / wSum) * relax;
  const fA = (-a.invInertia / wSum) * relax;
  applyBodyDeltaQuat(ctx, b, wx * fB, wy * fB, wz * fB);
  applyBodyDeltaQuat(ctx, a, wx * fA, wy * fA, wz * fA);
}

export function solveHingeJoint(
  ctx: RagdollInternalContext,
  idxA: number,
  idxB: number,
  minAngle: number,
  maxAngle: number
): void {
  const a = ctx.bodies[idxA];
  const b = ctx.bodies[idxB];

  // 1. Align hinge local +X axes (eliminates sideways twist/wobble at knees and elbows)
  ctx._aX.copy(ctx._axisX).applyQuaternion(a.quat);
  ctx._bX.copy(ctx._axisX).applyQuaternion(b.quat);
  ctx._dTheta.crossVectors(ctx._bX, ctx._aX);
  applyAngularPairCorrection(ctx, a, b, ctx._dTheta.x, ctx._dTheta.y, ctx._dTheta.z, 0.72);

  // 2. Clamp 1-DOF flexion angle around hinge axis +X
  ctx._aX.copy(ctx._axisX).applyQuaternion(a.quat);
  ctx._aDown.copy(ctx._axisDown).applyQuaternion(a.quat);
  ctx._bDown.copy(ctx._axisDown).applyQuaternion(b.quat);

  // Project bDown perpendicular to aX
  ctx._bDown.addScaledVector(ctx._aX, -ctx._bDown.dot(ctx._aX));
  if (ctx._bDown.lengthSq() < 1e-6) return;
  ctx._bDown.normalize();

  ctx._v1.crossVectors(ctx._aDown, ctx._bDown);
  const phi = Math.atan2(ctx._v1.dot(ctx._aX), ctx._aDown.dot(ctx._bDown));
  if (phi < minAngle || phi > maxAngle) {
    const target = THREE.MathUtils.clamp(phi, minAngle, maxAngle);
    const err = target - phi;
    applyAngularPairCorrection(
      ctx,
      a,
      b,
      ctx._aX.x * err,
      ctx._aX.y * err,
      ctx._aX.z * err,
      0.85
    );
  }
}

export function solveConeTwistJoint(
  ctx: RagdollInternalContext,
  idxA: number,
  idxB: number,
  boneAxis: THREE.Vector3,
  maxFrontRad: number,
  maxBackRad: number,
  maxOutRad: number,
  maxInRad: number,
  sideSign: number, // +1 for left limbs, -1 for right limbs, 0 for centered spine/neck
  minTwist: number,
  maxTwist: number
): void {
  const a = ctx.bodies[idxA];
  const b = ctx.bodies[idxB];

  // qRel = inv(a.quat) * b.quat
  ctx._qRel.copy(a.quat).invert().multiply(b.quat);
  if (ctx._qRel.w < 0) {
    ctx._qRel.set(-ctx._qRel.x, -ctx._qRel.y, -ctx._qRel.z, -ctx._qRel.w);
  }

  // 1. Directional asymmetric swing cone in parent A local space
  ctx._v1.copy(boneAxis).applyQuaternion(ctx._qRel); // current child axis in A local frame
  const fwdDot = ctx._v1.z;
  const leftDot = ctx._v1.x;
  const alongDot = ctx._v1.dot(boneAxis);

  const maxSinFront = Math.sin(maxFrontRad);
  const maxSinBack = Math.sin(maxBackRad);
  const minLeft = sideSign > 0 ? -Math.sin(maxInRad) : sideSign < 0 ? -Math.sin(maxOutRad) : -Math.sin(maxOutRad);
  const maxLeft = sideSign > 0 ? Math.sin(maxOutRad) : sideSign < 0 ? Math.sin(maxInRad) : Math.sin(maxOutRad);

  let clampedFwd = THREE.MathUtils.clamp(fwdDot, -maxSinBack, maxSinFront);
  let clampedLeft = THREE.MathUtils.clamp(leftDot, minLeft, maxLeft);

  const latSq = clampedFwd * clampedFwd + clampedLeft * clampedLeft;
  const maxAngle = Math.max(maxFrontRad, maxBackRad, maxOutRad, maxInRad);
  const minAlong = Math.cos(maxAngle);

  if (latSq > 0.99 || alongDot < minAlong) {
    const maxLat = Math.sqrt(Math.max(0.001, 1 - minAlong * minAlong));
    if (latSq > maxLat * maxLat) {
      const s = maxLat / Math.sqrt(latSq);
      clampedFwd *= s;
      clampedLeft *= s;
    }
  }

  const clampedAlongMag = Math.sqrt(Math.max(0, 1 - clampedFwd * clampedFwd - clampedLeft * clampedLeft));
  const signedAlong =
    alongDot < minAlong
      ? minAlong
      : alongDot >= 0
      ? clampedAlongMag
      : Math.max(minAlong, -clampedAlongMag);

  ctx._v2
    .set(clampedLeft, boneAxis.y >= 0 ? signedAlong : -signedAlong, clampedFwd)
    .normalize();

  if (ctx._v1.distanceToSquared(ctx._v2) > 1e-5) {
    ctx._v3.crossVectors(ctx._v1, ctx._v2);
    const sinA = ctx._v3.length();
    if (sinA > 1e-5) {
      const ang = Math.atan2(sinA, THREE.MathUtils.clamp(ctx._v1.dot(ctx._v2), -1, 1));
      ctx._v3.multiplyScalar(ang / sinA).applyQuaternion(a.quat);
      applyAngularPairCorrection(ctx, a, b, ctx._v3.x, ctx._v3.y, ctx._v3.z, 0.72);
    }
  }

  // 2. Twist limit around boneAxis
  ctx._qRel.copy(a.quat).invert().multiply(b.quat);
  if (ctx._qRel.w < 0) {
    ctx._qRel.set(-ctx._qRel.x, -ctx._qRel.y, -ctx._qRel.z, -ctx._qRel.w);
  }
  const proj =
    ctx._qRel.x * boneAxis.x + ctx._qRel.y * boneAxis.y + ctx._qRel.z * boneAxis.z;
  ctx._qTwist.set(boneAxis.x * proj, boneAxis.y * proj, boneAxis.z * proj, ctx._qRel.w);
  const tLen = ctx._qTwist.length();
  if (tLen > 1e-5) {
    ctx._qTwist.normalize();
    const tProj =
      ctx._qTwist.x * boneAxis.x + ctx._qTwist.y * boneAxis.y + ctx._qTwist.z * boneAxis.z;
    const twist = 2 * Math.atan2(tProj, THREE.MathUtils.clamp(ctx._qTwist.w, -1, 1));
    if (twist < minTwist || twist > maxTwist) {
      const target = THREE.MathUtils.clamp(twist, minTwist, maxTwist);
      const err = target - twist;
      ctx._v4.copy(boneAxis).applyQuaternion(b.quat).multiplyScalar(err);
      applyAngularPairCorrection(ctx, a, b, ctx._v4.x, ctx._v4.y, ctx._v4.z, 0.72);
    }
  }
}

export function solveSelfCollisions(ctx: RagdollInternalContext): void {
  // Only lightweight limb-vs-limb & wrist-vs-chest clearances that never fight spinal/hip rods
  const pushApart = (
    idxA: number,
    locA: THREE.Vector3,
    idxB: number,
    locB: THREE.Vector3,
    minDist: number
  ) => {
    const a = ctx.bodies[idxA];
    const b = ctx.bodies[idxB];
    ctx._rA.copy(locA).applyQuaternion(a.quat);
    ctx._rB.copy(locB).applyQuaternion(b.quat);
    ctx._pA.copy(a.pos).add(ctx._rA);
    ctx._pB.copy(b.pos).add(ctx._rB);
    ctx._dp.subVectors(ctx._pB, ctx._pA);
    const d = ctx._dp.length();
    if (d < minDist && d > 1e-5) {
      const pen = minDist - d;
      ctx._dp.divideScalar(d);
      ctx._cA.crossVectors(ctx._rA, ctx._dp);
      ctx._cB.crossVectors(ctx._rB, ctx._dp);
      const wA = a.invMass + ctx._cA.lengthSq() * a.invInertia;
      const wB = b.invMass + ctx._cB.lengthSq() * b.invInertia;
      const corr = (pen * 0.55) / (wA + wB);
      a.pos.addScaledVector(ctx._dp, -corr * a.invMass);
      b.pos.addScaledVector(ctx._dp, corr * b.invMass);
    }
  };

  pushApart(SEG.L_THIGH, ctx._ptZero, SEG.R_THIGH, ctx._ptZero, 0.16);
  pushApart(SEG.L_SHIN, ctx._ptFootAnkle, SEG.R_SHIN, ctx._ptFootAnkle, 0.14);

  // Keep forearms, hands, elbows, and upper arms from clipping into the chest and pelvis
  pushApart(SEG.CHEST, ctx._ptZero, SEG.L_FORE_ARM, ctx._ptHandEnd, 0.21);
  pushApart(SEG.CHEST, ctx._ptZero, SEG.R_FORE_ARM, ctx._ptHandEnd, 0.21);
  pushApart(SEG.CHEST, ctx._ptZero, SEG.L_FORE_ARM, ctx._ptZero, 0.21);
  pushApart(SEG.CHEST, ctx._ptZero, SEG.R_FORE_ARM, ctx._ptZero, 0.21);
  pushApart(SEG.CHEST, ctx._ptChestTop, SEG.L_FORE_ARM, ctx._ptHandEnd, 0.19);
  pushApart(SEG.CHEST, ctx._ptChestTop, SEG.R_FORE_ARM, ctx._ptHandEnd, 0.19);
  pushApart(SEG.CHEST, ctx._ptChestBot, SEG.L_FORE_ARM, ctx._ptZero, 0.20);
  pushApart(SEG.CHEST, ctx._ptChestBot, SEG.R_FORE_ARM, ctx._ptZero, 0.20);
  pushApart(SEG.CHEST, ctx._ptChestBot, SEG.L_UPPER_ARM, ctx._vecUpperArmBot, 0.19);
  pushApart(SEG.CHEST, ctx._ptChestBot, SEG.R_UPPER_ARM, ctx._vecUpperArmBot, 0.19);
  pushApart(SEG.PELVIS, ctx._ptZero, SEG.L_FORE_ARM, ctx._ptHandEnd, 0.20);
  pushApart(SEG.PELVIS, ctx._ptZero, SEG.R_FORE_ARM, ctx._ptHandEnd, 0.20);
  pushApart(SEG.PELVIS, ctx._ptZero, SEG.L_FORE_ARM, ctx._ptZero, 0.19);
  pushApart(SEG.PELVIS, ctx._ptZero, SEG.R_FORE_ARM, ctx._ptZero, 0.19);
}

export function solveXPBDConstraints(
  ctx: RagdollInternalContext,
  solveWorldContacts: (ctx: RagdollInternalContext) => void
): void {
  const iterations = 5;
  for (let it = 0; it < iterations; it++) {
    // 1. Exact ball-and-socket pivot constraints
    solveBallJoint(ctx, SEG.PELVIS, ctx._vecPelvisToLumbar, SEG.CHEST, ctx._vecChestToLumbar);
    solveBallJoint(ctx, SEG.CHEST, ctx._vecChestToNeck, SEG.HEAD, ctx._vecHeadToNeck);
    solveBallJoint(ctx, SEG.CHEST, ctx._vecChestToLSh, SEG.L_UPPER_ARM, ctx._vecUpperArmTop);
    solveBallJoint(ctx, SEG.L_UPPER_ARM, ctx._vecUpperArmBot, SEG.L_FORE_ARM, ctx._vecForeArmTop);
    solveBallJoint(ctx, SEG.CHEST, ctx._vecChestToRSh, SEG.R_UPPER_ARM, ctx._vecUpperArmTop);
    solveBallJoint(ctx, SEG.R_UPPER_ARM, ctx._vecUpperArmBot, SEG.R_FORE_ARM, ctx._vecForeArmTop);
    solveBallJoint(ctx, SEG.PELVIS, ctx._vecPelvisToLHip, SEG.L_THIGH, ctx._vecThighTop);
    solveBallJoint(ctx, SEG.L_THIGH, ctx._vecThighBot, SEG.L_SHIN, ctx._vecShinTop);
    solveBallJoint(ctx, SEG.PELVIS, ctx._vecPelvisToRHip, SEG.R_THIGH, ctx._vecThighTop);
    solveBallJoint(ctx, SEG.R_THIGH, ctx._vecThighBot, SEG.R_SHIN, ctx._vecShinTop);

    // 2. Anatomical angular joint limits
    solveConeTwistJoint(ctx, SEG.PELVIS, SEG.CHEST, ctx._axisUp, 0.72, 0.42, 0.5, 0.5, 0, -0.45, 0.45);
    solveConeTwistJoint(ctx, SEG.CHEST, SEG.HEAD, ctx._axisUp, 0.76, 0.58, 0.62, 0.62, 0, -0.72, 0.72);
    solveConeTwistJoint(ctx, SEG.CHEST, SEG.L_UPPER_ARM, ctx._axisDown, 1.85, 1.05, 2.05, 0.9, 1, -1.05, 1.05);
    solveConeTwistJoint(ctx, SEG.CHEST, SEG.R_UPPER_ARM, ctx._axisDown, 1.85, 1.05, 2.05, 0.9, -1, -1.05, 1.05);
    solveConeTwistJoint(ctx, SEG.PELVIS, SEG.L_THIGH, ctx._axisDown, 1.9, 0.48, 0.88, 0.3, 1, -0.45, 0.45);
    solveConeTwistJoint(ctx, SEG.PELVIS, SEG.R_THIGH, ctx._axisDown, 1.9, 0.48, 0.88, 0.3, -1, -0.45, 0.45);

    // 1-DOF Elbow & Knee hinges (never hyperextend backward!)
    solveHingeJoint(ctx, SEG.L_UPPER_ARM, SEG.L_FORE_ARM, -2.35, -0.05);
    solveHingeJoint(ctx, SEG.R_UPPER_ARM, SEG.R_FORE_ARM, -2.35, -0.05);
    solveHingeJoint(ctx, SEG.L_THIGH, SEG.L_SHIN, 0.05, 2.42);
    solveHingeJoint(ctx, SEG.R_THIGH, SEG.R_SHIN, 0.05, 2.42);

    // 3. Minimal clean limb clearances
    solveSelfCollisions(ctx);

    // 4. Rigid-body floor & obstacle contacts
    solveWorldContacts(ctx);
  }

  // Final pivot & world-contact clamp so zero floor penetration or gap appears
  solveBallJoint(ctx, SEG.PELVIS, ctx._vecPelvisToLumbar, SEG.CHEST, ctx._vecChestToLumbar);
  solveBallJoint(ctx, SEG.CHEST, ctx._vecChestToNeck, SEG.HEAD, ctx._vecHeadToNeck);
  solveBallJoint(ctx, SEG.CHEST, ctx._vecChestToLSh, SEG.L_UPPER_ARM, ctx._vecUpperArmTop);
  solveBallJoint(ctx, SEG.L_UPPER_ARM, ctx._vecUpperArmBot, SEG.L_FORE_ARM, ctx._vecForeArmTop);
  solveBallJoint(ctx, SEG.CHEST, ctx._vecChestToRSh, SEG.R_UPPER_ARM, ctx._vecUpperArmTop);
  solveBallJoint(ctx, SEG.R_UPPER_ARM, ctx._vecUpperArmBot, SEG.R_FORE_ARM, ctx._vecForeArmTop);
  solveBallJoint(ctx, SEG.PELVIS, ctx._vecPelvisToLHip, SEG.L_THIGH, ctx._vecThighTop);
  solveBallJoint(ctx, SEG.L_THIGH, ctx._vecThighBot, SEG.L_SHIN, ctx._vecShinTop);
  solveBallJoint(ctx, SEG.PELVIS, ctx._vecPelvisToRHip, SEG.R_THIGH, ctx._vecThighTop);
  solveBallJoint(ctx, SEG.R_THIGH, ctx._vecThighBot, SEG.R_SHIN, ctx._vecShinTop);
  solveWorldContacts(ctx);
}

export function commitVelocities(ctx: RagdollInternalContext, dt: number): void {
  const invDt = 1 / dt;
  const twoInvDt = 2 / dt;

  for (let i = 0; i < SEG_COUNT; i++) {
    const b = ctx.bodies[i];
    b.vel.subVectors(b.pos, b.prevPos).multiplyScalar(invDt);

    // angVel = (2 / dt) * (quat * prevQuat^-1).xyz
    ctx._q1.copy(b.prevQuat).invert();
    ctx._q2.multiplyQuaternions(b.quat, ctx._q1);
    if (ctx._q2.w < 0) {
      b.angVel.set(-ctx._q2.x * twoInvDt, -ctx._q2.y * twoInvDt, -ctx._q2.z * twoInvDt);
    } else {
      b.angVel.set(ctx._q2.x * twoInvDt, ctx._q2.y * twoInvDt, ctx._q2.z * twoInvDt);
    }

    if (
      !Number.isFinite(b.vel.x) ||
      !Number.isFinite(b.vel.y) ||
      !Number.isFinite(b.vel.z) ||
      !Number.isFinite(b.angVel.x) ||
      !Number.isFinite(b.angVel.y) ||
      !Number.isFinite(b.angVel.z)
    ) {
      b.pos.copy(b.prevPos);
      b.quat.copy(b.prevQuat);
      b.vel.set(0, 0, 0);
      b.angVel.set(0, 0, 0);
      continue;
    }

    if (b.touchedGround) {
      // GTA 5 velocity-dependent ground friction: fast impacts slide & tumble before Coulomb friction settles
      const maxBounce =
        ctx.mode === 'LIMP' && b.preVel.y < -5.5
          ? Math.min(0.28, -b.preVel.y * 0.032)
          : 0.015;
      if (b.vel.y > maxBounce) {
        b.vel.y = maxBounce;
      }
      const hSpd = Math.hypot(b.vel.x, b.vel.z);
      const slideT = THREE.MathUtils.clamp((hSpd - 0.8) / 3.5, 0, 1);
      const dragLin = Math.exp(-THREE.MathUtils.lerp(8.8, 3.4, slideT) * dt);
      const dragAng = Math.exp(-THREE.MathUtils.lerp(9.6, 3.8, slideT) * dt);
      b.vel.x *= dragLin;
      b.vel.z *= dragLin;
      b.angVel.multiplyScalar(dragAng);

      // Sleep settle threshold eliminates micro-jitter on floor
      if (b.vel.lengthSq() < 0.045 && b.angVel.lengthSq() < 0.25) {
        b.vel.multiplyScalar(0.62);
        b.angVel.multiplyScalar(0.62);
      }
    } else if (b.touchedCollider) {
      // Prevent stair edges, curbs, or box corners from inventing upward launch velocities
      const maxUp = Math.max(b.preVel.y + 0.15, 0.25);
      if (b.vel.y > maxUp) {
        b.vel.y = maxUp;
      }
    } else {
      const maxUp = Math.max(b.preVel.y + 0.8, 1.5);
      if (b.vel.y > maxUp) {
        b.vel.y = maxUp;
      }
    }

    const sp = b.vel.length();
    if (sp > MAX_LIN_SPEED) {
      b.vel.multiplyScalar(MAX_LIN_SPEED / sp);
    }
    const asp = b.angVel.length();
    if (asp > MAX_ANG_SPEED) {
      b.angVel.multiplyScalar(MAX_ANG_SPEED / asp);
    }
  }
}
