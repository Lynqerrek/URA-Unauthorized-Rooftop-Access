import * as THREE from 'three';

/**
 * Pure, engine-portable Foot Kinetics Gait Solver.
 *
 * Generates ground-relative foot target offsets (in character-local space:
 * +X = left, +Y = up, +Z = forward), ankle pitch/yaw, and stance/swing weights
 * for any 2D movement vector (moveFwd, moveLeft), including:
 *   - Forward walk / crouch walk
 *   - Backward walk / crouch walk (toe-first contact -> flat -> heel push-off)
 *   - Sideways strafe left/right (wide stance bias + swing arc to prevent ankle collision)
 *   - All 45-degree diagonals
 *
 * Ready for direct translation to s&box C# (IK / AnimGraph foot locking) or other engines.
 */

export interface FootKineticParams {
  /** Gait cycle phase in radians; left foot uses phase, right foot uses phase + PI */
  gaitPhase: number;
  /** +1 for left foot, -1 for right foot */
  sideSign: 1 | -1;
  /** Normalized forward/back movement in character space (+1 fwd, -1 back) */
  moveFwd: number;
  /** Normalized left/right movement in character space (+1 left, -1 right) */
  moveLeft: number;
  /** Amplitude scalar (0..1.1) based on movement speed */
  amplitude: number;
  /** True during crouch locomotion */
  crouching: boolean;
  /** Forward/back half-stride length (meters) */
  strideFwd: number;
  /** Backward half-stride length (meters) */
  strideBack: number;
  /** Sideways half-stride length (meters) */
  strideSide: number;
  /** Base lateral half-width between left & right feet (meters) */
  stanceHalfWidth: number;
  /** Peak vertical foot lift during swing phase (meters) */
  swingHeight: number;
  /** Normalized ground/stair slope along travel direction (+ = ascending, - = descending) */
  stairSlope?: number;
  /** Fraction of gait cycle spent in stance (default 0.56 walk; ~0.42 run; ~0.35 sprint) */
  dutyStance?: number;
  /** 0 = walk, 1 = run/sprint dynamics (sharper knee drive, higher swing lift, flight phase) */
  runMix?: number;
}

export interface FootKineticSample {
  /** Local X offset from CharacterRoot (+X left) */
  localX: number;
  /** Local Z offset from CharacterRoot (+Z forward) */
  localZ: number;
  /** Vertical clearance above the ground plane (meters) */
  liftY: number;
  /** Desired world/root-relative ankle pitch (radians, + = toe down, - = toe up) */
  footPitch: number;
  /** Desired root-relative ankle yaw (radians) */
  footYaw: number;
  /** 1 during flat ground stance, smoothly dropping to 0 during mid-swing */
  stanceWeight: number;
  /** Normalized swing phase 0..1 when airborne, 0 during stance */
  swingProgress: number;
}

export const DEFAULT_DUTY_STANCE = 0.56;

/**
 * Computes the gait frequency (rad/s) whose stance sweep speed matches ground travel speed,
 * ensuring planted feet sweep backward at the exact locomotion velocity without sliding.
 */
export function computeSpeedMatchedGaitFreq(
  speed: number,
  moveFwd: number,
  moveLeft: number,
  strideFwd: number,
  strideBack: number,
  strideSide: number,
  dutyStance = DEFAULT_DUTY_STANCE,
  amplitude = 1
): number {
  const sagStride = (moveFwd >= 0 ? strideFwd : strideBack) * amplitude;
  const effHalfStride = Math.max(
    0.12,
    Math.hypot(moveFwd * sagStride, moveLeft * strideSide * amplitude)
  );
  return (Math.PI * dutyStance * Math.max(0.15, speed)) / effHalfStride;
}

