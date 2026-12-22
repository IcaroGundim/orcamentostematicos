/**
 * As cores dos gráficos do assistente (puro): seis paletas de doze tons. Só do assistente: as de
 * `/orcamento` moram em `chart-palette.ts` e não mudam aqui.
 *
 * Tons e ordem passaram no validador de daltonismo (vizinhos com ΔE ≥ 8 em protanopia e
 * deuteranopia, e ≥ 15 na visão comum). Antes de trocar um tom ou a ordem, rode-o de novo.
 */

import { CHART_CATEGORICAL, CHART_OTHER } from '@/lib/chart-palette';

export const PALETTE_IDS = ['variada', 'oceano', 'floresta', 'terra', 'ipe', 'vibrante'] as const;
export type PaletteId = (typeof PALETTE_IDS)[number];
export const PALETTE_SIZE = 12;

export const PALETTES: Record<PaletteId, { label: string; colors: readonly string[] }> = {
  // Os oito primeiros são os de sempre: gráfico antigo do histórico não muda de cor.
  variada: { label: 'Variada', colors: [...CHART_CATEGORICAL, '#0e8fa8', '#9c5a2b', '#b5349a', '#8a9a1c'] },
  oceano: {
    label: 'Oceano',
    colors: ['#0b5fa5', '#19a7b8', '#5b6fd8', '#7fb2ee', '#00897c', '#2f4fa0', '#e58a1f', '#c2417c', '#b59a12', '#c8553d', '#8d62c9', '#6fae3d'],
  },
  floresta: {
    label: 'Floresta',
    colors: ['#2f7d4f', '#63c08a', '#5c6b1e', '#009690', '#9bbf2e', '#1c6b35', '#3f86c9', '#9c5a2b', '#c9a211', '#b8475f', '#7a5cc4', '#d9822b'],
  },
  terra: {
    label: 'Terra',
    colors: ['#b4532a', '#e0a030', '#8f3a28', '#8f7a1f', '#e58563', '#c23b3b', '#3a6fb0', '#5f9143', '#6b5bb0', '#c06a9a', '#b8862f', '#0088a0'],
  },
  ipe: {
    label: 'Ipê',
    colors: ['#7b4fc9', '#e0a100', '#ee8fb2', '#c03d8f', '#6d2a9c', '#3f7be0', '#5b9a2f', '#a8443f', '#1f9e8a', '#e2683c', '#2f8fce', '#9a8226'],
  },
  vibrante: {
    label: 'Vibrante',
    colors: ['#e0364c', '#0a84c6', '#f29a0c', '#e2559b', '#6a3fd0', '#12a56b', '#3d55c9', '#7f9d12', '#9c2f6c', '#20a5a5', '#b8570f', '#00759c'],
  },
};

export const isPalette = (value: unknown): value is PaletteId => PALETTE_IDS.includes(value as PaletteId);

/** `index` negativo é o cinza de "Demais". */
export const paletteColor = (palette: PaletteId | undefined, index: number): string =>
  PALETTES[palette ?? 'variada'].colors[index] ?? CHART_OTHER;

/** Quanto o branco do fundo se destaca da cor, de 1 (branco) a 21 (preto). */
export function contrastOnWhite(hex: string): number {
  const [r, g, b] = [1, 3, 5].map((at) => {
    const value = Number.parseInt(hex.slice(at, at + 2), 16) / 255;
    return value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4;
  }) as [number, number, number];
  return 1.05 / (0.2126 * r + 0.7152 * g + 0.0722 * b + 0.05);
}

/** Cor pedida pela pessoa: qualquer uma que ainda se veja no fundo branco. */
export const isDrawable = (value: unknown): value is string =>
  typeof value === 'string' && /^#[0-9a-f]{6}$/i.test(value) && contrastOnWhite(value) >= 1.6;

/**
 * Paleta de quem não escolheu: sorteada pelo nome das séries. As respostas variam de cor, e a
 * mesma medida sai sempre com a mesma.
 */
export function paletteFor(names: string[]): PaletteId {
  let hash = 0;
  for (const char of names.join('|').toLowerCase()) hash = (Math.imul(hash, 31) + char.codePointAt(0)!) >>> 0;
  return PALETTE_IDS[(hash ^ (hash >>> 15)) % PALETTE_IDS.length]!;
}
