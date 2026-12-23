'use client';

import {
  ArrowLeftIcon,
  ArrowUpIcon,
  ChevronUpIcon,
  HistoryIcon,
  ImagePlusIcon,
  Maximize2Icon,
  Minimize2Icon,
  PlusIcon,
  SlidersHorizontalIcon,
  SquareIcon,
  XIcon,
} from 'lucide-react';
import { Fragment, useCallback, useEffect, useLayoutEffect, useRef, useState, type CSSProperties } from 'react';
import { createPortal, flushSync } from 'react-dom';
import {
  CHAT_FONT_FAMILY_OPTIONS,
  CHAT_FONT_SIZE_OPTIONS,
  defaultAssistantConfig,
  apiKeyOf,
  isAssistantEnabledAndReady,
  isProviderReady,
  isUnconfigured,
  withAccounts,
  loadAssistantConfig,
  saveAssistantConfig,
  subscribeAssistantConfig,
  subscribeOpenAssistantSettings,
  withModel,
  type AssistantClientConfig,
} from '@/lib/ai-assistant/client-config';
import {
  chatHistory,
  interruptTurn,
  isPending,
  noticeBefore,
  upcomingModel,
  type AssistantTurn,
  type ModelRef,
  type SwitchNotice,
} from '@/lib/ai-assistant/conversation';
import { passageLine, type Passage } from '@/lib/ai-assistant/passage';
import { MAX_IMAGES, questionForImages, type ChatImage } from '@/lib/ai-assistant/images';
import { readEventStream } from '@/lib/ai-assistant/event-stream';
import { effortFor } from '@/lib/ai-assistant/model-efforts';
import { isListed, replacementsFor } from '@/lib/ai-assistant/model-fallback';
import { labOf } from '@/lib/ai-assistant/model-lab';
import {
  isAgent,
  type AgentAccountDto,
  type AiAgentId,
  type AiKeyProviderId,
  AI_PROVIDERS,
  type AiModelOption,
  type AiProviderId,
  type AssistantStreamEvent,
  type ModelCatalogDto,
  type ToolTraceItem,
} from '@/lib/ai-assistant/types';
import { describeQuery } from '@/lib/ai-assistant/query-label';
import { applyProgress, firstSteps, formatDuration } from '@/lib/ai-assistant/work-log';
import { api, apiResponse } from '@/lib/api';
import { CHART_TOOL } from '@/lib/ai-assistant/chart-book';
import { REPORT_TOOLS, type Report } from '@/lib/ai-assistant/report-format';
import { reportToEdit, versionsOf } from '@/lib/ai-assistant/report-versions';
import { AnswerBody } from './answer-body';
import { AssistantSettings } from './assistant-settings';
import styles from './assistant.module.css';
import { ReportCard } from './report-card';
import { ReportPanel } from './report-panel';
import { ConnectGuide, ConnectStart, type AgentAction } from './connect-guide';
import { EffortPill } from './effort-pill';
import { HistoryList } from './history-list';
import { ImageStrip } from './image-strip';
import { LabIcon } from './lab-icon';
import { dismissDocument, glide, stillMotion } from './glide';
import { lastConversation, rememberConversation } from './last-conversation';
import { ModelPanel } from './model-panel';
import { ACCEPTED_IMAGES, imageFiles, useImages } from './use-images';
import { useHistory } from './use-history';
import { useLauncherSpot } from './use-launcher-spot';
import { usePanelSize } from './use-panel-size';
import { WorkSteps } from './work-steps';

type View = 'home' | 'chat' | 'history' | 'config';

/** Abaixo disto o documento cobriria a conversa: só abre se a pessoa pedir. */
const ROOM_FOR_DOCUMENT = 900;

/** Quantas conversas guardadas aparecem na tela inicial. */
const RECENT = 3;

const MAX_QUESTION = 8000;
const CONNECTION_LOST = 'A conexão caiu antes de a resposta ficar pronta. Tente de novo.';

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

const EASE_OUT = 'cubic-bezier(0.2, 0.8, 0.2, 1)';

/** Segura o último valor na tela por `ms` depois que ele some, para a saída poder ser animada. */
function useLinger<T>(value: T | null, ms: number): { shown: T | null; leaving: boolean } {
  const [held, setHeld] = useState(value);
  if (value !== null && value !== held) setHeld(value);
  useEffect(() => {
    if (value !== null || held === null) return;
    const timer = setTimeout(() => setHeld(null), ms);
    return () => clearTimeout(timer);
  }, [value, held, ms]);
  return { shown: value ?? held, leaving: value === null && held !== null };
}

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

function Source({ trace: all }: { trace: ToolTraceItem[] }) {
  // Montar um gráfico não é consultar uma base.
  const trace = all.filter((item) => item.name !== CHART_TOOL && !REPORT_TOOLS.includes(item.name));
  if (trace.length === 0) return null;
  const names = [...new Set(trace.map((item) => item.label))];
  return (
    <details className={styles.source}>
      <summary>
        Fonte: {names.join(', ')} ({trace.length === 1 ? '1 consulta' : `${trace.length} consultas`})
      </summary>
      <ul>
        {trace.map((item, i) => {
          const searched = describeQuery(item.args);
          return (
            <li key={i}>
              <b>{item.label}</b>
              {searched && ` (${searched})`}
              {item.summary ? `: ${item.summary}` : ''}
            </li>
          );
        })}
      </ul>
    </details>
  );
}

