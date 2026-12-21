/**
 * Catálogo de modelos ao vivo dos quatro provedores.
 *
 * Nenhuma lista no código acompanha o ritmo dos provedores: as listas de `types.ts` só
 * aparecem quando não há chave ou o provedor não responde. O resultado fica dez minutos
 * na memória do processo; a chave do usuário nunca é guardada, só o hash dela, para não
 * misturar o catálogo de contas diferentes.
 */

import { createHash } from 'node:crypto';
import { FREE_ROUTER_ID } from './model-fallback';
import { AI_PROVIDERS, type AiModelOption, type AiKeyProviderId } from './types';

export interface ModelCatalog {
  models: AiModelOption[];
  /** Tudo o que o provedor lista e serve ao chat, inclusive o que a tela não mostra. */
  ids: string[];
  /** `false`: lista de reserva do código, que pode estar velha. */
  live: boolean;
  checkedAt: string | null;
}

const TTL_MS = 10 * 60_000;
const TIMEOUT_MS = 6_000;
const MAX_ENTRIES = 24;

export const EVERGREEN_GROUP = 'Sempre a versão mais nova';
const OTHER_GROUP = 'Outros';

const OPENROUTER_FAMILIES: Array<{ prefix: string; group: string }> = [
  { prefix: 'openai/', group: 'OpenAI' },
  { prefix: 'anthropic/', group: 'Anthropic' },
  { prefix: 'google/', group: 'Google' },
  { prefix: 'deepseek/', group: 'DeepSeek' },
  { prefix: 'moonshotai/', group: 'Kimi (MoonshotAI)' },
  { prefix: 'z-ai/', group: 'GLM (Z.ai)' },
  { prefix: 'thinkingmachines/', group: 'Inkling (Thinking Machines)' },
  { prefix: 'meta/', group: 'Muse (Meta)' },
  { prefix: 'minimax/', group: 'MiniMax' },
  { prefix: 'tencent/', group: 'Tencent' },
  { prefix: 'upstage/', group: 'Solar (Upstage)' },
  { prefix: 'qwen/', group: 'Qwen' },
  { prefix: 'mistralai/', group: 'Mistral' },
  { prefix: 'nvidia/', group: 'NVIDIA' },
  { prefix: 'x-ai/', group: 'xAI (Grok)' },
];

type Raw = Record<string, unknown>;
type Parsed = Pick<ModelCatalog, 'models' | 'ids'>;

const rows = (value: unknown): Raw[] => (Array.isArray(value) ? (value as Raw[]) : []);
const text = (value: unknown): string => (typeof value === 'string' ? value.trim() : '');
const newestFirst = (a: AiModelOption, b: AiModelOption) => (b.created ?? 0) - (a.created ?? 0);

export function parseOpenRouterCatalog(payload: Raw): Parsed {
  const groups = new Map<string, AiModelOption[]>(
    [EVERGREEN_GROUP, ...OPENROUTER_FAMILIES.map((family) => family.group), OTHER_GROUP].map((group) => [group, []]),
  );
  const ids: string[] = [];
  for (const item of rows(payload.data)) {
    const id = text(item.id);
    const parameters = item.supported_parameters;
    // O chat depende de consultas: modelo sem ferramentas não serve.
    if (!id || !Array.isArray(parameters) || !parameters.includes('tools')) continue;
    ids.push(id);

    const pricing = (item.pricing ?? {}) as Raw;
    const prompt = Number(pricing.prompt);
    const completion = Number(pricing.completion);
    // Preço negativo é "depende do modelo sorteado": não dá para avisar o custo.
    if (prompt < 0 || completion < 0 || /:(batch|tee|extended)$/.test(id)) continue;

    const evergreen = id.startsWith('~') || id === FREE_ROUTER_ID;
    const group = evergreen
      ? EVERGREEN_GROUP
      : (OPENROUTER_FAMILIES.find((family) => id.toLowerCase().startsWith(family.prefix))?.group ?? OTHER_GROUP);
    const name = text(item.name) || id;
    const vendorEnd = name.indexOf(': ');
    const expiresAt = text(item.expiration_date);
    const hasVendor = vendorEnd > 0 && vendorEnd < 28;
    groups.get(group)!.push({
      id,
      label:
        id === FREE_ROUTER_ID
          ? 'Gratuito automático'
          : (hasVendor ? name.slice(vendorEnd + 2) : name).replace(/\s*\(free\)$/i, ' (gratuito)').trim(),
      group,
      ...(hasVendor ? { vendor: name.slice(0, vendorEnd) } : {}),
      ...(Number.isFinite(prompt) && Number.isFinite(completion)
        ? { price: { input: prompt * 1e6, output: completion * 1e6 } }
        : {}),
      supportsReasoning: parameters.includes('reasoning'),
      ...(typeof item.created === 'number' ? { created: item.created } : {}),
      ...(id.endsWith(':free') || (prompt === 0 && completion === 0) ? { free: true } : {}),
      ...(evergreen ? { evergreen } : {}),
      ...(expiresAt ? { expiresAt: expiresAt.slice(0, 10) } : {}),
    });
  }
  const evergreens = groups.get(EVERGREEN_GROUP)!;
  evergreens.sort(
    (a, b) => Number(b.id === FREE_ROUTER_ID) - Number(a.id === FREE_ROUTER_ID) || a.label.localeCompare(b.label),
  );
  return { models: [...groups.values()].flat(), ids };
}

