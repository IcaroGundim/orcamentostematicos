/** Consultas do assistente sobre a execução do QDD: totais, ações e créditos. */

import {
  aggregateBudgetChangesByAction,
  aggregateBudgetChangesByGroup,
  aggregateBudgetChangesByOrganization,
  aggregateBudgetChangesBySource,
  centralPayrollActionsForTargets,
  isCentralPayrollAction,
  payrollBudgetTotalsOf,
  totalsOf,
  type ActionBudgetChangeRow,
  type BudgetChangeRow,
} from '@/lib/execution-monitor';
import { getFonteLabel } from '@/lib/fontes-recursos';
import { actionIsAmendment } from '@/lib/functional-classification';
import { THEME_AXES, THEME_CLASSIFICATIONS } from '@/lib/thematic-catalog';
import type { BudgetAction } from '@/types/domain';
import type { AssistantDataSource } from './data-sources';
import {
  EXECUTION_DIMENSIONS,
  EXECUTION_SORTS,
  FilterError,
  comparableRows,
  filterExecution,
  groupExecution,
  presentTotals,
  round2,
  sortExecutionRows,
  type ExecutionFilters,
} from './execution-query';
import type { ToolExecutionOutput } from './harness';
import {
  THEMES,
  actionOrganization,
  choiceArg,
  clip,
  flagArg,
  paged,
  numberArg,
  orderArg,
  plural,
  textArg,
  warningsField,
  yearArg,
  type Args,
} from './tool-args';
import { labelIn, presentDelivery } from './tools-thematic';

function executionFilters(args: Args): ExecutionFilters {
  return {
    organization: textArg(args, 'organization'),
    unit: textArg(args, 'unit'),
    source: textArg(args, 'source'),
    element: textArg(args, 'element'),
    expenseGroup: textArg(args, 'expenseGroup'),
    functionName: textArg(args, 'functionName'),
    subfunction: textArg(args, 'subfunction'),
    theme: choiceArg(args, 'theme', THEMES),
    amendmentsOnly: flagArg(args, 'amendmentsOnly'),
    text: textArg(args, 'text') ?? textArg(args, 'query'),
  };
}

function presentAction(action: BudgetAction) {
  return {
    id: action.id,
    name: action.application,
    code: action.projectActivity,
    organization: actionOrganization(action),
    unit: `${action.unitCode} — ${action.unitName}`,
    functionalProgram: action.functionalProgram,
    ...(actionIsAmendment(action) ? { amendment: true } : {}),
    ...presentTotals(action.totals),
    themes: action.assignments.map(({ theme, axis, classification, weightingFactor }) => ({
      theme,
      axis,
      classification,
      weightingFactor: weightingFactor ?? null,
    })),
  };
}

/** Folha do órgão no orçamento: a própria e a parte paga pela SEAD (contrato, seção 6.6). */
function organizationPayroll(all: BudgetAction[], organizationCode: string) {
  const own = all.filter((action) => action.organizationCode === organizationCode);
  const first = own[0];
  if (!first) return null;
  const units = new Map(own.map((action) => [action.unitCode, action]));
  const central = payrollBudgetTotalsOf(
    centralPayrollActionsForTargets(all, [
      { organizationCode, name: first.organizationName },
      ...[...units.values()].map((action) => ({
        organizationCode,
        unitCode: action.unitCode,
        name: action.unitName,
      })),
    ]),
  );
  const local = payrollBudgetTotalsOf(own.filter((action) => !isCentralPayrollAction(action)));
  if (central.actionCount + local.actionCount === 0) return null;
  return {
    note: 'Folha do órgão no orçamento. centralized fica nas unidades de folha centralizada (SEAD e fundo de saúde) e pode não estar nos totais acima.',
    own: presentTotals(local),
    centralized: presentTotals(central),
  };
}

const ZERO_TOTALS = { initialBudget: 0, updatedBudget: 0, committed: 0, liquidated: 0, paid: 0, available: 0 };