export interface BudgetAssistantProps {
  year?: number | null;
}

/**
 * Assistente do orçamento: janela no canto, que não cobre nem trava a página, com a
 * conversa, a troca de modelo e as configurações. Cresce a partir do próprio botão.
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
  /** Identifica no histórico a conversa que está na tela. */
  const [conversation, setConversation] = useState(newId);
  /** Resposta cujo relatório está aberto ao lado. */
  const [documentTurn, setDocumentTurn] = useState<string | null>(null);
  /** Resposta que acabou de chegar: só ela entra animada. */
  const [fresh, setFresh] = useState<string | null>(null);
  /** Como terminou a pergunta com a janela fechada; o botão avisa. */
  const [unseen, setUnseen] = useState<'answer' | 'error' | null>(null);
  const [input, setInput] = useState('');
  const attached = useImages();
  /** Uma imagem está sendo arrastada sobre a conversa. */
  const [dropping, setDropping] = useState(false);
  const fileRef = useRef<HTMLInputElement | null>(null);
  const [catalogs, setCatalogs] = useState<Partial<Record<AiProviderId, ModelCatalogDto>>>({});
  const [refreshing, setRefreshing] = useState<AiProviderId | null>(null);
  /** Painel de modelos aberto: para trocar o que está em uso ou só para refazer uma pergunta. */
  const [picking, setPicking] = useState<{ provider: AiProviderId; redo: string | null } | null>(null);
  /** Assinaturas liberadas neste servidor e a situação da conta de quem está logado. */
  const [loadedAccounts, setAccounts] = useState<AgentAccountDto[] | null>(null);
  const accounts = loadedAccounts ?? [];
  const accountsRef = useRef(loadedAccounts);
  accountsRef.current = loadedAccounts;
  /** Assinatura sendo conectada passo a passo, no lugar das configurações. */
  const [guide, setGuide] = useState<AiAgentId | null>(null);
  /** Preferiu informar uma chave na primeira vez. */
  const [byKey, setByKey] = useState(false);
  const [keyProvider, setKeyProvider] = useState<AiProviderId>('openrouter');

  const pickPanel = useLinger(picking, 200);

  const shellRef = useRef<HTMLDivElement | null>(null);
  const sheetRef = useRef<HTMLDivElement | null>(null);
  const abortRef = useRef<AbortController | null>(null);
  const openRef = useRef(open);
  openRef.current = open;
  const turning = useRef(false);
  /** O relatório sobre o qual foi o último pedido, para mostrar o que mudou nele. */
  const editedRef = useRef<{ turn: string; report?: Report } | null>(null);
  /** De onde a pergunta saiu (campo ou sugestão), para ela viajar até o lugar dela. */
  const originRef = useRef<DOMRect | null>(null);
  /** A leitura está no fim: a etapa nova pode puxar a rolagem. */
  const following = useRef(true);
  const launcherRef = useRef<HTMLButtonElement | null>(null);
  const launcher = useLauncherSpot(launcherRef);
  const wasOpen = useRef(false);
  const bodyRef = useRef<HTMLDivElement | null>(null);
  const inputRef = useRef<HTMLTextAreaElement | null>(null);
  const modelRef = useRef<HTMLButtonElement | null>(null);
  /** Ignora a rolagem que o próprio código provoca ao marcar a pergunta atual. */
  const quietUntil = useRef(0);

  const ready = isAssistantEnabledAndReady(config);
  const unconfigured = isUnconfigured(config);
  /** Quem nunca configurou não teria como descobrir o assistente: o botão convida. */
  const inviting = mounted && unconfigured && !config.inviteDismissed;
  const invited = inviting && accounts.some((item) => !item.problem);
  const shown: View = ready ? view : 'config';
  const versions = shown === 'chat' ? versionsOf(turns, documentTurn) : [];
  const beside = versions.length > 0;
  const panel = usePanelSize(launcher.spot, beside);
  const sending = turns.some(isPending);
  const history = useHistory(conversation, turns, open && ready);
  const zoom = CHAT_FONT_SIZE_OPTIONS.find((option) => option.id === config.fontSize)?.zoom ?? 1;

  /* ── Voltar à conversa depois de recarregar ── */
  const turnsRef = useRef(turns);
  turnsRef.current = turns;
  const [restored, setRestored] = useState(false);
  const restoring = useRef(false);
  useEffect(() => {
    if (!ready || restoring.current) return;
    restoring.current = true;
    const last = lastConversation();
    if (!last) return setRestored(true);
    void history.read(last.id).then((content) => {
      // Quem já começou outra pergunta enquanto ela vinha fica na nova.
      if (content?.length && turnsRef.current.length === 0) {
        setConversation(last.id);
        setTurns(content);
        setCurrent(content.length - 1);
        setDocumentTurn(last.document);
        setView('chat');
        if (last.open) setOpen(true);
      }
      setRestored(true);
    });
  }, [ready]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    if (restored) rememberConversation(turns.length > 0 ? { id: conversation, open, document: documentTurn } : null);
  }, [restored, conversation, turns.length, open, documentTurn]);

  /* ── Configuração ── */
  /** Pergunta pronta vinda de um gráfico: entra no campo, sem apagar o que já estava escrito, e a pessoa envia. */
  const suggest = useCallback((question: string) => {
    setInput((current) => (current.trim() ? `${current.trimEnd()}\n${question}` : question));
    inputRef.current?.focus({ preventScroll: true });
  }, []);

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
        setGuide(null);
        setByKey(false);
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
  const efforts = inUseOption?.efforts;
  const inUseLab = labOf(inUse.provider, inUse.id);

  const listProvider = picking?.provider ?? provider;
  const listKey = apiKeyOf(config, listProvider);
  const listReady = isProviderReady(config, listProvider);
  useEffect(() => {
    if (open && listReady) void loadCatalog(listProvider, listKey);
  }, [open, listProvider, listKey, listReady, loadCatalog]);

  /* ── Assinaturas ── */
  const noteAccounts = useCallback(
    (list: AgentAccountDto[]) => {
      setAccounts(list);
      const saved = loadAssistantConfig();
      if (withAccounts(saved, list) !== saved) change((current) => withAccounts(current, list));
    },
    [change],
  );
  const connecting = accounts.some((item) => item.login && item.login.state !== 'error');
  useEffect(() => {
    if (!open && !inviting) return;
    let left = false;
    const load = () =>
      api<AgentAccountDto[]>('/assistant/agents').then(
        (list) => !left && noteAccounts(list),
        () => !left && setAccounts((shownNow) => shownNow ?? []), // fica o que já está na tela
      );
    void load();
    // A pessoa conclui o login em outra página; aqui só dá para perguntar se já entrou.
    const timer = open && connecting ? setInterval(load, 3000) : undefined;
    return () => {
      left = true;
      clearInterval(timer);
    };
  }, [open, inviting, connecting, noteAccounts]);

  async function accountAction(agent: AiAgentId, action: AgentAction, code?: string) {
    const account = await api<AgentAccountDto>('/assistant/agents', {
      method: 'POST',
      body: JSON.stringify({ agent, action, code }),
    });
    // A lista pode ter mudado enquanto o servidor respondia.
    noteAccounts((accountsRef.current ?? []).map((item) => (item.agent === agent ? account : item)));
  }

  /* ── Abrir e fechar ── */
  // A janela fechada tem o tamanho exato do botão, que muda com o texto dele.
  useLayoutEffect(() => {
    shellRef.current?.style.setProperty('--botao', `${launcherRef.current?.offsetWidth ?? 54}px`);
  });

  useEffect(() => {
    if (!open && wasOpen.current) launcherRef.current?.focus();
    if (open) setUnseen(null);
    wasOpen.current = open;
  }, [open]);

  useEffect(() => {
    if (open && (shown === 'home' || shown === 'chat')) inputRef.current?.focus({ preventScroll: true });
  }, [open, shown]);

  useEffect(() => () => abortRef.current?.abort(), []);

  /** Troca o documento ao lado, com o cartão dele parado no mesmo lugar da conversa. */
  function moveDocument(index: number, change: () => void) {
    const cardGap = () => {
      const body = bodyRef.current;
      const card = body?.querySelector(`[data-turn="${index}"] [data-opened]`);
      return body && card ? body.getBoundingClientRect().bottom - card.getBoundingClientRect().bottom : null;
    };
    const before = cardGap();
    glide(shellRef.current, change, () => {
      const now = cardGap();
      if (before === null || now === null) return;
      quietUntil.current = performance.now() + 250;
      bodyRef.current!.scrollTop += Math.max(12, before) - now;
    });
  }

  function toggleDocument(index: number) {
    const { id } = turns[index]!;
    if (beside && id === documentTurn) return void closeDocument();
    setCurrent(index);
    moveDocument(index, () => setDocumentTurn(id));
  }

  async function closeDocument() {
    const index = turns.findIndex((turn) => turn.id === documentTurn);
    await dismissDocument(shellRef.current);
    moveDocument(index, () => setDocumentTurn(null));
    inputRef.current?.focus({ preventScroll: true });
  }

  /** O pedido feito no próprio documento. */
  function askAbout(request: string, passage: Passage) {
    // O documento cobre a conversa: sai da frente para a pessoa acompanhar a resposta.
    const covered = inputRef.current?.checkVisibility?.({ visibilityProperty: true }) === false;
    void ask(request, selected, { passage, about: documentTurn });
    if (covered) void closeDocument();
  }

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
    following.current = body.scrollTop + body.clientHeight >= body.scrollHeight - 60;
    const tops = [...body.querySelectorAll('[data-turn]')].map((turn) => topWithin(body, turn));
    const reached = tops.filter((top) => top <= body.scrollTop + 120).length - 1;
    setCurrent(atEnd ? tops.length - 1 : Math.max(0, reached));
  }

  const settled = turns.filter((turn) => !isPending(turn)).length;
  useLayoutEffect(() => {
    if (!open || shown !== 'chat') return;
    scrollToTurn(current);
    const origin = originRef.current;
    originRef.current = null;
    const title = bodyRef.current?.querySelector<HTMLElement>(`[data-turn="${current}"] h2`);
    if (!origin || !title || stillMotion()) return;
    const place = title.getBoundingClientRect();
    title.animate(
      [
        {
          transform: `translate(${(origin.left - place.left) / zoom}px, ${(origin.top - place.top) / zoom}px) scale(0.76)`,
          opacity: 0.4,
        },
        { transform: 'none', opacity: 1 },
      ],
      { duration: 420, easing: EASE_OUT },
    );
    // Só quando chega pergunta ou resposta, ou quando a conversa volta à tela.
  }, [open, shown, turns.length, settled, scrollToTurn]); // eslint-disable-line react-hooks/exhaustive-deps

  /** A etapa nova aparece sozinha, a menos que a pessoa tenha subido para reler algo. */
  const running = turns.find(isPending)?.work?.steps;
  useEffect(() => {
    const body = bodyRef.current;
    if (!running || !body || !following.current || body.scrollHeight <= body.clientHeight) return;
    quietUntil.current = performance.now() + 500;
    body.scrollTo({ top: body.scrollHeight, behavior: stillMotion() ? 'auto' : 'smooth' });
  }, [running]);

  /* ── Perguntar ── */
  async function ask(question: string, using: ModelRef = selected, options: { replacing?: string; history?: AssistantTurn[]; images?: ChatImage[]; passage?: Passage; about?: string | null } = {}) {
    const text = question.trim();
    const key = apiKeyOf(config, using.provider);
    if (!text || sending || !isProviderReady(config, using.provider)) return;

    const before = turns.filter((turn) => turn.id !== options.replacing);
    const past = options.history ?? before;
    const id = newId();
    const startedAt = Date.now();
    const abort = new AbortController();
    abortRef.current = abort;
    const report = reportToEdit(past, options.about ?? documentTurn);
    editedRef.current = { turn: id, report };
    following.current = true;
    setTurns([...before, { id, question: text, ...(options.images?.length ? { images: options.images } : {}), ...(options.passage ? { passage: options.passage } : {}), requested: using, work: { startedAt, steps: firstSteps(startedAt) } }]);
    setCurrent(before.length);
    setView('chat');
    const patch = (change: (turn: AssistantTurn) => AssistantTurn) =>
      setTurns((all) => all.map((turn) => (turn.id === id ? change(turn) : turn)));
    let ended = false;
    const end = (outcome: 'answer' | 'error', change: (turn: AssistantTurn) => AssistantTurn) => {
      ended = true;
      patch(change);
      if (!openRef.current) setUnseen(outcome);
    };
    try {
      const response = await apiResponse('/assistant/chat', {
        method: 'POST',
        headers: { 'x-ai-api-key': key },
        signal: abort.signal,
        body: JSON.stringify({
          provider: using.provider,
          model: using.id,
          effort: config.effort,
          year,
          customInstructions: config.customInstructions.trim() || undefined,
          messages: chatHistory(past, text, options.images, options.passage),
          report,
        }),
      });
      await readEventStream<AssistantStreamEvent>(response, (event) => {
        if (abort.signal.aborted) return;
        if (event.type === 'error') {
          end('error', (turn) => interruptTurn(turn, event.message));
        } else if (event.type === 'done') {
          const { response: result } = event;
          const arrive = () => {
            setFresh(id);
            if (result.report) setDocumentTurn((shownNow) => (shownNow || window.innerWidth >= ROOM_FOR_DOCUMENT ? id : shownNow));
            end('answer', (turn) => ({
              ...turn,
              answer: {
                content: result.reply,
                report: result.report,
                trace: result.toolTrace,
                model: { provider: result.provider, id: result.model, label: result.modelLabel },
                switched: result.modelSwitch,
              },
              work: turn.work && { ...turn.work, tookMs: Date.now() - startedAt },
            }));
          };
          if (result.report) glide(shellRef.current, arrive);
          else arrive();
        } else {
          const now = Date.now();
          patch((turn) => (turn.work ? { ...turn, work: { ...turn.work, steps: applyProgress(turn.work.steps, event, now) } } : turn));
        }
      });
      if (!ended && !abort.signal.aborted) throw new Error(CONNECTION_LOST);
    } catch (error) {
      if (abort.signal.aborted || ended) return; // quem mandou parar já encerrou a pergunta
      // O navegador descreve queda de rede em inglês, com um TypeError.
      const message = error instanceof Error && !(error instanceof TypeError) ? error.message : CONNECTION_LOST;
      end('error', (turn) => interruptTurn(turn, message));
    }
  }

  function stop() {
    abortRef.current?.abort();
    setTurns((all) => all.map((turn) => (isPending(turn) ? interruptTurn(turn) : turn)));
    inputRef.current?.focus();
  }

  /** A folha sai por cima e outra, em branco, sobe no lugar. */
  async function turnSheet(change: () => void) {
    const sheet = sheetRef.current;
    if (!sheet || turning.current) return;
    if (stillMotion()) {
      change();
      return;
    }
    turning.current = true;
    const leaving = sheet.animate([{ transform: 'none' }, { transform: 'translateY(-104%) rotate(-1.5deg)' }], {
      duration: 260,
      easing: 'cubic-bezier(0.5, 0, 0.75, 0.3)',
      fill: 'forwards',
    });
    await leaving.finished.catch(() => {});
    flushSync(change);
    leaving.cancel();
    sheet.animate([{ transform: 'translateY(104%)' }, { transform: 'none' }], { duration: 440, easing: EASE_OUT });
    turning.current = false;
  }

  function newConversation() {
    setPicking(null);
    if (sending) stop();
    void turnSheet(() => {
      setConversation(newId());
      setTurns([]);
      setCurrent(0);
      go('home');
    }).then(() => inputRef.current?.focus({ preventScroll: true }));
  }

  async function openConversation(id: string) {
    if (id === conversation && turns.length > 0) return go('chat');
    if (sending) stop();
    const content = await history.read(id);
    if (!content) return go('history'); // o motivo aparece lá
    void turnSheet(() => {
      setConversation(id);
      setTurns(content);
      setCurrent(content.length - 1);
      go('chat');
    });
  }

  async function deleteConversation(id: string) {
    if (id === conversation && sending) stop();
    if (!(await history.remove(id)) || id !== conversation) return;
    setConversation(newId());
    setTurns([]);
    setCurrent(0);
  }

  const canSend = !sending && !attached.reading && (input.trim() !== '' || attached.images.length > 0);
  function send() {
    if (!canSend) return;
    const { images } = attached;
    const text = input.trim() ? input : questionForImages(images.length);
    originRef.current = inputRef.current?.getBoundingClientRect() ?? null;
    setInput('');
    attached.clear();
    setPicking(null);
    void ask(text, selected, { images });
  }

  function pick(from: AiProviderId, model: AiModelOption) {
    const redo = turns.findIndex((turn) => turn.id === picking?.redo);
    closePanel();
    if (redo >= 0) {
      // Sem a resposta anterior no histórico: o outro modelo a repetiria em vez de consultar.
      const using = { provider: from, id: model.id, label: model.label };
      void ask(turns[redo]!.question, using, { history: turns.slice(0, redo), images: turns[redo]!.images, passage: turns[redo]!.passage });
      return;
    }
    change((saved) => withModel(saved, from, model.id));
    // O aviso "a próxima resposta será de…" nasce no fim da conversa.
    requestAnimationFrame(() => {
      const body = bodyRef.current;
      if (body && shown === 'chat') body.scrollTop = body.scrollHeight;
    });
  }

  async function testKey(id: AiKeyProviderId, key: string): Promise<number> {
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

  const asking = shown === 'home' || shown === 'chat';
  const upcoming = !sending && upcomingModel(turns, selected) !== null;
  const fontFamily = CHAT_FONT_FAMILY_OPTIONS.find((option) => option.id === config.fontFamily)?.css;
  const go = (next: View) => {
    setPicking(null);
    setFresh(null);
    setGuide(null);
    setByKey(false);
    setView(next);
    if (bodyRef.current) bodyRef.current.scrollTop = 0;
  };

  const openGuide = (agent: AiAgentId) => {
    go('config');
    setGuide(agent);
  };
  const startUsing = (agent: AiAgentId) => {
    change((saved) => ({ ...withModel(saved, agent, saved.models[agent]), enabled: true }));
    go('home');
  };
  const starting = unconfigured && !byKey;
  const guided = guide && accounts.find((item) => item.agent === guide);

  const step = running?.findLast((item) => item.state === 'running');
  const launcherText = !ready
    ? 'Ativar o assistente'
    : sending
    ? (step?.title ?? 'Trabalhando')
    : unseen === 'answer'
      ? 'Resposta pronta'
      : unseen === 'error'
        ? 'A consulta falhou'
        : 'Pergunte ao orçamento';

  return createPortal(
    <>
      {(ready || invited) && (
        <button
          ref={launcherRef}
          type="button"
          className={`${styles.root} ${styles.launcher}`}
          data-open={open}
          data-moving={launcher.moving}
          inert={open}
          style={launcher.spot}
          title="Arraste para mudar de lugar"
          onPointerDown={launcher.startMove}
          onKeyDown={launcher.moveByKey}
          onClick={() => {
            if (launcher.wasDragged()) return;
            panel.release();
            setView(turns.length > 0 ? 'chat' : 'home');
            setOpen(true);
          }}
        >
          {sending && <i className={styles.ring} aria-hidden />}
          <span key={launcherText}>{launcherText}</span>
        </button>
      )}
      <div
        ref={shellRef}
        role="dialog"
        className={`${styles.root} ${styles.shell}`}
        style={
          {
            fontFamily,
            width: panel.size.width,
            height: panel.size.height,
            '--w': `${panel.size.width}px`,
            '--h': `${panel.size.height}px`,
            '--lugar-x': `${panel.place.right}px`,
            '--lugar-y': `${panel.place.bottom}px`,
            '--botao-x': `${launcher.spot.right}px`,
            '--botao-y': `${launcher.spot.bottom}px`,
          } as CSSProperties
        }
        aria-label="Consulta ao orçamento"
        data-open={open}
        data-document={beside}
        data-dragging={panel.dragging}
        data-maximized={panel.maximized}
        inert={!open}
        onKeyDown={(event) => {
          // As setas daqui não podem trocar a aba da página que está atrás.
          event.stopPropagation();
          if (event.key !== 'Escape') return;
          event.preventDefault();
          if (picking) closePanel();
          else if (beside && (event.target as Element).closest('[data-document]') !== event.currentTarget) void closeDocument();
          else setOpen(false);
        }}
      >
        {(['left', 'top'] as const).map((edge) => (
          <i
            key={edge}
            className={styles.handle}
            data-edge={edge}
            aria-hidden
            onPointerDown={(event) => panel.startDrag(edge, event)}
            onDoubleClick={panel.reset}
          />
        ))}
        <button
          type="button"
          className={styles.handle}
          data-edge="corner"
          aria-label="Redimensionar a janela com as setas do teclado"
          title="Arraste para redimensionar. Dois cliques voltam ao tamanho padrão."
          onPointerDown={(event) => panel.startDrag('corner', event)}
          onDoubleClick={panel.reset}
          onKeyDown={panel.resizeByKey}
        />
        <div className={styles.main} data-part="chat">
        <div className={styles.frame}>
          <div className={`${styles.rail} ${styles.onGreen}`} data-part="rail">
            <h1 className={styles.title}>Consulta ao orçamento</h1>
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
              {ready && (
                <button
                  type="button"
                  className={styles.footButton}
                  disabled={shown === 'home' && turns.length === 0}
                  aria-label="Nova conversa"
                  title="Nova conversa"
                  onClick={newConversation}
                >
                  <PlusIcon />
                  <span>Nova conversa</span>
                </button>
              )}
              {ready && (
                <button
                  type="button"
                  className={styles.footButton}
                  aria-current={shown === 'history'}
                  aria-label="Histórico"
                  title="Histórico"
                  onClick={() => go('history')}
                >
                  <HistoryIcon />
                  <span>Histórico</span>
                </button>
              )}
              {ready && (shown === 'config' || shown === 'history') ? (
                <button
                  type="button"
                  className={styles.footButton}
                  aria-label="Voltar"
                  title="Voltar"
                  onClick={() => go(turns.length > 0 ? 'chat' : 'home')}
                >
                  <ArrowLeftIcon />
                  <span>Voltar</span>
                </button>
              ) : (
                <button
                  type="button"
                  className={styles.footButton}
                  aria-current={shown === 'config'}
                  aria-label="Configurações"
                  title="Configurações"
                  onClick={() => {
                    setKeyProvider(provider);
                    go('config');
                  }}
                >
                  <SlidersHorizontalIcon />
                  <span>Configurações</span>
                </button>
              )}
            </div>
          </div>

          <div className={styles.window} data-part="window">
            <button
              type="button"
              className={`${styles.round} ${styles.expand}`}
              onClick={panel.toggle}
              aria-label={panel.maximized ? 'Restaurar o tamanho' : 'Maximizar'}
              title={panel.maximized ? 'Restaurar o tamanho' : 'Maximizar'}
            >
              {panel.maximized ? <Minimize2Icon /> : <Maximize2Icon />}
            </button>
            <button
              type="button"
              className={styles.round}
              onClick={() => setOpen(false)}
              aria-label="Fechar o assistente"
              title="Fechar"
            >
              <XIcon />
            </button>
          </div>

          <div className={styles.stage}>
            <div
              ref={sheetRef}
              className={`${styles.sheet} ${picking ? styles.picking : ''}`}
              data-dropping={dropping}
              style={{ '--zoom': zoom } as CSSProperties}
              onDragOver={(event) => {
                if (!asking || !event.dataTransfer.types.includes('Files')) return;
                event.preventDefault();
                setDropping(true);
              }}
              onDragLeave={(event) => {
                if (!event.currentTarget.contains(event.relatedTarget as Node | null)) setDropping(false);
              }}
              onDrop={(event) => {
                setDropping(false);
                if (!asking || !event.dataTransfer.types.includes('Files')) return;
                // Mesmo sem imagem: o navegador abriria o arquivo no lugar do sistema.
                event.preventDefault();
                void attached.add(event.dataTransfer.files);
              }}
            >
              <div
                className={styles.body}
                data-part="text"
                ref={bodyRef}
                onScroll={followScroll}
                onClick={picking ? () => setPicking(null) : undefined}
              >
                {shown === 'config' && guided && (
                  <ConnectGuide
                    key={guided.agent}
                    agent={guided.agent}
                    account={guided}
                    onAction={accountAction}
                    onUse={() => startUsing(guided.agent)}
                    onBack={() => go('config')}
                  />
                )}
                {shown === 'config' && !guided && starting && loadedAccounts === null && (
                  <p role="status" className={styles.waiting}>
                    <i className={styles.ring} aria-hidden /> Carregando…
                  </p>
                )}
                {shown === 'config' && !guided && starting && accounts.length > 0 && (
                  <ConnectStart
                    accounts={accounts}
                    onConnect={openGuide}
                    onUseKey={() => {
                      setKeyProvider('openrouter');
                      setByKey(true);
                    }}
                    onDismiss={() => {
                      change((saved) => ({ ...saved, inviteDismissed: true }));
                      setOpen(false);
                    }}
                  />
                )}
                {shown === 'config' && !guided && (!starting || loadedAccounts?.length === 0) && (
                  <AssistantSettings
                    config={config}
                    onChange={change}
                    provider={keyProvider}
                    onProvider={setKeyProvider}
                    onTest={testKey}
                    accounts={accounts}
                    onAccountAction={accountAction}
                    onConnect={openGuide}
                    onUse={startUsing}
                  />
                )}
                {shown === 'history' && (
                  <HistoryList
                    items={history.items}
                    problem={history.problem}
                    current={turns.length > 0 ? conversation : ''}
                    onOpen={(id) => void openConversation(id)}
                    onDelete={(id) => void deleteConversation(id)}
                    onRetry={() => void history.load()}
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
                            <button
                              key={question}
                              type="button"
                              disabled={sending}
                              onClick={(event) => {
                                originRef.current = event.currentTarget.getBoundingClientRect();
                                void ask(question);
                              }}
                            >
                              {question}
                            </button>
                          ))}
                        </section>
                      ))}
                    </div>
                    {history.items && history.items.length > 0 && (
                      <section className={styles.recent}>
                        <h3>Suas últimas conversas</h3>
                        {history.items.slice(0, RECENT).map((item) => (
                          <button key={item.id} type="button" title={item.questions[0]} onClick={() => void openConversation(item.id)}>
                            {item.questions[0]}
                          </button>
                        ))}
                        {history.items.length > RECENT && (
                          <button type="button" className={styles.link} onClick={() => go('history')}>
                            Ver todo o histórico
                          </button>
                        )}
                      </section>
                    )}
                  </>
                )}
                {shown === 'chat' && (
                  <div className={styles.chat} style={{ zoom }}>
                    {turns.map((turn, i) => {
                      const notice = noticeBefore(turns, i);
                      return (
                        <Fragment key={turn.id}>
                          {notice && <Swap notice={notice} onPick={() => setPicking({ provider, redo: null })} />}
                          <article className={styles.turn} data-turn={i} data-fresh={turn.id === fresh}>
                            <h2 className={turn.question.length > 160 ? styles.long : undefined}>{turn.question}</h2>
                            {turn.passage && <p className={styles.about}>{passageLine(turn.passage)}</p>}
                            {turn.images && <ImageStrip images={turn.images} />}
                            {turn.answer ? (
                              <>
                                <AnswerBody content={turn.answer.content} name={turn.question} onAsk={suggest} />
                                {turn.answer.report && <ReportCard report={turn.answer.report} opened={beside && turn.id === documentTurn} onToggle={() => toggleDocument(i)} />}
                                <div className={styles.meta}>
                                  {config.showToolTrace && <Source trace={turn.answer.trace} />}
                                  <span>
                                  Respondido por {turn.answer.model.label}
                                  {turn.work?.tookMs !== undefined && ` em ${formatDuration(turn.work.tookMs)}`}
                                </span>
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
                            ) : isPending(turn) ? (
                              turn.work && <WorkSteps steps={turn.work.steps} startedAt={turn.work.startedAt} live />
                            ) : (
                              <div>
                                {turn.work && turn.work.steps.length > 1 && (
                                  <WorkSteps steps={turn.work.steps} startedAt={turn.work.startedAt} live={false} />
                                )}
                                {turn.error ? (
                                  <p role="alert" className={styles.error}>
                                    {turn.error}
                                  </p>
                                ) : (
                                  <p className={styles.stopped}>Você parou antes da resposta.</p>
                                )}
                                <div className={styles.actions}>
                                  <button
                                    type="button"
                                    className={styles.link}
                                    disabled={sending}
                                    onClick={() => void ask(turn.question, selected, { replacing: turn.id, images: turn.images, passage: turn.passage })}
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
                                  {turn.error && (
                                    <button
                                      type="button"
                                      className={styles.link}
                                      onClick={() => {
                                        setKeyProvider(turn.requested.provider);
                                        go('config');
                                      }}
                                    >
                                      {isAgent(turn.requested.provider) ? 'Conferir a conta' : 'Conferir a chave'}
                                    </button>
                                  )}
                                </div>
                              </div>
                            )}
                          </article>
                        </Fragment>
                      );
                    })}
                    {history.unsaved && !sending && (
                      <p role="status" className={styles.stopped}>
                        Esta conversa não foi guardada no histórico.{' '}
                        <button type="button" className={styles.link} onClick={history.retry}>
                          Tentar de novo
                        </button>
                      </p>
                    )}
                    {upcoming && <Swap notice={{ kind: 'next', to: inUse.label }} />}
                  </div>
                )}
              </div>

              {asking && (
                <form
                  className={styles.ask}
                  onSubmit={(event) => {
                    event.preventDefault();
                    send();
                  }}
                >
                  {attached.images.length > 0 && <ImageStrip images={attached.images} onRemove={attached.remove} />}
                  {(attached.problem || attached.reading) && (
                    <p role="status" className={styles.imageNote}>
                      {attached.problem || 'Preparando a imagem'}
                    </p>
                  )}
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
                    onPaste={(event) => {
                      const files = imageFiles(event.clipboardData);
                      // O Excel e o Word copiam texto e imagem juntos: ali o que se quer é o texto.
                      if (files.length === 0 || event.clipboardData.getData('text/plain').trim()) return;
                      event.preventDefault();
                      void attached.add(files);
                    }}
                    aria-label="Pergunta"
                    placeholder={attached.images.length > 0 ? 'O que você quer saber da imagem?' : 'Escreva sua pergunta'}
                  />
                  <input
                    ref={fileRef}
                    type="file"
                    accept={ACCEPTED_IMAGES}
                    multiple
                    hidden
                    onChange={(event) => {
                      void attached.add(event.target.files ?? []);
                      event.target.value = ''; // a mesma imagem pode ser escolhida de novo
                      inputRef.current?.focus({ preventScroll: true });
                    }}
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
                      {inUseLab && <LabIcon lab={inUseLab} modelId={inUse.id} />}
                      <span key={inUse.id}>{inUse.label}</span>
                      <ChevronUpIcon />
                    </button>
                    {inUseOption?.supportsReasoning !== false && (
                      <EffortPill
                        value={efforts && config.effort !== 'auto' ? effortFor(efforts, config.effort) : config.effort}
                        onChange={(effort) => change((saved) => ({ ...saved, effort }))}
                        efforts={efforts}
                        active={open}
                        disabled={sending}
                      />
                    )}
                    <button
                      type="button"
                      className={`${styles.round} ${styles.attach}`}
                      disabled={attached.images.length >= MAX_IMAGES}
                      onClick={() => fileRef.current?.click()}
                      aria-label="Anexar imagem"
                      title="Anexar imagem. Também dá para colar ou arrastar."
                    >
                      <ImagePlusIcon />
                    </button>
                    {sending ? (
                      <button
                        type="button"
                        className={`${styles.round} ${styles.send} ${styles.stop}`}
                        onClick={stop}
                        aria-label="Parar"
                        title="Parar"
                      >
                        <SquareIcon />
                      </button>
                    ) : (
                      <button className={`${styles.round} ${styles.send}`} disabled={!canSend} aria-label="Enviar pergunta">
                        <ArrowUpIcon />
                      </button>
                    )}
                  </div>
                </form>
              )}

              {pickPanel.shown && (
                <ModelPanel
                  leaving={pickPanel.leaving}
                  title={pickPanel.shown.redo ? 'Refazer a resposta com' : 'Quem responde'}
                  provider={pickPanel.shown.provider}
                  onProvider={(next) => setPicking({ provider: next, redo: pickPanel.shown!.redo })}
                  isReady={(id) => isProviderReady(config, id)}
                  agents={accounts.map((item) => item.agent)}
                  catalog={catalogOf(pickPanel.shown.provider)}
                  current={pickPanel.shown.provider === provider ? inUse.id : null}
                  retired={pickPanel.shown.provider === provider ? retired : null}
                  onPick={pick}
                  onNeedKey={(id) => {
                    if (isAgent(id)) return openGuide(id);
                    setKeyProvider(id);
                    go('config');
                  }}
                  onRefresh={() => void loadCatalog(pickPanel.shown!.provider, apiKeyOf(config, pickPanel.shown!.provider), true)}
                  refreshing={refreshing === pickPanel.shown.provider}
                  onClose={closePanel}
                />
              )}
            </div>
          </div>
        </div>
        </div>
        {beside && (
          <ReportPanel
            versions={versions}
            turn={documentTurn!}
            onVersion={setDocumentTurn}
            onClose={() => void closeDocument()}
            onAsk={askAbout}
            sending={sending}
            before={documentTurn === fresh && editedRef.current?.turn === fresh ? editedRef.current.report : undefined}
          />
        )}
      </div>
    </>,
    document.body,
  );
}
