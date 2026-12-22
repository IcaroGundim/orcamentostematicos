/** O que a pessoa muda num gráfico pronto (puro): tipo, séries ocultas, ordem e trecho. Os números não mudam. */

import { PALETTE_SIZE, paletteColor, type PaletteId } from './chart-colors';
import { CHART_KINDS, isPlot, parseChart, type ChartKind, type ChartSpec } from './chart-spec';

export interface ChartView {
  kind: ChartKind;
  /** Posição, na legenda original, de cada série ou fatia oculta. */
  hidden: number[];
  /** Maior primeiro. */
  sorted: boolean;
  /** Trecho: posições em `labels` ou, em `scatter` e `curve`, valores do eixo horizontal. */
  range: [number, number] | null;
  /** Paleta escolhida na tela; sem ela, vale a do gráfico. */
  palette?: PaletteId;
}

export interface LegendItem {
  name: string;
  /** A cor é da série e não muda quando outra some. */
  color: string;
  hidden: boolean;
  /** Só na pizza. */
  value: number;
}

export interface ViewedChart {
  /** Só o que está visível. É também o que se exporta. */
  spec: ChartSpec;
  legend: LegendItem[];
  /** Quantos itens ficaram antes do trecho escolhido. */
  offset: number;
}

const PERIOD =
  /^(\d{4}|\d{1,2}\/\d{2,4}|(jan|fev|mar|abr|mai|jun|jul|ago|set|out|nov|dez)[a-zç]*\.?([ /-].*)?|\d+[ºo°]? ?(tri|bim|sem).*)\*?$/i;
export const isTimeline = (labels: string[]) => labels.every((label) => PERIOD.test(label));

const MAX_SLICES = PALETTE_SIZE;

/** A cor pedida para o item, ou o tom da paleta na posição dele. */
const colorAt = (spec: ChartSpec, place: number, item = place) => spec.colors?.[item] ?? paletteColor(spec.palette, place);

/** Fatias da maior para a menor; além da décima segunda, o resto se junta em "Demais". */
export function pieSlices(spec: ChartSpec) {
  const all = spec.labels
    .map((name, i) => ({ name, value: spec.series[0]!.values[i] ?? 0, members: [i] }))
    .filter((item) => item.value > 0)
    .sort((a, b) => b.value - a.value);
  const slices = all.slice(0, all.length > MAX_SLICES ? MAX_SLICES - 1 : MAX_SLICES).map((item, i) => ({ ...item, color: colorAt(spec, i, item.members[0]!) }));
  const rest = all.slice(slices.length);
  if (rest.length > 0) {
    slices.push({
      name: `Demais (${rest.length})`,
      value: rest.reduce((sum, item) => sum + item.value, 0),
      members: rest.flatMap((item) => item.members),
      color: paletteColor(spec.palette, -1),
    });
  }
  return slices;
}

const FEW_PERIODS = 6;
const MAX_COLUMNS = 40;

/**
 * Série de até 6 períodos (meses, trimestres, anos) abre em colunas, mesmo que a IA tenha mandado
 * linhas ou área (pedido do usuário em 2026-12-22). Com colunas demais elas virariam riscos.
 */
const opensInColumns = (spec: ChartSpec) =>
  (spec.chart === 'line' || spec.chart === 'area') &&
  spec.labels.length <= FEW_PERIODS &&
  spec.labels.length * spec.series.length <= MAX_COLUMNS;

export const initialView = (spec: ChartSpec): ChartView => ({
  kind: opensInColumns(spec) ? 'bar' : spec.chart,
  hidden: [],
  sorted: false,
  range: null,
});

const pick = (spec: ChartSpec, order: number[]): ChartSpec => ({
  ...spec,
  labels: order.map((i) => spec.labels[i]!),
  series: spec.series.map((item) => ({ ...item, values: order.map((i) => item.values[i]!) })),
});

function descending(spec: ChartSpec): number[] {
  const total = (i: number) => spec.series.reduce((sum, item) => sum + (item.values[i] ?? 0), 0);
  return spec.labels.map((_, i) => i).sort((a, b) => total(b) - total(a));
}

