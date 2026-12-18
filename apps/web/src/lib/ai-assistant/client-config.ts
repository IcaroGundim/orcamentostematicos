import {
  AI_PROVIDERS,
  isReasoningEffort,
  type AiProviderId,
  type AiReasoningEffort,
} from './types';

const STORAGE_KEY = 'otac-ai-assistant-config';
const CONFIG_EVENT = 'otac-ai-assistant-config-changed';
const OPEN_SETTINGS_EVENT = 'otac-ai-assistant-open-settings';

export type ChatFontSize = 'sm' | 'md' | 'lg';
export type ChatFontFamily = 'default' | 'system' | 'serif' | 'mono';

export const CHAT_FONT_SIZE_OPTIONS: Array<{ id: ChatFontSize; label: string; textClass: string; tableClass: string }> = [
  { id: 'sm', label: 'Pequeno', textClass: 'text-[12px] leading-[1.5]', tableClass: 'text-[11px]' },
  { id: 'md', label: 'Médio', textClass: 'text-[13.5px] leading-[1.55]', tableClass: 'text-[12px]' },
  { id: 'lg', label: 'Grande', textClass: 'text-[15px] leading-[1.6]', tableClass: 'text-[13px]' },
];

export const CHAT_FONT_FAMILY_OPTIONS: Array<{ id: ChatFontFamily; label: string; css: string }> = [
  { id: 'default', label: 'Padrão', css: 'var(--font-sans), ui-sans-serif, system-ui, sans-serif' },
  { id: 'system', label: 'Sistema', css: '-apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif' },
  { id: 'serif', label: 'Serifada', css: 'Georgia, "Iowan Old Style", "Times New Roman", serif' },
  { id: 'mono', label: 'Mono', css: 'ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace' },
];

export interface AssistantClientConfig {
  enabled: boolean;
  activeProvider: AiProviderId;
  apiKeys: Record<AiProviderId, string>;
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
    activeProvider: 'openai',
    apiKeys: {
      openai: '',
      gemini: '',
      anthropic: '',
      openrouter: '',
    },
    models: {
      openai: AI_PROVIDERS.openai.defaultModel,
      gemini: AI_PROVIDERS.gemini.defaultModel,
      anthropic: AI_PROVIDERS.anthropic.defaultModel,
      openrouter: AI_PROVIDERS.openrouter.defaultModel,
    },
    effort: 'auto',
    customInstructions: '',
    showToolTrace: true,
    fontSize: 'md',
    fontFamily: 'default',
  };
}

function isProviderId(value: unknown): value is AiProviderId {
  return (
    value === 'openai' ||
    value === 'gemini' ||
    value === 'anthropic' ||
    value === 'openrouter'
  );
}

export function loadAssistantConfig(): AssistantClientConfig {
  const defaults = defaultAssistantConfig();
  if (typeof window === 'undefined') return defaults;
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (!raw) return defaults;
    const parsed = JSON.parse(raw) as Partial<AssistantClientConfig>;
    return {
      enabled: parsed.enabled === true,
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
      },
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

export function getActiveApiKey(config: AssistantClientConfig): string {
  return (config.apiKeys[config.activeProvider] ?? '').trim();
}

export function hasActiveApiKey(config: AssistantClientConfig): boolean {
  return getActiveApiKey(config).length > 0;
}

export function isAssistantEnabledAndReady(config: AssistantClientConfig): boolean {
  return config.enabled && hasActiveApiKey(config);
}
