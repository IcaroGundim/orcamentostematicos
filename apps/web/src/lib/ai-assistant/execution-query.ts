/**
 * Filtros e agrupamentos da execução para o assistente (puros, sem I/O).
 *
 * Os números precisam bater com as telas de `/orcamento`, então toda soma sai das
 * agregações de `execution-monitor.ts`; aqui moram só os filtros por texto ou código e
 * os agrupamentos que a tela não tem (unidade, função e subfunção).
 */

import {
  aggregateAmendmentsByType,
  aggregateByAction,
  aggregateByCategory,
  aggregateByElement,
  aggregateByGroup,
  aggregateByModality,
  aggregateByOrganization,
  aggregateBySource,
  executionRate,
  normalizeSourceCode,
  type ExecutionRow,
  type ExecutionTotals,
} from '@/lib/execution-monitor';
import { EXPENSE_GROUPS, expenseElementName, parseExpenseAccount } from '@/lib/expense-nature';
import { getFonteLabel } from '@/lib/fontes-recursos';
import {
  actionIsAmendment,
  formatFunctionLabel,
  formatSubfunctionLabel,
  parseFunctionalClassification,
} from '@/lib/functional-classification';
import { organizationAcronym } from '@/lib/organization-acronym';
import type { BudgetAction, ExpenseLine, ThemeBudget } from '@/types/domain';
import {
  normalizeText,
  prepareSearchText,
  resolveEntity,
  searchItems,
  type NamedEntity,
} from './text-search';

export function round2(value: number): number {
  return Math.round((value || 0) * 100) / 100;
}

export function pct(part: number, total: number): number {
  if (!total || !Number.isFinite(total)) return 0;
  return round2((part / total) * 100);
}

// ── Catálogos presentes num conjunto de ações ────────────────────────────────

export function organizationsOf(actions: readonly BudgetAction[]): NamedEntity[] {
  const map = new Map<string, NamedEntity>();
  for (const action of actions) {
    if (map.has(action.organizationCode)) continue;
    map.set(action.organizationCode, {
      code: action.organizationCode,
      name: action.organizationName,
      acronym: organizationAcronym(action.organizationCode, action.organizationName),
    });
  }
  return [...map.values()];
}

const unitKey = (action: BudgetAction) => `${action.organizationCode}/${action.unitCode}`;

/** Unidades com o código composto "órgão/unidade": o da unidade sozinho se repete ("001"). */
export function unitsOf(actions: readonly BudgetAction[]): NamedEntity[] {
  const map = new Map<string, NamedEntity>();
  for (const action of actions) {
    const code = unitKey(action);
    if (!map.has(code)) map.set(code, { code, name: action.unitName });
  }
  return [...map.values()];
}

export function requireUnit(query: string, units: readonly NamedEntity[]): NamedEntity {
  const parts = query.trim().match(/^(?:(\d+)\s*[/|]\s*)?(\d+)$/);
  if (!parts) return requireEntity('unidade', query, units);
  const unitCode = parts[2]!.padStart(3, '0');
  const matches = units.filter((unit) =>
    parts[1] ? unit.code === `${parts[1]}/${unitCode}` : unit.code.endsWith(`/${unitCode}`),
  );
  if (matches.length === 1) return matches[0]!;
  throw new FilterError(
    matches.length > 1
      ? `O código de unidade ${unitCode} existe em ${matches.length} órgãos. Informe também o órgão.`
      : `Unidade "${query}" não encontrada neste recorte.`,
    (matches.length > 1 ? matches : units).slice(0, 60).map(({ code, name }) => ({ code, name })),
  );
}

function lineCatalog(
  actions: readonly BudgetAction[],
  describe: (action: BudgetAction, line: ExpenseLine) => NamedEntity | null,
): NamedEntity[] {
  const map = new Map<string, NamedEntity>();
  for (const action of actions) {
    for (const line of action.expenseLines ?? []) {
      const entity = describe(action, line);
      if (entity && !map.has(entity.code)) map.set(entity.code, entity);
    }
  }
  return [...map.values()];
}

