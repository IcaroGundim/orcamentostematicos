import {
  aggregateBudgetChangesByAction,
  aggregateBudgetChangesByGroup,
  aggregateBudgetChangesByOrganization,
  aggregateBudgetChangesBySource,
  totalsOf,
  type ActionBudgetChangeRow,
  type BudgetChangeRow,
  type ExecutionTotals,
} from '@/lib/execution-monitor';
import { todayStamp } from '@/lib/export-utils';
import { formatPercent, signedCompactMoney } from '@/lib/number-format';
import { readableName } from '@/lib/readable-name';
import type { BudgetAction, BudgetImport } from '@/types/domain';

export type CreditFocus = 'increases' | 'net' | 'reductions';

export type CreditSortMetric = 'increases' | 'netChange' | 'reductions';

export type CreditsReportFormat = 'pdf' | 'json' | 'md';

export interface CreditsActiveFilterValues {
  organization?: string;
  unit?: string;
  source?: string;
  functionCode?: string;
  subfunctionCode?: string;
  search?: string;
}

export interface CreditsReportExportInput {
  actions: BudgetAction[];
  year: number;
  isAmendments?: boolean;
  focus?: CreditFocus;
  vigenteImport?: BudgetImport | null;
  filterDescriptions?: string[];
  activeFilterValues?: CreditsActiveFilterValues;
  generatedAt?: Date;
}

export const CREDITS_METHODOLOGY_NOTE =
  'A coluna Suplementado do QDD vem líquida por linha; acréscimos e reduções por linha representam limites inferiores da movimentação bruta, e o saldo líquido (atualizada - inicial) é exato.';

export function formatCreditsReportFilename(
  year: number,
  isAmendments: boolean,
  ext: CreditsReportFormat,
): string {
  const scopeSlug = isAmendments ? 'emendas-' : '';
  return `creditos-adicionais-${scopeSlug}${year}-${todayStamp()}.${ext}`;
}

export function netChangeRatioPercent(initialBudget: number, netChange: number): number | null {
  if (initialBudget <= CREDIT_CENT_TOLERANCE) return null;
  return (netChange / initialBudget) * 100;
}

export const CREDIT_FOCUS_OPTIONS: readonly {
  id: CreditFocus;
  label: string;
  metric: CreditSortMetric;
  sortOrder: 'desc' | 'asc';
}[] = [
  { id: 'increases', label: 'Maiores acréscimos', metric: 'increases', sortOrder: 'desc' },
  { id: 'net', label: 'Maior saldo líquido', metric: 'netChange', sortOrder: 'desc' },
  { id: 'reductions', label: 'Maiores reduções', metric: 'reductions', sortOrder: 'asc' },
];

export const CREDIT_CENT_TOLERANCE = 0.005;

const MONTH_NAMES = [
  'janeiro',
  'fevereiro',
  'março',
  'abril',
  'maio',
  'junho',
  'julho',
  'agosto',
  'setembro',
  'outubro',
  'novembro',
  'dezembro',
] as const;

export function hasBudgetMovement(row: BudgetChangeRow): boolean {
  return (
    row.increases > CREDIT_CENT_TOLERANCE ||
    row.reductions < -CREDIT_CENT_TOLERANCE ||
    Math.abs(row.netChange) > CREDIT_CENT_TOLERANCE
  );
}

export function focusMetricValue(row: BudgetChangeRow, focus: CreditFocus): number {
  if (focus === 'increases') return row.increases;
  if (focus === 'reductions') return row.reductions;
  return row.netChange;
}

export function focusScore(row: BudgetChangeRow, focus: CreditFocus): number {
  if (focus === 'increases') return row.increases;
  if (focus === 'reductions') return -row.reductions;
  return row.netChange;
}

export function matchesCreditFocus(row: BudgetChangeRow, focus: CreditFocus): boolean {
  if (focus === 'increases') return row.increases > CREDIT_CENT_TOLERANCE;
  if (focus === 'reductions') return row.reductions < -CREDIT_CENT_TOLERANCE;
  return Math.abs(row.netChange) > CREDIT_CENT_TOLERANCE;
}