/** No outro ano, filtro sem correspondência é zero com aviso, não erro na comparação inteira. */
function filterOtherYear(actions: BudgetAction[], filters: ExecutionFilters, year: number, warnings: string[]) {
  try {
    return filterExecution(actions, filters);
  } catch (error) {
    if (!(error instanceof FilterError)) throw error;
    warnings.push(`Em ${year}, o recorte não encontrou nada: ${error.message}`);
    return { actions: [], applied: {} };
  }
}

export async function queryExecution(source: AssistantDataSource, args: Args): Promise<ToolExecutionOutput> {
  const data = await source.execution(yearArg(args));
  const filters = executionFilters(args);
  const dimension = choiceArg(args, 'groupBy', EXECUTION_DIMENSIONS) ?? 'organization';
  const sortBy = choiceArg(args, 'sortBy', EXECUTION_SORTS) ?? 'updatedBudget';
  const order = orderArg(args) ?? 'desc';
  const minBudget = numberArg(args, 'minBudget');
  const compareYear = yearArg(args, 'compareYear');

  const { actions, applied, warnings } = filterExecution(data.actions, filters);
  if (dimension === 'amendmentType' && !filters.amendmentsOnly) {
    warnings.push('amendmentType soma só emendas; os totais do recorte incluem as demais ações.');
  }

  let rows = compareYear ? comparableRows(actions, dimension) : groupExecution(actions, dimension);
  let comparison: Record<string, unknown> | undefined;
  let previousByKey: Map<string, ReturnType<typeof presentTotals>> | undefined;

  if (compareYear) {
    const other = await source.execution(compareYear);
    const previous = filterOtherYear(other.actions, filters, other.year, warnings);
    const previousRows = comparableRows(previous.actions, dimension);
    previousByKey = new Map(previousRows.map((row) => [row.key, presentTotals(row)]));
    const present = new Set(rows.map((row) => row.key));
    // Quem só existia no outro ano entra zerado, para a diferença fechar com os totais.
    rows = [
      ...rows,
      ...previousRows
        .filter((row) => !present.has(row.key))
        .map((row) => ({ ...row, ...ZERO_TOTALS, count: 0, executionRate: 0 })),
    ];
    comparison = {
      year: other.year,
      referenceMonth: other.referenceMonth,
      applied: previous.applied,
      totals: { actionCount: previous.actions.length, ...presentTotals(totalsOf(previous.actions)) },
    };
    if (other.referenceMonth !== data.referenceMonth) {
      warnings.push(
        `Os QDDs param em meses diferentes (${data.referenceMonth}/${data.year} e ${other.referenceMonth}/${other.year}): empenhado, liquidado e pago não são do mesmo período.`,
      );
    }
    warnings.push(
      'Códigos de órgão e de ação podem mudar entre exercícios; linha zerada em um dos anos pode ser troca de código.',
    );
  }

  if (minBudget !== undefined) rows = rows.filter((row) => row.updatedBudget >= minBudget);
  const { rows: rowsOnPage, ...paging } = paged(args, sortExecutionRows(rows, sortBy, order), 15, 60);
  const organizationCode = filters.organization && !filters.unit ? actions[0]?.organizationCode : undefined;

  return {
    data: {
      year: data.year,
      referenceMonth: data.referenceMonth,
      periodType: data.periodType,
      applied,
      ...warningsField(warnings),
      totals: { actionCount: actions.length, ...presentTotals(totalsOf(actions)) },
      ...(comparison ? { comparison } : {}),
      ...(organizationCode ? { payroll: organizationPayroll(data.actions, organizationCode) } : {}),
      groupBy: dimension,
      sortedBy: `${sortBy} ${order}`,
      totalRows: rows.length,
      ...paging,
      rows: rowsOnPage.map((row) => ({
        key: row.key,
        label: row.label,
        count: row.count,
        ...presentTotals(row),
        ...(previousByKey ? { previous: previousByKey.get(row.key) ?? null } : {}),
      })),
    },
    summary: `${plural(actions.length, 'ação', 'ações')} de ${data.year}${compareYear ? `, contra ${compareYear}` : ''}`,
  };
}

