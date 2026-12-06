import * as THREE from 'three';
import { PlayerRig } from '../playerModel';
import { AnimRuntimeState, DoorReachInfo } from '../playerAnims';
import { ActiveHumanoidRagdoll } from '../ragdoll';
import {
  ClimbMode,
  ControllerSettings,
  LadderVolume,
  MovementState,
  SurfaceType,
  WorldBoxCollider,
} from '../types';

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

export interface DirectionalInput {
  inputX: number;
  inputZ: number;
  hasMoveInput: boolean;
  movingBackward: boolean;
  desiredDirX: number;
  desiredDirZ: number;
  normFwd: number;
  normSide: number;
}

export interface WallContactResult {
  desiredDirX: number;
  desiredDirZ: number;
  blockedAgainstWall: boolean;
  wallContact: boolean;
  wallBlockNx: number;
  wallBlockNz: number;
  wallBlockMaxBoxY: number;
  wallBlockMinBoxY: number;
}

/**
 * Shared mutable locomotion state owned by MovementEngine and operated on by
 * each movement subsystem without allocations or state duplication.
 */
export interface MovementRuntimeState {
  // Player Physics State (mirroring CPed / CPlayerPedData)
  pos: THREE.Vector3;
  vel: THREE.Vector3;
  currentRotation: number;
  aimingRotation: number;
  grounded: boolean;
  currentSurface: SurfaceType;
  state: MovementState;

  // CPlayerPedData locomotion fields
  moveBlendRatio: number;
  sprintMeter: number;
  health: number;
  maxHealth: number;
  recentDamage: number;
  recentDamageTimer: number;
  wasted: boolean;
  wastedTimer: number;
  stamina: number;
  exhaustedTimer: number;
  lastInputTime: number;
  idleQuirkTimer: number;
  nextQuirkAt: number;

  // Action task timers (CTaskSimpleJump, CTaskSimpleClimb, CTaskSimpleDuck)
  crouchWanted: boolean;
  crouching: boolean;
  jumpLaunchTimer: number;
  jumpLaunchPending: boolean;
  skidTimer: number;
  skidTargetYaw: number;
  landHardTimer: number;
  landHardDuration: number;
  landRollSpeed: number;
  landingImpact: number;
  landingImpactSide: number;
  visualStepOffsetY: number;
  airborneTime: number;
  jumpedIntoAir: boolean;
  prevRotation: number;
  lastYawRate: number;
  lastResolvedSpeed: number;
  wallSlamTimer: number;
  wallSlamSide: 1 | -1;
  readonly doorReachPose: DoorReachInfo;
  doorBargeTimer: number;
  doorBargeDuration: number;
  doorBargeCooldown: number;
  doorBargeSide: 1 | -1;
  doorBargeStrength: number;

  // Watchtower ladder state
  activeLadder: LadderVolume | null;
  ladderMountTimer: number;
  ladderMountDuration: number;
  ladderMountStartPos: THREE.Vector3;
  ladderMountEndPos: THREE.Vector3;
  ladderExitTimer: number;
  ladderExitDuration: number;
  ladderExitStartPos: THREE.Vector3;
  ladderExitEndPos: THREE.Vector3;
  ladderCooldownTimer: number;
  ladderClimbSpeed: number;
  ladderAirCatch: boolean;
  ladderAirCatchPeakSagY: number;
  ladderAirCatchEntryVelY: number;
  ladderAirCatchSide: 1 | -1;
  ladderTopMount: boolean;
  ladderDropQueued: boolean;
  ladderSliding: boolean;

  // Multi-stage CTaskSimpleClimb state
  climbTimer: number;
  climbDuration: number;
  climbMode: ClimbMode;
  climbFromAir: boolean;
  climbCounter: number;
  climbTargetYaw: number;
  climbStartPos: THREE.Vector3;
  climbStartVel: THREE.Vector3;
  climbHangPos: THREE.Vector3;
  climbEdgePos: THREE.Vector3;
  climbEndPos: THREE.Vector3;
  climbLeftHandWorld: THREE.Vector3;
  climbRightHandWorld: THREE.Vector3;
  climbInDir: THREE.Vector3;
  climbLedgeTopY: number;

  // Locomotion input state
  walkToggle: boolean;
  hasActiveMoveInput: boolean;
  sprintHeld: boolean;
  jumpQueued: boolean;
  spaceMountQueued: boolean;
  lastMoveFwd: number;
  lastMoveLeft: number;
  movingBackward: boolean;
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

export function isBackwardInputHeld(keys: ReadonlySet<string>): boolean {
  const down = keys.has('KeyS') || keys.has('ArrowDown');
  const up = keys.has('KeyW') || keys.has('ArrowUp');
  return down && !up;
}
