import * as THREE from 'three';
import { CombatContext, CombatEngine, CombatModeCheckContext } from './combatEngine';
import { LOCOMOTION_CONSTANTS } from './locomotion/spec';
import {
  normalizeAngle,
  PHYSICS_CONSTANTS,
  PhysicsEngine,
  shortestAngleDiff,
} from './physicsEngine';
import { getPhysiqueModifiers } from './physique';
import { AnimRuntimeState, DoorReachInfo, LadderPoseInfo } from './playerAnims';
import { PlayerRig } from './playerModel';
import {
  ActiveHumanoidRagdoll,
  RAGDOLL_RECOVER_DURATION,
  RagdollEngine,
} from './ragdollEngine';
import {
  ClimbMode,
  ControllerSettings,
  LadderVolume,
  MovementState,
  SurfaceType,
  SwingingDoor,
  WorldBoxCollider,
} from './types';

const {
  PLAYER_RADIUS,
  SUPPORT_RADIUS,
  STAND_HEIGHT,
  CROUCH_HEIGHT,
  STEP_UP_MAX_GROUNDED,
  STEP_UP_MAX_AIR,
  FALL_SAFE_SPEED,
  GRAVITY,
  JUMP_FORCE_BASE,
  MOVE_BLEND_RAMP_RATE,
  PLAYER_SPRINT_THRESHOLD,
} = PHYSICS_CONSTANTS;

export const MAX_STAMINA = 200.0;
export const JUMP_STAMINA_COST = 30.0;
export const LADDER_JUMP_STAMINA_COST = 36.0;

export interface ClimbPlan {
  box: WorldBoxCollider;
  mode: ClimbMode;
  fromAir: boolean;
  duration: number;
  targetYaw: number;
  startPos: THREE.Vector3;
  hangPos: THREE.Vector3;
  edgePos: THREE.Vector3;
  endPos: THREE.Vector3;
  leftHandWorld: THREE.Vector3;
  rightHandWorld: THREE.Vector3;
  ledgeTopY: number;
  startFloorY: number;
}

export interface CombatBridgeDeps {
  camYaw: number;
  camPitch: number;
  camCurrentPos: THREE.Vector3;
  camCurrentLook: THREE.Vector3;
  muscle: number;
  infiniteStamina: boolean;
  playerRig: PlayerRig;
  qHeld?: boolean;
  eHeld?: boolean;
  onSpawnImpactFx: (x: number, y: number, z: number, strength: number) => void;
  onCameraImpactVel: (delta: number) => void;
}

export interface MovementStepContext {
  keys: ReadonlySet<string>;
  settings: ControllerSettings;
  camYaw: number;
  camPitch: number;
  camCurrentPos: THREE.Vector3;
  camCurrentLook: THREE.Vector3;
  lookBehind: boolean;
  playerRig: PlayerRig;
  playerRagdoll: ActiveHumanoidRagdoll;
  animRuntime: AnimRuntimeState;
  resetAnimRuntime: (nextState: MovementState) => void;
  onSpawnImpactFx: (x: number, y: number, z: number, strength: number) => void;
  onCameraImpactVel: (delta: number) => void;
  onWasted: () => void;
}

export function isSprintControlCode(code: string, settings: ControllerSettings): boolean {
  return settings.controlScheme === 'modern'
    ? code === 'ShiftLeft' || code === 'ShiftRight'
    : code === 'Space';
}

export function isJumpControlCode(code: string, settings: ControllerSettings): boolean {
  return settings.controlScheme === 'modern'
    ? code === 'Space'
    : code === 'ShiftLeft' || code === 'ShiftRight';
}

/**
 * Unified On-Foot Movement Engine (mirroring CPed / CPlayerPedData & CTaskSimple* locomotion tasks).
 * Manages ground/air locomotion, backward walking, sprint meter & stamina, crouch clearance,
 * jump launch, ledges/vaults, ladders, door reach/barge, wall slams, fall damage, and ragdoll handoff.
 */
export class MovementEngine {
  private readonly physics: PhysicsEngine;
  private readonly ragdollEngine: RagdollEngine;
  private readonly combat: CombatEngine;

  // Player Physics State (mirroring CPed / CPlayerPedData)
  public pos = new THREE.Vector3(10, 0.022, 0);
  public vel = new THREE.Vector3(0, 0, 0);
  public currentRotation = -Math.PI / 2;
  public aimingRotation = -Math.PI / 2;
  public grounded = true;
  public currentSurface: SurfaceType = 'asphalt';
  public state: MovementState = 'IDLE';

  // CPlayerPedData locomotion fields
  public moveBlendRatio = 0.0;
  public sprintMeter = 0.0;
  public health = 100.0;
  public maxHealth = 100.0;
  public recentDamage = 0;
  public recentDamageTimer = 0;
  public wasted = false;
  public wastedTimer = 0;
  public stamina = MAX_STAMINA;
  public exhaustedTimer = 0;
  public lastInputTime = 0;
  public idleQuirkTimer = 0;
  public nextQuirkAt = 10.0;

  // Action task timers (CTaskSimpleJump, CTaskSimpleClimb, CTaskSimpleDuck)
  public crouchWanted = false;
  public crouching = false;
  public jumpLaunchTimer = 0;
  public jumpLaunchPending = false;
  public skidTimer = 0;
  public skidTargetYaw = 0;
  public landHardTimer = 0;
  public landHardDuration = 0.38;
  public landingImpact = 0;
  public landingImpactSide = 0;
  public visualStepOffsetY = 0;
  public airborneTime = 0;
  public jumpedIntoAir = false;
  public prevRotation = -Math.PI / 2;
  public lastYawRate = 0;
  public lastResolvedSpeed = 0;
  public wallSlamTimer = 0;
  public wallSlamSide: 1 | -1 = 1;
  public readonly doorReachPose: DoorReachInfo = {
    targetX: 0,
    targetY: 0,
    targetZ: 0,
    weight: 0,
    side: -1,
  };
  public doorBargeTimer = 0;
  public doorBargeDuration = 0.44;
  public doorBargeCooldown = 0;
  public doorBargeSide: 1 | -1 = -1;
  public doorBargeStrength = 1;

  // Watchtower ladder state
  public activeLadder: LadderVolume | null = null;
  public ladderMountTimer = 0;
  public ladderMountDuration = 0.32;
  public ladderMountStartPos = new THREE.Vector3();
  public ladderMountEndPos = new THREE.Vector3();
  public ladderExitTimer = 0;
  public ladderExitDuration = 0.44;
  public ladderExitStartPos = new THREE.Vector3();
  public ladderExitEndPos = new THREE.Vector3();
  public ladderCooldownTimer = 0;
  public ladderClimbSpeed = 0;
  public ladderAirCatch = false;
  public ladderAirCatchPeakSagY = 0;
  public ladderAirCatchEntryVelY = 0;
  public ladderAirCatchSide: 1 | -1 = 1;
  public ladderTopMount = false;
  public ladderDropQueued = false;
  public ladderSliding = false;

  // Multi-stage CTaskSimpleClimb state
  public climbTimer = 0;
  public climbDuration = 1.65;
  public climbMode: ClimbMode = 'TALL';
  public climbFromAir = false;
  public climbCounter = 0;
  public climbTargetYaw = 0;
  public climbStartPos = new THREE.Vector3();
  public climbStartVel = new THREE.Vector3();
  public climbHangPos = new THREE.Vector3();
  public climbEdgePos = new THREE.Vector3();
  public climbEndPos = new THREE.Vector3();
  public climbLeftHandWorld = new THREE.Vector3();
  public climbRightHandWorld = new THREE.Vector3();
  public climbInDir = new THREE.Vector3();
  public climbLedgeTopY = 0;

  // Locomotion input state
  public walkToggle = false;
  public hasActiveMoveInput = false;
  public sprintHeld = false;
  public jumpQueued = false;
  public spaceMountQueued = false;
  public lastMoveFwd = 1;
  public lastMoveLeft = 0;
  public movingBackward = false;

  constructor(physics: PhysicsEngine, ragdollEngine: RagdollEngine, combat: CombatEngine) {
    this.physics = physics;
    this.ragdollEngine = ragdollEngine;
    this.combat = combat;
  }

  public initHealth(muscle: number, fat: number): void {
    const initPhys = getPhysiqueModifiers(muscle, fat);
    this.maxHealth = initPhys.maxHealth;
    this.health = this.maxHealth;
  }

  public updatePhysique(muscle: number, fat: number): void {
    const phys = getPhysiqueModifiers(muscle, fat);
    const prevMax = this.maxHealth;
    this.maxHealth = phys.maxHealth;
    if (!this.wasted && prevMax > 0) {
      const ratio = this.health / prevMax;
      this.health = THREE.MathUtils.clamp(Math.round(ratio * this.maxHealth), 1, this.maxHealth);
    }
  }

  public reset(settings: ControllerSettings, playerRagdoll: ActiveHumanoidRagdoll): void {
    const phys = getPhysiqueModifiers(settings.muscle, settings.fat);
    this.pos.set(10, 0.022, 0);
    this.vel.set(0, 0, 0);
    this.currentRotation = -Math.PI / 2;
    this.aimingRotation = -Math.PI / 2;
    this.grounded = true;
    this.currentSurface = 'asphalt';
    this.moveBlendRatio = 0;
    this.sprintMeter = 0;
    this.crouchWanted = false;
    this.crouching = false;
    this.maxHealth = phys.maxHealth;
    this.health = this.maxHealth;
    this.recentDamage = 0;
    this.recentDamageTimer = 0;
    this.wasted = false;
    this.wastedTimer = 0;
    this.stamina = MAX_STAMINA;
    this.exhaustedTimer = 0;
    this.jumpLaunchTimer = 0;
    this.jumpLaunchPending = false;
    this.climbTimer = 0;
    this.skidTimer = 0;
    this.landHardTimer = 0;
    this.landingImpact = 0;
    this.landingImpactSide = 0;
    this.visualStepOffsetY = 0;
    this.airborneTime = 0;
    this.jumpedIntoAir = false;
    this.prevRotation = -Math.PI / 2;
    this.lastYawRate = 0;
    this.ragdollEngine.resetPlayerState(playerRagdoll);
    this.activeLadder = null;
    this.ladderMountTimer = 0;
    this.ladderMountDuration = 0.32;
    this.ladderExitTimer = 0;
    this.ladderCooldownTimer = 0;
    this.ladderClimbSpeed = 0;
    this.ladderAirCatch = false;
    this.ladderAirCatchPeakSagY = 0;
    this.ladderAirCatchEntryVelY = 0;
    this.ladderAirCatchSide = 1;
    this.ladderTopMount = false;
    this.ladderDropQueued = false;
    this.ladderSliding = false;
    this.spaceMountQueued = false;
    this.idleQuirkTimer = 0;
    this.nextQuirkAt = 10.0;
    this.lastMoveFwd = 1;
    this.lastMoveLeft = 0;
    this.movingBackward = false;
    this.hasActiveMoveInput = false;
    this.lastResolvedSpeed = 0;
    this.wallSlamTimer = 0;
    this.wallSlamSide = 1;
    this.state = 'IDLE';
    this.doorBargeTimer = 0;
    this.doorBargeCooldown = 0;
    this.doorBargeSide = -1;
    this.doorBargeStrength = 1;
    this.combat.reset();
  }

  public getCombatModeCheckContext(): CombatModeCheckContext {
    return {
      grounded: this.grounded,
      jumpLaunchPending: this.jumpLaunchPending,
      activeLadder: Boolean(this.activeLadder),
      climbActive: this.climbTimer > 0,
      ragdollActive: this.ragdollEngine.playerState.active,
      wallSlamActive: this.wallSlamTimer > 0,
      landHardActive: this.landHardTimer > 0,
      doorBargeActive: this.doorBargeTimer > 0,
      wasted: this.wasted,
    };
  }

