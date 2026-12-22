import type { ChatImage } from './images';
import type { Report } from './report-format';

/** Provedores pagos por chave de API. */
export type AiKeyProviderId = 'openai' | 'gemini' | 'anthropic' | 'openrouter';
/** Programas oficiais que rodam no servidor com a assinatura de cada pessoa (`lib/ai-agents`). */
export const AI_AGENT_IDS = ['codex-cli', 'claude-cli', 'antigravity-cli'] as const;
export type AiAgentId = (typeof AI_AGENT_IDS)[number];
export type AiProviderId = AiKeyProviderId | AiAgentId;

export const isAgent = (provider: AiProviderId): provider is AiAgentId =>
  (AI_AGENT_IDS as readonly string[]).includes(provider);

/** Conexão em andamento: a pessoa abre `url` e digita `code` lá, ou traz de lá um código. */
export interface AgentLoginDto {
  /** `checking`: o código foi entregue e o laboratório ainda não respondeu. */
  state: 'waiting' | 'checking' | 'error';
  url: string | null;
  code: string | null;
  wantsCode: boolean;
  message: string | null;
}

/** Situação da conta de quem está logado em um agente (`/api/assistant/agents`). */
export interface AgentAccountDto {
  agent: AiAgentId;
  connected: boolean;
  account: string | null;
  login: AgentLoginDto | null;
  /** Impede o uso e a conexão. */
  problem: string | null;
}

export type AiReasoningEffort = 'auto' | 'low' | 'medium' | 'high' | 'xhigh' | 'max';

export interface AiEffortOption {
  id: AiReasoningEffort;
  label: string;
  shortLabel: string;
  description: string;
}

export const AI_EFFORT_OPTIONS: AiEffortOption[] = [
  { id: 'auto', label: 'Padrão', shortLabel: 'Auto', description: 'Usa o padrão do modelo.' },
  { id: 'low', label: 'Baixo', shortLabel: 'Baixo', description: 'Mais rápido e econômico.' },
  {
    id: 'medium',
    label: 'Médio',
    shortLabel: 'Médio',
    description: 'Equilíbrio entre velocidade e profundidade.',
  },
  { id: 'high', label: 'Alto', shortLabel: 'Alto', description: 'Raciocínio mais profundo.' },
  {
    id: 'xhigh',
    label: 'Extra',
    shortLabel: 'Extra',
    description: 'Análises complexas e multietapas.',
  },
  {
    id: 'max',
    label: 'Máximo',
    shortLabel: 'Máx',
    description: 'Profundidade máxima (maior custo e latência).',
  },
];

export function isReasoningEffort(value: unknown): value is AiReasoningEffort {
  return (
    value === 'auto' ||
    value === 'low' ||
    value === 'medium' ||
    value === 'high' ||
    value === 'xhigh' ||
    value === 'max'
  );
}

export interface AiModelOption {
  id: string;
  label: string;
  group?: string;
  /** Quem faz o modelo, quando o provedor revende vários. */
  vendor?: string;
  /** Dólares por milhão de tokens lidos e escritos, quando o catálogo informa. */
  price?: { input: number; output: number };
  supportsReasoning?: boolean;
  /** Níveis de esforço que o modelo aceita, quando a lista informa. */
  efforts?: Array<Exclude<AiReasoningEffort, 'auto'>>;
  /** Sem custo por uso no OpenRouter. */
  free?: boolean;
  /** Acompanha a linha: aponta sempre para a versão mais nova e não sai do ar com ela. */
  evergreen?: boolean;
  /** Quando entrou no catálogo (segundos desde 1970). */
  created?: number;
  /** Data anunciada de retirada ("aaaa-mm-dd"). */
  expiresAt?: string;
}

/** Resposta de `GET /api/assistant/models`. */
export interface ModelCatalogDto {
  models: AiModelOption[];
  ids: string[];
  /** `false`: lista de reserva do código, que pode estar velha. */
  live: boolean;
  checkedAt: string | null;
}

