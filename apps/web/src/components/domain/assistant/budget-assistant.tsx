'use client';

import { ArrowUpIcon, ChevronUpIcon, EraserIcon, PlusIcon, SlidersHorizontalIcon, XIcon } from 'lucide-react';
import { Fragment, useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import {
  CHAT_FONT_FAMILY_OPTIONS,
  CHAT_FONT_SIZE_OPTIONS,
  defaultAssistantConfig,
  isAssistantEnabledAndReady,
  loadAssistantConfig,
  saveAssistantConfig,
  subscribeAssistantConfig,
  subscribeOpenAssistantSettings,
  withModel,
  type AssistantClientConfig,
} from '@/lib/ai-assistant/client-config';
import {
  chatHistory,
  noticeBefore,
  upcomingModel,
  type AssistantTurn,
  type ModelRef,
  type SwitchNotice,
} from '@/lib/ai-assistant/conversation';
import { isListed, replacementsFor } from '@/lib/ai-assistant/model-fallback';
import {
  AI_PROVIDERS,
  type AiModelOption,
  type AiProviderId,
  type AssistantChatResponse,
  type ModelCatalogDto,
  type ToolTraceItem,
} from '@/lib/ai-assistant/types';
import { api } from '@/lib/api';
import { AnswerBody } from './answer-body';
import { AssistantSettings } from './assistant-settings';
import styles from './assistant.module.css';
import { EffortPill } from './effort-pill';
import { ModelPanel } from './model-panel';

type View = 'home' | 'chat' | 'config';

const MAX_QUESTION = 8000;

const topics = (year: number | null): Array<[string, string[]]> => [
  [
    'Execução',
    [
      year ? `Quanto já executamos em ${year}, contra ${year - 1}?` : 'Quanto já executamos, contra o ano passado?',
      'Quanto foi gasto com diárias?',
    ],
  ],
  ['Contratos', ['Quais contratos vencem em 90 dias?', 'Quem são os maiores fornecedores?']],
  ['Receitas', ['A arrecadação está acima do ano passado?', 'Como evoluiu o ICMS desde 2016?']],
  ['Temáticos', ['Como estão OCAD, OSG e Climático?', 'Quais entregas faltam ser enviadas?']],
];

/** O que mostrar até o provedor responder. */
const builtInCatalog = (provider: AiProviderId): ModelCatalogDto => ({
  models: AI_PROVIDERS[provider].models,
  ids: AI_PROVIDERS[provider].models.map((model) => model.id),
  live: false,
  checkedAt: null,
});

/** Distância do topo do conteúdo, em pixels da tela: vale também com o texto ampliado. */
const topWithin = (body: HTMLElement, element: Element) =>
  element.getBoundingClientRect().top - body.getBoundingClientRect().top + body.scrollTop;

const newId = () => `${Date.now()}-${Math.random().toString(36).slice(2)}`;

function Swap({ notice, onPick }: { notice: SwitchNotice | { kind: 'next'; to: string }; onPick?: () => void }) {
  return (
    <div className={styles.swap} role="note">
      {notice.kind === 'auto' ? (
        <p>
          <b>{notice.change.from}</b> {notice.change.reason === 'busy' ? 'está lotado agora' : 'saiu do ar'}.{' '}
          <b>{notice.change.to}</b> assumiu{notice.change.free ? ', também sem custo' : ''}.{' '}
          <button type="button" className={styles.link} onClick={onPick}>
            Escolher outro
          </button>
        </p>
      ) : (
        <p>
          {notice.kind === 'next' ? 'A próxima resposta será de' : 'Daqui em diante, responde'} <b>{notice.to}</b>
        </p>
      )}
    </div>
  );
}

function Source({ trace }: { trace: ToolTraceItem[] }) {
  const names = [...new Set(trace.map((item) => item.label))];
  return (
    <details className={styles.source}>
      <summary>Fonte: {names.join(', ')}</summary>
      <ul>
        {trace.map((item, i) => (
          <li key={i}>
            <b>{item.label}</b>
            {item.summary ? `: ${item.summary}` : ''}
          </li>
        ))}
      </ul>
    </details>
  );
}

export interface BudgetAssistantProps {
  year?: number | null;
}

/**
 * Assistente do orçamento: botão no canto, conversa, troca de modelo e configurações.
 * As configurações abrem por `requestOpenAssistantSettings()` mesmo sem chave e com o
 * assistente desligado — é por elas que se liga.
 */
export function BudgetAssistant({ year = null }: BudgetAssistantProps) {
  const [mounted, setMounted] = useState(false);
  const [config, setConfig] = useState<AssistantClientConfig>(defaultAssistantConfig);
  const [open, setOpen] = useState(false);
  const [view, setView] = useState<View>('home');
  const [turns, setTurns] = useState<AssistantTurn[]>([]);
  const [current, setCurrent] = useState(0);
  const [input, setInput] = useState('');
  const [catalogs, setCatalogs] = useState<Partial<Record<AiProviderId, ModelCatalogDto>>>({});
  const [refreshing, setRefreshing] = useState<AiProviderId | null>(null);
  /** Painel de modelos aberto: para trocar o que está em uso ou só para refazer uma pergunta. */
  const [picking, setPicking] = useState<{ provider: AiProviderId; redo: string | null } | null>(null);
  const [keyProvider, setKeyProvider] = useState<AiProviderId>('openrouter');

  const dialogRef = useRef<HTMLDialogElement | null>(null);
  const launcherRef = useRef<HTMLButtonElement | null>(null);
  const wasOpen = useRef(false);
  const bodyRef = useRef<HTMLDivElement | null>(null);
  const inputRef = useRef<HTMLTextAreaElement | null>(null);
  const modelRef = useRef<HTMLButtonElement | null>(null);
  /** Ignora a rolagem que o próprio código provoca ao marcar a pergunta atual. */
  const quietUntil = useRef(0);

  const ready = isAssistantEnabledAndReady(config);
  const shown: View = ready ? view : 'config';
  const sending = turns.some((turn) => !turn.answer && !turn.error);

  /* ── Configuração ── */
  const change = useCallback((update: (config: AssistantClientConfig) => AssistantClientConfig) => {
    const next = update(loadAssistantConfig());
    saveAssistantConfig(next);
    setConfig(next);
  }, []);

  useEffect(() => {
    setConfig(loadAssistantConfig());
    setMounted(true);
    return subscribeAssistantConfig(setConfig);
  }, []);

  useEffect(
    () =>
      subscribeOpenAssistantSettings(() => {
        setKeyProvider(loadAssistantConfig().activeProvider);
        setPicking(null);
        setView('config');
        setOpen(true);
      }),
    [],
  );

  /* ── Catálogo de modelos ── */
  const loadCatalog = useCallback(async (provider: AiProviderId, key: string, fresh = false) => {
    setRefreshing(provider);
    try {
      const catalog = await api<ModelCatalogDto>(`/assistant/models?provider=${provider}${fresh ? '&fresh=1' : ''}`, {
        headers: { 'x-ai-api-key': key },
      });
      setCatalogs((all) => ({ ...all, [provider]: catalog }));
      return catalog;
    } catch {
      return null; // fica a lista que já está na tela
    } finally {
      setRefreshing((busy) => (busy === provider ? null : busy));
    }
  }, []);

  const catalogOf = (provider: AiProviderId) => catalogs[provider] ?? builtInCatalog(provider);
  const optionOf = (provider: AiProviderId, id: string, catalog = catalogOf(provider)) =>
    [...catalog.models, ...AI_PROVIDERS[provider].models].find((model) => model.id === id);
  const refOf = (provider: AiProviderId, id: string): ModelRef => ({
    provider,
    id,
    label: optionOf(provider, id)?.label ?? id,
  });
  /** Só a lista ao vivo prova que um modelo saiu; a de reserva pode é estar velha. */
  const retiredIn = (catalog: ModelCatalogDto, id: string) => catalog.live && !isListed(id, catalog.ids);

  const provider = config.activeProvider;
  const selected = refOf(provider, config.models[provider]);
  const catalog = catalogOf(provider);
  const retired = retiredIn(catalog, selected.id)
    ? { from: selected.label, to: replacementsFor(selected.id, catalog.models, 1)[0] ?? null }
    : null;
  const inUse = retired?.to ? { provider, id: retired.to.id, label: retired.to.label } : selected;
  const inUseOption = optionOf(inUse.provider, inUse.id);

  const listProvider = picking?.provider ?? provider;
  const listKey = config.apiKeys[listProvider];
  useEffect(() => {
    if (open && listKey) void loadCatalog(listProvider, listKey);
  }, [open, listProvider, listKey, loadCatalog]);

  /* ── Abrir e fechar ── */
  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) return;
    if (open && !dialog.open) dialog.showModal();
    if (!open && dialog.open) dialog.close();
    // O navegador devolve o foco a quem abriu; o botão do canto estava escondido e fica de fora.
    if (!open && wasOpen.current && document.activeElement === document.body) launcherRef.current?.focus();
    wasOpen.current = open;
  }, [open, mounted]);

  useEffect(() => {
    if (open && shown !== 'config') inputRef.current?.focus();
  }, [open, shown]);

  function closePanel() {
    setPicking(null);
    modelRef.current?.focus();
  }

  /* ── Rolagem ── */
  const scrollToTurn = useCallback((index: number) => {
    const body = bodyRef.current;
    const turn = body?.querySelector<HTMLElement>(`[data-turn="${index}"]`);
    if (!body || !turn) return;
    quietUntil.current = performance.now() + 250;
    // O aviso de troca fica logo acima da pergunta e deve aparecer junto.
    const above = turn.previousElementSibling;
    body.scrollTop = index === 0 ? 0 : topWithin(body, above?.getAttribute('role') === 'note' ? above : turn) - 26;
  }, []);

  function followScroll() {
    const body = bodyRef.current;
    if (!body || shown !== 'chat' || performance.now() < quietUntil.current) return;
    const atEnd = body.scrollTop + body.clientHeight >= body.scrollHeight - 4;
    const tops = [...body.querySelectorAll('[data-turn]')].map((turn) => topWithin(body, turn));
    const reached = tops.filter((top) => top <= body.scrollTop + 120).length - 1;
    setCurrent(atEnd ? tops.length - 1 : Math.max(0, reached));
  }

  const settled = turns.filter((turn) => turn.answer || turn.error).length;
  useLayoutEffect(() => {
    if (open && shown === 'chat') scrollToTurn(current);
    // Só quando chega pergunta ou resposta, ou quando a conversa volta à tela.
  }, [open, shown, turns.length, settled, scrollToTurn]); // eslint-disable-line react-hooks/exhaustive-deps

  /* ── Perguntar ── */
  async function ask(question: string, using: ModelRef = selected, options: { replacing?: string; history?: AssistantTurn[] } = {}) {
    const text = question.trim();
    const key = config.apiKeys[using.provider];
    if (!text || sending || !key) return;

    const before = turns.filter((turn) => turn.id !== options.replacing);
    const id = newId();
    setTurns([...before, { id, question: text, requested: using }]);
    setCurrent(before.length);
    setView('chat');
    const finish = (result: Partial<AssistantTurn>) =>
      setTurns((all) => all.map((turn) => (turn.id === id ? { ...turn, ...result } : turn)));
    try {
      const response = await api<AssistantChatResponse>('/assistant/chat', {
        method: 'POST',
        headers: { 'x-ai-api-key': key },
        body: JSON.stringify({
          provider: using.provider,
          model: using.id,
          effort: config.effort,
          year,
          customInstructions: config.customInstructions.trim() || undefined,
          messages: chatHistory(options.history ?? before, text),
        }),
      });
      finish({
        answer: {
          content: response.reply,
          trace: response.toolTrace,
          model: { provider: response.provider, id: response.model, label: response.modelLabel },
          switched: response.modelSwitch,
        },
      });
    } catch (error) {
      finish({ error: error instanceof Error ? error.message : 'Não foi possível consultar o orçamento.' });
    }
  }

  function send() {
    if (sending || !input.trim()) return;
    const text = input;
    setInput('');
    setPicking(null);
    void ask(text);
  }

  function pick(from: AiProviderId, model: AiModelOption) {
    const redo = turns.findIndex((turn) => turn.id === picking?.redo);
    closePanel();
    if (redo >= 0) {
      // Sem a resposta anterior no histórico: o outro modelo a repetiria em vez de consultar.
      const using = { provider: from, id: model.id, label: model.label };
      void ask(turns[redo]!.question, using, { history: turns.slice(0, redo) });
      return;
    }
    change((saved) => withModel(saved, from, model.id));
    // O aviso "a próxima resposta será de…" nasce no fim da conversa.
    requestAnimationFrame(() => {
      const body = bodyRef.current;
      if (body && shown === 'chat') body.scrollTop = body.scrollHeight;
    });
  }

  async function testKey(id: AiProviderId, key: string): Promise<number> {
    // A falha pode ser do modelo: com a lista nova, testa quem de fato vai responder.
    const fresh = await loadCatalog(id, key, true);
    const chosen = config.models[id];
    const model = fresh && retiredIn(fresh, chosen) ? (replacementsFor(chosen, fresh.models, 1)[0]?.id ?? chosen) : chosen;
    const result = await api<{ latencyMs: number }>('/assistant/test', {
      method: 'POST',
      headers: { 'x-ai-api-key': key },
      body: JSON.stringify({ provider: id, model }),
    });
    return result.latencyMs / 1000;
  }

  if (!mounted) return null;

  const upcoming = !sending && upcomingModel(turns, selected) !== null;
  const zoom = CHAT_FONT_SIZE_OPTIONS.find((option) => option.id === config.fontSize)?.zoom ?? 1;
  const fontFamily = CHAT_FONT_FAMILY_OPTIONS.find((option) => option.id === config.fontFamily)?.css;
  const go = (next: View) => {
    setPicking(null);
    setView(next);
    if (bodyRef.current) bodyRef.current.scrollTop = 0;
  };

  return createPortal(
    <>
      {ready && (
        <button
          ref={launcherRef}
          type="button"
          className={`${styles.root} ${styles.launcher}`}
          hidden={open}
          onClick={() => {
            setView(turns.length > 0 ? 'chat' : 'home');
            setOpen(true);
          }}
        >
          Pergunte ao orçamento
        </button>
      )}
      <dialog
        ref={dialogRef}
        className={`${styles.root} ${styles.shell}`}
        style={{ fontFamily }}
        aria-label="Consulta ao orçamento"
        onClose={() => {
          setOpen(false);
          setPicking(null);
        }}
        onMouseDown={(event) => {
          if (event.target === dialogRef.current) setOpen(false); // clique fora da janela
        }}
        onKeyDown={(event) => {
          // As setas daqui não podem trocar a aba da página que está atrás.
          event.stopPropagation();
          if (event.key === 'Escape' && picking) {
            event.preventDefault();
            closePanel();
          }
        }}
      >
        <div className={styles.frame}>
          <div className={`${styles.rail} ${styles.onGreen}`}>
            <h1 className={styles.title}>
              Consulta ao
              <br /> orçamento
            </h1>
            <nav className={styles.questions} aria-label="Perguntas desta conversa">
              {ready &&
                turns.map((turn, i) => (
                  <button
                    key={turn.id}
                    type="button"
                    className={styles.question}
                    aria-current={shown === 'chat' && i === current}
                    onClick={() => {
                      setPicking(null);
                      setCurrent(i);
                      if (shown === 'chat') scrollToTurn(i);
                      else setView('chat');
                    }}
                  >
                    <span>{turn.question}</span>
                  </button>
                ))}
            </nav>
            <div className={styles.foot}>
              {ready && turns.length > 0 && (
                <button
                  type="button"
                  className={styles.footButton}
                  disabled={sending}
                  title="Apaga as perguntas desta conversa"
                  aria-label="Limpar conversa"
                  onClick={() => {
                    setTurns([]);
                    setCurrent(0);
                    if (shown === 'chat') go('home');
                  }}
                >
                  <EraserIcon />
                  <span>Limpar conversa</span>
                </button>
              )}
              {ready && (
                <button
                  type="button"
                  className={styles.footButton}
                  aria-current={shown === 'home'}
                  aria-label="Nova pergunta"
                  onClick={() => {
                    go('home');
                    inputRef.current?.focus();
                  }}
                >
                  <PlusIcon />
                  <span>Nova pergunta</span>
                </button>
              )}
              <button
                type="button"
                className={styles.footButton}
                aria-current={shown === 'config'}
                aria-label="Configurações"
                onClick={() => {
                  setKeyProvider(provider);
                  go('config');
                }}
              >
                <SlidersHorizontalIcon />
                <span>Configurações</span>
              </button>
            </div>
          </div>

          <div className={`${styles.sheet} ${picking ? styles.picking : ''}`}>
            <button
              type="button"
              className={`${styles.round} ${styles.close}`}
              onClick={() => setOpen(false)}
              aria-label="Fechar o assistente"
            >
              <XIcon />
            </button>

            <div
              className={styles.body}
              ref={bodyRef}
              onScroll={followScroll}
              onClick={picking ? () => setPicking(null) : undefined}
            >
              {shown === 'config' && (
                <AssistantSettings
                  config={config}
                  onChange={change}
                  provider={keyProvider}
                  onProvider={setKeyProvider}
                  onTest={testKey}
                />
              )}
              {shown === 'home' && (
                <>
                  <h2 className={styles.hello}>
                    {year ? `O que você precisa saber do orçamento de ${year}?` : 'O que você precisa saber do orçamento?'}
                  </h2>
                  <div className={styles.topics}>
                    {topics(year).map(([topic, questions]) => (
                      <section key={topic}>
                        <h3>{topic}</h3>
                        {questions.map((question) => (
                          <button key={question} type="button" disabled={sending} onClick={() => void ask(question)}>
                            {question}
                          </button>
                        ))}
                      </section>
                    ))}
                  </div>
                </>
              )}
              {shown === 'chat' && (
                <div style={{ zoom }}>
                  {turns.map((turn, i) => {
                    const notice = noticeBefore(turns, i);
                    return (
                      <Fragment key={turn.id}>
                        {notice && <Swap notice={notice} onPick={() => setPicking({ provider, redo: null })} />}
                        <article className={styles.turn} data-turn={i}>
                          <h2 className={turn.question.length > 160 ? styles.long : undefined}>{turn.question}</h2>
                          {turn.answer ? (
                            <>
                              <AnswerBody content={turn.answer.content} />
                              <div className={styles.meta}>
                                {config.showToolTrace && turn.answer.trace.length > 0 && (
                                  <Source trace={turn.answer.trace} />
                                )}
                                <span>Respondido por {turn.answer.model.label}</span>
                                <button
                                  type="button"
                                  className={styles.link}
                                  disabled={sending}
                                  onClick={() => setPicking({ provider: turn.answer!.model.provider, redo: turn.id })}
                                >
                                  Refazer com outro modelo
                                </button>
                              </div>
                            </>
                          ) : turn.error ? (
                            <div role="alert">
                              <p className={styles.error}>{turn.error}</p>
                              <div className={styles.actions}>
                                <button
                                  type="button"
                                  className={styles.link}
                                  disabled={sending}
                                  onClick={() => void ask(turn.question, selected, { replacing: turn.id })}
                                >
                                  Tentar de novo
                                </button>
                                <button
                                  type="button"
                                  className={styles.link}
                                  onClick={() => setPicking({ provider, redo: null })}
                                >
                                  Trocar de modelo
                                </button>
                                <button
                                  type="button"
                                  className={styles.link}
                                  onClick={() => {
                                    setKeyProvider(turn.requested.provider);
                                    go('config');
                                  }}
                                >
                                  Conferir a chave
                                </button>
                              </div>
                            </div>
                          ) : (
                            <p className={styles.pending} role="status">
                              <i /> Consultando os dados do sistema…
                            </p>
                          )}
                        </article>
                      </Fragment>
                    );
                  })}
                  {upcoming && <Swap notice={{ kind: 'next', to: inUse.label }} />}
                </div>
              )}
            </div>

            {shown !== 'config' && (
              <form
                className={styles.ask}
                onSubmit={(event) => {
                  event.preventDefault();
                  send();
                }}
              >
                <textarea
                  ref={inputRef}
                  rows={1}
                  maxLength={MAX_QUESTION}
                  value={input}
                  onChange={(event) => setInput(event.target.value)}
                  onKeyDown={(event) => {
                    // `isComposing`: Enter que só confirma um acento não envia.
                    if (event.key === 'Enter' && !event.shiftKey && !event.nativeEvent.isComposing) {
                      event.preventDefault();
                      send();
                    }
                  }}
                  aria-label="Pergunta"
                  placeholder="Escreva sua pergunta"
                />
                <div className={styles.tools}>
                  <button
                    ref={modelRef}
                    type="button"
                    className={styles.model}
                    aria-haspopup="dialog"
                    aria-expanded={picking !== null}
                    aria-label={`Modelo em uso: ${inUse.label}. Trocar`}
                    title={inUse.id}
                    onClick={() => setPicking({ provider, redo: null })}
                  >
                    <span key={inUse.id}>{inUse.label}</span>
                    <ChevronUpIcon />
                  </button>
                  <EffortPill
                    value={config.effort}
                    onChange={(effort) => change((saved) => ({ ...saved, effort }))}
                    active={open}
                    disabled={sending}
                  />
                  <button
                    className={`${styles.round} ${styles.send}`}
                    disabled={sending || !input.trim()}
                    aria-label="Enviar pergunta"
                  >
                    <ArrowUpIcon />
                  </button>
                </div>
                {inUseOption?.supportsReasoning === false && config.effort !== 'auto' && (
                  <p className={styles.note}>Este modelo não informa suporte a esforço, e o ajuste pode não ter efeito.</p>
                )}
              </form>
            )}

            {picking && (
              <ModelPanel
                title={picking.redo ? 'Refazer a resposta com' : 'Quem responde'}
                provider={picking.provider}
                onProvider={(next) => setPicking({ ...picking, provider: next })}
                hasKey={(id) => config.apiKeys[id] !== ''}
                catalog={catalogOf(picking.provider)}
                current={picking.provider === provider ? inUse.id : null}
                retired={picking.provider === provider ? retired : null}
                onPick={pick}
                onNeedKey={(id) => {
                  setKeyProvider(id);
                  go('config');
                }}
                onRefresh={() => void loadCatalog(picking.provider, config.apiKeys[picking.provider], true)}
                refreshing={refreshing === picking.provider}
                onClose={closePanel}
              />
            )}
          </div>
        </div>
      </dialog>
    </>,
    document.body,
  );
}