/** A OpenAI lista tudo da conta: áudio, imagem, embeddings e modelos só de outras APIs. */
const OPENAI_NOT_CHAT =
  /audio|realtime|image|tts|transcribe|whisper|embedding|moderation|instruct|search|codex|deep-research|computer-use|babbage|davinci/;

export function parseOpenAiCatalog(payload: Raw): Parsed {
  const all = rows(payload.data).filter((item) => text(item.id));
  const models = all
    .filter((item) => /^(gpt-|chatgpt-|o\d)/.test(text(item.id)) && !OPENAI_NOT_CHAT.test(text(item.id)))
    // A versão datada repete a sem data.
    .filter((item) => !/-\d{4}-\d{2}-\d{2}$/.test(text(item.id)))
    .map(
      (item): AiModelOption => ({
        id: text(item.id),
        label: text(item.id),
        ...(typeof item.created === 'number' ? { created: item.created } : {}),
      }),
    )
    .sort(newestFirst);
  return { models, ids: all.map((item) => text(item.id)) };
}

export function parseGeminiCatalog(payload: Raw): Parsed {
  const all = rows(payload.models)
    .filter((item) => rows(item.supportedGenerationMethods).includes('generateContent' as unknown as Raw))
    .map((item) => ({ id: text(item.name).replace(/^models\//, ''), label: text(item.displayName) }))
    .filter((item) => item.id);
  const models = all
    .filter(({ id }) => id.startsWith('gemini-') && !/image|tts|audio|live|embedding|robotics|computer-use/.test(id))
    .map(({ id, label }): AiModelOption => ({ id, label: label || id, ...(id.endsWith('-latest') ? { evergreen: true } : {}) }))
    // A API não informa a data; a versão no nome dá a ordem.
    .sort((a, b) => b.id.localeCompare(a.id, 'en', { numeric: true }));
  return { models, ids: all.map((item) => item.id) };
}

export function parseAnthropicCatalog(payload: Raw): Parsed {
  const models = rows(payload.data)
    .filter((item) => text(item.id))
    .map((item): AiModelOption => {
      const created = Date.parse(text(item.created_at));
      return {
        id: text(item.id),
        label: text(item.display_name) || text(item.id),
        ...(Number.isFinite(created) ? { created: created / 1000 } : {}),
      };
    })
    .sort(newestFirst);
  return { models, ids: models.map((model) => model.id) };
}

const SOURCES: Record<
  AiKeyProviderId,
  { url: string; headers: (apiKey: string) => Record<string, string>; needsKey: boolean; parse: (payload: Raw) => Parsed }
> = {
  openrouter: {
    url: 'https://openrouter.ai/api/v1/models',
    headers: () => ({}),
    needsKey: false,
    parse: parseOpenRouterCatalog,
  },
  openai: {
    url: 'https://api.openai.com/v1/models',
    headers: (apiKey) => ({ Authorization: `Bearer ${apiKey}` }),
    needsKey: true,
    parse: parseOpenAiCatalog,
  },
  gemini: {
    url: 'https://generativelanguage.googleapis.com/v1beta/models?pageSize=1000',
    headers: (apiKey) => ({ 'x-goog-api-key': apiKey }),
    needsKey: true,
    parse: parseGeminiCatalog,
  },
  anthropic: {
    url: 'https://api.anthropic.com/v1/models?limit=1000',
    headers: (apiKey) => ({ 'x-api-key': apiKey, 'anthropic-version': '2023-06-01' }),
    needsKey: true,
    parse: parseAnthropicCatalog,
  },
};

const cache = new Map<string, { at: number; catalog: ModelCatalog }>();

export interface LoadCatalogOptions {
  /** Ignora o que está na memória: botão "Atualizar" e modelo recusado pelo provedor. */
  fresh?: boolean;
  fetchImpl?: typeof fetch;
  now?: () => number;
}

/** Nunca lança: sem rede ou sem chave, devolve o último catálogo bom ou a lista do código. */
export async function loadModelCatalog(
  provider: AiKeyProviderId,
  apiKey: string,
  { fresh = false, fetchImpl = fetch, now = Date.now }: LoadCatalogOptions = {},
): Promise<ModelCatalog> {
  const source = SOURCES[provider];
  const builtIn: ModelCatalog = {
    models: AI_PROVIDERS[provider].models,
    ids: AI_PROVIDERS[provider].models.map((model) => model.id),
    live: false,
    checkedAt: null,
  };
  if (source.needsKey && !apiKey) return builtIn;

  const key = source.needsKey
    ? `${provider}:${createHash('sha256').update(apiKey).digest('base64url')}`
    : provider;
  const cached = cache.get(key);
  if (cached && !fresh && now() - cached.at < TTL_MS) return cached.catalog;

  try {
    const response = await fetchImpl(source.url, {
      headers: { Accept: 'application/json', ...source.headers(apiKey) },
      cache: 'no-store',
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    if (!response.ok) throw new Error(`HTTP ${response.status}`);
    const parsed = source.parse((await response.json()) as Raw);
    // Resposta em formato novo não pode virar "nenhum modelo existe".
    if (parsed.models.length === 0) throw new Error('catálogo vazio');
    const catalog: ModelCatalog = { ...parsed, live: true, checkedAt: new Date(now()).toISOString() };
    cache.delete(key);
    cache.set(key, { at: now(), catalog });
    if (cache.size > MAX_ENTRIES) cache.delete(cache.keys().next().value!);
    return catalog;
  } catch (error) {
    console.warn(`[assistant] catálogo ${provider}:`, error instanceof Error ? error.message : 'falha');
    return cached?.catalog ?? builtIn;
  }
}
