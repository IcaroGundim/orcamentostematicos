export type AiProviderId = 'openai' | 'gemini' | 'anthropic' | 'openrouter';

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
  supportsReasoning?: boolean;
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

export const OPENROUTER_FALLBACK_MODELS: AiModelOption[] = [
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
  { id: 'meta/muse-ember-1.1:free', label: 'Muse Ember 1.1 (free)', group: 'Muse (Meta)' },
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

export const AI_PROVIDERS: Record<AiProviderId, AiProviderMeta> = {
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
    defaultModel: 'claude-sonnet-4-20250514',
    models: [
      { id: 'claude-sonnet-4-20250514', label: 'Claude Sonnet 4' },
      { id: 'claude-3-5-haiku-latest', label: 'Claude 3.5 Haiku' },
    ],
  },
  openrouter: {
    id: 'openrouter',
    label: 'OpenRouter',
    shortLabel: 'OpenRouter',
    keyPlaceholder: 'sk-or-v1-...',
    keyDocsUrl: 'https://openrouter.ai/keys',
    defaultModel: 'openai/gpt-4.1-mini',
    models: OPENROUTER_FALLBACK_MODELS,
  },
};

export const AI_PROVIDER_LIST: AiProviderMeta[] = [
  AI_PROVIDERS.openai,
  AI_PROVIDERS.gemini,
  AI_PROVIDERS.anthropic,
  AI_PROVIDERS.openrouter,
];

export interface ChatTurnMessage {
  role: 'user' | 'assistant';
  content: string;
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

export interface AssistantChatResponse {
  reply: string;
  toolTrace: ToolTraceItem[];
  usage: AssistantUsage;
  provider: AiProviderId;
  model: string;
  year: number | null;
  effort?: AiReasoningEffort;
}

export interface JsonSchemaProperty {
  type: 'string' | 'number' | 'integer' | 'boolean' | 'array' | 'object';
  description: string;
  enum?: string[];
  items?: JsonSchemaProperty;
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
  | { role: 'user'; content: string }
  | { role: 'assistant'; content: string; toolCalls?: HarnessToolCall[] }
  | { role: 'tool'; toolCallId: string; name: string; content: string };

export interface ProviderTurnResult {
  text: string;
  toolCalls: HarnessToolCall[];
  usage?: AssistantUsage;
}
