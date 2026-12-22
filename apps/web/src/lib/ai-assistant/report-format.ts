/** O que a tela e o servidor sabem de um relatório (puro e leve: a tela o carrega sempre). */

export const REPORT_TOOL = 'create_report';
export const REPORT_READ_TOOL = 'read_report';
export const REPORT_EDIT_TOOL = 'edit_report';
/** Mexer no documento não é consultar uma base. */
export const REPORT_TOOLS: readonly string[] = [REPORT_TOOL, REPORT_READ_TOOL, REPORT_EDIT_TOOL];
export const REPORT_FORMATS = ['pdf', 'word'] as const;
export type ReportFormat = (typeof REPORT_FORMATS)[number];
export const REPORT_FORMAT_LABELS: Record<ReportFormat, string> = { pdf: 'PDF', word: 'Word' };

/** Guarda-se o texto, não o arquivo: Word e PDF são montados na hora de baixar. */
export interface Report {
  /** O mesmo em todas as versões de um documento. Os primeiros relatórios não têm. */
  id?: string;
  title: string;
  subtitle?: string;
  /** AAAA-MM-DD em que foi escrito. */
  date: string;
  formats: ReportFormat[];
  /** Markdown das respostas, com cada gráfico num bloco ```chart. */
  body: string;
  /** Do PDF, quando ele foi montado. */
  pages?: number;
  /** O que esta versão mudou em relação à anterior; vazio na primeira. */
  changes?: string[];
}
