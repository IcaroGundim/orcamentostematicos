import 'server-only';

import { createHash } from 'node:crypto';
import { REPORT_FORMATS, type Report, type ReportFormat } from '@/lib/ai-assistant/report-format';
import { PdfUnavailable, reportPdf } from './pdf';
import { reportWord } from './word';

export { PdfUnavailable };

export interface ReportFile {
  file: Buffer;
  /** Só no PDF. */
  pages?: number;
}

/** Quem pediu costuma baixar logo depois: o arquivo da conferência já serve. */
const KEEP = 24;
const MAX_WAITING = 12;
const files = new Map<string, Promise<ReportFile>>();

/** O LaTeX ocupa um processador inteiro: dois por vez, os outros esperam. */
const AT_ONCE = 2;
let running = 0;
const queue: Array<() => void> = [];
async function inTurn<T>(work: () => Promise<T>): Promise<T> {
  if (running >= AT_ONCE) {
    if (queue.length >= MAX_WAITING) throw new Error('O servidor está montando outros documentos. Tente em instantes.');
    // Quem termina passa a vez, sem devolver a vaga.
    await new Promise<void>((resolve) => queue.push(resolve));
  } else running += 1;
  try {
    return await work();
  } finally {
    const next = queue.shift();
    if (next) next();
    else running -= 1;
  }
}

export function buildReport(report: Report, format: ReportFormat): Promise<ReportFile> {
  const { title, subtitle, date, body } = report;
  const key = createHash('sha256').update(JSON.stringify([format, title, subtitle, date, body])).digest('hex');
  const known = files.get(key);
  if (known) return known;
  const made = inTurn(async (): Promise<ReportFile> => (format === 'pdf' ? reportPdf(report) : { file: await reportWord(report) }));
  files.set(key, made);
  // Falha não fica guardada: pode ter sido do momento.
  made.catch(() => files.delete(key));
  if (files.size > KEEP) files.delete(files.keys().next().value!);
  return made;
}

/** Monta o que foi pedido e diz o que saiu. Se só o PDF foi pedido e falhou, entrega em Word. */
export async function tryReport(report: Report): Promise<{ ready: ReportFormat[]; pages?: number }> {
  const attempt = async (format: ReportFormat) => {
    try {
      return { format, pages: (await buildReport(report, format)).pages };
    } catch (error) {
      console.error(`[relatorio] ${format}:`, error instanceof Error ? error.message : error);
      return null;
    }
  };
  let done = (await Promise.all(REPORT_FORMATS.filter((format) => report.formats.includes(format)).map(attempt))).filter((item) => item !== null);
  if (done.length === 0 && !report.formats.includes('word')) done = [await attempt('word')].filter((item) => item !== null);
  return { ready: done.map((item) => item.format), pages: done.find((item) => item.pages)?.pages };
}
