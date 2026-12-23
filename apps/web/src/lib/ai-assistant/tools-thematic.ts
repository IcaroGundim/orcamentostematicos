/** Consultas do assistente sobre os orçamentos temáticos e as entregas das secretarias. */

import { parseMunicipalitySelection } from '@/lib/acre-municipalities';
import { thematicBudgetContribution } from '@/lib/classification-rules';
import { aggregateApprovedDeliveriesByMunicipality } from '@/lib/municipality-delivery-totals';
import { isEmptyDraftValidation } from '@/lib/store';
import { THEME_AXES, THEME_CLASSIFICATIONS } from '@/lib/thematic-catalog';
import {
  buildAxisExecutionReport,
  buildClassificationExecutionReport,
  filterAxisRowsWithData,
  sortAxisRowsForDisplay,
  themeAxisTotals,
  type AxisExecutionRow,
} from '@/lib/thematic-axis-report';
import type { BudgetAction, Metadata } from '@/types/domain';
import type { AssistantDataSource, DeliveryRow } from './data-sources';
import { actionSearchText, filterExecution, round2 } from './execution-query';
import type { ToolExecutionOutput } from './harness';
import { prepareSearchText, searchItems } from './text-search';
import {
  THEMES,
  actionOrganization,
  choiceArg,
  clip,
  paged,
  plural,
  textArg,
  warningsField,
  yearArg,
  type Args,
} from './tool-args';

const THEMATIC_METADATA = { axes: THEME_AXES, classifications: THEME_CLASSIFICATIONS } as Metadata;

export function labelIn(options: readonly { value: string; label: string }[], value: string): string {
  return options.find((option) => option.value === value)?.label ?? value;
}

function deliveryCounts(rows: readonly DeliveryRow[]) {
  const byStatus: Record<string, number> = { RASCUNHO: 0, ENVIADO: 0, DEVOLVIDO: 0, APROVADO: 0 };
  let draftsNotStarted = 0;
  for (const row of rows) {
    byStatus[row.status] = (byStatus[row.status] ?? 0) + 1;
    if (isEmptyDraftValidation(row)) draftsNotStarted += 1;
  }
  return { total: rows.length, byStatus, draftsNotStarted };
}

const presentThematicRow = (row: AxisExecutionRow) => ({
  theme: row.theme,
  label: row.axisLabel,
  actions: row.actionsCount,
  planned: round2(row.planned),
  liquidated: round2(row.liquidated),
  pctOfTheme: round2(row.pctOfTheme),
  executionPct: round2(row.executionPct),
});

export async function getThematicSummary(source: AssistantDataSource, args: Args): Promise<ToolExecutionOutput> {
  const data = await source.execution(yearArg(args));
  const theme = choiceArg(args, 'theme', THEMES);
  const themes = theme ? [theme] : THEMES;
  const { actions, applied } = filterExecution(data.actions, { organization: textArg(args, 'organization') });
  const marked = actions.filter((action) => action.assignments.some((item) => themes.includes(item.theme)));
  const [executed, allDeliveries, { exercises }] = await Promise.all([
    source.deliveredValues(data.year),
    source.deliveries(data.year),
    source.exercises(),
  ]);

  const axisRows = buildAxisExecutionReport(marked, THEMATIC_METADATA, executed);
  const classificationRows = buildClassificationExecutionReport(marked, THEMATIC_METADATA, executed);
  const visible = (rows: AxisExecutionRow[]) =>
    sortAxisRowsForDisplay(filterAxisRowsWithData(rows))
      .filter((row) => themes.includes(row.theme))
      .map(presentThematicRow);

  const byOrganization = new Map<
    string,
    { theme: string; organization: string; actions: number; planned: number; liquidated: number }
  >();
  for (const action of marked) {
    for (const assignment of action.assignments) {
      if (!themes.includes(assignment.theme)) continue;
      const key = `${assignment.theme}|${action.organizationCode}`;
      let row = byOrganization.get(key);
      if (!row) {
        row = {
          theme: assignment.theme,
          organization: actionOrganization(action),
          actions: 0,
          planned: 0,
          liquidated: 0,
        };
        byOrganization.set(key, row);
      }
      const contribution = thematicBudgetContribution({
        theme: assignment.theme,
        classification: assignment.classification,
        weightingFactor: assignment.weightingFactor,
        initialBudget: action.totals.initialBudget,
        liquidated: action.totals.liquidated,
        deliveryExecutedValue: executed.get(assignment.id),
      });
      row.actions += 1;
      row.planned += contribution.planned;
      row.liquidated += contribution.liquidated;
    }
  }

  const markedIds = new Set(marked.map((action) => action.id));
  const deliveries = allDeliveries.filter((row) => markedIds.has(row.actionId));
  const comparisonOnly = exercises.find((exercise) => exercise.year === data.year)?.comparisonOnly ?? false;
  return {
    data: {
      year: data.year,
      referenceMonth: data.referenceMonth,
      applied,
      note: 'Valores com ponderador. O planejado parte da dotação inicial. Categorias medidas por entrega valem zero até a entrega ser aprovada.',
      ...(comparisonOnly
        ? { deliveriesNote: 'Exercício só comparativo: as secretarias não preenchem entregas nele.' }
        : {}),
      byTheme: themes.map((item) => {
        const totals = themeAxisTotals(axisRows, item, marked);
        return {
          theme: item,
          actions: totals.actionsCount,
          planned: round2(totals.planned),
          liquidated: round2(totals.liquidated),
          executionPct: round2(totals.executionPct),
          deliveries: deliveryCounts(deliveries.filter((row) => row.theme === item)),
        };
      }),
      byAxis: visible(axisRows),
      byClassification: visible(classificationRows),
      byOrganization: [...byOrganization.values()]
        .sort((a, b) => b.liquidated - a.liquidated)
        .slice(0, 30)
        .map((row) => ({ ...row, planned: round2(row.planned), liquidated: round2(row.liquidated) })),
    },
    summary: `Temáticos de ${data.year}: ${plural(marked.length, 'ação marcada', 'ações marcadas')}`,
  };
}