export const sourcesOf = (actions: readonly BudgetAction[]) =>
  lineCatalog(actions, (action, line) => {
    const code = normalizeSourceCode(line.source);
    return code ? { code, name: getFonteLabel(code, action.year) ?? 'Fonte não catalogada' } : null;
  });

export const elementsOf = (actions: readonly BudgetAction[]) =>
  lineCatalog(actions, (_, line) => {
    const code = parseExpenseAccount(line.expenseAccount)?.elementCode;
    return code ? { code, name: expenseElementName(code, line.expenseDescription) } : null;
  });

const groupsOf = (actions: readonly BudgetAction[]) =>
  lineCatalog(actions, (_, line) => {
    const code = parseExpenseAccount(line.expenseAccount)?.groupCode;
    return code ? { code, name: EXPENSE_GROUPS[code] ?? `Grupo ${code}` } : null;
  });

function functionalEntity(action: BudgetAction, level: 'function' | 'subfunction'): NamedEntity | null {
  const parsed = parseFunctionalClassification(action.functionalProgram, action.projectActivity);
  if (!parsed) return null;
  return level === 'function'
    ? { code: parsed.functionCode, name: formatFunctionLabel(parsed.functionCode) }
    : { code: parsed.subfunctionCode, name: formatSubfunctionLabel(parsed.subfunctionCode, parsed.functionCode) };
}

export function functionalOf(actions: readonly BudgetAction[], level: 'function' | 'subfunction'): NamedEntity[] {
  const map = new Map<string, NamedEntity>();
  for (const action of actions) {
    const entity = functionalEntity(action, level);
    if (entity && !map.has(entity.code)) map.set(entity.code, entity);
  }
  return [...map.values()];
}

// ── Filtros ──────────────────────────────────────────────────────────────────

export interface ExecutionFilters {
  organization?: string;
  unit?: string;
  source?: string;
  element?: string;
  expenseGroup?: string;
  functionName?: string;
  subfunction?: string;
  theme?: ThemeBudget;
  amendmentsOnly?: boolean;
  text?: string;
}

export interface FilteredExecution {
  actions: BudgetAction[];
  /** O texto não casou por inteiro: as ações são sugestões e a soma delas não responde nada. */
  approximate: boolean;
  /** O que cada filtro virou de fato, para a resposta citar o recorte certo. */
  applied: Record<string, string | boolean | string[]>;
  warnings: string[];
}

/** Filtro que não identificou nada (ou identificou demais): volta como erro com opções. */
export class FilterError extends Error {
  constructor(
    message: string,
    readonly options: { code?: string; name: string }[] = [],
  ) {
    super(message);
    this.name = 'FilterError';
  }
}

/** "Fonte 100" é como a equipe chama os recursos do Tesouro não vinculados. */
export const SOURCE_ALIASES: Record<string, string> = { '100': '15000100' };

export function requireEntity(kind: string, query: string, entities: readonly NamedEntity[]): NamedEntity {
  const match = resolveEntity(query, entities);
  if (match.status === 'found') return match.entity;
  const options = (match.candidates.length > 0 ? match.candidates : entities.slice(0, 60)).map((entity) => ({
    code: entity.code,
    name: entity.acronym && entity.acronym !== entity.code ? `${entity.acronym} — ${entity.name}` : entity.name,
  }));
  throw new FilterError(
    match.status === 'ambiguous'
      ? `"${query}" corresponde a mais de um(a) ${kind}. Repita com o código de uma das opções.`
      : `Nenhum(a) ${kind} corresponde a "${query}". Veja as opções e repita com o código.`,
    options,
  );
}

