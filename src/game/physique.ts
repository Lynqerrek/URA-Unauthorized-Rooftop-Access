import * as THREE from 'three';

export type FatStage =
  | 'Skinny'
  | 'Normal'
  | 'Slightly Overweight'
  | 'Overweight'
  | 'Obese';

export type FitStage =
  | 'Out of Shape'
  | 'Slightly Fit'
  | 'Fit'
  | 'Athletic'
  | 'Ripped';

export interface PhysiqueModifiers {
  fatStage: FatStage;
  fitStage: FitStage;
  buildTitle: string;
  maxHealth: number;
  fallDamageMult: number;
  moveSpeedMult: number;
  climbSpeedMult: number;
  jumpMult: number;
  staminaDrainMult: number;
  debuffActive: boolean;
  debuffCanceledByFit: boolean;
  fitSpeedBoostActive: boolean;
}

export function getFatStage(fat: number): FatStage {
  if (fat < 15) return 'Skinny';
  if (fat < 40) return 'Normal';
  if (fat < 60) return 'Slightly Overweight';
  if (fat < 80) return 'Overweight';
  return 'Obese';
}

export function getFitStage(muscle: number): FitStage {
  if (muscle < 15) return 'Out of Shape';
  if (muscle < 40) return 'Slightly Fit';
  if (muscle < 65) return 'Fit';
  if (muscle < 85) return 'Athletic';
  return 'Ripped';
}

export function getPhysiqueModifiers(muscle: number, fat: number): PhysiqueModifiers {
  const m = THREE.MathUtils.clamp(muscle, 0, 100);
  const f = THREE.MathUtils.clamp(fat, 0, 100);

  const fatStage = getFatStage(f);
  const fitStage = getFitStage(m);

  // Above "Slightly Overweight" (fat >= 60) triggers climb & movement slowdown unless Fit cancels it
  const heavyExcess = f >= 60 ? 0.34 + ((f - 60) / 40) * 0.66 : 0;
  // "Fit" stage starts at 40; ramps cleanly to full debuff cancellation & agile boost
  const fitCancelRatio = m >= 40 ? THREE.MathUtils.smoothstep(m, 38, 52) : 0;
  const fitIntensity = m >= 40 ? (m - 39) / 61 : 0;

  // Normal (15-39) and Skinny (0-14) + Fit (>=40) earn a movement & climbing speed boost
  const isNormalOrSkinny = f < 40;
  const speedBoost = isNormalOrSkinny ? fitCancelRatio * (0.06 + fitIntensity * 0.08) : 0;
  const climbBoost = isNormalOrSkinny ? fitCancelRatio * (0.08 + fitIntensity * 0.1) : 0;

  // Slight natural bonus for "Slightly Fit" stays tiny so Normal + Slightly Fit changes very little
  const slightFitNudge = m >= 15 && m < 40 ? ((m - 15) / 25) * 0.015 : 0;

  const rawMovePenalty = heavyExcess * 0.25;
  const rawClimbPenalty = heavyExcess * 0.5;
  const rawJumpPenalty = heavyExcess * 0.16;

  const moveSpeedMult = 1.0 - rawMovePenalty * (1 - fitCancelRatio) + speedBoost + slightFitNudge;
  const climbSpeedMult =
    1.0 - rawClimbPenalty * (1 - fitCancelRatio) + climbBoost + slightFitNudge;
  const jumpMult =
    1.0 - rawJumpPenalty * (1 - fitCancelRatio) + (isNormalOrSkinny ? fitCancelRatio * 0.07 : 0);

  // Max Health: subtle boost from heavier mass & from higher fitness (GTA SA style)
  const fatHpBonus = f > 25 ? Math.round(Math.pow((f - 25) / 75, 1.15) * 14) : 0;
  const fitHpBonus = m > 25 ? Math.round(Math.pow((m - 25) / 75, 1.1) * 22) : 0;
  const maxHealth = 100 + fatHpBonus + fitHpBonus;

  // Fall damage multiplier: heavier fat increases fall impact weight; fit slightly absorbs shock
  const fatFallMult =
    f <= 35 ? 0.94 + (f / 35) * 0.06 : 1.0 + Math.pow((f - 35) / 65, 1.25) * 0.38;
  const fitFallMult = m <= 40 ? 1.0 : 1.0 - ((m - 40) / 60) * 0.14;
  const fallDamageMult = fatFallMult * fitFallMult;

  const staminaDrainMult =
    1.0 + heavyExcess * 0.68 * (1 - fitCancelRatio * 0.7) - fitCancelRatio * 0.22;

  const debuffActive = heavyExcess > 0 && fitCancelRatio < 0.95;
  const debuffCanceledByFit = heavyExcess > 0 && fitCancelRatio >= 0.95;
  const fitSpeedBoostActive = isNormalOrSkinny && fitCancelRatio > 0.05;

  let buildTitle = 'Balanced Street Build';
  if (f >= 75 && m >= 65) buildTitle = 'Heavyweight Tank';
  else if (f >= 60 && m < 40) buildTitle = fatStage;
  else if (m >= 85 && f < 30) buildTitle = 'Ripped Street Fighter';
  else if (m >= 40 && f < 40) buildTitle = fitStage;
  else if (f < 15 && m < 25) buildTitle = 'Lean Runner';
  else if (f >= 40 && f < 60 && m < 40) buildTitle = 'Stocky';

  return {
    fatStage,
    fitStage,
    buildTitle,
    maxHealth,
    fallDamageMult,
    moveSpeedMult,
    climbSpeedMult,
    jumpMult,
    staminaDrainMult,
    debuffActive,
    debuffCanceledByFit,
    fitSpeedBoostActive,
  };
}