export interface AiProviderMeta {
  id: AiProviderId;
  label: string;
  shortLabel: string;
  keyPlaceholder: string;
  keyDocsUrl: string;
  defaultModel: string;
  models: AiModelOption[];
}

/** Só para quando o catálogo ao vivo não responde (`model-catalog.ts`). */
export const OPENROUTER_FALLBACK_MODELS: AiModelOption[] = [
  { id: 'openrouter/free', label: 'Gratuito automático', group: 'Sempre a versão mais nova', free: true, evergreen: true },
  { id: '~openai/gpt-mini-latest', label: 'GPT Mini Latest', group: 'Sempre a versão mais nova', evergreen: true },

  // OpenAI
  { id: 'openai/gpt-6.2-astra-pro', label: 'GPT-6.2 Astra Pro', group: 'OpenAI' },
  { id: 'openai/gpt-6.2-astra', label: 'GPT-6.2 Astra', group: 'OpenAI' },
  { id: 'openai/gpt-6.2-sol-pro', label: 'GPT-6.2 Sol Pro', group: 'OpenAI' },
  { id: 'openai/gpt-6.2-sol', label: 'GPT-6.2 Sol', group: 'OpenAI' },
  { id: 'openai/gpt-6.1-terra-pro', label: 'GPT-6.1 Terra Pro', group: 'OpenAI' },
  { id: 'openai/gpt-6.1-terra', label: 'GPT-6.1 Terra', group: 'OpenAI' },
  { id: 'openai/gpt-4.1-mini', label: 'GPT-4.1 mini', group: 'OpenAI' },
  { id: 'openai/gpt-4.1', label: 'GPT-4.1', group: 'OpenAI' },

  // Anthropic
  { id: 'anthropic/claude-opus-5.5', label: 'Claude Opus 5.5', group: 'Anthropic' },
  { id: 'anthropic/claude-sonnet-5.5', label: 'Claude Sonnet 5.5', group: 'Anthropic' },
  { id: 'anthropic/claude-haiku-5.5', label: 'Claude Haiku 5.5', group: 'Anthropic' },
  { id: 'anthropic/claude-mythos-5.2', label: 'Claude Mythos 5.2', group: 'Anthropic' },
  { id: 'anthropic/claude-fable-5.2', label: 'Claude Fable 5.2', group: 'Anthropic' },
  { id: 'anthropic/claude-sonnet-4', label: 'Claude Sonnet 4', group: 'Anthropic' },

  // Google
  { id: 'google/gemini-4-neon', label: 'Gemini 4 Neon', group: 'Google' },
  { id: 'google/gemini-4-hydrogen', label: 'Gemini 4 Hydrogen', group: 'Google' },
  { id: 'google/gemini-4-carbon', label: 'Gemini 4 Carbon', group: 'Google' },
  { id: 'google/gemini-4-argon', label: 'Gemini 4 Argon', group: 'Google' },
  { id: 'google/gemini-2.5-flash', label: 'Gemini 2.5 Flash', group: 'Google' },
  { id: 'google/gemini-2.5-pro', label: 'Gemini 2.5 Pro', group: 'Google' },

  // DeepSeek
  { id: 'deepseek/deepseek-v4.1-flash', label: 'DeepSeek V4.1 Flash', group: 'DeepSeek' },
  { id: 'deepseek/deepseek-v4-pro', label: 'DeepSeek V4 Pro', group: 'DeepSeek' },
  { id: 'deepseek/deepseek-v4-flash', label: 'DeepSeek V4 Flash', group: 'DeepSeek' },
  { id: 'deepseek/deepseek-v3.2', label: 'DeepSeek V3.2', group: 'DeepSeek' },

  // Kimi (MoonshotAI)
  { id: 'moonshotai/kimi-k3.1-pro', label: 'Kimi K3.1 Pro', group: 'Kimi (MoonshotAI)' },
  { id: 'moonshotai/kimi-k3', label: 'Kimi K3', group: 'Kimi (MoonshotAI)' },
  { id: 'moonshotai/kimi-k2.7-code', label: 'Kimi K2.7 Code', group: 'Kimi (MoonshotAI)' },
  { id: 'moonshotai/kimi-k2.6', label: 'Kimi K2.6', group: 'Kimi (MoonshotAI)' },
  { id: 'moonshotai/kimi-k2.5', label: 'Kimi K2.5', group: 'Kimi (MoonshotAI)' },

  // GLM (Z.ai)
  { id: 'z-ai/glm-5.4', label: 'GLM 5.4', group: 'GLM (Z.ai)' },
  { id: 'z-ai/glm-5.3-prime', label: 'GLM 5.3 Prime', group: 'GLM (Z.ai)' },
  { id: 'z-ai/glm-5.3-flashx', label: 'GLM 5.3 FlashX', group: 'GLM (Z.ai)' },
  { id: 'z-ai/glm-5.3-flash', label: 'GLM 5.3 Flash', group: 'GLM (Z.ai)' },
  { id: 'z-ai/glm-5.3', label: 'GLM 5.3', group: 'GLM (Z.ai)' },
  { id: 'z-ai/glm-5.2', label: 'GLM 5.2', group: 'GLM (Z.ai)' },

  // Inkling (Thinking Machines)
  { id: 'thinkingmachines/inkling-2-mini', label: 'Inkling 2 Mini', group: 'Inkling (Thinking Machines)' },
  { id: 'thinkingmachines/inkling-2-small', label: 'Inkling 2 Small', group: 'Inkling (Thinking Machines)' },
  { id: 'thinkingmachines/inkling-small', label: 'Inkling Small', group: 'Inkling (Thinking Machines)' },
  { id: 'thinkingmachines/inkling', label: 'Inkling', group: 'Inkling (Thinking Machines)' },

  // Muse (Meta)
  { id: 'meta/muse-ember-1.1:free', label: 'Muse Ember 1.1 (gratuito)', group: 'Muse (Meta)' },
  { id: 'meta/muse-ember', label: 'Muse Ember', group: 'Muse (Meta)' },
  { id: 'meta/muse-wonder', label: 'Muse Wonder', group: 'Muse (Meta)' },
  { id: 'meta/muse-spark-1.3', label: 'Muse Spark 1.3', group: 'Muse (Meta)' },
  { id: 'meta/muse-spark-open', label: 'Muse Spark Open', group: 'Muse (Meta)' },
  { id: 'meta/muse-glimmer-30b', label: 'Muse Glimmer 30B', group: 'Muse (Meta)' },

  // MiniMax
  { id: 'minimax/minimax-m4', label: 'MiniMax M4', group: 'MiniMax' },
  { id: 'minimax/minimax-m3.1-flash', label: 'MiniMax M3.1 Flash', group: 'MiniMax' },
  { id: 'minimax/minimax-m3', label: 'MiniMax M3', group: 'MiniMax' },
  { id: 'minimax/minimax-m2.7', label: 'MiniMax M2.7', group: 'MiniMax' },
  { id: 'minimax/minimax-m2.5', label: 'MiniMax M2.5', group: 'MiniMax' },

  // Tencent
  { id: 'tencent/hy4-flash', label: 'Hy4 Flash', group: 'Tencent' },
  { id: 'tencent/hy4', label: 'Hy4', group: 'Tencent' },
  { id: 'tencent/hy3', label: 'Hy3', group: 'Tencent' },

  // Solar (Upstage)
  { id: 'upstage/solar-pro4', label: 'Solar Pro 4', group: 'Solar (Upstage)' },
  { id: 'upstage/solar-mini-4-5', label: 'Solar Mini 4.5', group: 'Solar (Upstage)' },
  { id: 'upstage/solar-pro-4-contributor', label: 'Solar Pro 4 Contributor', group: 'Solar (Upstage)' },
];