export function sortCreditRows<T extends BudgetChangeRow>(rows: T[], focus: CreditFocus): T[] {
  return [...rows].sort((a, b) => {
    const diff = focusScore(b, focus) - focusScore(a, focus);
    if (Math.abs(diff) > CREDIT_CENT_TOLERANCE) return diff;
    return b.increases - a.increases;
  });
}

export function changeRateText(row: Pick<BudgetChangeRow, 'initialBudget' | 'netChange'>): string {
  if (row.initialBudget <= CREDIT_CENT_TOLERANCE) {
    return row.netChange > CREDIT_CENT_TOLERANCE ? 'Sem dotação na lei (criada após LOA)' : 'Sem base na lei';
  }
  const pct = (row.netChange / row.initialBudget) * 100;
  return `${pct > 0 ? '+' : pct < 0 ? '−' : ''}${formatPercent(Math.abs(pct))} sobre a lei`;
}

/**
 * Formata o nome do órgão evitando repetir a sigla no início e no fim
 * (ex.: "SEAD — Secretaria de Estado de Administração (SEAD)").
 */
export function formatCreditOrgRankLabel(
  row: Pick<BudgetChangeRow, 'label' | 'shortLabel' | 'chartLabel'>,
): string {
  const cleanName = readableName(row.label.replace(/^\d+\s*—\s*/, '')).trim();
  const acronym = (row.chartLabel ?? row.shortLabel).trim();
  let orgTitle = cleanName;
  if (acronym) {
    const upperClean = orgTitle.toUpperCase();
    const upperAcronym = acronym.toUpperCase();
    if (upperClean.endsWith(` (${upperAcronym})`)) {
      orgTitle = orgTitle.slice(0, -(acronym.length + 3)).trimEnd();
    } else if (upperClean.endsWith(` ${upperAcronym}`)) {
      orgTitle = orgTitle.slice(0, -(acronym.length + 1)).trimEnd();
    }
  }
  return acronym && orgTitle.toUpperCase() !== acronym.toUpperCase()
    ? `${acronym} — ${orgTitle}`
    : orgTitle;
}

export function formatCreditOrgTableLabel(row: Pick<BudgetChangeRow, 'label'>): string {
  const match = /^(\d+)\s*—\s*(.+)$/.exec(row.label);
  return match ? `${match[1]} — ${readableName(match[2])}` : readableName(row.label);
}

export function formatCreditActionLabel(
  row: Pick<ActionBudgetChangeRow, 'projectActivity' | 'organizationAcronym' | 'application'>,
): string {
  return `${row.projectActivity} · ${row.organizationAcronym} — ${readableName(row.application)}`;
}

export function formatPeriodReference(
  vigenteImport?: BudgetImport | null,
  fallbackYear?: number | null,
): string {
  if (!vigenteImport) {
    return fallbackYear != null ? `Exercício ${fallbackYear}` : 'Período de referência não informado';
  }
  const month = MONTH_NAMES[vigenteImport.referenceMonth - 1] ?? '';
  const period =
    vigenteImport.periodType === 'ACUMULADO_ANUAL'
      ? `Acumulado até ${month}`
      : `Mês de ${month}`;
  return `${period} de ${vigenteImport.year}`;
}

export interface CreditsSummaryMetrics {
  totalIncreases: number;
  totalReductions: number;
  netChange: number;
  orgsWithIncrease: number;
  actionsWithIncrease: number;
  actionsWithReduction: number;
  actionsCreatedAfterLoa: number;
}

export interface CreditsRankEntry {
  key: string;
  label: string;
  sub: string;
  row: BudgetChangeRow;
  rawMetric: number;
  value: number;
  displayValue: string;
  isReduction: boolean;
}

export interface CreditsReportSnapshot {
  focusOption: (typeof CREDIT_FOCUS_OPTIONS)[number];
  totals: ExecutionTotals;
  summary: CreditsSummaryMetrics;
  orgRows: BudgetChangeRow[];
  actionRows: ActionBudgetChangeRow[];
  sourceRows: BudgetChangeRow[];
  groupRows: BudgetChangeRow[];
  movedOrgs: BudgetChangeRow[];
  movedActions: ActionBudgetChangeRow[];
  movedSources: BudgetChangeRow[];
  movedGroups: BudgetChangeRow[];
  topOrgs: CreditsRankEntry[];
  topActions: CreditsRankEntry[];
  topSources: CreditsRankEntry[];
}

