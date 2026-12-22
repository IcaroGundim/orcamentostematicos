import type { Report, ReportFormat } from '@/lib/ai-assistant/report-format';
import { fileName } from '@/lib/ai-assistant/visual-export';
import { apiResponse } from '@/lib/api';
import { downloadBlob } from '@/lib/export-utils';
import { loadReader } from './document-view';

const EXTENSIONS: Record<ReportFormat, string> = { pdf: 'pdf', word: 'docx' };
const TYPES: Record<ReportFormat, string> = { pdf: 'application/pdf', word: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document' };

/** O que já veio do servidor: abrir, trocar de formato e baixar usam o mesmo arquivo. */
const ready = new Map<string, Promise<Blob>>();
const KEEP = 8;

export function reportFile(report: Report, format: ReportFormat): Promise<Blob> {
  const { title, subtitle, date, body } = report;
  const key = JSON.stringify([format, title, subtitle, date, body]);
  const known = ready.get(key);
  if (known) return known;
  const file = apiResponse('/assistant/report', { method: 'POST', body: JSON.stringify({ report, format }) })
    .then((response) => response.arrayBuffer())
    .then((bytes) => new Blob([bytes], { type: TYPES[format] }))
    .catch((error: unknown) => {
      ready.delete(key);
      // O navegador descreve queda de rede em inglês, com um TypeError.
      throw error instanceof Error && !(error instanceof TypeError) ? error : new Error('A conexão caiu. Tente de novo.');
    });
  ready.set(key, file);
  if (ready.size > KEEP) ready.delete(ready.keys().next().value!);
  return file;
}

/** Quem passa o mouse no cartão deve abrir o documento em seguida: ele já vai sendo buscado. */
export function warmUp(report: Report) {
  const format = report.formats[0]!;
  loadReader(format).catch(() => {});
  reportFile(report, format).catch(() => {}); // o erro aparece se a pessoa abrir
}

export async function downloadReport(report: Report, format: ReportFormat): Promise<void> {
  downloadBlob(await reportFile(report, format), `${fileName(report.title)}.${EXTENSIONS[format]}`);
}
