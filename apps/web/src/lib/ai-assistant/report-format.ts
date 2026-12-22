/** O que a tela e o servidor sabem de um relatório (puro e leve: a tela o carrega sempre). */

export const REPORT_TOOL = 'create_report';
export const REPORT_FORMATS = ['pdf', 'word'] as const;
export type ReportFormat = (typeof REPORT_FORMATS)[number];
export const REPORT_FORMAT_LABELS: Record<ReportFormat, string> = { pdf: 'PDF', word: 'Word' };

/** Guarda-se o texto, não o arquivo: Word e PDF são montados na hora de baixar. */
export interface Report {
  title: string;
  subtitle?: string;
  /** AAAA-MM-DD em que foi escrito. */
  date: string;
  formats: ReportFormat[];
  /** Markdown das respostas, com cada gráfico num bloco ```chart. */
  body: string;
  /** Do PDF, quando ele foi montado. */
  pages?: number;
}