function toCreditsRankEntry(
  row: BudgetChangeRow,
  focus: CreditFocus,
  meta: { key?: string; label: string; sub: string },
): CreditsRankEntry {
  const isReduction =
    focus === 'reductions' || (focus === 'net' && row.netChange < -CREDIT_CENT_TOLERANCE);
  const rawMetric = focusMetricValue(row, focus);
  return {
    key: meta.key ?? row.key,
    label: meta.label,
    sub: meta.sub,
    row,
    rawMetric,
    value: Math.abs(rawMetric),
    displayValue: signedCompactMoney(rawMetric),
    isReduction,
  };
}

/**
 * Consolida todas as agregações e rankings da aba Créditos adicionais em uma
 * única estrutura pura reutilizada pela interface e pelo gerador de PDF.
 */
export function buildCreditsReportSnapshot(
  actions: BudgetAction[],
  focus: CreditFocus,
): CreditsReportSnapshot {
  const focusOption = CREDIT_FOCUS_OPTIONS.find((item) => item.id === focus) ?? CREDIT_FOCUS_OPTIONS[0];
  const totals = totalsOf(actions);
  const orgRows = aggregateBudgetChangesByOrganization(actions);
  const actionRows = aggregateBudgetChangesByAction(actions);
  const sourceRows = aggregateBudgetChangesBySource(actions);
  const groupRows = aggregateBudgetChangesByGroup(actions);

  const summary: CreditsSummaryMetrics = {
    totalIncreases: orgRows.reduce((sum, row) => sum + row.increases, 0),
    totalReductions: orgRows.reduce((sum, row) => sum + row.reductions, 0),
    netChange: totals.updatedBudget - totals.initialBudget,
    orgsWithIncrease: orgRows.filter((row) => row.increases > CREDIT_CENT_TOLERANCE).length,
    actionsWithIncrease: actionRows.filter((row) => row.increases > CREDIT_CENT_TOLERANCE).length,
    actionsWithReduction: actionRows.filter((row) => row.reductions < -CREDIT_CENT_TOLERANCE).length,
    actionsCreatedAfterLoa: actionRows.filter(
      (row) => row.initialBudget <= CREDIT_CENT_TOLERANCE && row.increases > CREDIT_CENT_TOLERANCE,
    ).length,
  };

  const movedOrgs = sortCreditRows(orgRows.filter(hasBudgetMovement), focus);
  const movedActions = sortCreditRows(actionRows.filter(hasBudgetMovement), focus);
  const movedSources = sortCreditRows(sourceRows.filter(hasBudgetMovement), focus);
  const movedGroups = sortCreditRows(groupRows.filter(hasBudgetMovement), focus);

  const topOrgs = sortCreditRows(
    orgRows.filter((row) => matchesCreditFocus(row, focus)),
    focus,
  )
    .slice(0, 10)
    .map((row) =>
      toCreditsRankEntry(row, focus, {
        label: formatCreditOrgRankLabel(row),
        sub: `Órgão ${row.key}`,
      }),
    );

  const topActions = sortCreditRows(
    actionRows.filter((row) => matchesCreditFocus(row, focus)),
    focus,
  )
    .slice(0, 10)
    .map((row) =>
      toCreditsRankEntry(row, focus, {
        label: formatCreditActionLabel(row),
        sub: `${row.organizationAcronym} · ${readableName(row.unitName)}`,
      }),
    );

  const topSources = sortCreditRows(
    sourceRows.filter((row) => matchesCreditFocus(row, focus)),
    focus,
  )
    .slice(0, 8)
    .map((row) =>
      toCreditsRankEntry(row, focus, {
        label: `${row.key} — ${readableName(row.shortLabel)}`,
        sub: row.key === 'Sem fonte' ? 'Sem fonte informada' : `Fonte ${row.key}`,
      }),
    );

  return {
    focusOption,
    totals,
    summary,
    orgRows,
    actionRows,
    sourceRows,
    groupRows,
    movedOrgs,
    movedActions,
    movedSources,
    movedGroups,
    topOrgs,
    topActions,
    topSources,
  };
}
