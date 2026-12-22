/** O relatório que o assistente entrega em Word e PDF (puro): formato, conferência e lugar na resposta. */

import { parseAnswer, parseInline, plainText, type AnswerBlock } from './answer-markdown';
import type { ChartBook } from './chart-book';
import { parseChartJson } from './chart-spec';
import type { ToolExecutionOutput } from './harness';
import { mathProblem } from './math-safety';
import { applyEdits, outline, readSection } from './report-edit';
import { REPORT_EDIT_TOOL, REPORT_FORMAT_LABELS, REPORT_FORMATS, REPORT_READ_TOOL, REPORT_TOOL, REPORT_TOOLS, type Report, type ReportFormat } from './report-format';

const MAX_BODY = 120_000;
const MIN_BODY = 200;
export const MAX_COLUMNS = 9;
const MAX_ROWS = 400;

type Parsed = { report: Report; problem?: undefined } | { report?: undefined; problem: string };

const randomId = () => Math.random().toString(36).slice(2, 12);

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

/** O título já está na capa: não se repete no começo do texto. */
const cleanBody = (body: string, title: string) =>
  body.replace(/\r\n?/g, '\n').trim().replace(/^#{1,2}\s+(.+)\n+/, (whole, first: string) => (line(first, 160) === title ? '' : whole));

/** Vale tanto para o que o modelo manda quanto para o que o navegador devolve ao baixar. */
export function parseReport(input: unknown, today: string): Parsed {
  const raw = (typeof input === 'object' && input !== null ? input : {}) as Record<string, unknown>;
  const title = line(raw.title, 160);
  if (!title) return { problem: 'Falta o título (title).' };
  if (typeof raw.body !== 'string' || raw.body.trim().length < MIN_BODY) {
    return { problem: 'Falta o texto do relatório (body), completo e em Markdown. Se ele foi cortado, escreva uma versão mais curta.' };
  }
  if (raw.body.length > MAX_BODY) return { problem: `O relatório passou de ${MAX_BODY} caracteres. Encurte as tabelas ou o texto.` };
  const body = cleanBody(raw.body, title);
  const problem = parseAnswer(body).reduce<string | null>((found, block) => found ?? blockProblem(block), null);
  if (problem) return { problem };
  const asked = (Array.isArray(raw.formats) ? raw.formats : [raw.formats]).map((item) => (item === 'docx' ? 'word' : item === 'latex' || item === 'tex' ? 'pdf' : item));
  const formats = REPORT_FORMATS.filter((format) => asked.includes(format));
  const changes = Array.isArray(raw.changes) ? raw.changes.flatMap((item) => line(item, 200) ?? []).slice(0, 30) : [];
  return {
    report: {
      ...(typeof raw.id === 'string' && /^[\w-]{4,80}$/.test(raw.id) ? { id: raw.id } : {}),
      title,
      subtitle: line(raw.subtitle, 240),
      date: typeof raw.date === 'string' && /^20\d\d-(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01])$/.test(raw.date) ? raw.date : today,
      formats: formats.length > 0 ? formats : [...REPORT_FORMATS],
      body,
      ...(Number.isInteger(raw.pages) && (raw.pages as number) > 0 ? { pages: raw.pages as number } : {}),
      ...(changes.length > 0 ? { changes } : {}),
    },
  };
}

/** Os argumentos que ficam no registro e na tela: o texto do relatório não se repete neles. */
export const visibleArgs = (name: string, args: Record<string, unknown>): Record<string, unknown> => {
  if (!REPORT_TOOLS.includes(name)) return args;
  const kept = name === REPORT_READ_TOOL ? 'section' : 'title';
  return args[kept] ? { [kept]: args[kept] } : {};
};

/** Última rodada, sem ferramentas: o modelo escreve o relatório na própria resposta, depois desta marca. */
export const REPORT_MARK = '[[relatorio]]';
const MARK = /^[ \t]*`?\[\[\s*relat[óo]rio(?:\s*:\s*\d+)?\s*\]\]`?[ \t]*$/im;

/** Cabe na resposta de uma consulta, que corta o que passa de 24 mil. */
const MAX_READ = 16_000;

