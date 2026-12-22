'use client';

import { ArrowLeftIcon, ChevronLeftIcon, ChevronRightIcon, DownloadIcon, XIcon } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import type { Passage } from '@/lib/ai-assistant/passage';
import { REPORT_FORMAT_LABELS, type ReportFormat } from '@/lib/ai-assistant/report-format';
import type { ReportVersion } from '@/lib/ai-assistant/report-versions';
import styles from './assistant.module.css';
import { pdfView, wordView, type DocumentView } from './document-view';
import { GLIDE_MS, stillMotion } from './glide';
import { PassageBox } from './passage-box';
import { downloadReport, reportFile } from './report-file';
import { usePassage } from './use-passage';

/** Folga de cada lado da página, e a largura em que uma folha A4 já se lê bem. */
const SIDE = 16;
const WIDEST = 900;

export interface ReportPanelProps {
  versions: ReportVersion[];
  /** Resposta que entregou a versão na tela. */
  turn: string;
  onVersion: (turn: string) => void;
  onClose: () => void;
  /** Pede uma mudança no trecho marcado. */
  onAsk: (request: string, passage: Passage) => void;
  /** Há uma resposta em andamento. */
  sending: boolean;
  /** A versão na tela acabou de chegar: mostra o que mudou. */
  arrived: boolean;
}

/** O documento aberto ao lado da conversa: o arquivo de verdade, em PDF ou Word. */
export function ReportPanel({ versions, turn, onVersion, onClose, onAsk, sending, arrived }: ReportPanelProps) {
  const index = Math.max(0, versions.findIndex((item) => item.turn === turn));
  const { report } = versions[index]!;
  const [wanted, setWanted] = useState<ReportFormat>('pdf');
  const format = report.formats.includes(wanted) ? wanted : report.formats[0]!;
  const [state, setState] = useState<'loading' | 'ready' | { error: string }>('loading');
  const [attempt, setAttempt] = useState(0);
  const [saving, setSaving] = useState(false);
  const [note, setNote] = useState('');
  /** Já houve um documento na tela: a troca não volta à folha em branco. */
  const [opened, setOpened] = useState(false);

  const scrollerRef = useRef<HTMLDivElement | null>(null);
  const viewRef = useRef<{ view: DocumentView; format: ReportFormat; id?: string } | null>(null);
  const backRef = useRef<HTMLButtonElement | null>(null);
  const mountedAt = useRef(0);
  /** O pedido mora no conteúdo que rola, para acompanhar o trecho sem atraso. */
  const [slot] = useState(() => {
    const element = document.createElement('div');
    element.dataset.passage = '';
    return element;
  });
  const passage = usePassage(scrollerRef);
  const latest = useRef({ arrived, before: versions[index - 1]?.report });
  latest.current = { arrived, before: versions[index - 1]?.report };

  const pageWidth = () => Math.max(200, Math.min(WIDEST, scrollerRef.current!.clientWidth - SIDE * 2));

  useEffect(() => {
    let left = false;
    const scroller = scrollerRef.current!;
    mountedAt.current ||= performance.now();
    setState('loading');
    passage.clear();
    setNote('');
    (async () => {
      const file = await reportFile(report, format);
      // Desenhar a folha no meio do movimento da janela o faria engasgar.
      const moving = stillMotion() ? 0 : GLIDE_MS + 40 - (performance.now() - mountedAt.current);
      if (moving > 0) await new Promise((resolve) => setTimeout(resolve, moving));
      if (left) return;
      const view = format === 'pdf' ? await pdfView(file, scroller, pageWidth()) : await wordView(file, pageWidth());
      const old = viewRef.current;
      // A versão nova abre no ponto em que se estava lendo a anterior.
      const top = old && old.format === format && old.id === report.id ? scroller.scrollTop : 0;
      if (!left) await view.prepare(top, scroller.clientHeight);
      if (left) return view.destroy();
      view.resize(pageWidth());
      scroller.replaceChildren(view.element, slot);
      scroller.scrollTop = top;
      old?.view.destroy();
      viewRef.current = { view, format, id: report.id };
      setState('ready');
      setOpened(true);
      const { arrived: fresh, before } = latest.current;
      // Sem isto o documento só perde o seletor; a leitura continua.
      passage.attach(view, report, fresh ? before : undefined).catch((error: unknown) => console.error('[relatorio] trechos:', error));
    })().catch((error: unknown) => {
      if (left) return;
      console.error('[relatorio]', error);
      const message = error instanceof Error && /[ãçéíó]|conexão|servidor/i.test(error.message) ? error.message : 'Não foi possível abrir o documento aqui.';
      setState({ error: message });
    });
    return () => {
      left = true;
    };
  }, [report, format, attempt]); // eslint-disable-line react-hooks/exhaustive-deps

  const { rest } = passage;
  useEffect(() => {
    if (!sending) rest();
  }, [sending, rest]);

  useEffect(() => {
    const scroller = scrollerRef.current!;
    const watch = new ResizeObserver(() => {
      viewRef.current?.view.resize(pageWidth());
      passage.follow();
    });
    watch.observe(scroller);
    // Em tela estreita o documento cobre a conversa, e o foco vem junto.
    if (backRef.current && backRef.current.offsetParent !== null) backRef.current.focus();
    return () => {
      watch.disconnect();
      viewRef.current?.view.destroy();
      viewRef.current = null;
    };
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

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
    <section
      className={`${styles.doc} ${styles.onGreen}`}
      aria-label={`Documento: ${report.title}`} data-document data-part="document"
      onKeyDown={(event) => {
        // Esc desfaz a marcação antes de fechar o documento.
        if (event.key !== 'Escape' || !passage.picked) return;
        event.preventDefault();
        event.stopPropagation();
        passage.clear();
        scrollerRef.current?.focus({ preventScroll: true });
      }}
    >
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
          data-stale={opened && state !== 'ready'}
          {...passage.handlers}
        />
        <div className={styles.paper} data-done={opened || typeof state === 'object'} aria-hidden>
          <div>
            <i />
            <b />
            <b />
          </div>
        </div>
        {state === 'loading' && (
          <p role="status" className={`${styles.docNote} ${styles.docWait}`}>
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
        {passage.picked && passage.anchor &&
          createPortal(
            <div className={styles.passageSpot} style={passage.anchor}>
              <PassageBox
                key={passage.picked.passage.parts.join()}
                passage={passage.picked.passage}
                sending={sending}
                onClose={passage.clear}
                onSend={(request) => {
                  const { passage: marked } = passage.picked!;
                  passage.wait();
                  onAsk(request, marked);
                }}
              />
            </div>,
            slot,
          )}
      </div>
    </section>
  );
}
