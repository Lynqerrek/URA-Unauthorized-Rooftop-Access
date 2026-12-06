import React, { useEffect, useState } from 'react';
import {
  ChevronDown,
  ChevronUp,
  Keyboard,
  RotateCcw,
} from 'lucide-react';
import { getPhysiqueModifiers } from '../game/physique';
import {
  ControlScheme,
  ControllerSettings,
  HitBodyPart,
  HudTelemetry,
  MovementState,
  PunchStrikeType,
} from '../game/types';

interface HudOverlayProps {
  telemetry: HudTelemetry;
  settings: ControllerSettings;
  contextLost: boolean;
  onUpdateSettings: (next: Partial<ControllerSettings>) => void;
  onResetPlayer: () => void;
}

const STATE_LABELS: Record<MovementState, string> = {
  IDLE: 'Idle',
  IDLE_QUIRK: 'Idle Quirk',
  WALK: 'Walk',
  RUN: 'Run',
  SPRINT: 'Sprint (Hold)',
  TAP_SPRINT: 'Tap-Sprint',
  SKID_TURN: '180° Skid Pivot',
  EXHAUSTED: 'Exhausted',
  EXHAUSTED_WALK: 'Exhausted Walk',
  CROUCH_IDLE: 'Crouched',
  CROUCH_WALK: 'Crouch Sneak',
  JUMP_LAUNCH: 'Jump Launch',
  JUMP: 'Jump Glide',
  FALL: 'Airborne Fall',
  CLIMB: 'Ledge Climb',
  CLIMB_VAULT: 'Fence Vault',
  LADDER_CLIMB: 'Ladder Climb',
  LAND_HARD: 'Parkour Roll',
  WALL_SLAM: 'Wall Impact',
  RAGDOLL_FALL: 'Ragdoll',
};

const STRIKE_LABELS: Record<PunchStrikeType, string> = {
  JAB: 'Lead Jab',
  RIGHT_CROSS: 'Rear Cross',
  RIGHT_BODY_CROSS: 'Body Cross',
  LEFT_HOOK: 'Left Hook',
  RIGHT_HOOK: 'Right Hook',
  LEFT_BODY_HOOK: 'Left Body Hook',
  RIGHT_BODY_HOOK: 'Right Body Hook',
  LEFT_SHOVEL_HOOK: 'Shovel Hook',
  LEFT_UPPERCUT: 'Left Uppercut',
  RIGHT_UPPERCUT: 'Right Uppercut',
  LEFT_OVERHAND: 'Left Overhand',
  RIGHT_OVERHAND: 'Right Overhand',
  LEFT_ELBOW: 'Left Elbow',
  RIGHT_ELBOW: 'Right Elbow',
  FRONT_PUSH_KICK: 'Front Push Kick',
  ROUNDHOUSE_KICK: 'Roundhouse Kick',
  LOW_LEG_KICK: 'Low Leg Kick',
  CLINCH_KNEE: 'Clinch Knee',
};

const BODY_PART_LABELS: Record<HitBodyPart, string> = {
  HEAD: 'Head',
  CHEST: 'Chest',
  STOMACH: 'Body',
  L_ARM: 'Lead Arm',
  R_ARM: 'Rear Arm',
  L_LEG: 'Lead Leg',
  R_LEG: 'Rear Leg',
};

function getDirectionSuffix(moveFwd: number, moveLeft: number): string {
  const f = moveFwd > 0.3 ? 'Fwd' : moveFwd < -0.3 ? 'Back' : '';
  const s = moveLeft > 0.3 ? 'Left' : moveLeft < -0.3 ? 'Right' : '';
  if (f && s) return `${f}-${s}`;
  return f || s;
}