export interface ReportBook {
  create: (args: Record<string, unknown>) => Promise<ToolExecutionOutput>;
  /** O texto do relatório aberto, inteiro ou uma seção, com os marcadores no lugar dos gráficos. */
  read: (args: Record<string, unknown>) => Promise<ToolExecutionOutput>;
  /** Muda só os trechos pedidos. */
  edit: (args: Record<string, unknown>) => Promise<ToolExecutionOutput>;
  /** O que dizer ao modelo sobre o relatório aberto; `null` quando não há. */
  brief: () => string | null;
  /** Separa o relatório da resposta. */
  finish: (reply: string) => { reply: string; report?: Report };
}

/** Monta os arquivos uma vez, para saber o que dá para entregar. Nunca lança. */
export type TryReport = (report: Report) => Promise<{ ready: ReportFormat[]; pages?: number }>;

const names = (formats: readonly ReportFormat[]) => formats.map((format) => REPORT_FORMAT_LABELS[format]).join(' e ');
const refused = (problem: string): ToolExecutionOutput => ({ data: { error: problem }, summary: problem });

/** Corta no fim de um parágrafo. */
function pieces(text: string): string[] {
  const out: string[] = [];
  let rest = text;
  while (rest.length > MAX_READ) {
    const at = rest.lastIndexOf('\n', MAX_READ);
    const end = at > MAX_READ / 2 ? at : MAX_READ;
    out.push(rest.slice(0, end));
    rest = rest.slice(end);
  }
  return [...out, rest];
}

/**
 * Um relatório por resposta. `base` é o que está aberto na conversa: ele só volta na resposta se
 * for alterado, e as mudanças valem sobre ele sem reescrever o resto.
 */
