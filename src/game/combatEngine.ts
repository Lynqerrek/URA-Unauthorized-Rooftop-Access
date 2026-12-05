import * as THREE from 'three';
import {
  normalizeAngle,
  PHYSICS_CONSTANTS,
  PhysicsEngine,
  shortestAngleDiff,
} from './physicsEngine';
import {
  FightingDummy,
  HitBodyPart,
  HitBodyPartPoints,
  PunchStrikeType,
} from './types';

const { PLAYER_RADIUS } = PHYSICS_CONSTANTS;

export const HIT_BODY_PARTS: readonly HitBodyPart[] = [
  'HEAD',
  'CHEST',
  'STOMACH',
  'L_ARM',
  'R_ARM',
  'L_LEG',
  'R_LEG',
];

export function createHitBodyPartPoints(): HitBodyPartPoints {
  return {
    HEAD: new THREE.Vector3(),
    CHEST: new THREE.Vector3(),
    STOMACH: new THREE.Vector3(),
    L_ARM: new THREE.Vector3(),
    R_ARM: new THREE.Vector3(),
    L_LEG: new THREE.Vector3(),
    R_LEG: new THREE.Vector3(),
  };
}

export const PUNCH_BODY_DAMAGE_TABLE: Record<PunchStrikeType, Record<HitBodyPart, number>> = {
  JAB: { HEAD: 8, CHEST: 7, STOMACH: 6, L_ARM: 4, R_ARM: 4, L_LEG: 5, R_LEG: 5 },
  RIGHT_CROSS: { HEAD: 15, CHEST: 16, STOMACH: 14, L_ARM: 8, R_ARM: 8, L_LEG: 9, R_LEG: 9 },
  RIGHT_BODY_CROSS: { HEAD: 12, CHEST: 16, STOMACH: 18, L_ARM: 8, R_ARM: 8, L_LEG: 9, R_LEG: 9 },
  LEFT_HOOK: { HEAD: 17, CHEST: 11, STOMACH: 9, L_ARM: 8, R_ARM: 9, L_LEG: 9, R_LEG: 9 },
  RIGHT_HOOK: { HEAD: 20, CHEST: 13, STOMACH: 10, L_ARM: 9, R_ARM: 8, L_LEG: 10, R_LEG: 10 },
  LEFT_BODY_HOOK: { HEAD: 10, CHEST: 11, STOMACH: 19, L_ARM: 7, R_ARM: 8, L_LEG: 11, R_LEG: 11 },
  RIGHT_BODY_HOOK: { HEAD: 11, CHEST: 12, STOMACH: 20, L_ARM: 8, R_ARM: 7, L_LEG: 12, R_LEG: 12 },
  LEFT_SHOVEL_HOOK: { HEAD: 18, CHEST: 14, STOMACH: 21, L_ARM: 8, R_ARM: 9, L_LEG: 10, R_LEG: 10 },
  LEFT_UPPERCUT: { HEAD: 19, CHEST: 11, STOMACH: 15, L_ARM: 7, R_ARM: 7, L_LEG: 8, R_LEG: 8 },
  RIGHT_UPPERCUT: { HEAD: 22, CHEST: 13, STOMACH: 16, L_ARM: 8, R_ARM: 8, L_LEG: 9, R_LEG: 9 },
  LEFT_OVERHAND: { HEAD: 21, CHEST: 14, STOMACH: 10, L_ARM: 10, R_ARM: 11, L_LEG: 10, R_LEG: 10 },
  RIGHT_OVERHAND: { HEAD: 24, CHEST: 15, STOMACH: 11, L_ARM: 12, R_ARM: 10, L_LEG: 11, R_LEG: 11 },
  LEFT_ELBOW: { HEAD: 18, CHEST: 13, STOMACH: 12, L_ARM: 10, R_ARM: 10, L_LEG: 9, R_LEG: 9 },
  RIGHT_ELBOW: { HEAD: 20, CHEST: 15, STOMACH: 13, L_ARM: 11, R_ARM: 11, L_LEG: 10, R_LEG: 10 },
  FRONT_PUSH_KICK: { HEAD: 16, CHEST: 19, STOMACH: 21, L_ARM: 12, R_ARM: 12, L_LEG: 13, R_LEG: 13 },
  ROUNDHOUSE_KICK: { HEAD: 26, CHEST: 20, STOMACH: 22, L_ARM: 14, R_ARM: 14, L_LEG: 16, R_LEG: 16 },
  LOW_LEG_KICK: { HEAD: 10, CHEST: 12, STOMACH: 14, L_ARM: 9, R_ARM: 9, L_LEG: 22, R_LEG: 22 },
  CLINCH_KNEE: { HEAD: 22, CHEST: 18, STOMACH: 25, L_ARM: 11, R_ARM: 11, L_LEG: 14, R_LEG: 14 },
};

// Distance gates measured on horizontal capsule-to-capsule edgeGap (m)
export const STRIKE_RANGE_GATES: Record<PunchStrikeType, { minGap: number; maxGap: number }> = {
  LEFT_ELBOW: { minGap: 0.0, maxGap: 0.62 },
  RIGHT_ELBOW: { minGap: 0.0, maxGap: 0.62 },
  CLINCH_KNEE: { minGap: 0.0, maxGap: 0.88 },
  LEFT_UPPERCUT: { minGap: 0.0, maxGap: 0.88 },
  RIGHT_UPPERCUT: { minGap: 0.0, maxGap: 0.88 },
  LEFT_BODY_HOOK: { minGap: 0.0, maxGap: 1.06 },
  RIGHT_BODY_HOOK: { minGap: 0.0, maxGap: 1.06 },
  LEFT_SHOVEL_HOOK: { minGap: 0.0, maxGap: 1.08 },
  LEFT_HOOK: { minGap: 0.06, maxGap: 1.24 },
  RIGHT_HOOK: { minGap: 0.06, maxGap: 1.24 },
  LOW_LEG_KICK: { minGap: 0.12, maxGap: 1.72 },
  JAB: { minGap: 0.16, maxGap: 1.72 },
  RIGHT_BODY_CROSS: { minGap: 0.18, maxGap: 1.76 },
  RIGHT_CROSS: { minGap: 0.18, maxGap: 1.78 },
  LEFT_OVERHAND: { minGap: 0.28, maxGap: 1.84 },
  RIGHT_OVERHAND: { minGap: 0.28, maxGap: 1.84 },
  FRONT_PUSH_KICK: { minGap: 0.20, maxGap: 1.92 },
  ROUNDHOUSE_KICK: { minGap: 0.24, maxGap: 1.94 },
};

export interface CombatModeCheckContext {
  grounded: boolean;
  jumpLaunchPending: boolean;
  activeLadder: boolean;
  climbActive: boolean;
  ragdollActive: boolean;
  wallSlamActive: boolean;
  landHardActive: boolean;
  doorBargeActive: boolean;
  wasted: boolean;
}

export interface CombatContext extends CombatModeCheckContext {
  pos: THREE.Vector3;
  currentRotation: number;
  setRotation: (nextYaw: number) => void;
  crouching: boolean;
  stamina: number;
  exhaustedTimer: number;
  muscle: number;
  infiniteStamina: boolean;
  hasActiveMoveInput: boolean;
  lastMoveFwd: number;
  lastMoveLeft: number;
  camYaw: number;
  camPitch: number;
  camCurrentPos: THREE.Vector3;
  camCurrentLook: THREE.Vector3;
  leftHandJoint: THREE.Object3D;
  rightHandJoint: THREE.Object3D;
  leftElbowJoint: THREE.Object3D;
  rightElbowJoint: THREE.Object3D;
  leftFootJoint: THREE.Object3D;
  rightFootJoint: THREE.Object3D;
  rightKneeJoint: THREE.Object3D;
  qHeld?: boolean;
  eHeld?: boolean;
  onSpendStamina: (amount: number) => void;
  onClearIdleQuirk: () => void;
  onSpawnImpactFx: (x: number, y: number, z: number, strength: number) => void;
  onCameraImpactVel: (delta: number) => void;
}

/**
 * Unified Melee Combat Engine.
 * Manages boxing guard, slip/counter windows, directional combo selection, soft-lock targeting,
 * punch lunging, hit-stop, multi-part damage/knockback evaluation, and camera recoil kicks.
 */
export class CombatEngine {
  private readonly physics: PhysicsEngine;

