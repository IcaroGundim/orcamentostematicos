/** Os gráficos montados numa pergunta e o lugar de cada um na resposta (puro). */

import { parseAnswer } from './answer-markdown';
import { paletteFor } from './chart-colors';
import { CHART_KIND_LABELS, parseChart, parseChartJson, type ChartSpec } from './chart-spec';
import type { ToolExecutionOutput } from './harness';

export const CHART_TOOL = 'create_chart';
/** Um relatório leva vários. */
const MAX_CHARTS = 16;
const MARKER = /[ \t]*`?\[\[\s*gr[áa]fico\s*:\s*(\d+)\s*\]\]`?[ \t]*/gi;

/** Marcador dentro de um bloco de código: sem isto, o gráfico abriria um bloco dentro do outro. */
const FENCED_MARKER = /^[ \t]*(`{3,}|~{3,})[^\n]*\n\s*(\[\[\s*gr[áa]fico\s*:\s*\d+\s*\]\])\s*\n[ \t]*\1[ \t]*$/gim;

const fence = (spec: ChartSpec) => `\n\n\`\`\`chart\n${JSON.stringify(spec)}\n\`\`\`\n\n`;

export interface ChartBook {
  create: (args: Record<string, unknown>) => ToolExecutionOutput;
  /** Põe os gráficos citados num relatório; quem está nele não precisa voltar na resposta. */
  place: (text: string) => { text: string; missing: number[] };
  /** Troca cada marcador pelo gráfico; o que o modelo montou e esqueceu de citar vai para o fim. */
  finish: (reply: string) => string;
}

export function createChartBook(): ChartBook {
  const charts: ChartSpec[] = [];
  const reported = new Set<ChartSpec>();

  /** Troca cada marcador pelo gráfico, uma vez cada. */
  function place(source: string) {
    const placed = new Set<ChartSpec>();
    const missing: number[] = [];
    const text = source.replace(FENCED_MARKER, '$2').replace(MARKER, (_, number: string) => {
      const spec = charts[Number(number) - 1];
      if (!spec) missing.push(Number(number));
      if (!spec || placed.has(spec)) return '';
      placed.add(spec);
      return fence(spec);
    });
    return { text, placed, missing };
  }

  return {
    create(args) {
      const { spec, problem } = parseChart(args);
      if (!spec) return { data: { error: problem }, summary: problem };
      if (charts.length >= MAX_CHARTS) {
        const full = `Já há ${MAX_CHARTS} gráficos nesta resposta. Use os que existem.`;
        return { data: { error: full }, summary: full };
      }
      charts.push(spec.palette ? spec : { ...spec, palette: paletteFor(spec.series.map((item) => item.name)) });
      const marker = `[[grafico:${charts.length}]]`;
      return {
        data: {
          marker,
          note: `Gráfico pronto. Na resposta final, escreva ${marker} sozinho numa linha, no ponto em que ele deve aparecer (num relatório, no texto dele). Não repita os mesmos números em tabela.`,
        },
        summary: `Gráfico de ${CHART_KIND_LABELS[spec.chart]} pronto`,
      };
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
      return (text + forgotten.map(fence).join('')).replace(/\n{3,}/g, '\n\n').trim();
    },
  };
}