export function computeFootKineticStep(
  params: FootKineticParams,
  out: FootKineticSample
): FootKineticSample {
  const {
    gaitPhase,
    sideSign,
    moveFwd,
    moveLeft,
    amplitude,
    crouching,
    strideFwd,
    strideBack,
    strideSide,
    stanceHalfWidth,
    swingHeight,
    stairSlope = 0,
    dutyStance = DEFAULT_DUTY_STANCE,
    runMix = 0,
  } = params;

  const duty = THREE.MathUtils.clamp(dutyStance, 0.28, 0.72);
  const runAmt = THREE.MathUtils.clamp(runMix, 0, 1);
  const phaseOffset = sideSign > 0 ? 0 : Math.PI;
  const u = (((gaitPhase + phaseOffset) / (Math.PI * 2)) % 1 + 1) % 1;

  const fwdPos = Math.max(0, moveFwd);
  const backPos = Math.max(0, -moveFwd);
  const strafeMag = THREE.MathUtils.clamp(Math.abs(moveLeft), 0, 1);

  const ascend = THREE.MathUtils.clamp(stairSlope * 1.9, 0, 1);
  const descend = THREE.MathUtils.clamp(-stairSlope * 1.9, 0, 1);
  const stairMag = Math.max(ascend, descend);

  // Shorten stride slightly on stairs so feet stay centered on stair treads instead of overstepping risers
  const stairStrideScale = 1 - stairMag * 0.2;
  const effSwingHeight = swingHeight * (1 + ascend * 0.52 + descend * 0.24);

  // Widening stance width when strafing guarantees left/right sneakers never cross or clip
  const effHalfWidth =
    stanceHalfWidth + strafeMag * (crouching ? 0.055 : 0.088 + runAmt * 0.042);
  const sagStride = (moveFwd >= 0 ? strideFwd : strideBack) * amplitude * stairStrideScale;
  const latStride = strideSide * amplitude * stairStrideScale;

  const pushOffPeak =
    (crouching ? 0.018 : 0.028 + runAmt * 0.024) * amplitude * (1 - strafeMag * 0.45);

  let h = 0; // +1 = leading placement, -1 = trailing push-off
  let liftY = 0;
  let stanceWeight = 1;
  let swingProgress = 0;
  let footPitch = 0;

  if (u < duty) {
    const s = u / duty;
    h = THREE.MathUtils.lerp(1, -1, s);

    // Late-stance heel peel as weight transfers to opposite foot
    const pushOff = THREE.MathUtils.smoothstep(s, 0.72, 1.0);
    liftY = pushOff * pushOffPeak;
    stanceWeight = 1 - pushOff * 0.28;

    // Flatten initial contact pitch on stairs so sole plants squarely onto the tread
    const heelStrikeScale = (1 - stairMag * 0.72) * (1 - runAmt * 0.25);
    const pushToeAngle = 0.32 + runAmt * 0.16;
    const fwdPitch =
      -0.25 * heelStrikeScale * (1 - THREE.MathUtils.smoothstep(s, 0, 0.24)) +
      pushToeAngle * THREE.MathUtils.smoothstep(s, 0.68, 1.0);

    // Backward walk: toe-first contact (+pitch) -> flat -> gentle heel lift (-pitch)
    const backPitch =
      0.22 * heelStrikeScale * (1 - THREE.MathUtils.smoothstep(s, 0, 0.26)) -
      0.16 * THREE.MathUtils.smoothstep(s, 0.7, 1.0);

    const crouchPitchScale = crouching ? 0.72 : 1.0;
    footPitch =
      (fwdPos * fwdPitch + backPos * backPitch) * amplitude * crouchPitchScale +
      strafeMag * 0.03 * Math.sin(s * Math.PI);
  } else {
    const w = (u - duty) / (1 - duty);
    swingProgress = w;
    const swingT = THREE.MathUtils.smoothstep(w, 0, 1);
    h = THREE.MathUtils.lerp(-1, 1, swingT);

    // Steep initial lift clears the floor cleanly; running skews peak slightly earlier for athletic knee drive
    const arcPhase = runAmt > 0 ? THREE.MathUtils.lerp(w, Math.pow(w, 0.84), runAmt) : w;
    const arc = Math.sin(arcPhase * Math.PI);
    const arcLift = Math.pow(arc, 0.68) * effSwingHeight * Math.max(0.55, amplitude);
    const startContinuity = pushOffPeak * (1 - THREE.MathUtils.smoothstep(w, 0, 0.34));
    liftY = Math.max(startContinuity, arcLift);

    stanceWeight = Math.max(
      0,
      1 - THREE.MathUtils.smoothstep(w, 0, 0.16) + THREE.MathUtils.smoothstep(w, 0.84, 1.0)
    );

    // Ascending stairs: keep toe slightly up (-pitch) mid-swing to clear nosing, then flatten to 0 on tread
    // Descending stairs: reach down gently with ball/toe before flattening onto lower tread
    const flatFwdSwing =
      THREE.MathUtils.lerp(0.24 + runAmt * 0.18, -0.24 - runAmt * 0.06, swingT) +
      (0.1 + runAmt * 0.12) * Math.sin(w * Math.PI);
    const stairAscendPitch = -0.18 * Math.sin(w * Math.PI);
    const stairDescendPitch = 0.14 * Math.sin(w * Math.PI);
    const fwdSwingPitch =
      flatFwdSwing * (1 - stairMag * 0.7) +
      ascend * stairAscendPitch +
      descend * stairDescendPitch;

    const backSwingPitch =
      THREE.MathUtils.lerp(-0.15, 0.22, swingT) * (1 - stairMag * 0.5) -
      0.08 * Math.sin(w * Math.PI);

    const crouchPitchScale = crouching ? 0.72 : 1.0;
    footPitch = (fwdPos * fwdSwingPitch + backPos * backSwingPitch) * amplitude * crouchPitchScale;
  }

  // Forward/backward foot placement along Z, plus subtle anti-collision forward arc during sideways swing
  const strafeSwingArcZ =
    swingProgress > 0
      ? Math.sin(swingProgress * Math.PI) * (0.056 + runAmt * 0.03) * strafeMag * amplitude
      : 0;

  // Keep a small natural sagittal stagger even in pure strafe so steps feel athletic
  const localZ =
    moveFwd * sagStride * h +
    strafeSwingArcZ +
    (crouching ? 0.04 : 0.015);

  const localX = sideSign * effHalfWidth + moveLeft * latStride * h;

  // Turn foot slightly outward naturally, with subtle lead-foot angle when strafing
  const baseTurnout = sideSign * (crouching ? 0.12 : 0.065);
  const strafeTurnout = moveLeft * 0.12 * strafeMag;
  const footYaw = baseTurnout + strafeTurnout;

  out.localX = localX;
  out.localZ = localZ;
  out.liftY = liftY;
  out.footPitch = footPitch;
  out.footYaw = footYaw;
  out.stanceWeight = stanceWeight;
  out.swingProgress = swingProgress;
  return out;
}