export const AI_PROVIDERS: { [Id in AiProviderId]: AiProviderMeta & { id: Id } } = {
  openai: {
    id: 'openai',
    label: 'OpenAI (GPT)',
    shortLabel: 'OpenAI',
    keyPlaceholder: 'sk-...',
    keyDocsUrl: 'https://platform.openai.com/api-keys',
    defaultModel: 'gpt-4.1-mini',
    models: [
      { id: 'gpt-4.1-mini', label: 'GPT-4.1 mini' },
      { id: 'gpt-4.1', label: 'GPT-4.1' },
      { id: 'gpt-4o-mini', label: 'GPT-4o mini' },
      { id: 'gpt-4o', label: 'GPT-4o' },
    ],
  },
  gemini: {
    id: 'gemini',
    label: 'Google Gemini',
    shortLabel: 'Gemini',
    keyPlaceholder: 'AIza...',
    keyDocsUrl: 'https://aistudio.google.com/apikey',
    defaultModel: 'gemini-2.5-flash',
    models: [
      { id: 'gemini-2.5-flash', label: 'Gemini 2.5 Flash' },
      { id: 'gemini-2.5-pro', label: 'Gemini 2.5 Pro' },
      { id: 'gemini-2.0-flash', label: 'Gemini 2.0 Flash' },
    ],
  },
  anthropic: {
    id: 'anthropic',
    label: 'Anthropic Claude',
    shortLabel: 'Claude',
    keyPlaceholder: 'sk-ant-...',
    keyDocsUrl: 'https://console.anthropic.com/settings/keys',
    defaultModel: 'claude-sonnet-5-5',
    models: [
      { id: 'claude-opus-5-5', label: 'Claude Opus 5.5' },
      { id: 'claude-sonnet-5-5', label: 'Claude Sonnet 5.5' },
      { id: 'claude-haiku-5-5', label: 'Claude Haiku 5.5' },
    ],
  },
  openrouter: {
    id: 'openrouter',
    label: 'OpenRouter',
    shortLabel: 'OpenRouter',
    keyPlaceholder: 'sk-or-v1-...',
    keyDocsUrl: 'https://openrouter.ai/keys',
    // Apelido do OpenRouter para a versão atual da linha: um modelo fixo aqui um dia sai do ar.
    defaultModel: '~openai/gpt-mini-latest',
    models: OPENROUTER_FALLBACK_MODELS,
  },
  'codex-cli': {
    id: 'codex-cli',
    label: 'Assinatura ChatGPT',
    shortLabel: 'ChatGPT',
    keyPlaceholder: '',
    keyDocsUrl: '',
    defaultModel: 'auto',
    models: [{ id: 'auto', label: 'ChatGPT, padrão do plano', evergreen: true }],
  },
  'claude-cli': {
    id: 'claude-cli',
    label: 'Assinatura Claude',
    shortLabel: 'Claude',
    keyPlaceholder: '',
    keyDocsUrl: '',
    defaultModel: 'auto',
    models: [{ id: 'auto', label: 'Claude, padrão do plano', evergreen: true }],
  },
  'antigravity-cli': {
    id: 'antigravity-cli',
    label: 'Assinatura Antigravity',
    shortLabel: 'Antigravity',
    keyPlaceholder: '',
    keyDocsUrl: '',
    defaultModel: 'auto',
    models: [{ id: 'auto', label: 'Antigravity, padrão do plano', evergreen: true, supportsReasoning: false }],
  },
};