  public createCombatContext(deps: CombatBridgeDeps): CombatContext {
    return {
      ...this.getCombatModeCheckContext(),
      pos: this.pos,
      currentRotation: this.currentRotation,
      setRotation: (nextYaw: number) => {
        this.currentRotation = nextYaw;
      },
      crouching: this.crouching,
      stamina: this.stamina,
      exhaustedTimer: this.exhaustedTimer,
      muscle: deps.muscle,
      infiniteStamina: deps.infiniteStamina,
      hasActiveMoveInput: this.hasActiveMoveInput,
      lastMoveFwd: this.lastMoveFwd,
      lastMoveLeft: this.lastMoveLeft,
      camYaw: deps.camYaw,
      camPitch: deps.camPitch,
      camCurrentPos: deps.camCurrentPos,
      camCurrentLook: deps.camCurrentLook,
      leftHandJoint: deps.playerRig.joints.leftHand,
      rightHandJoint: deps.playerRig.joints.rightHand,
      leftElbowJoint: deps.playerRig.joints.leftElbow,
      rightElbowJoint: deps.playerRig.joints.rightElbow,
      leftFootJoint: deps.playerRig.joints.leftFoot,
      rightFootJoint: deps.playerRig.joints.rightFoot,
      rightKneeJoint: deps.playerRig.joints.rightKnee,
      qHeld: deps.qHeld,
      eHeld: deps.eHeld,
      onSpendStamina: (amount: number) => this.spendCombatStamina(amount, deps.infiniteStamina),
      onClearIdleQuirk: () => {
        this.idleQuirkTimer = 0;
        this.nextQuirkAt = 10.0;
      },
      onSpawnImpactFx: deps.onSpawnImpactFx,
      onCameraImpactVel: deps.onCameraImpactVel,
    };
  }

  public spendCombatStamina(amount: number, infiniteStamina: boolean): void {
    if (!infiniteStamina && amount > 0) {
      this.stamina = Math.max(0, this.stamina - amount);
      this.combat.punchStaminaDelay = 0.60;
      if (this.stamina <= 0.1) {
        this.exhaustedTimer = 2.4;
        this.sprintMeter = 0;
        this.combat.punchQueued = false;
      }
    }
  }

  public isBackwardInputHeld(keys: ReadonlySet<string>): boolean {
    const down = keys.has('KeyS') || keys.has('ArrowDown');
    const up = keys.has('KeyW') || keys.has('ArrowUp');
    return down && !up;
  }

  public handleKeyDown(
    code: string,
    wasPressed: boolean,
    keys: ReadonlySet<string>,
    settings: ControllerSettings,
    nowSec: number,
    playerRagdoll: ActiveHumanoidRagdoll,
    playerRig: PlayerRig,
    onResetPlayer: () => void,
    onCenterCamera: () => void
  ): void {
    this.lastInputTime = nowSec;
    if (wasPressed) return;

    if (this.wasted) {
      if ((code === 'Enter' || code === 'Space') && this.wastedTimer >= 0.5) {
        onResetPlayer();
      }
      return;
    }

    if (isSprintControlCode(code, settings)) {
      this.sprintHeld = true;
      if (
        this.exhaustedTimer <= 0 &&
        !this.isBackwardInputHeld(keys) &&
        this.lastResolvedSpeed >= 1.2
      ) {
        this.sprintMeter = Math.min(10.0, this.sprintMeter + 4.0);
      }
    }

    if (code === 'Space') {
      this.spaceMountQueued = true;
    }

    if (isJumpControlCode(code, settings)) {
      this.jumpQueued = true;
    }

    if (code === 'KeyC') {
      if (this.activeLadder) {
        this.ladderDropQueued = true;
      } else {
        const isActivelySprinting = this.state === 'SPRINT' || this.state === 'TAP_SPRINT';
        if (this.crouchWanted || !isActivelySprinting) {
          this.crouchWanted = !this.crouchWanted;
        }
      }
    }

    if (code === 'CapsLock') {
      this.walkToggle = !this.walkToggle;
    }

    if (code === 'KeyR') {
      onCenterCamera();
    }

    if (code === 'KeyG') {
      if (
        !this.ragdollEngine.playerState.active &&
        !this.activeLadder &&
        this.climbTimer <= 0
      ) {
        this.triggerManualRagdoll(playerRagdoll, playerRig);
      } else if (
        this.ragdollEngine.playerState.active &&
        playerRagdoll.mode === 'GET_UP'
      ) {
        playerRagdoll.interruptGetUp(
          Math.sin(this.currentRotation) * 1.6,
          -0.6,
          Math.cos(this.currentRotation) * 1.6,
          2.6
        );
        this.ragdollEngine.playerState.onGround = false;
      }
    }

    if (code === 'KeyQ' || code === 'KeyE') {
      const slipDir: -1 | 1 = code === 'KeyQ' ? -1 : 1;
      this.combat.handleSlipKeyPressed(slipDir, this.getCombatModeCheckContext());
    }
  }

  public handleKeyUp(code: string, settings: ControllerSettings): void {
    if (isSprintControlCode(code, settings)) {
      this.sprintHeld = false;
    }
  }

  public clearInputs(): void {
    this.sprintHeld = false;
    this.combat.setAttackModeHeld(false);
    this.combat.cancel();
  }

  public getRenderY(): number {
    return !this.climbTimer && !this.activeLadder && !this.ragdollEngine.playerState.active
      ? this.pos.y + this.visualStepOffsetY
      : this.pos.y;
  }

  public buildLadderPoseInfo(): LadderPoseInfo | null {
    if (!this.activeLadder) return null;
    const mountProg =
      this.ladderMountTimer > 0
        ? THREE.MathUtils.clamp(1 - this.ladderMountTimer / this.ladderMountDuration, 0, 1)
        : 1;
    return {
      rungX: this.activeLadder.rungX,
      rungZ: this.activeLadder.rungZ,
      outX: this.activeLadder.outX,
      outZ: this.activeLadder.outZ,
      railHalfWidth: this.activeLadder.railHalfWidth,
      baseY: this.activeLadder.baseY,
      topY: this.activeLadder.topY,
      rungYs: this.activeLadder.rungYs,
      exitProgress:
        this.ladderExitTimer > 0
          ? THREE.MathUtils.clamp(1 - this.ladderExitTimer / this.ladderExitDuration, 0, 1)
          : 0,
      mountBlend: this.ladderMountTimer > 0 ? THREE.MathUtils.clamp(mountProg, 0, 1) : 1,
      isTopMount: this.ladderMountTimer > 0 && this.ladderTopMount ? true : undefined,
      airCatchProgress:
        this.ladderAirCatch && this.ladderMountTimer > 0 ? mountProg : undefined,
      airCatchSide: this.ladderAirCatch ? this.ladderAirCatchSide : undefined,
      airCatchSeverity: this.ladderAirCatch
        ? THREE.MathUtils.clamp(0.42 + Math.max(0, -this.ladderAirCatchEntryVelY) * 0.06, 0.42, 1)
        : undefined,
      sliding: this.ladderSliding,
    };
  }

  public computeDoorReachPose(): DoorReachInfo | null {
    if (
      this.climbTimer > 0 ||
      this.activeLadder ||
      this.ragdollEngine.playerState.active ||
      this.wallSlamTimer > 0 ||
      this.doorBargeTimer > 0 ||
      this.doorBargeCooldown > 0 ||
      this.combat.attackModeActive ||
      this.combat.punchTimer > 0 ||
      this.sprintMeter > PLAYER_SPRINT_THRESHOLD ||
      !this.grounded
    ) {
      return null;
    }

    const fwdX = Math.sin(this.currentRotation);
    const fwdZ = Math.cos(this.currentRotation);
    const leftX = Math.cos(this.currentRotation);
    const leftZ = -Math.sin(this.currentRotation);
    const horizSpeed = Math.hypot(this.vel.x, this.vel.z);

    let bestDoor: SwingingDoor | null = null;
    let bestWeight = 0;
    let bestX = 0;
    let bestY = 0;
    let bestZ = 0;
    let bestSide: 1 | -1 = -1;

    for (const door of this.physics.world.doors) {
      if (this.pos.y + STAND_HEIGHT < door.baseY || this.pos.y > door.baseY + door.height) {
        continue;
      }

      const c = Math.cos(door.angle);
      const s = Math.sin(door.angle);
      const leafX = door.closedDirX * c + door.closedDirZ * s;
      const leafZ = -door.closedDirX * s + door.closedDirZ * c;
      const normX = leafZ;
      const normZ = -leafX;

      const relX = this.pos.x - door.hingeX;
      const relZ = this.pos.z - door.hingeZ;
      const proj = relX * leafX + relZ * leafZ;
      if (proj < -0.20 || proj > door.width + 0.22) continue;

      const perp = relX * normX + relZ * normZ;
      const sideSign = perp >= 0 ? 1 : -1;
      const r = THREE.MathUtils.clamp(proj * 0.55 + door.width * 0.72 * 0.45, 0.34, door.width - 0.10);
      const surfaceOffset = door.thickness * 0.5 + 0.035;

      const targetX = door.hingeX + leafX * r + normX * sideSign * surfaceOffset;
      const targetZ = door.hingeZ + leafZ * r + normZ * sideSign * surfaceOffset;
      const handHeight = this.crouching ? 0.76 : 1.15;
      const targetY = THREE.MathUtils.clamp(
        this.pos.y + handHeight,
        door.baseY + 0.42,
        door.baseY + door.height - 0.28
      );

      const chestOriginX = this.pos.x + fwdX * 0.08;
      const chestOriginZ = this.pos.z + fwdZ * 0.08;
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
        const latOffset = (targetX - this.pos.x) * leftX + (targetZ - this.pos.z) * leftZ;
        bestSide = latOffset > 0.12 ? 1 : -1;
      }
    }

    if (!bestDoor || bestWeight <= 0.01) return null;

