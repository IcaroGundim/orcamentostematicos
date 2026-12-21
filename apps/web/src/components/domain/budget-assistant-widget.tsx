'use client';

import {
  ArrowUpIcon,
  ChevronDownIcon,
  ChevronRightIcon,
  Maximize2Icon,
  MessageSquareIcon,
  Minimize2Icon,
  RotateCcwIcon,
  SlidersHorizontalIcon,
  XIcon,
} from 'lucide-react';
import { Fragment, useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import {
  CHAT_FONT_FAMILY_OPTIONS,
  CHAT_FONT_SIZE_OPTIONS,
  defaultAssistantConfig,
  getActiveApiKey,
  isAssistantEnabledAndReady,
  loadAssistantConfig,
  requestOpenAssistantSettings,
  saveAssistantConfig,
  subscribeAssistantConfig,
  type AssistantClientConfig,
} from '@/lib/ai-assistant/client-config';
import {
  AI_PROVIDERS,
  type AiReasoningEffort,
  type AssistantChatResponse,
  type ChatTurnMessage,
  type ToolTraceItem,
} from '@/lib/ai-assistant/types';
import { AssistantEffortTrack } from '@/components/domain/assistant-effort-track';
import { api } from '@/lib/api';
import { cn } from '@/lib/utils';

interface UiChatMessage {
  id: string;
  role: 'user' | 'assistant';
  content: string;
  toolTrace?: ToolTraceItem[];
  modelNotice?: string;
}

const QUICK_QUESTIONS = [
  'Resumo da execução orçamentária do exercício',
  '5 órgãos com maior dotação e percentual liquidado',
  'Contratos que vencem nos próximos 90 dias',
  'Situação dos Orçamentos Temáticos (OCAD, OSG e Climático)',
  'Receita deste ano contra o mesmo período do ano passado',
];

function renderInline(text: string): React.ReactNode {
  const parts = text.split(/(\*\*[^*]+\*\*|`[^`]+`)/g);
  return parts.map((part, idx) => {
    if (part.startsWith('**') && part.endsWith('**') && part.length > 4) {
      return (
        <strong key={idx} className="font-semibold text-(--as-texto)">
          {part.slice(2, -2)}
        </strong>
      );
    }
    if (part.startsWith('`') && part.endsWith('`') && part.length > 2) {
      return (
        <code key={idx} className="rounded bg-black/[0.06] px-1 py-0.5 font-mono text-[11.5px]">
          {part.slice(1, -1)}
        </code>
      );
    }
    return <Fragment key={idx}>{part}</Fragment>;
  });
}

function MessageBody({
  content,
  textClass,
  tableClass,
}: {
  content: string;
  textClass: string;
  tableClass: string;
}) {
  const lines = content.split('\n');
  const blocks: React.ReactNode[] = [];
  let i = 0;

  while (i < lines.length) {
    const line = lines[i].trimEnd();
    if (!line.trim()) {
      i += 1;
      continue;
    }

    if (line.trim().startsWith('|') && i + 1 < lines.length && lines[i + 1].trim().startsWith('|')) {
      const tableLines: string[] = [];
      while (i < lines.length && lines[i].trim().startsWith('|')) {
        tableLines.push(lines[i].trim());
        i += 1;
      }
      const parseRow = (row: string) =>
        row
          .replace(/^\|/, '')
          .replace(/\|$/, '')
          .split('|')
          .map((c) => c.trim());
      const headers = parseRow(tableLines[0]);
      const dataRows = tableLines
        .slice(1)
        .filter((r) => !/^\|[\s:|-]+\|$/.test(r))
        .map(parseRow);

      blocks.push(
        <div key={`t-${i}`} className="my-2 overflow-x-auto rounded-lg border border-(--as-linha) bg-white">
          <table className={cn('w-full border-collapse', tableClass)}>
            <thead>
              <tr className="border-b border-(--as-linha) bg-(--as-fundo)">
                {headers.map((h, hi) => (
                  <th key={hi} className="px-2.5 py-1.5 text-left font-medium text-(--as-texto)">
                    {renderInline(h)}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {dataRows.map((row, ri) => (
                <tr key={ri} className="border-b border-(--as-linha) last:border-b-0">
                  {row.map((cell, ci) => (
                    <td key={ci} className="px-2.5 py-1.5 align-top tabular-nums">
                      {renderInline(cell)}
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>,
      );
      continue;
    }

    const heading = line.match(/^(#{1,4})\s+(.+)$/);
    if (heading) {
      blocks.push(
        <p key={`h-${i}`} className="mt-2.5 mb-1 font-semibold text-(--as-texto) first:mt-0">
          {renderInline(heading[2])}
        </p>,
      );
      i += 1;
      continue;
    }

    if (/^\s*[-*•]\s+/.test(line)) {
      const items: string[] = [];
      while (i < lines.length && /^\s*[-*•]\s+/.test(lines[i])) {
        items.push(lines[i].replace(/^\s*[-*•]\s+/, '').trim());
        i += 1;
      }
      blocks.push(
        <ul key={`ul-${i}`} className="my-1.5 list-disc space-y-1 pl-4">
          {items.map((item, idx) => (
            <li key={idx}>{renderInline(item)}</li>
          ))}
        </ul>,
      );
      continue;
    }

    if (/^\s*\d+\.\s+/.test(line)) {
      const items: string[] = [];
      while (i < lines.length && /^\s*\d+\.\s+/.test(lines[i])) {
        items.push(lines[i].replace(/^\s*\d+\.\s+/, '').trim());
        i += 1;
      }
      blocks.push(
        <ol key={`ol-${i}`} className="my-1.5 list-decimal space-y-1 pl-4">
          {items.map((item, idx) => (
            <li key={idx}>{renderInline(item)}</li>
          ))}
        </ol>,
      );
      continue;
    }

    blocks.push(
      <p key={`p-${i}`} className="my-1.5 first:mt-0 last:mb-0">
        {renderInline(line)}
      </p>,
    );
    i += 1;
  }

  return <div className={cn('text-(--as-texto)', textClass)}>{blocks}</div>;
}

function QuerySources({ trace }: { trace: ToolTraceItem[] }) {
  const [open, setOpen] = useState(false);
  if (trace.length === 0) return null;

  const totalMs = trace.reduce((sum, t) => sum + t.durationMs, 0);

  return (
    <div className="mt-2 border-t border-(--as-linha) pt-1.5">
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        className="inline-flex items-center gap-1 text-[11px] text-(--as-suave) transition-colors hover:text-(--as-texto)"
      >
        {open ? <ChevronDownIcon className="size-3" /> : <ChevronRightIcon className="size-3" />}
        <span>
          {trace.length} {trace.length === 1 ? 'consulta ao banco' : 'consultas ao banco'} · {totalMs}ms
        </span>
      </button>
      {open && (
        <ul className="mt-1.5 space-y-1 text-[11px] text-(--as-suave)">
          {trace.map((item, idx) => (
            <li key={`${item.name}-${idx}`} className="flex items-baseline justify-between gap-2">
              <span className="truncate">
                <span className="font-medium text-(--as-texto)">{item.label}</span>
                {item.summary ? ` — ${item.summary}` : ''}
              </span>
              <span className="shrink-0 tabular-nums text-(--as-suave)">{item.durationMs}ms</span>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

const PANEL_SIZE_STORAGE_KEY = 'otac-ai-assistant-panel-size';
const DEFAULT_PANEL_SIZE = { width: 410, height: 540 };
const EXPANDED_PANEL_SIZE = { width: 680, height: 680 };
const MIN_PANEL_WIDTH = 340;
const MIN_PANEL_HEIGHT = 360;
const MAX_PANEL_WIDTH = 920;

function clampPanelSize(size: { width: number; height: number }): { width: number; height: number } {
  if (typeof window === 'undefined') return size;
  const maxW = Math.max(MIN_PANEL_WIDTH, Math.min(MAX_PANEL_WIDTH, window.innerWidth - 40));
  const maxH = Math.max(MIN_PANEL_HEIGHT, window.innerHeight - 96);
  return {
    width: Math.round(Math.min(maxW, Math.max(MIN_PANEL_WIDTH, size.width))),
    height: Math.round(Math.min(maxH, Math.max(MIN_PANEL_HEIGHT, size.height))),
  };
}

function loadSavedPanelSize(): { width: number; height: number } {
  if (typeof window === 'undefined') return DEFAULT_PANEL_SIZE;
  try {
    const raw = window.localStorage.getItem(PANEL_SIZE_STORAGE_KEY);
    if (!raw) return clampPanelSize(DEFAULT_PANEL_SIZE);
    const parsed = JSON.parse(raw) as { width?: number; height?: number };
    if (typeof parsed.width === 'number' && typeof parsed.height === 'number') {
      return clampPanelSize({ width: parsed.width, height: parsed.height });
    }
  } catch {
    // ignore storage errors
  }
  return clampPanelSize(DEFAULT_PANEL_SIZE);
}

export interface BudgetAssistantWidgetProps {
  year?: number | null;
}

export function BudgetAssistantWidget({ year = null }: BudgetAssistantWidgetProps) {
  const [open, setOpen] = useState(false);
  const [config, setConfig] = useState<AssistantClientConfig>(defaultAssistantConfig);
  const [loaded, setLoaded] = useState(false);

  const [messages, setMessages] = useState<UiChatMessage[]>([]);
  const [input, setInput] = useState('');
  const [isSending, setIsSending] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [panelSize, setPanelSize] = useState(DEFAULT_PANEL_SIZE);
  const [isResizing, setIsResizing] = useState(false);
  const preExpandSizeRef = useRef<{ width: number; height: number } | null>(null);
  const endRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    setConfig(loadAssistantConfig());
    setPanelSize(loadSavedPanelSize());
    setLoaded(true);
    return subscribeAssistantConfig((next) => {
      setConfig(next);
      if (!isAssistantEnabledAndReady(next)) {
        setOpen(false);
      }
    });
  }, []);

  useEffect(() => {
    function onWindowResize() {
      setPanelSize((prev) => clampPanelSize(prev));
    }
    window.addEventListener('resize', onWindowResize);
    return () => window.removeEventListener('resize', onWindowResize);
  }, []);

  useEffect(() => {
    if (open) {
      endRef.current?.scrollIntoView({ behavior: 'smooth' });
    }
  }, [messages, isSending, open]);

  useEffect(() => {
    if (!open) return;
    function onKeyDown(e: KeyboardEvent) {
      if (e.key === 'Escape') setOpen(false);
    }
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [open]);

  if (!loaded || typeof document === 'undefined' || !isAssistantEnabledAndReady(config)) {
    return null;
  }

  const activeMeta = AI_PROVIDERS[config.activeProvider];
  const fontSizeMeta =
    CHAT_FONT_SIZE_OPTIONS.find((o) => o.id === config.fontSize) ?? CHAT_FONT_SIZE_OPTIONS[1];
  const fontFamilyMeta =
    CHAT_FONT_FAMILY_OPTIONS.find((o) => o.id === config.fontFamily) ?? CHAT_FONT_FAMILY_OPTIONS[0];

  async function sendQuestion(overrideText?: string) {
    const text = (overrideText ?? input).trim();
    if (!text || isSending) return;

    const apiKey = getActiveApiKey(config);
    if (!apiKey) {
      requestOpenAssistantSettings();
      return;
    }

    const userMsg: UiChatMessage = {
      id: `u-${Date.now()}`,
      role: 'user',
      content: text,
    };
    const nextHistory = [...messages, userMsg];
    setMessages(nextHistory);
    setInput('');
    setErrorMsg(null);
    setIsSending(true);

    const payloadMessages: ChatTurnMessage[] = nextHistory.slice(-20).map((m) => ({
      role: m.role,
      content: m.content,
    }));

    try {
      const response = await api<AssistantChatResponse>('/assistant/chat', {
        method: 'POST',
        headers: { 'x-ai-api-key': apiKey },
        body: JSON.stringify({
          provider: config.activeProvider,
          model: config.models[config.activeProvider] || activeMeta.defaultModel,
          effort: config.effort,
          year: year ?? null,
          customInstructions: config.customInstructions || undefined,
          messages: payloadMessages,
        }),
      });

      setMessages((prev) => [
        ...prev,
        {
          id: `a-${Date.now()}`,
          role: 'assistant',
          content: response.reply,
          toolTrace: response.toolTrace,
          modelNotice: response.modelNotice,
        },
      ]);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Erro ao consultar o orçamento.');
    } finally {
      setIsSending(false);
    }
  }

  function handleEffortChange(nextEffort: AiReasoningEffort) {
    const nextConfig: AssistantClientConfig = { ...config, effort: nextEffort };
    saveAssistantConfig(nextConfig);
    setConfig(nextConfig);
  }

  function handleInputKeyDown(e: React.KeyboardEvent<HTMLTextAreaElement>) {
    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault();
      void sendQuestion();
    }
  }

  function startResize(edge: 'left' | 'top' | 'top-left', e: React.PointerEvent) {
    e.preventDefault();
    const startX = e.clientX;
    const startY = e.clientY;
    const startW = panelSize.width;
    const startH = panelSize.height;
    let latest = { width: startW, height: startH };

    setIsResizing(true);
    preExpandSizeRef.current = null;
    const prevUserSelect = document.body.style.userSelect;
    document.body.style.userSelect = 'none';

    function onPointerMove(ev: PointerEvent) {
      const nextW = edge === 'left' || edge === 'top-left' ? startW + (startX - ev.clientX) : startW;
      const nextH = edge === 'top' || edge === 'top-left' ? startH + (startY - ev.clientY) : startH;
      latest = clampPanelSize({ width: nextW, height: nextH });
      setPanelSize(latest);
    }

    function onPointerUp() {
      setIsResizing(false);
      document.body.style.userSelect = prevUserSelect;
      try {
        window.localStorage.setItem(PANEL_SIZE_STORAGE_KEY, JSON.stringify(latest));
      } catch {
        // ignore storage errors
      }
      window.removeEventListener('pointermove', onPointerMove);
      window.removeEventListener('pointerup', onPointerUp);
    }

    window.addEventListener('pointermove', onPointerMove);
    window.addEventListener('pointerup', onPointerUp);
  }

  const isExpanded = panelSize.width >= 600;

  function toggleExpand() {
    if (isExpanded) {
      const restored = clampPanelSize(preExpandSizeRef.current ?? DEFAULT_PANEL_SIZE);
      preExpandSizeRef.current = null;
      setPanelSize(restored);
      try {
        window.localStorage.setItem(PANEL_SIZE_STORAGE_KEY, JSON.stringify(restored));
      } catch {
        // ignore
      }
    } else {
      preExpandSizeRef.current = panelSize;
      const expanded = clampPanelSize(EXPANDED_PANEL_SIZE);
      setPanelSize(expanded);
      try {
        window.localStorage.setItem(PANEL_SIZE_STORAGE_KEY, JSON.stringify(expanded));
      } catch {
        // ignore
      }
    }
  }

  // O chat fica acima dos diálogos; some enquanto as configurações dele estão abertas.
  return createPortal(
    <div className="assistente fixed right-5 bottom-5 z-[60] flex flex-col items-end gap-3 [body:has([data-assistant-settings])_&]:hidden">
      {open && (
        <section
          aria-label="Consulta ao orçamento"
          style={{
            width: panelSize.width,
            height: panelSize.height,
            fontFamily: fontFamilyMeta.css,
          }}
          className={cn(
            'relative flex max-h-[calc(100svh-6rem)] max-w-[calc(100vw-2.5rem)] flex-col overflow-hidden rounded-xl border border-(--as-tinta) bg-white text-(--as-texto) shadow-[0_16px_40px_-16px_rgba(20,38,59,0.45)]',
            isResizing && 'select-none',
          )}
        >
          {/* Alças de redimensionamento (topo, esquerda e canto superior esquerdo) */}
          <div
            role="separator"
            aria-orientation="vertical"
            aria-label="Redimensionar largura"
            title="Arraste para ajustar a largura"
            onPointerDown={(e) => startResize('left', e)}
            className="group absolute top-6 bottom-6 left-0 z-20 flex w-2.5 cursor-ew-resize items-center justify-start pl-0.5"
          >
            <span className="h-9 w-1 rounded-full bg-(--as-linha) transition-colors group-hover:bg-(--as-acento)" />
          </div>
          <div
            role="separator"
            aria-orientation="horizontal"
            aria-label="Redimensionar altura"
            title="Arraste para ajustar a altura"
            onPointerDown={(e) => startResize('top', e)}
            className="group absolute top-0 right-6 left-6 z-20 flex h-2.5 cursor-ns-resize items-start justify-center pt-0.5"
          >
            <span className="h-1 w-9 rounded-full bg-white/35 transition-colors group-hover:bg-(--as-realce)" />
          </div>
          <div
            aria-label="Redimensionar janela"
            title="Arraste para redimensionar"
            onPointerDown={(e) => startResize('top-left', e)}
            className="group absolute top-0 left-0 z-30 flex size-6 cursor-nwse-resize items-start justify-start p-2"
          >
            <span className="size-2.5 rounded-tl-[4px] border-t-2 border-l-2 border-white/40 transition-colors group-hover:border-(--as-realce)" />
          </div>

          <header className="flex shrink-0 items-center justify-between gap-2 bg-(--as-tinta) px-5 py-3.5 text-white">
            <div className="min-w-0">
              <div className="flex items-baseline gap-2">
                <h2 className="truncate text-[14.5px] font-semibold tracking-[-0.01em]">
                  Consulta ao orçamento
                </h2>
                {year != null && (
                  <span className="text-[13px] font-semibold text-(--as-realce) tabular-nums">{year}</span>
                )}
              </div>
              <p className="truncate text-[11.5px] text-white/75">
                {activeMeta.shortLabel} · {config.models[config.activeProvider] || activeMeta.defaultModel}
              </p>
            </div>

            <div className="flex shrink-0 items-center gap-1">
              {messages.length > 0 && (
                <button
                  type="button"
                  onClick={() => {
                    setMessages([]);
                    setErrorMsg(null);
                  }}
                  title="Nova conversa"
                  className="flex size-8 items-center justify-center rounded-md text-white/80 outline-none transition-colors hover:bg-(--as-tinta-hover) hover:text-white focus-visible:ring-2 focus-visible:ring-(--as-realce)"
                >
                  <RotateCcwIcon className="size-3.5" />
                </button>
              )}
              <button
                type="button"
                onClick={toggleExpand}
                title={isExpanded ? 'Restaurar tamanho' : 'Expandir janela'}
                className="flex size-8 items-center justify-center rounded-md text-white/80 outline-none transition-colors hover:bg-(--as-tinta-hover) hover:text-white focus-visible:ring-2 focus-visible:ring-(--as-realce)"
              >
                {isExpanded ? (
                  <Minimize2Icon className="size-3.5" />
                ) : (
                  <Maximize2Icon className="size-3.5" />
                )}
              </button>
              <button
                type="button"
                onClick={() => requestOpenAssistantSettings()}
                title="Configurações"
                className="flex size-8 items-center justify-center rounded-md text-white/80 outline-none transition-colors hover:bg-(--as-tinta-hover) hover:text-white focus-visible:ring-2 focus-visible:ring-(--as-realce)"
              >
                <SlidersHorizontalIcon className="size-3.5" />
              </button>
              <button
                type="button"
                onClick={() => setOpen(false)}
                title="Fechar"
                className="flex size-8 items-center justify-center rounded-md text-white/80 outline-none transition-colors hover:bg-(--as-tinta-hover) hover:text-white focus-visible:ring-2 focus-visible:ring-(--as-realce)"
              >
                <XIcon className="size-4" />
              </button>
            </div>
          </header>

          <div className="flex-1 overflow-y-auto px-4 py-4">
            {messages.length === 0 ? (
              <div className="flex h-full flex-col justify-end gap-2 pb-1">
                <p className="px-1 text-[12.5px] text-(--as-suave)">
                  Pergunte sobre execução, emendas, contratos, fornecedores, receitas, folha ou temáticos.
                </p>
                <div className="flex flex-col divide-y divide-(--as-linha) border-y border-(--as-linha)">
                  {QUICK_QUESTIONS.map((q) => (
                    <button
                      key={q}
                      type="button"
                      onClick={() => void sendQuestion(q)}
                      className="px-1 py-2.5 text-left text-[13px] text-(--as-acento) outline-none transition-colors hover:bg-(--as-fundo) focus-visible:bg-(--as-fundo)"
                    >
                      {q}
                    </button>
                  ))}
                </div>
              </div>
            ) : (
              <div className="space-y-4">
                {messages.map((msg) => (
                  <div
                    key={msg.id}
                    className={cn(
                      'flex flex-col',
                      msg.role === 'user' ? 'items-end' : 'items-start',
                    )}
                  >
                    <div
                      className={cn(
                        msg.role === 'user'
                          ? cn('max-w-[85%] rounded-lg bg-(--as-tinta) px-3.5 py-2 text-white', fontSizeMeta.textClass)
                          : 'w-full px-1 text-(--as-texto)',
                      )}
                    >
                      {msg.role === 'user' ? (
                        <p className="whitespace-pre-wrap">{msg.content}</p>
                      ) : (
                        <>
                          <MessageBody
                            content={msg.content}
                            textClass={fontSizeMeta.textClass}
                            tableClass={fontSizeMeta.tableClass}
                          />
                          {msg.modelNotice && (
                            <p className="mt-2 text-[11.5px] text-(--as-suave)">
                              {msg.modelNotice}{' '}
                              <button
                                type="button"
                                onClick={() => requestOpenAssistantSettings()}
                                className="text-(--as-acento) hover:underline"
                              >
                                Trocar modelo
                              </button>
                            </p>
                          )}
                          {config.showToolTrace && msg.toolTrace && msg.toolTrace.length > 0 && (
                            <QuerySources trace={msg.toolTrace} />
                          )}
                        </>
                      )}
                    </div>
                  </div>
                ))}

                {isSending && (
                  <div className="inline-flex items-center gap-2 px-1 text-[12.5px] text-(--as-suave)">
                    <span className="size-2 animate-pulse rounded-full bg-(--as-realce) motion-reduce:animate-none" />
                    <span>Consultando dados...</span>
                  </div>
                )}

                {errorMsg && (
                  <div className="border-t border-(--as-erro)/40 px-1 pt-2.5 text-[12.5px] text-(--as-erro)">
                    <p>{errorMsg}</p>
                    <button
                      type="button"
                      onClick={() => requestOpenAssistantSettings()}
                      className="mt-1 font-medium underline"
                    >
                      Abrir configurações
                    </button>
                  </div>
                )}

                <div ref={endRef} />
              </div>
            )}
          </div>

          <div className="shrink-0 border-t border-(--as-linha) bg-(--as-fundo) px-3.5 py-3">
            <div className="rounded-lg border border-(--as-linha) bg-white px-3 pt-2 pb-1.5 transition-colors focus-within:border-(--as-acento)">
              <textarea
                rows={1}
                value={input}
                onChange={(e) => setInput(e.target.value)}
                onKeyDown={handleInputKeyDown}
                disabled={isSending}
                placeholder="Pergunte sobre os dados do orçamento..."
                className={cn(
                  'max-h-28 min-h-[28px] w-full resize-none bg-transparent px-0.5 py-0.5 text-(--as-texto) outline-none placeholder:text-(--as-suave)',
                  fontSizeMeta.textClass,
                )}
              />
              <div className="mt-1 flex items-center justify-between gap-2">
                <AssistantEffortTrack
                  value={config.effort}
                  disabled={isSending}
                  onChange={handleEffortChange}
                />
                <button
                  type="button"
                  disabled={isSending || !input.trim()}
                  onClick={() => void sendQuestion()}
                  aria-label="Enviar"
                  className="flex size-8 shrink-0 items-center justify-center rounded-md bg-(--as-tinta) text-white outline-none transition-colors hover:bg-(--as-tinta-hover) focus-visible:ring-2 focus-visible:ring-(--as-acento) focus-visible:ring-offset-2 disabled:opacity-35"
                >
                  <ArrowUpIcon className="size-4" />
                </button>
              </div>
            </div>
          </div>
        </section>
      )}

      {/* Botão flutuante redondo compacto — só aparece quando ativado em Configurações */}
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        aria-label={open ? 'Fechar consulta ao orçamento' : 'Abrir consulta ao orçamento'}
        aria-expanded={open}
        className="relative flex h-11 w-11 items-center justify-center rounded-full bg-(--as-tinta) text-(--as-realce) ring-2 ring-white outline-none transition-colors hover:bg-(--as-tinta-hover) focus-visible:ring-(--as-acento)"
      >
        {open ? <XIcon className="size-4.5" /> : <MessageSquareIcon className="size-4.5" />}
      </button>
    </div>,
    document.body,
  );
}
