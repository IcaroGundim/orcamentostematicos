/** Escala do esforço (pura): posição ↔ nível, teclado e ritmo das partículas da pílula. */

import { AI_EFFORT_OPTIONS, type AiReasoningEffort } from './types';

export const EFFORT_LAST_INDEX = AI_EFFORT_OPTIONS.length - 1;

/** Velocidade das partículas (px/s): dobra a cada nível, de quase paradas a uma disparada. */
export function particleSpeed(fraction: number): number {
  return 9 * 38 ** fraction;
}

/** Parte das partículas que aparece. */
export function particleShare(fraction: number): number {
  return 0.3 + 0.7 * fraction;
}

/** Quanto de roxo (0–1): a pílula é azul e só muda na chegada ao último nível. */
export function purpleShare(fraction: number): number {
  return Math.min(1, Math.max(0, fraction * EFFORT_LAST_INDEX - (EFFORT_LAST_INDEX - 1)));
}

export function effortIndex(effort: AiReasoningEffort): number {
  return Math.max(0, AI_EFFORT_OPTIONS.findIndex((option) => option.id === effort));
}

/** Fração (0–1) do ponteiro no trilho, presa às pontas. */
export function trackFraction(pointerX: number, trackLeft: number, trackWidth: number): number {
  if (trackWidth <= 0) return 0;
  return Math.min(1, Math.max(0, (pointerX - trackLeft) / trackWidth));
}

/** Nível mais próximo de uma posição do trilho. */
export function effortIndexAt(fraction: number): number {
  return Math.round(Math.min(1, Math.max(0, fraction)) * EFFORT_LAST_INDEX);
}

const ALL_LEVELS = AI_EFFORT_OPTIONS.map((_, index) => index);

/** Dos níveis que o modelo tem, em ordem, o mais próximo do pedido. */
export function nearestLevel(index: number, levels: number[]): number {
  return levels.reduce((best, level) => (Math.abs(level - index) < Math.abs(best - index) ? level : best), levels[0] ?? 0);
}

/** Nível depois de uma tecla, ou `null` se a tecla não é do trilho. */
export function effortIndexForKey(key: string, index: number, levels: number[] = ALL_LEVELS): number | null {
  switch (key) {
    case 'ArrowRight':
    case 'ArrowUp':
      return levels.find((level) => level > index) ?? index;
    case 'ArrowLeft':
    case 'ArrowDown':
      return levels.findLast((level) => level < index) ?? index;
    case 'Home':
      return levels[0] ?? 0;
    case 'End':
      return levels.at(-1) ?? 0;
    default:
      return null;
  }
}
