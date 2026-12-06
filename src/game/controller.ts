import * as THREE from 'three';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';
import { CombatContext, CombatEngine } from './combat';
import {
  evaluateClipFrame,
  exportCharacterGlb,
  exportLocomotionJson,
  resetPlayerJointsToRest,
} from './locomotion/animBaker';
import { AnimClipId, AnimClipSpec, getClipSpecById } from './locomotion/spec';
import { MAX_STAMINA, MovementEngine } from './movement';
import {
  type CameraObstacleHit,
  normalizeAngle,
  PHYSICS_CONSTANTS,
  PhysicsEngine,
  shortestAngleDiff,
} from './physics';
import { getPhysiqueModifiers } from './physique';
import { AnimRuntimeState, createAnimRuntime, updatePlayerAnimation } from './playerAnims';
import { createPlayerRig, PlayerRig } from './playerModel';
import { ActiveHumanoidRagdoll, RagdollEngine } from './ragdoll';
import { createProceduralTextures, ProceduralTextureSet } from './textures';
import { ControllerSettings, HudTelemetry, MovementState, SurfaceType } from './types';
import { createSanAndreasWorld, WorldEnvironment } from './world';

const { STEP_UP_MAX_GROUNDED, STEP_UP_MAX_AIR } = PHYSICS_CONSTANTS;