export async function searchBudgetActions(source: AssistantDataSource, args: Args): Promise<ToolExecutionOutput> {
  const data = await source.execution(yearArg(args));
  const { actions, applied, warnings, approximate } = filterExecution(data.actions, executionFilters(args), {
    allowApproximate: true,
  });
  const sortBy = choiceArg(args, 'sortBy', EXECUTION_SORTS);
  const rows = actions.map((action) => ({ action, ...action.totals }));
  // Sugestões ficam na ordem de relevância: por valor, a mais parecida poderia sumir.
  const sorted =
    approximate && !sortBy ? rows : sortExecutionRows(rows, sortBy ?? 'updatedBudget', orderArg(args) ?? 'desc');
  const { rows: actionsOnPage, ...paging } = paged(args, sorted, 12, 40);
  return {
    data: {
      year: data.year,
      referenceMonth: data.referenceMonth,
      applied,
      ...warningsField(warnings),
      totalMatched: actions.length,
      ...(approximate ? {} : { matchedTotals: presentTotals(totalsOf(actions)) }),
      ...paging,
      actions: actionsOnPage.map((row) => presentAction(row.action)),
    },
    summary: `${plural(actions.length, 'ação encontrada', 'ações encontradas')} em ${data.year}`,
  };
}

async function findActionById(source: AssistantDataSource, actionId: string, year?: number) {
  const years = (await source.exercises()).exercises.map((exercise) => exercise.year);
  const first = year ?? (await source.defaultYear());
  // O id já é de um exercício só: procura primeiro no da tela, depois nos outros.
  for (const candidate of [first, ...years.filter((item) => item !== first)]) {
    if (candidate == null || !years.includes(candidate)) continue;
    const data = await source.execution(candidate);
    const action = data.actions.find((item) => item.id === actionId);
    if (action) return { data, action };
  }
  throw new FilterError('Ação não encontrada no QDD atual. Procure de novo com search_budget_actions.');
}

export async function getActionDetails(source: AssistantDataSource, args: Args): Promise<ToolExecutionOutput> {
  const actionId = textArg(args, 'actionId');
  const actionCode = textArg(args, 'actionCode');
  let found: Awaited<ReturnType<typeof findActionById>>;

  if (actionId) {
    found = await findActionById(source, actionId, yearArg(args));
  } else if (actionCode) {
    const data = await source.execution(yearArg(args));
    const scope = filterExecution(data.actions, { organization: textArg(args, 'organization') }).actions;
    const matches = scope.filter((item) => item.projectActivity.trim() === actionCode);
    if (matches.length === 0) throw new FilterError(`Nenhuma ação com o código ${actionCode} em ${data.year}.`);
    if (matches.length > 1) {
      return {
        data: {
          note: `${matches.length} ações usam o código ${actionCode}. Escolha uma e repita com actionId.`,
          actions: matches.slice(0, 25).map(presentAction),
        },
        summary: `${matches.length} ações com o código ${actionCode}`,
      };
    }
    found = { data, action: matches[0]! };
  } else {
    throw new FilterError('Informe actionId ou actionCode.');
  }

  const { data, action } = found;
  const lines = [...(action.expenseLines ?? [])].sort((a, b) => b.updatedBudget - a.updatedBudget);
  const deliveries =
    action.assignments.length > 0
      ? (await source.deliveries(data.year)).filter((row) => row.actionId === action.id)
      : [];
  return {
    data: {
      year: data.year,
      referenceMonth: data.referenceMonth,
      action: {
        ...presentAction(action),
        themes: action.assignments.map((assignment) => ({
          theme: assignment.theme,
          axis: labelIn(THEME_AXES[assignment.theme], assignment.axis),
          classification: labelIn(THEME_CLASSIFICATIONS[assignment.theme], assignment.classification),
          weightingFactor: assignment.weightingFactor ?? null,
          justification: clip(assignment.justification, 400),
        })),
      },
      expenseLineCount: lines.length,
      expenseLines: lines.map((line) => ({
        account: line.expenseAccount,
        description: line.expenseDescription,
        source: `${line.source} — ${getFonteLabel(line.source, data.year) ?? 'Fonte não catalogada'}`,
        initialBudget: round2(line.initialBudget),
        updatedBudget: round2(line.updatedBudget),
        committed: round2(line.committed),
        liquidated: round2(line.liquidated),
        paid: round2(line.paid),
        available: round2(line.available),
      })),
      ...(deliveries.length > 0 ? { deliveries: deliveries.map((row) => presentDelivery(row, action)) } : {}),
    },
    summary: `${clip(action.application, 60)}: ${plural(lines.length, 'linha', 'linhas')} de despesa`,
  };
}

