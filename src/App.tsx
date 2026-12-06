/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import { useCallback, useEffect, useRef, useState } from 'react';
import { HudOverlay } from './components/HudOverlay';
import { SanAndreasController } from './game/controller';
import { ControllerSettings, HudTelemetry } from './game/types';

const INITIAL_SETTINGS: ControllerSettings = {
  muscle: 50,
  fat: 26,
  controlScheme: 'modern',
  infiniteStamina: false,
  autoCenterCamera: true,
  cameraDistance: 3.8,
};

const INITIAL_TELEMETRY: HudTelemetry = {
  state: 'IDLE',
  moveBlendRatio: 0,
  sprintMeter: 0,
  speed: 0,
  verticalSpeed: 0,
  moveFwd: 0,
  moveLeft: 0,
  movingBackward: false,
  previewClipId: null,
  health: 107,
  maxHealth: 107,
  recentDamage: 0,
  wasted: false,
  stamina: 200,
  maxStamina: 200,
  fatStage: 'Normal',
  fitStage: 'Fit',
  buildTitle: 'Fit',
  crouching: false,
  grounded: true,
  surface: 'asphalt',
  altitude: 0.02,
  facingDeg: 270,
  pointerLocked: false,
  combatGuardActive: false,
  combatRangeLabel: undefined,
  lastStrikeType: null,
  lastHitPart: null,
  lastStrikeDamage: 0,
  combatComboCount: 0,
  combatComboDamage: 0,
  combatSlipDir: 0,
  ragdollMode: null,
  ragdollVulnerability: 0,
};

export default function App() {
  const canvasMountRef = useRef<HTMLDivElement | null>(null);
  const controllerRef = useRef<SanAndreasController | null>(null);

  const [settings, setSettings] = useState<ControllerSettings>(INITIAL_SETTINGS);
  const [telemetry, setTelemetry] = useState<HudTelemetry>(INITIAL_TELEMETRY);
  const [contextLost, setContextLost] = useState(false);

  useEffect(() => {
    const mountEl = canvasMountRef.current;
    if (!mountEl) return;

    const controller = new SanAndreasController(
      mountEl,
      INITIAL_SETTINGS,
      (nextTelemetry) => setTelemetry(nextTelemetry),
      (lost) => setContextLost(lost)
    );
    controllerRef.current = controller;

    return () => {
      controller.dispose();
      controllerRef.current = null;
    };
  }, []);

  const handleUpdateSettings = useCallback((patch: Partial<ControllerSettings>) => {
    setSettings((prev) => {
      const next = { ...prev, ...patch };
      controllerRef.current?.updateSettings(patch);
      return next;
    });
  }, []);

  const handleResetPlayer = useCallback(() => {
    controllerRef.current?.resetPlayer();
  }, []);

  return (
    <main className="relative h-screen w-screen overflow-hidden bg-[#121316]">
      <div
        ref={canvasMountRef}
        className="h-full w-full cursor-crosshair"
        aria-label="San Andreas 3D Movement Viewport"
      />

      <HudOverlay
        telemetry={telemetry}
        settings={settings}
        contextLost={contextLost}
        onUpdateSettings={handleUpdateSettings}
        onResetPlayer={handleResetPlayer}
      />
    </main>
  );
}
