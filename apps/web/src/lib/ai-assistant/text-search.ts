/**
 * Busca textual do assistente (pura, sem I/O).
 *
 * O modelo escreve a pergunta como o usuário fala ("escolas", "merenda | alimentação
 * escolar"); os dados estão em caixa alta, com e sem acento, e o QDD ainda parte
 * palavras no meio ("PAGAMEN TO"). Aqui a comparação é por palavra, sem acento, com
 * singular/plural, e diz se o resultado casou com todos os termos ou só com parte —
 * quem soma valores precisa saber a diferença.
 */

export function normalizeText(value: string): string {
  return value
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .trim();
}

const STOPWORDS = new Set([
  'a', 'ao', 'aos', 'as', 'com', 'da', 'das', 'de', 'do', 'dos', 'e', 'em', 'na', 'nas',
  'no', 'nos', 'o', 'os', 'para', 'pela', 'pelo', 'por', 'um', 'uma',
]);

/** Siglas terminadas em "s" que o corte de plural confundiria com outra ("FUNDES" × "FUNDEB"). */
const NEVER_STEM = new Set(['fundes']);

/** Radical simples de plural; só encurta quando sobra palavra suficiente para não casar à toa. */
function stem(token: string): string {
  if (token.length < 5 || NEVER_STEM.has(token)) return token;
  const cut = (suffix: number) => token.slice(0, -suffix);
  if (/(oes|aes)$/.test(token) && token.length >= 7) return cut(3);
  if (/ao$/.test(token) && token.length >= 6) return cut(2);
  if (/(res|zes)$/.test(token) && token.length >= 7) return cut(2);
  if (/is$/.test(token) && token.length >= 6) return cut(2);
  if (/s$/.test(token)) return cut(1);
  // "hospital" precisa alcançar "hospitais".
  if (/[aeiou]l$/.test(token) && token.length >= 6) return cut(1);
  return token;
}

/** Palavras relevantes de um trecho; se só houver palavras vazias, devolve todas. */
export function tokenize(value: string): string[] {
  const words = normalizeText(value).split(/[^a-z0-9]+/).filter(Boolean);
  const relevant = words.filter((word) => !STOPWORDS.has(word));
  return [...new Set(relevant.length > 0 ? relevant : words)];
}

/** Texto preparado: palavras separadas por um espaço, com espaço nas pontas. */
export function prepareSearchText(value: string): string {
  return ` ${normalizeText(value).split(/[^a-z0-9]+/).filter(Boolean).join(' ')} `;
}

/** 3 = palavra inteira, 2 = começo de palavra, 1 = palavra partida na origem, 0 = não casou. */
function tokenScore(token: string, prepared: string, compact: string | null): number {
  if (prepared.includes(` ${token} `)) return 3;
  // Número casa pelo começo (código de fonte, de ação); sigla curta, só inteira.
  if (/^\d+$/.test(token)) return prepared.includes(` ${token}`) ? 2 : 0;
  if (token.length <= 3) return 0;
  const root = stem(token);
  if (prepared.includes(` ${root}`)) return 2;
  if (compact && root.length >= 7 && compact.includes(root)) return 1;
  return 0;
}

export type SearchMode = 'all' | 'partial' | 'none';

export interface SearchResult<T> {
  /**
   * `all`: cada item casa com todos os termos de ao menos uma alternativa.
   * `partial`: ninguém casou com tudo; são sugestões, com os termos mais raros primeiro
   * (em "merenda escolar", quem tem "merenda" vale mais que quem só tem "escolar").
   * Somar um resultado parcial não responde nada.
   */
  mode: SearchMode;
  /** Do mais relevante ao menos relevante. */
  items: T[];
  /** Termos que não aparecem em nenhum item do conjunto. */
  missingTerms: string[];
}

export interface SearchOptions {
  /** Compara também sem espaços, para textos com palavra partida (QDD). */
  toleratesBrokenWords?: boolean;
  /** `false` devolve só quem casa com todos os termos. */
  allowPartial?: boolean;
}

/**
 * Filtra e ordena `items` pela consulta. `|` separa alternativas: um item entra se
 * casar com qualquer uma delas ("merenda | alimentação escolar").
 */