/** Códigos que casam com o texto; vários são aceitos ("FUNDEB" cobre mais de uma fonte). */
export function matchCodes(kind: string, query: string, entities: readonly NamedEntity[], alias: Record<string, string> = {}) {
  const digits = query.trim().match(/^[\d.\s]+/)?.[0].replace(/\D/g, '') ?? '';
  let matches: NamedEntity[];
  if (digits) {
    const code = alias[digits] ?? digits;
    matches = entities.filter((entity) => entity.code === code);
    if (matches.length === 0) matches = entities.filter((entity) => entity.code.startsWith(code));
  } else {
    matches = searchItems(entities, query, (entity) => prepareSearchText(entity.name), { allowPartial: false }).items;
  }
  if (matches.length === 0) {
    throw new FilterError(
      `Nenhum(a) ${kind} corresponde a "${query}" neste recorte.`,
      entities.slice(0, 80).map(({ code, name }) => ({ code, name })),
    );
  }
  return { codes: new Set(matches.map((entity) => entity.code)), labels: matches.map((m) => labelOf(m)) };
}

function labelOf(entity: NamedEntity): string {
  return entity.name.startsWith(entity.code) ? entity.name : `${entity.code} — ${entity.name}`;
}

/**
 * Deixa em cada ação só as linhas de despesa aceitas, com os totais recalculados delas
 * (a mesma ideia de `restrictToSource`, para qualquer critério de linha).
 */
export function restrictToLines(
  actions: readonly BudgetAction[],
  accepts: (line: ExpenseLine) => boolean,
): BudgetAction[] {
  const result: BudgetAction[] = [];
  for (const action of actions) {
    const lines = (action.expenseLines ?? []).filter(accepts);
    if (lines.length === 0) continue;
    const totals = {
      initialBudget: 0,
      supplemented: 0,
      updatedBudget: 0,
      committed: 0,
      liquidated: 0,
      paid: 0,
      available: 0,
    };
    for (const line of lines) {
      totals.initialBudget += line.initialBudget;
      totals.supplemented += line.supplemented;
      totals.updatedBudget += line.updatedBudget;
      totals.committed += line.committed;
      totals.liquidated += line.liquidated;
      totals.paid += line.paid;
      totals.available += line.available;
    }
    result.push({ ...action, expenseLines: lines, expenseLinesCount: lines.length, totals });
  }
  return result;
}

const actionTextCache = new WeakMap<BudgetAction, string>();

/** Tudo por que alguém procuraria uma ação — `application` é o nome dela no QDD. */
export function actionSearchText(action: BudgetAction): string {
  let text = actionTextCache.get(action);
  if (text === undefined) {
    const acronym = organizationAcronym(action.organizationCode, action.organizationName);
    text = prepareSearchText(
      [
        action.application,
        action.projectActivity,
        acronym,
        action.organizationName,
        action.unitName,
        functionalEntity(action, 'function')?.name ?? '',
        functionalEntity(action, 'subfunction')?.name ?? '',
      ].join(' '),
    );
    actionTextCache.set(action, text);
  }
  return text;
}

export function searchActions(actions: readonly BudgetAction[], text: string) {
  return searchItems(actions, text, actionSearchText, { toleratesBrokenWords: true });
}

/**
 * Aplica os filtros. Quando o texto só casa em parte, quem lista ações pode mostrar as
 * próximas (`allowApproximate`); quem soma recebe um erro com elas como sugestão.
 */
