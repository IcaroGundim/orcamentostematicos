/** O texto do relatório em partes prontas para paginar, iguais no PDF e no Word (puro). */

import { keepTogether, numericColumns, parseAnswer, plainText, type AnswerBlock } from '@/lib/ai-assistant/answer-markdown';
import { parseChartJson, type ChartSpec } from '@/lib/ai-assistant/chart-spec';
import type { Report } from '@/lib/ai-assistant/report-format';
import { isTotal } from '@/lib/ai-assistant/table-view';

export interface TableLayout {
  head: string[];
  rows: string[][];
  numeric: boolean[];
  /** Linhas de total, em destaque. */
  totals: boolean[];
  /** Parte da largura da página de cada coluna; somam 1. */
  shares: number[];
  /** Corpo da letra e folga de cada lado da célula, em pontos. */
  size: number;
  padding: number;
}

export type ReportPart =
  | { type: 'heading'; level: 1 | 2 | 3; number: string; text: string }
  | { type: 'chart'; spec: ChartSpec }
  | { type: 'table'; table: TableLayout }
  | { type: 'quote'; parts: ReportPart[] }
  | Extract<AnswerBlock, { type: 'paragraph' | 'math' | 'code' | 'bullets' | 'numbers' }>;

/** Largura do texto na página A4, em pontos, e a folga de cada lado de uma célula. */
export const PAGE_WIDTH = 453;
export const CELL_PADDING = 5;
const TIGHT_PADDING = 3;

type Measure = (text: string, size: number, weight?: number) => number;

/** Colunas do tamanho do conteúdo: número nunca quebra; o que sobra vai para os textos longos. */
export function layoutTable(names: string[], rows: string[][], measure: Measure): TableLayout {
  let head = names;
  let cells = rows.map((row) => head.map((_, i) => row[i] ?? ''));
  const numeric = numericColumns(cells.map((row) => row.map(plainText)), head.length);
  let padding = CELL_PADDING;
  let room = PAGE_WIDTH - head.length * padding * 2;
  const words = (text: string) => plainText(text).split(/\s+/);
  const widest = (list: number[]) => Math.max(8, ...list) + 1;

  let size = 9;
  let least: number[] = [];
  let wanted: number[] = [];
  const sum = (list: number[]) => list.reduce((total, item) => total + item, 0);
  const measureAt = (next: number) => {
    size = next;
    const whole = head.map((_, i) => widest(cells.map((row) => measure(keepTogether(plainText(row[i]!)), size, 600))));
    least = head.map((name, i) => {
      const longest = widest([...words(name).map((word) => measure(word, size, 600)), ...(numeric[i] ? [] : cells.flatMap((row) => words(row[i]!).map((word) => measure(word, size, 600))))]);
      return numeric[i] ? Math.max(whole[i]!, longest) : Math.min(longest, room * 0.4);
    });
    wanted = head.map((name, i) => Math.max(least[i]!, whole[i]!, Math.min(measure(plainText(name), size, 600) + 1, room * 0.3)));
  };
  // A letra diminui até o texto ter um espaço razoável ao lado dos números.
  const comfortable = () => sum(least.map((item, i) => (numeric[i] ? item : Math.max(item, Math.min(wanted[i]!, room * 0.27))))) <= room;
  const shrink = () => {
    for (const option of [9, 8.5, 8, 7.5, 7]) {
      measureAt(option);
      if (comfortable()) break;
    }
  };
  shrink();
  if (sum(least) > room) {
    // Tabela larga: o "R$" sai das células e vai para o cabeçalho.
    const reais = head.map((_, i) => numeric[i] && cells.every((row) => /^(\*\*)?R\$|^[-–—]?$/.test(row[i]!)));
    cells = cells.map((row) => row.map((cell, i) => (reais[i] ? cell.replace(/^(\*\*)?R\$\s*/, '$1') : cell)));
    head = head.map((name, i) => (reais[i] ? `${name} (R$)` : name));
    shrink();
  }
  if (sum(least) > room) {
    padding = TIGHT_PADDING;
    room = PAGE_WIDTH - head.length * padding * 2;
    measureAt(Math.max(5.5, Math.min(7, Math.floor((70 * room) / sum(least)) / 10)));
  }
  let widths: number[];
  if (sum(wanted) <= room) {
    // Sobra espaço: a tabela ocupa a página inteira, com a folga repartida por igual.
    const extra = (room - sum(wanted)) / head.length;
    widths = wanted.map((item) => item + extra);
  } else if (sum(least) <= room) {
    const [extra, hunger] = [room - sum(least), wanted.map((item, i) => item - least[i]!)];
    widths = least.map((item, i) => item + (extra * hunger[i]!) / sum(hunger));
  } else {
    widths = least.map((item) => (item * room) / sum(least));
  }
  return {
    head,
    rows: cells,
    numeric,
    totals: cells.map((row) => isTotal(row.map(plainText))),
    shares: widths.map((item) => (item + padding * 2) / PAGE_WIDTH),
    size,
    padding,
  };
}

/** "1. Introdução" e "2.3 Folha" já vêm numerados de alguns modelos; "2024 em números" não. */
const unnumbered = (text: string) => text.replace(/^(\*\*)?\d{1,2}(?:\.\d{1,2})*(?:[.)]\s+|(?<=\.\d{1,2})\s+)/, '$1');

export function reportParts(report: Report, measure: Measure): ReportPart[] {
  const blocks = parseAnswer(report.body);
  const levels = [...new Set(blocks.flatMap((block) => (block.type === 'heading' ? [block.level] : [])))].sort();
  const count = [0, 0, 0];

  const convert = (block: AnswerBlock): ReportPart[] => {
    switch (block.type) {
      case 'heading': {
        const level = Math.min(3, Math.max(0, levels.indexOf(block.level)) + 1) as 1 | 2 | 3;
        count[level - 1]! += 1;
        count.fill(0, level);
        return [{ type: 'heading', level, number: count.slice(0, level).join('.'), text: unnumbered(plainText(block.text)).trim() || block.text }];
      }
      case 'chart': {
        const { spec } = parseChartJson(block.text);
        return spec ? [{ type: 'chart', spec }] : [];
      }
      case 'table':
        return [{ type: 'table', table: layoutTable(block.head, block.rows, measure) }];
      case 'quote':
        return [{ type: 'quote', parts: block.blocks.flatMap((item) => (item.type === 'heading' ? [{ type: 'paragraph' as const, text: `**${plainText(item.text)}**` }] : convert(item))) }];
      default:
        return [block];
    }
  };
  return blocks.flatMap(convert);
}

/** Aspas retas viram aspas de texto. */
export const typographic = (text: string) => text.replace(/(^|[\s([{“\u00a0—-])"(?=\S)/g, '$1“').replace(/"/g, '”');

export const hasContents = (parts: ReportPart[]) => parts.filter((part) => part.type === 'heading' && part.level === 1).length >= 4;

export const longDate = (iso: string) =>
  new Date(`${iso}T12:00:00Z`).toLocaleDateString('pt-BR', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' });

export const ISSUER = ['Governo do Estado do Acre', 'Secretaria de Estado de Planejamento'] as const;
export const ORIGIN = 'Elaborado com o Assistente de Orçamento, a partir dos dados do Sistema de Orçamentos Temáticos.';
export const COLORS = { green: '#286540', deep: '#1f5434', mint: '#cfe4d5', pale: '#ebf4ed', line: '#d8e5db', ink: '#17201a', soft: '#536058' } as const;