const CREDIT_GROUPS = ['organization', 'action', 'source', 'expenseGroup'] as const;
const CREDIT_AGGREGATORS: Record<(typeof CREDIT_GROUPS)[number], (actions: BudgetAction[]) => BudgetChangeRow[]> = {
  organization: aggregateBudgetChangesByOrganization,
  action: aggregateBudgetChangesByAction,
  source: aggregateBudgetChangesBySource,
  expenseGroup: aggregateBudgetChangesByGroup,
};

export async function getBudgetCredits(source: AssistantDataSource, args: Args): Promise<ToolExecutionOutput> {
  const data = await source.execution(yearArg(args));
  const { actions, applied, warnings } = filterExecution(data.actions, executionFilters(args));
  const groupBy = choiceArg(args, 'groupBy', CREDIT_GROUPS) ?? 'organization';
  const focus = choiceArg(args, 'focus', ['increases', 'reductions', 'net'] as const) ?? 'increases';
  const rows = CREDIT_AGGREGATORS[groupBy](actions);
  const score = (row: BudgetChangeRow) =>
    focus === 'increases' ? row.increases : focus === 'reductions' ? -row.reductions : Math.abs(row.netChange);
  const moved = rows.filter((row) => round2(row.increases) !== 0 || round2(row.reductions) !== 0);
  const ranked = moved.filter((row) => score(row) > 0).sort((a, b) => score(b) - score(a));
  const { rows: rowsOnPage, ...paging } = paged(args, ranked, 12, 40);
  const sum = (pick: (row: BudgetChangeRow) => number) => round2(rows.reduce((total, row) => total + pick(row), 0));

  return {
    data: {
      year: data.year,
      referenceMonth: data.referenceMonth,
      applied,
      ...warningsField(warnings),
      note: 'Acréscimos e reduções são somados por linha do QDD e são limites inferiores; o saldo (net) é exato.',
      totals: {
        initialBudget: sum((row) => row.initialBudget),
        updatedBudget: sum((row) => row.updatedBudget),
        increases: sum((row) => row.increases),
        reductions: sum((row) => row.reductions),
        net: sum((row) => row.netChange),
      },
      groupBy,
      focus,
      rowsWithChange: moved.length,
      ...paging,
      rows: rowsOnPage.map((row) => ({
        key: row.key,
        label: row.label,
        ...(groupBy === 'action' ? { organization: (row as ActionBudgetChangeRow).organizationAcronym } : {}),
        initialBudget: round2(row.initialBudget),
        increases: round2(row.increases),
        reductions: round2(row.reductions),
        net: round2(row.netChange),
        updatedBudget: round2(row.updatedBudget),
      })),
    },
    summary: `Alterações da dotação de ${data.year}: ${plural(moved.length, 'linha', 'linhas')}`,
  };
}