export function filterExecution(
  actions: readonly BudgetAction[],
  filters: ExecutionFilters,
  options: { allowApproximate?: boolean } = {},
): FilteredExecution {
  let current = [...actions];
  const applied: FilteredExecution['applied'] = {};
  const warnings: string[] = [];
  let approximate = false;

  if (filters.organization) {
    const org = requireEntity('órgão', filters.organization, organizationsOf(current));
    current = current.filter((action) => action.organizationCode === org.code);
    applied.organization = labelOf(org);
  }
  if (filters.unit) {
    const unit = requireUnit(filters.unit, unitsOf(current));
    current = current.filter((action) => unitKey(action) === unit.code);
    applied.unit = labelOf(unit);
  }
  if (filters.amendmentsOnly) {
    current = current.filter((action) => actionIsAmendment(action));
    applied.amendmentsOnly = true;
  }
  if (filters.theme) {
    current = current.filter((action) => action.assignments.some((a) => a.theme === filters.theme));
    applied.theme = filters.theme;
    warnings.push(
      'O filtro por tema traz o valor inteiro das ações marcadas, sem ponderador. Para o valor temático use get_thematic_summary.',
    );
  }
  for (const [level, query] of [
    ['function', filters.functionName],
    ['subfunction', filters.subfunction],
  ] as const) {
    if (!query) continue;
    const label = level === 'function' ? 'função' : 'subfunção';
    const { codes, labels } = matchCodes(label, query, functionalOf(current, level));
    current = current.filter((action) => codes.has(functionalEntity(action, level)?.code ?? ''));
    applied[level] = labels;
  }
  if (filters.source) {
    const { codes, labels } = matchCodes('fonte de recurso', filters.source, sourcesOf(current), SOURCE_ALIASES);
    current = restrictToLines(current, (line) => codes.has(normalizeSourceCode(line.source)));
    applied.source = labels;
  }
  if (filters.expenseGroup) {
    const { codes, labels } = matchCodes('grupo de despesa', filters.expenseGroup, groupsOf(current));
    current = restrictToLines(current, (line) =>
      codes.has(parseExpenseAccount(line.expenseAccount)?.groupCode ?? ''),
    );
    applied.expenseGroup = labels;
  }
  if (filters.element) {
    const { codes, labels } = matchCodes('elemento de despesa', filters.element, elementsOf(current));
    current = restrictToLines(current, (line) =>
      codes.has(parseExpenseAccount(line.expenseAccount)?.elementCode ?? ''),
    );
    applied.element = labels;
  }
  if (filters.text) {
    const result = searchActions(current, filters.text);
    current = result.items;
    applied.text = filters.text;
    if (result.mode === 'partial' && !options.allowApproximate) {
      throw new FilterError(
        `Nenhuma ação contém todos os termos de "${filters.text}", então não há o que somar. Refaça com um termo das ações parecidas ou com sinônimos separados por "|".`,
        result.items.slice(0, 15).map((action) => ({ code: action.projectActivity, name: action.application })),
      );
    }
    if (result.mode === 'partial') {
      approximate = true;
      warnings.push(
        `Nenhuma ação contém todos os termos de "${filters.text}"; vieram as mais próximas. Não some nem apresente como resposta exata.`,
      );
    }
    if (result.mode !== 'all' && result.missingTerms.length > 0) {
      warnings.push(`Termos sem ocorrência: ${result.missingTerms.join(', ')}. Tente sinônimos separados por "|".`);
    }
  }
  return { actions: current, applied, warnings, approximate };
}

// ── Agrupamentos ─────────────────────────────────────────────────────────────

export const EXECUTION_DIMENSIONS = [
  'organization',
  'unit',
  'action',
  'function',
  'subfunction',
  'category',
  'expenseGroup',
  'modality',
  'element',
  'source',
  'amendmentType',
] as const;
export type ExecutionDimension = (typeof EXECUTION_DIMENSIONS)[number];

function groupActionsBy(
  actions: readonly BudgetAction[],
  describe: (action: BudgetAction) => { key: string; label: string },
): ExecutionRow[] {
  const map = new Map<string, ExecutionRow>();
  for (const action of actions) {
    const { key, label } = describe(action);
    let row = map.get(key);
    if (!row) {
      row = {
        key,
        label,
        shortLabel: label,
        count: 0,
        executionRate: 0,
        initialBudget: 0,
        updatedBudget: 0,
        committed: 0,
        liquidated: 0,
        paid: 0,
        available: 0,
      };
      map.set(key, row);
    }
    row.count += 1;
    row.initialBudget += action.totals.initialBudget;
    row.updatedBudget += action.totals.updatedBudget;
    row.committed += action.totals.committed;
    row.liquidated += action.totals.liquidated;
    row.paid += action.totals.paid;
    row.available += action.totals.available;
  }
  for (const row of map.values()) row.executionRate = executionRate(row.liquidated, row.updatedBudget);
  return [...map.values()];
}