/** Os provedores por chave; os agentes dependem do que o servidor liberou. */
export const AI_PROVIDER_LIST: Array<AiProviderMeta & { id: AiKeyProviderId }> = [
  AI_PROVIDERS.openrouter,
  AI_PROVIDERS.anthropic,
  AI_PROVIDERS.openai,
  AI_PROVIDERS.gemini,
];

export interface ChatTurnMessage {
  role: 'user' | 'assistant';
  content: string;
  /** Só em mensagem da pessoa. */
  images?: ChatImage[];
}

export interface ToolTraceItem {
  name: string;
  label: string;
  args: Record<string, unknown>;
  durationMs: number;
  ok: boolean;
  summary?: string;
}

export interface AssistantUsage {
  inputTokens: number;
  outputTokens: number;
}

export interface ModelSwitch {
  /** Nomes dos modelos, para a tela. */
  from: string;
  to: string;
  reason: 'retired' | 'busy';
  /** Quem assumiu também não tem custo. */
  free: boolean;
}

export interface AssistantChatResponse {
  reply: string;
  /** O documento pedido, quando houve um. */
  report?: Report;
  toolTrace: ToolTraceItem[];
  usage: AssistantUsage;
  provider: AiProviderId;
  /** Modelo que respondeu; difere do pedido quando houve troca. */
  model: string;
  modelLabel: string;
  /** Troca automática: o modelo pedido não pôde responder. */
  modelSwitch?: ModelSwitch;
  year: number | null;
  effort?: AiReasoningEffort;
}

