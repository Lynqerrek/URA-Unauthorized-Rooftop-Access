import * as THREE from 'three';
import { PlayerJoints } from '../playerModel';
import { FightingDummy, SurfaceType, WorldBoxCollider } from '../types';
import { ActiveHumanoidRagdoll } from './activeHumanoidRagdoll';
import {
  ActiveRagdollOptions,
  GroundHeightSampler,
  LimpEntryStyle,
  normalizeAngleRad,
  PlayerRagdollState,
  PlayerRagdollStepCallbacks,
  PlayerRagdollStepResult,
  RAGDOLL_RECOVER_DURATION,
  shortestAngleDiffRad,
} from './types';

/**
 * Unified Ragdoll Engine service accessed by gameplay controllers and world entities.
 * Creates/manages ActiveHumanoidRagdoll instances and drives player fall/get-up state.
 */
export class RagdollEngine {
  private readonly instances = new Set<ActiveHumanoidRagdoll>();
  private readonly pelvisTmp = new THREE.Vector3();

  public readonly playerState: PlayerRagdollState = {
    active: false,
    onGround: false,
    airTime: 0,
    recoverTimer: 0,
    recoverDuration: RAGDOLL_RECOVER_DURATION,
    impactSpeed: 0,
    startY: 0,
    dirX: 1,
    dirZ: 0,
    damageArmed: false,
    impactDamageCooldown: 0,
    impactFxCooldown: 0,
    lastImpactFloorY: 0,
    airborneSinceImpactTime: 0,
    peakDownSpeed: 0,
  };

  public createHumanoidRagdoll(
    joints: PlayerJoints,
    spawnX: number,
    spawnZ: number,
    spawnYaw: number,
    sampleGround: GroundHeightSampler,
    colliders: WorldBoxCollider[],
    options?: ActiveRagdollOptions
  ): ActiveHumanoidRagdoll {
    const ragdoll = new ActiveHumanoidRagdoll(
      joints,
      spawnX,
      spawnZ,
      spawnYaw,
      sampleGround,
      colliders,
      options
    );
    this.instances.add(ragdoll);
    return ragdoll;
  }

  public unregisterHumanoidRagdoll(ragdoll: ActiveHumanoidRagdoll): void {
    this.instances.delete(ragdoll);
  }

  public resolveAllInterRagdollCollisions(): void {
    const list = Array.from(this.instances);
    for (let i = 0; i < list.length; i++) {
      const a = list[i];
      if (a.mode === 'CALM') continue;
      for (let j = i + 1; j < list.length; j++) {
        const b = list[j];
        if (b.mode === 'CALM') continue;
        ActiveHumanoidRagdoll.resolvePairCollisions(a, b);
      }
    }
  }

  public resetPlayerState(playerRagdoll?: ActiveHumanoidRagdoll): void {
    if (playerRagdoll) {
      playerRagdoll.reset();
      playerRagdoll.restoreProceduralRigFrame();
    }
    this.playerState.active = false;
    this.playerState.onGround = false;
    this.playerState.airTime = 0;
    this.playerState.recoverTimer = 0;
    this.playerState.recoverDuration = RAGDOLL_RECOVER_DURATION;
    this.playerState.impactSpeed = 0;
    this.playerState.startY = 0;
    this.playerState.damageArmed = false;
    this.playerState.impactDamageCooldown = 0;
    this.playerState.impactFxCooldown = 0;
    this.playerState.lastImpactFloorY = 0;
    this.playerState.airborneSinceImpactTime = 0;
    this.playerState.peakDownSpeed = 0;
  }

