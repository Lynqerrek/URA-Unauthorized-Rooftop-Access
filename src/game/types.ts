import type * as THREE from 'three';

export type MovementState =
  | 'IDLE'
  | 'IDLE_QUIRK'
  | 'WALK'
  | 'RUN'
  | 'SPRINT'
  | 'TAP_SPRINT'
  | 'SKID_TURN'
  | 'EXHAUSTED'
  | 'EXHAUSTED_WALK'
  | 'CROUCH_IDLE'
  | 'CROUCH_WALK'
  | 'JUMP_LAUNCH'
  | 'JUMP'
  | 'FALL'
  | 'CLIMB'
  | 'CLIMB_VAULT'
  | 'LADDER_CLIMB'
  | 'LAND_HARD'
  | 'WALL_SLAM'
  | 'RAGDOLL_FALL';

export type ClimbMode = 'LOW' | 'TALL' | 'VAULT' | 'VAULT_LOW';

export type PunchStrikeType =
  | 'JAB'
  | 'RIGHT_CROSS'
  | 'RIGHT_BODY_CROSS'
  | 'RIGHT_HOOK'
  | 'LEFT_HOOK'
  | 'RIGHT_BODY_HOOK'
  | 'LEFT_BODY_HOOK'
  | 'LEFT_SHOVEL_HOOK'
  | 'RIGHT_OVERHAND'
  | 'LEFT_OVERHAND'
  | 'RIGHT_UPPERCUT'
  | 'LEFT_UPPERCUT'
  | 'RIGHT_ELBOW'
  | 'LEFT_ELBOW'
  | 'FRONT_PUSH_KICK'
  | 'ROUNDHOUSE_KICK'
  | 'LOW_LEG_KICK'
  | 'CLINCH_KNEE';

export type HitBodyPart =
  | 'HEAD'
  | 'CHEST'
  | 'STOMACH'
  | 'L_ARM'
  | 'R_ARM'
  | 'L_LEG'
  | 'R_LEG';

export type HitBodyPartPoints = Record<HitBodyPart, THREE.Vector3>;

export type ControlScheme = 'modern' | 'classic_sa';

export type SurfaceType = 'asphalt' | 'concrete' | 'grass' | 'wood';

export interface SurfaceSample {
  y: number;
  surface: SurfaceType;
}

export interface ControllerSettings {
  muscle: number; // 0 to 100
  fat: number; // 0 to 100
  controlScheme: ControlScheme;
  infiniteStamina: boolean;
  autoCenterCamera: boolean;
  cameraDistance: number; // 1.35 to 6.8
}

import type { FatStage, FitStage } from './physique';

export interface HudTelemetry {
  state: MovementState;
  moveBlendRatio: number; // 0.0 -> 2.5 (CTaskSimplePlayerOnFoot m_fMoveBlendRatio)
  sprintMeter: number; // 0.0 -> 10.0 (CPlayerPed PLAYER_SPRINT_SET)
  speed: number; // m/s
  verticalSpeed: number; // m/s
  moveFwd: number; // -1 (back) .. +1 (forward) in character space
  moveLeft: number; // -1 (right) .. +1 (left) in character space
  movingBackward: boolean;
  previewClipId: string | null;
  health: number; // 0 to maxHealth
  maxHealth: number;
  recentDamage: number; // >0 briefly after taking fall damage
  wasted: boolean;
  stamina: number; // 0 to maxStamina
  maxStamina: number;
  fatStage: FatStage;
  fitStage: FitStage;
  buildTitle: string;
  crouching: boolean;
  grounded: boolean;
  surface: SurfaceType;
  altitude: number;
  facingDeg: number;
  pointerLocked: boolean;
  combatGuardActive?: boolean;
  combatRangeLabel?: string | null;
  lastStrikeType?: PunchStrikeType | null;
  lastHitPart?: HitBodyPart | null;
  lastStrikeDamage?: number;
  combatComboCount?: number;
  combatComboDamage?: number;
  combatSlipDir?: -1 | 0 | 1;
  ragdollMode?: ActiveRagdollMode | null;
  ragdollVulnerability?: number;
}

export interface WorldBoxCollider {
  minX: number;
  maxX: number;
  minY: number;
  maxY: number;
  minZ: number;
  maxZ: number;
  climbable: boolean;
  surface: SurfaceType;
  isStairStep?: boolean;
  stairRamp?: {
    minX: number;
    maxX: number;
    minZ: number;
    maxZ: number;
    startY: number;
    endY: number;
  };
}

export interface LadderVolume {
  /** World X/Z of the ladder rung plane */
  rungX: number;
  rungZ: number;
  /** Outward unit normal pointing AWAY from the tower (from rungs toward climber) */
  outX: number;
  outZ: number;
  /** Yaw facing INTO the ladder */
  facingYaw: number;
  /** Half width between left & right vertical rails */
  railHalfWidth: number;
  baseY: number;
  topY: number;
  rungYs: number[];
}

export interface SwingingDoor {
  pivot: THREE.Group;
  hingeX: number;
  hingeZ: number;
  baseY: number;
  width: number;
  height: number;
  thickness: number;
  closedDirX: number;
  closedDirZ: number;
  angle: number;
  angularVel: number;
  minAngle: number;
  maxAngle: number;
}

import type { ActiveHumanoidRagdoll, ActiveRagdollMode } from './ragdoll';

export interface FightingDummy {
  id: string;
  kind?: 'post' | 'human';
  root: THREE.Group;
  bodyPivot: THREE.Group;
  x: number;
  z: number;
  baseY: number;
  radius: number;
  height: number;
  health: number;
  maxHealth: number;
  infiniteHealth?: boolean;
  lastDamageDealt?: number;
  lastHitBodyPart?: HitBodyPart;
  totalDamageDealt?: number;
  damageFlashTimer?: number;
  tiltX: number;
  tiltZ: number;
  tiltVelX: number;
  tiltVelZ: number;
  updateHealthBar: () => void;
  getCombatTargetPoints?: (outHead: THREE.Vector3, outChest: THREE.Vector3) => void;
  getCombatBodyPartPoints?: (out: HitBodyPartPoints) => void;
  getActiveRagdoll?: () => ActiveHumanoidRagdoll | null;
  applyExternalNudge?: (dx: number, dz: number, velX?: number, velZ?: number) => void;
  applyHitImpulse?: (
    impWorldX: number,
    impWorldZ: number,
    strength: number,
    isHigh: boolean,
    impWorldY?: number,
    strikeType?: PunchStrikeType,
    hitBodyPart?: HitBodyPart
  ) => boolean | void;
  stepArticulation?: (dt: number) => void;
  resetArticulation?: () => void;
  dispose: () => void;
}

export interface WorldSweeper {
  id: string;
  x: number;
  baseY: number;
  z: number;
  postRadius: number;
  armLength: number;
  armHeight: number;
  armRadius: number;
  angle: number;
  angularSpeed: number;
  pivot: THREE.Group;
  cooldown: number;
}

