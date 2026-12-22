import { DownloadIcon } from 'lucide-react';
import { useState } from 'react';
import { REPORT_FORMAT_LABELS, type Report, type ReportFormat } from '@/lib/ai-assistant/report-format';
import { fileName } from '@/lib/ai-assistant/visual-export';
import { apiResponse } from '@/lib/api';
import { downloadBlob } from '@/lib/export-utils';
import { AnswerBody } from './answer-body';
import styles from './assistant.module.css';

const EXTENSIONS: Record<ReportFormat, string> = { pdf: 'pdf', word: 'docx' };

/** O documento pedido: a capa em miniatura, os botões de baixar e o texto, para ler sem abrir o arquivo. */
export function ReportCard({ report }: { report: Report }) {
  const [busy, setBusy] = useState<ReportFormat | null>(null);
  const [note, setNote] = useState('');
  const [reading, setReading] = useState(false);

  async function download(format: ReportFormat) {
    setBusy(format);
    setNote(`Preparando o ${REPORT_FORMAT_LABELS[format]}`);
    try {
      const response = await apiResponse('/assistant/report', { method: 'POST', body: JSON.stringify({ report, format }) });
      downloadBlob(await response.blob(), `${fileName(report.title)}.${EXTENSIONS[format]}`);
      setNote(`${REPORT_FORMAT_LABELS[format]} baixado`);
    } catch (error) {
      // O navegador descreve queda de rede em inglês, com um TypeError.
      setNote(error instanceof Error && !(error instanceof TypeError) ? error.message : 'A conexão caiu. Tente de novo.');
    } finally {
      setBusy(null);
    }
  }

  return (
    <section className={styles.report} aria-label={`Relatório: ${report.title}`}>
      <div className={styles.reportTop}>
        <div className={styles.reportCover} aria-hidden>
          <i />
          <i />
        </div>
        <div>
          <h3>{report.title}</h3>
          <p>
            {[report.subtitle?.replace(/\.$/, ''), report.pages && `${report.pages} ${report.pages === 1 ? 'página' : 'páginas'}`].filter(Boolean).join(' · ')}
          </p>
          <div className={styles.reportActions}>
            {report.formats.map((format, i) => (
              <button key={format} type="button" className={i === 0 ? styles.toolMain : styles.tool} disabled={busy !== null} onClick={() => void download(format)}>
                <DownloadIcon aria-hidden />
                Baixar {REPORT_FORMAT_LABELS[format]}
              </button>
            ))}
            <button type="button" className={styles.link} aria-expanded={reading} onClick={() => setReading(!reading)}>
              {reading ? 'Fechar o texto' : 'Ler aqui'}
            </button>
          </div>
          <p role="status">{note}</p>
        </div>
      </div>
      {reading && (
        <div className={styles.reportText}>
          <AnswerBody content={report.body} name={report.title} />
        </div>
      )}
    </section>
  );
}