export function presentDelivery(row: DeliveryRow, action: BudgetAction | undefined) {
  return {
    action: action?.application ?? null,
    actionId: row.actionId,
    organization: action ? actionOrganization(action) : row.organizationCode,
    unit: action?.unitName ?? row.unitCode,
    theme: row.theme,
    axis: labelIn(THEME_AXES[row.theme], row.axis),
    classification: labelIn(THEME_CLASSIFICATIONS[row.theme], row.classification),
    status: row.status,
    executionStatus: row.executionStatus,
    realized: clip(row.realizedDescription, 500),
    observations: clip(row.observations),
    reviewerComment: clip(row.reviewerComment),
    submittedAt: row.submittedAt?.toISOString().slice(0, 10) ?? null,
    evidenceCount: row.evidenceCount,
    deliveryCount: row.deliveries.length,
    deliveries: row.deliveries.slice(0, 8).map((delivery) => ({
      name: clip(delivery.name, 120),
      description: clip(delivery.description),
      quantity: delivery.quantity,
      municipality: delivery.municipality,
      beneficiaries: clip(delivery.beneficiaries, 160),
      executedValue: delivery.executedValue ?? null,
    })),
  };
}

/** Texto da ação mais o que a secretaria escreveu nela. */
export function deliverySearchText(row: DeliveryRow, action: BudgetAction | undefined): string {
  const written = [
    row.realizedDescription,
    row.observations,
    row.reviewerComment,
    ...row.deliveries.flatMap((item) => [item.name, item.description, item.municipality, item.beneficiaries]),
  ];
  return `${action ? actionSearchText(action) : ' '}${prepareSearchText(written.filter(Boolean).join(' '))}`;
}

export async function queryDeliveries(source: AssistantDataSource, args: Args): Promise<ToolExecutionOutput> {
  const data = await source.execution(yearArg(args));
  const scope = filterExecution(data.actions, { organization: textArg(args, 'organization') });
  const actionById = new Map(scope.actions.map((action) => [action.id, action]));
  const theme = choiceArg(args, 'theme', THEMES);
  const status = choiceArg(args, 'status', ['RASCUNHO', 'ENVIADO', 'DEVOLVIDO', 'APROVADO'] as const);
  const query = textArg(args, 'query');
  const municipality = textArg(args, 'municipality');
  const warnings: string[] = [];

  let rows = (await source.deliveries(data.year)).filter(
    (row) => actionById.has(row.actionId) && (!theme || row.theme === theme) && (!status || row.status === status),
  );
  if (municipality) {
    const wanted = prepareSearchText(municipality);
    rows = rows.filter((row) =>
      row.deliveries.some((delivery) =>
        parseMunicipalitySelection(delivery.municipality).some((name) => prepareSearchText(name) === wanted),
      ),
    );
  }
  if (query) {
    const result = searchItems(rows, query, (row) => deliverySearchText(row, actionById.get(row.actionId)));
    rows = result.items;
    if (result.mode === 'partial') warnings.push('Nenhum registro contém todos os termos; vieram os mais próximos.');
  }

  const byOrganization = new Map<string, DeliveryRow[]>();
  for (const row of rows) {
    const key = actionOrganization(actionById.get(row.actionId)!);
    const list = byOrganization.get(key);
    if (list) list.push(row);
    else byOrganization.set(key, [row]);
  }
  // Quem tem conteúdo primeiro: rascunho vazio não responde pergunta nenhuma.
  const ordered = [...rows].sort((a, b) => Number(isEmptyDraftValidation(a)) - Number(isEmptyDraftValidation(b)));

  const { rows: records, ...paging } = paged(args, ordered, 10, 30);
  return {
    data: {
      year: data.year,
      applied: { ...scope.applied, theme, status, municipality, text: query },
      ...warningsField(warnings),
      counts: deliveryCounts(rows),
      byOrganization: [...byOrganization]
        .map(([organization, items]) => ({ organization, ...deliveryCounts(items) }))
        .sort((a, b) => b.total - a.total),
      approvedDeliveriesByMunicipality: aggregateApprovedDeliveriesByMunicipality(rows).totals.filter(
        (row) => row.deliveries > 0,
      ),
      ...paging,
      records: records.map((row) => presentDelivery(row, actionById.get(row.actionId))),
    },
    summary: `${plural(rows.length, 'registro', 'registros')} de entrega em ${data.year}`,
  };
}
