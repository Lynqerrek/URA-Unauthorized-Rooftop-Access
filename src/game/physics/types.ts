import {
  FightingDummy,
  LadderVolume,
  SurfaceType,
  SwingingDoor,
  WorldBoxCollider,
  WorldSweeper,
} from '../types';

export const PHYSICS_CONSTANTS = {
  PLAYER_RADIUS: 0.26,
  SUPPORT_RADIUS: 0.14,
  STAND_HEIGHT: 1.8,
  CROUCH_HEIGHT: 0.95,
  STEP_UP_MAX_GROUNDED: 0.30,
  STEP_DOWN_MAX_GROUNDED: 0.34,
  STEP_UP_MAX_AIR: 0.02,
  FALL_SAFE_SPEED: 10.5,
  // Exact gta-reversed physics constants (CTimer::GetTimeStep() = dt * 50.0f)
  GRAVITY: 20.0, // CPhysical::ApplyGravity: 0.008f * 50 * 50 = 20.0 m/s^2
  TERMINAL_FALL_SPEED: -55.0,
  JUMP_FORCE_BASE: (8.5 / 70.0) * 50.0, // CTaskSimpleJump::Launch: 8.5f / m_fMass(70) * 50 = 6.0714 m/s
  MOVE_BLEND_RAMP_RATE: 0.07 * 50.0, // CTaskSimplePlayerOnFoot: CTimer::GetTimeStep() * 0.07f = 3.5 / sec
  PLAYER_SPRINT_THRESHOLD: 5.0, // PLAYER_SPRINT_SET[SPRINT_GROUND]
} as const;

export interface PhysicsWorldData {
  colliders: WorldBoxCollider[];
  doors: SwingingDoor[];
  dummies: FightingDummy[];
  ladders?: LadderVolume[];
  sweepers?: WorldSweeper[];
  getBaseSurfaceAt: (x: number, z: number) => SurfaceType;
}

export interface SweeperHitResult {
  dirX: number;
  dirZ: number;
  velX: number;
  velY: number;
  velZ: number;
  contactX: number;
  contactY: number;
  contactZ: number;
  strength: number;
}

export interface WallBlockInfo {
  blockedHeadOn: boolean;
  hasContact: boolean;
  nx: number;
  nz: number;
  maxBoxY: number;
  minBoxY: number;
}

export interface WallCollisionHit {
  hit: boolean;
  nx: number;
  nz: number;
  inwardSpeed: number;
  dirDot: number;
  maxBoxY: number;
  minBoxY: number;
}

export interface AirBangHit {
  hit: boolean;
  kind: 'wall' | 'ceiling' | 'door' | 'dummy';
  dummyKind?: 'post' | 'human';
  doorBlocked?: boolean;
  obstacleRelTop?: number;
  obstacleRelBot?: number;
  nx: number;
  ny: number;
  nz: number;
  inwardSpeed: number;
  preVx: number;
  preVy: number;
  preVz: number;
  contactX: number;
  contactY: number;
  contactZ: number;
}

export interface KickObstacleHit {
  hit: boolean;
  t: number;
  pointX: number;
  pointY: number;
  pointZ: number;
  normalX: number;
  normalY: number;
  normalZ: number;
  surface: SurfaceType | 'door';
  door?: SwingingDoor;
  doorProj?: number;
  doorNormSign?: number;
}

export interface CameraObstacleHit {
  hit: boolean;
  t: number;
  pointX: number;
  pointY: number;
  pointZ: number;
  normalX: number;
  normalY: number;
  normalZ: number;
  isGround: boolean;
}

export interface DoorCollisionOptions {
  allowPush?: boolean;
  allowHandPush?: boolean;
  allowBarge?: boolean;
  grounded: boolean;
  activeLadder: boolean;
  climbActive: boolean;
  ragdollActive: boolean;
  wallSlamActive: boolean;
  crouching: boolean;
  doorBargeCooldown: number;
  sprintMeter: number;
  airBangEligible?: boolean;
}

export interface DoorBargeEvent {
  side: 1 | -1;
  strength: number;
  contactX: number;
  contactY: number;
  contactZ: number;
  nextSprintMeter: number;
}

export interface HorizontalVelocityParams {
  grounded: boolean;
  blockedAgainstWall: boolean;
  hasMoveInput: boolean;
  skidActive: boolean;
  desiredDirX: number;
  desiredDirZ: number;
  targetSpeed: number;
  currentHorizSpeed: number;
  punchLungeVelX: number;
  punchLungeVelZ: number;
}

export interface CharacterSweepParams {
  wasGrounded: boolean;
  crouching: boolean;
  jumpLaunchPending: boolean;
  currentRotation: number;
  activeLadder: boolean;
  climbActive: boolean;
  ragdollActive: boolean;
  wallSlamActive: boolean;
  doorBargeCooldown: number;
  sprintMeter: number;
  preImpactSprintMeter: number;
  jumpedIntoAir?: boolean;
  airborneTime?: number;
}

export interface CharacterSweepResult {
  wallSlamHit: { nx: number; nz: number; inwardSpeed: number } | null;
  airBangHit: AirBangHit | null;
  doorBargeEvent: DoorBargeEvent | null;
  floor: { y: number; surface: SurfaceType };
  supported: boolean;
  prevVelY: number;
  preStepX: number;
  preStepY: number;
  preStepZ: number;
}

export function normalizeAngle(a: number): number {
  while (a > Math.PI) a -= Math.PI * 2;
  while (a < -Math.PI) a += Math.PI * 2;
  return a;
}

export function shortestAngleDiff(from: number, to: number): number {
  return normalizeAngle(to - from);
}
