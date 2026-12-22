import { DownloadIcon, PanelRightCloseIcon, PanelRightOpenIcon } from 'lucide-react';
import { useState } from 'react';
import { REPORT_FORMAT_LABELS, type Report, type ReportFormat } from '@/lib/ai-assistant/report-format';
import styles from './assistant.module.css';
import { downloadReport, warmUp } from './report-file';

/** O documento entregue: a capa em miniatura, baixar e, com um clique em qualquer ponto, abrir ou fechar ao lado. */
export function ReportCard({ report, opened, onToggle }: { report: Report; opened: boolean; onToggle: () => void }) {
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
    <section className={styles.report} aria-label={`Relatório: ${report.title}`} data-opened={opened} onPointerEnter={() => warmUp(report)} onFocus={() => warmUp(report)}>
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
          {report.changes && (
            <ul className={styles.reportChanges} aria-label="O que mudou">
              {report.changes.map((change) => (
                <li key={change}>{change}</li>
              ))}
            </ul>
          )}
          <div className={styles.reportActions}>
            {/* A área deste botão cobre o cartão inteiro (CSS); os de baixar ficam por cima. */}
            <button type="button" className={styles.reportToggle} aria-expanded={opened} onClick={onToggle}>
              {opened ? <PanelRightCloseIcon aria-hidden /> : <PanelRightOpenIcon aria-hidden />}
              {opened ? 'Fechar' : 'Abrir'}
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
