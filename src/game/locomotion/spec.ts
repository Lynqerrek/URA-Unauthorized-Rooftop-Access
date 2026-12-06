import { MovementState } from '../types';

/**
 * Engine-agnostic locomotion & physics specification.
 * Coordinate system (Three.js / glTF 2.0 right-handed, meters):
 *   +X = Character Left
 *   +Y = Up
 *   +Z = Character Forward
 *
 * Target engine mapping (s&box / Source 2):
 *   +X = Forward, +Y = Left, +Z = Up (units: inches = meters * 39.3700787)
 */
export const LOCOMOTION_CONSTANTS = {
  units: 'meters',
  coordinateSystem: {
    rightHanded: true,
    up: '+Y',
    forward: '+Z',
    left: '+X',
  },
  sboxMapping: {
    up: '+Z',
    forward: '+X',
    left: '+Y',
    metersToInches: 39.37007874,
    notes:
      'Import exported .glb directly into s&box ModelDoc. Map glTF humanoid bone names below to Citizen/Biped AnimGraph slots.',
  },
  physics: {
    playerRadius: 0.26,
    supportRadius: 0.14,
    standHeight: 1.8,
    crouchHeight: 0.95,
    stepUpMaxGrounded: 0.3,
    stepDownMaxGrounded: 0.34,
    gravity: 20.0,
    terminalFallSpeed: -55.0,
    jumpForceBase: (8.5 / 70.0) * 50.0,
    moveBlendRampRate: 3.5,
    canRunBackward: false,
    backwardWalkSpeedMult: 0.94,
    sidewaysWalkSpeedMult: 0.97,
  },
  speeds: {
    walkForward: 1.28,
    walkBackward: 1.2,
    walkSideways: 1.24,
    run: 3.35,
    sprint: 5.05,
    tapSprintMax: 6.26,
    crouchForward: 1.45,
    crouchBackward: 1.26,
    crouchSideways: 1.32,
    exhaustedWalk: 1.35,
  },
  moveBlendThresholds: {
    walk: 1.0,
    run: 1.8,
    sprint: 2.5,
  },
  boneLengths: {
    upperArm: 0.265,
    forearmGrip: 0.275,
    thigh: 0.415,
    shin: 0.395,
    footSoleHeight: 0.078,
  },
} as const;

export interface BoneSpecEntry {
  name: string;
  parent: string | null;
  restPos: [number, number, number];
  sboxBoneName: string;
}

export const HUMANOID_BONE_SPEC: BoneSpecEntry[] = [
  { name: 'MotionPivot', parent: 'CharacterRoot', restPos: [0, 0.94, 0], sboxBoneName: 'root_motion' },
  { name: 'Hips', parent: 'MotionPivot', restPos: [0, 0, 0], sboxBoneName: 'pelvis' },
  { name: 'Spine', parent: 'Hips', restPos: [0, 0.095, 0], sboxBoneName: 'spine_0' },
  { name: 'Chest', parent: 'Spine', restPos: [0, 0.22, 0], sboxBoneName: 'spine_2' },
  { name: 'Neck', parent: 'Chest', restPos: [0, 0.264, 0], sboxBoneName: 'neck_0' },
  { name: 'Head', parent: 'Neck', restPos: [0, 0.088, 0], sboxBoneName: 'head' },
  { name: 'LeftUpperArm', parent: 'Chest', restPos: [0.205, 0.21, 0], sboxBoneName: 'arm_upper_L' },
  { name: 'LeftForeArm', parent: 'LeftUpperArm', restPos: [0, -0.265, 0], sboxBoneName: 'arm_lower_L' },
  { name: 'LeftHand', parent: 'LeftForeArm', restPos: [0, -0.245, 0], sboxBoneName: 'hand_L' },
  { name: 'RightUpperArm', parent: 'Chest', restPos: [-0.205, 0.21, 0], sboxBoneName: 'arm_upper_R' },
  { name: 'RightForeArm', parent: 'RightUpperArm', restPos: [0, -0.265, 0], sboxBoneName: 'arm_lower_R' },
  { name: 'RightHand', parent: 'RightForeArm', restPos: [0, -0.245, 0], sboxBoneName: 'hand_R' },
  { name: 'LeftUpLeg', parent: 'Hips', restPos: [0.096, -0.055, 0], sboxBoneName: 'leg_upper_L' },
  { name: 'LeftLeg', parent: 'LeftUpLeg', restPos: [0, -0.415, 0], sboxBoneName: 'leg_lower_L' },
  { name: 'LeftFoot', parent: 'LeftLeg', restPos: [0, -0.395, 0], sboxBoneName: 'ankle_L' },
  { name: 'RightUpLeg', parent: 'Hips', restPos: [-0.096, -0.055, 0], sboxBoneName: 'leg_upper_R' },
  { name: 'RightLeg', parent: 'RightUpLeg', restPos: [0, -0.415, 0], sboxBoneName: 'leg_lower_R' },
  { name: 'RightFoot', parent: 'RightLeg', restPos: [0, -0.395, 0], sboxBoneName: 'ankle_R' },
];