  // Guard & Strike State
  public attackModeHeld = false;
  public attackModeActive = false;
  public punchTimer = 0;
  public punchDuration = 0.34;
  public punchType: PunchStrikeType = 'RIGHT_CROSS';
  public punchQueued = false;
  public punchQueuedKind: 'punch' | 'kick' = 'punch';
  public punchHitApplied = false;
  public punchComboWindowTimer = 0;
  public punchComboStep = 0;
  public punchOpenerCycle = 0;
  private kickOpenerCycle = 0;
  public punchLungeVelX = 0;
  public punchLungeVelZ = 0;
  public combatStrikeId = 0;
  public combatImpactSeq = 0;
  public combatImpactSide: 1 | -1 = -1;
  public combatImpactDirWorld = new THREE.Vector3();
  public combatImpactStrength = 0;
  public lockedTargetDummy: FightingDummy | null = null;
  public lockedTargetPart: HitBodyPart = 'HEAD';
  public lockedTargetWorld = new THREE.Vector3();
  public lockedTargetHeadWorld = new THREE.Vector3();
  public lockedTargetChestWorld = new THREE.Vector3();
  public lockedTargetParts: HitBodyPartPoints = createHitBodyPartPoints();
  public combatTargetLower = false;
  public punchHitStopTimer = 0;
  public punchStaminaDelay = 0;
  public camFovKick = 0;
  public camPunchRoll = 0;
  public camPunchRollVel = 0;
  public combatSlipDir: -1 | 0 | 1 = 0;
  public combatSlipTimer = 0;
  public lastSlipCounterWindow = 0;
  public lastSlipSide: -1 | 0 | 1 = 0;
  public combatComboCount = 0;
  public combatComboDamage = 0;
  public combatComboResetTimer = 0;
  public lastStrikeLandedType: PunchStrikeType | null = null;
  public lastStrikeLandedPart: HitBodyPart | null = null;
  public lastStrikeLandedDamage = 0;

  private readonly combatPartsTmp: HitBodyPartPoints = createHitBodyPartPoints();
  private readonly combatHeadTmp = new THREE.Vector3();
  private readonly combatChestTmp = new THREE.Vector3();
  private readonly combatCamFwdTmp = new THREE.Vector3();
  private readonly combatCandDirTmp = new THREE.Vector3();
  private readonly combatFistWorldTmp = new THREE.Vector3();
  private readonly combatKneeWorldTmp = new THREE.Vector3();
  private readonly combatShinWorldTmp = new THREE.Vector3();
  private readonly combatTipWorldTmp = new THREE.Vector3();
  private readonly combatImpactPtTmp = new THREE.Vector3();

  constructor(physics: PhysicsEngine) {
    this.physics = physics;
  }

  public reset(): void {
    this.attackModeHeld = false;
    this.punchStaminaDelay = 0;
    this.camFovKick = 0;
    this.camPunchRoll = 0;
    this.camPunchRollVel = 0;
    this.combatSlipDir = 0;
    this.combatSlipTimer = 0;
    this.lastSlipCounterWindow = 0;
    this.lastSlipSide = 0;
    this.combatComboCount = 0;
    this.combatComboDamage = 0;
    this.combatComboResetTimer = 0;
    this.lastStrikeLandedType = null;
    this.lastStrikeLandedPart = null;
    this.lastStrikeLandedDamage = 0;
    this.cancel();
  }

  public setAttackModeHeld(held: boolean): void {
    this.attackModeHeld = held;
  }

  public canEnterCombatMode(ctx: CombatModeCheckContext): boolean {
    return (
      ctx.grounded &&
      !ctx.jumpLaunchPending &&
      !ctx.activeLadder &&
      !ctx.climbActive &&
      !ctx.ragdollActive &&
      !ctx.wallSlamActive &&
      !ctx.landHardActive &&
      !ctx.doorBargeActive &&
      !ctx.wasted
    );
  }

  public cancel(): void {
    this.attackModeActive = false;
    this.punchTimer = 0;
    this.punchQueued = false;
    this.punchQueuedKind = 'punch';
    this.punchHitApplied = false;
    this.punchComboWindowTimer = 0;
    this.punchComboStep = 0;
    this.punchLungeVelX = 0;
    this.punchLungeVelZ = 0;
    this.punchHitStopTimer = 0;
    this.lockedTargetDummy = null;
    this.combatTargetLower = false;
    this.combatSlipDir = 0;
    this.combatSlipTimer = 0;
    this.lastSlipCounterWindow = 0;
    this.lastSlipSide = 0;
  }

  public handlePrimaryAttackPressed(ctx: CombatContext): void {
    if (!this.attackModeHeld || !this.canEnterCombatMode(ctx)) return;
    if (this.punchTimer > 0) {
      const p = 1 - this.punchTimer / Math.max(0.01, this.punchDuration);
      if (p >= 0.20) {
        this.punchQueued = true;
        this.punchQueuedKind = 'punch';
      }
    } else {
      const nextStrike = this.selectNextStrike(ctx, this.punchComboWindowTimer > 0);
      this.startPunch(ctx, nextStrike);
    }
  }

  public handleKickAttackPressed(ctx: CombatContext): void {
    if (!this.canEnterCombatMode(ctx)) return;
    if (this.punchTimer > 0) {
      const p = 1 - this.punchTimer / Math.max(0.01, this.punchDuration);
      if (p >= 0.20) {
        this.punchQueued = true;
        this.punchQueuedKind = 'kick';
      }
    } else {
      const nextKick = this.selectNextKickStrike(ctx);
      this.startPunch(ctx, nextKick);
    }
  }

  public handleSlipKeyPressed(slipDir: -1 | 1, ctx: CombatModeCheckContext): void {
    if (!this.attackModeHeld || !this.canEnterCombatMode(ctx)) return;
    this.combatSlipDir = slipDir;
    this.combatSlipTimer = 0.34;
    this.lastSlipSide = slipDir;
    this.lastSlipCounterWindow = 0.55;
  }

  public tickTimers(dt: number): void {
    if (this.punchComboWindowTimer > 0) {
      this.punchComboWindowTimer = Math.max(0, this.punchComboWindowTimer - dt);
    }
    if (this.punchStaminaDelay > 0) {
      this.punchStaminaDelay = Math.max(0, this.punchStaminaDelay - dt);
    }
    if (this.lastSlipCounterWindow > 0) {
      this.lastSlipCounterWindow = Math.max(0, this.lastSlipCounterWindow - dt);
      if (this.lastSlipCounterWindow === 0) {
        this.lastSlipSide = 0;
      }
    }
    if (this.combatComboResetTimer > 0) {
      this.combatComboResetTimer = Math.max(0, this.combatComboResetTimer - dt);
      if (this.combatComboResetTimer === 0) {
        this.combatComboCount = 0;
        this.combatComboDamage = 0;
      }
    }
  }

  public updateCameraRecoil(dt: number): void {
    const camRollAcc = -145 * this.camPunchRoll - 13.5 * this.camPunchRollVel;
    this.camPunchRollVel += camRollAcc * dt;
    this.camPunchRoll = THREE.MathUtils.clamp(
      this.camPunchRoll + this.camPunchRollVel * dt,
      -0.06,
      0.06
    );
    if (Math.abs(this.camPunchRoll) < 0.0005 && Math.abs(this.camPunchRollVel) < 0.005) {
      this.camPunchRoll = 0;
      this.camPunchRollVel = 0;
    }
    this.camFovKick = THREE.MathUtils.damp(this.camFovKick, 0, 12, dt);
  }

