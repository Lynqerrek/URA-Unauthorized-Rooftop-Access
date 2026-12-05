import * as THREE from 'three';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';
import {
  evaluateClipFrame,
  exportCharacterGlb,
  exportLocomotionJson,
  resetPlayerJointsToRest,
} from './locomotion/animBaker';
import {
  ActiveHumanoidRagdoll,
  RAGDOLL_RECOVER_DURATION,
  RagdollEngine,
} from './ragdollEngine';
import {
  normalizeAngle,
  PHYSICS_CONSTANTS,
  PhysicsEngine,
  shortestAngleDiff,
} from './physicsEngine';
import {
  AnimClipId,
  AnimClipSpec,
  getClipSpecById,
  LOCOMOTION_CONSTANTS,
} from './locomotion/spec';
import {
  AnimRuntimeState,
  createAnimRuntime,
  DoorReachInfo,
  LadderPoseInfo,
  updatePlayerAnimation,
} from './playerAnims';
import { createPlayerRig, PlayerRig } from './playerModel';
import { createProceduralTextures, ProceduralTextureSet } from './textures';
import {
  ClimbMode,
  ControllerSettings,
  FightingDummy,
  HitBodyPart,
  HitBodyPartPoints,
  HudTelemetry,
  LadderVolume,
  MovementState,
  PunchStrikeType,
  SurfaceType,
  SwingingDoor,
  WorldBoxCollider,
} from './types';
import { createSanAndreasWorld, WorldEnvironment } from './world';
import { getPhysiqueModifiers } from './physique';

const {
  PLAYER_RADIUS,
  SUPPORT_RADIUS,
  STAND_HEIGHT,
  CROUCH_HEIGHT,
  STEP_UP_MAX_GROUNDED,
  STEP_DOWN_MAX_GROUNDED,
  STEP_UP_MAX_AIR,
  FALL_SAFE_SPEED,
  GRAVITY,
  JUMP_FORCE_BASE,
  MOVE_BLEND_RAMP_RATE,
  PLAYER_SPRINT_THRESHOLD,
} = PHYSICS_CONSTANTS;
const MAX_STAMINA = 200.0;
const JUMP_STAMINA_COST = 30.0;
const LADDER_JUMP_STAMINA_COST = 36.0;

const HIT_BODY_PARTS: readonly HitBodyPart[] = [
  'HEAD',
  'CHEST',
  'STOMACH',
  'L_ARM',
  'R_ARM',
  'L_LEG',
  'R_LEG',
];