    this.doorReachPose.targetX = bestX;
    this.doorReachPose.targetY = bestY;
    this.doorReachPose.targetZ = bestZ;
    this.doorReachPose.weight = bestWeight;
    this.doorReachPose.side = bestSide;
    return this.doorReachPose;
  }

  private getFloorHeightUnderPlayer(
    x: number,
    z: number,
    currentY: number,
    stepAllowance = this.grounded ? STEP_UP_MAX_GROUNDED : STEP_UP_MAX_AIR
  ): { y: number; surface: SurfaceType } {
    return this.physics.getFloorHeightUnder(x, z, currentY, stepAllowance);
  }

  private hasOverheadClearance(x: number, y: number, z: number, targetHeight: number): boolean {
    return this.physics.hasOverheadClearance(x, y, z, targetHeight);
  }

  private getStaminaClimbSpeedFactor(settings: ControllerSettings): number {
    if (settings.infiniteStamina || this.stamina >= 100) {
      return 1.0;
    }
    const s = THREE.MathUtils.clamp(this.stamina, 0, 100);
    if (s >= 10) {
      const t = (100 - s) / 90;
      return 1.0 - 0.45 * Math.pow(t, 1.15);
    }
    const lowT = (10 - s) / 10;
    return 0.55 - 0.35 * Math.pow(lowT, 1.25);
  }

  private triggerWallSlam(
    wallNx: number,
    wallNz: number,
    impactSpeed: number,
    playerRagdoll: ActiveHumanoidRagdoll,
    playerRig: PlayerRig,
    animRuntime: AnimRuntimeState,
    onCameraImpactVel: (delta: number) => void,
    onSpawnImpactFx: (x: number, y: number, z: number, strength: number) => void
  ): void {
    const len = Math.hypot(wallNx, wallNz);
    const nx = len > 1e-4 ? wallNx / len : -Math.sin(this.currentRotation);
    const nz = len > 1e-4 ? wallNz / len : -Math.cos(this.currentRotation);

    this.currentRotation = Math.atan2(-nx, -nz);
    this.aimingRotation = this.currentRotation;

    this.sprintMeter = 0;
    this.moveBlendRatio = 0;
    this.lastResolvedSpeed = 0;
    this.skidTimer = 0;
    this.jumpLaunchPending = false;
    this.jumpQueued = false;
    this.spaceMountQueued = false;
    animRuntime.turnLean = 0;

    const hitStrength = THREE.MathUtils.clamp((impactSpeed - 2.6) / 3.8, 0.55, 1.15);
    const wallTouchX = this.pos.x - nx * (PLAYER_RADIUS * 0.9);
    const wallTouchZ = this.pos.z - nz * (PLAYER_RADIUS * 0.9);
    onSpawnImpactFx(wallTouchX, this.pos.y + 0.95, wallTouchZ, hitStrength * 0.92);

    const dmg = Math.min(Math.max(0, this.health - 25), 10);
    this.health = Math.max(Math.min(this.health, 25), this.health - dmg);
    if (dmg > 0) {
      this.recentDamage = dmg;
      this.recentDamageTimer = 0.85;
    }

    // Nudge minimally clear of the wall surface and slump straight down into GTA 5 Euphoria ragdoll
    this.pos.x += nx * 0.03;
    this.pos.z += nz * 0.03;
    const reboundHoriz = THREE.MathUtils.clamp(impactSpeed * 0.14, 0.35, 0.68);
    const fallVelX = nx * reboundHoriz;
    const fallVelY = -0.35;
    const fallVelZ = nz * reboundHoriz;

    this.wallSlamTimer = 0;
    onCameraImpactVel(-(3.2 + hitStrength * 1.8));
    this.startFallRagdoll(
      playerRagdoll,
      playerRig,
      nx,
      nz,
      fallVelX,
      fallVelY,
      fallVelZ,
      true,
      true
    );
  }

  private tryFindClimbableLedge(fromAir: boolean, settings: ControllerSettings): ClimbPlan | null {
    const fwdX = Math.sin(this.currentRotation);
    const fwdZ = Math.cos(this.currentRotation);
    const probeDist = fromAir ? PLAYER_RADIUS + 0.44 : PLAYER_RADIUS + 0.42;
    const probeX = this.pos.x + fwdX * probeDist;
    const probeZ = this.pos.z + fwdZ * probeDist;

    let best: WorldBoxCollider | null = null;
    let bestTop = -Infinity;

    for (const box of this.physics.world.colliders) {
      if (!box.climbable) continue;
      // Never climb or vault onto a platform the player is already standing on or above
      const alreadyOnBoxXZ =
        this.pos.x >= box.minX - (SUPPORT_RADIUS + 0.08) &&
        this.pos.x <= box.maxX + (SUPPORT_RADIUS + 0.08) &&
        this.pos.z >= box.minZ - (SUPPORT_RADIUS + 0.08) &&
        this.pos.z <= box.maxZ + (SUPPORT_RADIUS + 0.08);
      const relTop = box.maxY - this.pos.y;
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
            this.hasOverheadClearance(probeX, box.maxY, probeZ, STAND_HEIGHT) &&
            !this.physics.isClimbPathBlocked(this.pos, box, probeX, probeZ)
          ) {
            best = box;
            bestTop = box.maxY;
          }
        }
      }
    }

    if (!best) return null;

    const edgeX = THREE.MathUtils.clamp(this.pos.x, best.minX, best.maxX);
    const edgeZ = THREE.MathUtils.clamp(this.pos.z, best.minZ, best.maxZ);
    let inX = edgeX - this.pos.x;
    let inZ = edgeZ - this.pos.z;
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
    const relTop = best.maxY - this.pos.y;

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
    const startFloor = this.getFloorHeightUnderPlayer(
      this.pos.x,
      this.pos.z,
      this.pos.y,
      STEP_UP_MAX_GROUNDED
    ).y;

    if (isThinObstacle && relTop <= 1.65) {
      const landX = edgeX + inX * 0.9;
      const landZ = edgeZ + inZ * 0.9;
      const farFloor = this.getFloorHeightUnderPlayer(landX, landZ, best.maxY, STEP_UP_MAX_GROUNDED);
      const dropH = best.maxY - farFloor.y;
      if (
        dropH > 0.35 &&
        dropH <= 2.4 &&
        this.hasOverheadClearance(landX, farFloor.y, landZ, STAND_HEIGHT)
      ) {
        const isLowVault = relTop <= 0.95;
        const hangPos = new THREE.Vector3(
          THREE.MathUtils.lerp(this.pos.x, edgeX - inX * 0.22, 0.55),
          Math.max(
            startFloor,
            isLowVault
              ? Math.max(this.pos.y, best.maxY - 0.55)
              : THREE.MathUtils.clamp(this.pos.y, best.maxY - 1.05, best.maxY - 0.25)
          ),
          THREE.MathUtils.lerp(this.pos.z, edgeZ - inZ * 0.22, 0.55)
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
          startPos: this.pos.clone(),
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
            THREE.MathUtils.lerp(this.pos.x, edgeX - inX * 0.3, 0.72),
            fromAir
              ? THREE.MathUtils.clamp(
                  this.pos.y + 0.12,
                  Math.max(startFloor, best.maxY - 1.75),
                  best.maxY - 0.68
                )
              : Math.max(startFloor + 0.08, best.maxY - 1.76),
            THREE.MathUtils.lerp(this.pos.z, edgeZ - inZ * 0.3, 0.72)
          )
        : new THREE.Vector3(
            THREE.MathUtils.lerp(this.pos.x, edgeX - inX * 0.24, 0.75),
            fromAir
              ? Math.max(startFloor, Math.min(this.pos.y + 0.08, best.maxY - 0.34))
              : startFloor + Math.min(0.11, Math.max(0.03, relTop * 0.09)),
            THREE.MathUtils.lerp(this.pos.z, edgeZ - inZ * 0.24, 0.75)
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
      startPos: this.pos.clone(),
      hangPos,
      edgePos,
      endPos,
      leftHandWorld,
      rightHandWorld,
      ledgeTopY: best.maxY,
      startFloorY: startFloor,
    };
  }

  private startClimb(plan: ClimbPlan, animRuntime: AnimRuntimeState): void {
    this.climbCounter += 1;
    const mir: 1 | -1 = this.climbCounter % 2 === 0 ? 1 : -1;
    this.climbMode = plan.mode;
    this.climbFromAir = plan.fromAir;
    this.climbDuration = plan.duration;
    this.climbTimer = plan.duration;
    this.climbTargetYaw = plan.targetYaw;
    this.climbStartPos.copy(plan.startPos);
    const inX = Math.sin(plan.targetYaw);
    const inZ = Math.cos(plan.targetYaw);
    const tanX = inZ;
    const tanZ = -inX;
    let vx = this.vel.x;
    let vz = this.vel.z;
    if (plan.mode === 'TALL') {
      const inward = vx * inX + vz * inZ;
      if (inward > 0) {
        vx -= inward * 0.85 * inX;
        vz -= inward * 0.85 * inZ;
      }
    }
    const hSpeed = Math.hypot(vx, vz);
    const hScale = hSpeed > 3.6 ? 3.6 / hSpeed : 1.0;
    this.climbStartVel.set(
      vx * hScale,
      THREE.MathUtils.clamp(this.vel.y, -1.8, 4.2),
      vz * hScale
    );
    this.climbHangPos.copy(plan.hangPos);
    this.climbEdgePos.copy(plan.edgePos);
    this.climbEndPos.copy(plan.endPos);
    this.climbLeftHandWorld.copy(plan.leftHandWorld);
    this.climbRightHandWorld.copy(plan.rightHandWorld);
    this.climbInDir.set(inX, 0, inZ);
    this.climbLedgeTopY = plan.ledgeTopY;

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
    animRuntime.climbVariant = (this.climbCounter * 0.37) % 1;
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

    this.vel.set(0, 0, 0);
    this.grounded = false;
    this.crouching = false;
    this.crouchWanted = false;
  }

  private isNearAnyLadder(): boolean {
    const fwdX = Math.sin(this.currentRotation);
    const fwdZ = Math.cos(this.currentRotation);
    for (const ladder of this.physics.world.ladders ?? []) {
      if (this.pos.y < ladder.baseY + 0.3 || this.pos.y > ladder.topY + 0.15) continue;
      const dx = this.pos.x - ladder.rungX;
      const dz = this.pos.z - ladder.rungZ;
      const outDist = dx * ladder.outX + dz * ladder.outZ;
      const latDist = Math.abs(dx * -ladder.outZ + dz * ladder.outX);
      const facingLadderDot = fwdX * -ladder.outX + fwdZ * -ladder.outZ;
      if (outDist >= -0.15 && outDist <= 0.95 && latDist <= 0.55 && facingLadderDot > 0.05) {
        return true;
      }
    }
    return false;
  }

  private startFallRagdoll(
    playerRagdoll: ActiveHumanoidRagdoll,
    playerRig: PlayerRig,
    dirX: number,
    dirZ: number,
    fallVelX = this.vel.x,
    fallVelY = this.vel.y,
    fallVelZ = this.vel.z,
    damageAlreadyApplied = false,
    wallSlam = false
  ): void {
    this.ragdollEngine.startPlayerFall(
      playerRagdoll,
      playerRig.joints,
      this.pos,
      this.currentRotation,
      dirX,
      dirZ,
      fallVelX,
      fallVelY,
      fallVelZ,
      this.wasted,
      damageAlreadyApplied,
      wallSlam
    );

    this.grounded = false;
    this.visualStepOffsetY = 0;
    this.airborneTime = 0;
    this.jumpedIntoAir = false;
    this.crouching = false;
    this.crouchWanted = false;
    this.moveBlendRatio = 0;
    this.state = 'RAGDOLL_FALL';
  }

  private triggerManualRagdoll(
    playerRagdoll: ActiveHumanoidRagdoll,
    playerRig: PlayerRig
  ): void {
    this.combat.cancel();
    this.wallSlamTimer = 0;
    this.skidTimer = 0;
    this.jumpLaunchPending = false;
    this.jumpQueued = false;
    this.spaceMountQueued = false;
    const fwdX = Math.sin(this.currentRotation);
    const fwdZ = Math.cos(this.currentRotation);
    const hSpd = Math.hypot(this.vel.x, this.vel.z);
    const dirX = hSpd > 0.2 ? this.vel.x / hSpd : fwdX;
    const dirZ = hSpd > 0.2 ? this.vel.z / hSpd : fwdZ;
    const diveBoost = hSpd > 0.8 ? 1.25 : 0.35;
    const fallVx = this.vel.x * 0.85 + dirX * diveBoost;
    const fallVy = this.grounded ? 0.35 : this.vel.y;
    const fallVz = this.vel.z * 0.85 + dirZ * diveBoost;
    this.sprintMeter = 0;
    this.startFallRagdoll(playerRagdoll, playerRig, dirX, dirZ, fallVx, fallVy, fallVz, false);
  }

  private applyFallDamage(
    impactSpeed: number,
    settings: ControllerSettings,
    surface: SurfaceType = this.currentSurface,
    onWasted?: () => void
  ): void {
    if (impactSpeed <= FALL_SAFE_SPEED || this.wasted) return;
    const phys = getPhysiqueModifiers(settings.muscle, settings.fat);
    const vSafeSq = FALL_SAFE_SPEED * FALL_SAFE_SPEED;
    const vLethalSq = 21.8 * 21.8;
    const energyRatio = Math.max(0, (impactSpeed * impactSpeed - vSafeSq) / (vLethalSq - vSafeSq));
    const surfaceMult = surface === 'grass' ? 0.82 : surface === 'wood' ? 0.9 : 1.0;
    const baseDmg = Math.pow(energyRatio, 1.12) * 100.0 * surfaceMult;
    const dmg = Math.min(this.maxHealth, Math.max(1, Math.round(baseDmg * phys.fallDamageMult)));
    this.health = Math.max(0, this.health - dmg);
    this.recentDamage = dmg;
    this.recentDamageTimer = 0.85;
    if (this.health <= 0) {
      this.wasted = true;
      this.wastedTimer = 0;
      onWasted?.();
    }
  }

  private startAirCatchLadder(
    ladder: LadderVolume,
    latSigned: number,
    settings: ControllerSettings,
    onCameraImpactVel: (delta: number) => void
  ): void {
    const downwardSpeed = Math.max(0, -this.vel.y);
    const catchStartY = THREE.MathUtils.clamp(this.pos.y, ladder.baseY + 0.02, ladder.topY - 0.26);

    const climbMult = getPhysiqueModifiers(settings.muscle, settings.fat).climbSpeedMult;
    const catchDuration =
      downwardSpeed < 3.4
        ? THREE.MathUtils.lerp(1.04, 1.22, downwardSpeed / 3.4)
        : THREE.MathUtils.clamp(1.22 + (downwardSpeed - 3.4) * 0.035, 1.22, 1.56);
    const sagDist =
      downwardSpeed < 3.4
        ? THREE.MathUtils.lerp(0.16, 0.28, downwardSpeed / 3.4)
        : THREE.MathUtils.clamp(0.28 + (downwardSpeed - 3.4) * 0.036, 0.28, 0.58);
    const peakSagY = Math.max(ladder.baseY, catchStartY - sagDist);
    const pullUpBack = Math.min(0.24, (catchStartY - peakSagY) * 0.54);
    const settledEndY = THREE.MathUtils.clamp(
      peakSagY + pullUpBack,
      ladder.baseY,
      ladder.topY - 0.26
    );

    this.activeLadder = ladder;
    this.ladderAirCatch = true;
    this.ladderTopMount = false;
    this.ladderAirCatchEntryVelY = this.vel.y;
    this.ladderAirCatchPeakSagY = peakSagY;
    this.ladderAirCatchSide =
      Math.abs(latSigned) > 0.04
        ? latSigned >= 0
          ? 1
          : -1
        : ++this.climbCounter % 2 === 0
        ? 1
        : -1;
    this.ladderMountDuration = catchDuration;
    this.ladderMountTimer = catchDuration;
    this.ladderMountStartPos.set(this.pos.x, catchStartY, this.pos.z);
    this.ladderMountEndPos.set(
      ladder.rungX + ladder.outX * 0.34,
      settledEndY,
      ladder.rungZ + ladder.outZ * 0.34
    );
    this.ladderExitTimer = 0;
    this.ladderClimbSpeed = 0;
    this.ladderDropQueued = false;
    this.crouching = false;
    this.crouchWanted = false;
    this.vel.set(0, 0, 0);
    this.grounded = false;
    this.jumpedIntoAir = false;
    this.airborneTime = 0;
    this.visualStepOffsetY = 0;
    this.moveBlendRatio = 0;
    onCameraImpactVel(
      -THREE.MathUtils.clamp(
        (0.95 + downwardSpeed * 0.28) / Math.max(0.75, climbMult),
        0.95,
        4.1
      )
    );
  }

  private tryAutoGrabLadderInAir(
    settings: ControllerSettings,
    onCameraImpactVel: (delta: number) => void,
    floorY?: number
  ): LadderVolume | null {
    if (
      this.ladderCooldownTimer > 0 ||
      this.grounded ||
      this.wasted ||
      this.ragdollEngine.playerState.active ||
      this.climbTimer > 0 ||
      this.activeLadder
    ) {
      return null;
    }

    const fwdX = Math.sin(this.currentRotation);
    const fwdZ = Math.cos(this.currentRotation);
    const curFloorY =
      floorY ??
      this.getFloorHeightUnderPlayer(this.pos.x, this.pos.z, this.pos.y, STEP_UP_MAX_AIR).y;

    for (const ladder of this.physics.world.ladders ?? []) {
      const meaningfullyAirborne =
        this.jumpedIntoAir || this.airborneTime > 0.14 || this.pos.y - curFloorY >= 0.24;
      if (!meaningfullyAirborne) continue;

      const dx = this.pos.x - ladder.rungX;
      const dz = this.pos.z - ladder.rungZ;
      const outDist = dx * ladder.outX + dz * ladder.outZ;
      const latSigned = dx * -ladder.outZ + dz * ladder.outX;
      const latDist = Math.abs(latSigned);
      const facingLadderDot = fwdX * -ladder.outX + fwdZ * -ladder.outZ;

      if (
        this.pos.y >= ladder.baseY + 0.45 &&
        this.pos.y <= ladder.topY + 0.04 &&
        (this.pos.y <= ladder.topY - 0.18 || this.vel.y <= 0.8) &&
        this.vel.y >= -15.5 &&
        outDist >= -0.06 &&
        outDist <= 0.86 &&
        latDist <= 0.44 &&
        facingLadderDot > 0.15
      ) {
        this.startAirCatchLadder(ladder, latSigned, settings, onCameraImpactVel);
        return ladder;
      }
    }
    return null;
  }

  private tryMountLadderWithSpace(
    settings: ControllerSettings,
    onCameraImpactVel: (delta: number) => void
  ): LadderVolume | null {
    if (this.ladderCooldownTimer > 0 || this.crouching) return null;

    const fwdX = Math.sin(this.currentRotation);
    const fwdZ = Math.cos(this.currentRotation);

    for (const ladder of this.physics.world.ladders ?? []) {
      const dx = this.pos.x - ladder.rungX;
      const dz = this.pos.z - ladder.rungZ;
      const outDist = dx * ladder.outX + dz * ladder.outZ;
      const latSigned = dx * -ladder.outZ + dz * ladder.outX;
      const latDist = Math.abs(latSigned);
      const facingLadderDot = fwdX * -ladder.outX + fwdZ * -ladder.outZ;

      // 1) Ground or mid-air directly in front of ladder rungs & facing roughly toward tower
      if (
        this.pos.y >= ladder.baseY - 0.25 &&
        this.pos.y <= ladder.topY - 0.2 &&
        outDist >= -0.05 &&
        outDist <= 0.85 &&
        latDist <= 0.42 &&
        facingLadderDot > -0.15
      ) {
        if (!this.grounded) {
          this.startAirCatchLadder(ladder, latSigned, settings, onCameraImpactVel);
          return ladder;
        }
        const clampedY = THREE.MathUtils.clamp(this.pos.y, ladder.baseY, ladder.topY - 0.34);
        this.activeLadder = ladder;
        this.ladderAirCatch = false;
        this.ladderTopMount = false;
        this.ladderMountDuration = 0.42;
        this.ladderMountTimer = this.ladderMountDuration;
        this.ladderMountStartPos.copy(this.pos);
        this.ladderMountEndPos.set(
          ladder.rungX + ladder.outX * 0.34,
          clampedY,
          ladder.rungZ + ladder.outZ * 0.34
        );
        this.ladderExitTimer = 0;
        this.ladderClimbSpeed = 0;
        this.ladderDropQueued = false;
        this.vel.set(0, 0, 0);
        this.grounded = false;
        return ladder;
      }

      // 2) Top deck center opening only (not wing railings, and not while running/sprinting to leap off)
      if (
        this.grounded &&
        this.lastResolvedSpeed < 2.6 &&
        Math.abs(this.pos.y - ladder.topY) <= 0.18 &&
        outDist >= -0.78 &&
        outDist <= 0.02 &&
        latDist <= 0.42 &&
        facingLadderDot < -0.15
      ) {
        this.activeLadder = ladder;
        this.ladderAirCatch = false;
        this.ladderTopMount = true;
        this.ladderMountDuration = 0.56;
        this.ladderMountTimer = this.ladderMountDuration;
        this.ladderMountStartPos.copy(this.pos);
        this.ladderMountEndPos.set(
          ladder.rungX + ladder.outX * 0.34,
          ladder.topY - 0.36,
          ladder.rungZ + ladder.outZ * 0.34
        );
        this.ladderExitTimer = 0;
        this.ladderClimbSpeed = 0;
        this.ladderDropQueued = false;
        this.vel.set(0, 0, 0);
        this.grounded = false;
        return ladder;
      }
    }
    return null;
  }

  private executeJumpLaunch(
    hasMoveInput: boolean,
    desiredDirX: number,
    desiredDirZ: number,
    movingBackward: boolean,
    settings: ControllerSettings,
    animRuntime: AnimRuntimeState
  ): void {
    const climbPlan = this.tryFindClimbableLedge(false, settings);
    if (climbPlan) {
      this.startClimb(climbPlan, animRuntime);
      return;
    }

    const phys = getPhysiqueModifiers(settings.muscle, settings.fat);
    const statModifier = phys.jumpMult;
    if (!settings.infiniteStamina) {
      this.stamina = Math.max(0, this.stamina - JUMP_STAMINA_COST * phys.staminaDrainMult);
      if (this.stamina <= 0.1) {
        this.exhaustedTimer = 2.4;
        this.sprintMeter = 0;
      }
    }

    const blocked = this.physics.isJumpBlockedAhead(this.pos, this.currentRotation);
    this.vel.y = JUMP_FORCE_BASE * statModifier;
    this.grounded = false;
    this.jumpedIntoAir = true;
    this.airborneTime = 0;

    if (blocked) {
      this.vel.x = 0;
      this.vel.z = 0;
    } else if (!hasMoveInput && this.moveBlendRatio < 0.25) {
      // Standing jump without directional input hops vertically in place (never flings over railings)
      this.vel.x *= 0.25;
      this.vel.z *= 0.25;
    } else {
      let horizJump = 3.2;
      if (this.moveBlendRatio > 2.0) {
        horizJump = 7.0;
      } else if (this.moveBlendRatio > 1.2) {
        horizJump = 5.2;
      }
      if (movingBackward) {
        horizJump = Math.min(horizJump, 2.5);
      }
      horizJump *= statModifier;

      const curHoriz = Math.hypot(this.vel.x, this.vel.z);
      if (curHoriz < horizJump) {
        const dirLen = Math.hypot(desiredDirX, desiredDirZ);
        const jx = dirLen > 1e-4 ? desiredDirX / dirLen : Math.sin(this.currentRotation);
        const jz = dirLen > 1e-4 ? desiredDirZ / dirLen : Math.cos(this.currentRotation);
        this.vel.x = jx * horizJump;
        this.vel.z = jz * horizJump;
      }
    }
  }

  public step(dt: number, nowSec: number, ctx: MovementStepContext): void {
    const timeStep = dt * 50.0;
    this.prevRotation = this.currentRotation;
    if (this.ladderCooldownTimer > 0) {
      this.ladderCooldownTimer = Math.max(0, this.ladderCooldownTimer - dt);
    }
    if (this.recentDamageTimer > 0) {
      this.recentDamageTimer = Math.max(0, this.recentDamageTimer - dt);
      if (this.recentDamageTimer === 0) {
        this.recentDamage = 0;
      }
    }
    if (this.exhaustedTimer > 0) {
      this.exhaustedTimer = Math.max(0, this.exhaustedTimer - dt);
    }
    if (this.doorBargeTimer > 0) {
      this.doorBargeTimer = Math.max(0, this.doorBargeTimer - dt);
    }
    if (this.doorBargeCooldown > 0) {
      this.doorBargeCooldown = Math.max(0, this.doorBargeCooldown - dt);
    }
    this.combat.tickTimers(dt);

    this.physics.stepWorld(dt);
    this.ragdollEngine.resolveAllInterRagdollCollisions();

    if (this.wasted) {
      this.wastedTimer += dt;
      if (!this.ragdollEngine.playerState.active) {
        const moveLen = Math.hypot(this.vel.x, this.vel.z);
        const dirX = moveLen > 0.15 ? this.vel.x / moveLen : Math.sin(this.currentRotation);
        const dirZ = moveLen > 0.15 ? this.vel.z / moveLen : Math.cos(this.currentRotation);
        this.startFallRagdoll(
          ctx.playerRagdoll,
          ctx.playerRig,
          dirX,
          dirZ,
          this.vel.x,
          this.vel.y,
          this.vel.z,
          true
        );
      }
    }

    // 0. Heavy GTA-Style 11-Segment Articulated Rigid-Body Ragdoll & Floor Get-Up
    if (this.ragdollEngine.playerState.active) {
      this.combat.cancel();
      const ragRef = {
        currentRotation: this.currentRotation,
        surface: this.currentSurface,
        grounded: this.grounded,
      };
      const ragResult = this.ragdollEngine.stepPlayerFall(
        ctx.playerRagdoll,
        dt,
        this.pos,
        this.vel,
        ragRef,
        this.physics.world.dummies,
        this.wasted,
        {
          getFloorHeightUnder: (x, z, y) =>
            this.physics.getFloorHeightUnder(x, z, y, STEP_UP_MAX_AIR),
          onFallDamage: (impactSpeed, surface) => {
            this.applyFallDamage(impactSpeed, ctx.settings, surface, ctx.onWasted);
          },
          onFloorImpact: (x, floorY, z, slapScale) => {
            ctx.onSpawnImpactFx(x, floorY, z, slapScale);
            ctx.onCameraImpactVel(-(slapScale * 3.2));
          },
          onRecovered: (pelvisX, floorY, pelvisZ, recoveredYaw) => {
            this.currentRotation = recoveredYaw;
            ctx.playerRig.applyBodyStats(ctx.settings.muscle, ctx.settings.fat);
            this.pos.set(pelvisX, floorY, pelvisZ);
            this.vel.set(0, 0, 0);
            this.grounded = true;
            this.moveBlendRatio = 0;
            if (!this.hasOverheadClearance(this.pos.x, this.pos.y, this.pos.z, STAND_HEIGHT)) {
              this.crouching = true;
              this.crouchWanted = true;
            }
            const nextState: MovementState = this.crouching ? 'CROUCH_IDLE' : 'IDLE';
            this.state = nextState;
            ctx.playerRig.joints.root.position.copy(this.pos);
            ctx.playerRig.joints.root.rotation.set(0, this.currentRotation, 0);
            ctx.resetAnimRuntime(nextState);
          },
        }
      );

      if (ctx.playerRagdoll.mode === 'GET_UP') {
        const swHit = this.physics.checkPlayerSweeperHit(this.pos, this.vel, 1.45);
        if (swHit) {
          ctx.playerRagdoll.interruptGetUp(
            swHit.velX,
            swHit.velY,
            swHit.velZ,
            Math.max(2.6, swHit.strength * 3.0)
          );
          this.ragdollEngine.playerState.onGround = false;
          ctx.onSpawnImpactFx(swHit.contactX, swHit.contactY, swHit.contactZ, swHit.strength);
          ctx.onCameraImpactVel(-(2.8 + swHit.strength * 1.4));
        }
      }

      this.ragdollEngine.resolveAllInterRagdollCollisions();

      this.currentSurface = ragRef.surface;
      if (ragResult === 'RECOVERED') {
        return;
      }

      this.currentRotation = ragRef.currentRotation;
      this.grounded = ragRef.grounded;
      this.state = 'RAGDOLL_FALL';
      this.jumpQueued = false;
      return;
    }

    // 0a. Rotating Ragdoll Sweeper Machine Impact Check
    if (!this.activeLadder && this.climbTimer <= 0) {
      const activeH = this.crouching ? CROUCH_HEIGHT : STAND_HEIGHT;
      const swHit = this.physics.checkPlayerSweeperHit(this.pos, this.vel, activeH);
      if (swHit) {
        this.combat.cancel();
        this.sprintMeter = 0;
        this.moveBlendRatio = 0;
        ctx.onSpawnImpactFx(swHit.contactX, swHit.contactY, swHit.contactZ, swHit.strength);
        ctx.onCameraImpactVel(-(2.8 + swHit.strength * 1.4));
        this.startFallRagdoll(
          ctx.playerRagdoll,
          ctx.playerRig,
          swHit.dirX,
          swHit.dirZ,
          swHit.velX,
          swHit.velY,
          swHit.velZ,
          false
        );
        return;
      }
    }

    // 0b. Active Precision Ladder Climbing (smooth mount + climb + smooth deck step-off)
    if (this.activeLadder) {
      this.combat.cancel();
      const ladder = this.activeLadder;
      const physClimbMult = getPhysiqueModifiers(
        ctx.settings.muscle,
        ctx.settings.fat
      ).climbSpeedMult;
      const staminaClimbFactor = this.getStaminaClimbSpeedFactor(ctx.settings);
      const ladderClimbMult = physClimbMult * staminaClimbFactor;
      const yawDiff = shortestAngleDiff(this.currentRotation, ladder.facingYaw);
      this.currentRotation = normalizeAngle(this.currentRotation + yawDiff * Math.min(1, 12 * dt));

      if (this.ladderMountTimer > 0) {
        this.ladderSliding = false;
        const mountRate = this.ladderAirCatch
          ? physClimbMult * (0.45 + 0.55 * staminaClimbFactor)
          : ladderClimbMult;
        this.ladderMountTimer = Math.max(0, this.ladderMountTimer - dt * mountRate);
        const mountP = THREE.MathUtils.clamp(
          1 - this.ladderMountTimer / this.ladderMountDuration,
          0,
          1
        );

        if (this.ladderAirCatch) {
          // Snappy real-time arrest whip -> multi-beat hang/slip/scramble -> crisp hoist (zero slow-mo)
          const xzT = THREE.MathUtils.smoothstep(mountP, 0.0, 0.36);
          const leftX = -ladder.outZ;
          const leftZ = ladder.outX;
          const swayFade = 1 - THREE.MathUtils.smoothstep(mountP, 0.56, 0.86);
          const outSwing =
            Math.sin(THREE.MathUtils.clamp(mountP / 0.18, 0, 1) * Math.PI) * 0.11 -
            Math.sin(THREE.MathUtils.clamp((mountP - 0.14) / 0.28, 0, 1) * Math.PI) * 0.06 +
            Math.sin(mountP * Math.PI * 5.2) * 0.022 * swayFade;
          const latShift =
            this.ladderAirCatchSide *
            0.08 *
            Math.sin(THREE.MathUtils.clamp(mountP / 0.56, 0, 1) * Math.PI);
          this.pos.x =
            THREE.MathUtils.lerp(this.ladderMountStartPos.x, this.ladderMountEndPos.x, xzT) +
            ladder.outX * outSwing +
            leftX * latShift;
          this.pos.z =
            THREE.MathUtils.lerp(this.ladderMountStartPos.z, this.ladderMountEndPos.z, xzT) +
            ladder.outZ * outSwing +
            leftZ * latShift;

          if (mountP <= 0.15) {
            // Fast fall arrest (~0.18–0.23s) matching real gravity instead of slow-mo stretch
            const sagT = THREE.MathUtils.clamp(mountP / 0.15, 0, 1);
            const sagEase = 1 - Math.pow(1 - sagT, 2.2);
            this.pos.y = THREE.MathUtils.lerp(
              this.ladderMountStartPos.y,
              this.ladderAirCatchPeakSagY,
              sagEase
            );
          } else if (mountP <= 0.74) {
            // Elastic arrest rebound + sharp grip-slip jolt + trailing-hand catch tug while feet scramble
            const subT = (mountP - 0.15) / 0.59;
            const bounce =
              Math.sin(THREE.MathUtils.clamp(subT / 0.24, 0, 1) * Math.PI) * 0.052;
            const slip =
              Math.sin(THREE.MathUtils.clamp((subT - 0.26) / 0.2, 0, 1) * Math.PI) * -0.065;
            const tug =
              Math.sin(THREE.MathUtils.clamp((subT - 0.48) / 0.22, 0, 1) * Math.PI) * 0.032;
            this.pos.y = Math.max(ladder.baseY, this.ladderAirCatchPeakSagY + bounce + slip + tug);
          } else {
            // Crisp real-speed pull-up onto settled climbing rungs
            const recT = THREE.MathUtils.smoothstep((mountP - 0.74) / 0.26, 0, 1);
            this.pos.y = THREE.MathUtils.lerp(
              this.ladderAirCatchPeakSagY,
              this.ladderMountEndPos.y,
              recT
            );
          }

          if (mountP > 0.48 && (this.jumpQueued || this.ladderDropQueued)) {
            const isJumpOff = this.jumpQueued;
            this.jumpQueued = false;
            this.ladderDropQueued = false;
            this.spaceMountQueued = false;
            this.ladderMountTimer = 0;
            this.ladderAirCatch = false;
            this.ladderTopMount = false;
            if (isJumpOff) {
              const phys = getPhysiqueModifiers(ctx.settings.muscle, ctx.settings.fat);
              if (!ctx.settings.infiniteStamina) {
                this.stamina = Math.max(
                  0,
                  this.stamina - LADDER_JUMP_STAMINA_COST * phys.staminaDrainMult
                );
                if (this.stamina <= 0.1) {
                  this.exhaustedTimer = 2.4;
                  this.sprintMeter = 0;
                }
              }
              this.vel.set(ladder.outX * 2.8, 3.8, ladder.outZ * 2.8);
              this.jumpedIntoAir = true;
              this.airborneTime = 0;
              this.state = 'JUMP';
            } else {
              this.vel.set(ladder.outX * 0.9, -0.35, ladder.outZ * 0.9);
              this.jumpedIntoAir = false;
              this.airborneTime = 0.18;
              this.state = 'FALL';
            }
            this.grounded = false;
            this.visualStepOffsetY = 0;
            this.activeLadder = null;
            this.ladderCooldownTimer = 1.05;
            return;
          }
        } else if (this.ladderTopMount) {
          // Step cleanly out over tower deck lip before dropping feet onto top rungs
          const xzT = THREE.MathUtils.smoothstep(mountP, 0.0, 0.56);
          const yT = THREE.MathUtils.smoothstep(mountP, 0.24, 1.0);
          this.pos.x = THREE.MathUtils.lerp(this.ladderMountStartPos.x, this.ladderMountEndPos.x, xzT);
          this.pos.z = THREE.MathUtils.lerp(this.ladderMountStartPos.z, this.ladderMountEndPos.z, xzT);
          this.pos.y = THREE.MathUtils.lerp(this.ladderMountStartPos.y, this.ladderMountEndPos.y, yT);
        } else {
          const smoothT = THREE.MathUtils.smoothstep(mountP, 0, 1);
          this.pos.lerpVectors(this.ladderMountStartPos, this.ladderMountEndPos, smoothT);
        }

        if (this.ladderMountTimer === 0) {
          this.pos.copy(this.ladderMountEndPos);
          this.ladderAirCatch = false;
          this.ladderTopMount = false;
        }

        this.vel.set(0, 0, 0);
        this.state = 'LADDER_CLIMB';
        this.jumpQueued = false;
        this.ladderDropQueued = false;
        this.spaceMountQueued = false;
        return;
      }

      if (this.ladderExitTimer > 0) {
        this.ladderSliding = false;
        this.ladderExitTimer = Math.max(0, this.ladderExitTimer - dt * ladderClimbMult);
        const exitP = THREE.MathUtils.clamp(
          1 - this.ladderExitTimer / this.ladderExitDuration,
          0,
          1
        );
        const xzT = THREE.MathUtils.smoothstep(exitP, 0.08, 1.0);
        const yT = THREE.MathUtils.smoothstep(exitP, 0.0, 0.72);
        this.pos.x = THREE.MathUtils.lerp(this.ladderExitStartPos.x, this.ladderExitEndPos.x, xzT);
        this.pos.z = THREE.MathUtils.lerp(this.ladderExitStartPos.z, this.ladderExitEndPos.z, xzT);
        this.pos.y = THREE.MathUtils.lerp(this.ladderExitStartPos.y, this.ladderExitEndPos.y, yT);
        this.vel.set(0, 0, 0);
        this.state = 'LADDER_CLIMB';
        if (this.ladderExitTimer === 0) {
          this.pos.copy(this.ladderExitEndPos);
          this.grounded = true;
          this.activeLadder = null;
          this.ladderAirCatch = false;
          this.ladderCooldownTimer = 1.0;
          this.moveBlendRatio = 0;
        }
        this.jumpQueued = false;
        this.ladderDropQueued = false;
        this.spaceMountQueued = false;
        return;
      }

      const climbUp = ctx.keys.has('KeyW') || ctx.keys.has('ArrowUp');
      const climbDown = ctx.keys.has('KeyS') || ctx.keys.has('ArrowDown');
      const climbDir = (climbUp ? 1 : 0) - (climbDown ? 1 : 0);
      const isSliding = climbDir < 0 && this.sprintHeld;
      this.ladderSliding = isSliding;

      const outDist = isSliding ? 0.38 : 0.34;
      const targetX = ladder.rungX + ladder.outX * outDist;
      const targetZ = ladder.rungZ + ladder.outZ * outDist;
      this.pos.x = THREE.MathUtils.damp(this.pos.x, targetX, 16, dt);
      this.pos.z = THREE.MathUtils.damp(this.pos.z, targetZ, 16, dt);

      if (this.jumpQueued) {
        this.jumpQueued = false;
        this.ladderDropQueued = false;
        this.spaceMountQueued = false;
        this.ladderSliding = false;
        const phys = getPhysiqueModifiers(ctx.settings.muscle, ctx.settings.fat);
        if (!ctx.settings.infiniteStamina) {
          this.stamina = Math.max(
            0,
            this.stamina - LADDER_JUMP_STAMINA_COST * phys.staminaDrainMult
          );
          if (this.stamina <= 0.1) {
            this.exhaustedTimer = 2.4;
            this.sprintMeter = 0;
          }
        }
        this.vel.set(ladder.outX * 2.8, 3.8, ladder.outZ * 2.8);
        this.grounded = false;
        this.jumpedIntoAir = true;
        this.airborneTime = 0;
        this.visualStepOffsetY = 0;
        this.activeLadder = null;
        this.ladderAirCatch = false;
        this.ladderCooldownTimer = 1.05;
        this.state = 'JUMP';
        return;
      }
      if (this.ladderDropQueued) {
        this.ladderDropQueued = false;
        this.jumpQueued = false;
        this.spaceMountQueued = false;
        this.ladderSliding = false;
        this.vel.set(ladder.outX * 0.9, -0.35, ladder.outZ * 0.9);
        this.grounded = false;
        this.jumpedIntoAir = false;
        this.airborneTime = 0.18;
        this.visualStepOffsetY = 0;
        this.activeLadder = null;
        this.ladderAirCatch = false;
        this.ladderCooldownTimer = 1.05;
        this.state = 'FALL';
        return;
      }
      this.spaceMountQueued = false;

      if (climbDir === 0) {
        this.stamina = Math.min(MAX_STAMINA, this.stamina + 14.0 * dt);
      }
      const speedUp = (this.sprintHeld ? 2.15 : 1.52) * ladderClimbMult;
      const speedDown = isSliding
        ? 6.4 * Math.max(0.88, physClimbMult)
        : 1.78 * ladderClimbMult;
      const targetClimb = climbDir > 0 ? speedUp : climbDir < 0 ? -speedDown : 0;

      this.ladderClimbSpeed = THREE.MathUtils.damp(
        this.ladderClimbSpeed,
        targetClimb,
        isSliding ? 8.5 : 14,
        dt
      );
      this.pos.y = THREE.MathUtils.clamp(
        this.pos.y + this.ladderClimbSpeed * dt,
        ladder.baseY,
        ladder.topY - 0.24
      );
      this.vel.set(0, this.ladderClimbSpeed, 0);
      this.grounded = false;
      this.moveBlendRatio = 0;

      if (climbDir > 0 && this.pos.y >= ladder.topY - 0.26) {
        this.ladderSliding = false;
        this.ladderExitTimer = this.ladderExitDuration;
        this.ladderExitStartPos.copy(this.pos);
        this.ladderExitEndPos.set(
          ladder.rungX - ladder.outX * 0.56,
          ladder.topY,
          ladder.rungZ - ladder.outZ * 0.56
        );
      } else if (climbDir < 0 && this.pos.y <= ladder.baseY + (isSliding ? 0.05 : 0.035)) {
        if (this.ladderClimbSpeed < -3.2) {
          const slideImpact = THREE.MathUtils.clamp(
            (-this.ladderClimbSpeed - 2.6) / 4.2,
            0.25,
            0.72
          );
          this.landingImpact = Math.max(this.landingImpact, slideImpact);
          ctx.onCameraImpactVel(-(slideImpact * 2.2));
        }
        this.pos.set(
          ladder.rungX + ladder.outX * 0.44,
          ladder.baseY,
          ladder.rungZ + ladder.outZ * 0.44
        );
        this.vel.set(0, 0, 0);
        this.grounded = true;
        this.activeLadder = null;
        this.ladderAirCatch = false;
        this.ladderSliding = false;
        this.ladderCooldownTimer = 1.0;
      }

      this.state = 'LADDER_CLIMB';
      return;
    }

    // 1. Camera-relative directional input
    let inputZ = 0;
    let inputX = 0;
    if (ctx.keys.has('KeyW') || ctx.keys.has('ArrowUp')) inputZ += 1;
    if (ctx.keys.has('KeyS') || ctx.keys.has('ArrowDown')) inputZ -= 1;
    if (ctx.keys.has('KeyD') || ctx.keys.has('ArrowRight')) inputX += 1;
    if (ctx.keys.has('KeyA') || ctx.keys.has('ArrowLeft')) inputX -= 1;

    const hasMoveInput = inputX !== 0 || inputZ !== 0;
    const movingBackward = hasMoveInput && inputZ < 0;
    this.movingBackward = movingBackward;
    this.hasActiveMoveInput = hasMoveInput;
    let desiredDirX = 0;
    let desiredDirZ = 0;
    let normFwd = 0;
    let normSide = 0;
    if (hasMoveInput) {
      const len = Math.hypot(inputX, inputZ);
      const nx = inputX / len;
      const nz = inputZ / len;
      normFwd = nz;
      normSide = Math.abs(nx);
      this.lastMoveFwd = nz;
      this.lastMoveLeft = -nx;
      const fwdX = Math.sin(ctx.camYaw);
      const fwdZ = Math.cos(ctx.camYaw);
      const rightX = -fwdZ;
      const rightZ = fwdX;

      desiredDirX = fwdX * nz + rightX * nx;
      desiredDirZ = fwdZ * nz + rightZ * nx;
      const dLen = Math.hypot(desiredDirX, desiredDirZ);
      if (dLen > 1e-5) {
        desiredDirX /= dLen;
        desiredDirZ /= dLen;
      }
    }

    let blockedAgainstWall = false;
    let wallContact = false;
    let wallBlockNx = 0;
    let wallBlockNz = 0;
    let wallBlockMaxBoxY = 0;
    let wallBlockMinBoxY = 0;
    if (
      this.grounded &&
      hasMoveInput &&
      this.climbTimer <= 0 &&
      !this.jumpLaunchPending &&
      this.wallSlamTimer <= 0
    ) {
      const activeCheckHeight = this.crouching ? CROUCH_HEIGHT : STAND_HEIGHT;
      const blockInfo = this.physics.getWallBlockInfo(
        this.pos,
        desiredDirX,
        desiredDirZ,
        activeCheckHeight,
        STEP_UP_MAX_GROUNDED
      );
      wallContact = blockInfo.hasContact;
      wallBlockNx = blockInfo.nx;
      wallBlockNz = blockInfo.nz;
      wallBlockMaxBoxY = blockInfo.maxBoxY;
      wallBlockMinBoxY = blockInfo.minBoxY;
      if (blockInfo.blockedHeadOn) {
        blockedAgainstWall = true;
      } else if (blockInfo.hasContact) {
        // Project angled input onto wall tangent for smooth wall-sliding, then verify tangent isn't also corner-blocked
        const dot = desiredDirX * blockInfo.nx + desiredDirZ * blockInfo.nz;
        if (dot < 0) {
          const slideX = desiredDirX - dot * blockInfo.nx;
          const slideZ = desiredDirZ - dot * blockInfo.nz;
          const slideLen = Math.hypot(slideX, slideZ);
          if (slideLen > 0.15) {
            desiredDirX = slideX / slideLen;
            desiredDirZ = slideZ / slideLen;
            const secondCheck = this.physics.getWallBlockInfo(
              this.pos,
              desiredDirX,
              desiredDirZ,
              activeCheckHeight,
              STEP_UP_MAX_GROUNDED
            );
            if (secondCheck.blockedHeadOn) {
              blockedAgainstWall = true;
              wallBlockNx = secondCheck.nx;
              wallBlockNz = secondCheck.nz;
              wallBlockMaxBoxY = secondCheck.maxBoxY;
              wallBlockMinBoxY = secondCheck.minBoxY;
            }
          } else {
            blockedAgainstWall = true;
          }
        }
      }
    }

    // 1b. Active High-Speed Wall Slam Stagger & Rebound
    if (this.wallSlamTimer > 0) {
      this.combat.cancel();
      this.wallSlamTimer = Math.max(0, this.wallSlamTimer - dt);
      const slamRes = this.physics.stepWallSlamBody(
        this.pos,
        this.vel,
        this.grounded,
        this.crouching,
        this.currentRotation,
        dt
      );
      this.grounded = slamRes.grounded;
      this.currentSurface = slamRes.surface;

      this.sprintMeter = 0;
      this.moveBlendRatio = 0;
      this.lastResolvedSpeed = 0;
      ctx.animRuntime.turnLean = THREE.MathUtils.damp(ctx.animRuntime.turnLean, 0, 12, dt);
      this.jumpQueued = false;
      this.spaceMountQueued = false;
      this.state = 'WALL_SLAM';
      return;
    }

    // 2. Continuous C1-Smooth Climb / Vault / Step-Over Spline (zero start/mid/end snap)
    if (this.climbTimer > 0) {
      this.combat.cancel();
      const prevX = this.pos.x;
      const prevY = this.pos.y;
      const prevZ = this.pos.z;

      this.climbTimer = Math.max(
        0,
        this.climbTimer - dt * this.getStaminaClimbSpeedFactor(ctx.settings)
      );
      const p = 1 - this.climbTimer / this.climbDuration;
      ctx.animRuntime.climbProgress = p;
      ctx.animRuntime.climbMode = this.climbMode;

      const yawDiff = shortestAngleDiff(this.currentRotation, this.climbTargetYaw);
      this.currentRotation = normalizeAngle(this.currentRotation + yawDiff * Math.min(1, 12 * dt));

      const palmPush =
        this.climbMode === 'TALL' && p > 0.58
          ? THREE.MathUtils.smoothstep((p - 0.58) / 0.22, 0, 1) * 0.11
          : this.climbMode === 'LOW'
          ? 0.06
          : 0;
      ctx.animRuntime.climbLeftHandWorld
        .copy(this.climbLeftHandWorld)
        .addScaledVector(this.climbInDir, palmPush);
      ctx.animRuntime.climbRightHandWorld
        .copy(this.climbRightHandWorld)
        .addScaledVector(this.climbInDir, palmPush);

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

      if (this.climbMode === 'VAULT_LOW') {
        evalCatmull([this.climbStartPos, this.climbEdgePos, this.climbEndPos], p, this.pos);
      } else {
        evalCatmull(
          [this.climbStartPos, this.climbHangPos, this.climbEdgePos, this.climbEndPos],
          p,
          this.pos
        );
      }

      // Blend entry inertia smoothly over the opening 0.24 fraction so velocity at p=0 matches pre-climb momentum
      if (p < 0.26) {
        const elapsed = p * this.climbDuration;
        const inertiaBlend = Math.pow(1 - p / 0.26, 2);
        const ix = this.climbStartPos.x + this.climbStartVel.x * elapsed;
        const iy =
          this.climbStartPos.y +
          this.climbStartVel.y * elapsed -
          0.5 * GRAVITY * 0.35 * elapsed * elapsed;
        const iz = this.climbStartPos.z + this.climbStartVel.z * elapsed;
        this.pos.x = THREE.MathUtils.lerp(this.pos.x, ix, inertiaBlend * 0.82);
        this.pos.y = THREE.MathUtils.lerp(
          this.pos.y,
          Math.max(this.climbStartPos.y - 0.05, iy),
          inertiaBlend * 0.72
        );
        this.pos.z = THREE.MathUtils.lerp(this.pos.z, iz, inertiaBlend * 0.82);
      }

      const safeDt = Math.max(0.004, dt);
      this.vel.set(
        (this.pos.x - prevX) / safeDt,
        (this.pos.y - prevY) / safeDt,
        (this.pos.z - prevZ) / safeDt
      );
      this.state =
        this.climbMode === 'VAULT' || this.climbMode === 'VAULT_LOW' ? 'CLIMB_VAULT' : 'CLIMB';

      if (this.climbTimer === 0) {
        this.pos.copy(this.climbEndPos);
        this.grounded = true;
        this.jumpedIntoAir = false;
        this.airborneTime = 0;
        this.visualStepOffsetY = 0;
        if (hasMoveInput) {
          this.vel.set(desiredDirX * 2.4, 0, desiredDirZ * 2.4);
          this.moveBlendRatio = 1.15;
        } else {
          this.vel.set(this.climbInDir.x * 0.42, 0, this.climbInDir.z * 0.42);
          this.moveBlendRatio = 0;
        }
      }
      this.jumpQueued = false;
      this.spaceMountQueued = false;
      return;
    }

    // 3. Two-stage Jump Launch Delay
    if (this.jumpLaunchPending) {
      this.combat.cancel();
      this.jumpLaunchTimer -= dt;
      this.state = 'JUMP_LAUNCH';
      if (this.jumpLaunchTimer <= 0) {
        this.jumpLaunchPending = false;
        this.executeJumpLaunch(
          hasMoveInput,
          desiredDirX,
          desiredDirZ,
          movingBackward,
          ctx.settings,
          ctx.animRuntime
        );
      }
      this.jumpQueued = false;
      return;
    }

    // 3b. GTA-Style Grounded Attack Mode & Boxing Punch Stepping (delegated to CombatEngine)
    const combatCtx = this.createCombatContext({
      camYaw: ctx.camYaw,
      camPitch: ctx.camPitch,
      camCurrentPos: ctx.camCurrentPos,
      camCurrentLook: ctx.camCurrentLook,
      muscle: ctx.settings.muscle,
      infiniteStamina: ctx.settings.infiniteStamina,
      playerRig: ctx.playerRig,
      qHeld: ctx.keys.has('KeyQ'),
      eHeld: ctx.keys.has('KeyE'),
      onSpawnImpactFx: ctx.onSpawnImpactFx,
      onCameraImpactVel: ctx.onCameraImpactVel,
    });
    this.combat.step(combatCtx, dt);

    // 4. Crouch Clearance Enforcement
    if (this.crouchWanted) {
      this.crouching = true;
    } else if (this.crouching) {
      if (this.hasOverheadClearance(this.pos.x, this.pos.y, this.pos.z, STAND_HEIGHT)) {
        this.crouching = false;
      }
    }

    // 5. Sprint Meter, Stamina & San Andreas Physique Speed Scaling
    const preImpactSprintMeter = this.sprintMeter;
    const preImpactSpeed = Math.max(this.lastResolvedSpeed, Math.hypot(this.vel.x, this.vel.z));

    if (
      blockedAgainstWall &&
      this.grounded &&
      !this.crouching &&
      !movingBackward &&
      preImpactSprintMeter > 5.0 &&
      preImpactSpeed >= 2.75 &&
      wallBlockMaxBoxY >= this.pos.y + 1.62 &&
      wallBlockMinBoxY <= this.pos.y + 1.48
    ) {
      this.triggerWallSlam(
        wallBlockNx,
        wallBlockNz,
        preImpactSpeed,
        ctx.playerRagdoll,
        ctx.playerRig,
        ctx.animRuntime,
        ctx.onCameraImpactVel,
        ctx.onSpawnImpactFx
      );
      return;
    }

    const phys = getPhysiqueModifiers(ctx.settings.muscle, ctx.settings.fat);
    const fatSpeedMult = phys.moveSpeedMult;
    const staminaDrainMult = phys.staminaDrainMult;

    if (this.landHardTimer > 0) {
      this.landHardTimer = Math.max(0, this.landHardTimer - dt);
    }
    if (this.landingImpact > 0) {
      this.landingImpact = Math.max(0, this.landingImpact - dt * 2.6);
      if (this.landingImpact === 0) this.landingImpactSide = 0;
    }

    // Backward movement is strictly walk/crouch-only; combat stance also stays in controlled footwork (no sprint).
    const canSprintNow =
      hasMoveInput &&
      !blockedAgainstWall &&
      !movingBackward &&
      !this.crouching &&
      !this.combat.attackModeActive &&
      this.combat.punchTimer <= 0 &&
      this.grounded &&
      this.exhaustedTimer <= 0;

    if (this.sprintHeld && canSprintNow && this.lastResolvedSpeed >= 1.8) {
      if (this.sprintMeter < PLAYER_SPRINT_THRESHOLD) {
        this.sprintMeter = Math.min(PLAYER_SPRINT_THRESHOLD, this.sprintMeter + 0.22 * timeStep);
      } else {
        this.sprintMeter = Math.max(PLAYER_SPRINT_THRESHOLD, this.sprintMeter - 0.08 * timeStep);
      }
    } else {
      const decayRate = movingBackward || blockedAgainstWall ? 0.34 : 0.14;
      this.sprintMeter = Math.max(0.0, this.sprintMeter - decayRate * timeStep);
    }

    const isSprintingActive =
      canSprintNow && (this.sprintHeld || this.sprintMeter >= 1.0);
    const hasSprintSpeed = this.lastResolvedSpeed >= 2.2;

    if (isSprintingActive && hasSprintSpeed && !ctx.settings.infiniteStamina) {
      const tapExtra = Math.max(0, this.sprintMeter / 5.0 - 1.0);
      const drain = (31.25 + tapExtra * 16.25) * staminaDrainMult;
      this.stamina = Math.max(0, this.stamina - drain * dt);
      if (this.stamina <= 0.1) {
        this.exhaustedTimer = 2.4;
        this.sprintMeter = 0;
      }
    } else if (
      this.grounded &&
      this.combat.punchTimer <= 0 &&
      this.combat.punchStaminaDelay <= 0
    ) {
      const movingFastEnoughToSlowRegen =
        hasMoveInput &&
        !blockedAgainstWall &&
        this.lastResolvedSpeed >= 1.25 &&
        this.moveBlendRatio > 1.25;
      const regen =
        this.exhaustedTimer > 0
          ? 24.0
          : hasMoveInput && !blockedAgainstWall && this.lastResolvedSpeed > 0.2
          ? movingFastEnoughToSlowRegen
            ? 7.5
            : 14.0
          : 28.0;
      this.stamina = Math.min(MAX_STAMINA, this.stamina + regen * dt);
    }

    // 6. Space-to-Mount Ladder / Jump / Climb Trigger
    if (this.spaceMountQueued && this.landHardTimer <= 0) {
      this.spaceMountQueued = false;
      const mounted = this.tryMountLadderWithSpace(ctx.settings, ctx.onCameraImpactVel);
      if (mounted) {
        this.jumpQueued = false;
        this.state = 'LADDER_CLIMB';
        return;
      }
    }

    if (this.jumpQueued) {
      this.jumpQueued = false;

      if (this.grounded && this.landHardTimer <= 0) {
        if (
          this.crouching &&
          this.hasOverheadClearance(this.pos.x, this.pos.y, this.pos.z, STAND_HEIGHT)
        ) {
          this.crouching = false;
          this.crouchWanted = false;
        }
        const canJumpStamina =
          ctx.settings.infiniteStamina ||
          this.exhaustedTimer <= 0 ||
          Boolean(this.tryFindClimbableLedge(false, ctx.settings));
        if (!this.crouching && canJumpStamina) {
          const cycle = ((ctx.animRuntime.gaitPhase / (Math.PI * 2)) % 1 + 1) % 1;
          ctx.animRuntime.jumpLaunchFoot = (cycle + 0.367) % 1 >= 0.5 ? 1 : 0;
          this.jumpLaunchPending = true;
          this.jumpLaunchTimer = 0.095;
          return;
        }
      }
    }

    // Airborne ladder auto-grab (triggers before mid-air ledge climb when eligible)
    if (!this.grounded && this.tryAutoGrabLadderInAir(ctx.settings, ctx.onCameraImpactVel)) {
      this.jumpQueued = false;
      this.state = 'LADDER_CLIMB';
      return;
    }

    // Mid-air jumped ledge catch (distinct airborne climb/vault variation)
    if (!this.grounded && hasMoveInput && this.vel.y > -5.5 && this.vel.y < 6.5) {
      const climbPlan = this.tryFindClimbableLedge(true, ctx.settings);
      if (climbPlan && climbPlan.ledgeTopY - this.pos.y <= 1.75) {
        this.startClimb(climbPlan, ctx.animRuntime);
        return;
      }
    }

    // 7. Move Blend Ratio & Speed (backward input locks targetBlendRatio to 1.0 walk; head-on wall contact stops locomotion)
    const walkMod = ctx.keys.has('AltLeft') || ctx.keys.has('AltRight') || this.walkToggle;
    let targetBlendRatio = 0.0;

    if (!hasMoveInput || this.landHardTimer > 0) {
      this.moveBlendRatio = 0.0;
    } else if (blockedAgainstWall) {
      this.moveBlendRatio = THREE.MathUtils.damp(this.moveBlendRatio, 0, 24, dt);
      if (this.moveBlendRatio < 0.02) this.moveBlendRatio = 0;
    } else {
      if (this.crouching || this.exhaustedTimer > 0 || walkMod || movingBackward) {
        targetBlendRatio = 1.0;
      } else if (this.combat.attackModeActive || this.combat.punchTimer > 0) {
        targetBlendRatio = 1.38;
      } else if (isSprintingActive) {
        targetBlendRatio = 2.5;
      } else {
        targetBlendRatio = 1.8;
      }

      const maxStep =
        MOVE_BLEND_RAMP_RATE * dt * (movingBackward && this.moveBlendRatio > 1.0 ? 2.4 : 1.0);
      const delta = targetBlendRatio - this.moveBlendRatio;
      if (Math.abs(delta) <= maxStep) {
        this.moveBlendRatio = targetBlendRatio;
      } else {
        this.moveBlendRatio += Math.sign(delta) * maxStep;
      }
    }

    let targetSpeed = 0;
    if (hasMoveInput && !blockedAgainstWall && this.landHardTimer <= 0) {
      if (this.crouching) {
        const crouchSpd = movingBackward
          ? LOCOMOTION_CONSTANTS.speeds.crouchBackward
          : THREE.MathUtils.lerp(
              LOCOMOTION_CONSTANTS.speeds.crouchForward,
              LOCOMOTION_CONSTANTS.speeds.crouchSideways,
              normSide
            );
        targetSpeed = crouchSpd * fatSpeedMult;
      } else if (this.exhaustedTimer > 0) {
        targetSpeed = LOCOMOTION_CONSTANTS.speeds.exhaustedWalk * fatSpeedMult;
      } else if (movingBackward) {
        const backSpd = THREE.MathUtils.lerp(
          LOCOMOTION_CONSTANTS.speeds.walkBackward,
          LOCOMOTION_CONSTANTS.speeds.walkSideways,
          normSide * 0.45
        );
        targetSpeed = Math.min(1.0, this.moveBlendRatio) * backSpd * fatSpeedMult;
      } else if (this.moveBlendRatio <= 1.0) {
        const walkSpd = THREE.MathUtils.lerp(
          LOCOMOTION_CONSTANTS.speeds.walkForward,
          LOCOMOTION_CONSTANTS.speeds.walkSideways,
          normSide * (normFwd >= 0 ? 1 : 0)
        );
        targetSpeed = this.moveBlendRatio * walkSpd * fatSpeedMult;
      } else if (this.moveBlendRatio <= 1.8) {
        const t = (this.moveBlendRatio - 1.0) / 0.8;
        targetSpeed = THREE.MathUtils.lerp(1.28, 3.35, t) * fatSpeedMult;
      } else {
        const t = THREE.MathUtils.clamp((this.moveBlendRatio - 1.8) / 0.7, 0, 1);
        const sprintBase = THREE.MathUtils.lerp(3.35, 5.05, t);
        const sprintProgress = Math.max(0, this.sprintMeter / PLAYER_SPRINT_THRESHOLD - 1.0);
        const tapMult = 1.0 + 0.24 * sprintProgress;
        targetSpeed = sprintBase * tapMult * fatSpeedMult;
      }
    }

    // 8. Camera-Aligned Movement Rotation + Idle Freelook
    const currentHorizSpeed = Math.hypot(this.vel.x, this.vel.z);

    if (this.skidTimer > 0) {
      this.skidTimer = Math.max(0, this.skidTimer - dt);
      const diff = shortestAngleDiff(this.currentRotation, this.skidTargetYaw);
      this.currentRotation = normalizeAngle(this.currentRotation + diff * Math.min(1, 16 * dt));
      targetSpeed *= 0.38;
    } else if (hasMoveInput && this.landHardTimer <= 0) {
      let desiredYaw = ctx.camYaw;
      if (
        (this.combat.attackModeActive || this.combat.punchTimer > 0) &&
        this.combat.lockedTargetDummy
      ) {
        desiredYaw = this.combat.getSoftLockYaw(
          this.pos,
          this.currentRotation,
          ctx.camYaw,
          false
        );
      }
      this.aimingRotation = desiredYaw;
      const angleDiff = shortestAngleDiff(this.currentRotation, this.aimingRotation);

      if (
        this.grounded &&
        !blockedAgainstWall &&
        !movingBackward &&
        !this.combat.attackModeActive &&
        this.combat.punchTimer <= 0 &&
        currentHorizSpeed > 4.2 &&
        Math.abs(angleDiff) > 2.35
      ) {
        this.skidTimer = 0.18;
        this.skidTargetYaw = this.aimingRotation;
      } else {
        const turnRate = !this.grounded
          ? 12.5
          : currentHorizSpeed < 1.8
          ? 20.0
          : currentHorizSpeed > 4.8
          ? 15.5
          : 18.0;
        this.currentRotation = normalizeAngle(
          this.currentRotation + angleDiff * Math.min(1, turnRate * dt)
        );
        ctx.animRuntime.turnLean =
          blockedAgainstWall || this.combat.attackModeActive || this.combat.punchTimer > 0
            ? THREE.MathUtils.damp(ctx.animRuntime.turnLean, 0, 14, dt)
            : THREE.MathUtils.clamp(angleDiff * 0.65, -1, 1);
      }
    } else if (this.combat.attackModeActive || this.combat.punchTimer > 0) {
      // GTA-style Attack Mode with slight soft-lock onto active enemy target
      const desiredYaw = this.combat.getSoftLockYaw(
        this.pos,
        this.currentRotation,
        ctx.camYaw,
        true
      );
      this.aimingRotation = desiredYaw;
      const angleDiff = shortestAngleDiff(this.currentRotation, this.aimingRotation);
      this.currentRotation = normalizeAngle(
        this.currentRotation + angleDiff * Math.min(1, 15.5 * dt)
      );
      ctx.animRuntime.turnLean = THREE.MathUtils.damp(ctx.animRuntime.turnLean, 0, 14, dt);
    } else {
      // Stationary freelook: keep body facing fixed when stopped
      ctx.animRuntime.turnLean = THREE.MathUtils.damp(ctx.animRuntime.turnLean, 0, 12, dt);
    }

    // 9. Horizontal Velocity Integration
    this.physics.integrateHorizontalVelocity(
      this.vel,
      {
        grounded: this.grounded,
        blockedAgainstWall,
        hasMoveInput,
        skidActive: this.skidTimer > 0,
        desiredDirX,
        desiredDirZ,
        targetSpeed,
        currentHorizSpeed,
        punchLungeVelX: this.combat.punchLungeVelX,
        punchLungeVelZ: this.combat.punchLungeVelZ,
      },
      dt
    );

    // 10. Gravity, Sub-stepped Vertical Floor Sweep (before horizontal resolve!), Step-Down & Heavy Floor Impact
    const wasGrounded = this.grounded;
    const sweep = this.physics.stepCharacterBody(
      this.pos,
      this.vel,
      {
        wasGrounded,
        crouching: this.crouching,
        jumpLaunchPending: this.jumpLaunchPending,
        currentRotation: this.currentRotation,
        activeLadder: Boolean(this.activeLadder),
        climbActive: this.climbTimer > 0,
        ragdollActive: this.ragdollEngine.playerState.active,
        wallSlamActive: this.wallSlamTimer > 0,
        doorBargeCooldown: this.doorBargeCooldown,
        sprintMeter: this.sprintMeter,
        preImpactSprintMeter,
      },
      dt
    );

    if (sweep.doorBargeEvent) {
      const barge = sweep.doorBargeEvent;
      this.sprintMeter = barge.nextSprintMeter;
      this.doorBargeSide = barge.side;
      this.doorBargeStrength = barge.strength;
      this.doorBargeTimer = this.doorBargeDuration;
      this.doorBargeCooldown = 0.45;
      ctx.onCameraImpactVel(-(3.2 + barge.strength * 2.1));
      ctx.onSpawnImpactFx(barge.contactX, barge.contactY, barge.contactZ, barge.strength * 1.1);
    }

    if (sweep.wallSlamHit) {
      this.triggerWallSlam(
        sweep.wallSlamHit.nx,
        sweep.wallSlamHit.nz,
        sweep.wallSlamHit.inwardSpeed,
        ctx.playerRagdoll,
        ctx.playerRig,
        ctx.animRuntime,
        ctx.onCameraImpactVel,
        ctx.onSpawnImpactFx
      );
      return;
    }

    const { preStepX, preStepY, preStepZ, prevVelY, floor } = sweep;
    this.currentSurface = floor.surface;

    if (sweep.supported) {
      if (!wasGrounded) {
        const impact = THREE.MathUtils.clamp((-prevVelY - 1.8) / 7.2, 0.28, 1.15);
        this.landingImpact = Math.max(this.landingImpact, impact);
        this.landingImpactSide = 0;
        this.applyFallDamage(Math.abs(prevVelY), ctx.settings, floor.surface, ctx.onWasted);
        // Floor-only body impact: high-altitude drops (>= ~4.6m) or fatal falls slam into real multi-body ragdoll
        if (this.wasted || prevVelY <= -13.4) {
          const impactSpeed = Math.max(6.0, Math.abs(prevVelY));
          const fallVelX = this.vel.x * 0.65;
          const fallVelY = Math.max(-3.2, prevVelY * 0.22);
          const fallVelZ = this.vel.z * 0.65;
          this.pos.y = floor.y;
          this.vel.y = 0;
          this.vel.x *= 0.45;
          this.vel.z *= 0.45;
          const moveLen = Math.hypot(this.vel.x, this.vel.z);
          const dirX = moveLen > 0.15 ? this.vel.x / moveLen : Math.sin(this.currentRotation);
          const dirZ = moveLen > 0.15 ? this.vel.z / moveLen : Math.cos(this.currentRotation);
          this.startFallRagdoll(
            ctx.playerRagdoll,
            ctx.playerRig,
            dirX,
            dirZ,
            fallVelX,
            fallVelY,
            fallVelZ,
            true
          );
          this.ragdollEngine.playerState.onGround = true;
          this.ragdollEngine.playerState.impactSpeed = impactSpeed;
          this.ragdollEngine.playerState.recoverDuration = RAGDOLL_RECOVER_DURATION;
          this.grounded = true;
          const slamScale = THREE.MathUtils.clamp((impactSpeed - 5.0) / 7.5, 0.72, 1.35);
          ctx.onSpawnImpactFx(this.pos.x, floor.y, this.pos.z, slamScale);
          ctx.onCameraImpactVel(-THREE.MathUtils.clamp(impactSpeed * 0.34, 3.0, 5.2));
          this.jumpQueued = false;
          return;
        }

        if (prevVelY < -3.6) {
          ctx.onCameraImpactVel(-(impact * 3.4));
        }
        if (prevVelY < -6.8) {
          ctx.onSpawnImpactFx(this.pos.x, floor.y, this.pos.z, impact * 0.8);
          this.landHardDuration = THREE.MathUtils.clamp(
            0.38 + (-prevVelY - 6.8) * 0.04,
            0.38,
            0.54
          );
          this.landHardTimer = this.landHardDuration;
          this.vel.x *= 0.16;
          this.vel.z *= 0.16;
        } else if (prevVelY < -5.6) {
          this.vel.x *= 0.56;
          this.vel.z *= 0.56;
        }
        this.jumpedIntoAir = false;
        this.airborneTime = 0;
      }
      this.pos.y = floor.y;
      this.vel.y = 0;
      this.grounded = true;
      this.jumpedIntoAir = false;
      this.airborneTime = 0;

      // Feed step-height jump into visualStepOffsetY so torso glides up/down steps instead of snapping
      if (wasGrounded) {
        const stepDeltaY = this.pos.y - preStepY;
        if (Math.abs(stepDeltaY) > 0.002 && Math.abs(stepDeltaY) <= 0.42) {
          this.visualStepOffsetY = THREE.MathUtils.clamp(
            this.visualStepOffsetY - stepDeltaY,
            -0.48,
            0.48
          );
        }
      }
    } else {
      this.grounded = false;
      this.combat.cancel();
      this.airborneTime += dt;
      if (this.tryAutoGrabLadderInAir(ctx.settings, ctx.onCameraImpactVel, floor.y)) {
        this.state = 'LADDER_CLIMB';
        return;
      }
    }

    const stepSmoothRate = 11.5 + Math.hypot(this.vel.x, this.vel.z) * 1.35;
    this.visualStepOffsetY = THREE.MathUtils.damp(this.visualStepOffsetY, 0, stepSmoothRate, dt);
    this.lastYawRate = THREE.MathUtils.clamp(
      shortestAngleDiff(this.prevRotation, this.currentRotation) / Math.max(0.004, dt),
      -14,
      14
    );

    // 12. Head Look IK
    let targetHeadLook = 0;
    if (
      !isSprintingActive &&
      !ctx.lookBehind &&
      !this.combat.attackModeActive &&
      this.combat.punchTimer <= 0
    ) {
      const angle = shortestAngleDiff(this.currentRotation, ctx.camYaw);
      const absA = Math.abs(angle);
      if (absA > THREE.MathUtils.degToRad(30) && absA < THREE.MathUtils.degToRad(150)) {
        targetHeadLook = angle;
      }
    }
    ctx.animRuntime.headLookYaw = THREE.MathUtils.damp(
      ctx.animRuntime.headLookYaw,
      targetHeadLook,
      8,
      dt
    );

    // 13. Determine Movement State + Minimalistic PlayIdleAnimations (no FALL on small step-offs, no walk/run when speed is ~0)
    const displacedHorizSpeed =
      Math.hypot(this.pos.x - preStepX, this.pos.z - preStepZ) / Math.max(0.004, dt);
    const finalHorizSpeed = Math.hypot(this.vel.x, this.vel.z);
    let effectiveSpeed = this.grounded
      ? Math.min(displacedHorizSpeed, finalHorizSpeed)
      : finalHorizSpeed;

    if (
      this.grounded &&
      (blockedAgainstWall || (wallContact && displacedHorizSpeed < 0.16 && this.moveBlendRatio > 0.2))
    ) {
      this.vel.x = 0;
      this.vel.z = 0;
      this.moveBlendRatio = THREE.MathUtils.damp(this.moveBlendRatio, 0, 24, dt);
      if (this.moveBlendRatio < 0.02) this.moveBlendRatio = 0;
      effectiveSpeed = 0;
    }

    this.lastResolvedSpeed = effectiveSpeed;

    const dropFloor = this.getFloorHeightUnderPlayer(this.pos.x, this.pos.z, this.pos.y, 0.02);
    // GTA-style high-altitude freefall ragdoll when dropping steeply off towers (> ~4.8m drop, unless lining up a ladder catch)
    if (
      !this.grounded &&
      this.vel.y <= -13.6 &&
      this.airborneTime > 0.68 &&
      this.pos.y - dropFloor.y > 2.0 &&
      !this.isNearAnyLadder()
    ) {
      const moveLen = Math.hypot(this.vel.x, this.vel.z);
      const dirX = moveLen > 0.15 ? this.vel.x / moveLen : Math.sin(this.currentRotation);
      const dirZ = moveLen > 0.15 ? this.vel.z / moveLen : Math.cos(this.currentRotation);
      this.startFallRagdoll(
        ctx.playerRagdoll,
        ctx.playerRig,
        dirX,
        dirZ,
        this.vel.x,
        this.vel.y,
        this.vel.z,
        false
      );
      return;
    }

    const showAirAnim =
      !this.grounded &&
      (this.jumpedIntoAir ||
        this.airborneTime > 0.2 ||
        (this.pos.y - dropFloor.y > 0.56 && this.vel.y < -1.8));

    const isStationary =
      effectiveSpeed < 0.08 ||
      (effectiveSpeed < 0.22 &&
        (!hasMoveInput || blockedAgainstWall || wallContact || this.moveBlendRatio > 0.35));

    if (showAirAnim) {
      this.state = this.vel.y > 0.6 ? 'JUMP' : 'FALL';
    } else if (this.landHardTimer > 0) {
      this.state = 'LAND_HARD';
    } else if (this.skidTimer > 0) {
      this.state = 'SKID_TURN';
    } else if (this.crouching) {
      this.state = !isStationary && effectiveSpeed > 0.12 ? 'CROUCH_WALK' : 'CROUCH_IDLE';
    } else if (this.exhaustedTimer > 0 && !isStationary && effectiveSpeed > 0.14) {
      this.state = 'EXHAUSTED_WALK';
    } else if (isStationary) {
      if (this.exhaustedTimer > 0) {
        this.state = 'EXHAUSTED';
      } else if (
        !hasMoveInput &&
        !this.combat.attackModeActive &&
        this.combat.punchTimer <= 0 &&
        this.idleQuirkTimer > 0
      ) {
        this.idleQuirkTimer = Math.max(0, this.idleQuirkTimer - dt);
        this.state = 'IDLE_QUIRK';
      } else if (!hasMoveInput && !this.combat.attackModeActive && this.combat.punchTimer <= 0) {
        const untouched = nowSec - this.lastInputTime;
        if (untouched > this.nextQuirkAt) {
          ctx.animRuntime.idleQuirkType = (ctx.animRuntime.idleQuirkType + 1) % 2;
          this.idleQuirkTimer = 2.2;
          this.nextQuirkAt = untouched + 18.0;
          this.state = 'IDLE_QUIRK';
        } else {
          this.state = 'IDLE';
        }
      } else {
        this.idleQuirkTimer = 0;
        this.state = 'IDLE';
      }
    } else if (movingBackward || (this.moveBlendRatio <= 1.15 && effectiveSpeed < 1.95)) {
      this.idleQuirkTimer = 0;
      this.nextQuirkAt = 10.0;
      this.state = 'WALK';
    } else if (this.moveBlendRatio <= 1.95 && effectiveSpeed < 4.0) {
      this.idleQuirkTimer = 0;
      this.nextQuirkAt = 10.0;
      this.state = 'RUN';
    } else if (this.sprintMeter > 5.4 && isSprintingActive) {
      this.idleQuirkTimer = 0;
      this.nextQuirkAt = 10.0;
      this.state = 'TAP_SPRINT';
    } else {
      this.idleQuirkTimer = 0;
      this.nextQuirkAt = 10.0;
      this.state = 'SPRINT';
    }
  }
}