  public step(ctx: CombatContext, dt: number): void {
    if (!ctx.grounded || ctx.landHardActive || ctx.doorBargeActive || ctx.wasted) {
      this.cancel();
      return;
    }

    this.attackModeActive = this.attackModeHeld && this.canEnterCombatMode(ctx);
    if (this.attackModeActive || this.punchTimer > 0) {
      this.findCombatTarget(ctx);
    } else {
      this.lockedTargetDummy = null;
      this.combatTargetLower = false;
    }

    if (this.attackModeActive && this.punchTimer <= 0) {
      const qHeld = Boolean(ctx.qHeld);
      const eHeld = Boolean(ctx.eHeld);
      if (qHeld && !eHeld) {
        this.combatSlipDir = -1;
        this.lastSlipSide = -1;
        this.lastSlipCounterWindow = Math.max(this.lastSlipCounterWindow, 0.38);
      } else if (eHeld && !qHeld) {
        this.combatSlipDir = 1;
        this.lastSlipSide = 1;
        this.lastSlipCounterWindow = Math.max(this.lastSlipCounterWindow, 0.38);
      } else if (this.combatSlipTimer > 0) {
        this.combatSlipTimer = Math.max(0, this.combatSlipTimer - dt);
        if (this.combatSlipTimer === 0) {
          this.combatSlipDir = 0;
        }
      } else {
        this.combatSlipDir = 0;
      }
    } else {
      this.combatSlipDir = 0;
      this.combatSlipTimer = 0;
    }

    if (this.punchTimer > 0) {
      let combatDt = dt;
      if (this.punchHitStopTimer > 0) {
        this.punchHitStopTimer = Math.max(0, this.punchHitStopTimer - dt);
        combatDt = dt * 0.16;
      }

      this.punchTimer = Math.max(0, this.punchTimer - combatDt);
      const p = 1 - this.punchTimer / Math.max(0.01, this.punchDuration);
      const hitPeak =
        this.punchType === 'JAB'
          ? 0.24
          : this.punchType === 'RIGHT_ELBOW' || this.punchType === 'LEFT_ELBOW'
          ? 0.29
          : this.punchType === 'CLINCH_KNEE'
          ? 0.30
          : this.punchType === 'RIGHT_CROSS' || this.punchType === 'RIGHT_BODY_CROSS'
          ? 0.28
          : this.punchType === 'LEFT_SHOVEL_HOOK'
          ? 0.30
          : this.punchType === 'RIGHT_BODY_HOOK' || this.punchType === 'LEFT_BODY_HOOK'
          ? 0.31
          : this.punchType === 'RIGHT_UPPERCUT' || this.punchType === 'LEFT_UPPERCUT'
          ? 0.32
          : this.punchType === 'LOW_LEG_KICK'
          ? 0.33
          : this.punchType === 'FRONT_PUSH_KICK'
          ? 0.34
          : this.punchType === 'RIGHT_OVERHAND' ||
            this.punchType === 'LEFT_OVERHAND' ||
            this.punchType === 'ROUNDHOUSE_KICK'
          ? 0.37
          : 0.33;
      const isKickOrKnee =
        this.punchType === 'FRONT_PUSH_KICK' ||
        this.punchType === 'ROUNDHOUSE_KICK' ||
        this.punchType === 'LOW_LEG_KICK' ||
        this.punchType === 'CLINCH_KNEE';
      if (!this.punchHitApplied && p < hitPeak && this.lockedTargetDummy) {
        const toTargetYaw = Math.atan2(
          this.lockedTargetDummy.x - ctx.pos.x,
          this.lockedTargetDummy.z - ctx.pos.z
        );
        const trackYawDiff = shortestAngleDiff(ctx.currentRotation, toTargetYaw);
        const trackRate = isKickOrKnee ? 11.5 : 5.5;
        ctx.setRotation(
          normalizeAngle(
            ctx.currentRotation + trackYawDiff * Math.min(1, combatDt * trackRate)
          )
        );
      }
      if (!this.punchHitApplied && p >= hitPeak) {
        this.evaluatePunchImpact(ctx);
      }

      // Preserve punch lunge momentum into impact peak, then plant crisply
      const lungeDamp = p < hitPeak ? 3.8 : 14.0;
      this.punchLungeVelX = THREE.MathUtils.damp(this.punchLungeVelX, 0, lungeDamp, combatDt);
      this.punchLungeVelZ = THREE.MathUtils.damp(this.punchLungeVelZ, 0, lungeDamp, combatDt);

      // Prevent lunging inward through locked target capsule
      if (this.lockedTargetDummy) {
        const dx = this.lockedTargetDummy.x - ctx.pos.x;
        const dz = this.lockedTargetDummy.z - ctx.pos.z;
        const dist = Math.hypot(dx, dz);
        const minPocket = PLAYER_RADIUS + this.lockedTargetDummy.radius + 0.06;
        if (dist <= minPocket && dist > 1e-4) {
          const nx = dx / dist;
          const nz = dz / dist;
          const inward = this.punchLungeVelX * nx + this.punchLungeVelZ * nz;
          if (inward > 0) {
            this.punchLungeVelX -= nx * inward;
            this.punchLungeVelZ -= nz * inward;
          }
        }
      }

      if ((this.punchQueued && p >= 0.80) || this.punchTimer === 0) {
        const canChainStamina = ctx.infiniteStamina || ctx.exhaustedTimer <= 0;
        const canChainInput = this.attackModeHeld || this.punchQueuedKind === 'kick';
        const shouldChain =
          this.punchQueued && canChainInput && this.canEnterCombatMode(ctx) && canChainStamina;
        const queuedKind = this.punchQueuedKind;
        this.punchQueued = false;
        this.punchQueuedKind = 'punch';
        if (shouldChain) {
          const nextStrike =
            queuedKind === 'kick'
              ? this.selectNextKickStrike(ctx)
              : this.selectNextStrike(ctx, true);
          this.startPunch(ctx, nextStrike);
        } else if (this.punchTimer === 0) {
          this.punchLungeVelX = 0;
          this.punchLungeVelZ = 0;
        }
      }
    } else {
      this.punchHitStopTimer = 0;
      this.punchLungeVelX = 0;
      this.punchLungeVelZ = 0;
    }
  }

  public getSoftLockYaw(
    pos: THREE.Vector3,
    _currentRotation: number,
    camYaw: number,
    stationary: boolean
  ): number {
    let desiredYaw = camYaw;
    if (this.lockedTargetDummy) {
      const dx = this.lockedTargetDummy.x - pos.x;
      const dz = this.lockedTargetDummy.z - pos.z;
      const toTargetYaw = Math.atan2(dx, dz);
      const p =
        this.punchTimer > 0
          ? 1 - this.punchTimer / Math.max(0.01, this.punchDuration)
          : 1;
      const lockBias =
        this.punchTimer > 0 && p < 0.55
          ? stationary
            ? 0.74
            : 0.72
          : stationary
          ? 0.46
          : 0.42;
      desiredYaw = normalizeAngle(camYaw + shortestAngleDiff(camYaw, toTargetYaw) * lockBias);
    }
    return desiredYaw;
  }

  public getActiveCombatEdgeGap(pos: THREE.Vector3, currentRotation: number, crouching: boolean): number {
    if (this.lockedTargetDummy) {
      const dist = Math.hypot(
        this.lockedTargetDummy.x - pos.x,
        this.lockedTargetDummy.z - pos.z
      );
      return Math.max(0, dist - this.lockedTargetDummy.radius - PLAYER_RADIUS);
    }
    if (this.isDoorInElbowRange(pos, currentRotation, crouching)) {
      return 0.20;
    }
    // Open-air shadowboxing defaults to mid-boxing range (keeps close-only elbows out)
    return 0.66;
  }

  public getCombatRangeLabel(
    pos: THREE.Vector3,
    currentRotation: number,
    crouching: boolean
  ): string | undefined {
    if ((this.attackModeActive || this.punchTimer > 0) && this.lockedTargetDummy) {
      const gap = this.getActiveCombatEdgeGap(pos, currentRotation, crouching);
      return gap <= 0.44
        ? `In Pocket · ${gap.toFixed(2)}m`
        : gap <= 0.98
        ? `Boxing Range · ${gap.toFixed(2)}m`
        : `Outer Range · ${gap.toFixed(2)}m`;
    }
    return undefined;
  }

  public getPunchProgress(): number {
    return this.punchTimer > 0
      ? THREE.MathUtils.clamp(1 - this.punchTimer / Math.max(0.01, this.punchDuration), 0, 1)
      : 0;
  }

  public getCombatTargetWorld(): THREE.Vector3 | null {
    return (this.attackModeActive || this.punchTimer > 0) && this.lockedTargetDummy
      ? this.lockedTargetWorld
      : null;
  }

  public sampleDummyBodyParts(dummy: FightingDummy, out: HitBodyPartPoints): void {
    if (dummy.getCombatBodyPartPoints) {
      dummy.getCombatBodyPartPoints(out);
      return;
    }
    if (dummy.getCombatTargetPoints) {
      dummy.getCombatTargetPoints(this.combatHeadTmp, this.combatChestTmp);
    } else {
      this.combatHeadTmp.set(
        dummy.x + dummy.tiltX * 1.15,
        dummy.baseY + 1.54,
        dummy.z + dummy.tiltZ * 1.15
      );
      this.combatChestTmp.set(
        dummy.x + dummy.tiltX * 0.85,
        dummy.baseY + 1.16,
        dummy.z + dummy.tiltZ * 0.85
      );
    }
    out.HEAD.copy(this.combatHeadTmp);
    out.CHEST.copy(this.combatChestTmp);
    out.STOMACH.set(dummy.x + dummy.tiltX * 0.62, dummy.baseY + 0.90, dummy.z + dummy.tiltZ * 0.62);
    out.L_ARM.set(dummy.x + dummy.tiltX * 0.8, dummy.baseY + 1.14, dummy.z + dummy.tiltZ * 0.8 + 0.22);
    out.R_ARM.set(dummy.x + dummy.tiltX * 0.8, dummy.baseY + 1.14, dummy.z + dummy.tiltZ * 0.8 - 0.22);
    out.L_LEG.set(dummy.x + dummy.tiltX * 0.3, dummy.baseY + 0.46, dummy.z + dummy.tiltZ * 0.3 + 0.12);
    out.R_LEG.set(dummy.x + dummy.tiltX * 0.3, dummy.baseY + 0.46, dummy.z + dummy.tiltZ * 0.3 - 0.12);
  }

