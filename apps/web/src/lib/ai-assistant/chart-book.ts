/** Os gráficos montados numa pergunta e o lugar de cada um na resposta (puro). */

import { parseAnswer } from './answer-markdown';
import { PALETTE_SIZE, paletteFor, readable } from './chart-colors';
import { CHART_KIND_LABELS, parseChart, parseChartJson, type ChartSpec } from './chart-spec';
import type { ToolExecutionOutput } from './harness';

export const CHART_TOOL = 'create_chart';
/** Um relatório leva vários. */
const MAX_CHARTS = 16;
const MARKER = /[ \t]*`?\[\[\s*gr[áa]fico\s*:\s*(\d+)\s*\]\]`?[ \t]*/gi;

/** Marcador dentro de um bloco de código: sem isto, o gráfico abriria um bloco dentro do outro. */
const FENCED_MARKER = /^[ \t]*(`{3,}|~{3,})[^\n]*\n\s*(\[\[\s*gr[áa]fico\s*:\s*\d+\s*\]\])\s*\n[ \t]*\1[ \t]*$/gim;

const FENCED_CHART = /^```chart\n(.*)\n```$/gm;
const inFence = (json: string) => `\`\`\`chart\n${json}\n\`\`\``;

/** As cores saem decididas daqui: a tela e os documentos só as repetem. */
function painted(spec: ChartSpec): ChartSpec {
  const palette = spec.palette ?? paletteFor(spec.series.map((item) => item.name));
  if (!spec.colors) return { ...spec, palette };
  if (spec.chart !== 'pie') return { ...spec, palette, colors: readable(spec.colors, spec.series.length, palette) };
  // Na pizza, vizinhas são as fatias em ordem de valor, e não a ordem de `labels`.
  const value = (i: number) => spec.series[0]!.values[i] ?? 0;
  const order = spec.labels.map((_, i) => i).sort((a, b) => value(b) - value(a));
  const inOrder = readable(order.map((i) => spec.colors![i]), Math.min(order.length, PALETTE_SIZE), palette);
  const colors: Array<string | null> = spec.labels.map(() => null);
  inOrder.forEach((color, at) => (colors[order[at]!] = color));
  return { ...spec, palette, colors };
}

export interface ChartBook {
  create: (args: Record<string, unknown>) => ToolExecutionOutput;
  /** Põe os gráficos citados num relatório; quem está nele não precisa voltar na resposta. */
  place: (text: string) => { text: string; missing: number[] };
  /** Traz os gráficos de um relatório já entregue e devolve o texto com os marcadores no lugar deles. */
  adopt: (body: string) => string;
  /** Troca cada marcador pelo gráfico; o que o modelo montou e esqueceu de citar vai para o fim. */
  finish: (reply: string) => string;
}

export function createChartBook(): ChartBook {
  const charts: ChartSpec[] = [];
  const reported = new Set<ChartSpec>();
  /** Como veio escrito no relatório: quem não mudou volta igual, letra por letra. */
  const written = new Map<ChartSpec, string>();
  let adopted = 0;
  const fence = (spec: ChartSpec) => inFence(written.get(spec) ?? JSON.stringify(spec));

  /** Troca cada marcador pelo gráfico, uma vez cada. */
  function place(source: string) {
    const placed = new Set<ChartSpec>();
    const missing: number[] = [];
    const text = source.replace(FENCED_MARKER, '$2').replace(MARKER, (whole: string, number: string, at: number, all: string) => {
      const spec = charts[Number(number) - 1];
      if (!spec) missing.push(Number(number));
      if (!spec || placed.has(spec)) return '';
      placed.add(spec);
      // Sozinho na linha, o gráfico entra no lugar exato do marcador; no meio do texto, abre espaço.
      const alone = [all[at - 1], all[at + whole.length]].map((char) => (char === undefined || char === '\n' ? '' : '\n\n'));
      return `${alone[0]}${fence(spec)}${alone[1]}`;
    });
    return { text, placed, missing };
  }

  return {
    create(args) {
      const { spec, problem } = parseChart(args);
      if (!spec) return { data: { error: problem }, summary: problem };
      if (charts.length - adopted >= MAX_CHARTS) {
        const full = `Já há ${MAX_CHARTS} gráficos nesta resposta. Use os que existem.`;
        return { data: { error: full }, summary: full };
      }
      charts.push(painted(spec));
      const marker = `[[grafico:${charts.length}]]`;
      return {
        data: {
          marker,
          note: `Gráfico pronto. Na resposta final, escreva ${marker} sozinho numa linha, no ponto em que ele deve aparecer (num relatório, no texto dele). Não repita os mesmos números em tabela.`,
        },
        summary: `Gráfico de ${CHART_KIND_LABELS[spec.chart]} pronto`,
      };
    },
    adopt(body) {
      const { length } = charts;
      const text = body.replace(FENCED_CHART, (whole, json: string) => {
        const { spec } = parseChartJson(json);
        if (!spec) return whole;
        charts.push(spec);
        written.set(spec, json);
        reported.add(spec);
        return `[[grafico:${charts.length}]]`;
      });
      adopted += charts.length - length;
      return text;
    },
    place(source) {
      const { text, placed, missing } = place(source);
      placed.forEach((spec) => reported.add(spec));
      return { text, missing };
    },
    finish(reply) {
      const { text } = place(reply);
      // O modelo também pode ter escrito o bloco por conta própria. Mesmo título ou mesmos
      // números são outra versão do mesmo gráfico: não aparecem duas vezes.
      const shown = parseAnswer(text).flatMap((block) => (block.type === 'chart' ? (parseChartJson(block.text).spec ?? []) : []));
      const numbers = (spec: ChartSpec) => JSON.stringify(spec.series.map((item) => item.values));
      const forgotten = [...new Map(charts.filter((spec) => !reported.has(spec)).map((spec) => [spec.title, spec])).values()].filter(
        (spec) => !shown.some((other) => other.title === spec.title || numbers(other) === numbers(spec)),
      );
      return (text + forgotten.map((spec) => `\n\n${fence(spec)}`).join('')).replace(/\n{3,}/g, '\n\n').trim();
    },
  };
}
