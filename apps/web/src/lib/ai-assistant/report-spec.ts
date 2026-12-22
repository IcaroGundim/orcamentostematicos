/** O relatório que o assistente entrega em Word e PDF (puro): formato, conferência e lugar na resposta. */

import { parseAnswer, parseInline, plainText, type AnswerBlock } from './answer-markdown';
import type { ChartBook } from './chart-book';
import { parseChartJson } from './chart-spec';
import type { ToolExecutionOutput } from './harness';
import { mathProblem } from './math-safety';
import { REPORT_FORMAT_LABELS, REPORT_FORMATS, REPORT_TOOL, type Report, type ReportFormat } from './report-format';

const MAX_BODY = 120_000;
const MIN_BODY = 200;
export const MAX_COLUMNS = 9;
const MAX_ROWS = 400;

type Parsed = { report: Report; problem?: undefined } | { report?: undefined; problem: string };

const line = (value: unknown, max: number) =>
  (typeof value === 'string' ? plainText(value.replace(/\s+/g, ' ').trim()).slice(0, max).trim() : '') || undefined;

const inlineProblem = (text: string): string | null => {
  for (const part of parseInline(text)) {
    const problem = part.type === 'math' ? mathProblem(part.text) : part.type === 'strong' || part.type === 'em' ? inlineProblem(part.text) : null;
    if (problem) return problem;
  }
  return null;
};

function blockProblem(block: AnswerBlock): string | null {
  const first = (texts: string[]) => texts.reduce<string | null>((found, text) => found ?? inlineProblem(text), null);
  switch (block.type) {
    case 'chart': {
      const { problem } = parseChartJson(block.text);
      return problem ? `Um gráfico do relatório está com defeito: ${problem}` : null;
    }
    case 'math':
      return mathProblem(block.text);
    case 'table': {
      const name = block.title ?? block.head.map(plainText).join(', ').slice(0, 60);
      if (block.head.length > MAX_COLUMNS) {
        return `A tabela “${name}” tem ${block.head.length} colunas e não cabe na página. Use no máximo ${MAX_COLUMNS}: divida em duas ou troque linhas por colunas.`;
      }
      if (block.rows.length > MAX_ROWS) return `A tabela “${name}” tem ${block.rows.length} linhas. Mostre até ${MAX_ROWS} e some o resto.`;
      return first([...block.head, ...block.rows.flat()]);
    }
    case 'bullets':
    case 'numbers':
      return first(block.items);
    case 'quote':
      return block.blocks.reduce<string | null>((found, item) => found ?? blockProblem(item), null);
    case 'code':
      return null;
    default:
      return inlineProblem(block.text);
  }
}

/** Vale tanto para o que o modelo manda quanto para o que o navegador devolve ao baixar. */
export function parseReport(input: unknown, today: string): Parsed {
  const raw = (typeof input === 'object' && input !== null ? input : {}) as Record<string, unknown>;
  const title = line(raw.title, 160);
  if (!title) return { problem: 'Falta o título (title).' };
  if (typeof raw.body !== 'string' || raw.body.trim().length < MIN_BODY) {
    return { problem: 'Falta o texto do relatório (body), completo e em Markdown. Se ele foi cortado, escreva uma versão mais curta.' };
  }
  if (raw.body.length > MAX_BODY) return { problem: `O relatório passou de ${MAX_BODY} caracteres. Encurte as tabelas ou o texto.` };
  // O título já está na capa.
  const body = raw.body.replace(/\r\n?/g, '\n').trim().replace(/^#{1,2}\s+(.+)\n+/, (whole, first: string) => (line(first, 160) === title ? '' : whole));
  const problem = parseAnswer(body).reduce<string | null>((found, block) => found ?? blockProblem(block), null);
  if (problem) return { problem };
  const asked = (Array.isArray(raw.formats) ? raw.formats : [raw.formats]).map((item) => (item === 'docx' ? 'word' : item));
  const formats = REPORT_FORMATS.filter((format) => asked.includes(format));
  return {
    report: {
      title,
      subtitle: line(raw.subtitle, 240),
      date: typeof raw.date === 'string' && /^20\d\d-(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01])$/.test(raw.date) ? raw.date : today,
      formats: formats.length > 0 ? formats : [...REPORT_FORMATS],
      body,
      ...(Number.isInteger(raw.pages) && (raw.pages as number) > 0 ? { pages: raw.pages as number } : {}),
    },
  };
}

