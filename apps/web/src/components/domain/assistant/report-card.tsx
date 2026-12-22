import { DownloadIcon, PanelRightOpenIcon } from 'lucide-react';
import { useState } from 'react';
import { REPORT_FORMAT_LABELS, type Report, type ReportFormat } from '@/lib/ai-assistant/report-format';
import styles from './assistant.module.css';
import { downloadReport } from './report-file';

/** O documento entregue: a capa em miniatura, abrir ao lado e baixar. */
export function ReportCard({ report, opened, onOpen }: { report: Report; opened: boolean; onOpen: () => void }) {
  const [busy, setBusy] = useState<ReportFormat | null>(null);
  const [note, setNote] = useState('');

  async function download(format: ReportFormat) {
    setBusy(format);
    setNote(`Preparando o ${REPORT_FORMAT_LABELS[format]}`);
    try {
      await downloadReport(report, format);
      setNote(`${REPORT_FORMAT_LABELS[format]} baixado`);
    } catch (error) {
      setNote((error as Error).message);
    } finally {
      setBusy(null);
    }
  }

  return (
    <section className={styles.report} aria-label={`Relatório: ${report.title}`} data-opened={opened}>
      <div className={styles.reportTop}>
        <button type="button" className={styles.reportCover} onClick={onOpen} tabIndex={-1} aria-hidden>
          <i />
          <i />
        </button>
        <div>
          <h3>{report.title}</h3>
          <p>
            {[report.subtitle?.replace(/\.$/, ''), report.pages && `${report.pages} ${report.pages === 1 ? 'página' : 'páginas'}`].filter(Boolean).join(' · ')}
          </p>
          {report.changes && (
            <ul className={styles.reportChanges} aria-label="O que mudou">
              {report.changes.map((change) => (
                <li key={change}>{change}</li>
              ))}
            </ul>
          )}
          <div className={styles.reportActions}>
            <button type="button" className={styles.toolMain} aria-pressed={opened} disabled={opened} onClick={onOpen}>
              <PanelRightOpenIcon aria-hidden />
              {opened ? 'Aberto ao lado' : 'Abrir'}
            </button>
            {report.formats.map((format) => (
              <button key={format} type="button" className={styles.tool} disabled={busy !== null} onClick={() => void download(format)} aria-label={`Baixar em ${REPORT_FORMAT_LABELS[format]}`}>
                <DownloadIcon aria-hidden />
                {REPORT_FORMAT_LABELS[format]}
              </button>
            ))}
          </div>
          <p role="status">{note}</p>
        </div>
      </div>
    </section>
  );
}