  public startPlayerFall(
    playerRagdoll: ActiveHumanoidRagdoll,
    joints: PlayerJoints,
    pos: THREE.Vector3,
    currentRotation: number,
    dirX: number,
    dirZ: number,
    fallVelX: number,
    fallVelY: number,
    fallVelZ: number,
    wasted: boolean,
    damageAlreadyApplied: boolean,
    wallSlam = false,
    diveTackle = false,
    style: LimpEntryStyle = 'STANDARD',
    obstacleRelTop = 1.0
  ): void {
    const len = Math.hypot(dirX, dirZ);
    const nx = len > 1e-4 ? dirX / len : Math.sin(currentRotation);
    const nz = len > 1e-4 ? dirZ / len : Math.cos(currentRotation);

    this.playerState.dirX = nx;
    this.playerState.dirZ = nz;
    this.playerState.active = true;
    this.playerState.onGround = false;
    this.playerState.airTime = 0.35;
    this.playerState.recoverTimer = 0;
    this.playerState.recoverDuration = RAGDOLL_RECOVER_DURATION;
    this.playerState.impactSpeed = 0;
    this.playerState.startY = pos.y;
    this.playerState.damageArmed = !damageAlreadyApplied;
    this.playerState.impactDamageCooldown = damageAlreadyApplied ? 0.28 : 0;
    this.playerState.impactFxCooldown = damageAlreadyApplied ? 0.16 : 0;
    this.playerState.lastImpactFloorY = pos.y;
    this.playerState.airborneSinceImpactTime = damageAlreadyApplied ? 0 : 0.35;
    this.playerState.peakDownSpeed = damageAlreadyApplied ? 0 : Math.max(0, -fallVelY);

    joints.root.position.set(pos.x, pos.y, pos.z);
    joints.root.rotation.y = currentRotation;
    playerRagdoll.enterLimpFromLiveRig(
      fallVelX,
      fallVelY,
      fallVelZ,
      nx,
      nz,
      currentRotation,
      !wasted,
      wallSlam,
      diveTackle,
      style,
      obstacleRelTop
    );
  }

