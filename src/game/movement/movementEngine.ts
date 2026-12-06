import * as THREE from 'three';
import { CombatContext, CombatEngine, CombatModeCheckContext } from '../combat';
import { PHYSICS_CONSTANTS, PhysicsEngine } from '../physics';
import { getPhysiqueModifiers } from '../physique';
import { DoorReachInfo, LadderPoseInfo } from '../playerAnims';
import { PlayerRig } from '../playerModel';
import { ActiveHumanoidRagdoll, RagdollEngine } from '../ragdoll';
import {
  ClimbMode,
  ControllerSettings,
  LadderVolume,
  MovementState,
  SurfaceType,
} from '../types';
import { ClimbController } from './climbController';
import { DoorInteractionController } from './doorInteraction';
import { LadderController } from './ladderController';
import { LocomotionController } from './locomotionController';
import { RagdollBridgeController } from './ragdollBridge';
import { StaminaSprintController } from './staminaSprint';
import {
  CombatBridgeDeps,
  isBackwardInputHeld,
  isJumpControlCode,
  isSprintControlCode,
  MAX_STAMINA,
  MovementRuntimeState,
  MovementStepContext,
} from './types';

/**
 * Unified On-Foot Movement Engine (mirroring CPed / CPlayerPedData & CTaskSimple* locomotion tasks).
 * Coordinates specialized movement subsystems: Stamina/Sprint, Ladder, Climb/Vault,
 * Ragdoll Bridge, Door Interaction, and Ground/Air Locomotion.
 */
export class MovementEngine implements MovementRuntimeState {
  private readonly physics: PhysicsEngine;
  private readonly ragdollEngine: RagdollEngine;
  private readonly combat: CombatEngine;

  private readonly staminaSprint: StaminaSprintController;
  private readonly ladder: LadderController;
  private readonly climb: ClimbController;
  private readonly ragdollBridge: RagdollBridgeController;
  private readonly doorInteraction: DoorInteractionController;
  private readonly locomotion: LocomotionController;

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
  public landHardDuration = 0.84;
  public landRollSpeed = 0;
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