/** Os argumentos que ficam no registro e na tela: o texto do relatório não se repete neles. */
export const visibleArgs = (name: string, args: Record<string, unknown>): Record<string, unknown> =>
  name === REPORT_TOOL ? { title: args.title } : args;

/** Última rodada, sem ferramentas: o modelo escreve o relatório na própria resposta, depois desta marca. */
export const REPORT_MARK = '[[relatorio]]';
const MARK = /^[ \t]*`?\[\[\s*relat[óo]rio(?:\s*:\s*\d+)?\s*\]\]`?[ \t]*$/im;

export interface ReportBook {
  create: (args: Record<string, unknown>) => Promise<ToolExecutionOutput>;
  /** Separa o relatório da resposta. */
  finish: (reply: string) => { reply: string; report?: Report };
}

/** Monta os arquivos uma vez, para saber o que dá para entregar. Nunca lança. */
export type TryReport = (report: Report) => Promise<{ ready: ReportFormat[]; pages?: number }>;

/** Um relatório por resposta: chamar de novo substitui o anterior. */
export function createReportBook({ charts, today, attempt }: { charts: ChartBook; today: string; attempt: TryReport }): ReportBook {
  let latest: Report | undefined;
  const read = (args: Record<string, unknown>): Parsed => {
    const { text, missing } = charts.place(typeof args.body === 'string' ? args.body : '');
    if (missing.length > 0) return { problem: `Não existe o gráfico ${missing.join(', ')}. Crie com create_chart e use o marcador devolvido.` };
    return parseReport({ ...args, body: text }, today);
  };
  return {
    async create(args) {
      const { report, problem } = read(args);
      if (!report) return { data: { error: problem }, summary: problem };
      const { ready, pages } = await attempt(report);
      if (ready.length === 0) {
        const failed = 'O servidor não conseguiu montar o documento. Entregue o conteúdo na própria resposta e avise a pessoa.';
        return { data: { error: failed }, summary: failed };
      }
      const missing = report.formats.filter((format) => !ready.includes(format));
      latest = { ...report, formats: ready, ...(pages ? { pages } : {}) };
      const names = ready.map((format) => REPORT_FORMAT_LABELS[format]).join(' e ');
      return {
        data: {
          ready: true,
          formats: names,
          ...(pages ? { pages } : {}),
          ...(missing.length > 0 ? { warning: `${missing.map((format) => REPORT_FORMAT_LABELS[format]).join(' e ')} não pôde ser gerado agora. Diga isso à pessoa.` } : {}),
          note: 'Relatório pronto. A tela já mostra os botões de baixar: na resposta final, escreva só de 2 a 4 frases com os principais achados, sem repetir o texto nem inventar links.',
        },
        summary: `Relatório pronto em ${names}${pages ? `, ${pages} páginas` : ''}`,
      };
    },
    finish(reply) {
      const at = reply.search(MARK);
      if (at < 0) return { reply: charts.finish(reply), report: latest };
      const [before, after] = [reply.slice(0, at), reply.slice(at).replace(MARK, '').trim()];
      const heading = after.match(/^#{1,2}\s+(.+)\n/);
      const written = !latest && heading ? read({ title: heading[1], body: after.slice(heading[0].length) }).report : undefined;
      const report = latest ?? written;
      const rest = written ? before : `${before}\n${after}`;
      return { reply: charts.finish(rest).trim() || 'O relatório está pronto para baixar.', report };
    },
  };
}