  private findCombatTarget(ctx: CombatContext): void {
    const dummies = this.physics.world.dummies;
    if (!dummies?.length) {
      this.lockedTargetDummy = null;
      this.combatTargetLower = false;
      return;
    }

    // Camera-aligned aim ray forward vector
    this.combatCamFwdTmp.subVectors(ctx.camCurrentLook, ctx.camCurrentPos);
    if (this.combatCamFwdTmp.lengthSq() < 1e-6) {
      const cosP = Math.cos(ctx.camPitch);
      this.combatCamFwdTmp.set(
        Math.sin(ctx.camYaw) * cosP,
        -Math.sin(ctx.camPitch),
        Math.cos(ctx.camYaw) * cosP
      );
    }
    this.combatCamFwdTmp.normalize();

    const fwdX = Math.sin(ctx.currentRotation);
    const fwdZ = Math.cos(ctx.currentRotation);

    let bestDummy: FightingDummy | null = null;
    let bestPart: HitBodyPart = 'HEAD';
    let bestScore = Infinity;
    let bestX = 0;
    let bestY = 0;
    let bestZ = 0;
    const bestParts = createHitBodyPartPoints();

    for (const dummy of dummies) {
      const dummyRag = dummy.getActiveRagdoll?.();
      const isRagdollRecovering = dummyRag?.mode === 'GET_UP';
      if (dummy.health <= 0 && !isRagdollRecovering) continue;
      if (dummy.baseY > ctx.pos.y + 2.0 || dummy.baseY + dummy.height < ctx.pos.y - 0.55) {
        continue;
      }

      const dx = dummy.x - ctx.pos.x;
      const dz = dummy.z - ctx.pos.z;
      const dist = Math.hypot(dx, dz);
      if (dist > 3.35) continue;

      this.sampleDummyBodyParts(dummy, this.combatPartsTmp);

      const playerDot = dist > 1e-4 ? (dx * fwdX + dz * fwdZ) / dist : 1;
      const stickyDummyBonus =
        dummy === this.lockedTargetDummy ? (this.punchTimer > 0 ? 0.28 : 0.10) : 0;

      // Evaluate all 7 body parts against camera cone while respecting player body facing
      for (const part of HIT_BODY_PARTS) {
        const pt = this.combatPartsTmp[part];
        this.combatCandDirTmp.subVectors(pt, ctx.camCurrentPos).normalize();
        const camDot = this.combatCandDirTmp.dot(this.combatCamFwdTmp);

        const inCamCone = camDot >= 0.72;
        const closeFallback =
          (dist <= 1.35 && playerDot >= 0.48 && camDot >= 0.45) ||
          ((isRagdollRecovering || pt.y < ctx.pos.y + 1.15) && dist <= 1.65 && playerDot >= 0.36 && camDot >= 0.34);
        if (!inCamCone && !closeFallback) continue;

        let partBias = 0;
        if (ctx.crouching) {
          partBias =
            part === 'STOMACH'
              ? -0.04
              : part === 'L_LEG' || part === 'R_LEG'
              ? -0.05
              : part === 'CHEST'
              ? 0.02
              : part === 'L_ARM' || part === 'R_ARM'
              ? 0.03
              : 0.14;
        } else {
          partBias =
            part === 'HEAD'
              ? 0
              : part === 'CHEST'
              ? 0.015
              : part === 'STOMACH'
              ? 0.03
              : part === 'L_ARM' || part === 'R_ARM'
              ? 0.042
              : 0.065;
        }
        const stickyPartBonus =
          dummy === this.lockedTargetDummy && part === this.lockedTargetPart ? 0.02 : 0;
        const score =
          (1 - camDot) * 2.4 + dist * 0.24 - stickyDummyBonus - stickyPartBonus + partBias;
        if (score < bestScore) {
          bestScore = score;
          bestDummy = dummy;
          bestPart = part;
          bestX = pt.x;
          bestY = pt.y;
          bestZ = pt.z;
          for (const copyPart of HIT_BODY_PARTS) {
            bestParts[copyPart].copy(this.combatPartsTmp[copyPart]);
          }
        }
      }
    }

    if (bestDummy) {
      this.lockedTargetDummy = bestDummy;
      this.lockedTargetPart = bestPart;
      for (const part of HIT_BODY_PARTS) {
        this.lockedTargetParts[part].copy(bestParts[part]);
      }
      this.lockedTargetHeadWorld.copy(bestParts.HEAD);
      this.lockedTargetChestWorld.copy(bestParts.CHEST);

      if (
        this.punchTimer > 0 &&
        this.punchType === 'LOW_LEG_KICK'
      ) {
        this.lockedTargetWorld.copy(
          bestPart === 'R_LEG' ? bestParts.R_LEG : bestParts.L_LEG
        );
      } else if (
        this.punchTimer > 0 &&
        (this.punchType === 'LEFT_BODY_HOOK' ||
          this.punchType === 'RIGHT_BODY_HOOK' ||
          this.punchType === 'LEFT_SHOVEL_HOOK' ||
          this.punchType === 'RIGHT_BODY_CROSS' ||
          this.punchType === 'CLINCH_KNEE' ||
          this.punchType === 'FRONT_PUSH_KICK') &&
        (bestPart === 'HEAD' || bestPart === 'CHEST')
      ) {
        this.lockedTargetWorld.copy(bestParts.STOMACH);
      } else if (
        this.punchTimer > 0 &&
        (this.punchType === 'LEFT_UPPERCUT' ||
          this.punchType === 'RIGHT_UPPERCUT' ||
          this.punchType === 'LEFT_OVERHAND' ||
          this.punchType === 'RIGHT_OVERHAND') &&
        bestPart === 'CHEST'
      ) {
        this.lockedTargetWorld.copy(bestParts.HEAD);
      } else {
        this.lockedTargetWorld.set(bestX, bestY, bestZ);
      }
      this.combatTargetLower =
        bestParts.HEAD.y - bestDummy.baseY < 1.44 || bestParts.HEAD.y < ctx.pos.y + 1.34;
    } else {
      this.lockedTargetDummy = null;
      this.combatTargetLower = false;
    }
  }

  private isDoorInElbowRange(pos: THREE.Vector3, currentRotation: number, crouching: boolean): boolean {
    const fwdX = Math.sin(currentRotation);
    const fwdZ = Math.cos(currentRotation);
    const heightMin = pos.y + 0.35;
    const heightMax = pos.y + (crouching ? 1.25 : 1.82);

    const probeX = pos.x + fwdX * 0.56;
    const probeZ = pos.z + fwdZ * 0.56;
    for (const door of this.physics.world.doors) {
      if (heightMax < door.baseY || heightMin > door.baseY + door.height) continue;
      const c = Math.cos(door.angle);
      const s = Math.sin(door.angle);
      const leafX = door.closedDirX * c + door.closedDirZ * s;
      const leafZ = -door.closedDirX * s + door.closedDirZ * c;
      const normX = leafZ;
      const normZ = -leafX;
      const relX = probeX - door.hingeX;
      const relZ = probeZ - door.hingeZ;
      const proj = relX * leafX + relZ * leafZ;
      const perp = relX * normX + relZ * normZ;
      if (proj >= 0.08 && proj <= door.width + 0.08 && Math.abs(perp) <= 0.36) {
        return true;
      }
    }
    return false;
  }

  private isStrikeAllowedAtGap(strike: PunchStrikeType, edgeGap: number): boolean {
    if (edgeGap > 1.62) {
      // Closing from outer range only permits long-reach straight/overhand/kick gap closers
      return (
        strike === 'JAB' ||
        strike === 'RIGHT_CROSS' ||
        strike === 'RIGHT_BODY_CROSS' ||
        strike === 'LEFT_OVERHAND' ||
        strike === 'RIGHT_OVERHAND' ||
        strike === 'FRONT_PUSH_KICK' ||
        strike === 'ROUNDHOUSE_KICK' ||
        strike === 'LOW_LEG_KICK'
      );
    }
    const gate = STRIKE_RANGE_GATES[strike];
    return edgeGap >= gate.minGap && edgeGap <= gate.maxGap;
  }

  private pickAllowedStrike(
    candidates: readonly PunchStrikeType[],
    edgeGap: number,
    startIdx: number
  ): PunchStrikeType | null {
    const len = candidates.length;
    for (let i = 0; i < len; i++) {
      const cand = candidates[(startIdx + i) % len];
      if (this.isStrikeAllowedAtGap(cand, edgeGap)) {
        return cand;
      }
    }
    return null;
  }

  private selectNextKickStrike(ctx: CombatContext): PunchStrikeType {
    this.findCombatTarget(ctx);
    const edgeGap = this.getActiveCombatEdgeGap(ctx.pos, ctx.currentRotation, ctx.crouching);
    if (ctx.crouching) {
      return 'LOW_LEG_KICK';
    }
    if (ctx.hasActiveMoveInput) {
      if (ctx.lastMoveFwd < -0.45) {
        return 'LOW_LEG_KICK';
      }
      if (Math.abs(ctx.lastMoveLeft) > 0.45) {
        return 'ROUNDHOUSE_KICK';
      }
      if (ctx.lastMoveFwd > 0.45 && edgeGap <= 0.62) {
        return 'CLINCH_KNEE';
      }
    }
    if (edgeGap <= 0.46) {
      const closeKicks: PunchStrikeType[] = ['CLINCH_KNEE', 'LOW_LEG_KICK', 'FRONT_PUSH_KICK'];
      const picked = closeKicks[this.kickOpenerCycle % closeKicks.length];
      this.kickOpenerCycle = (this.kickOpenerCycle + 1) % closeKicks.length;
      return picked;
    }
    const kickRotation: PunchStrikeType[] = [
      'FRONT_PUSH_KICK',
      'ROUNDHOUSE_KICK',
      'LOW_LEG_KICK',
      'ROUNDHOUSE_KICK',
    ];
    const picked = kickRotation[this.kickOpenerCycle % kickRotation.length];
    this.kickOpenerCycle = (this.kickOpenerCycle + 1) % kickRotation.length;
    return picked;
  }

