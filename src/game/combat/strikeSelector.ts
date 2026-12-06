import { PhysicsEngine } from '../physics';
import { PunchStrikeType } from '../types';
import { TargetLockController } from './targetLock';
import { CombatContext, CombatRuntimeState, STRIKE_RANGE_GATES } from './types';

/**
 * Selects the next punch, elbow, knee, or kick based on capsule edge-gap range gates,
 * slip-counter priority, lowered-target posture, directional WASD intent, and combo state.
 */
export class StrikeSelector {
  private isStrikeAllowedAtGap(strike: PunchStrikeType, edgeGap: number): boolean {
    if (edgeGap > 1.62) {
      // Closing from outer range only permits long-reach straight/overhand/kick gap closers
      return (
        strike === 'JAB' ||
        strike === 'RIGHT_CROSS' ||
        strike === 'RIGHT_BODY_CROSS' ||
        strike === 'LEFT_OVERHAND' ||
        strike === 'RIGHT_OVERHAND' ||
        strike === 'FRONT_PUSH_KICK' ||
        strike === 'ROUNDHOUSE_KICK' ||
        strike === 'LOW_LEG_KICK'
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

  public selectNextKickStrike(
    state: CombatRuntimeState,
    targetLock: TargetLockController,
    physics: PhysicsEngine,
    ctx: CombatContext
  ): PunchStrikeType {
    targetLock.findCombatTarget(state, physics, ctx);
    const edgeGap = targetLock.getActiveCombatEdgeGap(
      state,
      physics,
      ctx.pos,
      ctx.currentRotation,
      ctx.crouching
    );
    const isFlooredTarget = Boolean(
      state.lockedTargetDummy &&
        state.combatTargetLower &&
        state.lockedTargetHeadWorld.y < ctx.pos.y + 0.82
    );
    if (ctx.crouching) {
      return 'LOW_LEG_KICK';
    }
    if (isFlooredTarget) {
      if (ctx.hasActiveMoveInput && (ctx.lastMoveFwd < -0.35 || Math.abs(ctx.lastMoveLeft) > 0.35)) {
        return 'LOW_LEG_KICK';
      }
      const flooredKicks: PunchStrikeType[] = ['LOW_LEG_KICK', 'FRONT_PUSH_KICK'];
      const picked = flooredKicks[state.kickOpenerCycle % flooredKicks.length];
      state.kickOpenerCycle = (state.kickOpenerCycle + 1) % flooredKicks.length;
      return picked;
    }
    if (ctx.hasActiveMoveInput) {
      if (ctx.lastMoveFwd < -0.45) {
        return 'LOW_LEG_KICK';
      }
      if (Math.abs(ctx.lastMoveLeft) > 0.45) {
        return 'ROUNDHOUSE_KICK';
      }
      if (ctx.lastMoveFwd > 0.45 && edgeGap <= 0.62) {
        return 'CLINCH_KNEE';
      }
    }
    if (edgeGap <= 0.46) {
      const closeKicks: PunchStrikeType[] = ['CLINCH_KNEE', 'LOW_LEG_KICK', 'FRONT_PUSH_KICK'];
      const picked = closeKicks[state.kickOpenerCycle % closeKicks.length];
      state.kickOpenerCycle = (state.kickOpenerCycle + 1) % closeKicks.length;
      return picked;
    }
    const kickRotation: PunchStrikeType[] = [
      'FRONT_PUSH_KICK',
      'ROUNDHOUSE_KICK',
      'LOW_LEG_KICK',
      'ROUNDHOUSE_KICK',
    ];
    const picked = kickRotation[state.kickOpenerCycle % kickRotation.length];
    state.kickOpenerCycle = (state.kickOpenerCycle + 1) % kickRotation.length;
    return picked;
  }

  public selectNextStrike(
    state: CombatRuntimeState,
    targetLock: TargetLockController,
    physics: PhysicsEngine,
    ctx: CombatContext,
    isComboChain: boolean
  ): PunchStrikeType {
    targetLock.findCombatTarget(state, physics, ctx);
    const edgeGap = targetLock.getActiveCombatEdgeGap(
      state,
      physics,
      ctx.pos,
      ctx.currentRotation,
      ctx.crouching
    );
    const upClose = edgeGap <= 0.52;
    if (!isComboChain || state.punchComboWindowTimer <= 0) {
      state.punchComboStep = 0;
    }

    const fallbackOrder: PunchStrikeType[] =
      edgeGap <= 0.52
        ? [
            'RIGHT_UPPERCUT',
            'LEFT_SHOVEL_HOOK',
            'CLINCH_KNEE',
            'RIGHT_ELBOW',
            'LEFT_BODY_HOOK',
            'LEFT_UPPERCUT',
            'LEFT_ELBOW',
            'RIGHT_BODY_HOOK',
            'RIGHT_HOOK',
            'LEFT_HOOK',
          ]
        : edgeGap <= 0.95
        ? [
            'RIGHT_HOOK',
            'LEFT_HOOK',
            'LEFT_SHOVEL_HOOK',
            'RIGHT_BODY_CROSS',
            'RIGHT_BODY_HOOK',
            'LEFT_BODY_HOOK',
            'RIGHT_CROSS',
            'JAB',
            'LOW_LEG_KICK',
            'FRONT_PUSH_KICK',
            'RIGHT_UPPERCUT',
            'LEFT_UPPERCUT',
            'RIGHT_OVERHAND',
            'LEFT_OVERHAND',
          ]
        : [
            'JAB',
            'RIGHT_CROSS',
            'FRONT_PUSH_KICK',
            'RIGHT_BODY_CROSS',
            'ROUNDHOUSE_KICK',
            'RIGHT_OVERHAND',
            'LEFT_OVERHAND',
            'LOW_LEG_KICK',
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
        this.pickAllowedStrike(fallbackOrder, edgeGap, state.punchComboStep) ??
        'JAB';
      if (advanceCombo) {
        state.punchComboStep = (state.punchComboStep + 1) % 12;
      }
      return picked;
    };

    // Authentic Slip-Counter priority immediately following Q / E head movement
    if (state.lastSlipCounterWindow > 0 && state.lastSlipSide !== 0) {
      if (state.lastSlipSide === -1) {
        const leftSlipCounters: PunchStrikeType[] = [
          'LEFT_SHOVEL_HOOK',
          'LEFT_HOOK',
          'LEFT_UPPERCUT',
          'LEFT_BODY_HOOK',
          'JAB',
        ];
        const idx = state.punchOpenerCycle;
        state.punchOpenerCycle = (state.punchOpenerCycle + 1) % leftSlipCounters.length;
        state.punchComboStep = 1;
        return resolveValid(leftSlipCounters, idx, false);
      }
      const rightSlipCounters: PunchStrikeType[] = [
        'RIGHT_CROSS',
        'RIGHT_BODY_CROSS',
        'RIGHT_UPPERCUT',
        'RIGHT_OVERHAND',
        'RIGHT_HOOK',
      ];
      const idx = state.punchOpenerCycle;
      state.punchOpenerCycle = (state.punchOpenerCycle + 1) % rightSlipCounters.length;
      state.punchComboStep = 2;
      return resolveValid(rightSlipCounters, idx, false);
    }

    // Lowered / staggered / floored targets invite rising Uppercuts, Shovel Hooks & Low Kicks
    if (state.combatTargetLower && state.lockedTargetDummy) {
      const uppercutPattern: PunchStrikeType[] = [
        'RIGHT_UPPERCUT',
        'LEFT_SHOVEL_HOOK',
        'LOW_LEG_KICK',
        'LEFT_UPPERCUT',
        'RIGHT_HOOK',
        'RIGHT_OVERHAND',
        'JAB',
      ];
      return resolveValid(uppercutPattern, state.punchComboStep, true);
    }

    // Directional WASD boxing intent inside guard (W = linear pressure, A = lead angles, D = rear power, S = inside pocket)
    if (ctx.hasActiveMoveInput) {
      if (ctx.lastMoveLeft > 0.45) {
        const leadAngles: PunchStrikeType[] = [
          'LEFT_HOOK',
          'LEFT_SHOVEL_HOOK',
          'LEFT_BODY_HOOK',
          'LOW_LEG_KICK',
          'LEFT_UPPERCUT',
          'LEFT_ELBOW',
          'JAB',
        ];
        const idx = (state.punchOpenerCycle + state.punchComboStep) % leadAngles.length;
        state.punchOpenerCycle = (state.punchOpenerCycle + 1) % leadAngles.length;
        return resolveValid(leadAngles, idx, true);
      }
      if (ctx.lastMoveLeft < -0.45) {
        const rearAngles: PunchStrikeType[] = [
          'RIGHT_HOOK',
          'RIGHT_BODY_CROSS',
          'ROUNDHOUSE_KICK',
          'RIGHT_BODY_HOOK',
          'RIGHT_OVERHAND',
          'RIGHT_UPPERCUT',
          'RIGHT_ELBOW',
          'RIGHT_CROSS',
        ];
        const idx = (state.punchOpenerCycle + state.punchComboStep) % rearAngles.length;
        state.punchOpenerCycle = (state.punchOpenerCycle + 1) % rearAngles.length;
        return resolveValid(rearAngles, idx, true);
      }
      if (ctx.lastMoveFwd < -0.45) {
        const insideCounters: PunchStrikeType[] = [
          'RIGHT_UPPERCUT',
          'FRONT_PUSH_KICK',
          'LEFT_SHOVEL_HOOK',
          'LEFT_UPPERCUT',
          'RIGHT_ELBOW',
          'LEFT_ELBOW',
          'RIGHT_BODY_HOOK',
        ];
        return resolveValid(insideCounters, state.punchComboStep, true);
      }
      if (ctx.lastMoveFwd > 0.45) {
        const linearPressure: PunchStrikeType[] = [
          'JAB',
          'RIGHT_CROSS',
          'LEFT_SHOVEL_HOOK',
          'CLINCH_KNEE',
          'RIGHT_BODY_CROSS',
          'LEFT_HOOK',
          'RIGHT_OVERHAND',
        ];
        return resolveValid(linearPressure, state.punchComboStep, true);
      }
    }

    if (upClose) {
      // Close-range pocket: inside shovel/body hooks, clinch knees, rising uppercuts & sharp elbows
      const elbowPattern: PunchStrikeType[] = [
        'LEFT_SHOVEL_HOOK',
        'RIGHT_UPPERCUT',
        'CLINCH_KNEE',
        'LEFT_HOOK',
        'RIGHT_ELBOW',
        'LEFT_UPPERCUT',
        'RIGHT_BODY_HOOK',
        'LEFT_ELBOW',
      ];
      return resolveValid(elbowPattern, state.punchComboStep, true);
    }

    // Outer gap-closing range: crisp stepping Jab, Straight Cross, Body Cross, Overhands & Push Kick
    if (edgeGap >= 0.85 && state.punchComboStep === 0) {
      const gapClosers: PunchStrikeType[] = [
        'JAB',
        'RIGHT_CROSS',
        'FRONT_PUSH_KICK',
        'RIGHT_BODY_CROSS',
        'RIGHT_OVERHAND',
        'ROUNDHOUSE_KICK',
        'LEFT_OVERHAND',
      ];
      const idx = state.punchOpenerCycle;
      state.punchOpenerCycle = (state.punchOpenerCycle + 1) % gapClosers.length;
      state.punchComboStep = 1;
      return resolveValid(gapClosers, idx, false);
    }

    // Mid/boxing range: orthodox combination mixing punches with occasional kicks & clinch knees
    if (state.punchComboStep === 0) {
      const openerRotation: PunchStrikeType[] = [
        'JAB',
        'RIGHT_CROSS',
        'RIGHT_BODY_CROSS',
        'LEFT_SHOVEL_HOOK',
        'LOW_LEG_KICK',
        'LEFT_HOOK',
        'RIGHT_OVERHAND',
        'LEFT_BODY_HOOK',
        'RIGHT_HOOK',
        'RIGHT_UPPERCUT',
      ];
      const idx = state.punchOpenerCycle;
      state.punchOpenerCycle = (state.punchOpenerCycle + 1) % openerRotation.length;
      const opener = resolveValid(openerRotation, idx, false);
      state.punchComboStep = opener === 'JAB' ? 1 : 2;
      return opener;
    }

    const comboChain: PunchStrikeType[] = [
      'RIGHT_CROSS',
      'LEFT_SHOVEL_HOOK',
      'LOW_LEG_KICK',
      'RIGHT_BODY_CROSS',
      'LEFT_HOOK',
      'ROUNDHOUSE_KICK',
      'RIGHT_BODY_HOOK',
      'LEFT_UPPERCUT',
      'CLINCH_KNEE',
      'RIGHT_OVERHAND',
      'LEFT_BODY_HOOK',
      'FRONT_PUSH_KICK',
    ];
    return resolveValid(comboChain, state.punchComboStep, true);
  }
}