export function viewChart(original: ChartSpec, view: ChartView = initialView(original)): ViewedChart {
  const hidden = new Set(view.hidden);
  const base: ChartSpec = { ...original, chart: view.kind, ...(view.palette && { palette: view.palette }) };
  // As cores pedidas valem para as partes originais: fatias não são séries, e uma paleta nova as substitui.
  if (view.palette || (original.chart === 'pie') !== (view.kind === 'pie')) delete base.colors;

  if (view.kind === 'pie') {
    const slices = pieSlices(base);
    const shown = slices.flatMap((slice, i) => (hidden.has(i) ? [] : slice.members)).sort((a, b) => a - b);
    return {
      spec: { ...pick(base, shown), ...(base.colors && { colors: shown.map((i) => base.colors![i] ?? null) }) },
      legend: slices.map(({ name, value, color }, i) => ({ name, value, color, hidden: hidden.has(i) })),
      offset: 0,
    };
  }

  const legend = base.series.map((item, i) => ({ name: item.name, color: colorAt(base, i), hidden: hidden.has(i), value: 0 }));
  let spec: ChartSpec = { ...base, series: base.series.filter((_, i) => !hidden.has(i)) };
  if (base.colors && hidden.size > 0) spec.colors = base.series.flatMap((_, i) => (hidden.has(i) ? [] : [base.colors![i] ?? null]));
  let offset = 0;
  if (view.range) {
    const [from, to] = view.range;
    if (isPlot(view.kind)) {
      const inside = spec.series.map((item) => item.x!.flatMap((x, i) => (x >= from && x <= to ? [i] : [])));
      spec = {
        ...spec,
        labels: spec.labels.length > 0 ? inside[0]!.map((i) => spec.labels[i]!) : [],
        series: spec.series.map((item, s) => ({
          ...item,
          x: inside[s]!.map((i) => item.x![i]!),
          values: inside[s]!.map((i) => item.values[i]!),
        })),
      };
    } else {
      offset = from;
      spec = pick(spec, spec.labels.flatMap((_, i) => (i >= from && i <= to ? [i] : [])));
    }
  }
  if (view.sorted) spec = pick(spec, descending(spec));
  return { spec, legend, offset };
}

/** Quantas partes precisam continuar visíveis. */
export const canHide = (viewed: ViewedChart) =>
  viewed.legend.filter((item) => !item.hidden).length > (viewed.spec.chart === 'pie' ? 2 : 1);

/** Ordenar só faz sentido entre categorias, e quando muda alguma coisa. */
export const canSort = (viewed: ViewedChart, sorted: boolean) =>
  ['bar', 'horizontal', 'stacked'].includes(viewed.spec.chart) &&
  !isTimeline(viewed.spec.labels) &&
  (sorted || descending(viewed.spec).some((from, to) => from !== to));

/**
 * O que sai do sistema leva escrito o que foi tirado: sem isso, "62,5%" de uma pizza com uma
 * fatia oculta passaria por parcela do total.
 */
export function forExport(viewed: ViewedChart, view: ChartView): ViewedChart {
  const { spec, legend } = viewed;
  const hidden = legend.filter((item) => item.hidden).map((item) => item.name);
  const notes = [
    spec.footnote,
    hidden.length > 0 &&
      `Oculto nesta versão: ${hidden.join('; ')}.${spec.chart === 'pie' || spec.chart === 'stacked' ? ' Totais e percentuais só do que está visível.' : ''}`,
    view.range && spec.labels.length > 0 && !isPlot(spec.chart) && `Só o trecho de ${spec.labels[0]} a ${spec.labels.at(-1)}.`,
    view.range && isPlot(spec.chart) && 'Só um trecho dos pontos.',
  ].filter(Boolean);
  return { ...viewed, spec: { ...spec, footnote: notes.join(' ') || undefined } };
}

/**
 * Tipos que contam os mesmos números sem distorcer: linha só para períodos. Pizza e empilhadas
 * só quando a resposta já veio assim: dotação, empenhado e pago não são partes de um total, e
 * os dez maiores órgãos não são o Estado inteiro.
 */
export function otherKinds(spec: ChartSpec): ChartKind[] {
  if (isPlot(spec.chart)) return [spec.chart];
  const timeline = isTimeline(spec.labels);
  return CHART_KINDS.filter((kind) => {
    if (kind === spec.chart) return true;
    if (isPlot(kind) || kind === 'stacked' || kind === 'pie') return false;
    if ((kind === 'line' || kind === 'area') && !timeline) return false;
    return Boolean(parseChart({ ...spec, chart: kind }).spec);
  });
}