  private selectNextStrike(ctx: CombatContext, isComboChain: boolean): PunchStrikeType {
    this.findCombatTarget(ctx);
    const edgeGap = this.getActiveCombatEdgeGap(ctx.pos, ctx.currentRotation, ctx.crouching);
    const upClose = edgeGap <= 0.52;
    if (!isComboChain || this.punchComboWindowTimer <= 0) {
      this.punchComboStep = 0;
    }

    const fallbackOrder: PunchStrikeType[] =
      edgeGap <= 0.52
        ? [
            'RIGHT_UPPERCUT',
            'LEFT_SHOVEL_HOOK',
            'CLINCH_KNEE',
            'RIGHT_ELBOW',
            'LEFT_BODY_HOOK',
            'LEFT_UPPERCUT',
            'LEFT_ELBOW',
            'RIGHT_BODY_HOOK',
            'RIGHT_HOOK',
            'LEFT_HOOK',
          ]
        : edgeGap <= 0.95
        ? [
            'RIGHT_HOOK',
            'LEFT_HOOK',
            'LEFT_SHOVEL_HOOK',
            'RIGHT_BODY_CROSS',
            'RIGHT_BODY_HOOK',
            'LEFT_BODY_HOOK',
            'RIGHT_CROSS',
            'JAB',
            'LOW_LEG_KICK',
            'FRONT_PUSH_KICK',
            'RIGHT_UPPERCUT',
            'LEFT_UPPERCUT',
            'RIGHT_OVERHAND',
            'LEFT_OVERHAND',
          ]
        : [
            'JAB',
            'RIGHT_CROSS',
            'FRONT_PUSH_KICK',
            'RIGHT_BODY_CROSS',
            'ROUNDHOUSE_KICK',
            'RIGHT_OVERHAND',
            'LEFT_OVERHAND',
            'LOW_LEG_KICK',
            'RIGHT_HOOK',
            'LEFT_HOOK',
          ];

    const resolveValid = (
      pool: readonly PunchStrikeType[],
      idx: number,
      advanceCombo: boolean
    ): PunchStrikeType => {
      const picked =
        this.pickAllowedStrike(pool, edgeGap, idx) ??
        this.pickAllowedStrike(fallbackOrder, edgeGap, this.punchComboStep) ??
        'JAB';
      if (advanceCombo) {
        this.punchComboStep = (this.punchComboStep + 1) % 12;
      }
      return picked;
    };

    // Authentic Slip-Counter priority immediately following Q / E head movement
    if (this.lastSlipCounterWindow > 0 && this.lastSlipSide !== 0) {
      if (this.lastSlipSide === -1) {
        const leftSlipCounters: PunchStrikeType[] = [
          'LEFT_SHOVEL_HOOK',
          'LEFT_HOOK',
          'LEFT_UPPERCUT',
          'LEFT_BODY_HOOK',
          'JAB',
        ];
        const idx = this.punchOpenerCycle;
        this.punchOpenerCycle = (this.punchOpenerCycle + 1) % leftSlipCounters.length;
        this.punchComboStep = 1;
        return resolveValid(leftSlipCounters, idx, false);
      }
      const rightSlipCounters: PunchStrikeType[] = [
        'RIGHT_CROSS',
        'RIGHT_BODY_CROSS',
        'RIGHT_UPPERCUT',
        'RIGHT_OVERHAND',
        'RIGHT_HOOK',
      ];
      const idx = this.punchOpenerCycle;
      this.punchOpenerCycle = (this.punchOpenerCycle + 1) % rightSlipCounters.length;
      this.punchComboStep = 2;
      return resolveValid(rightSlipCounters, idx, false);
    }

    // Lowered / staggered / floored targets invite rising Uppercuts, Shovel Hooks & Low Kicks
    if (this.combatTargetLower && this.lockedTargetDummy) {
      const uppercutPattern: PunchStrikeType[] = [
        'RIGHT_UPPERCUT',
        'LEFT_SHOVEL_HOOK',
        'LOW_LEG_KICK',
        'LEFT_UPPERCUT',
        'RIGHT_HOOK',
        'RIGHT_OVERHAND',
        'JAB',
      ];
      return resolveValid(uppercutPattern, this.punchComboStep, true);
    }

    // Directional WASD boxing intent inside guard (W = linear pressure, A = lead angles, D = rear power, S = inside pocket)
    if (ctx.hasActiveMoveInput) {
      if (ctx.lastMoveLeft > 0.45) {
        const leadAngles: PunchStrikeType[] = [
          'LEFT_HOOK',
          'LEFT_SHOVEL_HOOK',
          'LEFT_BODY_HOOK',
          'LOW_LEG_KICK',
          'LEFT_UPPERCUT',
          'LEFT_ELBOW',
          'JAB',
        ];
        const idx = (this.punchOpenerCycle + this.punchComboStep) % leadAngles.length;
        this.punchOpenerCycle = (this.punchOpenerCycle + 1) % leadAngles.length;
        return resolveValid(leadAngles, idx, true);
      }
      if (ctx.lastMoveLeft < -0.45) {
        const rearAngles: PunchStrikeType[] = [
          'RIGHT_HOOK',
          'RIGHT_BODY_CROSS',
          'ROUNDHOUSE_KICK',
          'RIGHT_BODY_HOOK',
          'RIGHT_OVERHAND',
          'RIGHT_UPPERCUT',
          'RIGHT_ELBOW',
          'RIGHT_CROSS',
        ];
        const idx = (this.punchOpenerCycle + this.punchComboStep) % rearAngles.length;
        this.punchOpenerCycle = (this.punchOpenerCycle + 1) % rearAngles.length;
        return resolveValid(rearAngles, idx, true);
      }
      if (ctx.lastMoveFwd < -0.45) {
        const insideCounters: PunchStrikeType[] = [
          'RIGHT_UPPERCUT',
          'FRONT_PUSH_KICK',
          'LEFT_SHOVEL_HOOK',
          'LEFT_UPPERCUT',
          'RIGHT_ELBOW',
          'LEFT_ELBOW',
          'RIGHT_BODY_HOOK',
        ];
        return resolveValid(insideCounters, this.punchComboStep, true);
      }
      if (ctx.lastMoveFwd > 0.45) {
        const linearPressure: PunchStrikeType[] = [
          'JAB',
          'RIGHT_CROSS',
          'LEFT_SHOVEL_HOOK',
          'CLINCH_KNEE',
          'RIGHT_BODY_CROSS',
          'LEFT_HOOK',
          'RIGHT_OVERHAND',
        ];
        return resolveValid(linearPressure, this.punchComboStep, true);
      }
    }

    if (upClose) {
      // Close-range pocket: inside shovel/body hooks, clinch knees, rising uppercuts & sharp elbows
      const elbowPattern: PunchStrikeType[] = [
        'LEFT_SHOVEL_HOOK',
        'RIGHT_UPPERCUT',
        'CLINCH_KNEE',
        'LEFT_HOOK',
        'RIGHT_ELBOW',
        'LEFT_UPPERCUT',
        'RIGHT_BODY_HOOK',
        'LEFT_ELBOW',
      ];
      return resolveValid(elbowPattern, this.punchComboStep, true);
    }

    // Outer gap-closing range: crisp stepping Jab, Straight Cross, Body Cross, Overhands & Push Kick
    if (edgeGap >= 0.85 && this.punchComboStep === 0) {
      const gapClosers: PunchStrikeType[] = [
        'JAB',
        'RIGHT_CROSS',
        'FRONT_PUSH_KICK',
        'RIGHT_BODY_CROSS',
        'RIGHT_OVERHAND',
        'ROUNDHOUSE_KICK',
        'LEFT_OVERHAND',
      ];
      const idx = this.punchOpenerCycle;
      this.punchOpenerCycle = (this.punchOpenerCycle + 1) % gapClosers.length;
      this.punchComboStep = 1;
      return resolveValid(gapClosers, idx, false);
    }

    // Mid/boxing range: orthodox combination mixing punches with occasional kicks & clinch knees
    if (this.punchComboStep === 0) {
      const openerRotation: PunchStrikeType[] = [
        'JAB',
        'RIGHT_CROSS',
        'RIGHT_BODY_CROSS',
        'LEFT_SHOVEL_HOOK',
        'LOW_LEG_KICK',
        'LEFT_HOOK',
        'RIGHT_OVERHAND',
        'LEFT_BODY_HOOK',
        'RIGHT_HOOK',
        'RIGHT_UPPERCUT',
      ];
      const idx = this.punchOpenerCycle;
      this.punchOpenerCycle = (this.punchOpenerCycle + 1) % openerRotation.length;
      const opener = resolveValid(openerRotation, idx, false);
      this.punchComboStep = opener === 'JAB' ? 1 : 2;
      return opener;
    }

    const comboChain: PunchStrikeType[] = [
      'RIGHT_CROSS',
      'LEFT_SHOVEL_HOOK',
      'LOW_LEG_KICK',
      'RIGHT_BODY_CROSS',
      'LEFT_HOOK',
      'ROUNDHOUSE_KICK',
      'RIGHT_BODY_HOOK',
      'LEFT_UPPERCUT',
      'CLINCH_KNEE',
      'RIGHT_OVERHAND',
      'LEFT_BODY_HOOK',
      'FRONT_PUSH_KICK',
    ];
    return resolveValid(comboChain, this.punchComboStep, true);
  }