export function searchItems<T>(
  items: readonly T[],
  query: string,
  /** Texto já preparado por `prepareSearchText`. */
  preparedTextOf: (item: T) => string,
  options: SearchOptions = {},
): SearchResult<T> {
  const groups = query.split('|').map(tokenize).filter((tokens) => tokens.length > 0);
  if (groups.length === 0) return { mode: 'all', items: [...items], missingTerms: [] };

  /** Em quantos itens cada termo aparece. */
  const frequency = new Map<string, number>();
  const full: { item: T; score: number }[] = [];
  const candidates: { item: T; matches: string[][] }[] = [];

  for (const item of items) {
    const prepared = preparedTextOf(item);
    const compact = options.toleratesBrokenWords ? prepared.replace(/ /g, '') : null;
    let bestFull = 0;
    const matches: string[][] = [];
    const found = new Set<string>();
    for (const tokens of groups) {
      const matched: string[] = [];
      let score = 0;
      for (const token of tokens) {
        const value = tokenScore(token, prepared, compact);
        if (value === 0) continue;
        found.add(token);
        matched.push(token);
        score += value;
      }
      if (matched.length === tokens.length) bestFull = Math.max(bestFull, score / tokens.length);
      else if (matched.length >= Math.ceil(tokens.length / 2)) matches.push(matched);
    }
    for (const token of found) frequency.set(token, (frequency.get(token) ?? 0) + 1);
    if (bestFull > 0) full.push({ item, score: bestFull });
    else if (matches.length > 0) candidates.push({ item, matches });
  }

  const missingTerms = [...new Set(groups.flat())].filter((token) => !frequency.has(token));
  if (full.length > 0) {
    full.sort((a, b) => b.score - a.score);
    return { mode: 'all', items: full.map((entry) => entry.item), missingTerms };
  }
  if (options.allowPartial !== false && candidates.length > 0) {
    const rarity = (tokens: string[]) =>
      tokens.reduce((total, token) => total + Math.log(1 + items.length / frequency.get(token)!), 0);
    const scored = candidates.map(({ item, matches }) => ({ item, score: Math.max(...matches.map(rarity)) }));
    scored.sort((a, b) => b.score - a.score);
    return { mode: 'partial', items: scored.map((entry) => entry.item), missingTerms };
  }
  return { mode: 'none', items: [], missingTerms };
}

// ── Identificação de órgão, unidade, fonte… por código, sigla ou nome ─────────

export interface NamedEntity {
  code: string;
  name: string;
  acronym?: string;
}

export type EntityMatch =
  | { status: 'found'; entity: NamedEntity }
  | { status: 'ambiguous' | 'missing'; candidates: NamedEntity[] };

/**
 * Resolve o que o modelo escreveu ("SESACRE", "721", "secretaria de saúde") para uma
 * entidade. Nunca escolhe entre duas possíveis: devolve as candidatas, para o modelo
 * decidir ou perguntar, em vez de responder com o órgão errado.
 */
export function resolveEntity(query: string, entities: readonly NamedEntity[]): EntityMatch {
  const text = normalizeText(query);
  const digits = text.match(/^0*(\d+)(?:\s*[-–—].*)?$/)?.[1];
  if (digits) {
    const byCode = entities.find((entity) => entity.code.replace(/^0+/, '') === digits);
    if (byCode) return { status: 'found', entity: byCode };
  }

  const byAcronym = entities.filter((entity) => entity.acronym && normalizeText(entity.acronym) === text);
  if (byAcronym.length === 1) return { status: 'found', entity: byAcronym[0]! };

  const byName = entities.filter((entity) => normalizeText(entity.name) === text);
  if (byName.length === 1) return { status: 'found', entity: byName[0]! };

  const result = searchItems(
    entities,
    query,
    (entity) => prepareSearchText(`${entity.code} ${entity.acronym ?? ''} ${entity.name}`),
    { toleratesBrokenWords: true },
  );
  if (result.mode === 'all' && result.items.length === 1) {
    return { status: 'found', entity: result.items[0]! };
  }
  return {
    status: result.mode === 'all' ? 'ambiguous' : 'missing',
    candidates: result.items.slice(0, 12),
  };
}