export const HudOverlay: React.FC<HudOverlayProps> = ({
  telemetry,
  settings,
  contextLost,
  onUpdateSettings,
  onResetPlayer,
}) => {
  const [dockCollapsed, setDockCollapsed] = useState(false);
  const [showKeymap, setShowKeymap] = useState(false);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.target instanceof HTMLInputElement || e.target instanceof HTMLSelectElement) return;
      if (e.code === 'KeyH') {
        setDockCollapsed((prev) => !prev);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, []);

  const sprintKeyLabel = settings.controlScheme === 'modern' ? 'Shift' : 'Space';
  const jumpKeyLabel = settings.controlScheme === 'modern' ? 'Space' : 'Shift';

  const staminaRatio = Math.max(
    0,
    Math.min(1, telemetry.stamina / Math.max(1, telemetry.maxStamina))
  );
  const staminaColor =
    telemetry.state === 'EXHAUSTED' ||
    telemetry.state === 'EXHAUSTED_WALK' ||
    staminaRatio < 0.22
      ? 'bg-amber-500'
      : 'bg-[#4ea84f]';

  const healthRatio = Math.max(0, Math.min(1, telemetry.health / Math.max(1, telemetry.maxHealth)));
  const healthBarColor =
    telemetry.health <= 25 ? 'bg-[#ef4444]' : telemetry.health <= 55 ? 'bg-[#d97706]' : 'bg-[#c93434]';

  const dirSuffix =
    telemetry.state === 'WALK' ||
    telemetry.state === 'CROUCH_WALK' ||
    telemetry.state === 'RUN' ||
    telemetry.state === 'EXHAUSTED_WALK'
      ? getDirectionSuffix(telemetry.moveFwd, telemetry.moveLeft)
      : '';

  const stateDisplayLabel =
    telemetry.state === 'RAGDOLL_FALL' && telemetry.ragdollMode === 'GET_UP'
      ? 'Ragdoll · Getting Up'
      : dirSuffix
      ? `${STATE_LABELS[telemetry.state]} · ${dirSuffix}`
      : STATE_LABELS[telemetry.state];

  const showRagdollMeter =
    !telemetry.wasted &&
    (telemetry.ragdollMode === 'GET_UP' || telemetry.ragdollMode === 'LIMP');
  const ragdollVuln = Math.max(0, Math.min(1, telemetry.ragdollVulnerability ?? 0));
  const ragdollPct = Math.round(ragdollVuln * 100);
  const ragdollBarColor =
    telemetry.ragdollMode === 'LIMP'
      ? 'bg-amber-500'
      : ragdollVuln > 0.6
      ? 'bg-red-500'
      : ragdollVuln > 0.25
      ? 'bg-amber-500'
      : 'bg-[#4ea84f]';
  const ragdollTextColor =
    telemetry.ragdollMode === 'LIMP'
      ? 'text-amber-300'
      : ragdollVuln > 0.6
      ? 'text-red-300'
      : ragdollVuln > 0.25
      ? 'text-amber-200'
      : 'text-[#86efac]';

  return (
    <div className="pointer-events-none fixed inset-0 z-10 flex flex-col justify-between p-5">
      {/* Subtle Fall-Damage Vignette Flash */}
      {(telemetry.recentDamage > 0 || telemetry.wasted) && (
        <div
          aria-hidden="true"
          className="pointer-events-none fixed inset-0 transition-opacity duration-200"
          style={{
            background:
              'radial-gradient(circle at center, transparent 52%, rgba(185, 28, 28, 0.36) 100%)',
            opacity: telemetry.wasted ? 0.95 : Math.min(0.85, 0.25 + telemetry.recentDamage / 45),
          }}
        />
      )}

      {/* Top-Left Minimal San Andreas Telemetry HUD */}
      <div className="flex items-start justify-between gap-4">
        <div className="pointer-events-auto max-w-md rounded-md border border-white/12 bg-[#14171c]/92 px-4 py-3 text-stone-100 shadow-lg">
          <div className="flex items-baseline justify-between gap-6">
            <h1 className="font-display text-lg font-semibold tracking-wide text-stone-50 whitespace-nowrap">
              San Andreas Locomotion Lab
            </h1>
            <span className="font-mono-tabular text-xs font-medium text-[#7ce07d] whitespace-nowrap">
              {stateDisplayLabel}
            </span>
          </div>

          <div className="mt-1.5 flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs text-stone-300 font-mono-tabular">
            <span>{telemetry.speed.toFixed(2)} m/s</span>
            <span aria-hidden="true" className="text-stone-500">·</span>
            <span>Blend {telemetry.moveBlendRatio.toFixed(2)}</span>
            <span aria-hidden="true" className="text-stone-500">·</span>
            <span>Alt {telemetry.altitude.toFixed(2)} m</span>
            <span aria-hidden="true" className="text-stone-500">·</span>
            <span>{telemetry.facingDeg}°</span>
          </div>

          {/* Health, Stamina & PLAYER_SPRINT_SET Meter */}
          <div className="mt-2.5 grid grid-cols-3 gap-3">
            <div>
              <div className="mb-1 flex items-center justify-between text-[11px] text-stone-300">
                <span>Health</span>
                <span className="font-mono-tabular flex items-center gap-1">
                  {telemetry.recentDamage > 0 && (
                    <span className="text-red-400">-{telemetry.recentDamage}</span>
                  )}
                  <span>
                    {Math.round(telemetry.health)}/{telemetry.maxHealth}
                  </span>
                </span>
              </div>
              <div className="h-2 w-full overflow-hidden rounded-[2px] border border-black/80 bg-black/70">
                <div
                  className={`h-full transition-transform duration-100 ${healthBarColor}`}
                  style={{
                    width: '100%',
                    transform: `scaleX(${healthRatio})`,
                    transformOrigin: 'left center',
                  }}
                />
              </div>
            </div>

            <div>
              <div className="mb-1 flex items-center justify-between text-[11px] text-stone-300">
                <span>Stamina</span>
                <span className="font-mono-tabular">
                  {settings.infiniteStamina
                    ? '∞'
                    : `${Math.round(telemetry.stamina)}/${telemetry.maxStamina}`}
                </span>
              </div>
              <div className="h-2 w-full overflow-hidden rounded-[2px] border border-black/80 bg-black/70">
                <div
                  className={`h-full transition-transform duration-75 ${staminaColor}`}
                  style={{
                    width: '100%',
                    transform: `scaleX(${settings.infiniteStamina ? 1 : staminaRatio})`,
                    transformOrigin: 'left center',
                  }}
                />
              </div>
            </div>

            <div>
              <div className="mb-1 flex items-center justify-between text-[11px] text-stone-300">
                <span>Sprint Meter</span>
                <span className="font-mono-tabular">
                  {telemetry.sprintMeter.toFixed(1)} / 10
                </span>
              </div>
              <div className="h-2 w-full overflow-hidden rounded-[2px] border border-black/80 bg-black/70">
                <div
                  className={`h-full transition-transform duration-75 ${
                    telemetry.sprintMeter > 5.0 ? 'bg-amber-400' : 'bg-stone-300'
                  }`}
                  style={{
                    width: '100%',
                    transform: `scaleX(${telemetry.sprintMeter / 10})`,
                    transformOrigin: 'left center',
                  }}
                />
              </div>
            </div>
          </div>

          {showRagdollMeter && (
            <div className="mt-2.5 border-t border-white/10 pt-2">
              <div className="mb-1 flex items-center justify-between text-[11px]">
                <span className="flex items-center gap-1.5 text-stone-200">
                  <span>Ragdoll Meter</span>
                  <span className={`text-[10px] font-medium ${ragdollTextColor}`}>
                    {telemetry.ragdollMode === 'GET_UP' ? 'Getting Up' : 'Lost Balance'}
                  </span>
                </span>
                <span className={`font-mono-tabular font-semibold ${ragdollTextColor}`}>
                  {ragdollPct}%
                </span>
              </div>
              <div className="h-2 w-full overflow-hidden rounded-[2px] border border-black/80 bg-black/70">
                <div
                  className={`h-full transition-transform duration-75 ${ragdollBarColor}`}
                  style={{
                    width: '100%',
                    transform: `scaleX(${ragdollVuln})`,
                    transformOrigin: 'left center',
                  }}
                />
              </div>
            </div>
          )}

          <div className="mt-2 flex items-center justify-between text-[11px] text-stone-400">
            <span>
              {telemetry.pointerLocked
                ? 'Mouse-Look Active · Esc to release cursor'
                : 'Click or drag canvas to look · WASD to move'}
            </span>
          </div>
        </div>

        {/* Contextual Boxing Trainer Readout (Visible while guarding or mid-combo) */}
        {(telemetry.combatGuardActive ||
          (telemetry.combatComboCount ?? 0) > 0 ||
          (telemetry.lastStrikeDamage ?? 0) > 0) && (
          <div className="pointer-events-auto min-w-[240px] max-w-xs rounded-md border border-white/12 bg-[#14171c]/92 px-3.5 py-2.5 text-stone-100 shadow-lg">
            <div className="flex items-center justify-between gap-3">
              <span className="font-display text-xs font-semibold tracking-wider text-stone-200 uppercase">
                Boxing Trainer
              </span>
              <div className="flex items-center gap-1.5">
                {telemetry.combatSlipDir === -1 && (
                  <span className="rounded bg-sky-500/20 px-1.5 py-0.5 text-[10px] font-semibold text-sky-300">
                    SLIP LEFT
                  </span>
                )}
                {telemetry.combatSlipDir === 1 && (
                  <span className="rounded bg-sky-500/20 px-1.5 py-0.5 text-[10px] font-semibold text-sky-300">
                    SLIP RIGHT
                  </span>
                )}
                <span className="font-mono-tabular rounded bg-white/8 px-1.5 py-0.5 text-[10px] font-medium text-[#7ce07d]">
                  {telemetry.combatRangeLabel ?? 'Shadowboxing'}
                </span>
              </div>
            </div>

            <div className="mt-2 flex items-baseline justify-between gap-4 text-xs">
              {telemetry.lastStrikeType && telemetry.lastHitPart && (telemetry.lastStrikeDamage ?? 0) > 0 ? (
                <div className="flex items-center gap-1.5">
                  <span className="font-medium text-stone-100">
                    {STRIKE_LABELS[telemetry.lastStrikeType]}
                  </span>
                  <span className="text-stone-500">·</span>
                  <span className="text-stone-300">
                    {BODY_PART_LABELS[telemetry.lastHitPart]}
                  </span>
                </div>
              ) : (
                <span className="text-stone-400">Guard Up · Ready</span>
              )}

              {(telemetry.lastStrikeDamage ?? 0) > 0 && (
                <span className="font-mono-tabular text-[11px] font-semibold text-amber-300">
                  {telemetry.lastStrikeDamage} DMG
                </span>
              )}
            </div>

            {(telemetry.combatComboCount ?? 0) > 0 && (
              <div className="mt-1.5 flex items-center justify-between border-t border-white/8 pt-1.5 text-[11px]">
                <span className="font-mono-tabular font-semibold text-[#9df29e]">
                  {telemetry.combatComboCount}x Combo Streak
                </span>
                <span className="font-mono-tabular text-stone-300">
                  {telemetry.combatComboDamage} Total DMG
                </span>
              </div>
            )}

            <div className="mt-1.5 text-[10px] text-stone-400">
              Q / E Slip · WASD + LMB Strikes · F Kicks &amp; Knee
            </div>
          </div>
        )}
      </div>

      {/* Wasted / Downed Overlay */}
      {telemetry.wasted && (
        <div className="pointer-events-auto mx-auto flex flex-col items-center gap-2 rounded-md border border-red-500/40 bg-[#14171c]/90 px-8 py-4 shadow-2xl">
          <span className="font-display text-3xl font-bold tracking-widest text-red-500 uppercase">
            Wasted
          </span>
          <button
            type="button"
            onClick={onResetPlayer}
            className="rounded border border-white/20 bg-white/10 px-5 py-1.5 text-xs font-medium text-stone-100 hover:bg-white/20 focus-visible:outline-2 focus-visible:outline-[#c93434]"
          >
            Respawn
          </button>
          <span className="text-[11px] text-stone-400">
            Click Respawn or press Enter / Space
          </span>
        </div>
      )}

      {/* WebGL Context Lost Banner */}
      {contextLost && (
        <div className="pointer-events-auto mx-auto rounded-md border border-amber-500/40 bg-[#14171c]/95 px-4 py-2 text-sm text-amber-200">
          Graphics context paused. Waiting for WebGL recovery.
        </div>
      )}

      {/* Collapsible Bottom Control Dock */}
      <div className="pointer-events-none flex flex-col items-center">
        {showKeymap && !dockCollapsed && (
          <div className="pointer-events-auto mb-2.5 w-full max-w-[820px] rounded-md border border-white/12 bg-[#14171c]/95 px-4 py-3 text-xs text-stone-200 shadow-xl">
            <div className="mb-2 flex items-center justify-between border-b border-white/10 pb-1.5">
              <span className="font-display text-sm font-medium tracking-wide text-stone-100">
                San Andreas Controls & Mechanics
              </span>
              <button
                type="button"
                onClick={() => setShowKeymap(false)}
                className="rounded px-2 py-0.5 text-stone-400 hover:bg-white/10 hover:text-white focus-visible:outline-2 focus-visible:outline-[#4ea84f]"
              >
                Close
              </button>
            </div>
            <div className="grid grid-cols-2 gap-x-6 gap-y-1.5 sm:grid-cols-3">
              <div>
                <span className="font-mono-tabular text-[#7ce07d]">W / A / D</span>
                <span className="text-stone-400"> · Walk / Jog / Strafe</span>
              </div>
              <div>
                <span className="font-mono-tabular text-[#7ce07d]">S / Down</span>
                <span className="text-stone-400"> · Walk Back (No Back-Run)</span>
              </div>
              <div>
                <span className="font-mono-tabular text-[#7ce07d]">Hold {sprintKeyLabel}</span>
                <span className="text-stone-400"> · Sprint (Fwd / Strafe)</span>
              </div>
              <div>
                <span className="font-mono-tabular text-[#7ce07d]">Tap {sprintKeyLabel}</span>
                <span className="text-stone-400"> · Hyper-Sprint (10.0)</span>
              </div>
              <div>
                <span className="font-mono-tabular text-[#7ce07d]">{jumpKeyLabel}</span>
                <span className="text-stone-400"> · Jump / Climb / Vault</span>
              </div>
              <div>
                <span className="font-mono-tabular text-[#7ce07d]">C + WASD</span>
                <span className="text-stone-400"> · Crouch & 8-Way Sneak</span>
              </div>
              <div>
                <span className="font-mono-tabular text-[#7ce07d]">Alt / Caps</span>
                <span className="text-stone-400"> · Walk (Foot Kinetics)</span>
              </div>
              <div>
                <span className="font-mono-tabular text-[#7ce07d]">Mouse / Scroll</span>
                <span className="text-stone-400"> · Orbit & Zoom</span>
              </div>
              <div>
                <span className="font-mono-tabular text-[#7ce07d]">Space / Air Auto</span>
                <span className="text-stone-400"> · Grab Ladder (W/S Climb · C Drop)</span>
              </div>
              <div>
                <span className="font-mono-tabular text-[#7ce07d]">Hold RMB + LMB</span>
                <span className="text-stone-400"> · Guard, Punches &amp; Combos</span>
              </div>
              <div>
                <span className="font-mono-tabular text-[#7ce07d]">F (or RMB + F)</span>
                <span className="text-stone-400"> · Kicks, Low Sweep &amp; Knee</span>
              </div>
              <div>
                <span className="font-mono-tabular text-[#7ce07d]">Q / E (Guard)</span>
                <span className="text-stone-400"> · Slip Left / Right &amp; Counter</span>
              </div>
              <div>
                <span className="font-mono-tabular text-[#7ce07d]">G</span>
                <span className="text-stone-400"> · Ragdoll / Stand Up</span>
              </div>
            </div>
          </div>
        )}

        <button
          type="button"
          onClick={() => setDockCollapsed((prev) => !prev)}
          className="pointer-events-auto flex items-center gap-1.5 rounded-t-md border border-b-0 border-white/15 bg-[#14171c]/95 px-3 py-1 text-xs font-medium text-stone-300 hover:text-white focus-visible:outline-2 focus-visible:outline-[#4ea84f] whitespace-nowrap shrink-0"
        >
          {dockCollapsed ? (
            <>
              <ChevronUp className="h-3.5 w-3.5" />
              <span>Show Controls (H)</span>
            </>
          ) : (
            <>
              <ChevronDown className="h-3.5 w-3.5" />
              <span>Hide Controls (H)</span>
            </>
          )}
        </button>

        <div
          className={`pointer-events-auto w-full max-w-[820px] rounded-md border border-white/15 bg-[#14171c]/95 px-4 py-3 text-stone-100 shadow-2xl transition-all duration-200 ${
            dockCollapsed
              ? 'pointer-events-none translate-y-6 opacity-0 h-0 overflow-hidden py-0 border-0'
              : 'translate-y-0 opacity-100'
          }`}
        >
          <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-3">
            {/* Body Stats & San Andreas Physique Stages */}
            {(() => {
              const phys = getPhysiqueModifiers(settings.muscle, settings.fat);
              return (
                <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
                  <label className="flex items-center gap-2 text-xs text-stone-300 whitespace-nowrap">
                    <span>Fit</span>
                    <input
                      type="range"
                      min={0}
                      max={100}
                      value={settings.muscle}
                      onChange={(e) => onUpdateSettings({ muscle: Number(e.target.value) })}
                      className="sa-slider w-20"
                    />
                    <span className="font-mono-tabular w-6 text-right text-stone-400">
                      {settings.muscle}
                    </span>
                    <span className="rounded bg-white/8 px-1.5 py-0.5 text-[10px] font-medium text-[#9df29e]">
                      {phys.fitStage}
                    </span>
                  </label>

                  <label className="flex items-center gap-2 text-xs text-stone-300 whitespace-nowrap">
                    <span>Fat</span>
                    <input
                      type="range"
                      min={0}
                      max={100}
                      value={settings.fat}
                      onChange={(e) => onUpdateSettings({ fat: Number(e.target.value) })}
                      className="sa-slider w-20"
                    />
                    <span className="font-mono-tabular w-6 text-right text-stone-400">
                      {settings.fat}
                    </span>
                    <span
                      className={`rounded px-1.5 py-0.5 text-[10px] font-medium ${
                        phys.debuffActive
                          ? 'bg-amber-500/20 text-amber-300'
                          : 'bg-white/8 text-stone-200'
                      }`}
                    >
                      {phys.fatStage}
                    </span>
                  </label>

                  {(phys.fitSpeedBoostActive || phys.debuffActive || phys.debuffCanceledByFit) && (
                    <span className="text-[10px] font-medium text-stone-400 whitespace-nowrap">
                      {phys.debuffActive
                        ? `Heavy Climb/Speed (${Math.round(phys.moveSpeedMult * 100)}%)`
                        : phys.debuffCanceledByFit
                        ? 'Fit Cancels Weight Debuff'
                        : `Agile Boost (+${Math.round((phys.moveSpeedMult - 1) * 100)}%)`}
                    </span>
                  )}
                </div>
              );
            })()}

            {/* Control Scheme & Utility Actions */}
            <div className="flex flex-wrap items-center gap-2">
              <div className="flex items-center gap-1 rounded bg-black/45 p-1">
                {(['modern', 'classic_sa'] as ControlScheme[]).map((scheme) => (
                  <button
                    key={scheme}
                    type="button"
                    onClick={() => onUpdateSettings({ controlScheme: scheme })}
                    className={`rounded px-2.5 py-1 text-xs font-medium transition-colors whitespace-nowrap shrink-0 focus-visible:outline-2 focus-visible:outline-[#4ea84f] ${
                      settings.controlScheme === scheme
                        ? 'bg-stone-200 text-stone-950'
                        : 'text-stone-300 hover:bg-white/10 hover:text-white'
                    }`}
                  >
                    {scheme === 'modern' ? 'Modern Keys' : 'Classic SA Keys'}
                  </button>
                ))}
              </div>

              <button
                type="button"
                onClick={() =>
                  onUpdateSettings({ infiniteStamina: !settings.infiniteStamina })
                }
                className={`rounded border px-2.5 py-1 text-xs font-medium transition-colors whitespace-nowrap shrink-0 focus-visible:outline-2 focus-visible:outline-[#4ea84f] ${
                  settings.infiniteStamina
                    ? 'border-[#4ea84f]/70 bg-[#4ea84f]/20 text-[#9df29e]'
                    : 'border-white/15 bg-white/5 text-stone-300 hover:bg-white/10'
                }`}
              >
                {settings.infiniteStamina ? 'Infinite Stamina' : 'Real Stamina'}
              </button>

              <button
                type="button"
                onClick={() =>
                  onUpdateSettings({ autoCenterCamera: !settings.autoCenterCamera })
                }
                className={`rounded border px-2.5 py-1 text-xs font-medium transition-colors whitespace-nowrap shrink-0 focus-visible:outline-2 focus-visible:outline-[#4ea84f] ${
                  settings.autoCenterCamera
                    ? 'border-white/30 bg-white/15 text-white'
                    : 'border-white/15 bg-white/5 text-stone-400 hover:bg-white/10'
                }`}
              >
                Auto-Follow Cam
              </button>

              <button
                type="button"
                onClick={() => setShowKeymap((prev) => !prev)}
                className={`flex items-center gap-1.5 rounded border px-2.5 py-1 text-xs font-medium transition-colors whitespace-nowrap shrink-0 focus-visible:outline-2 focus-visible:outline-[#4ea84f] ${
                  showKeymap
                    ? 'border-[#4ea84f]/70 bg-[#4ea84f]/20 text-[#9df29e]'
                    : 'border-white/15 bg-white/5 text-stone-200 hover:bg-white/10'
                }`}
              >
                <Keyboard className="h-3.5 w-3.5" />
                <span>Controls</span>
              </button>

              <button
                type="button"
                onClick={onResetPlayer}
                aria-label="Reset player position"
                className="flex items-center gap-1 rounded border border-white/15 bg-white/5 px-2.5 py-1 text-xs font-medium text-stone-200 hover:bg-white/10 whitespace-nowrap shrink-0 focus-visible:outline-2 focus-visible:outline-[#4ea84f]"
              >
                <RotateCcw className="h-3.5 w-3.5" />
                <span>Reset</span>
              </button>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
};
