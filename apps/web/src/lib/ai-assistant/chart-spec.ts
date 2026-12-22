/**
 * O gráfico que o assistente monta (puro): formato, conferência e números em português.
 *
 * O mesmo formato vale para o que a ferramenta `create_chart` recebe, para o bloco
 * ```chart dentro da resposta e para a exportação.
 */

import { isDrawable, isPalette, PALETTE_SIZE, type PaletteId } from './chart-colors';

export const CHART_KINDS = ['line', 'area', 'bar', 'horizontal', 'stacked', 'pie', 'scatter', 'curve'] as const;
export type ChartKind = (typeof CHART_KINDS)[number];

export const CHART_KIND_LABELS: Record<ChartKind, string> = {
  line: 'linhas',
  area: 'área',
  bar: 'colunas',
  horizontal: 'barras',
  stacked: 'barras empilhadas',
  pie: 'pizza',
  scatter: 'dispersão',
  curve: 'curva',
};

export const VALUE_FORMATS = ['reais', 'percentual', 'numero'] as const;
export type ValueFormat = (typeof VALUE_FORMATS)[number];

export interface ChartSeries {
  name: string;
  values: Array<number | null>;
  /** Só em `scatter` e `curve`: a posição horizontal de cada valor. */
  x?: number[];
}

export interface ChartSpec {
  chart: ChartKind;
  title: string;
  subtitle?: string;
  valueFormat: ValueFormat;
  /** Categorias ou períodos; em `scatter`, o nome de cada ponto (opcional). */
  labels: string[];
  series: ChartSeries[];
  xLabel?: string;
  yLabel?: string;
  footnote?: string;
  palette?: PaletteId;
  /** Cores escolhidas pela IA, uma por série (na pizza, uma por fatia, na ordem de `labels`); o que faltar vem da paleta. */
  colors?: Array<string | null>;
}

export const CHART_LIMITS = { series: PALETTE_SIZE, labels: 60, points: 300, slices: 40 } as const;

export const isPlot = (kind: ChartKind) => kind === 'scatter' || kind === 'curve';

type Parsed = { spec: ChartSpec; problem?: undefined } | { spec?: undefined; problem: string };

class Problem extends Error {}
const isObject = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

/** Há programa que manda a lista como texto JSON em vez de lista. */
function listOf(value: unknown): unknown[] | null {
  if (Array.isArray(value)) return value;
  if (typeof value !== 'string') return null;
  try {
    const parsed: unknown = JSON.parse(value);
    return Array.isArray(parsed) ? parsed : null;
  } catch {
    return null;
  }
}

function textOf(value: unknown, max: number): string | undefined {
  if (typeof value !== 'string' && typeof value !== 'number') return undefined;
  const text = String(value).replace(/\s+/g, ' ').trim();
  return text.length > max ? `${text.slice(0, max - 1)}…` : text || undefined;
}

/** Número em texto é recusado: "1.234" seria lido como 1,234 e erraria mil vezes, sem aviso. */
function numbersOf(value: unknown, where: string, allowNull: boolean): Array<number | null> {
  const list = listOf(value);
  if (!list) throw new Problem(`${where} precisa ser uma lista de números.`);
  return list.map((item, i) => {
    if (item === null && allowNull) return null;
    if (typeof item !== 'number' || !Number.isFinite(item)) {
      throw new Problem(
        `${where}[${i}] é ${JSON.stringify(item)}. Mande números puros, sem aspas, "R$", "%" nem separador de milhar (ex.: 1234567.89)${allowNull ? '; use null onde não há dado' : ''}.`,
      );
    }
    return item;
  });
}

