/**
 * Qual modelo usar quando o escolhido sai do catálogo (puro, sem I/O).
 *
 * Modelos entram e saem toda semana. Em vez de o chat parar, procura-se o sucessor da
 * mesma linha ("claude-sonnet-4" → "claude-sonnet" mais novo). Regra que não se quebra:
 * **quem escolheu gratuito nunca é levado para um pago.**
 */

import type { AiModelOption } from './types';

/** Roteador do OpenRouter que escolhe um gratuito disponível a cada pergunta. */
export const FREE_ROUTER_ID = 'openrouter/free';

export function isFreeModelId(id: string): boolean {
  return id === FREE_ROUTER_ID || id.endsWith(':free');
}

/** Sufixos do OpenRouter que mudam o roteamento, não o modelo, e não aparecem no catálogo. */
const ROUTING_SUFFIX = /:(nitro|floor|online|exacto)$/;

/** O catálogo tem este modelo, direto ou por apelido (sem data, "-latest", ":nitro")? */
export function isListed(id: string, listedIds: Iterable<string>): boolean {
  const ids = listedIds instanceof Set ? (listedIds as Set<string>) : new Set(listedIds);
  const base = id.replace(ROUTING_SUFFIX, '');
  if (ids.has(id) || ids.has(base)) return true;
  // "claude-haiku-4-5" e "claude-haiku-4-5-latest" valem por "claude-haiku-4-5-20251001".
  const dated = `${base.replace(/-latest$/, '')}-`;
  for (const listed of ids) {
    if (listed.startsWith(dated) && /^\d{6,8}$/.test(listed.slice(dated.length))) return true;
  }
  return false;
}

/** Fornecedor e linha do modelo, sem versão nem data: "openai/gpt-4.1-mini" → "openai/gpt-mini". */
export function modelLine(id: string): string {
  const clean = id.toLowerCase().replace(/^~/, '').replace(/:[a-z]+$/, '');
  const slash = clean.indexOf('/');
  const vendor = slash >= 0 ? clean.slice(0, slash + 1) : '';
  const words = clean
    .slice(slash + 1)
    .split(/[-_]/)
    // "4", "4.1", "20250514" somem; "k2.6" e "hy3" viram "k" e "hy".
    .map((word) => (/^v?\d[\d.]*$/.test(word) ? '' : word.replace(/\d[\d.]*$/, '')))
    .filter((word) => word && !['latest', 'preview', 'exp', 'beta'].includes(word));
  return `${vendor}${words.join('-')}`;
}

const newestFirst = (a: AiModelOption, b: AiModelOption) => (b.created ?? 0) - (a.created ?? 0);

/**
 * Substitutos de um modelo, do mais parecido ao menos parecido. Vazio quando não há
 * nenhum seguro: aí quem decide é o usuário.
 */
export function replacementsFor(id: string, catalog: readonly AiModelOption[], limit = 2): AiModelOption[] {
  // Há gratuito sem ":free" no nome; quando o catálogo ainda o tem, vale o preço de lá.
  const free = catalog.find((model) => model.id === id)?.free ?? isFreeModelId(id);
  const line = modelLine(id);
  const others = catalog.filter((model) => model.id !== id && Boolean(model.free) === free);
  const sameLine = others
    .filter((model) => modelLine(model.id) === line)
    // O apelido que acompanha a linha primeiro: não vai sumir na próxima versão.
    .sort((a, b) => Number(Boolean(b.evergreen)) - Number(Boolean(a.evergreen)) || newestFirst(a, b));
  if (!free) return sameLine.slice(0, limit);

  const router = others.filter((model) => model.id === FREE_ROUTER_ID);
  const rest = others
    .filter((model) => model.id !== FREE_ROUTER_ID && !sameLine.includes(model))
    .sort(newestFirst);
  return [...sameLine, ...router, ...rest].slice(0, limit);
}