export type AnimClipCategory = 'Idle' | 'Walk' | 'Crouch' | 'Run / Sprint' | 'Air & Climb';

export type AnimClipId =
  | 'idle'
  | 'idle_quirk_look'
  | 'idle_quirk_scratch'
  | 'walk_fwd'
  | 'walk_back'
  | 'walk_left'
  | 'walk_right'
  | 'walk_fwd_left'
  | 'walk_fwd_right'
  | 'walk_back_left'
  | 'walk_back_right'
  | 'run_fwd'
  | 'run_left'
  | 'run_right'
  | 'sprint'
  | 'tap_sprint'
  | 'skid_turn'
  | 'crouch_idle'
  | 'crouch_walk_fwd'
  | 'crouch_walk_back'
  | 'crouch_walk_left'
  | 'crouch_walk_right'
  | 'crouch_walk_fwd_left'
  | 'crouch_walk_fwd_right'
  | 'crouch_walk_back_left'
  | 'crouch_walk_back_right'
  | 'exhausted_idle'
  | 'exhausted_walk'
  | 'jump_launch'
  | 'jump_air'
  | 'fall_loop'
  | 'land_hard'
  | 'wall_slam'
  | 'climb_low'
  | 'climb_tall'
  | 'vault_low'
  | 'vault_high'
  | 'ladder_climb'
  | 'ladder_air_catch';

export interface AnimClipSpec {
  id: AnimClipId;
  label: string;
  category: AnimClipCategory;
  state: MovementState;
  looping: boolean;
  durationSec: number;
  fps: number;
  /** Local character velocity direction (fwd = +Z, left = +X) */
  moveFwd: number;
  moveLeft: number;
  speed: number;
  moveBlendRatio: number;
  sprintMeter: number;
  idleQuirkType?: number;
  climbMode?: 'LOW' | 'TALL' | 'VAULT' | 'VAULT_LOW';
}

const diag = Math.SQRT1_2;

// Gait cycle periods derived directly from speed-matched Foot Kinetics frequencies (2 * PI / freq)
const WALK_FWD_PERIOD = (Math.PI * 2) / ((Math.PI * 0.56 * 1.28) / 0.305);
const WALK_BACK_PERIOD = (Math.PI * 2) / ((Math.PI * 0.56 * 1.2) / 0.265);
const WALK_SIDE_PERIOD = (Math.PI * 2) / ((Math.PI * 0.56 * 1.24) / 0.185);
const CROUCH_FWD_PERIOD = (Math.PI * 2) / ((Math.PI * 0.58 * 1.45) / 0.255);
const CROUCH_BACK_PERIOD = (Math.PI * 2) / ((Math.PI * 0.58 * 1.26) / 0.22);
const CROUCH_SIDE_PERIOD = (Math.PI * 2) / 14.2;
const RUN_PERIOD = (Math.PI * 2) / ((Math.PI * 0.42 * 3.35) / 0.39);
const SPRINT_PERIOD = (Math.PI * 2) / ((Math.PI * 0.35 * 5.05) / 0.415);
const TAP_SPRINT_PERIOD = (Math.PI * 2) / ((Math.PI * 0.35 * 6.26) / 0.415);
const EXHAUSTED_WALK_PERIOD = (Math.PI * 2) / ((Math.PI * 0.58 * 1.35) / (0.285 * 0.92));