function parse(input: unknown): ChartSpec {
  if (!isObject(input)) throw new Problem('O gráfico precisa ser um objeto JSON.');
  const chart = CHART_KINDS.find((kind) => kind === input.chart);
  if (!chart) throw new Problem(`chart inválido. Use um de: ${CHART_KINDS.join(', ')}.`);
  const title = textOf(input.title, 140);
  if (!title) throw new Problem('Falta o título (title).');
  const valueFormat = input.valueFormat === undefined ? 'numero' : VALUE_FORMATS.find((item) => item === input.valueFormat);
  if (!valueFormat) throw new Problem(`valueFormat inválido. Use um de: ${VALUE_FORMATS.join(', ')}.`);

  const plot = isPlot(chart);
  const labels = (listOf(input.labels) ?? []).map((label) => textOf(label, 160) ?? '—');
  const rawSeries = listOf(input.series);
  if (!rawSeries || rawSeries.length === 0) throw new Problem('Falta series: uma lista de { name, values }.');
  if (rawSeries.length > CHART_LIMITS.series) {
    throw new Problem(`São no máximo ${CHART_LIMITS.series} séries. Junte as menores em "Demais" ou divida em dois gráficos.`);
  }

  const series = rawSeries.map((item, i): ChartSeries => {
    if (!isObject(item)) throw new Problem(`series[${i}] precisa ser { name, values }.`);
    const name = textOf(item.name, 80) ?? (rawSeries.length === 1 ? title : `Série ${i + 1}`);
    const values = numbersOf(item.values, `series[${i}].values`, !plot);
    if (!plot) {
      if (values.length !== labels.length) {
        throw new Problem(`series[${i}].values tem ${values.length} valores, mas labels tem ${labels.length}. As duas listas precisam ter o mesmo tamanho.`);
      }
      return { name, values };
    }
    const x = numbersOf(item.x, `series[${i}].x`, false) as number[];
    if (x.length !== values.length) throw new Problem(`series[${i}] tem ${x.length} valores em x e ${values.length} em values.`);
    return { name, values, x };
  });
  if (new Set(series.map((item) => item.name)).size < series.length) throw new Problem('Cada série precisa de um nome diferente.');

  if (!series.some((item) => item.values.some((value) => value !== null))) throw new Problem('Não há nenhum valor para desenhar.');
  if (plot) {
    if (series.reduce((sum, item) => sum + item.values.length, 0) > CHART_LIMITS.points) {
      throw new Problem(`São no máximo ${CHART_LIMITS.points} pontos somando todas as séries.`);
    }
    if (labels.length > 0 && (series.length > 1 || labels.length !== series[0]!.values.length)) {
      throw new Problem('Em scatter e curve, labels dá nome a cada ponto: só vale com uma série e do mesmo tamanho dela.');
    }
  } else if (labels.length > CHART_LIMITS.labels) {
    throw new Problem(`São no máximo ${CHART_LIMITS.labels} itens em labels. Mostre os maiores e some o resto em "Demais".`);
  }
  if ((chart === 'line' || chart === 'area') && labels.length < 2) {
    throw new Problem('Uma linha precisa de pelo menos 2 pontos. Para um valor só, escreva o número no texto.');
  }
  if (chart === 'pie') {
    if (series.length > 1) throw new Problem('Pizza aceita uma série só. Para comparar várias, use stacked.');
    const values = series[0]!.values;
    if (values.some((value) => value !== null && value < 0)) throw new Problem('Pizza não aceita valor negativo. Use horizontal.');
    if (values.filter((value) => value).length < 2) throw new Problem('Pizza precisa de pelo menos 2 partes acima de zero.');
    const total = values.reduce<number>((sum, value) => sum + (value ?? 0), 0);
    if (valueFormat === 'percentual' && Math.abs(total - 100) > 1) {
      throw new Problem(`Os percentuais somam ${decimal(total, 0, 2)}, não 100: não são partes de um todo. Use horizontal.`);
    }
  }

  // Modelo que põe o % no nome e esquece da unidade: "5,2" sairia sem o sinal.
  const rated = valueFormat === 'numero' && series.every((item) => item.name.includes('%'));

  const colors = listOf(input.colors)
    ?.slice(0, chart === 'pie' ? labels.length : series.length)
    .map((color) => (isDrawable(color) ? color.toLowerCase() : null));

  return {
    chart,
    title,
    subtitle: textOf(input.subtitle, 200),
    valueFormat: rated ? 'percentual' : valueFormat,
    labels,
    series,
    xLabel: textOf(input.xLabel, 80),
    yLabel: textOf(input.yLabel, 80),
    footnote: textOf(input.footnote, 300),
    // Cor errada não impede o gráfico: vale a da paleta.
    ...(isPalette(input.palette) ? { palette: input.palette } : {}),
    ...(colors?.some(Boolean) ? { colors } : {}),
  };
}

