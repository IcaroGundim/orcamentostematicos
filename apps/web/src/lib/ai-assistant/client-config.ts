import { withoutEffort } from './model-efforts';
import {
  AI_AGENT_IDS,
  AI_PROVIDERS,
  isAgent,
  isReasoningEffort,
  type AgentAccountDto,
  type AiAgentId,
  type AiKeyProviderId,
  type AiProviderId,
  type AiReasoningEffort,
} from './types';

const STORAGE_KEY = 'otac-ai-assistant-config';
const CONFIG_EVENT = 'otac-ai-assistant-config-changed';
const OPEN_SETTINGS_EVENT = 'otac-ai-assistant-open-settings';

export type ChatFontSize = 'sm' | 'md' | 'lg';
export type ChatFontFamily = 'default' | 'system' | 'serif' | 'mono';

export const CHAT_FONT_SIZE_OPTIONS: Array<{ id: ChatFontSize; label: string; zoom: number }> = [
  { id: 'sm', label: 'Pequeno', zoom: 0.92 },
  { id: 'md', label: 'Médio', zoom: 1 },
  { id: 'lg', label: 'Grande', zoom: 1.12 },
];

export const CHAT_FONT_FAMILY_OPTIONS: Array<{ id: ChatFontFamily; label: string; css: string }> = [
  { id: 'default', label: 'Padrão', css: 'var(--font-sans), ui-sans-serif, system-ui, sans-serif' },
  { id: 'system', label: 'Sistema', css: '-apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif' },
  { id: 'serif', label: 'Serifada', css: 'Georgia, "Iowan Old Style", "Times New Roman", serif' },
  { id: 'mono', label: 'Mono', css: 'ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace' },
];

export interface AssistantClientConfig {
  enabled: boolean;
  /** Já disse "agora não" ao convite para ativar. */
  inviteDismissed: boolean;
  activeProvider: AiProviderId;
  apiKeys: Record<AiKeyProviderId, string>;
  /** Assinaturas conectadas da última vez que o servidor disse; quem decide é ele, a cada pergunta. */
  connectedAgents: AiAgentId[];
  models: Record<AiProviderId, string>;
  effort: AiReasoningEffort;
  customInstructions: string;
  showToolTrace: boolean;
  fontSize: ChatFontSize;
  fontFamily: ChatFontFamily;
}

export function defaultAssistantConfig(): AssistantClientConfig {
  return {
    enabled: false,
    inviteDismissed: false,
    activeProvider: 'openai',
    apiKeys: {
      openai: '',
      gemini: '',
      anthropic: '',
      openrouter: '',
    },
    connectedAgents: [],
    models: {
      openai: AI_PROVIDERS.openai.defaultModel,
      gemini: AI_PROVIDERS.gemini.defaultModel,
      anthropic: AI_PROVIDERS.anthropic.defaultModel,
      openrouter: AI_PROVIDERS.openrouter.defaultModel,
      'codex-cli': AI_PROVIDERS['codex-cli'].defaultModel,
      'claude-cli': AI_PROVIDERS['claude-cli'].defaultModel,
      'antigravity-cli': AI_PROVIDERS['antigravity-cli'].defaultModel,
    },
    effort: 'auto',
    customInstructions: '',
    showToolTrace: true,
    fontSize: 'md',
    fontFamily: 'default',
  };
}

function isProviderId(value: unknown): value is AiProviderId {
  return typeof value === 'string' && Object.hasOwn(AI_PROVIDERS, value);
}

const savedModel = (value: unknown) => (typeof value === 'string' && value.trim() ? value.trim() : null);

export function loadAssistantConfig(): AssistantClientConfig {
  const defaults = defaultAssistantConfig();
  if (typeof window === 'undefined') return defaults;
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (!raw) return defaults;
    const parsed = JSON.parse(raw) as Partial<AssistantClientConfig>;
    return {
      enabled: parsed.enabled === true,
      inviteDismissed: parsed.inviteDismissed === true,
      activeProvider: isProviderId(parsed.activeProvider)
        ? parsed.activeProvider
        : defaults.activeProvider,
      apiKeys: {
        openai: typeof parsed.apiKeys?.openai === 'string' ? parsed.apiKeys.openai : '',
        gemini: typeof parsed.apiKeys?.gemini === 'string' ? parsed.apiKeys.gemini : '',
        anthropic: typeof parsed.apiKeys?.anthropic === 'string' ? parsed.apiKeys.anthropic : '',
        openrouter: typeof parsed.apiKeys?.openrouter === 'string' ? parsed.apiKeys.openrouter : '',
      },
      models: {
        openai:
          typeof parsed.models?.openai === 'string' && parsed.models.openai.trim()
            ? parsed.models.openai.trim()
            : defaults.models.openai,
        gemini:
          typeof parsed.models?.gemini === 'string' && parsed.models.gemini.trim()
            ? parsed.models.gemini.trim()
            : defaults.models.gemini,
        anthropic:
          typeof parsed.models?.anthropic === 'string' && parsed.models.anthropic.trim()
            ? parsed.models.anthropic.trim()
            : defaults.models.anthropic,
        openrouter:
          typeof parsed.models?.openrouter === 'string' && parsed.models.openrouter.trim()
            ? parsed.models.openrouter.trim()
            : defaults.models.openrouter,
        ...Object.fromEntries(AI_AGENT_IDS.map((id) => [
            id,
            // Até 22/12/2026 cada nível de esforço do Antigravity era salvo como um modelo.
            (id === 'antigravity-cli' ? withoutEffort(savedModel(parsed.models?.[id]) ?? '') || null : savedModel(parsed.models?.[id])) ??
              defaults.models[id],
          ])),
      } as Record<AiProviderId, string>,
      connectedAgents: AI_AGENT_IDS.filter((id) => Array.isArray(parsed.connectedAgents) && parsed.connectedAgents.includes(id)),
      effort: isReasoningEffort(parsed.effort) ? parsed.effort : defaults.effort,
      customInstructions:
        typeof parsed.customInstructions === 'string'
          ? parsed.customInstructions.slice(0, 600)
          : '',
      showToolTrace: parsed.showToolTrace !== false,
      fontSize:
        parsed.fontSize === 'sm' || parsed.fontSize === 'md' || parsed.fontSize === 'lg'
          ? parsed.fontSize
          : 'md',
      fontFamily:
        parsed.fontFamily === 'default' ||
        parsed.fontFamily === 'system' ||
        parsed.fontFamily === 'serif' ||
        parsed.fontFamily === 'mono'
          ? parsed.fontFamily
          : 'default',
    };
  } catch {
    return defaults;
  }
}