  public stepPlayerFall(
    playerRagdoll: ActiveHumanoidRagdoll,
    dt: number,
    pos: THREE.Vector3,
    vel: THREE.Vector3,
    rotationRef: { currentRotation: number; surface: SurfaceType; grounded: boolean },
    dummies: FightingDummy[],
    wasted: boolean,
    callbacks: PlayerRagdollStepCallbacks
  ): PlayerRagdollStepResult {
    playerRagdoll.allowAutoGetUp = !wasted;

    for (const dummy of dummies) {
      if (dummy.health <= 0 && !dummy.getActiveRagdoll?.()) continue;
      // Active ragdoll dummies collide via true 11-segment rigid-body collisions in resolveAllInterRagdollCollisions().
      const dummyRag = dummy.getActiveRagdoll?.();
      if (dummyRag && dummyRag.mode !== 'CALM') {
        continue;
      }
      const isHumanStance = dummy.kind === 'human' && Boolean(dummy.applyExternalNudge);
      const push = playerRagdoll.resolveCylinderObstacle(
        dummy.x,
        dummy.z,
        dummy.radius,
        dummy.baseY,
        dummy.baseY + dummy.height,
        isHumanStance ? 0.5 : 0
      );
      if (push && isHumanStance && dummy.applyExternalNudge) {
        const pLen = Math.hypot(push.pushX, push.pushZ) || 1;
        const pnx = push.pushX / pLen;
        const pnz = push.pushZ / pLen;
        const spd = Math.max(0.8, push.speed);
        dummy.applyExternalNudge(
          push.pushX * 0.55,
          push.pushZ * 0.55,
          pnx * spd * 0.45,
          pnz * spd * 0.45
        );
      }
    }

    playerRagdoll.step(dt);
    playerRagdoll.getPelvisPosition(this.pelvisTmp);
    playerRagdoll.getCenterOfMassVelocity(vel);

    const ragFloor = callbacks.getFloorHeightUnder(
      this.pelvisTmp.x,
      this.pelvisTmp.z,
      this.pelvisTmp.y + 0.35
    );
    rotationRef.surface = ragFloor.surface;
    const pelClearance = this.pelvisTmp.y - ragFloor.y;
    const ragClearanceGrounded = playerRagdoll.isGrounded() && pelClearance <= 0.65;
    const ragIsAirborne = !playerRagdoll.isGrounded() && pelClearance > 0.65;

    if (this.playerState.impactDamageCooldown > 0) {
      this.playerState.impactDamageCooldown = Math.max(0, this.playerState.impactDamageCooldown - dt);
    }
    if (this.playerState.impactFxCooldown > 0) {
      this.playerState.impactFxCooldown = Math.max(0, this.playerState.impactFxCooldown - dt);
    }

    if (ragIsAirborne || vel.y < -3.5) {
      this.playerState.airborneSinceImpactTime += dt;
      this.playerState.peakDownSpeed = Math.max(this.playerState.peakDownSpeed, -vel.y);
    }

    const peakSlap = playerRagdoll.consumeImpactPeakSpeed();
    const groundedDownSpeed = ragClearanceGrounded ? this.playerState.peakDownSpeed : 0;
    const totalImpactSpeed = Math.max(peakSlap, groundedDownSpeed);

    if (totalImpactSpeed > 10.5 && this.playerState.impactDamageCooldown <= 0) {
      callbacks.onFallDamage(totalImpactSpeed, ragFloor.surface);
      this.playerState.impactDamageCooldown = 0.28;
      this.playerState.lastImpactFloorY = ragFloor.y;
      this.playerState.airborneSinceImpactTime = 0;
      this.playerState.peakDownSpeed = 0;
    }

    if (
      totalImpactSpeed > 4.2 &&
      (!this.playerState.onGround || totalImpactSpeed > 7.5) &&
      this.playerState.impactFxCooldown <= 0
    ) {
      const slapScale = THREE.MathUtils.clamp((totalImpactSpeed - 2.0) / 7.5, 0.55, 1.35);
      callbacks.onFloorImpact(this.pelvisTmp.x, ragFloor.y, this.pelvisTmp.z, slapScale);
      this.playerState.impactFxCooldown = 0.16;
    }

    if (ragClearanceGrounded) {
      this.playerState.airborneSinceImpactTime = 0;
      this.playerState.peakDownSpeed = 0;
    }

    this.playerState.onGround =
      playerRagdoll.isGrounded() &&
      (playerRagdoll.mode === 'GET_UP' || pelClearance < 0.56);
    rotationRef.grounded = this.playerState.onGround;

    // Track pelvis smoothly without jarring camera height snaps
    const targetAnchorY = Math.max(
      ragFloor.y,
      this.pelvisTmp.y - (playerRagdoll.mode === 'GET_UP' ? 0.88 : 0.28)
    );
    pos.x = this.pelvisTmp.x;
    pos.z = this.pelvisTmp.z;
    pos.y = THREE.MathUtils.damp(pos.y, targetAnchorY, 14, dt);

    if (playerRagdoll.mode === 'GET_UP') {
      const yawDiff = shortestAngleDiffRad(rotationRef.currentRotation, playerRagdoll.getCurrentYaw());
      rotationRef.currentRotation = normalizeAngleRad(
        rotationRef.currentRotation + yawDiff * Math.min(1, 10 * dt)
      );
    }

    if (!this.playerState.onGround) {
      this.playerState.airTime += dt;
    } else if (!wasted && playerRagdoll.hasFinishedRecovery()) {
      this.playerState.active = false;
      this.playerState.onGround = false;
      const recoveredYaw = normalizeAngleRad(playerRagdoll.getCurrentYaw());
      playerRagdoll.mode = 'CALM';
      playerRagdoll.restoreProceduralRigFrame(true);
      callbacks.onRecovered(this.pelvisTmp.x, ragFloor.y, this.pelvisTmp.z, recoveredYaw);
      return 'RECOVERED';
    }

    return 'ACTIVE';
  }
}
