/** Escala do trilho de esforço (pura): posição ↔ nível, teclado e cor de cada nível. */

import { AI_EFFORT_OPTIONS, type AiReasoningEffort } from './types';

export const EFFORT_LAST_INDEX = AI_EFFORT_OPTIONS.length - 1;

/**
 * A cor esquenta com o custo e a demora. Ela só preenche o trilho; o nome do nível
 * vem sempre escrito, então ninguém depende da cor para ler. Todas passam de 3:1 no branco.
 */
export const EFFORT_COLORS: Record<AiReasoningEffort, string> = {
  auto: '#6f7c8a',
  low: '#2f7fb5',
  medium: '#1f8f86',
  high: '#b98208',
  xhigh: '#cf5a13',
  max: '#bf3434',
};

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

/** Nível depois de uma tecla, ou `null` se a tecla não é do trilho. */
export function effortIndexForKey(key: string, index: number): number | null {
  switch (key) {
    case 'ArrowRight':
    case 'ArrowUp':
      return Math.min(EFFORT_LAST_INDEX, index + 1);
    case 'ArrowLeft':
    case 'ArrowDown':
      return Math.max(0, index - 1);
    case 'Home':
      return 0;
    case 'End':
      return EFFORT_LAST_INDEX;
    default:
      return null;
  }
}