  private startPunch(ctx: CombatContext, type: PunchStrikeType): void {
    if (!this.canEnterCombatMode(ctx)) return;
    if (!ctx.infiniteStamina && (ctx.exhaustedTimer > 0 || ctx.stamina <= 0.1)) return;
    if (!this.lockedTargetDummy) {
      this.findCombatTarget(ctx);
    }

    // Pause stamina regeneration during strike; actual stamina drain matches damage landed 1:1
    if (!ctx.infiniteStamina) {
      this.punchStaminaDelay = 0.60;
    }

    // Consume slip-counter burst once punch fires
    this.lastSlipCounterWindow = 0;
    this.combatSlipDir = 0;
    this.combatSlipTimer = 0;

    this.punchType = type;
    this.punchDuration =
      type === 'JAB'
        ? 0.26
        : type === 'RIGHT_ELBOW'
        ? 0.33
        : type === 'LEFT_ELBOW'
        ? 0.35
        : type === 'RIGHT_CROSS' || type === 'RIGHT_BODY_CROSS'
        ? 0.34
        : type === 'LEFT_BODY_HOOK' || type === 'LEFT_SHOVEL_HOOK'
        ? 0.36
        : type === 'RIGHT_BODY_HOOK' || type === 'CLINCH_KNEE'
        ? 0.38
        : type === 'LEFT_UPPERCUT'
        ? 0.37
        : type === 'RIGHT_UPPERCUT'
        ? 0.39
        : type === 'LEFT_HOOK'
        ? 0.38
        : type === 'RIGHT_HOOK'
        ? 0.40
        : type === 'LOW_LEG_KICK'
        ? 0.42
        : type === 'FRONT_PUSH_KICK' || type === 'LEFT_OVERHAND'
        ? 0.44
        : type === 'ROUNDHOUSE_KICK'
        ? 0.48
        : 0.46; // RIGHT_OVERHAND
    this.punchTimer = this.punchDuration;
    this.punchQueued = false;
    this.punchHitApplied = false;
    this.punchHitStopTimer = 0;
    this.punchComboWindowTimer = 0.90;
    ctx.onClearIdleQuirk();
    this.attackModeActive = true;
    this.combatStrikeId++;

    if (this.lockedTargetDummy) {
      if (type === 'LOW_LEG_KICK') {
        this.lockedTargetWorld.copy(
          this.lockedTargetPart === 'R_LEG'
            ? this.lockedTargetParts.R_LEG
            : this.lockedTargetParts.L_LEG
        );
      } else if (
        (type === 'LEFT_BODY_HOOK' ||
          type === 'RIGHT_BODY_HOOK' ||
          type === 'LEFT_SHOVEL_HOOK' ||
          type === 'RIGHT_BODY_CROSS' ||
          type === 'CLINCH_KNEE' ||
          type === 'FRONT_PUSH_KICK') &&
        (this.lockedTargetPart === 'HEAD' || this.lockedTargetPart === 'CHEST')
      ) {
        this.lockedTargetWorld.copy(this.lockedTargetParts.STOMACH);
      } else if (
        type === 'ROUNDHOUSE_KICK' &&
        this.lockedTargetPart === 'CHEST'
      ) {
        this.lockedTargetWorld.copy(this.lockedTargetParts.HEAD);
      } else {
        this.lockedTargetWorld.copy(this.lockedTargetParts[this.lockedTargetPart]);
      }
    }

    let nextRotation = ctx.currentRotation;
    if (this.lockedTargetDummy) {
      const toTargetYaw = Math.atan2(
        this.lockedTargetDummy.x - ctx.pos.x,
        this.lockedTargetDummy.z - ctx.pos.z
      );
      const yawDiff = shortestAngleDiff(nextRotation, toTargetYaw);
      const isKickOrKnee =
        type === 'FRONT_PUSH_KICK' ||
        type === 'ROUNDHOUSE_KICK' ||
        type === 'LOW_LEG_KICK' ||
        type === 'CLINCH_KNEE';
      nextRotation = normalizeAngle(nextRotation + yawDiff * (isKickOrKnee ? 0.94 : 0.86));
    } else {
      const yawDiff = shortestAngleDiff(nextRotation, ctx.camYaw);
      nextRotation = normalizeAngle(nextRotation + yawDiff * 0.65);
    }
    ctx.setRotation(nextRotation);

    const fwdX = Math.sin(nextRotation);
    const fwdZ = Math.cos(nextRotation);
    const crouchScale = ctx.crouching ? 0.58 : 1.0;

    const baseLunge =
      type === 'RIGHT_OVERHAND' || type === 'LEFT_OVERHAND'
        ? 2.85
        : type === 'RIGHT_CROSS' || type === 'RIGHT_BODY_CROSS'
        ? 2.45
        : type === 'ROUNDHOUSE_KICK' || type === 'FRONT_PUSH_KICK' || type === 'LOW_LEG_KICK'
        ? 2.20
        : type === 'CLINCH_KNEE'
        ? 2.35
        : type === 'RIGHT_UPPERCUT' || type === 'LEFT_UPPERCUT'
        ? 2.10
        : type === 'RIGHT_HOOK' ||
          type === 'LEFT_HOOK' ||
          type === 'RIGHT_BODY_HOOK' ||
          type === 'LEFT_BODY_HOOK' ||
          type === 'LEFT_SHOVEL_HOOK'
        ? 2.05
        : type === 'JAB'
        ? 1.95
        : 1.55;

    let lungeSpd = baseLunge;
    if (this.lockedTargetDummy) {
      const dist = Math.hypot(
        this.lockedTargetDummy.x - ctx.pos.x,
        this.lockedTargetDummy.z - ctx.pos.z
      );
      const surfaceGap = Math.max(0, dist - this.lockedTargetDummy.radius);
      const idealPocket =
        type === 'RIGHT_ELBOW' ||
        type === 'LEFT_ELBOW' ||
        type === 'CLINCH_KNEE' ||
        type === 'RIGHT_UPPERCUT' ||
        type === 'LEFT_UPPERCUT' ||
        type === 'RIGHT_BODY_HOOK' ||
        type === 'LEFT_BODY_HOOK' ||
        type === 'LEFT_SHOVEL_HOOK'
          ? 0.40
          : type === 'RIGHT_HOOK' ||
            type === 'LEFT_HOOK' ||
            type === 'LEFT_OVERHAND' ||
            type === 'RIGHT_OVERHAND'
          ? 0.48
          : type === 'FRONT_PUSH_KICK' ||
            type === 'ROUNDHOUSE_KICK' ||
            type === 'LOW_LEG_KICK'
          ? 0.68
          : 0.54;
      const gapDelta = Math.max(0, surfaceGap - idealPocket);
      const steppingIn = ctx.hasActiveMoveInput && ctx.lastMoveFwd > 0.25;
      const steppingBack = ctx.hasActiveMoveInput && ctx.lastMoveFwd < -0.25;
      if (steppingIn) {
        const targetCloseSpeed = THREE.MathUtils.clamp(gapDelta * 3.8, 0.40, 2.15);
        lungeSpd =
          surfaceGap <= idealPocket + 0.06
            ? 0.65
            : Math.min(3.65, baseLunge * 0.72 + targetCloseSpeed);
      } else if (steppingBack) {
        lungeSpd = 0.28;
      } else {
        // Stationary strike steps into pocket weight-transfer so punches/kicks connect cleanly against backing-up targets
        const stationaryClose = THREE.MathUtils.clamp(gapDelta * 3.1, 0.35, 2.25);
        lungeSpd =
          surfaceGap <= idealPocket + 0.06
            ? 0.42
            : Math.min(3.15, baseLunge * 0.62 + stationaryClose);
      }
    }

    lungeSpd *= crouchScale;
    this.punchLungeVelX = fwdX * lungeSpd;
    this.punchLungeVelZ = fwdZ * lungeSpd;
  }