/** O que o assistente está fazendo, na ordem em que acontece. `id` liga o começo ao fim. */
export type AssistantProgressEvent =
  /** Começou uma rodada com o modelo. `closing`: só pode concluir, sem novas consultas. */
  | { type: 'thinking'; id: string; closing: boolean }
  /** O modelo respondeu a rodada (`ok: false`: demorou demais ou falhou). */
  | { type: 'thought'; id: string; ok: boolean; durationMs: number; text?: string; reasoning?: string }
  | { type: 'tool-start'; id: string; name: string; label: string; args: Record<string, unknown> }
  | { type: 'tool-end'; id: string; ok: boolean; durationMs: number; summary?: string }
  /** Outro modelo assumiu. O servidor manda os nomes, não os códigos. */
  | { type: 'switch'; from: string; to: string; reason: 'retired' | 'busy' };

/** Uma linha da resposta de `POST /api/assistant/chat` (JSON por linha). */
export type AssistantStreamEvent =
  | AssistantProgressEvent
  | { type: 'done'; response: AssistantChatResponse }
  | { type: 'error'; message: string };

export interface JsonSchemaProperty {
  type: 'string' | 'number' | 'integer' | 'boolean' | 'array' | 'object';
  description: string;
  enum?: string[];
  items?: JsonSchemaProperty;
  /** Só em `object`. */
  properties?: Record<string, JsonSchemaProperty>;
  required?: string[];
}

export interface ToolJsonSchema {
  type: 'object';
  properties: Record<string, JsonSchemaProperty>;
  required?: string[];
}

export interface AssistantToolDefinition {
  name: string;
  label: string;
  description: string;
  parameters: ToolJsonSchema;
}

export interface HarnessToolCall {
  id: string;
  name: string;
  args: Record<string, unknown>;
}

export type HarnessMessage =
  | { role: 'user'; content: string; images?: ChatImage[] }
  | { role: 'assistant'; content: string; toolCalls?: HarnessToolCall[]; providerContent?: unknown }
  | { role: 'tool'; toolCallId: string; name: string; content: string };

export interface ProviderTurnResult {
  text: string;
  toolCalls: HarnessToolCall[];
  /** Raciocínio que o provedor aceitou mostrar. É para a tela, não faz parte da resposta. */
  reasoning?: string;
  usage?: AssistantUsage;
  /**
   * A resposta no formato do provedor, para voltar intacta na rodada seguinte: modelos
   * de raciocínio assinam o que pensaram e perdem o fio (ou recusam) sem isso.
   */
  providerContent?: unknown;
}