export function groupExecution(actions: BudgetAction[], dimension: ExecutionDimension): ExecutionRow[] {
  switch (dimension) {
    case 'organization':
      return aggregateByOrganization(actions);
    case 'action':
      return aggregateByAction(actions);
    case 'category':
      return aggregateByCategory(actions);
    case 'expenseGroup':
      return aggregateByGroup(actions);
    case 'modality':
      return aggregateByModality(actions);
    case 'element':
      return aggregateByElement(actions);
    case 'source':
      return aggregateBySource(actions);
    case 'amendmentType':
      return aggregateAmendmentsByType(actions);
    case 'unit':
      return groupActionsBy(actions, (action) => ({
        key: unitKey(action),
        label: `${unitKey(action)} — ${action.unitName} (${organizationAcronym(action.organizationCode, action.organizationName)})`,
      }));
    case 'function':
    case 'subfunction':
      return groupActionsBy(actions, (action) => {
        const entity = functionalEntity(action, dimension);
        return entity
          ? { key: entity.code, label: entity.name }
          : { key: 'SEM_CLASSIFICACAO', label: 'Sem classificação' };
      });
  }
}

/** Chave da ação que sobrevive à troca de exercício (o `id` muda de um ano para o outro). */
function crossYearActionKey(action: BudgetAction): string {
  return [
    action.organizationCode,
    action.unitCode,
    action.projectActivity,
    normalizeText(action.application).replace(/[^a-z0-9]+/g, ''),
  ].join('|');
}

/** Reescreve a chave das linhas por ação para poder casar dois exercícios. */
export function comparableRows(actions: BudgetAction[], dimension: ExecutionDimension): ExecutionRow[] {
  if (dimension !== 'action') return groupExecution(actions, dimension);
  return groupActionsBy(actions, (action) => ({
    key: crossYearActionKey(action),
    label: `${action.projectActivity} — ${action.application}`,
  }));
}

export const EXECUTION_SORTS = [
  'updatedBudget',
  'initialBudget',
  'committed',
  'liquidated',
  'paid',
  'available',
  'netChange',
  'executionPct',
] as const;
export type ExecutionSort = (typeof EXECUTION_SORTS)[number];

/** Os valores de uma linha como vão para o modelo, com a base de cada percentual no nome. */
export function presentTotals(totals: ExecutionTotals) {
  return {
    initialBudget: round2(totals.initialBudget),
    netChange: round2(totals.updatedBudget - totals.initialBudget),
    updatedBudget: round2(totals.updatedBudget),
    committed: round2(totals.committed),
    liquidated: round2(totals.liquidated),
    paid: round2(totals.paid),
    available: round2(totals.available),
    committedPct: pct(totals.committed, totals.updatedBudget),
    executionPct: pct(totals.liquidated, totals.updatedBudget),
    paidOfLiquidatedPct: pct(totals.paid, totals.liquidated),
  };
}

export function sortExecutionRows<T extends ExecutionTotals>(
  rows: readonly T[],
  sortBy: ExecutionSort,
  order: 'asc' | 'desc',
): T[] {
  const valueOf = (row: T): number => {
    if (sortBy === 'netChange') return row.updatedBudget - row.initialBudget;
    if (sortBy === 'executionPct') return executionRate(row.liquidated, row.updatedBudget);
    return row[sortBy];
  };
  const direction = order === 'asc' ? 1 : -1;
  return [...rows].sort((a, b) => (valueOf(a) - valueOf(b)) * direction);
}