/**
 * Guarda (ou remove, com texto vazio) a chave de um provedor. A primeira chave salva já
 * liga o assistente e passa a responder. Remover a que está em uso **não** passa para outro provedor: ele
 * pode ser pago, e essa escolha é da pessoa.
 */
export function withApiKey(config: AssistantClientConfig, provider: AiKeyProviderId, key: string): AssistantClientConfig {
  const value = key.trim();
  return {
    ...config,
    enabled: config.enabled || (value !== '' && isUnconfigured(config)),
    activeProvider: value && !isProviderReady(config) ? provider : config.activeProvider,
    apiKeys: { ...config.apiKeys, [provider]: value },
  };
}

/**
 * Anota as assinaturas que o servidor confirmou. Vale a mesma regra das chaves: a primeira
 * conexão liga o assistente e já responde, e perder a que está em uso não escolhe outra sozinha.
 * Conta que o servidor não conseguiu verificar fica como estava: falha passageira não desconecta.
 */
export function withAccounts(config: AssistantClientConfig, accounts: AgentAccountDto[]): AssistantClientConfig {
  const connectedAgents = accounts
    .filter((item) => (item.problem ? config.connectedAgents.includes(item.agent) : item.connected))
    .map((item) => item.agent);
  if (connectedAgents.join() === config.connectedAgents.join()) return config;
  const next = {
    ...config,
    connectedAgents,
    enabled: config.enabled || (connectedAgents.length > 0 && isUnconfigured(config)),
  };
  const added = connectedAgents.find((id) => !config.connectedAgents.includes(id));
  return added && !isProviderReady(next) ? { ...next, activeProvider: added } : next;
}

/** Põe um modelo em uso, com o provedor dele. */
export function withModel(config: AssistantClientConfig, provider: AiProviderId, model: string): AssistantClientConfig {
  return { ...config, activeProvider: provider, models: { ...config.models, [provider]: model } };
}

export function saveAssistantConfig(config: AssistantClientConfig): void {
  if (typeof window === 'undefined') return;
  window.localStorage.setItem(STORAGE_KEY, JSON.stringify(config));
  window.dispatchEvent(new CustomEvent(CONFIG_EVENT));
}

export function clearAllAssistantKeys(): AssistantClientConfig {
  const defaults = defaultAssistantConfig();
  if (typeof window !== 'undefined') {
    window.localStorage.removeItem(STORAGE_KEY);
    window.dispatchEvent(new CustomEvent(CONFIG_EVENT));
  }
  return defaults;
}

export function subscribeAssistantConfig(listener: (config: AssistantClientConfig) => void): () => void {
  if (typeof window === 'undefined') return () => {};
  const handle = () => listener(loadAssistantConfig());
  const onStorage = (e: StorageEvent) => {
    if (e.key === STORAGE_KEY || e.key === null) handle();
  };
  window.addEventListener(CONFIG_EVENT, handle);
  window.addEventListener('storage', onStorage);
  return () => {
    window.removeEventListener(CONFIG_EVENT, handle);
    window.removeEventListener('storage', onStorage);
  };
}

export function requestOpenAssistantSettings(): void {
  if (typeof window === 'undefined') return;
  window.dispatchEvent(new CustomEvent(OPEN_SETTINGS_EVENT));
}

export function subscribeOpenAssistantSettings(listener: () => void): () => void {
  if (typeof window === 'undefined') return () => {};
  window.addEventListener(OPEN_SETTINGS_EVENT, listener);
  return () => window.removeEventListener(OPEN_SETTINGS_EVENT, listener);
}

/** Chave a mandar com o pedido; nos agentes não há chave, a conta está no servidor. */
export const apiKeyOf = (config: AssistantClientConfig, provider: AiProviderId): string =>
  isAgent(provider) ? '' : config.apiKeys[provider].trim();

/** Nada conectado nem guardado: é a primeira vez, e não alguém que desligou o assistente. */
export const isUnconfigured = (config: AssistantClientConfig): boolean =>
  !(Object.keys(AI_PROVIDERS) as AiProviderId[]).some((id) => isProviderReady(config, id));

/** Tem com que responder: chave guardada ou assinatura conectada. */
export const isProviderReady = (config: AssistantClientConfig, provider: AiProviderId = config.activeProvider): boolean =>
  isAgent(provider) ? config.connectedAgents.includes(provider) : apiKeyOf(config, provider) !== '';

export function isAssistantEnabledAndReady(config: AssistantClientConfig): boolean {
  return config.enabled && isProviderReady(config);
}