const _camTarget = new THREE.Vector3();
const _camDesired = new THREE.Vector3();
const _camRight = new THREE.Vector3();
const _camForward = new THREE.Vector3();
const _camPlayerAnchor = new THREE.Vector3();
const _camShoulderEnd = new THREE.Vector3();
const _camLookTarget = new THREE.Vector3();
const _camSweepHit: CameraObstacleHit = {
  hit: false,
  t: 1,
  pointX: 0,
  pointY: 0,
  pointZ: 0,
  normalX: 0,
  normalY: 1,
  normalZ: 0,
  isGround: false,
};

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
  private combat!: CombatEngine;
  private movement!: MovementEngine;
  private playerRig!: PlayerRig;
  private animRuntime: AnimRuntimeState = createAnimRuntime();

  private settings: ControllerSettings;

  private frameId = 0;
  private disposed = false;
  private lastTimestamp = 0;
  private telemetryTimer = 0;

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

  // Camera State (CCam::Process_FollowPed_SA)
  private camYaw = -Math.PI / 2;
  private camPitch = 0.24;
  private camCurrentPos = new THREE.Vector3(14, 2.5, 0);
  private camCurrentLook = new THREE.Vector3(10, 1.35, 0);
  private camCurrentFov = 62;
  private camCurrentDist = 3.8;
  private camSafeBoomDist = 3.8;
  private camHeightOffset = 1.68;
  private camRightOffset = 0.34;
  private camImpactY = 0;
  private camImpactVel = 0;
  private lastMouseMoveTime = 0;
  private isDraggingLook = false;
  private pointerLocked = false;
  private lookBehind = false;

  private keys = new Set<string>();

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

    this.camCurrentDist = this.settings.cameraDistance;
    this.camSafeBoomDist = this.settings.cameraDistance;
    const initZoomOutT = THREE.MathUtils.clamp((this.camCurrentDist - 1.35) / (6.8 - 1.35), 0, 1);
    this.camRightOffset = 0.72 * Math.pow(1 - initZoomOutT, 1.25);

    this.initRendererAndScene();
    this.bindEvents();

    const initRightX = -Math.cos(this.camYaw);
    const initRightZ = Math.sin(this.camYaw);
    this.camCurrentPos.set(
      this.movement.pos.x -
        Math.sin(this.camYaw) * this.settings.cameraDistance +
        initRightX * this.camRightOffset,
      this.movement.pos.y + 2.42,
      this.movement.pos.z -
        Math.cos(this.camYaw) * this.settings.cameraDistance +
        initRightZ * this.camRightOffset
    );
    this.camCurrentLook.set(
      this.movement.pos.x + initRightX * (this.camRightOffset * 0.86),
      this.movement.pos.y + 1.68,
      this.movement.pos.z + initRightZ * (this.camRightOffset * 0.86)
    );

    this.lastTimestamp = performance.now();
    this.movement.lastInputTime = this.lastTimestamp / 1000;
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

    this.camera = new THREE.PerspectiveCamera(62, width / height, 0.12, 280);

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
    this.combat = new CombatEngine(this.physics);
    this.movement = new MovementEngine(this.physics, this.ragdollEngine, this.combat);

    this.playerRig = createPlayerRig(this.textures);
    this.movement.initHealth(this.settings.muscle, this.settings.fat);
    this.playerRig.applyBodyStats(this.settings.muscle, this.settings.fat);
    this.playerRig.joints.root.position.copy(this.movement.pos);
    this.playerRig.joints.root.rotation.y = this.movement.currentRotation;
    this.scene.add(this.playerRig.joints.root);

    this.playerRagdoll = this.ragdollEngine.createHumanoidRagdoll(
      this.playerRig.joints,
      this.movement.pos.x,
      this.movement.pos.z,
      this.movement.currentRotation,
      this.sampleSurfaceAtFoot,
      this.world.colliders,
      {
        startCalm: true,
        autoCalmWhenSettled: false,
        autoGetUp: true,
        syncRootToWorldZero: false,
        baseGroundSampler: (x, z) => this.physics.getBaseFloorY(x, z),
        doors: this.world.doors,
        sweepers: this.world.sweepers,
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

  private spawnFloorImpact = (
    x: number,
    floorY: number,
    z: number,
    strength: number
  ): void => {
    const s = THREE.MathUtils.clamp(strength, 0.25, 1.2);
    this.impactGroup.position.set(x, floorY + 0.015, z);
    this.impactGroup.visible = true;
    this.impactFxDuration = 0.32 + s * 0.14;
    this.impactFxTimer = this.impactFxDuration;
    this.impactFxScale = 0.55 + s * 0.55;
  };

  private addCameraImpactVel = (delta: number): void => {
    this.camImpactVel += delta;
  };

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

  private createCombatContext(): CombatContext {
    return this.movement.createCombatContext({
      camYaw: this.camYaw,
      camPitch: this.camPitch,
      camCurrentPos: this.camCurrentPos,
      camCurrentLook: this.camCurrentLook,
      muscle: this.settings.muscle,
      infiniteStamina: this.settings.infiniteStamina,
      playerRig: this.playerRig,
      qHeld: this.keys.has('KeyQ'),
      eHeld: this.keys.has('KeyE'),
      onSpawnImpactFx: this.spawnFloorImpact,
      onCameraImpactVel: this.addCameraImpactVel,
    });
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
      this.movement.lastInputTime = performance.now() / 1000;
      if (e.button === 2) {
        e.preventDefault();
        this.combat.setAttackModeHeld(true);
      } else if (e.button === 0) {
        this.combat.handlePrimaryAttackPressed(this.createCombatContext());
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
      if (e.button === 2) this.combat.setAttackModeHeld(false);
    };

    const onMouseMove = (e: MouseEvent) => {
      if (this.pointerLocked || this.isDraggingLook || this.combat.attackModeHeld) {
        const sens = 0.0028;
        this.camYaw = normalizeAngle(this.camYaw - e.movementX * sens);
        this.camPitch = THREE.MathUtils.clamp(this.camPitch + e.movementY * sens, -1.18, 1.15);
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

    const onKeyDown = (e: KeyboardEvent) => {
      if (e.target instanceof HTMLInputElement || e.target instanceof HTMLSelectElement) return;

      const wasPressed = this.keys.has(e.code);
      this.keys.add(e.code);

      if (e.code === 'Space') e.preventDefault();

      this.movement.handleKeyDown(
        e.code,
        wasPressed,
        this.keys,
        this.settings,
        performance.now() / 1000,
        this.playerRagdoll,
        this.playerRig,
        () => this.resetPlayer(),
        () => this.centerCameraBehindPlayer()
      );

      if (e.code === 'KeyF' && !wasPressed) {
        this.combat.handleKickAttackPressed(this.createCombatContext());
      }

      if (e.code === 'KeyV') {
        this.lookBehind = true;
      }
    };

    const onKeyUp = (e: KeyboardEvent) => {
      this.keys.delete(e.code);
      this.movement.handleKeyUp(e.code, this.settings);
      if (e.code === 'KeyV') {
        this.lookBehind = false;
      }
    };

    const onBlur = () => {
      this.keys.clear();
      this.lookBehind = false;
      this.isDraggingLook = false;
      this.movement.clearInputs();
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
      this.movement.updatePhysique(this.settings.muscle, this.settings.fat);
    }
  }

  public resetPlayer(): void {
    this.movement.reset(this.settings, this.playerRagdoll);
    this.camYaw = -Math.PI / 2;
    this.camPitch = 0.24;
    this.camCurrentDist = this.settings.cameraDistance;
    this.camSafeBoomDist = this.settings.cameraDistance;
    this.camImpactY = 0;
    this.camImpactVel = 0;
    this.impactFxTimer = 0;
    if (this.impactGroup) this.impactGroup.visible = false;
    resetPlayerJointsToRest(this.playerRig.joints);
    this.playerRig.applyBodyStats(this.settings.muscle, this.settings.fat);
    this.playerRig.joints.root.position.copy(this.movement.pos);
    this.playerRig.joints.root.rotation.set(0, this.movement.currentRotation, 0);
    this.animRuntime = createAnimRuntime();
    this.previewClipSpec = null;
    this.previewTime = 0;
    this.previewPaused = false;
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

  public setPreviewClip(clipId: AnimClipId | null): void {
    if (!clipId) {
      this.previewClipSpec = null;
      this.previewTime = 0;
      this.previewPaused = false;
      this.animRuntime = createAnimRuntime();
      this.movement.state = this.movement.crouching ? 'CROUCH_IDLE' : 'IDLE';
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
    this.movement.state = spec.state;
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
    this.camYaw = this.movement.currentRotation;
    this.camPitch = 0.22;
  }

  private getFloorHeightUnderPlayer(
    x: number,
    z: number,
    currentY: number,
    stepAllowance = this.movement.grounded ? STEP_UP_MAX_GROUNDED : STEP_UP_MAX_AIR
  ): { y: number; surface: SurfaceType } {
    return this.physics.getFloorHeightUnder(x, z, currentY, stepAllowance);
  }

  private sampleSurfaceAtFoot = (x: number, z: number, refY: number): number => {
    return this.physics.sampleSurfaceAtFoot(x, z, refY);
  };

  private resetAnimRuntime = (nextState: MovementState): void => {
    this.animRuntime = createAnimRuntime();
    this.animRuntime.basePelvisY = -0.002;
    this.animRuntime.transitionDuration = 0.28;
    this.animRuntime.transitionTimer = 0.28;
    this.animRuntime.lastState = nextState;
  };

  private handleWasted = (): void => {
    if (document.pointerLockElement === this.renderer.domElement) {
      document.exitPointerLock?.();
    }
  };

  private updateCamera(dt: number, nowSec: number): void {
    if (
      this.settings.autoCenterCamera &&
      !this.movement.hasActiveMoveInput &&
      !this.lookBehind &&
      !this.combat.attackModeHeld &&
      this.combat.punchTimer <= 0 &&
      this.movement.climbTimer <= 0 &&
      !this.ragdollEngine.playerState.active &&
      !this.movement.activeLadder &&
      nowSec - this.lastMouseMoveTime > 0.95 &&
      Math.hypot(this.movement.vel.x, this.movement.vel.z) > 1.2
    ) {
      const diff = shortestAngleDiff(this.camYaw, this.movement.currentRotation);
      if (Math.abs(diff) < 2.45) {
        this.camYaw = normalizeAngle(this.camYaw + diff * Math.min(1, 1.45 * dt));
      }
    }

    const effectiveYaw = this.lookBehind ? normalizeAngle(this.camYaw + Math.PI) : this.camYaw;

    const targetHeight = this.ragdollEngine.playerState.onGround
      ? 0.70
      : this.movement.state === 'LAND_HARD'
      ? 1.18
      : this.movement.crouching
      ? 0.98
      : 1.68;
    this.camHeightOffset = THREE.MathUtils.damp(this.camHeightOffset, targetHeight, 12, dt);

    const camImpactAcc = -165 * this.camImpactY - 15.5 * this.camImpactVel;
    this.camImpactVel += camImpactAcc * dt;
    this.camImpactY = THREE.MathUtils.clamp(this.camImpactY + this.camImpactVel * dt, -0.34, 0.08);
    if (Math.abs(this.camImpactY) < 0.001 && Math.abs(this.camImpactVel) < 0.01) {
      this.camImpactY = 0;
      this.camImpactVel = 0;
    }

    this.combat.updateCameraRecoil(dt);

    const targetDist =
      this.combat.attackModeActive && !this.lookBehind
        ? Math.max(1.25, this.settings.cameraDistance * 0.85)
        : this.settings.cameraDistance;
    this.camCurrentDist = THREE.MathUtils.damp(this.camCurrentDist, targetDist, 14, dt);
    const dist = this.camCurrentDist;
    const pitch = this.camPitch;

    _camForward.set(Math.sin(effectiveYaw), 0, Math.cos(effectiveYaw));
    _camRight.set(-_camForward.z, 0, _camForward.x);

    const baseAnchorY =
      this.movement.pos.y +
      this.movement.visualStepOffsetY +
      this.camHeightOffset +
      this.camImpactY;

    // Zoomed IN -> stronger right-shoulder framing; zoomed OUT -> smoothly centered behind character
    const zoomOutT = THREE.MathUtils.clamp((dist - 1.35) / (6.8 - 1.35), 0, 1);
    const shoulderMax = this.combat.attackModeActive && !this.lookBehind ? 0.80 : 0.72;
    const shoulderWeight = this.ragdollEngine.playerState.onGround ? 0.35 : 1.0;
    const desiredRightOffset = shoulderMax * Math.pow(1 - zoomOutT, 1.25) * shoulderWeight;

    // Sweep shoulder offset continuously against all walls, doors, dummies, and sweepers
    _camPlayerAnchor.set(this.movement.pos.x, baseAnchorY, this.movement.pos.z);
    _camShoulderEnd.set(
      _camPlayerAnchor.x + _camRight.x * desiredRightOffset,
      baseAnchorY,
      _camPlayerAnchor.z + _camRight.z * desiredRightOffset
    );
    let safeRightOffset = desiredRightOffset;
    if (Math.abs(desiredRightOffset) > 1e-4) {
      this.physics.sweepCameraObstacle(_camPlayerAnchor, _camShoulderEnd, 0.16, _camSweepHit);
      if (_camSweepHit.hit) {
        safeRightOffset = desiredRightOffset * Math.max(0, _camSweepHit.t - 0.04);
      }
    }
    if (safeRightOffset < this.camRightOffset) {
      this.camRightOffset = safeRightOffset;
    } else {
      this.camRightOffset = THREE.MathUtils.damp(this.camRightOffset, safeRightOffset, 14, dt);
    }

    const cosP = Math.cos(pitch);
    const boomBackX = -_camForward.x * cosP;
    const boomBackY = Math.sin(pitch);
    const boomBackZ = -_camForward.z * cosP;

    _camTarget.set(
      _camPlayerAnchor.x + _camRight.x * this.camRightOffset,
      baseAnchorY,
      _camPlayerAnchor.z + _camRight.z * this.camRightOffset
    );

    _camDesired.set(
      _camTarget.x + boomBackX * dist,
      _camTarget.y + boomBackY * dist,
      _camTarget.z + boomBackZ * dist
    );

    // Continuous sphere-swept boom collision against ALL geometry (colliders, doors, sweepers, dummies, ground)
    this.physics.sweepCameraObstacle(_camTarget, _camDesired, 0.15, _camSweepHit);
    let allowedBoomDist = dist;
    if (_camSweepHit.hit) {
      const hitDist = dist * _camSweepHit.t;
      if (_camSweepHit.isGround) {
        // When looking steeply up near the ground, keep enough radial clearance from the character
        allowedBoomDist = Math.max(Math.min(dist, 0.56), hitDist);
      } else {
        allowedBoomDist = Math.max(0.16, hitDist - 0.02);
      }
    }

    // Snap inward immediately on collision so camera never clips through swinging doors or corners;
    // ease outward smoothly when unobstructed.
    if (allowedBoomDist <= this.camSafeBoomDist) {
      this.camSafeBoomDist = allowedBoomDist;
    } else {
      this.camSafeBoomDist = THREE.MathUtils.damp(this.camSafeBoomDist, allowedBoomDist, 10, dt);
    }

    const safeDist = THREE.MathUtils.clamp(this.camSafeBoomDist, 0.14, dist);

    // Place camera strictly along the exact (effectiveYaw, pitch) boom ray so colliding with
    // doors or objects only pulls the camera closer and NEVER twists or rotates the view.
    this.camCurrentLook.copy(_camTarget);
    this.camCurrentPos.set(
      _camTarget.x + boomBackX * safeDist,
      _camTarget.y + boomBackY * safeDist,
      _camTarget.z + boomBackZ * safeDist
    );

    this.camera.position.copy(this.camCurrentPos);
    _camLookTarget.set(
      this.camCurrentPos.x - boomBackX,
      this.camCurrentPos.y - boomBackY,
      this.camCurrentPos.z - boomBackZ
    );
    this.camera.lookAt(_camLookTarget);
    if (Math.abs(this.combat.camPunchRoll) > 1e-4) {
      this.camera.rotateZ(this.combat.camPunchRoll);
    }

    const speed = Math.hypot(this.movement.vel.x, this.movement.vel.z);
    const targetFov =
      (this.combat.attackModeActive && !this.lookBehind
        ? 57
        : this.movement.state === 'TAP_SPRINT'
        ? 68
        : speed > 4.0
        ? 65
        : 62) + this.combat.camFovKick;
    this.camCurrentFov = THREE.MathUtils.damp(this.camCurrentFov, targetFov, 8, dt);
    if (Math.abs(this.camera.fov - this.camCurrentFov) > 0.05) {
      this.camera.fov = this.camCurrentFov;
      this.camera.updateProjectionMatrix();
    }

    this.sunLight.position.set(
      this.movement.pos.x + 28,
      this.movement.pos.y + 36,
      this.movement.pos.z + 18
    );
    this.sunLight.target.position.copy(this.movement.pos);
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

      this.playerRig.joints.root.position.set(
        this.movement.pos.x,
        this.movement.pos.y,
        this.movement.pos.z
      );
      this.playerRig.joints.root.rotation.y = this.movement.currentRotation;

      const floor = this.getFloorHeightUnderPlayer(
        this.movement.pos.x,
        this.movement.pos.z,
        this.movement.pos.y,
        STEP_UP_MAX_GROUNDED
      );
      this.playerRig.joints.contactShadow.position.y = floor.y - this.movement.pos.y + 0.015;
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
        this.movement.pos.y,
        this.movement.pos.y,
        this.sampleSurfaceAtFoot,
        this.playerRig.updateDuffelPhysics
      );

      this.updateCamera(dt, nowSec);
      this.renderer.render(this.scene, this.camera);

      this.telemetryTimer += dt;
      if (this.telemetryTimer >= 0.05) {
        this.telemetryTimer = 0;
        const deg =
          ((THREE.MathUtils.radToDeg(this.movement.currentRotation) % 360) + 360) % 360;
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
          health: this.movement.health,
          maxHealth: this.movement.maxHealth,
          recentDamage: 0,
          wasted: false,
          stamina: this.movement.stamina,
          maxStamina: MAX_STAMINA,
          fatStage: phys.fatStage,
          fitStage: phys.fitStage,
          buildTitle: phys.buildTitle,
          crouching: spec.state === 'CROUCH_IDLE' || spec.state === 'CROUCH_WALK',
          grounded: spec.state !== 'JUMP' && spec.state !== 'FALL',
          surface: this.movement.currentSurface,
          altitude: this.movement.pos.y,
          facingDeg: Math.round(deg),
          pointerLocked: this.pointerLocked,
          ragdollMode: null,
          ragdollVulnerability: 0,
        });
      }
    } else {
      this.movement.step(dt, nowSec, {
        keys: this.keys,
        settings: this.settings,
        camYaw: this.camYaw,
        camPitch: this.camPitch,
        camCurrentPos: this.camCurrentPos,
        camCurrentLook: this.camCurrentLook,
        lookBehind: this.lookBehind,
        playerRig: this.playerRig,
        playerRagdoll: this.playerRagdoll,
        animRuntime: this.animRuntime,
        resetAnimRuntime: this.resetAnimRuntime,
        onSpawnImpactFx: this.spawnFloorImpact,
        onCameraImpactVel: this.addCameraImpactVel,
        onWasted: this.handleWasted,
      });
      this.updateImpactFx(dt);

      const renderY = this.movement.getRenderY();

      if (this.ragdollEngine.playerState.active) {
        // Real 19-node ActiveHumanoidRagdoll drives player bones & shadow directly in world space
        this.playerRig.updateDuffelPhysics(0, 0, 0, 0, 0, 0);
      } else {
        this.playerRig.joints.root.position.set(
          this.movement.pos.x,
          renderY,
          this.movement.pos.z
        );
        this.playerRig.joints.root.rotation.y = this.movement.currentRotation;

        const floor = this.getFloorHeightUnderPlayer(
          this.movement.pos.x,
          this.movement.pos.z,
          this.movement.pos.y,
          this.movement.grounded ? STEP_UP_MAX_GROUNDED : STEP_UP_MAX_AIR
        );
        const heightAboveFloor = Math.max(0, renderY - floor.y);
        const shadowScale = THREE.MathUtils.clamp(1 - heightAboveFloor * 0.22, 0.35, 1);
        this.playerRig.joints.contactShadow.position.y = floor.y - renderY + 0.015;
        this.playerRig.joints.contactShadow.scale.setScalar(shadowScale);
        (this.playerRig.joints.contactShadow.material as THREE.MeshBasicMaterial).opacity =
          0.55 * shadowScale;

        const ladderPose = this.movement.buildLadderPoseInfo();
        const doorReachPose = this.movement.computeDoorReachPose();

        updatePlayerAnimation(this.playerRig.joints, this.animRuntime, {
          state: this.movement.state,
          moveBlendRatio: this.movement.moveBlendRatio,
          sprintMeter: this.movement.sprintMeter,
          velX: this.movement.vel.x,
          velZ: this.movement.vel.z,
          verticalSpeed: this.movement.vel.y,
          yawRate: this.movement.lastYawRate,
          muscle: this.settings.muscle,
          fat: this.settings.fat,
          dt,
          playerWorldY: renderY,
          physicsWorldY: this.movement.pos.y,
          landingImpact: this.movement.landingImpact,
          landingImpactSide: this.movement.landingImpactSide,
          landHardDuration: this.movement.landHardDuration,
          ragdollDirX: this.ragdollEngine.playerState.dirX,
          ragdollDirZ: this.ragdollEngine.playerState.dirZ,
          ragdollOnGround: this.ragdollEngine.playerState.onGround,
          ragdollAirTime: this.ragdollEngine.playerState.airTime,
          ragdollRecoverTime: this.ragdollEngine.playerState.recoverTimer,
          ragdollRecoverDuration: this.ragdollEngine.playerState.recoverDuration,
          ragdollImpactSpeed: this.ragdollEngine.playerState.impactSpeed,
          wallSlamSide: this.movement.wallSlamSide,
          ladder: ladderPose,
          doorReach: doorReachPose,
          doorBargeProgress:
            this.movement.doorBargeTimer > 0
              ? THREE.MathUtils.clamp(
                  1 - this.movement.doorBargeTimer / this.movement.doorBargeDuration,
                  0,
                  1
                )
              : 0,
          doorBargeSide: this.movement.doorBargeSide,
          doorBargeStrength: this.movement.doorBargeStrength,
          combatGuard: this.combat.attackModeActive,
          punchProgress: this.combat.getPunchProgress(),
          punchType: this.combat.punchType,
          combatTargetWorld: this.combat.getCombatTargetWorld(),
          combatStrikeId: this.combat.combatStrikeId,
          combatImpactSeq: this.combat.combatImpactSeq,
          combatImpactSide: this.combat.combatImpactSide,
          combatImpactDirWorld: this.combat.combatImpactDirWorld,
          combatImpactStrength: this.combat.combatImpactStrength,
          combatTargetLower: this.combat.combatTargetLower,
          combatSlip: this.combat.attackModeActive ? this.combat.combatSlipDir : 0,
          sampleSurfaceHeight: this.sampleSurfaceAtFoot,
          sampleKickObstacle: this.physics.sweepKickObstacle,
          updateDuffelPhysics: this.playerRig.updateDuffelPhysics,
        });
      }

      this.updateCamera(dt, nowSec);
      this.renderer.render(this.scene, this.camera);

      this.telemetryTimer += dt;
      if (this.telemetryTimer >= 0.05) {
        this.telemetryTimer = 0;
        const horizSpeed = this.movement.grounded
          ? this.movement.lastResolvedSpeed
          : Math.hypot(this.movement.vel.x, this.movement.vel.z);
        const deg =
          ((THREE.MathUtils.radToDeg(this.movement.currentRotation) % 360) + 360) % 360;
        const phys = getPhysiqueModifiers(this.settings.muscle, this.settings.fat);
        const combatRangeLabel = this.combat.getCombatRangeLabel(
          this.movement.pos,
          this.movement.currentRotation,
          this.movement.crouching
        );
        const ragMode = this.ragdollEngine.playerState.active
          ? this.playerRagdoll.mode
          : null;
        const ragVuln =
          ragMode === 'GET_UP'
            ? this.playerRagdoll.getGetUpVulnerability()
            : ragMode === 'LIMP'
            ? 1
            : 0;
        this.onTelemetry({
          state: this.movement.state,
          moveBlendRatio: this.movement.moveBlendRatio,
          sprintMeter: this.movement.sprintMeter,
          speed: horizSpeed,
          verticalSpeed: this.movement.vel.y,
          moveFwd: this.movement.hasActiveMoveInput ? this.movement.lastMoveFwd : 0,
          moveLeft: this.movement.hasActiveMoveInput ? this.movement.lastMoveLeft : 0,
          movingBackward: this.movement.movingBackward,
          previewClipId: null,
          health: this.movement.health,
          maxHealth: this.movement.maxHealth,
          recentDamage: this.movement.recentDamage,
          wasted: this.movement.wasted,
          stamina: this.movement.stamina,
          maxStamina: MAX_STAMINA,
          fatStage: phys.fatStage,
          fitStage: phys.fitStage,
          buildTitle: phys.buildTitle,
          crouching: this.movement.crouching,
          grounded: this.movement.grounded,
          surface: this.movement.currentSurface,
          altitude: this.movement.pos.y,
          facingDeg: Math.round(deg),
          pointerLocked: this.pointerLocked,
          combatGuardActive: this.combat.attackModeActive || this.combat.punchTimer > 0,
          combatRangeLabel,
          lastStrikeType: this.combat.lastStrikeLandedType,
          lastHitPart: this.combat.lastStrikeLandedPart,
          lastStrikeDamage: this.combat.lastStrikeLandedDamage,
          combatComboCount: this.combat.combatComboCount,
          combatComboDamage: this.combat.combatComboDamage,
          combatSlipDir: this.combat.attackModeActive ? this.combat.combatSlipDir : 0,
          ragdollMode: ragMode,
          ragdollVulnerability: ragVuln,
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