    this.staminaSprint = new StaminaSprintController();
    this.ladder = new LadderController(this.staminaSprint);
    this.climb = new ClimbController(this.staminaSprint);
    this.ragdollBridge = new RagdollBridgeController(this.staminaSprint);
    this.doorInteraction = new DoorInteractionController();
    this.locomotion = new LocomotionController(
      this.staminaSprint,
      this.climb,
      this.ladder,
      this.ragdollBridge
    );
  }

  public initHealth(muscle: number, fat: number): void {
    this.staminaSprint.initHealth(this, muscle, fat);
  }

  public updatePhysique(muscle: number, fat: number): void {
    this.staminaSprint.updatePhysique(this, muscle, fat);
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
    this.landRollSpeed = 0;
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
    this.staminaSprint.spendCombatStamina(this, this.combat, amount, infiniteStamina);
  }

  public isBackwardInputHeld(keys: ReadonlySet<string>): boolean {
    return isBackwardInputHeld(keys);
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
      this.staminaSprint.handleSprintPressed(
        this,
        keys,
        this.combat,
        this.ragdollEngine.playerState.active
      );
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
        this.ragdollBridge.triggerManualRagdoll(
          this,
          this.ragdollEngine,
          this.combat,
          playerRagdoll,
          playerRig
        );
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
    return this.ladder.buildLadderPoseInfo(this);
  }

  public computeDoorReachPose(): DoorReachInfo | null {
    return this.doorInteraction.computeDoorReachPose(
      this,
      this.physics,
      this.ragdollEngine,
      this.combat
    );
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

    // 0. Wasted check & Heavy GTA-Style 11-Segment Articulated Rigid-Body Ragdoll & Floor Get-Up
    if (
      this.ragdollBridge.stepWastedAndActiveRagdoll(
        this,
        this.physics,
        this.ragdollEngine,
        this.combat,
        dt,
        ctx
      )
    ) {
      return;
    }

    // 0a. Rotating Ragdoll Sweeper Machine Impact Check
    if (
      this.ragdollBridge.checkSweeperImpact(
        this,
        this.physics,
        this.ragdollEngine,
        this.combat,
        ctx
      )
    ) {
      return;
    }

    // 0b. Active Precision Ladder Climbing (smooth mount + climb + smooth deck step-off)
    if (this.ladder.stepActiveLadder(this, this.combat, dt, ctx)) {
      return;
    }

    // 1. Camera-relative directional input & wall-slide contact
    const dir = this.locomotion.resolveDirectionalInput(this, ctx.keys, ctx.camYaw);
    const rollDirX = Math.sin(this.currentRotation);
    const rollDirZ = Math.cos(this.currentRotation);
    const wallQueryDir =
      this.landHardTimer > 0
        ? {
            ...dir,
            hasMoveInput: true,
            desiredDirX: rollDirX,
            desiredDirZ: rollDirZ,
          }
        : dir;
    const wall = this.locomotion.resolveWallContact(this, this.physics, wallQueryDir);
    const {
      desiredDirX,
      desiredDirZ,
      blockedAgainstWall,
      wallContact,
      wallBlockNx,
      wallBlockNz,
      wallBlockMaxBoxY,
      wallBlockMinBoxY,
    } = wall;

    // 1b. Active High-Speed Wall Slam Stagger & Rebound
    if (this.locomotion.stepWallSlamState(this, this.physics, this.combat, dt, ctx.animRuntime)) {
      return;
    }

    // 2. Continuous C1-Smooth Climb / Vault / Step-Over Spline (zero start/mid/end snap)
    if (
      this.climb.stepActiveClimb(
        this,
        this.combat,
        dir.hasMoveInput,
        desiredDirX,
        desiredDirZ,
        dt,
        ctx
      )
    ) {
      return;
    }

    // 3. Two-stage Jump Launch Delay
    if (
      this.locomotion.stepJumpLaunchDelay(
        this,
        this.physics,
        this.combat,
        dir.hasMoveInput,
        desiredDirX,
        desiredDirZ,
        dir.movingBackward,
        dt,
        ctx
      )
    ) {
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
    this.locomotion.enforceCrouchClearance(this, this.physics);

    // 5. Sprint Meter, Stamina & San Andreas Physique Speed Scaling
    const preImpactSprintMeter = this.sprintMeter;
    const preImpactSpeed = Math.max(this.lastResolvedSpeed, Math.hypot(this.vel.x, this.vel.z));

    if (
      blockedAgainstWall &&
      this.grounded &&
      !this.crouching &&
      !dir.movingBackward &&
      preImpactSprintMeter > 5.0 &&
      preImpactSpeed >= 2.75 &&
      wallBlockMaxBoxY >= this.pos.y + 1.62 &&
      wallBlockMinBoxY <= this.pos.y + 1.48
    ) {
      this.ragdollBridge.triggerWallSlam(
        this,
        this.ragdollEngine,
        wallBlockNx,
        wallBlockNz,
        preImpactSpeed,
        ctx.playerRagdoll,
        ctx.playerRig,
        ctx.animRuntime,
        ctx.onCameraImpactVel,
        ctx.onSpawnImpactFx,
        ctx.settings,
        ctx.onWasted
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

    const isSprintingActive = this.staminaSprint.stepSprintAndStamina(this, this.combat, {
      hasMoveInput: dir.hasMoveInput,
      blockedAgainstWall,
      movingBackward: dir.movingBackward,
      staminaDrainMult,
      infiniteStamina: ctx.settings.infiniteStamina,
      timeStep,
      dt,
    });

    // 6. Space-to-Mount Ladder / Jump / Climb Trigger
    if (this.spaceMountQueued && this.landHardTimer <= 0) {
      this.spaceMountQueued = false;
      const mounted = this.ladder.tryMountLadderWithSpace(
        this,
        this.physics,
        ctx.settings,
        ctx.onCameraImpactVel
      );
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
          this.physics.hasOverheadClearance(
            this.pos.x,
            this.pos.y,
            this.pos.z,
            PHYSICS_CONSTANTS.STAND_HEIGHT
          )
        ) {
          this.crouching = false;
          this.crouchWanted = false;
        }
        const canJumpStamina =
          ctx.settings.infiniteStamina ||
          this.exhaustedTimer <= 0 ||
          Boolean(this.climb.tryFindClimbableLedge(this, this.physics, false, ctx.settings));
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
    if (
      !this.grounded &&
      this.ladder.tryAutoGrabLadderInAir(
        this,
        this.physics,
        this.ragdollEngine,
        ctx.settings,
        ctx.onCameraImpactVel
      )
    ) {
      this.jumpQueued = false;
      this.state = 'LADDER_CLIMB';
      return;
    }

    // Mid-air jumped ledge catch (distinct airborne climb/vault variation)
    if (!this.grounded && dir.hasMoveInput && this.vel.y > -5.5 && this.vel.y < 6.5) {
      const climbPlan = this.climb.tryFindClimbableLedge(this, this.physics, true, ctx.settings);
      if (climbPlan && climbPlan.ledgeTopY - this.pos.y <= 1.75) {
        this.climb.startClimb(this, climbPlan, ctx.animRuntime);
        return;
      }
    }

    // 7. Move Blend Ratio & Speed
    const targetSpeedBase = this.locomotion.computeMoveBlendAndTargetSpeed(this, this.combat, {
      keys: ctx.keys,
      hasMoveInput: dir.hasMoveInput,
      blockedAgainstWall,
      movingBackward: dir.movingBackward,
      isSprintingActive,
      normFwd: dir.normFwd,
      normSide: dir.normSide,
      fatSpeedMult,
      dt,
    });

    // 8. Camera-Aligned Movement Rotation + Idle Freelook
    const currentHorizSpeed = Math.hypot(this.vel.x, this.vel.z);
    const targetSpeed = this.locomotion.updateRotationAndSkid(this, this.combat, {
      hasMoveInput: dir.hasMoveInput,
      blockedAgainstWall,
      movingBackward: dir.movingBackward,
      currentHorizSpeed,
      targetSpeed: targetSpeedBase,
      camYaw: ctx.camYaw,
      dt,
      animRuntime: ctx.animRuntime,
    });

    // 9. Horizontal Velocity Integration
    const rollActive = this.landHardTimer > 0;
    const rollProg = rollActive
      ? THREE.MathUtils.clamp(1 - this.landHardTimer / Math.max(0.01, this.landHardDuration), 0, 1)
      : 0;
    const steerRollExit = rollActive && rollProg >= 0.78 && dir.hasMoveInput && !dir.movingBackward;
    const moveDirX = rollActive
      ? steerRollExit
        ? dir.desiredDirX
        : desiredDirX
      : desiredDirX;
    const moveDirZ = rollActive
      ? steerRollExit
        ? dir.desiredDirZ
        : desiredDirZ
      : desiredDirZ;
    this.physics.integrateHorizontalVelocity(
      this.vel,
      {
        grounded: this.grounded,
        blockedAgainstWall,
        hasMoveInput: dir.hasMoveInput || rollActive,
        skidActive: this.skidTimer > 0,
        desiredDirX: moveDirX,
        desiredDirZ: moveDirZ,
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
        jumpedIntoAir: this.jumpedIntoAir,
        airborneTime: this.airborneTime,
      },
      dt
    );

    if (sweep.doorBargeEvent) {
      this.doorInteraction.applyDoorBargeEvent(this, sweep.doorBargeEvent, ctx);
    }

    if (sweep.wallSlamHit) {
      this.ragdollBridge.triggerWallSlam(
        this,
        this.ragdollEngine,
        sweep.wallSlamHit.nx,
        sweep.wallSlamHit.nz,
        sweep.wallSlamHit.inwardSpeed,
        ctx.playerRagdoll,
        ctx.playerRig,
        ctx.animRuntime,
        ctx.onCameraImpactVel,
        ctx.onSpawnImpactFx,
        ctx.settings,
        ctx.onWasted
      );
      return;
    }

    if (sweep.airBangHit) {
      this.ragdollBridge.triggerJumpBang(
        this,
        this.ragdollEngine,
        sweep.airBangHit,
        ctx.playerRagdoll,
        ctx.playerRig,
        ctx.animRuntime,
        ctx.onCameraImpactVel,
        ctx.onSpawnImpactFx,
        ctx.settings,
        ctx.onWasted
      );
      return;
    }

    if (
      this.locomotion.handleSweepSupportAndLanding(
        this,
        this.physics,
        this.ragdollEngine,
        this.combat,
        sweep,
        wasGrounded,
        dt,
        ctx
      )
    ) {
      return;
    }

    // 12 & 13. Head Look IK + Movement State Resolution
    this.locomotion.updateHeadLookAndResolveState(
      this,
      this.physics,
      this.ragdollEngine,
      this.combat,
      {
        preStepX: sweep.preStepX,
        preStepZ: sweep.preStepZ,
        hasMoveInput: dir.hasMoveInput,
        blockedAgainstWall,
        wallContact,
        movingBackward: dir.movingBackward,
        isSprintingActive,
        dt,
        nowSec,
        ctx,
      }
    );
  }
}