export const ANIM_CLIP_CATALOG: AnimClipSpec[] = [
  {
    id: 'idle',
    label: 'Idle',
    category: 'Idle',
    state: 'IDLE',
    looping: true,
    durationSec: 2.4,
    fps: 30,
    moveFwd: 0,
    moveLeft: 0,
    speed: 0,
    moveBlendRatio: 0,
    sprintMeter: 0,
  },
  {
    id: 'idle_quirk_look',
    label: 'Idle Look Around',
    category: 'Idle',
    state: 'IDLE_QUIRK',
    looping: false,
    durationSec: 2.2,
    fps: 30,
    moveFwd: 0,
    moveLeft: 0,
    speed: 0,
    moveBlendRatio: 0,
    sprintMeter: 0,
    idleQuirkType: 0,
  },
  {
    id: 'idle_quirk_scratch',
    label: 'Idle Head Scratch',
    category: 'Idle',
    state: 'IDLE_QUIRK',
    looping: false,
    durationSec: 2.2,
    fps: 30,
    moveFwd: 0,
    moveLeft: 0,
    speed: 0,
    moveBlendRatio: 0,
    sprintMeter: 0,
    idleQuirkType: 1,
  },
  {
    id: 'walk_fwd',
    label: 'Walk Forward',
    category: 'Walk',
    state: 'WALK',
    looping: true,
    durationSec: WALK_FWD_PERIOD,
    fps: 30,
    moveFwd: 1,
    moveLeft: 0,
    speed: 1.28,
    moveBlendRatio: 1.0,
    sprintMeter: 0,
  },
  {
    id: 'walk_back',
    label: 'Walk Backward',
    category: 'Walk',
    state: 'WALK',
    looping: true,
    durationSec: WALK_BACK_PERIOD,
    fps: 30,
    moveFwd: -1,
    moveLeft: 0,
    speed: 1.2,
    moveBlendRatio: 1.0,
    sprintMeter: 0,
  },
  {
    id: 'walk_left',
    label: 'Walk Left (Strafe)',
    category: 'Walk',
    state: 'WALK',
    looping: true,
    durationSec: WALK_SIDE_PERIOD,
    fps: 30,
    moveFwd: 0,
    moveLeft: 1,
    speed: 1.24,
    moveBlendRatio: 1.0,
    sprintMeter: 0,
  },
  {
    id: 'walk_right',
    label: 'Walk Right (Strafe)',
    category: 'Walk',
    state: 'WALK',
    looping: true,
    durationSec: WALK_SIDE_PERIOD,
    fps: 30,
    moveFwd: 0,
    moveLeft: -1,
    speed: 1.24,
    moveBlendRatio: 1.0,
    sprintMeter: 0,
  },
  {
    id: 'walk_fwd_left',
    label: 'Walk Forward-Left',
    category: 'Walk',
    state: 'WALK',
    looping: true,
    durationSec: WALK_FWD_PERIOD,
    fps: 30,
    moveFwd: diag,
    moveLeft: diag,
    speed: 1.26,
    moveBlendRatio: 1.0,
    sprintMeter: 0,
  },
  {
    id: 'walk_fwd_right',
    label: 'Walk Forward-Right',
    category: 'Walk',
    state: 'WALK',
    looping: true,
    durationSec: WALK_FWD_PERIOD,
    fps: 30,
    moveFwd: diag,
    moveLeft: -diag,
    speed: 1.26,
    moveBlendRatio: 1.0,
    sprintMeter: 0,
  },
  {
    id: 'walk_back_left',
    label: 'Walk Back-Left',
    category: 'Walk',
    state: 'WALK',
    looping: true,
    durationSec: WALK_BACK_PERIOD,
    fps: 30,
    moveFwd: -diag,
    moveLeft: diag,
    speed: 1.2,
    moveBlendRatio: 1.0,
    sprintMeter: 0,
  },
  {
    id: 'walk_back_right',
    label: 'Walk Back-Right',
    category: 'Walk',
    state: 'WALK',
    looping: true,
    durationSec: WALK_BACK_PERIOD,
    fps: 30,
    moveFwd: -diag,
    moveLeft: -diag,
    speed: 1.2,
    moveBlendRatio: 1.0,
    sprintMeter: 0,
  },
  {
    id: 'crouch_idle',
    label: 'Crouch Idle',
    category: 'Crouch',
    state: 'CROUCH_IDLE',
    looping: true,
    durationSec: 2.73,
    fps: 30,
    moveFwd: 0,
    moveLeft: 0,
    speed: 0,
    moveBlendRatio: 0,
    sprintMeter: 0,
  },
  {
    id: 'crouch_walk_fwd',
    label: 'Crouch Forward',
    category: 'Crouch',
    state: 'CROUCH_WALK',
    looping: true,
    durationSec: CROUCH_FWD_PERIOD,
    fps: 30,
    moveFwd: 1,
    moveLeft: 0,
    speed: 1.45,
    moveBlendRatio: 1.0,
    sprintMeter: 0,
  },
  {
    id: 'crouch_walk_back',
    label: 'Crouch Backward',
    category: 'Crouch',
    state: 'CROUCH_WALK',
    looping: true,
    durationSec: CROUCH_BACK_PERIOD,
    fps: 30,
    moveFwd: -1,
    moveLeft: 0,
    speed: 1.26,
    moveBlendRatio: 1.0,
    sprintMeter: 0,
  },
  {
    id: 'crouch_walk_left',
    label: 'Crouch Left (Strafe)',
    category: 'Crouch',
    state: 'CROUCH_WALK',
    looping: true,
    durationSec: CROUCH_SIDE_PERIOD,
    fps: 30,
    moveFwd: 0,
    moveLeft: 1,
    speed: 1.32,
    moveBlendRatio: 1.0,
    sprintMeter: 0,
  },
  {
    id: 'crouch_walk_right',
    label: 'Crouch Right (Strafe)',
    category: 'Crouch',
    state: 'CROUCH_WALK',
    looping: true,
    durationSec: CROUCH_SIDE_PERIOD,
    fps: 30,
    moveFwd: 0,
    moveLeft: -1,
    speed: 1.32,
    moveBlendRatio: 1.0,
    sprintMeter: 0,
  },
  {
    id: 'crouch_walk_fwd_left',
    label: 'Crouch Forward-Left',
    category: 'Crouch',
    state: 'CROUCH_WALK',
    looping: true,
    durationSec: CROUCH_FWD_PERIOD,
    fps: 30,
    moveFwd: diag,
    moveLeft: diag,
    speed: 1.38,
    moveBlendRatio: 1.0,
    sprintMeter: 0,
  },
  {
    id: 'crouch_walk_fwd_right',
    label: 'Crouch Forward-Right',
    category: 'Crouch',
    state: 'CROUCH_WALK',
    looping: true,
    durationSec: CROUCH_FWD_PERIOD,
    fps: 30,
    moveFwd: diag,
    moveLeft: -diag,
    speed: 1.38,
    moveBlendRatio: 1.0,
    sprintMeter: 0,
  },
  {
    id: 'crouch_walk_back_left',
    label: 'Crouch Back-Left',
    category: 'Crouch',
    state: 'CROUCH_WALK',
    looping: true,
    durationSec: CROUCH_BACK_PERIOD,
    fps: 30,
    moveFwd: -diag,
    moveLeft: diag,
    speed: 1.28,
    moveBlendRatio: 1.0,
    sprintMeter: 0,
  },
  {
    id: 'crouch_walk_back_right',
    label: 'Crouch Back-Right',
    category: 'Crouch',
    state: 'CROUCH_WALK',
    looping: true,
    durationSec: CROUCH_BACK_PERIOD,
    fps: 30,
    moveFwd: -diag,
    moveLeft: -diag,
    speed: 1.28,
    moveBlendRatio: 1.0,
    sprintMeter: 0,
  },
  {
    id: 'run_fwd',
    label: 'Run Forward',
    category: 'Run / Sprint',
    state: 'RUN',
    looping: true,
    durationSec: RUN_PERIOD,
    fps: 30,
    moveFwd: 1,
    moveLeft: 0,
    speed: 3.35,
    moveBlendRatio: 1.8,
    sprintMeter: 0,
  },
  {
    id: 'run_left',
    label: 'Run Left (Strafe)',
    category: 'Run / Sprint',
    state: 'RUN',
    looping: true,
    durationSec: RUN_PERIOD,
    fps: 30,
    moveFwd: 0,
    moveLeft: 1,
    speed: 3.1,
    moveBlendRatio: 1.8,
    sprintMeter: 0,
  },
  {
    id: 'run_right',
    label: 'Run Right (Strafe)',
    category: 'Run / Sprint',
    state: 'RUN',
    looping: true,
    durationSec: RUN_PERIOD,
    fps: 30,
    moveFwd: 0,
    moveLeft: -1,
    speed: 3.1,
    moveBlendRatio: 1.8,
    sprintMeter: 0,
  },
  {
    id: 'sprint',
    label: 'Sprint (Hold)',
    category: 'Run / Sprint',
    state: 'SPRINT',
    looping: true,
    durationSec: SPRINT_PERIOD,
    fps: 30,
    moveFwd: 1,
    moveLeft: 0,
    speed: 5.05,
    moveBlendRatio: 2.5,
    sprintMeter: 5.0,
  },
  {
    id: 'tap_sprint',
    label: 'Tap-Sprint (Hyper)',
    category: 'Run / Sprint',
    state: 'TAP_SPRINT',
    looping: true,
    durationSec: TAP_SPRINT_PERIOD,
    fps: 30,
    moveFwd: 1,
    moveLeft: 0,
    speed: 6.26,
    moveBlendRatio: 2.5,
    sprintMeter: 10.0,
  },
  {
    id: 'skid_turn',
    label: '180° Skid Turn',
    category: 'Run / Sprint',
    state: 'SKID_TURN',
    looping: false,
    durationSec: 0.35,
    fps: 30,
    moveFwd: 1,
    moveLeft: 0,
    speed: 1.4,
    moveBlendRatio: 1.0,
    sprintMeter: 0,
  },
  {
    id: 'exhausted_idle',
    label: 'Exhausted Idle',
    category: 'Idle',
    state: 'EXHAUSTED',
    looping: true,
    durationSec: 1.93,
    fps: 30,
    moveFwd: 0,
    moveLeft: 0,
    speed: 0,
    moveBlendRatio: 0,
    sprintMeter: 0,
  },
  {
    id: 'exhausted_walk',
    label: 'Exhausted Walk',
    category: 'Walk',
    state: 'EXHAUSTED_WALK',
    looping: true,
    durationSec: EXHAUSTED_WALK_PERIOD,
    fps: 30,
    moveFwd: 1,
    moveLeft: 0,
    speed: 1.35,
    moveBlendRatio: 1.0,
    sprintMeter: 0,
  },
  {
    id: 'jump_launch',
    label: 'Jump Launch',
    category: 'Air & Climb',
    state: 'JUMP_LAUNCH',
    looping: false,
    durationSec: 0.18,
    fps: 30,
    moveFwd: 1,
    moveLeft: 0,
    speed: 2.5,
    moveBlendRatio: 1.2,
    sprintMeter: 0,
  },
  {
    id: 'jump_air',
    label: 'Jump Glide',
    category: 'Air & Climb',
    state: 'JUMP',
    looping: true,
    durationSec: 0.7,
    fps: 30,
    moveFwd: 1,
    moveLeft: 0,
    speed: 3.5,
    moveBlendRatio: 1.5,
    sprintMeter: 0,
  },
  {
    id: 'fall_loop',
    label: 'Airborne Fall',
    category: 'Air & Climb',
    state: 'FALL',
    looping: true,
    durationSec: 0.546,
    fps: 30,
    moveFwd: 1,
    moveLeft: 0,
    speed: 2.0,
    moveBlendRatio: 1.0,
    sprintMeter: 0,
  },
  {
    id: 'land_hard',
    label: 'Parkour Roll Landing',
    category: 'Air & Climb',
    state: 'LAND_HARD',
    looping: false,
    durationSec: 0.84,
    fps: 30,
    moveFwd: 1,
    moveLeft: 0,
    speed: 3.4,
    moveBlendRatio: 1.5,
    sprintMeter: 0,
  },
  {
    id: 'wall_slam',
    label: 'Wall Impact Slam',
    category: 'Run / Sprint',
    state: 'WALL_SLAM',
    looping: false,
    durationSec: 0.82,
    fps: 30,
    moveFwd: 0,
    moveLeft: 0,
    speed: 0,
    moveBlendRatio: 0,
    sprintMeter: 0,
  },
  {
    id: 'climb_low',
    label: 'Ledge Step-Up (Low)',
    category: 'Air & Climb',
    state: 'CLIMB',
    looping: false,
    durationSec: 0.85,
    fps: 30,
    moveFwd: 1,
    moveLeft: 0,
    speed: 1.0,
    moveBlendRatio: 1.0,
    sprintMeter: 0,
    climbMode: 'LOW',
  },
  {
    id: 'climb_tall',
    label: 'Ledge Pull-Up (Tall)',
    category: 'Air & Climb',
    state: 'CLIMB',
    looping: false,
    durationSec: 1.52,
    fps: 30,
    moveFwd: 1,
    moveLeft: 0,
    speed: 1.0,
    moveBlendRatio: 1.0,
    sprintMeter: 0,
    climbMode: 'TALL',
  },
  {
    id: 'vault_low',
    label: 'Fence Step-Vault',
    category: 'Air & Climb',
    state: 'CLIMB_VAULT',
    looping: false,
    durationSec: 0.68,
    fps: 30,
    moveFwd: 1,
    moveLeft: 0,
    speed: 1.8,
    moveBlendRatio: 1.4,
    sprintMeter: 0,
    climbMode: 'VAULT_LOW',
  },
  {
    id: 'vault_high',
    label: 'Fence Side-Vault',
    category: 'Air & Climb',
    state: 'CLIMB_VAULT',
    looping: false,
    durationSec: 0.98,
    fps: 30,
    moveFwd: 1,
    moveLeft: 0,
    speed: 2.2,
    moveBlendRatio: 1.6,
    sprintMeter: 0,
    climbMode: 'VAULT',
  },
  {
    id: 'ladder_climb',
    label: 'Ladder Climb Cycle',
    category: 'Air & Climb',
    state: 'LADDER_CLIMB',
    looping: true,
    durationSec: 0.9,
    fps: 30,
    moveFwd: 0,
    moveLeft: 0,
    speed: 1.52,
    moveBlendRatio: 0,
    sprintMeter: 0,
  },
  {
    id: 'ladder_air_catch',
    label: 'Ladder Air Catch',
    category: 'Air & Climb',
    state: 'LADDER_CLIMB',
    looping: false,
    durationSec: 1.24,
    fps: 30,
    moveFwd: 0,
    moveLeft: 0,
    speed: 0,
    moveBlendRatio: 0,
    sprintMeter: 0,
  },
];

export function getClipSpecById(id: AnimClipId): AnimClipSpec | undefined {
  return ANIM_CLIP_CATALOG.find((c) => c.id === id);
}
