import * as THREE from 'three';
import { PhysicsEngine } from '../physicsEngine';
import {
  FightingDummy,
  HitBodyPart,
  HitBodyPartPoints,
  PunchStrikeType,
} from '../types';
import { GuardAndSlipController } from './guardAndSlip';
import { ImpactEvaluator } from './impactEvaluator';
import { StrikeExecutionController } from './strikeExecution';
import { StrikeSelector } from './strikeSelector';
import { TargetLockController } from './targetLock';
import {
  canEnterCombatMode as checkCanEnterCombatMode,
  CombatContext,
  CombatModeCheckContext,
  CombatRuntimeState,
  createHitBodyPartPoints,
} from './types';

/**
 * Unified Melee Combat Engine.
 * Coordinates specialized combat subsystems: Guard & Slip, Soft-Lock Targeting,
 * Directional Strike Selection, Strike Execution, and Multi-Part Impact Evaluation.
 */
export class CombatEngine implements CombatRuntimeState {
  private readonly physics: PhysicsEngine;

  private readonly guardAndSlip: GuardAndSlipController;
  private readonly targetLock: TargetLockController;
  private readonly strikeSelector: StrikeSelector;
  private readonly impactEvaluator: ImpactEvaluator;
  private readonly strikeExecution: StrikeExecutionController;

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
  public kickOpenerCycle = 0;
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

  constructor(physics: PhysicsEngine) {
    this.physics = physics;
    this.guardAndSlip = new GuardAndSlipController();
    this.targetLock = new TargetLockController();
    this.strikeSelector = new StrikeSelector();
    this.impactEvaluator = new ImpactEvaluator();
    this.strikeExecution = new StrikeExecutionController();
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
    return checkCanEnterCombatMode(ctx);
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
    this.strikeExecution.handlePrimaryAttackPressed(
      this,
      this.targetLock,
      this.strikeSelector,
      this.physics,
      ctx
    );
  }

  public handleKickAttackPressed(ctx: CombatContext): void {
    this.strikeExecution.handleKickAttackPressed(
      this,
      this.targetLock,
      this.strikeSelector,
      this.physics,
      ctx
    );
  }

  public handleSlipKeyPressed(slipDir: -1 | 1, ctx: CombatModeCheckContext): void {
    this.guardAndSlip.handleSlipKeyPressed(this, slipDir, ctx);
  }

  public tickTimers(dt: number): void {
    this.guardAndSlip.tickTimers(this, dt);
  }

  public updateCameraRecoil(dt: number): void {
    this.guardAndSlip.updateCameraRecoil(this, dt);
  }

  public step(ctx: CombatContext, dt: number): void {
    if (!ctx.grounded || ctx.landHardActive || ctx.doorBargeActive || ctx.wasted) {
      this.cancel();
      return;
    }

    this.attackModeActive = this.attackModeHeld && this.canEnterCombatMode(ctx);
    if (this.attackModeActive || this.punchTimer > 0) {
      this.targetLock.findCombatTarget(this, this.physics, ctx);
    } else {
      this.lockedTargetDummy = null;
      this.combatTargetLower = false;
    }

    this.guardAndSlip.stepSlipStance(this, ctx, dt);
    this.strikeExecution.stepActiveStrike(
      this,
      this.targetLock,
      this.strikeSelector,
      this.impactEvaluator,
      this.physics,
      ctx,
      dt
    );
  }

  public getSoftLockYaw(
    pos: THREE.Vector3,
    currentRotation: number,
    camYaw: number,
    stationary: boolean
  ): number {
    return this.targetLock.getSoftLockYaw(this, pos, currentRotation, camYaw, stationary);
  }

  public getActiveCombatEdgeGap(
    pos: THREE.Vector3,
    currentRotation: number,
    crouching: boolean
  ): number {
    return this.targetLock.getActiveCombatEdgeGap(
      this,
      this.physics,
      pos,
      currentRotation,
      crouching
    );
  }

  public getCombatRangeLabel(
    pos: THREE.Vector3,
    currentRotation: number,
    crouching: boolean
  ): string | undefined {
    return this.targetLock.getCombatRangeLabel(
      this,
      this.physics,
      pos,
      currentRotation,
      crouching
    );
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
    this.targetLock.sampleDummyBodyParts(dummy, out);
  }
}