export function parseChart(input: unknown): Parsed {
  try {
    return { spec: parse(input) };
  } catch (error) {
    if (error instanceof Problem) return { problem: error.message };
    throw error;
  }
}

export function parseChartJson(text: string): Parsed {
  try {
    return parseChart(JSON.parse(text));
  } catch {
    return { problem: 'O bloco do gráfico não é um JSON válido.' };
  }
}

const decimal = (value: number, min: number, max: number) =>
  value.toLocaleString('pt-BR', { minimumFractionDigits: min, maximumFractionDigits: max });
const signed = (value: number, write: (positive: number) => string) => (value < 0 ? `-${write(-value)}` : write(value));

/** Valor inteiro: "R$ 1.234.567,89", "45,2%". */
export function fullValue(value: number, format: ValueFormat): string {
  if (format === 'reais') return signed(value, (positive) => `R$ ${decimal(positive, 2, 2)}`);
  if (format === 'percentual') return `${decimal(value, 0, 2)}%`;
  return decimal(value, 0, Math.abs(value) < 1 ? 4 : 2);
}

const SCALES = [
  [1e9, ' bi'],
  [1e6, ' mi'],
  [1e3, ' mil'],
] as const;

/** Casas decimais que um passo de eixo precisa: 2,5 leva uma; 20, nenhuma. */
function decimalsOf(step: number): number {
  for (let digits = 0; digits < 6; digits += 1) {
    const scaled = step * 10 ** digits;
    if (Math.abs(scaled - Math.round(scaled)) < 1e-6) return digits;
  }
  return 6;
}

/** Escritor curto com a mesma escala para um eixo inteiro: "R$ 200 mi". */
export function shortWriter(format: ValueFormat, largest: number, step?: number): (value: number) => string {
  const [size, suffix] = (format !== 'percentual' && SCALES.find(([scale]) => largest >= (scale === 1e3 ? 1e4 : scale))) || [1, ''];
  const digits = step === undefined ? (size > 1 ? 1 : 2) : decimalsOf(step / size);
  return (value) =>
    signed(value, (positive) => {
      const number = decimal(positive / size, step === undefined || !positive ? 0 : digits, digits);
      return `${format === 'reais' ? 'R$ ' : ''}${number}${positive ? suffix : ''}${format === 'percentual' ? '%' : ''}`;
    });
}

export const shortValue = (value: number, format: ValueFormat) => shortWriter(format, Math.abs(value))(value);

/** Em `scatter` e `curve`: se o eixo horizontal é de anos, que não levam separador de milhar. */
export const hasYears = (spec: ChartSpec) => spec.series.every((item) => item.x?.every((x) => x >= 1900 && x <= 2100));

export const xValue = (value: number, years: boolean) =>
  years ? value.toLocaleString('pt-BR', { useGrouping: false, maximumFractionDigits: 2 }) : decimal(value, 0, 4);

export interface DataTable {
  title: string;
  head: string[];
  rows: Array<Array<string | number | null>>;
}

/** Os números do gráfico em tabela, para "Ver dados" e para a planilha. */
export function chartTable(spec: ChartSpec): DataTable {
  if (isPlot(spec.chart)) {
    const named = spec.labels.length > 0;
    return {
      title: spec.title,
      head: [named ? 'Item' : 'Série', spec.xLabel ?? 'x', spec.yLabel ?? (spec.series.length === 1 ? spec.series[0]!.name : 'y')],
      rows: spec.series.flatMap((item) =>
        item.values.map((value, i) => [named ? spec.labels[i]! : item.name, item.x![i]!, value]),
      ),
    };
  }
  return {
    title: spec.title,
    head: [spec.xLabel ?? 'Item', ...spec.series.map((item) => item.name)],
    rows: spec.labels.map((label, i) => [label, ...spec.series.map((item) => item.values[i]!)]),
  };
}