function createHitBodyPartPoints(): HitBodyPartPoints {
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

const PUNCH_BODY_DAMAGE_TABLE: Record<PunchStrikeType, Record<HitBodyPart, number>> = {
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
};

// Distance gates measured on horizontal capsule-to-capsule edgeGap (m)
const STRIKE_RANGE_GATES: Record<PunchStrikeType, { minGap: number; maxGap: number }> = {
  LEFT_ELBOW: { minGap: 0.0, maxGap: 0.44 },
  RIGHT_ELBOW: { minGap: 0.0, maxGap: 0.44 },
  LEFT_UPPERCUT: { minGap: 0.0, maxGap: 0.62 },
  RIGHT_UPPERCUT: { minGap: 0.0, maxGap: 0.62 },
  LEFT_BODY_HOOK: { minGap: 0.0, maxGap: 0.80 },
  RIGHT_BODY_HOOK: { minGap: 0.0, maxGap: 0.80 },
  LEFT_SHOVEL_HOOK: { minGap: 0.0, maxGap: 0.82 },
  LEFT_HOOK: { minGap: 0.08, maxGap: 0.98 },
  RIGHT_HOOK: { minGap: 0.08, maxGap: 0.98 },
  JAB: { minGap: 0.22, maxGap: 1.42 },
  RIGHT_BODY_CROSS: { minGap: 0.26, maxGap: 1.44 },
  RIGHT_CROSS: { minGap: 0.30, maxGap: 1.46 },
  LEFT_OVERHAND: { minGap: 0.44, maxGap: 1.56 },
  RIGHT_OVERHAND: { minGap: 0.44, maxGap: 1.56 },
};

const _camTarget = new THREE.Vector3();
const _camDesired = new THREE.Vector3();
const _camRight = new THREE.Vector3();
const _camForward = new THREE.Vector3();

interface ClimbPlan {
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

export class SanAndreasController {
  private container: HTMLElement;
  private onTelemetry: (t: HudTelemetry) => void;
  private onContextStatus: (lost: boolean) => void;

  private renderer!: THREE.WebGLRenderer;
  private scene!: THREE.Scene;
  private camera!: THREE.PerspectiveCamera;
  private sunLight!: THREE.DirectionalLight;
  private isSoftwareGl = false;

  private textures!: ProceduralTextureSet;
  private world!: WorldEnvironment;
  private physics!: PhysicsEngine;
  private ragdollEngine = new RagdollEngine();
  private playerRig!: PlayerRig;
  private animRuntime: AnimRuntimeState = createAnimRuntime();

  private settings: ControllerSettings;

  private frameId = 0;
  private disposed = false;
  private lastTimestamp = 0;
  private telemetryTimer = 0;

  // Player Physics State (mirroring CPed / CPlayerPedData)
  private pos = new THREE.Vector3(10, 0.022, 0);
  private vel = new THREE.Vector3(0, 0, 0);
  private currentRotation = -Math.PI / 2;
  private aimingRotation = -Math.PI / 2;
  private grounded = true;
  private currentSurface: SurfaceType = 'asphalt';
  private state: MovementState = 'IDLE';

  // CPlayerPedData locomotion fields
  private moveBlendRatio = 0.0;
  private sprintMeter = 0.0;
  private health = 100.0;
  private maxHealth = 100.0;
  private recentDamage = 0;
  private recentDamageTimer = 0;
  private wasted = false;
  private wastedTimer = 0;
  private stamina = MAX_STAMINA;
  private exhaustedTimer = 0;
  private lastInputTime = 0;
  private idleQuirkTimer = 0;
  private nextQuirkAt = 10.0;

  // Action task timers (CTaskSimpleJump, CTaskSimpleClimb, CTaskSimpleDuck)
  private crouchWanted = false;
  private crouching = false;
  private jumpLaunchTimer = 0;
  private jumpLaunchPending = false;
  private skidTimer = 0;
  private skidTargetYaw = 0;
  private landHardTimer = 0;
  private landHardDuration = 0.38;
  private landingImpact = 0;
  private landingImpactSide = 0;
  private visualStepOffsetY = 0;
  private airborneTime = 0;
  private jumpedIntoAir = false;
  private prevRotation = -Math.PI / 2;
  private lastYawRate = 0;
  private lastResolvedSpeed = 0;
  private wallSlamTimer = 0;
  private wallSlamSide: 1 | -1 = 1;
  private readonly doorReachPose: DoorReachInfo = {
    targetX: 0,
    targetY: 0,
    targetZ: 0,
    weight: 0,
    side: -1,
  };
  private doorBargeTimer = 0;
  private doorBargeDuration = 0.44;
  private doorBargeCooldown = 0;
  private doorBargeSide: 1 | -1 = -1;
  private doorBargeStrength = 1;

  // Subtle ground dust puff pool (no ring shockwave)
  private impactGroup!: THREE.Group;
  private impactDustPuffs: THREE.Mesh[] = [];
  private impactDustDirs: Array<{ x: number; y: number; z: number }> = [];
  private impactFxTimer = 0;
  private impactFxDuration = 0.38;
  private impactFxScale = 1;
  private impactFxGeos: THREE.BufferGeometry[] = [];
  private impactFxMats: THREE.Material[] = [];

  // Fall ragdoll instance (driven by unified RagdollEngine)
  private playerRagdoll!: ActiveHumanoidRagdoll;

  // Watchtower ladder state
  private activeLadder: LadderVolume | null = null;
  private ladderMountTimer = 0;
  private ladderMountDuration = 0.32;
  private ladderMountStartPos = new THREE.Vector3();
  private ladderMountEndPos = new THREE.Vector3();
  private ladderExitTimer = 0;
  private ladderExitDuration = 0.44;
  private ladderExitStartPos = new THREE.Vector3();
  private ladderExitEndPos = new THREE.Vector3();
  private ladderCooldownTimer = 0;
  private ladderClimbSpeed = 0;
  private ladderAirCatch = false;
  private ladderAirCatchPeakSagY = 0;
  private ladderAirCatchEntryVelY = 0;
  private ladderAirCatchSide: 1 | -1 = 1;
  private ladderTopMount = false;
  private ladderDropQueued = false;
  private ladderSliding = false;

  // Multi-stage CTaskSimpleClimb state
  private climbTimer = 0;
  private climbDuration = 1.65;
  private climbMode: ClimbMode = 'TALL';
  private climbFromAir = false;
  private climbCounter = 0;
  private climbTargetYaw = 0;
  private climbStartPos = new THREE.Vector3();
  private climbStartVel = new THREE.Vector3();
  private climbHangPos = new THREE.Vector3();
  private climbEdgePos = new THREE.Vector3();
  private climbEndPos = new THREE.Vector3();
  private climbLeftHandWorld = new THREE.Vector3();
  private climbRightHandWorld = new THREE.Vector3();
  private climbInDir = new THREE.Vector3();
  private climbLedgeTopY = 0;

  // Camera State (CCam::Process_FollowPed_SA)
  private camYaw = -Math.PI / 2;
  private camPitch = 0.24;
  private camCurrentPos = new THREE.Vector3(14, 2.5, 0);
  private camCurrentLook = new THREE.Vector3(10, 1.35, 0);
  private camCurrentFov = 62;
  private camHeightOffset = 1.68;
  private camRightOffset = 0.94;
  private camImpactY = 0;
  private camImpactVel = 0;
  private lastMouseMoveTime = 0;
  private isDraggingLook = false;
  private pointerLocked = false;
  private lookBehind = false;
  private walkToggle = false;
  private hasActiveMoveInput = false;

  private keys = new Set<string>();
  private sprintHeld = false;
  private jumpQueued = false;
  private spaceMountQueued = false;
  private lastMoveFwd = 1;
  private lastMoveLeft = 0;
  private movingBackward = false;

  // GTA-style Right-Click Attack Mode & Right-Hand-Dominant Boxing / Elbow Combo State (grounded only)
  private attackModeHeld = false;
  private attackModeActive = false;
  private punchTimer = 0;
  private punchDuration = 0.34;
  private punchType: PunchStrikeType = 'RIGHT_CROSS';
  private punchQueued = false;
  private punchHitApplied = false;
  private punchComboWindowTimer = 0;
  private punchComboStep = 0;
  private punchOpenerCycle = 0;
  private punchLungeVelX = 0;
  private punchLungeVelZ = 0;
  private combatStrikeId = 0;
  private combatImpactSeq = 0;
  private combatImpactSide: 1 | -1 = -1;
  private combatImpactDirWorld = new THREE.Vector3();
  private combatImpactStrength = 0;
  private lockedTargetDummy: FightingDummy | null = null;
  private lockedTargetPart: HitBodyPart = 'HEAD';
  private lockedTargetWorld = new THREE.Vector3();
  private lockedTargetHeadWorld = new THREE.Vector3();
  private lockedTargetChestWorld = new THREE.Vector3();
  private lockedTargetParts: HitBodyPartPoints = createHitBodyPartPoints();
  private combatTargetLower = false;
  private punchHitStopTimer = 0;
  private punchStaminaDelay = 0;
  private camFovKick = 0;
  private camPunchRoll = 0;
  private camPunchRollVel = 0;
  private combatPartsTmp: HitBodyPartPoints = createHitBodyPartPoints();
  private combatHeadTmp = new THREE.Vector3();
  private combatChestTmp = new THREE.Vector3();
  private combatCamFwdTmp = new THREE.Vector3();
  private combatCandDirTmp = new THREE.Vector3();
  private combatFistWorldTmp = new THREE.Vector3();
  private combatSlipDir: -1 | 0 | 1 = 0;
  private combatSlipTimer = 0;
  private lastSlipCounterWindow = 0;
  private lastSlipSide: -1 | 0 | 1 = 0;
  private combatComboCount = 0;
  private combatComboDamage = 0;
  private combatComboResetTimer = 0;
  private lastStrikeLandedType: PunchStrikeType | null = null;
  private lastStrikeLandedPart: HitBodyPart | null = null;
  private lastStrikeLandedDamage = 0;

  // Clip Preview & Engine Export state
  private previewClipSpec: AnimClipSpec | null = null;
  private previewTime = 0;
  private previewPaused = false;

  private cleanupFns: Array<() => void> = [];

  constructor(
    container: HTMLElement,
    initialSettings: ControllerSettings,
    onTelemetry: (t: HudTelemetry) => void,
    onContextStatus: (lost: boolean) => void
  ) {
    this.container = container;
    this.settings = { ...initialSettings };
    this.onTelemetry = onTelemetry;
    this.onContextStatus = onContextStatus;

    this.initRendererAndScene();
    this.bindEvents();

    const initRightX = -Math.cos(this.camYaw);
    const initRightZ = Math.sin(this.camYaw);
    this.camCurrentPos.set(
      this.pos.x - Math.sin(this.camYaw) * this.settings.cameraDistance + initRightX * this.camRightOffset,
      this.pos.y + 2.42,
      this.pos.z - Math.cos(this.camYaw) * this.settings.cameraDistance + initRightZ * this.camRightOffset
    );
    this.camCurrentLook.set(
      this.pos.x + initRightX * (this.camRightOffset * 0.86),
      this.pos.y + 1.68,
      this.pos.z + initRightZ * (this.camRightOffset * 0.86)
    );

    this.lastTimestamp = performance.now();
    this.lastInputTime = this.lastTimestamp / 1000;
    this.tick(this.lastTimestamp);
  }

  private detectSoftwareGl(): boolean {
    const canvas = document.createElement('canvas');
    const gl = canvas.getContext('webgl2');
    if (!gl) return true;
    const ext = gl.getExtension('WEBGL_debug_renderer_info');
    const param = ext ? ext.UNMASKED_RENDERER_WEBGL : gl.RENDERER;
    const gpu = String(gl.getParameter(param));
    gl.getExtension('WEBGL_lose_context')?.loseContext();
    return /SwiftShader|llvmpipe|softpipe|Software|Basic Render/i.test(gpu);
  }

  private initRendererAndScene(): void {
    this.isSoftwareGl = this.detectSoftwareGl();

    const width = Math.max(1, this.container.clientWidth);
    const height = Math.max(1, this.container.clientHeight);

    this.renderer = new THREE.WebGLRenderer({
      antialias: !this.isSoftwareGl,
      powerPreference: 'high-performance',
    });
    this.renderer.setSize(width, height);
    this.renderer.setPixelRatio(this.isSoftwareGl ? 1 : Math.min(window.devicePixelRatio, 2));
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.08;
    this.renderer.shadowMap.enabled = !this.isSoftwareGl;
    this.renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    this.renderer.domElement.style.display = 'block';
    this.renderer.domElement.style.width = '100%';
    this.renderer.domElement.style.height = '100%';
    this.container.appendChild(this.renderer.domElement);

    this.scene = new THREE.Scene();
    const skyColor = new THREE.Color(0xd7ba93);
    this.scene.background = skyColor;
    this.scene.fog = new THREE.FogExp2(0xd7ba93, 0.0082);

    this.camera = new THREE.PerspectiveCamera(62, width / height, 0.16, 280);

    const pmrem = new THREE.PMREMGenerator(this.renderer);
    this.scene.environment = pmrem.fromScene(new RoomEnvironment(), 0.04).texture;
    pmrem.dispose();

    const hemi = new THREE.HemisphereLight(0x9ac4e8, 0x876749, 0.72);
    this.scene.add(hemi);

    this.sunLight = new THREE.DirectionalLight(0xffe1b0, 1.85);
    this.sunLight.position.set(28, 36, 18);
    this.sunLight.castShadow = !this.isSoftwareGl;
    this.sunLight.shadow.mapSize.width = 2048;
    this.sunLight.shadow.mapSize.height = 2048;
    this.sunLight.shadow.camera.near = 2;
    this.sunLight.shadow.camera.far = 110;
    const d = 26;
    this.sunLight.shadow.camera.left = -d;
    this.sunLight.shadow.camera.right = d;
    this.sunLight.shadow.camera.top = d;
    this.sunLight.shadow.camera.bottom = -d;
    this.sunLight.shadow.bias = -0.0005;
    this.sunLight.shadow.normalBias = 0.025;
    this.scene.add(this.sunLight);
    this.scene.add(this.sunLight.target);

    const rimLight = new THREE.DirectionalLight(0x88b4e6, 0.45);
    rimLight.position.set(-22, 16, -24);
    this.scene.add(rimLight);

    const maxAniso = this.renderer.capabilities.getMaxAnisotropy();
    this.textures = createProceduralTextures(maxAniso);

    this.world = createSanAndreasWorld(this.textures, this.ragdollEngine);
    this.scene.add(this.world.group);
    this.physics = new PhysicsEngine(this.world);

    this.playerRig = createPlayerRig(this.textures);
    const initPhys = getPhysiqueModifiers(this.settings.muscle, this.settings.fat);
    this.maxHealth = initPhys.maxHealth;
    this.health = this.maxHealth;
    this.playerRig.applyBodyStats(this.settings.muscle, this.settings.fat);
    this.playerRig.joints.root.position.copy(this.pos);
    this.playerRig.joints.root.rotation.y = this.currentRotation;
    this.scene.add(this.playerRig.joints.root);

    this.playerRagdoll = this.ragdollEngine.createHumanoidRagdoll(
      this.playerRig.joints,
      this.pos.x,
      this.pos.z,
      this.currentRotation,
      this.physics.sampleSurfaceAtFoot,
      this.world.colliders,
      {
        startCalm: true,
        autoCalmWhenSettled: false,
        autoGetUp: true,
        syncRootToWorldZero: false,
        baseGroundSampler: (x, z) => this.physics.getBaseFloorY(x, z),
        doors: this.world.doors,
      }
    );

    this.initImpactFx();

    if (!this.isSoftwareGl) {
      this.renderer.compile(this.scene, this.camera);
    }
  }

  private initImpactFx(): void {
    this.impactGroup = new THREE.Group();
    this.impactGroup.visible = false;
    this.scene.add(this.impactGroup);

    const puffGeo = new THREE.DodecahedronGeometry(0.065, 0);
    this.impactFxGeos.push(puffGeo);
    for (let i = 0; i < 6; i++) {
      const ang = (i / 6) * Math.PI * 2 + 0.25;
      const puffMat = new THREE.MeshBasicMaterial({
        color: i % 2 === 0 ? 0xbdb1a0 : 0x9f9282,
        transparent: true,
        opacity: 0,
        depthWrite: false,
      });
      this.impactFxMats.push(puffMat);
      const puff = new THREE.Mesh(puffGeo, puffMat);
      this.impactGroup.add(puff);
      this.impactDustPuffs.push(puff);
      this.impactDustDirs.push({
        x: Math.cos(ang),
        y: 0.35 + (i % 3) * 0.14,
        z: Math.sin(ang),
      });
    }
  }

  private spawnFloorImpact(x: number, floorY: number, z: number, strength: number): void {
    const s = THREE.MathUtils.clamp(strength, 0.25, 1.2);
    this.impactGroup.position.set(x, floorY + 0.015, z);
    this.impactGroup.visible = true;
    this.impactFxDuration = 0.32 + s * 0.14;
    this.impactFxTimer = this.impactFxDuration;
    this.impactFxScale = 0.55 + s * 0.55;
  }

  private updateImpactFx(dt: number): void {
    if (this.impactFxTimer <= 0) {
      if (this.impactGroup.visible) this.impactGroup.visible = false;
      return;
    }
    this.impactFxTimer = Math.max(0, this.impactFxTimer - dt);
    const p = 1 - this.impactFxTimer / Math.max(0.01, this.impactFxDuration);
    const easeOut = 1 - Math.pow(1 - p, 2.2);
    const fade = Math.pow(1 - p, 1.8);

    for (let i = 0; i < this.impactDustPuffs.length; i++) {
      const puff = this.impactDustPuffs[i];
      const dir = this.impactDustDirs[i];
      const dist = (0.14 + easeOut * 0.58) * this.impactFxScale;
      const lift = Math.sin(Math.min(1, p * 1.15) * Math.PI) * 0.12 * this.impactFxScale * dir.y;
      puff.position.set(dir.x * dist, lift + 0.025, dir.z * dist);
      const pScale = (0.5 + easeOut * 1.05) * (0.6 + this.impactFxScale * 0.35);
      puff.scale.setScalar(pScale);
      (puff.material as THREE.MeshBasicMaterial).opacity = 0.24 * fade;
    }
  }

  private bindEvents(): void {
    const canvas = this.renderer.domElement;

    const onResize = () => {
      const w = Math.max(1, this.container.clientWidth);
      const h = Math.max(1, this.container.clientHeight);
      this.camera.aspect = w / h;
      this.camera.updateProjectionMatrix();
      this.renderer.setSize(w, h);
    };
    window.addEventListener('resize', onResize);
    this.cleanupFns.push(() => window.removeEventListener('resize', onResize));

    const onContextLost = (e: Event) => {
      e.preventDefault();
      this.onContextStatus(true);
    };
    const onContextRestored = () => {
      this.onContextStatus(false);
    };
    canvas.addEventListener('webglcontextlost', onContextLost);
    canvas.addEventListener('webglcontextrestored', onContextRestored);
    this.cleanupFns.push(() => {
      canvas.removeEventListener('webglcontextlost', onContextLost);
      canvas.removeEventListener('webglcontextrestored', onContextRestored);
    });

    const onPointerLockChange = () => {
      this.pointerLocked = document.pointerLockElement === canvas;
    };
    document.addEventListener('pointerlockchange', onPointerLockChange);
    this.cleanupFns.push(() => document.removeEventListener('pointerlockchange', onPointerLockChange));

    const onMouseDown = (e: MouseEvent) => {
      this.lastInputTime = performance.now() / 1000;
      if (e.button === 2) {
        e.preventDefault();
        this.attackModeHeld = true;
      } else if (e.button === 0) {
        if (this.attackModeHeld && this.canEnterCombatMode()) {
          if (this.punchTimer > 0) {
            const p = 1 - this.punchTimer / Math.max(0.01, this.punchDuration);
            if (p >= 0.20) {
              this.punchQueued = true;
            }
          } else {
            const nextStrike = this.selectNextStrike(this.punchComboWindowTimer > 0);
            this.startPunch(nextStrike);
          }
        }
        this.isDraggingLook = true;
        if (!this.pointerLocked && canvas.requestPointerLock) {
          try {
            const maybePromise = canvas.requestPointerLock() as unknown as Promise<void> | undefined;
            if (maybePromise && typeof maybePromise.catch === 'function') {
              maybePromise.catch(() => {});
            }
          } catch {
            // Fallback to drag look
          }
        }
      } else if (e.button === 1) {
        e.preventDefault();
        this.centerCameraBehindPlayer();
      }
    };

    const onMouseUp = (e: MouseEvent) => {
      if (e.button === 0) this.isDraggingLook = false;
      if (e.button === 2) this.attackModeHeld = false;
    };

    const onMouseMove = (e: MouseEvent) => {
      if (this.pointerLocked || this.isDraggingLook || this.attackModeHeld) {
        const sens = 0.0028;
        this.camYaw = normalizeAngle(this.camYaw - e.movementX * sens);
        this.camPitch = THREE.MathUtils.clamp(this.camPitch + e.movementY * sens, -0.25, 1.08);
        this.lastMouseMoveTime = performance.now() / 1000;
      }
    };

    const onContextMenu = (e: MouseEvent) => e.preventDefault();

    const onWheel = (e: WheelEvent) => {
      this.settings.cameraDistance = THREE.MathUtils.clamp(
        this.settings.cameraDistance + e.deltaY * 0.0025,
        1.35,
        6.8
      );
    };

    canvas.addEventListener('mousedown', onMouseDown);
    window.addEventListener('mouseup', onMouseUp);
    window.addEventListener('mousemove', onMouseMove);
    canvas.addEventListener('contextmenu', onContextMenu);
    canvas.addEventListener('wheel', onWheel, { passive: true });
    this.cleanupFns.push(() => {
      canvas.removeEventListener('mousedown', onMouseDown);
      window.removeEventListener('mouseup', onMouseUp);
      window.removeEventListener('mousemove', onMouseMove);
      canvas.removeEventListener('contextmenu', onContextMenu);
      canvas.removeEventListener('wheel', onWheel);
    });

    const isSprintCode = (code: string) =>
      this.settings.controlScheme === 'modern'
        ? code === 'ShiftLeft' || code === 'ShiftRight'
        : code === 'Space';

    const isJumpCode = (code: string) =>
      this.settings.controlScheme === 'modern'
        ? code === 'Space'
        : code === 'ShiftLeft' || code === 'ShiftRight';

    const onKeyDown = (e: KeyboardEvent) => {
      if (e.target instanceof HTMLInputElement || e.target instanceof HTMLSelectElement) return;

      const wasPressed = this.keys.has(e.code);
      this.keys.add(e.code);
      this.lastInputTime = performance.now() / 1000;

      if (e.code === 'Space') e.preventDefault();

      if (!wasPressed) {
        if (this.wasted) {
          if ((e.code === 'Enter' || e.code === 'Space') && this.wastedTimer >= 0.5) {
            this.resetPlayer();
          }
          return;
        }

        if (isSprintCode(e.code)) {
          this.sprintHeld = true;
          if (
            this.exhaustedTimer <= 0 &&
            !this.isBackwardInputHeld() &&
            this.lastResolvedSpeed >= 1.2
          ) {
            this.sprintMeter = Math.min(10.0, this.sprintMeter + 4.0);
          }
        }

        if (e.code === 'Space') {
          this.spaceMountQueued = true;
        }

        if (isJumpCode(e.code)) {
          this.jumpQueued = true;
        }

        if (e.code === 'KeyC') {
          if (this.activeLadder) {
            this.ladderDropQueued = true;
          } else {
            const isActivelySprinting = this.state === 'SPRINT' || this.state === 'TAP_SPRINT';
            if (this.crouchWanted || !isActivelySprinting) {
              this.crouchWanted = !this.crouchWanted;
            }
          }
        }

        if (e.code === 'CapsLock') {
          this.walkToggle = !this.walkToggle;
        }

        if (e.code === 'KeyR') {
          this.centerCameraBehindPlayer();
        }

        if (e.code === 'KeyG') {
          if (
            !this.ragdollEngine.playerState.active &&
            !this.activeLadder &&
            this.climbTimer <= 0
          ) {
            this.triggerManualRagdoll();
          }
        }

        if ((e.code === 'KeyQ' || e.code === 'KeyE') && this.attackModeHeld && this.canEnterCombatMode()) {
          const slipDir: -1 | 1 = e.code === 'KeyQ' ? -1 : 1;
          this.combatSlipDir = slipDir;
          this.combatSlipTimer = 0.34;
          this.lastSlipSide = slipDir;
          this.lastSlipCounterWindow = 0.55;
        }
      }

      if (e.code === 'KeyV') {
        this.lookBehind = true;
      }
    };

    const onKeyUp = (e: KeyboardEvent) => {
      this.keys.delete(e.code);
      if (isSprintCode(e.code)) {
        this.sprintHeld = false;
      }
      if (e.code === 'KeyV') {
        this.lookBehind = false;
      }
    };

    const onBlur = () => {
      this.keys.clear();
      this.sprintHeld = false;
      this.lookBehind = false;
      this.isDraggingLook = false;
      this.attackModeHeld = false;
      this.cancelCombatState();
    };

    window.addEventListener('keydown', onKeyDown);
    window.addEventListener('keyup', onKeyUp);
    window.addEventListener('blur', onBlur);
    this.cleanupFns.push(() => {
      window.removeEventListener('keydown', onKeyDown);
      window.removeEventListener('keyup', onKeyUp);
      window.removeEventListener('blur', onBlur);
    });
  }

  public updateSettings(next: Partial<ControllerSettings>): void {
    const prevMuscle = this.settings.muscle;
    const prevFat = this.settings.fat;

    this.settings = { ...this.settings, ...next };

    if (this.settings.muscle !== prevMuscle || this.settings.fat !== prevFat) {
      this.playerRig.applyBodyStats(this.settings.muscle, this.settings.fat);
      const phys = getPhysiqueModifiers(this.settings.muscle, this.settings.fat);
      const prevMax = this.maxHealth;
      this.maxHealth = phys.maxHealth;
      if (!this.wasted && prevMax > 0) {
        const ratio = this.health / prevMax;
        this.health = THREE.MathUtils.clamp(Math.round(ratio * this.maxHealth), 1, this.maxHealth);
      }
    }
  }

  public resetPlayer(): void {
    const phys = getPhysiqueModifiers(this.settings.muscle, this.settings.fat);
    this.pos.set(10, 0.022, 0);
    this.vel.set(0, 0, 0);
    this.currentRotation = -Math.PI / 2;
    this.aimingRotation = -Math.PI / 2;
    this.camYaw = -Math.PI / 2;
    this.camPitch = 0.24;
    this.grounded = true;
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
    this.camImpactY = 0;
    this.camImpactVel = 0;
    this.impactFxTimer = 0;
    if (this.impactGroup) this.impactGroup.visible = false;
    this.ragdollEngine.resetPlayerState(this.playerRagdoll);
    resetPlayerJointsToRest(this.playerRig.joints);
    this.playerRig.applyBodyStats(this.settings.muscle, this.settings.fat);
    this.playerRig.joints.root.position.copy(this.pos);
    this.playerRig.joints.root.rotation.set(0, this.currentRotation, 0);
    this.animRuntime = createAnimRuntime();
    this.punchStaminaDelay = 0;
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
    this.lastResolvedSpeed = 0;
    this.wallSlamTimer = 0;
    this.wallSlamSide = 1;
    this.previewClipSpec = null;
    this.previewTime = 0;
    this.previewPaused = false;
    this.state = 'IDLE';
    this.doorBargeTimer = 0;
    this.doorBargeCooldown = 0;
    this.doorBargeSide = -1;
    this.doorBargeStrength = 1;
    this.attackModeHeld = false;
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
    this.cancelCombatState();
    if (this.world?.doors) {
      for (const door of this.world.doors) {
        door.angle = 0;
        door.angularVel = 0;
        door.pivot.rotation.y = 0;
      }
    }
    if (this.world?.sweepers) {
      for (const sw of this.world.sweepers) {
        sw.cooldown = 0;
      }
    }
    if (this.world?.dummies) {
      for (const dummy of this.world.dummies) {
        dummy.health = dummy.maxHealth;
        dummy.lastDamageDealt = 0;
        dummy.totalDamageDealt = 0;
        dummy.damageFlashTimer = 0;
        dummy.tiltX = 0;
        dummy.tiltZ = 0;
        dummy.tiltVelX = 0;
        dummy.tiltVelZ = 0;
        if (dummy.resetArticulation) {
          dummy.resetArticulation();
        } else {
          dummy.bodyPivot.rotation.set(0, 0, 0);
        }
        dummy.updateHealthBar();
      }
    }
  }

  private isBackwardInputHeld(): boolean {
    const down = this.keys.has('KeyS') || this.keys.has('ArrowDown');
    const up = this.keys.has('KeyW') || this.keys.has('ArrowUp');
    return down && !up;
  }

  public setPreviewClip(clipId: AnimClipId | null): void {
    if (!clipId) {
      this.previewClipSpec = null;
      this.previewTime = 0;
      this.previewPaused = false;
      this.animRuntime = createAnimRuntime();
      this.state = this.crouching ? 'CROUCH_IDLE' : 'IDLE';
      return;
    }

    const spec = getClipSpecById(clipId);
    if (!spec) return;
    this.previewClipSpec = spec;
    this.previewTime = 0;
    this.previewPaused = false;
    this.animRuntime = createAnimRuntime();
    this.animRuntime.lastState = spec.state;
    this.animRuntime.smoothMoveFwd = spec.moveFwd;
    this.animRuntime.smoothMoveLeft = spec.moveLeft;
    this.animRuntime.smoothSpeed = spec.speed;
    resetPlayerJointsToRest(this.playerRig.joints);
    this.state = spec.state;
  }

  public setPreviewPaused(paused: boolean): void {
    this.previewPaused = paused;
  }

  public async exportGlb(clipId?: AnimClipId): Promise<{ clipCount: number; filename: string }> {
    return exportCharacterGlb(
      this.textures,
      this.settings.muscle,
      this.settings.fat,
      clipId ? [clipId] : undefined
    );
  }

  public exportJson(clipId?: AnimClipId): { clipCount: number; filename: string } {
    return exportLocomotionJson(
      this.textures,
      this.settings.muscle,
      this.settings.fat,
      clipId ? [clipId] : undefined
    );
  }

  public centerCameraBehindPlayer(): void {
    this.camYaw = this.currentRotation;
    this.camPitch = 0.22;
  }

  private getFloorHeightUnderPlayer(
    x: number,
    z: number,
    currentY: number,
    stepAllowance = this.grounded ? STEP_UP_MAX_GROUNDED : STEP_UP_MAX_AIR
  ): { y: number; surface: SurfaceType } {
    return this.physics.getFloorHeightUnder(x, z, currentY, stepAllowance);
  }

  private sampleSurfaceAtFoot = (x: number, z: number, refY: number): number => {
    return this.physics.sampleSurfaceAtFoot(x, z, refY);
  };

  private hasOverheadClearance(x: number, y: number, z: number, targetHeight: number): boolean {
    return this.physics.hasOverheadClearance(x, y, z, targetHeight);
  }

  private canEnterCombatMode(): boolean {
    return (
      this.grounded &&
      !this.jumpLaunchPending &&
      !this.activeLadder &&
      this.climbTimer <= 0 &&
      !this.ragdollEngine.playerState.active &&
      this.wallSlamTimer <= 0 &&
      this.landHardTimer <= 0 &&
      this.doorBargeTimer <= 0 &&
      !this.wasted
    );
  }

  private cancelCombatState(): void {
    this.attackModeActive = false;
    this.punchTimer = 0;
    this.punchQueued = false;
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

  private sampleDummyBodyParts(dummy: FightingDummy, out: HitBodyPartPoints): void {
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

  private findCombatTarget(): void {
    if (!this.world?.dummies?.length) {
      this.lockedTargetDummy = null;
      this.combatTargetLower = false;
      return;
    }

    // Camera-aligned aim ray forward vector
    this.combatCamFwdTmp.subVectors(this.camCurrentLook, this.camCurrentPos);
    if (this.combatCamFwdTmp.lengthSq() < 1e-6) {
      const cosP = Math.cos(this.camPitch);
      this.combatCamFwdTmp.set(
        Math.sin(this.camYaw) * cosP,
        -Math.sin(this.camPitch),
        Math.cos(this.camYaw) * cosP
      );
    }
    this.combatCamFwdTmp.normalize();

    const fwdX = Math.sin(this.currentRotation);
    const fwdZ = Math.cos(this.currentRotation);

    let bestDummy: FightingDummy | null = null;
    let bestPart: HitBodyPart = 'HEAD';
    let bestScore = Infinity;
    let bestX = 0;
    let bestY = 0;
    let bestZ = 0;
    const bestParts = createHitBodyPartPoints();

    for (const dummy of this.world.dummies) {
      if (dummy.health <= 0) continue;
      if (dummy.baseY > this.pos.y + 2.0 || dummy.baseY + dummy.height < this.pos.y - 0.55) {
        continue;
      }

      const dx = dummy.x - this.pos.x;
      const dz = dummy.z - this.pos.z;
      const dist = Math.hypot(dx, dz);
      if (dist > 3.05) continue;

      this.sampleDummyBodyParts(dummy, this.combatPartsTmp);

      const playerDot = dist > 1e-4 ? (dx * fwdX + dz * fwdZ) / dist : 1;
      const stickyDummyBonus = dummy === this.lockedTargetDummy ? 0.10 : 0;

      // Evaluate all 7 body parts against the camera-aligned soft-lock cone
      for (const part of HIT_BODY_PARTS) {
        const pt = this.combatPartsTmp[part];
        this.combatCandDirTmp.subVectors(pt, this.camCurrentPos).normalize();
        const camDot = this.combatCandDirTmp.dot(this.combatCamFwdTmp);

        const inCamCone = camDot >= 0.72;
        const closeFallback = dist <= 1.35 && playerDot >= 0.48 && camDot >= 0.45;
        if (!inCamCone && !closeFallback) continue;

        let partBias = 0;
        if (this.crouching) {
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
        (this.punchType === 'LEFT_BODY_HOOK' ||
          this.punchType === 'RIGHT_BODY_HOOK' ||
          this.punchType === 'LEFT_SHOVEL_HOOK' ||
          this.punchType === 'RIGHT_BODY_CROSS') &&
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
        bestParts.HEAD.y - bestDummy.baseY < 1.44 || bestParts.HEAD.y < this.pos.y + 1.34;
    } else {
      this.lockedTargetDummy = null;
      this.combatTargetLower = false;
    }
  }

  private isDoorInElbowRange(): boolean {
    const fwdX = Math.sin(this.currentRotation);
    const fwdZ = Math.cos(this.currentRotation);
    const heightMin = this.pos.y + 0.35;
    const heightMax = this.pos.y + (this.crouching ? 1.25 : 1.82);

    const probeX = this.pos.x + fwdX * 0.56;
    const probeZ = this.pos.z + fwdZ * 0.56;
    for (const door of this.world.doors) {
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
    if (edgeGap > 1.38) {
      // Closing from outer range only permits long-reach straight/overhand gap closers
      return (
        strike === 'JAB' ||
        strike === 'RIGHT_CROSS' ||
        strike === 'RIGHT_BODY_CROSS' ||
        strike === 'LEFT_OVERHAND' ||
        strike === 'RIGHT_OVERHAND'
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

  private getActiveCombatEdgeGap(): number {
    if (this.lockedTargetDummy) {
      const dist = Math.hypot(
        this.lockedTargetDummy.x - this.pos.x,
        this.lockedTargetDummy.z - this.pos.z
      );
      return Math.max(0, dist - this.lockedTargetDummy.radius - PLAYER_RADIUS);
    }
    if (this.isDoorInElbowRange()) {
      return 0.20;
    }
    // Open-air shadowboxing defaults to mid-boxing range (keeps close-only elbows out)
    return 0.66;
  }

  private selectNextStrike(isComboChain: boolean): PunchStrikeType {
    this.findCombatTarget();
    const edgeGap = this.getActiveCombatEdgeGap();
    const upClose = edgeGap <= 0.44;
    if (!isComboChain || this.punchComboWindowTimer <= 0) {
      this.punchComboStep = 0;
    }

    const fallbackOrder: PunchStrikeType[] =
      edgeGap <= 0.44
        ? [
            'RIGHT_UPPERCUT',
            'LEFT_SHOVEL_HOOK',
            'RIGHT_ELBOW',
            'LEFT_BODY_HOOK',
            'LEFT_UPPERCUT',
            'LEFT_ELBOW',
            'RIGHT_BODY_HOOK',
            'RIGHT_HOOK',
            'LEFT_HOOK',
          ]
        : edgeGap <= 0.80
        ? [
            'RIGHT_HOOK',
            'LEFT_HOOK',
            'LEFT_SHOVEL_HOOK',
            'RIGHT_BODY_CROSS',
            'RIGHT_BODY_HOOK',
            'LEFT_BODY_HOOK',
            'RIGHT_CROSS',
            'JAB',
            'RIGHT_UPPERCUT',
            'LEFT_UPPERCUT',
            'RIGHT_OVERHAND',
            'LEFT_OVERHAND',
          ]
        : [
            'JAB',
            'RIGHT_CROSS',
            'RIGHT_BODY_CROSS',
            'RIGHT_OVERHAND',
            'LEFT_OVERHAND',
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

    // Lowered / staggered / floored targets invite rising Uppercuts, Shovel Hooks & Hooks
    if (this.combatTargetLower && this.lockedTargetDummy) {
      const uppercutPattern: PunchStrikeType[] = [
        'RIGHT_UPPERCUT',
        'LEFT_SHOVEL_HOOK',
        'LEFT_UPPERCUT',
        'RIGHT_HOOK',
        'RIGHT_OVERHAND',
        'JAB',
      ];
      return resolveValid(uppercutPattern, this.punchComboStep, true);
    }

    // Directional WASD boxing intent inside guard (W = linear pressure, A = lead angles, D = rear power, S = inside pocket)
    if (this.hasActiveMoveInput) {
      if (this.lastMoveLeft > 0.45) {
        const leadAngles: PunchStrikeType[] = [
          'LEFT_HOOK',
          'LEFT_SHOVEL_HOOK',
          'LEFT_BODY_HOOK',
          'LEFT_UPPERCUT',
          'LEFT_ELBOW',
          'JAB',
        ];
        const idx = (this.punchOpenerCycle + this.punchComboStep) % leadAngles.length;
        this.punchOpenerCycle = (this.punchOpenerCycle + 1) % leadAngles.length;
        return resolveValid(leadAngles, idx, true);
      }
      if (this.lastMoveLeft < -0.45) {
        const rearAngles: PunchStrikeType[] = [
          'RIGHT_HOOK',
          'RIGHT_BODY_CROSS',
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
      if (this.lastMoveFwd < -0.45) {
        const insideCounters: PunchStrikeType[] = [
          'RIGHT_UPPERCUT',
          'LEFT_SHOVEL_HOOK',
          'LEFT_UPPERCUT',
          'RIGHT_ELBOW',
          'LEFT_ELBOW',
          'RIGHT_BODY_HOOK',
        ];
        return resolveValid(insideCounters, this.punchComboStep, true);
      }
      if (this.lastMoveFwd > 0.45) {
        const linearPressure: PunchStrikeType[] = [
          'JAB',
          'RIGHT_CROSS',
          'LEFT_SHOVEL_HOOK',
          'RIGHT_BODY_CROSS',
          'LEFT_HOOK',
          'RIGHT_OVERHAND',
        ];
        return resolveValid(linearPressure, this.punchComboStep, true);
      }
    }

    if (upClose) {
      // Close-range pocket: inside shovel/body hooks, rising uppercuts & sharp elbows
      const elbowPattern: PunchStrikeType[] = [
        'LEFT_SHOVEL_HOOK',
        'RIGHT_UPPERCUT',
        'LEFT_HOOK',
        'RIGHT_ELBOW',
        'LEFT_UPPERCUT',
        'RIGHT_BODY_HOOK',
        'LEFT_ELBOW',
      ];
      return resolveValid(elbowPattern, this.punchComboStep, true);
    }

    // Outer gap-closing range: crisp stepping Jab, Straight Cross, Body Cross, or Overhands
    if (edgeGap >= 0.78 && this.punchComboStep === 0) {
      const gapClosers: PunchStrikeType[] = [
        'JAB',
        'RIGHT_CROSS',
        'RIGHT_BODY_CROSS',
        'RIGHT_OVERHAND',
        'LEFT_OVERHAND',
      ];
      const idx = this.punchOpenerCycle;
      this.punchOpenerCycle = (this.punchOpenerCycle + 1) % gapClosers.length;
      this.punchComboStep = 1;
      return resolveValid(gapClosers, idx, false);
    }

    // Mid/boxing range: orthodox combination mixing straight shots, body rips, shovel hooks, hooks & uppercuts
    if (this.punchComboStep === 0) {
      const openerRotation: PunchStrikeType[] = [
        'JAB',
        'RIGHT_CROSS',
        'RIGHT_BODY_CROSS',
        'LEFT_SHOVEL_HOOK',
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
      'RIGHT_BODY_CROSS',
      'LEFT_HOOK',
      'RIGHT_BODY_HOOK',
      'LEFT_UPPERCUT',
      'RIGHT_OVERHAND',
      'LEFT_BODY_HOOK',
      'RIGHT_HOOK',
      'JAB',
      'RIGHT_UPPERCUT',
      'LEFT_OVERHAND',
    ];
    return resolveValid(comboChain, this.punchComboStep, true);
  }

  private startPunch(type: PunchStrikeType): void {
    if (!this.canEnterCombatMode()) return;
    if (!this.settings.infiniteStamina && (this.exhaustedTimer > 0 || this.stamina <= 0.1)) return;
    if (!this.lockedTargetDummy) {
      this.findCombatTarget();
    }

    // Pause stamina regeneration during strike; actual stamina drain matches damage landed 1:1
    if (!this.settings.infiniteStamina) {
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
        : type === 'RIGHT_BODY_HOOK'
        ? 0.38
        : type === 'LEFT_UPPERCUT'
        ? 0.37
        : type === 'RIGHT_UPPERCUT'
        ? 0.39
        : type === 'LEFT_HOOK'
        ? 0.38
        : type === 'RIGHT_HOOK'
        ? 0.40
        : type === 'LEFT_OVERHAND'
        ? 0.44
        : 0.46; // RIGHT_OVERHAND
    this.punchTimer = this.punchDuration;
    this.punchQueued = false;
    this.punchHitApplied = false;
    this.punchHitStopTimer = 0;
    this.punchComboWindowTimer = 0.90;
    this.idleQuirkTimer = 0;
    this.attackModeActive = true;
    this.combatStrikeId++;

    if (this.lockedTargetDummy) {
      if (
        (type === 'LEFT_BODY_HOOK' ||
          type === 'RIGHT_BODY_HOOK' ||
          type === 'LEFT_SHOVEL_HOOK' ||
          type === 'RIGHT_BODY_CROSS') &&
        (this.lockedTargetPart === 'HEAD' || this.lockedTargetPart === 'CHEST')
      ) {
        this.lockedTargetWorld.copy(this.lockedTargetParts.STOMACH);
      } else {
        this.lockedTargetWorld.copy(this.lockedTargetParts[this.lockedTargetPart]);
      }
    }

    // Slight soft-lock orientation toward the active target (or camera forward if none)
    if (this.lockedTargetDummy) {
      const toTargetYaw = Math.atan2(
        this.lockedTargetDummy.x - this.pos.x,
        this.lockedTargetDummy.z - this.pos.z
      );
      const yawDiff = shortestAngleDiff(this.currentRotation, toTargetYaw);
      this.currentRotation = normalizeAngle(this.currentRotation + yawDiff * 0.78);
    } else {
      const yawDiff = shortestAngleDiff(this.currentRotation, this.camYaw);
      this.currentRotation = normalizeAngle(this.currentRotation + yawDiff * 0.65);
    }

    const fwdX = Math.sin(this.currentRotation);
    const fwdZ = Math.cos(this.currentRotation);
    const crouchScale = this.crouching ? 0.52 : 1.0;

    const baseLunge =
      type === 'RIGHT_OVERHAND' || type === 'LEFT_OVERHAND'
        ? 2.45
        : type === 'RIGHT_CROSS' || type === 'RIGHT_BODY_CROSS'
        ? 2.05
        : type === 'RIGHT_UPPERCUT' || type === 'LEFT_UPPERCUT'
        ? 1.85
        : type === 'RIGHT_HOOK' ||
          type === 'LEFT_HOOK' ||
          type === 'RIGHT_BODY_HOOK' ||
          type === 'LEFT_BODY_HOOK' ||
          type === 'LEFT_SHOVEL_HOOK'
        ? 1.75
        : type === 'JAB'
        ? 1.55
        : 1.25;

    let lungeSpd = baseLunge;
    if (this.lockedTargetDummy) {
      const dist = Math.hypot(
        this.lockedTargetDummy.x - this.pos.x,
        this.lockedTargetDummy.z - this.pos.z
      );
      const surfaceGap = Math.max(0, dist - this.lockedTargetDummy.radius);
      const idealPocket =
        type === 'RIGHT_ELBOW' ||
        type === 'LEFT_ELBOW' ||
        type === 'RIGHT_UPPERCUT' ||
        type === 'LEFT_UPPERCUT' ||
        type === 'RIGHT_BODY_HOOK' ||
        type === 'LEFT_BODY_HOOK' ||
        type === 'LEFT_SHOVEL_HOOK'
          ? 0.44
          : type === 'RIGHT_HOOK' ||
            type === 'LEFT_HOOK' ||
            type === 'LEFT_OVERHAND' ||
            type === 'RIGHT_OVERHAND'
          ? 0.56
          : 0.62;
      const gapDelta = Math.max(0, surfaceGap - idealPocket);
      const targetCloseSpeed = THREE.MathUtils.clamp(gapDelta * 3.4, 0.25, 1.35);
      lungeSpd =
        surfaceGap <= idealPocket + 0.08
          ? 0.55
          : Math.min(2.75, baseLunge * 0.65 + targetCloseSpeed);
    }

    lungeSpd *= crouchScale;
    this.punchLungeVelX = fwdX * lungeSpd;
    this.punchLungeVelZ = fwdZ * lungeSpd;
  }

  private evaluatePunchImpact(): void {
    if (!this.grounded || this.punchHitApplied) return;
    this.punchHitApplied = true;

    const fwdX = Math.sin(this.currentRotation);
    const fwdZ = Math.cos(this.currentRotation);
    const leftX = Math.cos(this.currentRotation);
    const leftZ = -Math.sin(this.currentRotation);
    const muscleFactor = THREE.MathUtils.clamp(this.settings.muscle / 100, 0, 1);
    const punchHeightBottom = this.pos.y + 0.05;
    const punchHeightTop = this.pos.y + (this.crouching ? 1.25 : 1.88);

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
    const isLeftSide =
      isJab ||
      this.punchType === 'LEFT_HOOK' ||
      this.punchType === 'LEFT_BODY_HOOK' ||
      isShovelHook ||
      this.punchType === 'LEFT_OVERHAND' ||
      this.punchType === 'LEFT_UPPERCUT' ||
      this.punchType === 'LEFT_ELBOW';
    const strikeSide: 1 | -1 = isLeftSide ? 1 : -1;

    const strikeReachPad = isElbow
      ? 0.90
      : isUppercut || isBodyHook
      ? 1.12
      : isHook
      ? 1.18
      : 1.32;

    let hitSomething = false;
    let doorHit = false;
    let staminaSpent = 0;

    // Sample world coordinates of the actual striking joint (elbow or fist)
    const strikeJoint = isElbow
      ? isLeftSide
        ? this.playerRig.joints.leftElbow
        : this.playerRig.joints.rightElbow
      : isLeftSide
      ? this.playerRig.joints.leftHand
      : this.playerRig.joints.rightHand;
    strikeJoint.updateWorldMatrix(true, false);
    strikeJoint.getWorldPosition(this.combatFistWorldTmp);

    for (const dummy of this.world.dummies) {
      if (dummy.health <= 0) continue;
      if (punchHeightTop < dummy.baseY || punchHeightBottom > dummy.baseY + dummy.height) {
        continue;
      }
      const dx = dummy.x - this.pos.x;
      const dz = dummy.z - this.pos.z;
      const dist = Math.hypot(dx, dz);
      const maxReach = (this.crouching ? strikeReachPad - 0.1 : strikeReachPad) + dummy.radius;
      if (dist > maxReach) continue;

      const dot = dist > 1e-4 ? (dx * fwdX + dz * fwdZ) / dist : 1;
      const minDot = dummy === this.lockedTargetDummy ? 0.22 : 0.40;
      if (dot < minDot && dist > PLAYER_RADIUS + dummy.radius + 0.38) continue;

      // Resolve exact struck body part on this dummy from limb proximity + aim/posture bias
      this.sampleDummyBodyParts(dummy, this.combatPartsTmp);
      let hitBodyPart: HitBodyPart = 'HEAD';
      let bestPartScore = Infinity;
      for (const part of HIT_BODY_PARTS) {
        const pt = this.combatPartsTmp[part];
        let score = this.combatFistWorldTmp.distanceTo(pt);
        if (dummy === this.lockedTargetDummy && part === this.lockedTargetPart) {
          score -= 0.08;
        }
        if (this.crouching) {
          if (part === 'STOMACH' || part === 'L_LEG' || part === 'R_LEG') score -= 0.12;
          else if (part === 'HEAD') score += 0.26;
        }
        if (isBodyHook || isBodyCross) {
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
        }
      }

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
        this.punchType === 'RIGHT_OVERHAND'
          ? 3.2
          : this.punchType === 'LEFT_HOOK' ||
            this.punchType === 'LEFT_BODY_HOOK' ||
            isShovelHook ||
            this.punchType === 'LEFT_ELBOW' ||
            this.punchType === 'LEFT_OVERHAND'
          ? -3.2
          : hitBodyPart === 'L_ARM' || hitBodyPart === 'L_LEG'
          ? -1.6
          : hitBodyPart === 'R_ARM' || hitBodyPart === 'R_LEG'
          ? 1.6
          : 0;

      const impWorldY = isUppercut
        ? 5.6
        : isShovelHook
        ? 2.2
        : isOverhand
        ? -4.4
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
      const contactX = THREE.MathUtils.lerp(this.combatFistWorldTmp.x, targetPartPt.x, 0.55);
      const contactY = THREE.MathUtils.lerp(this.combatFistWorldTmp.y, targetPartPt.y, 0.55);
      const contactZ = THREE.MathUtils.lerp(this.combatFistWorldTmp.z, targetPartPt.z, 0.55);

      this.spawnFloorImpact(
        contactX,
        contactY,
        contactZ,
        isJab ? 0.45 : isOverhand ? 0.96 : isElbow || isUppercut ? 0.88 : isBodyHook || isBodyCross ? 0.80 : 0.74
      );

      // Spring-driven arm collision recoil + hit-stop + heavy camera recoil
      this.combatImpactSeq++;
      this.combatImpactSide = strikeSide;
      this.combatImpactDirWorld.set(impWorldX, impWorldY * 0.35, impWorldZ).normalize();
      this.combatImpactStrength = isJab ? 0.65 : isOverhand ? 1.55 : isUppercut || isShovelHook ? 1.35 : 1.15;

      this.punchHitStopTimer = isJab
        ? 0.018
        : isOverhand || isElbow
        ? 0.048
        : isUppercut || isBodyHook || isBodyCross
        ? 0.040
        : 0.032;

      this.camImpactVel -= isJab ? 1.1 : isOverhand ? 2.6 : isUppercut || isBodyHook || isBodyCross ? 2.2 : 1.95;
      this.camFovKick += isJab ? 0.9 : isOverhand ? 2.4 : isUppercut || isBodyHook || isBodyCross ? 1.9 : 1.6;
      this.camPunchRollVel += strikeSide * (isJab ? 0.14 : isOverhand ? 0.38 : 0.26);
      hitSomething = true;
    }

    if (!hitSomething) {
      const probeDist = isElbow ? 0.60 : 0.84;
      const fistX = this.pos.x + fwdX * probeDist;
      const fistZ = this.pos.z + fwdZ * probeDist;
      for (const door of this.world.doors) {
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
            (this.pos.x - door.hingeX) * normX + (this.pos.z - door.hingeZ) * normZ >= 0 ? 1 : -1;
          const pushAlongNorm = -sideSign;
          const leverage = Math.max(0.32, proj);
          const impulse = ((isJab ? 3.2 : 5.6) * (0.9 + muscleFactor * 0.3)) / leverage;
          door.angularVel += pushAlongNorm * impulse;
          this.spawnFloorImpact(fistX, this.pos.y + (this.crouching ? 0.85 : 1.28), fistZ, 0.45);
          this.combatImpactSeq++;
          this.combatImpactSide = strikeSide;
          this.combatImpactDirWorld.set(fwdX, 0, fwdZ);
          this.combatImpactStrength = isJab ? 0.55 : 0.95;
          this.punchHitStopTimer = 0.022;
          this.camImpactVel -= 0.95;
          this.camFovKick += 1.0;
          this.camPunchRollVel += strikeSide * 0.18;
          doorHit = true;
          break;
        }
      }
      staminaSpent = doorHit ? (isJab ? 4 : 6) : isJab ? 2.5 : isOverhand ? 5.5 : 4.0;
    }

    if (!this.settings.infiniteStamina && staminaSpent > 0) {
      this.stamina = Math.max(0, this.stamina - staminaSpent);
      this.punchStaminaDelay = 0.60;
      if (this.stamina <= 0.1) {
        this.exhaustedTimer = 2.4;
        this.sprintMeter = 0;
        this.punchQueued = false;
      }
    }
  }

  private computeDoorReachPose(): DoorReachInfo | null {
    if (
      this.climbTimer > 0 ||
      this.activeLadder ||
      this.ragdollEngine.playerState.active ||
      this.wallSlamTimer > 0 ||
      this.doorBargeTimer > 0 ||
      this.doorBargeCooldown > 0 ||
      this.attackModeActive ||
      this.punchTimer > 0 ||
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

    for (const door of this.world.doors) {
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

  private getStaminaClimbSpeedFactor(): number {
    if (this.settings.infiniteStamina || this.stamina >= 100) {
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

  private triggerWallSlam(wallNx: number, wallNz: number, impactSpeed: number): void {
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
    this.animRuntime.turnLean = 0;

    const hitStrength = THREE.MathUtils.clamp((impactSpeed - 2.6) / 3.8, 0.55, 1.15);
    const wallTouchX = this.pos.x - nx * (PLAYER_RADIUS * 0.9);
    const wallTouchZ = this.pos.z - nz * (PLAYER_RADIUS * 0.9);
    this.spawnFloorImpact(wallTouchX, this.pos.y + 0.95, wallTouchZ, hitStrength * 0.92);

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
    this.camImpactVel -= 3.2 + hitStrength * 1.8;
    this.startFallRagdoll(nx, nz, fallVelX, fallVelY, fallVelZ, true, true);
  }

  private tryFindClimbableLedge(fromAir: boolean): ClimbPlan | null {
    const fwdX = Math.sin(this.currentRotation);
    const fwdZ = Math.cos(this.currentRotation);
    const probeDist = fromAir ? PLAYER_RADIUS + 0.44 : PLAYER_RADIUS + 0.42;
    const probeX = this.pos.x + fwdX * probeDist;
    const probeZ = this.pos.z + fwdZ * probeDist;

    let best: WorldBoxCollider | null = null;
    let bestTop = -Infinity;

    for (const box of this.world.colliders) {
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

    const statSpeed = getPhysiqueModifiers(this.settings.muscle, this.settings.fat).climbSpeedMult;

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

  private startClimb(plan: ClimbPlan): void {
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

    this.animRuntime.climbMode = plan.mode;
    this.animRuntime.climbFromAir = plan.fromAir;
    this.animRuntime.climbMirror = mir;
    this.animRuntime.climbVariant = (this.climbCounter * 0.37) % 1;
    this.animRuntime.climbProgress = 0;
    this.animRuntime.climbLeftHandWorld.copy(plan.leftHandWorld);
    this.animRuntime.climbRightHandWorld.copy(plan.rightHandWorld);
    this.animRuntime.climbStartY = plan.startFloorY;
    this.animRuntime.climbLedgeTopY = plan.ledgeTopY;
    this.animRuntime.climbRelTop = plan.ledgeTopY - plan.startPos.y;
    this.animRuntime.climbTrailFootStartWorld.set(
      plan.startPos.x - tanX * leadSide * 0.105 - inX * 0.05,
      plan.startFloorY + 0.078,
      plan.startPos.z - tanZ * leadSide * 0.105 - inZ * 0.05
    );
    this.animRuntime.climbLeadFootTopWorld.set(leadTopX, plan.ledgeTopY + 0.078, leadTopZ);
    this.animRuntime.climbTrailFootEndWorld.set(trailTopX, plan.ledgeTopY + 0.078, trailTopZ);

    this.vel.set(0, 0, 0);
    this.grounded = false;
    this.crouching = false;
    this.crouchWanted = false;
  }

  private isNearAnyLadder(): boolean {
    const fwdX = Math.sin(this.currentRotation);
    const fwdZ = Math.cos(this.currentRotation);
    for (const ladder of this.world.ladders) {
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
    dirX: number,
    dirZ: number,
    fallVelX = this.vel.x,
    fallVelY = this.vel.y,
    fallVelZ = this.vel.z,
    damageAlreadyApplied = false,
    wallSlam = false
  ): void {
    this.ragdollEngine.startPlayerFall(
      this.playerRagdoll,
      this.playerRig.joints,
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

  private triggerManualRagdoll(): void {
    this.cancelCombatState();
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
    this.startFallRagdoll(dirX, dirZ, fallVx, fallVy, fallVz, false);
  }

  private applyFallDamage(impactSpeed: number, surface: SurfaceType = this.currentSurface): void {
    if (impactSpeed <= FALL_SAFE_SPEED || this.wasted) return;
    const phys = getPhysiqueModifiers(this.settings.muscle, this.settings.fat);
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
      if (document.pointerLockElement === this.renderer.domElement) {
        document.exitPointerLock?.();
      }
    }
  }

  private startAirCatchLadder(ladder: LadderVolume, latSigned: number): void {
    const downwardSpeed = Math.max(0, -this.vel.y);
    const catchStartY = THREE.MathUtils.clamp(this.pos.y, ladder.baseY + 0.02, ladder.topY - 0.26);

    const climbMult = getPhysiqueModifiers(this.settings.muscle, this.settings.fat).climbSpeedMult;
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
    this.camImpactVel -= THREE.MathUtils.clamp(
      (0.95 + downwardSpeed * 0.28) / Math.max(0.75, climbMult),
      0.95,
      4.1
    );
  }

  private tryAutoGrabLadderInAir(floorY?: number): LadderVolume | null {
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

    for (const ladder of this.world.ladders) {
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
        this.startAirCatchLadder(ladder, latSigned);
        return ladder;
      }
    }
    return null;
  }

  private tryMountLadderWithSpace(): LadderVolume | null {
    if (this.ladderCooldownTimer > 0 || this.crouching) return null;

    const fwdX = Math.sin(this.currentRotation);
    const fwdZ = Math.cos(this.currentRotation);

    for (const ladder of this.world.ladders) {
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
          this.startAirCatchLadder(ladder, latSigned);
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
    movingBackward: boolean
  ): void {
    const climbPlan = this.tryFindClimbableLedge(false);
    if (climbPlan) {
      this.startClimb(climbPlan);
      return;
    }

    const phys = getPhysiqueModifiers(this.settings.muscle, this.settings.fat);
    const statModifier = phys.jumpMult;
    if (!this.settings.infiniteStamina) {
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

  private stepPhysics(dt: number, nowSec: number): void {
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

    this.physics.stepWorld(dt);

    if (this.wasted) {
      this.wastedTimer += dt;
      if (!this.ragdollEngine.playerState.active) {
        const moveLen = Math.hypot(this.vel.x, this.vel.z);
        const dirX = moveLen > 0.15 ? this.vel.x / moveLen : Math.sin(this.currentRotation);
        const dirZ = moveLen > 0.15 ? this.vel.z / moveLen : Math.cos(this.currentRotation);
        this.startFallRagdoll(dirX, dirZ, this.vel.x, this.vel.y, this.vel.z, true);
      }
    }

    // 0. Heavy GTA-Style 11-Segment Articulated Rigid-Body Ragdoll & Floor Get-Up
    if (this.ragdollEngine.playerState.active) {
      this.cancelCombatState();
      const ragRef = {
        currentRotation: this.currentRotation,
        surface: this.currentSurface,
        grounded: this.grounded,
      };
      const ragResult = this.ragdollEngine.stepPlayerFall(
        this.playerRagdoll,
        dt,
        this.pos,
        this.vel,
        ragRef,
        this.world.dummies,
        this.wasted,
        {
          getFloorHeightUnder: (x, z, y) =>
            this.physics.getFloorHeightUnder(x, z, y, STEP_UP_MAX_AIR),
          onFallDamage: (impactSpeed, surface) => {
            this.applyFallDamage(impactSpeed, surface);
          },
          onFloorImpact: (x, floorY, z, slapScale) => {
            this.spawnFloorImpact(x, floorY, z, slapScale);
            this.camImpactVel -= slapScale * 3.2;
          },
          onRecovered: (pelvisX, floorY, pelvisZ, recoveredYaw) => {
            this.currentRotation = recoveredYaw;
            this.playerRig.applyBodyStats(this.settings.muscle, this.settings.fat);
            this.pos.set(pelvisX, floorY, pelvisZ);
            this.vel.set(0, 0, 0);
            this.grounded = true;
            this.moveBlendRatio = 0;
            if (!this.hasOverheadClearance(this.pos.x, this.pos.y, this.pos.z, STAND_HEIGHT)) {
              this.crouching = true;
              this.crouchWanted = true;
            }
            const nextState = this.crouching ? 'CROUCH_IDLE' : 'IDLE';
            this.state = nextState;
            this.playerRig.joints.root.position.copy(this.pos);
            this.playerRig.joints.root.rotation.set(0, this.currentRotation, 0);
            this.animRuntime = createAnimRuntime();
            this.animRuntime.basePelvisY = -0.002;
            this.animRuntime.transitionDuration = 0.28;
            this.animRuntime.transitionTimer = 0.28;
            this.animRuntime.lastState = nextState;
          },
        }
      );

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
        this.cancelCombatState();
        this.sprintMeter = 0;
        this.moveBlendRatio = 0;
        this.spawnFloorImpact(swHit.contactX, swHit.contactY, swHit.contactZ, swHit.strength);
        this.camImpactVel -= 2.8 + swHit.strength * 1.4;
        this.startFallRagdoll(swHit.dirX, swHit.dirZ, swHit.velX, swHit.velY, swHit.velZ, false);
        return;
      }
    }

    // 0b. Active Precision Ladder Climbing (smooth mount + climb + smooth deck step-off)
    if (this.activeLadder) {
      this.cancelCombatState();
      const ladder = this.activeLadder;
      const physClimbMult = getPhysiqueModifiers(
        this.settings.muscle,
        this.settings.fat
      ).climbSpeedMult;
      const staminaClimbFactor = this.getStaminaClimbSpeedFactor();
      const ladderClimbMult = physClimbMult * staminaClimbFactor;
      const yawDiff = shortestAngleDiff(this.currentRotation, ladder.facingYaw);
      this.currentRotation = normalizeAngle(this.currentRotation + yawDiff * Math.min(1, 12 * dt));

      if (this.ladderMountTimer > 0) {
        this.ladderSliding = false;
        const mountRate = this.ladderAirCatch
          ? physClimbMult * (0.45 + 0.55 * staminaClimbFactor)
          : ladderClimbMult;
        this.ladderMountTimer = Math.max(0, this.ladderMountTimer - dt * mountRate);
        const mountP = THREE.MathUtils.clamp(1 - this.ladderMountTimer / this.ladderMountDuration, 0, 1);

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
              const phys = getPhysiqueModifiers(this.settings.muscle, this.settings.fat);
              if (!this.settings.infiniteStamina) {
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
        const exitP = THREE.MathUtils.clamp(1 - this.ladderExitTimer / this.ladderExitDuration, 0, 1);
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

      const climbUp = this.keys.has('KeyW') || this.keys.has('ArrowUp');
      const climbDown = this.keys.has('KeyS') || this.keys.has('ArrowDown');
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
        const phys = getPhysiqueModifiers(this.settings.muscle, this.settings.fat);
        if (!this.settings.infiniteStamina) {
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
          const slideImpact = THREE.MathUtils.clamp((-this.ladderClimbSpeed - 2.6) / 4.2, 0.25, 0.72);
          this.landingImpact = Math.max(this.landingImpact, slideImpact);
          this.camImpactVel -= slideImpact * 2.2;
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
    if (this.keys.has('KeyW') || this.keys.has('ArrowUp')) inputZ += 1;
    if (this.keys.has('KeyS') || this.keys.has('ArrowDown')) inputZ -= 1;
    if (this.keys.has('KeyD') || this.keys.has('ArrowRight')) inputX += 1;
    if (this.keys.has('KeyA') || this.keys.has('ArrowLeft')) inputX -= 1;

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
      const fwdX = Math.sin(this.camYaw);
      const fwdZ = Math.cos(this.camYaw);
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
      this.cancelCombatState();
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
      this.animRuntime.turnLean = THREE.MathUtils.damp(this.animRuntime.turnLean, 0, 12, dt);
      this.jumpQueued = false;
      this.spaceMountQueued = false;
      this.state = 'WALL_SLAM';
      return;
    }

    // 2. Continuous C1-Smooth Climb / Vault / Step-Over Spline (zero start/mid/end snap)
    if (this.climbTimer > 0) {
      this.cancelCombatState();
      const prevX = this.pos.x;
      const prevY = this.pos.y;
      const prevZ = this.pos.z;

      this.climbTimer = Math.max(0, this.climbTimer - dt * this.getStaminaClimbSpeedFactor());
      const p = 1 - this.climbTimer / this.climbDuration;
      this.animRuntime.climbProgress = p;
      this.animRuntime.climbMode = this.climbMode;

      const yawDiff = shortestAngleDiff(this.currentRotation, this.climbTargetYaw);
      this.currentRotation = normalizeAngle(this.currentRotation + yawDiff * Math.min(1, 12 * dt));

      const palmPush =
        this.climbMode === 'TALL' && p > 0.58
          ? THREE.MathUtils.smoothstep((p - 0.58) / 0.22, 0, 1) * 0.11
          : this.climbMode === 'LOW'
          ? 0.06
          : 0;
      this.animRuntime.climbLeftHandWorld
        .copy(this.climbLeftHandWorld)
        .addScaledVector(this.climbInDir, palmPush);
      this.animRuntime.climbRightHandWorld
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
        const iy = this.climbStartPos.y + this.climbStartVel.y * elapsed - 0.5 * GRAVITY * 0.35 * elapsed * elapsed;
        const iz = this.climbStartPos.z + this.climbStartVel.z * elapsed;
        this.pos.x = THREE.MathUtils.lerp(this.pos.x, ix, inertiaBlend * 0.82);
        this.pos.y = THREE.MathUtils.lerp(this.pos.y, Math.max(this.climbStartPos.y - 0.05, iy), inertiaBlend * 0.72);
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
      this.cancelCombatState();
      this.jumpLaunchTimer -= dt;
      this.state = 'JUMP_LAUNCH';
      if (this.jumpLaunchTimer <= 0) {
        this.jumpLaunchPending = false;
        this.executeJumpLaunch(hasMoveInput, desiredDirX, desiredDirZ, movingBackward);
      }
      this.jumpQueued = false;
      return;
    }

    // 3b. GTA-Style Grounded Attack Mode & Boxing Punch Stepping (with Hit-Stop & Target Soft-Lock)
    if (!this.grounded || this.landHardTimer > 0 || this.doorBargeTimer > 0 || this.wasted) {
      this.cancelCombatState();
    } else {
      this.attackModeActive = this.attackModeHeld && this.canEnterCombatMode();
      if (this.attackModeActive || this.punchTimer > 0) {
        this.findCombatTarget();
      } else {
        this.lockedTargetDummy = null;
        this.combatTargetLower = false;
      }

      if (this.attackModeActive && this.punchTimer <= 0) {
        const qHeld = this.keys.has('KeyQ');
        const eHeld = this.keys.has('KeyE');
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
            : this.punchType === 'RIGHT_CROSS' || this.punchType === 'RIGHT_BODY_CROSS'
            ? 0.28
            : this.punchType === 'LEFT_SHOVEL_HOOK'
            ? 0.30
            : this.punchType === 'RIGHT_BODY_HOOK' || this.punchType === 'LEFT_BODY_HOOK'
            ? 0.31
            : this.punchType === 'RIGHT_UPPERCUT' || this.punchType === 'LEFT_UPPERCUT'
            ? 0.32
            : this.punchType === 'RIGHT_OVERHAND' || this.punchType === 'LEFT_OVERHAND'
            ? 0.37
            : 0.33;
        if (!this.punchHitApplied && p >= hitPeak) {
          this.evaluatePunchImpact();
        }

        // Preserve punch lunge momentum into impact peak, then plant crisply
        const lungeDamp = p < hitPeak ? 4.2 : 14.0;
        this.punchLungeVelX = THREE.MathUtils.damp(this.punchLungeVelX, 0, lungeDamp, combatDt);
        this.punchLungeVelZ = THREE.MathUtils.damp(this.punchLungeVelZ, 0, lungeDamp, combatDt);

        // Prevent lunging inward through locked target capsule
        if (this.lockedTargetDummy) {
          const dx = this.lockedTargetDummy.x - this.pos.x;
          const dz = this.lockedTargetDummy.z - this.pos.z;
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
          const canChainStamina = this.settings.infiniteStamina || this.exhaustedTimer <= 0;
          const shouldChain =
            this.punchQueued && this.attackModeHeld && this.canEnterCombatMode() && canChainStamina;
          this.punchQueued = false;
          if (shouldChain) {
            const nextStrike = this.selectNextStrike(true);
            this.startPunch(nextStrike);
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
      this.triggerWallSlam(wallBlockNx, wallBlockNz, preImpactSpeed);
      return;
    }

    const phys = getPhysiqueModifiers(this.settings.muscle, this.settings.fat);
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
      !this.attackModeActive &&
      this.punchTimer <= 0 &&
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

    if (isSprintingActive && hasSprintSpeed && !this.settings.infiniteStamina) {
      const tapExtra = Math.max(0, this.sprintMeter / 5.0 - 1.0);
      const drain = (31.25 + tapExtra * 16.25) * staminaDrainMult;
      this.stamina = Math.max(0, this.stamina - drain * dt);
      if (this.stamina <= 0.1) {
        this.exhaustedTimer = 2.4;
        this.sprintMeter = 0;
      }
    } else if (this.grounded && this.punchTimer <= 0 && this.punchStaminaDelay <= 0) {
      const movingFastEnoughToSlowRegen =
        hasMoveInput && !blockedAgainstWall && this.lastResolvedSpeed >= 1.25 && this.moveBlendRatio > 1.25;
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
      const mounted = this.tryMountLadderWithSpace();
      if (mounted) {
        this.jumpQueued = false;
        this.state = 'LADDER_CLIMB';
        return;
      }
    }

    if (this.jumpQueued) {
      this.jumpQueued = false;

      if (this.grounded && this.landHardTimer <= 0) {
        if (this.crouching && this.hasOverheadClearance(this.pos.x, this.pos.y, this.pos.z, STAND_HEIGHT)) {
          this.crouching = false;
          this.crouchWanted = false;
        }
        const canJumpStamina =
          this.settings.infiniteStamina ||
          this.exhaustedTimer <= 0 ||
          Boolean(this.tryFindClimbableLedge(false));
        if (!this.crouching && canJumpStamina) {
          const cycle = ((this.animRuntime.gaitPhase / (Math.PI * 2)) % 1 + 1) % 1;
          this.animRuntime.jumpLaunchFoot = (cycle + 0.367) % 1 >= 0.5 ? 1 : 0;
          this.jumpLaunchPending = true;
          this.jumpLaunchTimer = 0.095;
          return;
        }
      }
    }

    // Airborne ladder auto-grab (triggers before mid-air ledge climb when eligible)
    if (!this.grounded && this.tryAutoGrabLadderInAir()) {
      this.jumpQueued = false;
      this.state = 'LADDER_CLIMB';
      return;
    }

    // Mid-air jumped ledge catch (distinct airborne climb/vault variation)
    if (!this.grounded && hasMoveInput && this.vel.y > -5.5 && this.vel.y < 6.5) {
      const climbPlan = this.tryFindClimbableLedge(true);
      if (climbPlan && climbPlan.ledgeTopY - this.pos.y <= 1.75) {
        this.startClimb(climbPlan);
        return;
      }
    }

    // 7. Move Blend Ratio & Speed (backward input locks targetBlendRatio to 1.0 walk; head-on wall contact stops locomotion)
    const walkMod = this.keys.has('AltLeft') || this.keys.has('AltRight') || this.walkToggle;
    let targetBlendRatio = 0.0;

    if (!hasMoveInput || this.landHardTimer > 0) {
      this.moveBlendRatio = 0.0;
    } else if (blockedAgainstWall) {
      this.moveBlendRatio = THREE.MathUtils.damp(this.moveBlendRatio, 0, 24, dt);
      if (this.moveBlendRatio < 0.02) this.moveBlendRatio = 0;
    } else {
      if (this.crouching || this.exhaustedTimer > 0 || walkMod || movingBackward) {
        targetBlendRatio = 1.0;
      } else if (this.attackModeActive || this.punchTimer > 0) {
        targetBlendRatio = 1.38;
      } else if (isSprintingActive) {
        targetBlendRatio = 2.5;
      } else {
        targetBlendRatio = 1.8;
      }

      const maxStep = MOVE_BLEND_RAMP_RATE * dt * (movingBackward && this.moveBlendRatio > 1.0 ? 2.4 : 1.0);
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
      let desiredYaw = this.camYaw;
      if ((this.attackModeActive || this.punchTimer > 0) && this.lockedTargetDummy) {
        const toTargetYaw = Math.atan2(
          this.lockedTargetDummy.x - this.pos.x,
          this.lockedTargetDummy.z - this.pos.z
        );
        const p =
          this.punchTimer > 0
            ? 1 - this.punchTimer / Math.max(0.01, this.punchDuration)
            : 1;
        const lockBias = this.punchTimer > 0 && p < 0.55 ? 0.72 : 0.42;
        desiredYaw = normalizeAngle(
          this.camYaw + shortestAngleDiff(this.camYaw, toTargetYaw) * lockBias
        );
      }
      this.aimingRotation = desiredYaw;
      const angleDiff = shortestAngleDiff(this.currentRotation, this.aimingRotation);

      if (
        this.grounded &&
        !blockedAgainstWall &&
        !movingBackward &&
        !this.attackModeActive &&
        this.punchTimer <= 0 &&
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
        this.animRuntime.turnLean =
          blockedAgainstWall || this.attackModeActive || this.punchTimer > 0
            ? THREE.MathUtils.damp(this.animRuntime.turnLean, 0, 14, dt)
            : THREE.MathUtils.clamp(angleDiff * 0.65, -1, 1);
      }
    } else if (this.attackModeActive || this.punchTimer > 0) {
      // GTA-style Attack Mode with slight soft-lock onto active enemy target
      let desiredYaw = this.camYaw;
      if (this.lockedTargetDummy) {
        const toTargetYaw = Math.atan2(
          this.lockedTargetDummy.x - this.pos.x,
          this.lockedTargetDummy.z - this.pos.z
        );
        const p =
          this.punchTimer > 0
            ? 1 - this.punchTimer / Math.max(0.01, this.punchDuration)
            : 1;
        const lockBias = this.punchTimer > 0 && p < 0.55 ? 0.74 : 0.46;
        desiredYaw = normalizeAngle(
          this.camYaw + shortestAngleDiff(this.camYaw, toTargetYaw) * lockBias
        );
      }
      this.aimingRotation = desiredYaw;
      const angleDiff = shortestAngleDiff(this.currentRotation, this.aimingRotation);
      this.currentRotation = normalizeAngle(
        this.currentRotation + angleDiff * Math.min(1, 15.5 * dt)
      );
      this.animRuntime.turnLean = THREE.MathUtils.damp(this.animRuntime.turnLean, 0, 14, dt);
    } else {
      // Stationary freelook: keep body facing fixed when stopped
      this.animRuntime.turnLean = THREE.MathUtils.damp(this.animRuntime.turnLean, 0, 12, dt);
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
        punchLungeVelX: this.punchLungeVelX,
        punchLungeVelZ: this.punchLungeVelZ,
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
      this.camImpactVel -= 3.2 + barge.strength * 2.1;
      this.spawnFloorImpact(barge.contactX, barge.contactY, barge.contactZ, barge.strength * 1.1);
    }

    if (sweep.wallSlamHit) {
      this.triggerWallSlam(
        sweep.wallSlamHit.nx,
        sweep.wallSlamHit.nz,
        sweep.wallSlamHit.inwardSpeed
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
        this.applyFallDamage(Math.abs(prevVelY), floor.surface);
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
          this.startFallRagdoll(dirX, dirZ, fallVelX, fallVelY, fallVelZ, true);
          this.ragdollEngine.playerState.onGround = true;
          this.ragdollEngine.playerState.impactSpeed = impactSpeed;
          this.ragdollEngine.playerState.recoverDuration = RAGDOLL_RECOVER_DURATION;
          this.grounded = true;
          const slamScale = THREE.MathUtils.clamp((impactSpeed - 5.0) / 7.5, 0.72, 1.35);
          this.spawnFloorImpact(this.pos.x, floor.y, this.pos.z, slamScale);
          this.camImpactVel -= THREE.MathUtils.clamp(impactSpeed * 0.34, 3.0, 5.2);
          this.jumpQueued = false;
          return;
        }

        if (prevVelY < -3.6) {
          this.camImpactVel -= impact * 3.4;
        }
        if (prevVelY < -6.8) {
          this.spawnFloorImpact(this.pos.x, floor.y, this.pos.z, impact * 0.8);
          this.landHardDuration = THREE.MathUtils.clamp(0.38 + (-prevVelY - 6.8) * 0.04, 0.38, 0.54);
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
      this.cancelCombatState();
      this.airborneTime += dt;
      if (this.tryAutoGrabLadderInAir(floor.y)) {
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
    if (!isSprintingActive && !this.lookBehind && !this.attackModeActive && this.punchTimer <= 0) {
      const angle = shortestAngleDiff(this.currentRotation, this.camYaw);
      const absA = Math.abs(angle);
      if (absA > THREE.MathUtils.degToRad(30) && absA < THREE.MathUtils.degToRad(150)) {
        targetHeadLook = angle;
      }
    }
    this.animRuntime.headLookYaw = THREE.MathUtils.damp(
      this.animRuntime.headLookYaw,
      targetHeadLook,
      8,
      dt
    );

    // 13. Determine Movement State + Minimalistic PlayIdleAnimations (no FALL on small step-offs, no walk/run when speed is ~0)
    const displacedHorizSpeed = Math.hypot(this.pos.x - preStepX, this.pos.z - preStepZ) / Math.max(0.004, dt);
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
      this.startFallRagdoll(dirX, dirZ, this.vel.x, this.vel.y, this.vel.z, false);
      return;
    }

    const showAirAnim =
      !this.grounded &&
      (this.jumpedIntoAir ||
        this.airborneTime > 0.2 ||
        (this.pos.y - dropFloor.y > 0.56 && this.vel.y < -1.8));

    const isStationary =
      effectiveSpeed < 0.08 || (effectiveSpeed < 0.22 && (!hasMoveInput || blockedAgainstWall || wallContact || this.moveBlendRatio > 0.35));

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
      } else if (!hasMoveInput && !this.attackModeActive && this.punchTimer <= 0 && this.idleQuirkTimer > 0) {
        this.idleQuirkTimer = Math.max(0, this.idleQuirkTimer - dt);
        this.state = 'IDLE_QUIRK';
      } else if (!hasMoveInput && !this.attackModeActive && this.punchTimer <= 0) {
        const untouched = nowSec - this.lastInputTime;
        if (untouched > this.nextQuirkAt) {
          this.animRuntime.idleQuirkType = (this.animRuntime.idleQuirkType + 1) % 2;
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

  private updateCamera(dt: number, nowSec: number): void {
    if (
      this.settings.autoCenterCamera &&
      !this.hasActiveMoveInput &&
      !this.lookBehind &&
      !this.attackModeHeld &&
      this.punchTimer <= 0 &&
      this.climbTimer <= 0 &&
      !this.ragdollEngine.playerState.active &&
      !this.activeLadder &&
      nowSec - this.lastMouseMoveTime > 0.95 &&
      Math.hypot(this.vel.x, this.vel.z) > 1.2
    ) {
      const diff = shortestAngleDiff(this.camYaw, this.currentRotation);
      if (Math.abs(diff) < 2.45) {
        this.camYaw = normalizeAngle(this.camYaw + diff * Math.min(1, 1.45 * dt));
      }
    }

    const effectiveYaw = this.lookBehind ? normalizeAngle(this.camYaw + Math.PI) : this.camYaw;

    const targetHeight = this.ragdollEngine.playerState.onGround ? 0.70 : this.crouching ? 0.98 : 1.68;
    this.camHeightOffset = THREE.MathUtils.damp(this.camHeightOffset, targetHeight, 12, dt);

    const camImpactAcc = -165 * this.camImpactY - 15.5 * this.camImpactVel;
    this.camImpactVel += camImpactAcc * dt;
    this.camImpactY = THREE.MathUtils.clamp(this.camImpactY + this.camImpactVel * dt, -0.34, 0.08);
    if (Math.abs(this.camImpactY) < 0.001 && Math.abs(this.camImpactVel) < 0.01) {
      this.camImpactY = 0;
      this.camImpactVel = 0;
    }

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

    const dist =
      this.attackModeActive && !this.lookBehind
        ? Math.max(1.25, this.settings.cameraDistance * 0.85)
        : this.settings.cameraDistance;
    const pitch = this.camPitch;

    _camForward.set(Math.sin(effectiveYaw), 0, Math.cos(effectiveYaw));
    _camRight.set(-_camForward.z, 0, _camForward.x);

    const baseAnchorY = this.pos.y + this.visualStepOffsetY + this.camHeightOffset + this.camImpactY;
    const shoulderWeight = this.ragdollEngine.playerState.onGround ? 0.35 : 1.0;
    const desiredRightOffset = THREE.MathUtils.clamp(0.48 + dist * 0.12, 0.58, 1.02) * shoulderWeight;

    // Prevent right-shoulder offset from clipping through a wall right next to the player
    let safeRightOffset = desiredRightOffset;
    const shoulderSteps = 4;
    for (let i = 1; i <= shoulderSteps; i++) {
      const f = i / shoulderSteps;
      const sx = this.pos.x + _camRight.x * desiredRightOffset * f;
      const sy = baseAnchorY;
      const sz = this.pos.z + _camRight.z * desiredRightOffset * f;
      if (this.physics.isPointBlockedByCollider(sx, sy, sz, 0.18)) {
        safeRightOffset = desiredRightOffset * Math.max(0, (i - 1) / shoulderSteps);
        break;
      }
    }
    this.camRightOffset = THREE.MathUtils.damp(this.camRightOffset, safeRightOffset, 18, dt);

    const horizDist = Math.cos(pitch) * dist;
    const vertDist = Math.sin(pitch) * dist;

    _camTarget.set(
      this.pos.x + _camRight.x * (this.camRightOffset * 0.86),
      baseAnchorY,
      this.pos.z + _camRight.z * (this.camRightOffset * 0.86)
    );

    _camDesired.set(
      this.pos.x + _camRight.x * this.camRightOffset - _camForward.x * horizDist,
      baseAnchorY + vertDist,
      this.pos.z + _camRight.z * this.camRightOffset - _camForward.z * horizDist
    );

    const steps = 8;
    let safeFrac = 1.0;
    for (let i = 1; i <= steps; i++) {
      const f = i / steps;
      const sx = THREE.MathUtils.lerp(_camTarget.x, _camDesired.x, f);
      const sy = THREE.MathUtils.lerp(_camTarget.y, _camDesired.y, f);
      const sz = THREE.MathUtils.lerp(_camTarget.z, _camDesired.z, f);
      const blocked = sy < 0.18 || this.physics.isPointBlockedByCollider(sx, sy, sz, 0.18);
      if (blocked) {
        safeFrac = Math.max(0.16, (i - 1) / steps);
        break;
      }
    }

    _camDesired.lerpVectors(_camTarget, _camDesired, safeFrac);

    const camSmooth = this.lookBehind ? 28 : 16;
    this.camCurrentPos.x = THREE.MathUtils.damp(this.camCurrentPos.x, _camDesired.x, camSmooth, dt);
    this.camCurrentPos.y = THREE.MathUtils.damp(this.camCurrentPos.y, _camDesired.y, camSmooth, dt);
    this.camCurrentPos.z = THREE.MathUtils.damp(this.camCurrentPos.z, _camDesired.z, camSmooth, dt);

    this.camCurrentLook.x = THREE.MathUtils.damp(this.camCurrentLook.x, _camTarget.x, 22, dt);
    this.camCurrentLook.y = THREE.MathUtils.damp(this.camCurrentLook.y, _camTarget.y, 22, dt);
    this.camCurrentLook.z = THREE.MathUtils.damp(this.camCurrentLook.z, _camTarget.z, 22, dt);

    this.camera.position.copy(this.camCurrentPos);
    this.camera.lookAt(this.camCurrentLook);
    if (Math.abs(this.camPunchRoll) > 1e-4) {
      this.camera.rotateZ(this.camPunchRoll);
    }

    const speed = Math.hypot(this.vel.x, this.vel.z);
    const targetFov =
      (this.attackModeActive && !this.lookBehind
        ? 57
        : this.state === 'TAP_SPRINT'
        ? 68
        : speed > 4.0
        ? 65
        : 62) + this.camFovKick;
    this.camCurrentFov = THREE.MathUtils.damp(this.camCurrentFov, targetFov, 8, dt);
    if (Math.abs(this.camera.fov - this.camCurrentFov) > 0.05) {
      this.camera.fov = this.camCurrentFov;
      this.camera.updateProjectionMatrix();
    }

    this.sunLight.position.set(this.pos.x + 28, this.pos.y + 36, this.pos.z + 18);
    this.sunLight.target.position.copy(this.pos);
  }

  private afterDraw(cb: () => void): void {
    const gl = this.renderer.getContext() as WebGL2RenderingContext;
    const sync = gl.fenceSync(gl.SYNC_GPU_COMMANDS_COMPLETE, 0);
    gl.flush();
    const poll = () => {
      if (this.disposed) return;
      const status = sync && gl.getSyncParameter(sync, gl.SYNC_STATUS);
      if (status === gl.UNSIGNALED) {
        this.frameId = window.setTimeout(poll, 5);
      } else {
        if (sync) gl.deleteSync(sync);
        this.frameId = window.setTimeout(cb, 80);
      }
    };
    this.frameId = window.setTimeout(poll, 5);
  }

  private tick = (timestamp: number): void => {
    if (this.disposed) return;

    const rawDt = (timestamp - this.lastTimestamp) / 1000;
    this.lastTimestamp = timestamp;
    const dt = THREE.MathUtils.clamp(rawDt, 0.001, 0.05);
    const nowSec = timestamp / 1000;

    if (this.previewClipSpec) {
      const spec = this.previewClipSpec;
      if (!this.previewPaused) {
        this.previewTime += dt;
        if (spec.looping && spec.durationSec > 0.01) {
          this.previewTime = this.previewTime % spec.durationSec;
        } else if (this.previewTime > spec.durationSec) {
          this.previewTime = 0;
        }
      }

      this.playerRig.joints.root.position.set(this.pos.x, this.pos.y, this.pos.z);
      this.playerRig.joints.root.rotation.y = this.currentRotation;

      const floor = this.getFloorHeightUnderPlayer(
        this.pos.x,
        this.pos.z,
        this.pos.y,
        STEP_UP_MAX_GROUNDED
      );
      this.playerRig.joints.contactShadow.position.y = floor.y - this.pos.y + 0.015;
      this.playerRig.joints.contactShadow.scale.setScalar(1);
      (this.playerRig.joints.contactShadow.material as THREE.MeshBasicMaterial).opacity = 0.55;

      evaluateClipFrame(
        this.playerRig.joints,
        this.animRuntime,
        spec,
        this.previewTime,
        this.previewPaused ? 0.001 : dt,
        this.settings.muscle,
        this.settings.fat,
        this.pos.y,
        this.pos.y,
        this.sampleSurfaceAtFoot,
        this.playerRig.updateDuffelPhysics
      );

      this.updateCamera(dt, nowSec);
      this.renderer.render(this.scene, this.camera);

      this.telemetryTimer += dt;
      if (this.telemetryTimer >= 0.05) {
        this.telemetryTimer = 0;
        const deg = ((THREE.MathUtils.radToDeg(this.currentRotation) % 360) + 360) % 360;
        const phys = getPhysiqueModifiers(this.settings.muscle, this.settings.fat);
        this.onTelemetry({
          state: spec.state,
          moveBlendRatio: spec.moveBlendRatio,
          sprintMeter: spec.sprintMeter,
          speed: spec.speed,
          verticalSpeed: 0,
          moveFwd: spec.moveFwd,
          moveLeft: spec.moveLeft,
          movingBackward: spec.moveFwd < -0.15,
          previewClipId: spec.id,
          health: this.health,
          maxHealth: this.maxHealth,
          recentDamage: 0,
          wasted: false,
          stamina: this.stamina,
          maxStamina: MAX_STAMINA,
          fatStage: phys.fatStage,
          fitStage: phys.fitStage,
          buildTitle: phys.buildTitle,
          crouching: spec.state === 'CROUCH_IDLE' || spec.state === 'CROUCH_WALK',
          grounded: spec.state !== 'JUMP' && spec.state !== 'FALL',
          surface: this.currentSurface,
          altitude: this.pos.y,
          facingDeg: Math.round(deg),
          pointerLocked: this.pointerLocked,
        });
      }
    } else {
      this.stepPhysics(dt, nowSec);
      this.updateImpactFx(dt);

      const renderY =
        !this.climbTimer && !this.activeLadder && !this.ragdollEngine.playerState.active
          ? this.pos.y + this.visualStepOffsetY
          : this.pos.y;

      if (this.ragdollEngine.playerState.active) {
        // Real 19-node ActiveHumanoidRagdoll drives player bones & shadow directly in world space
        this.playerRig.updateDuffelPhysics(0, 0, 0, 0, 0, 0);
      } else {
        this.playerRig.joints.root.position.set(this.pos.x, renderY, this.pos.z);
        this.playerRig.joints.root.rotation.y = this.currentRotation;

        const floor = this.getFloorHeightUnderPlayer(
          this.pos.x,
          this.pos.z,
          this.pos.y,
          this.grounded ? STEP_UP_MAX_GROUNDED : STEP_UP_MAX_AIR
        );
        const heightAboveFloor = Math.max(0, renderY - floor.y);
        const shadowScale = THREE.MathUtils.clamp(1 - heightAboveFloor * 0.22, 0.35, 1);
        this.playerRig.joints.contactShadow.position.y = floor.y - renderY + 0.015;
        this.playerRig.joints.contactShadow.scale.setScalar(shadowScale);
        (this.playerRig.joints.contactShadow.material as THREE.MeshBasicMaterial).opacity =
          0.55 * shadowScale;

        let ladderPose: LadderPoseInfo | null = null;
        if (this.activeLadder) {
          const mountProg =
            this.ladderMountTimer > 0
              ? THREE.MathUtils.clamp(1 - this.ladderMountTimer / this.ladderMountDuration, 0, 1)
              : 1;
          ladderPose = {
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
            mountBlend:
              this.ladderMountTimer > 0 ? THREE.MathUtils.clamp(mountProg, 0, 1) : 1,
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

        const doorReachPose = this.computeDoorReachPose();

        updatePlayerAnimation(this.playerRig.joints, this.animRuntime, {
          state: this.state,
          moveBlendRatio: this.moveBlendRatio,
          sprintMeter: this.sprintMeter,
          velX: this.vel.x,
          velZ: this.vel.z,
          verticalSpeed: this.vel.y,
          yawRate: this.lastYawRate,
          muscle: this.settings.muscle,
          fat: this.settings.fat,
          dt,
          playerWorldY: renderY,
          physicsWorldY: this.pos.y,
          landingImpact: this.landingImpact,
          landingImpactSide: this.landingImpactSide,
          landHardDuration: this.landHardDuration,
          ragdollDirX: this.ragdollEngine.playerState.dirX,
          ragdollDirZ: this.ragdollEngine.playerState.dirZ,
          ragdollOnGround: this.ragdollEngine.playerState.onGround,
          ragdollAirTime: this.ragdollEngine.playerState.airTime,
          ragdollRecoverTime: this.ragdollEngine.playerState.recoverTimer,
          ragdollRecoverDuration: this.ragdollEngine.playerState.recoverDuration,
          ragdollImpactSpeed: this.ragdollEngine.playerState.impactSpeed,
          wallSlamSide: this.wallSlamSide,
          ladder: ladderPose,
          doorReach: doorReachPose,
          doorBargeProgress:
            this.doorBargeTimer > 0
              ? THREE.MathUtils.clamp(1 - this.doorBargeTimer / this.doorBargeDuration, 0, 1)
              : 0,
          doorBargeSide: this.doorBargeSide,
          doorBargeStrength: this.doorBargeStrength,
          combatGuard: this.attackModeActive,
          punchProgress:
            this.punchTimer > 0
              ? THREE.MathUtils.clamp(1 - this.punchTimer / Math.max(0.01, this.punchDuration), 0, 1)
              : 0,
          punchType: this.punchType,
          combatTargetWorld:
            (this.attackModeActive || this.punchTimer > 0) && this.lockedTargetDummy
              ? this.lockedTargetWorld
              : null,
          combatStrikeId: this.combatStrikeId,
          combatImpactSeq: this.combatImpactSeq,
          combatImpactSide: this.combatImpactSide,
          combatImpactDirWorld: this.combatImpactDirWorld,
          combatImpactStrength: this.combatImpactStrength,
          combatTargetLower: this.combatTargetLower,
          combatSlip: this.attackModeActive ? this.combatSlipDir : 0,
          sampleSurfaceHeight: this.sampleSurfaceAtFoot,
          updateDuffelPhysics: this.playerRig.updateDuffelPhysics,
        });
      }

      this.updateCamera(dt, nowSec);
      this.renderer.render(this.scene, this.camera);

      this.telemetryTimer += dt;
      if (this.telemetryTimer >= 0.05) {
        this.telemetryTimer = 0;
        const horizSpeed = this.grounded
          ? this.lastResolvedSpeed
          : Math.hypot(this.vel.x, this.vel.z);
        const deg = ((THREE.MathUtils.radToDeg(this.currentRotation) % 360) + 360) % 360;
        const phys = getPhysiqueModifiers(this.settings.muscle, this.settings.fat);
        let combatRangeLabel: string | undefined;
        if ((this.attackModeActive || this.punchTimer > 0) && this.lockedTargetDummy) {
          const gap = this.getActiveCombatEdgeGap();
          combatRangeLabel =
            gap <= 0.44
              ? `In Pocket · ${gap.toFixed(2)}m`
              : gap <= 0.98
              ? `Boxing Range · ${gap.toFixed(2)}m`
              : `Outer Range · ${gap.toFixed(2)}m`;
        }
        this.onTelemetry({
          state: this.state,
          moveBlendRatio: this.moveBlendRatio,
          sprintMeter: this.sprintMeter,
          speed: horizSpeed,
          verticalSpeed: this.vel.y,
          moveFwd: this.hasActiveMoveInput ? this.lastMoveFwd : 0,
          moveLeft: this.hasActiveMoveInput ? this.lastMoveLeft : 0,
          movingBackward: this.movingBackward,
          previewClipId: null,
          health: this.health,
          maxHealth: this.maxHealth,
          recentDamage: this.recentDamage,
          wasted: this.wasted,
          stamina: this.stamina,
          maxStamina: MAX_STAMINA,
          fatStage: phys.fatStage,
          fitStage: phys.fitStage,
          buildTitle: phys.buildTitle,
          crouching: this.crouching,
          grounded: this.grounded,
          surface: this.currentSurface,
          altitude: this.pos.y,
          facingDeg: Math.round(deg),
          pointerLocked: this.pointerLocked,
          combatGuardActive: this.attackModeActive || this.punchTimer > 0,
          combatRangeLabel,
          lastStrikeType: this.lastStrikeLandedType,
          lastHitPart: this.lastStrikeLandedPart,
          lastStrikeDamage: this.lastStrikeLandedDamage,
          combatComboCount: this.combatComboCount,
          combatComboDamage: this.combatComboDamage,
          combatSlipDir: this.attackModeActive ? this.combatSlipDir : 0,
        });
      }
    }

    if (this.isSoftwareGl) {
      this.afterDraw(() => this.tick(performance.now()));
    } else {
      this.frameId = requestAnimationFrame(this.tick);
    }
  };

  public dispose(): void {
    this.disposed = true;
    cancelAnimationFrame(this.frameId);
    clearTimeout(this.frameId);
    this.cleanupFns.forEach((fn) => fn());
    if (this.playerRagdoll) {
      this.ragdollEngine.unregisterHumanoidRagdoll(this.playerRagdoll);
    }
    this.impactFxGeos.forEach((g) => g.dispose());
    this.impactFxMats.forEach((m) => m.dispose());
    this.playerRig.dispose();
    this.world.dispose();
    this.textures.dispose();
    this.renderer.dispose();
    if (this.renderer.domElement.parentElement === this.container) {
      this.container.removeChild(this.renderer.domElement);
    }
  }
}
