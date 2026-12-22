/**
 * As cores dos gráficos do assistente (puro): 24 paletas de doze tons, e as que a IA inventar. Só do assistente: as de
 * `/orcamento` moram em `chart-palette.ts` e não mudam aqui.
 *
 * Tons e ordem passaram no validador de daltonismo (vizinhos com ΔE ≥ 8 em protanopia e
 * deuteranopia, e ≥ 15 na visão comum). Antes de trocar um tom ou a ordem, rode-o de novo.
 */

import { CHART_CATEGORICAL, CHART_OTHER } from '@/lib/chart-palette';
import { contrastOnWhite, difference, readsApart, relight } from './color-math';

export const PALETTE_IDS = [
  'variada', 'oceano', 'floresta', 'terra', 'ipe', 'vibrante',
  'rio', 'acai', 'castanha', 'buriti', 'cupuacu', 'guarana', 'vitoria_regia', 'arara', 'entardecer',
  'noite', 'jambo', 'seringueira', 'orquidea', 'pupunha', 'tucano', 'igarape', 'barro', 'jardim',
] as const;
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
  rio: {
    label: 'Rio',
    colors: ['#4ebef1', '#119b90', '#0fd08b', '#22659a', '#36bbb3', '#29835a', '#b269c2', '#d2ab45', '#ab2f4a', '#ee7dcd', '#a87524', '#99198c'],
  },
  acai: {
    label: 'Açaí',
    colors: ['#964ccb', '#fc77a5', '#5647a6', '#c98ffd', '#a52872', '#8171f5', '#b89a48', '#3573c5', '#647f00', '#3dc8c1', '#bf626b', '#2096c9'],
  },
  castanha: {
    label: 'Castanha',
    colors: ['#c6834f', '#a71f11', '#ccab58', '#b65508', '#ec957a', '#896b0d', '#3860c2', '#fa75cc', '#1c6e14', '#8c3eb2', '#30aaf3', '#b73f72'],
  },
  buriti: {
    label: 'Buriti',
    colors: ['#fe8700', '#905f06', '#ea9382', '#913b01', '#cb9836', '#cc3423', '#3cab8f', '#83498c', '#498811', '#6e8ee2', '#196b3c', '#5350ce'],
  },
  cupuacu: {
    label: 'Cupuaçu',
    colors: ['#b3932b', '#894e00', '#b6b904', '#887100', '#fc8f08', '#566200', '#ca67b4', '#40af3d', '#6a3e99', '#52b8fa', '#e68283', '#307bf4'],
  },
  guarana: {
    label: 'Guaraná',
    colors: ['#c73428', '#f1985a', '#982849', '#e5656d', '#914813', '#ff82a7', '#2964b9', '#74b842', '#d662c3', '#8b802a', '#479efa', '#b437a4'],
  },
  vitoria_regia: {
    label: 'Vitória-régia',
    colors: ['#4eac5e', '#b4125c', '#9ebf61', '#0e7042', '#d47797', '#71870c', '#564fb3', '#1dadbe', '#a05722', '#c893ee', '#ec6a1f', '#387fc5'],
  },
  arara: {
    label: 'Arara',
    colors: ['#3183d6', '#b48f20', '#be1c23', '#0055c8', '#866a00', '#f68779', '#9a3587', '#64b2e4', '#45932c', '#9775c7', '#1ec05b', '#ec6bcb'],
  },
  entardecer: {
    label: 'Entardecer',
    colors: ['#b95a13', '#ed8da8', '#863fa6', '#fb932c', '#ab0053', '#af86e2', '#6cbe78', '#086d38', '#1387e3', '#798703', '#1f4dc9', '#c05d85'],
  },
  noite: {
    label: 'Noite',
    colors: ['#838ed9', '#6640a5', '#50b8f0', '#5465e3', '#b6a2f0', '#0c6392', '#79a55b', '#c364c6', '#cea708', '#a82d6b', '#ee9670', '#3d7c24'],
  },
  jambo: {
    label: 'Jambo',
    colors: ['#e9517b', '#942385', '#f9837c', '#ae0c4b', '#d682ce', '#92433f', '#4c5edf', '#7aba4f', '#8b83d0', '#1c7e4d', '#d6a342', '#0a7cad'],
  },
  seringueira: {
    label: 'Seringueira',
    colors: ['#6fb500', '#726700', '#47c595', '#2b6a00', '#bbb554', '#278b59', '#a44bc1', '#fc8270', '#b40d02', '#4753d2', '#dc88c7', '#8b3263'],
  },
  orquidea: {
    label: 'Orquídea',
    colors: ['#e770d5', '#6b468b', '#e58bab', '#9d3299', '#b4a4ef', '#cf357c', '#1a95f9', '#9bba05', '#2f65bf', '#c46d4d', '#856eed', '#1bc1bc'],
  },
  pupunha: {
    label: 'Pupunha',
    colors: ['#dc8874', '#895f00', '#85bf67', '#c75437', '#d7a91d', '#3a814c', '#c969d8', '#29a93a', '#306cad', '#a52e37', '#47b1fa', '#6c38a9'],
  },
  tucano: {
    label: 'Tucano',
    colors: ['#cb7c03', '#166ca6', '#ce372b', '#e99c55', '#5fa8ee', '#95423b', '#87a65a', '#8f53b4', '#007d52', '#d576f5', '#a90d6e', '#2fcaac'],
  },
  igarape: {
    label: 'Igarapé',
    colors: ['#1ac6b1', '#0f81a6', '#65ba27', '#008872', '#23c2eb', '#1b6c1a', '#d265bb', '#3f930e', '#9d2b88', '#f29283', '#796bc2', '#a41322'],
  },
  barro: {
    label: 'Barro',
    colors: ['#b64f21', '#ff8788', '#874d0a', '#fb6432', '#ac1437', '#eb9f2e', '#2f72b7', '#7cbe73', '#7b23a6', '#08c5df', '#288043', '#9a5ab1'],
  },
  jardim: {
    label: 'Jardim',
    colors: ['#aa2d72', '#7dbb65', '#723dbf', '#e88ebc', '#397c00', '#917fc6', '#aa3216', '#059aef', '#da9820', '#166195', '#20bac6', '#a452bc'],
  },
};