  private evaluatePunchImpact(ctx: CombatContext): void {
    if (!ctx.grounded || this.punchHitApplied) return;
    this.punchHitApplied = true;

    const fwdX = Math.sin(ctx.currentRotation);
    const fwdZ = Math.cos(ctx.currentRotation);
    const leftX = Math.cos(ctx.currentRotation);
    const leftZ = -Math.sin(ctx.currentRotation);
    const muscleFactor = THREE.MathUtils.clamp(ctx.muscle / 100, 0, 1);
    const punchHeightBottom = ctx.pos.y - 0.15;
    const punchHeightTop = ctx.pos.y + (ctx.crouching ? 1.25 : 1.92);

    const isElbow = this.punchType === 'RIGHT_ELBOW' || this.punchType === 'LEFT_ELBOW';
    const isJab = this.punchType === 'JAB';
    const isBodyCross = this.punchType === 'RIGHT_BODY_CROSS';
    const isShovelHook = this.punchType === 'LEFT_SHOVEL_HOOK';
    const isOverhand =
      this.punchType === 'RIGHT_OVERHAND' || this.punchType === 'LEFT_OVERHAND';
    const isUppercut =
      this.punchType === 'RIGHT_UPPERCUT' || this.punchType === 'LEFT_UPPERCUT';
    const isBodyHook =
      this.punchType === 'RIGHT_BODY_HOOK' ||
      this.punchType === 'LEFT_BODY_HOOK' ||
      isShovelHook;
    const isHook =
      this.punchType === 'RIGHT_HOOK' || this.punchType === 'LEFT_HOOK' || isBodyHook;
    const isFrontPushKick = this.punchType === 'FRONT_PUSH_KICK';
    const isRoundhouseKick = this.punchType === 'ROUNDHOUSE_KICK';
    const isLowLegKick = this.punchType === 'LOW_LEG_KICK';
    const isClinchKnee = this.punchType === 'CLINCH_KNEE';
    const isKick = isFrontPushKick || isRoundhouseKick || isLowLegKick;
    const isLeftSide =
      isJab ||
      this.punchType === 'LEFT_HOOK' ||
      this.punchType === 'LEFT_BODY_HOOK' ||
      isShovelHook ||
      this.punchType === 'LEFT_OVERHAND' ||
      this.punchType === 'LEFT_UPPERCUT' ||
      this.punchType === 'LEFT_ELBOW';
    const strikeSide: 1 | -1 = isLeftSide ? 1 : -1;

    const strikeReachPad = isKick
      ? 1.82
      : isElbow
      ? 1.04
      : isClinchKnee
      ? 1.36
      : isUppercut || isBodyHook
      ? 1.28
      : isHook
      ? 1.36
      : 1.54;

    let hitSomething = false;
    let doorHit = false;
    let staminaSpent = 0;

    // Sample world coordinates of the actual striking joint (foot, knee, elbow, or fist)
    const strikeJoint = isKick
      ? ctx.rightFootJoint
      : isClinchKnee
      ? ctx.rightKneeJoint
      : isElbow
      ? isLeftSide
        ? ctx.leftElbowJoint
        : ctx.rightElbowJoint
      : isLeftSide
      ? ctx.leftHandJoint
      : ctx.rightHandJoint;
    strikeJoint.updateWorldMatrix(true, false);
    strikeJoint.getWorldPosition(this.combatFistWorldTmp);
    if (isKick) {
      ctx.rightKneeJoint.updateWorldMatrix(true, false);
      ctx.rightKneeJoint.getWorldPosition(this.combatKneeWorldTmp);
      this.combatShinWorldTmp.lerpVectors(this.combatKneeWorldTmp, this.combatFistWorldTmp, 0.56);
    }

    for (const dummy of this.physics.world.dummies) {
      const dummyRag = dummy.getActiveRagdoll?.();
      const isGettingUp = dummyRag?.mode === 'GET_UP';
      const isActiveLimp = dummyRag?.mode === 'LIMP';
      if (dummy.health <= 0 && !isGettingUp && !isActiveLimp) continue;
      if (punchHeightTop < dummy.baseY || punchHeightBottom > dummy.baseY + dummy.height) {
        continue;
      }
      const dx = dummy.x - ctx.pos.x;
      const dz = dummy.z - ctx.pos.z;
      const dist = Math.hypot(dx, dz);
      const maxReach = (ctx.crouching ? strikeReachPad - 0.1 : strikeReachPad) + dummy.radius;
      if (dist > maxReach) continue;

      const dot = dist > 1e-4 ? (dx * fwdX + dz * fwdZ) / dist : 1;
      const minDot = dummy === this.lockedTargetDummy ? 0.24 : 0.42;
      if (dot < minDot) continue;

      if (isKick) {
        const dirX = dist > 1e-4 ? dx / dist : fwdX;
        const dirZ = dist > 1e-4 ? dz / dist : fwdZ;
        const tipX = isRoundhouseKick ? fwdX * 0.55 + dirX * 0.45 : dirX;
        const tipZ = isRoundhouseKick ? fwdZ * 0.55 + dirZ * 0.45 : dirZ;
        const tipLen = Math.hypot(tipX, tipZ) || 1;
        this.combatTipWorldTmp.set(
          this.combatFistWorldTmp.x + (tipX / tipLen) * 0.16,
          this.combatFistWorldTmp.y + (isFrontPushKick ? 0.02 : 0),
          this.combatFistWorldTmp.z + (tipZ / tipLen) * 0.16
        );
      }

      // Resolve exact struck body part on this dummy from limb proximity + aim/posture bias
      this.sampleDummyBodyParts(dummy, this.combatPartsTmp);
      const isStandingDummy = dummy.height >= 1.0;
      const strikeReachPad3D = isKick
        ? 0.36
        : isClinchKnee
        ? 0.24
        : isElbow
        ? 0.14
        : isHook || isUppercut
        ? 0.18
        : 0.24;
      const getPartHitRadius = (part: HitBodyPart): number => {
        const base =
          part === 'CHEST'
            ? 0.36
            : part === 'STOMACH'
            ? 0.34
            : part === 'HEAD'
            ? 0.30
            : 0.28;
        return base + strikeReachPad3D;
      };

      let hitBodyPart: HitBodyPart | null = null;
      let bestPartScore = Infinity;
      this.combatImpactPtTmp.copy(this.combatFistWorldTmp);
      for (const part of HIT_BODY_PARTS) {
        const pt = this.combatPartsTmp[part];
        const ankleDist = this.combatFistWorldTmp.distanceTo(pt);
        let fistDist = ankleDist;
        let samplePt = this.combatFistWorldTmp;
        if (isKick) {
          const tipDist = this.combatTipWorldTmp.distanceTo(pt);
          const shinDist = this.combatShinWorldTmp.distanceTo(pt);
          if (tipDist < fistDist) {
            fistDist = tipDist;
            samplePt = this.combatTipWorldTmp;
          }
          if (shinDist < fistDist) {
            fistDist = shinDist;
            samplePt = this.combatShinWorldTmp;
          }
        }
        const horizDist = Math.hypot(samplePt.x - pt.x, samplePt.z - pt.z);
        const vertDist = Math.abs(samplePt.y - pt.y);
        const lowRecoveringHit =
          (isGettingUp || isActiveLimp || pt.y < ctx.pos.y + 1.10) &&
          horizDist <= getPartHitRadius(part) + 0.16 &&
          vertDist <= 0.78;
        if (isStandingDummy && fistDist > getPartHitRadius(part) && !lowRecoveringHit) {
          continue;
        }
        let score = fistDist;
        if (dummy === this.lockedTargetDummy && part === this.lockedTargetPart) {
          score -= 0.08;
        }
        if (ctx.crouching) {
          if (part === 'STOMACH' || part === 'L_LEG' || part === 'R_LEG') score -= 0.12;
          else if (part === 'HEAD') score += 0.26;
        }
        if (isLowLegKick) {
          if (part === 'L_LEG' || part === 'R_LEG') score -= 0.34;
          else score += 0.22;
        } else if (isClinchKnee || isFrontPushKick) {
          if (part === 'STOMACH') score -= 0.18;
          else if (part === 'CHEST') score -= 0.10;
        } else if (isRoundhouseKick) {
          if (part === 'HEAD') score -= 0.10;
          else if (part === 'CHEST' || part === 'STOMACH') score -= 0.06;
        } else if (isBodyHook || isBodyCross) {
          if (part === 'STOMACH') score -= 0.14;
          else if (part === 'CHEST') score -= 0.05;
        } else if (isUppercut) {
          if (part === 'HEAD') score -= 0.06;
          else if (part === 'STOMACH') score -= 0.04;
        } else if (isOverhand && part === 'HEAD') {
          score -= 0.08;
        }
        if (score < bestPartScore) {
          bestPartScore = score;
          hitBodyPart = part;
          this.combatImpactPtTmp.copy(samplePt);
        }
      }

      if (!hitBodyPart) continue;

      const baseDmg = PUNCH_BODY_DAMAGE_TABLE[this.punchType][hitBodyPart];
      const dmg = Math.max(2, Math.round(baseDmg * (0.90 + muscleFactor * 0.20)));

      if (!dummy.infiniteHealth) {
        dummy.health = Math.max(0, dummy.health - dmg);
      } else {
        dummy.health = dummy.maxHealth;
      }
      dummy.lastDamageDealt = dmg;
      dummy.lastHitBodyPart = hitBodyPart;
      dummy.totalDamageDealt = (dummy.totalDamageDealt ?? 0) + dmg;
      dummy.damageFlashTimer = 1.45;
      dummy.updateHealthBar();

      this.combatComboCount += 1;
      this.combatComboDamage += dmg;
      this.combatComboResetTimer = 2.4;
      this.lastStrikeLandedType = this.punchType;
      this.lastStrikeLandedPart = hitBodyPart;
      this.lastStrikeLandedDamage = dmg;

      // 1:1 stamina drain matching damage dealt
      staminaSpent += dmg;

      const knockDirX = dist > 1e-4 ? dx / dist : fwdX;
      const knockDirZ = dist > 1e-4 ? dz / dist : fwdZ;
      const partImpactMult =
        hitBodyPart === 'HEAD'
          ? 1.18
          : hitBodyPart === 'STOMACH'
          ? 1.10
          : hitBodyPart === 'L_LEG' || hitBodyPart === 'R_LEG'
          ? 1.08
          : 1.0;
      const knockStrength =
        (isJab
          ? 3.8
          : isFrontPushKick
          ? 9.2
          : isRoundhouseKick
          ? 8.8
          : isLowLegKick
          ? 7.2
          : isClinchKnee
          ? 7.6
          : isOverhand
          ? 7.8
          : isUppercut || isShovelHook
          ? 6.8
          : isBodyHook || isBodyCross
          ? 6.4
          : isHook || isElbow
          ? 6.8
          : 6.0) *
        (0.92 + muscleFactor * 0.30) *
        partImpactMult;

      const lateralWhip =
        this.punchType === 'RIGHT_HOOK' ||
        this.punchType === 'RIGHT_BODY_HOOK' ||
        this.punchType === 'RIGHT_ELBOW' ||
        this.punchType === 'RIGHT_OVERHAND' ||
        isRoundhouseKick
          ? isRoundhouseKick
            ? 4.6
            : 3.2
          : this.punchType === 'LEFT_HOOK' ||
            this.punchType === 'LEFT_BODY_HOOK' ||
            isShovelHook ||
            this.punchType === 'LEFT_ELBOW' ||
            this.punchType === 'LEFT_OVERHAND'
          ? -3.2
          : isLowLegKick
          ? 2.8
          : hitBodyPart === 'L_ARM' || hitBodyPart === 'L_LEG'
          ? -1.6
          : hitBodyPart === 'R_ARM' || hitBodyPart === 'R_LEG'
          ? 1.6
          : 0;

      const impWorldY = isUppercut
        ? 5.6
        : isClinchKnee
        ? 4.2
        : isShovelHook
        ? 2.2
        : isOverhand
        ? -4.4
        : isLowLegKick
        ? -2.8
        : isFrontPushKick
        ? 0.45
        : isRoundhouseKick
        ? 1.65
        : isBodyHook || isBodyCross || hitBodyPart === 'STOMACH'
        ? -2.1
        : hitBodyPart === 'HEAD'
        ? 1.15
        : hitBodyPart === 'L_LEG' || hitBodyPart === 'R_LEG'
        ? -1.4
        : -0.75;

      const impWorldX = knockDirX * knockStrength + leftX * lateralWhip;
      const impWorldZ = knockDirZ * knockStrength + leftZ * lateralWhip;
      if (dummy.applyHitImpulse) {
        dummy.applyHitImpulse(
          impWorldX,
          impWorldZ,
          knockStrength,
          hitBodyPart === 'HEAD' || hitBodyPart === 'CHEST',
          impWorldY,
          this.punchType,
          hitBodyPart
        );
      } else {
        dummy.tiltVelX += impWorldX;
        dummy.tiltVelZ += impWorldZ;
      }

      const targetPartPt = this.combatPartsTmp[hitBodyPart];
      const contactX = THREE.MathUtils.lerp(this.combatImpactPtTmp.x, targetPartPt.x, 0.55);
      const contactY = THREE.MathUtils.lerp(this.combatImpactPtTmp.y, targetPartPt.y, 0.55);
      const contactZ = THREE.MathUtils.lerp(this.combatImpactPtTmp.z, targetPartPt.z, 0.55);

      ctx.onSpawnImpactFx(
        contactX,
        contactY,
        contactZ,
        isJab
          ? 0.45
          : isRoundhouseKick || isFrontPushKick || isOverhand
          ? 0.96
          : isElbow || isUppercut || isClinchKnee
          ? 0.88
          : isBodyHook || isBodyCross || isLowLegKick
          ? 0.80
          : 0.74
      );

      // Spring-driven limb collision recoil + hit-stop + heavy camera recoil
      this.combatImpactSeq++;
      this.combatImpactSide = strikeSide;
      this.combatImpactDirWorld.set(impWorldX, impWorldY * 0.35, impWorldZ).normalize();
      this.combatImpactStrength = isJab
        ? 0.65
        : isRoundhouseKick || isFrontPushKick || isOverhand
        ? 1.55
        : isUppercut || isShovelHook || isClinchKnee
        ? 1.35
        : 1.15;

      this.punchHitStopTimer = isJab
        ? 0.018
        : isOverhand || isElbow || isRoundhouseKick || isFrontPushKick
        ? 0.048
        : isUppercut || isBodyHook || isBodyCross || isClinchKnee || isLowLegKick
        ? 0.040
        : 0.032;

      ctx.onCameraImpactVel(
        -(isJab
          ? 1.1
          : isOverhand || isRoundhouseKick || isFrontPushKick
          ? 2.6
          : isUppercut || isBodyHook || isBodyCross || isClinchKnee
          ? 2.2
          : 1.95)
      );
      this.camFovKick += isJab
        ? 0.9
        : isOverhand || isRoundhouseKick || isFrontPushKick
        ? 2.4
        : isUppercut || isBodyHook || isBodyCross || isClinchKnee
        ? 1.9
        : 1.6;
      this.camPunchRollVel += strikeSide * (isJab ? 0.14 : isOverhand || isRoundhouseKick ? 0.38 : 0.26);
      hitSomething = true;
    }

    if (!hitSomething) {
      const probeDist = isElbow || isClinchKnee ? 0.65 : isKick ? 1.05 : 0.92;
      const fistX = ctx.pos.x + fwdX * probeDist;
      const fistZ = ctx.pos.z + fwdZ * probeDist;
      for (const door of this.physics.world.doors) {
        if (punchHeightTop < door.baseY || punchHeightBottom > door.baseY + door.height) {
          continue;
        }
        const c = Math.cos(door.angle);
        const s = Math.sin(door.angle);
        const leafX = door.closedDirX * c + door.closedDirZ * s;
        const leafZ = -door.closedDirX * s + door.closedDirZ * c;
        const normX = leafZ;
        const normZ = -leafX;

        const relX = fistX - door.hingeX;
        const relZ = fistZ - door.hingeZ;
        const proj = relX * leafX + relZ * leafZ;
        const perp = relX * normX + relZ * normZ;

        if (proj >= 0.12 && proj <= door.width + 0.12 && Math.abs(perp) <= 0.40) {
          const sideSign =
            (ctx.pos.x - door.hingeX) * normX + (ctx.pos.z - door.hingeZ) * normZ >= 0 ? 1 : -1;
          const pushAlongNorm = -sideSign;
          const leverage = Math.max(0.32, proj);
          const impulse = ((isJab ? 3.2 : 5.6) * (0.9 + muscleFactor * 0.3)) / leverage;
          door.angularVel += pushAlongNorm * impulse;
          ctx.onSpawnImpactFx(fistX, ctx.pos.y + (ctx.crouching ? 0.85 : 1.28), fistZ, 0.45);
          this.combatImpactSeq++;
          this.combatImpactSide = strikeSide;
          this.combatImpactDirWorld.set(fwdX, 0, fwdZ);
          this.combatImpactStrength = isJab ? 0.55 : 0.95;
          this.punchHitStopTimer = 0.022;
          ctx.onCameraImpactVel(-0.95);
          this.camFovKick += 1.0;
          this.camPunchRollVel += strikeSide * 0.18;
          doorHit = true;
          break;
        }
      }
      staminaSpent = doorHit ? (isJab ? 4 : 6) : isJab ? 2.5 : isOverhand ? 5.5 : 4.0;
    }

    if (!ctx.infiniteStamina && staminaSpent > 0) {
      this.punchStaminaDelay = 0.60;
      ctx.onSpendStamina(staminaSpent);
    }
  }
}
