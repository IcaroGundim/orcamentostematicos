'use client';

import { ArrowLeftIcon, ChevronLeftIcon, ChevronRightIcon, DownloadIcon, PencilLineIcon, XIcon } from 'lucide-react';
import { useCallback, useEffect, useRef, useState } from 'react';
import { REPORT_FORMAT_LABELS, type ReportFormat } from '@/lib/ai-assistant/report-format';
import type { ReportVersion } from '@/lib/ai-assistant/report-versions';
import styles from './assistant.module.css';
import { pdfView, wordView, type DocumentView } from './document-view';
import { downloadReport, reportFile } from './report-file';

/** Folga de cada lado da página, e a largura em que uma folha A4 já se lê bem. */
const SIDE = 16;
const WIDEST = 900;
const MAX_PASSAGE = 600;

const cleaned = (text: string) => text.replace(/(\p{L})-\s*\n\s*(\p{Ll})/gu, '$1$2').replace(/\s+/g, ' ').trim();

export interface ReportPanelProps {
  versions: ReportVersion[];
  /** Resposta que entregou a versão na tela. */
  turn: string;
  onVersion: (turn: string) => void;
  onClose: () => void;
  /** Leva um pedido pronto para o campo de pergunta. */
  onAsk: (question: string) => void;
}

/** O documento aberto ao lado da conversa: o arquivo de verdade, em PDF ou Word. */
export function ReportPanel({ versions, turn, onVersion, onClose, onAsk }: ReportPanelProps) {
  const index = Math.max(0, versions.findIndex((item) => item.turn === turn));
  const { report } = versions[index]!;
  const [wanted, setWanted] = useState<ReportFormat>('pdf');
  const format = report.formats.includes(wanted) ? wanted : report.formats[0]!;
  const [state, setState] = useState<'loading' | 'ready' | { error: string }>('loading');
  const [attempt, setAttempt] = useState(0);
  const [saving, setSaving] = useState(false);
  const [note, setNote] = useState('');
  const [passage, setPassage] = useState('');

  const scrollerRef = useRef<HTMLDivElement | null>(null);
  const viewRef = useRef<{ view: DocumentView; format: ReportFormat; id?: string } | null>(null);
  const backRef = useRef<HTMLButtonElement | null>(null);

  const pageWidth = () => Math.max(200, Math.min(WIDEST, scrollerRef.current!.clientWidth - SIDE * 2));

  useEffect(() => {
    let left = false;
    const scroller = scrollerRef.current!;
    setState('loading');
    setPassage('');
    setNote('');
    (async () => {
      const file = await reportFile(report, format);
      if (left) return;
      const view = format === 'pdf' ? await pdfView(file, scroller, pageWidth()) : await wordView(file, pageWidth());
      const old = viewRef.current;
      // A versão nova abre no ponto em que se estava lendo a anterior.
      const top = old && old.format === format && old.id === report.id ? scroller.scrollTop : 0;
      if (!left) await view.prepare(top, scroller.clientHeight);
      if (left) return view.destroy();
      view.resize(pageWidth());
      scroller.replaceChildren(view.element);
      scroller.scrollTop = top;
      old?.view.destroy();
      viewRef.current = { view, format, id: report.id };
      setState('ready');
    })().catch((error: unknown) => {
      if (left) return;
      console.error('[relatorio]', error);
      const message = error instanceof Error && /[ãçéíó]|conexão|servidor/i.test(error.message) ? error.message : 'Não foi possível abrir o documento aqui.';
      setState({ error: message });
    });
    return () => {
      left = true;
    };
  }, [report, format, attempt]);

  useEffect(() => {
    const scroller = scrollerRef.current!;
    const watch = new ResizeObserver(() => viewRef.current?.view.resize(pageWidth()));
    watch.observe(scroller);
    // Em tela estreita o documento cobre a conversa, e o foco vem junto.
    if (backRef.current && backRef.current.offsetParent !== null) backRef.current.focus();
    return () => {
      watch.disconnect();
      viewRef.current?.view.destroy();
      viewRef.current = null;
    };
  }, []);

  const readSelection = useCallback(() => {
    // A seleção só fica pronta depois do evento.
    setTimeout(() => setPassage(cleaned(viewRef.current?.view.selection() ?? '').slice(0, MAX_PASSAGE)), 0);
  }, []);

  async function save() {
    setSaving(true);
    setNote('');
    try {
      await downloadReport(report, format);
    } catch (error) {
      setNote((error as Error).message);
    } finally {
      setSaving(false);
    }
  }

  return (
    <section className={`${styles.doc} ${styles.onGreen}`} aria-label={`Documento: ${report.title}`} data-document>
      <header className={styles.docHead}>
        <button ref={backRef} type="button" className={`${styles.round} ${styles.docBack}`} onClick={onClose} aria-label="Voltar à conversa" title="Voltar à conversa">
          <ArrowLeftIcon />
        </button>
        <h2 title={report.title}>{report.title}</h2>
        {versions.length > 1 && (
          <div className={styles.docVersions}>
            <button type="button" disabled={index === 0} onClick={() => onVersion(versions[index - 1]!.turn)} aria-label="Versão anterior" title="Versão anterior">
              <ChevronLeftIcon />
            </button>
            <span role="status">
              Versão {index + 1} de {versions.length}
            </span>
            <button type="button" disabled={index === versions.length - 1} onClick={() => onVersion(versions[index + 1]!.turn)} aria-label="Próxima versão" title="Próxima versão">
              <ChevronRightIcon />
            </button>
          </div>
        )}
        {report.formats.length > 1 && (
          <div className={styles.docFormats} role="group" aria-label="Formato">
            {report.formats.map((item) => (
              <button key={item} type="button" aria-pressed={item === format} onClick={() => setWanted(item)}>
                {REPORT_FORMAT_LABELS[item]}
              </button>
            ))}
          </div>
        )}
        <button type="button" className={styles.docSave} disabled={saving} onClick={() => void save()} title={`Baixar em ${REPORT_FORMAT_LABELS[format]}`}>
          <DownloadIcon />
          <span>Baixar</span>
        </button>
        <button type="button" className={`${styles.round} ${styles.docClose}`} onClick={onClose} aria-label="Fechar o documento" title="Fechar o documento">
          <XIcon />
        </button>
      </header>
      <div className={styles.docStage}>
        <div
          ref={scrollerRef}
          className={styles.pages}
          tabIndex={0}
          role="document"
          aria-busy={state === 'loading'}
          data-stale={state !== 'ready'}
          onPointerUp={readSelection}
          onKeyUp={readSelection}
        />
        {state === 'loading' && (
          <p role="status" className={styles.docNote}>
            <i className={styles.ring} aria-hidden /> Abrindo o {REPORT_FORMAT_LABELS[format]}
          </p>
        )}
        {typeof state === 'object' && (
          <p role="alert" className={styles.docNote}>
            {state.error}{' '}
            <button type="button" className={styles.link} onClick={() => setAttempt((n) => n + 1)}>
              Tentar de novo
            </button>
          </p>
        )}
        {note && (
          <p role="alert" className={styles.docNote}>
            {note}
          </p>
        )}
        {state === 'ready' && passage.length > 2 && (
          <button
            type="button"
            className={styles.docAsk}
            // Sem isto o clique desfaria a seleção antes de usá-la.
            onPointerDown={(event) => event.preventDefault()}
            onClick={() => {
              onAsk(`Neste trecho do relatório: “${passage}”\n`);
              setPassage('');
            }}
          >
            <PencilLineIcon />
            Pedir mudança neste trecho
          </button>
        )}
      </div>
    </section>
  );
}