export const isPalette = (value: unknown): value is PaletteId => PALETTE_IDS.includes(value as PaletteId);

/** `index` negativo é o cinza de "Demais". */
export const paletteColor = (palette: PaletteId | undefined, index: number): string =>
  PALETTES[palette ?? 'variada'].colors[index] ?? CHART_OTHER;

/** Cor escolhida pela IA ou pedida pela pessoa: qualquer uma que ainda se veja no fundo branco. */
export const isDrawable = (value: unknown): value is string =>
  typeof value === 'string' && /^#[0-9a-f]{6}$/i.test(value) && contrastOnWhite(value) >= 1.6;

/**
 * Paleta de quem não escolheu: sorteada pelo nome das séries. As respostas variam de cor, e a
 * mesma medida sai sempre com a mesma.
 */
export function paletteFor(names: string[]): PaletteId {
  let hash = 0;
  for (const char of names.join('|').toLowerCase()) hash = (Math.imul(hash, 31) + char.codePointAt(0)!) >>> 0;
  // O `^` devolve número com sinal: sem o `>>> 0`, metade dos nomes cairia fora da lista.
  return PALETTE_IDS[((hash ^ (hash >>> 15)) >>> 0) % PALETTE_IDS.length]!;
}

const SHIFTS = [0, -0.08, 0.08, -0.14, 0.14, -0.2, 0.2, 0.26, -0.26];
/** Dois itens do mesmo gráfico nunca saem com a mesma cor, mesmo longe um do outro. */
const MIN_DIFFERENCE = 6;

/**
 * As cores que a IA escolheu, prontas para o gráfico: a que não se distingue da vizinha muda de
 * luz, sem mudar de matiz; a que falta ou não se vê no branco vem da paleta.
 */
export function readable(colors: ReadonlyArray<string | null | undefined>, count: number, palette: PaletteId): string[] {
  const done: string[] = [];
  for (let i = 0; i < count; i += 1) {
    const wanted = colors[i];
    const before = done.at(-1);
    const own = wanted ? SHIFTS.map((shift) => (shift === 0 ? wanted : relight(wanted, shift))).filter(isDrawable) : [];
    const spare = PALETTES[palette].colors;
    const options = [...own, ...spare.slice(i), ...spare.slice(0, i)];
    const distinct = options.filter((color) => done.every((other) => difference(color, other) >= MIN_DIFFERENCE));
    done.push(distinct.find((color) => !before || readsApart(color, before)) ?? distinct[0] ?? options[0]!);
  }
  return done;
}