export function createReportBook({ charts, today, attempt, base }: { charts: ChartBook; today: string; attempt: TryReport; base?: Report }): ReportBook {
  /** O relatório em que se mexe, com os marcadores no lugar dos gráficos. */
  let open: Report | undefined = base && { ...base, body: charts.adopt(base.body) };
  /** O que esta resposta entrega. */
  let latest: Report | undefined;
  /** Nasceu nesta resposta: corrigi-lo ainda não é mudar uma versão entregue. */
  let brandNew = false;
  /** Um de cada vez: duas mudanças na mesma rodada não podem se perder uma da outra. */
  let line: Promise<unknown> = Promise.resolve();
  const inLine = <T>(work: () => Promise<T>): Promise<T> => {
    const next = line.then(work);
    line = next.catch(() => {});
    return next;
  };

  const placed = (args: Record<string, unknown>): Parsed => {
    const { text, missing } = charts.place(typeof args.body === 'string' ? args.body : '');
    if (missing.length > 0) return { problem: `Não existe o gráfico ${missing.join(', ')}. Crie com create_chart e use o marcador devolvido.` };
    return parseReport({ ...args, body: text }, today);
  };

  /** Confere, monta os arquivos e, se deu certo, passa a ser o relatório aberto. */
  async function deliver(draft: Record<string, unknown>, note: string): Promise<ToolExecutionOutput> {
    const { report, problem } = placed(draft);
    if (!report) return refused(problem);
    const { ready, pages } = await attempt(report);
    if (ready.length === 0) return refused('O servidor não conseguiu montar o documento. Entregue o conteúdo na própria resposta e avise a pessoa.');
    const missing = report.formats.filter((format) => !ready.includes(format));
    latest = { ...report, formats: ready, pages };
    open = { ...latest, body: cleanBody(draft.body as string, report.title) };
    const changes = report.changes?.length ?? 0;
    return {
      data: {
        ready: true,
        formats: names(ready),
        ...(pages ? { pages } : {}),
        ...(changes > 0 ? { changes: report.changes } : {}),
        ...(missing.length > 0 ? { warning: `${names(missing)} não pôde ser gerado agora. Diga isso à pessoa.` } : {}),
        note,
      },
      summary: `${changes > 0 ? `${changes === 1 ? '1 mudança feita' : `${changes} mudanças feitas`}, pronto` : 'Relatório pronto'} em ${names(ready)}${pages ? `, ${pages} ${pages === 1 ? 'página' : 'páginas'}` : ''}`,
    };
  }

  const NONE = 'Não há relatório nesta conversa. Para fazer um, use create_report.';
  return {
    create: (args) =>
      inLine(async () => {
        const { title, subtitle, formats, body } = args;
        const made = await deliver(
          { title, subtitle, formats, body, id: randomId() },
          'Relatório pronto. A tela já o abre ao lado e mostra os botões de baixar: na resposta final, escreva só de 2 a 4 frases com os principais achados, sem repetir o texto nem inventar links.',
        );
        brandNew ||= latest !== undefined;
        return made;
      }),
    read: (args) =>
      inLine(async () => {
        if (!open) return refused(NONE);
        const asked = typeof args.section === 'string' ? args.section.trim() : '';
        const found = asked ? readSection(open.body, asked) : { text: open.body };
        if ('problem' in found) return refused(found.problem);
        const parts = pieces(found.text);
        const part = Math.min(parts.length, Math.max(1, Math.trunc(Number(args.part)) || 1));
        return {
          data: {
            title: open.title,
            ...(open.subtitle ? { subtitle: open.subtitle } : {}),
            sections: outline(open.body),
            text: parts[part - 1],
            ...(parts.length > 1 ? { part, parts: parts.length, note: `Texto em ${parts.length} partes: peça as outras com part.` } : {}),
          },
          summary: asked ? `Seção “${asked}” lida` : 'Texto lido',
        };
      }),
    edit: (args) =>
      inLine(async () => {
        if (!open) return refused(NONE);
        const given = (key: string) => typeof args[key] === 'string' && (args[key] as string).trim() !== '';
        const done = applyEdits(open.body, args.edits ?? []);
        if ('problem' in done) return refused(done.problem);
        const cover = [
          ...(given('title') && args.title !== open.title ? ['Título da capa'] : []),
          ...(given('subtitle') && args.subtitle !== open.subtitle ? ['Linha de apoio da capa'] : []),
        ];
        const formats = Array.isArray(args.formats) && args.formats.length > 0 ? args.formats : open.formats;
        const added = REPORT_FORMATS.filter((format) => formats.includes(format) && !open!.formats.includes(format));
        const now = [...cover, ...done.changes, ...added.map((format) => `Versão em ${REPORT_FORMAT_LABELS[format]}`)];
        if (now.length === 0) return refused('Nenhuma mudança: mande `edits`, `title`, `subtitle` ou `formats`.');
        return deliver(
          {
            ...open,
            id: open.id ?? randomId(),
            title: given('title') ? args.title : open.title,
            subtitle: given('subtitle') ? args.subtitle : open.subtitle,
            // O formato que já existia continua; o pedido se soma a ele.
            formats: REPORT_FORMATS.filter((format) => open!.formats.includes(format) || formats.includes(format)),
            body: done.body,
            // Só o que mudou nesta resposta, mesmo que em várias chamadas.
            changes: brandNew ? [] : [...(latest?.changes ?? []), ...now],
          },
          'Mudança feita; o resto do relatório ficou igual. A tela já mostra a versão nova ao lado: na resposta final, diga em 1 ou 2 frases o que mudou.',
        );
      }),
    brief() {
      if (!open) return null;
      return [
        `Há um relatório aberto ao lado da conversa: “${open.title}”${open.subtitle ? ` (${open.subtitle})` : ''}, em ${names(open.formats)}.`,
        `Seções: ${outline(open.body).join('; ') || 'nenhuma'}.`,
        `Pedido de mudança nele ("troque", "acrescente", "tire", "resuma", "no relatório…"): leia o que precisa com \`${REPORT_READ_TOOL}\` e mude só os trechos com \`${REPORT_EDIT_TOOL}\`. Nunca o refaça com \`${REPORT_TOOL}\`, que é para um relatório novo.`,
      ].join('\n');
    },
    finish(reply) {
      const at = reply.search(MARK);
      if (at < 0) return { reply: charts.finish(reply), report: latest };
      const [before, after] = [reply.slice(0, at), reply.slice(at).replace(MARK, '').trim()];
      const heading = after.match(/^#{1,2}\s+(.+)\n/);
      const written = !latest && heading ? placed({ id: randomId(), title: heading[1], body: after.slice(heading[0].length) }).report : undefined;
      const report = latest ?? written;
      const rest = written ? before : `${before}\n${after}`;
      return { reply: charts.finish(rest).trim() || 'O relatório está pronto para baixar.', report };
    },
  };
}
