import { formatMoney } from '@/lib/api';
import type { ActionBudgetChangeRow, BudgetChangeRow } from '@/lib/execution-monitor';
import { downloadBlob } from '@/lib/export-utils';
import { formatPercent, signedMoney } from '@/lib/number-format';
import { readableName } from '@/lib/readable-name';
import {
  buildCreditsReportSnapshot,
  CREDITS_METHODOLOGY_NOTE,
  CREDIT_CENT_TOLERANCE,
  formatCreditActionLabel,
  formatCreditOrgTableLabel,
  formatCreditsReportFilename,
  formatPeriodReference,
  netChangeRatioPercent,
  type CreditFocus,
  type CreditsActiveFilterValues,
  type CreditsRankEntry,
  type CreditsReportExportInput,
  type CreditsReportSnapshot,
} from '@/lib/credits-report';

export type CreditsStructuredFormat = 'json' | 'md';

export interface CreditsJsonBudgetRow {
  key: string;
  label: string;
  lineCount: number;
  initialBudget: number;
  increases: number;
  reductions: number;
  netChange: number;
  netChangePercentOverInitial: number | null;
  updatedBudget: number;
  committed: number;
  liquidated: number;
  paid: number;
  available: number;
  executionRatePercent: number;
}

export interface CreditsJsonActionRow extends CreditsJsonBudgetRow {
  projectActivity: string;
  application: string;
  organizationCode: string;
  organizationAcronym: string;
  unitCode: string;
  unitName: string;
  increasedLinesCount: number;
  createdAfterLoa: boolean;
}

export interface CreditsJsonRankItem {
  rank: number;
  key: string;
  label: string;
  detail: string;
  focusMetricValue: number;
  shareOfScopePercent: number | null;
  direction: 'increase' | 'reduction';
  initialBudget: number;
  increases: number;
  reductions: number;
  netChange: number;
  updatedBudget: number;
}

export interface CreditsStructuredJsonReport {
  schemaVersion: '1.0';
  reportType: 'orcamento-creditos-adicionais';
  generatedAt: string;
  context: {
    institution: string;
    module: string;
    year: number;
    referencePeriod: string;
    qddImport: {
      id: string;
      filename: string;
      referenceMonth: number;
      periodType: string;
      importedAt: string;
      status: string;
    } | null;
    scope: 'geral' | 'amendments';
    scopeLabel: string;
    sortFocus: CreditFocus;
    sortFocusLabel: string;
    filtersApplied: string[];
    activeFilterValues: CreditsActiveFilterValues;
  };
  methodology: {
    currency: 'BRL';
    qddSupplementedRule: string;
    definitions: {
      initialBudget: string;
      increases: string;
      reductions: string;
      netChange: string;
      updatedBudget: string;
      createdAfterLoa: string;
      lineCount: string;
    };
  };
  summary: {
    totalActionsInScope: number;
    movedActionsCount: number;
    actionsWithIncreaseCount: number;
    actionsWithReductionCount: number;
    actionsCreatedAfterLoaCount: number;
    totalOrganizationsInScope: number;
    movedOrganizationsCount: number;
    organizationsWithIncreaseCount: number;
    totalInitialBudget: number;
    totalIncreases: number;
    totalReductions: number;
    netChange: number;
    netChangePercentOverInitial: number | null;
    totalUpdatedBudget: number;
  };
  rankings: {
    topOrganizations: CreditsJsonRankItem[];
    topActions: CreditsJsonRankItem[];
    topSources: CreditsJsonRankItem[];
  };
  tables: {
    byExpenseGroup: CreditsJsonBudgetRow[];
    byOrganization: CreditsJsonBudgetRow[];
    bySource: CreditsJsonBudgetRow[];
    byAction: CreditsJsonActionRow[];
  };
}

export interface CreditsStructuredExportResult {
  filename: string;
  format: CreditsStructuredFormat;
  movedActionsCount: number;
  movedOrgsCount: number;
}

function roundMoney(value: number): number {
  const rounded = Math.round((value + Number.EPSILON) * 100) / 100;
  return Math.abs(rounded) < CREDIT_CENT_TOLERANCE ? 0 : rounded;
}

function roundPercent(value: number | null): number | null {
  if (value == null || !Number.isFinite(value)) return null;
  const rounded = Math.round((value + Number.EPSILON) * 100) / 100;
  return Object.is(rounded, -0) ? 0 : rounded;
}

function mdCell(value: string): string {
  return value.replace(/\r?\n/g, ' ').replace(/\|/g, '\\|').trim();
}

function rankSharePercent(
  entry: CreditsRankEntry,
  focus: CreditFocus,
  snapshot: CreditsReportSnapshot,
): number | null {
  if (focus === 'increases' && snapshot.summary.totalIncreases > CREDIT_CENT_TOLERANCE) {
    return roundPercent((entry.rawMetric / snapshot.summary.totalIncreases) * 100);
  }
  if (focus === 'reductions' && snapshot.summary.totalReductions < -CREDIT_CENT_TOLERANCE) {
    return roundPercent((Math.abs(entry.rawMetric) / Math.abs(snapshot.summary.totalReductions)) * 100);
  }
  return null;
}

function toJsonBudgetRow(row: BudgetChangeRow, label: string): CreditsJsonBudgetRow {
  return {
    key: row.key,
    label,
    lineCount: row.count,
    initialBudget: roundMoney(row.initialBudget),
    increases: roundMoney(row.increases),
    reductions: roundMoney(row.reductions),
    netChange: roundMoney(row.netChange),
    netChangePercentOverInitial: roundPercent(netChangeRatioPercent(row.initialBudget, row.netChange)),
    updatedBudget: roundMoney(row.updatedBudget),
    committed: roundMoney(row.committed),
    liquidated: roundMoney(row.liquidated),
    paid: roundMoney(row.paid),
    available: roundMoney(row.available),
    executionRatePercent: roundPercent(row.executionRate) ?? 0,
  };
}

function toJsonActionRow(row: ActionBudgetChangeRow): CreditsJsonActionRow {
  return {
    ...toJsonBudgetRow(row, formatCreditActionLabel(row)),
    projectActivity: row.projectActivity,
    application: readableName(row.application),
    organizationCode: row.organizationCode,
    organizationAcronym: row.organizationAcronym,
    unitCode: row.unitCode,
    unitName: readableName(row.unitName),
    increasedLinesCount: row.increasedLinesCount,
    createdAfterLoa: row.initialBudget <= CREDIT_CENT_TOLERANCE && row.increases > CREDIT_CENT_TOLERANCE,
  };
}

function toJsonRankItems(
  entries: CreditsRankEntry[],
  focus: CreditFocus,
  snapshot: CreditsReportSnapshot,
): CreditsJsonRankItem[] {
  return entries.map((entry, index) => ({
    rank: index + 1,
    key: entry.key,
    label: entry.label,
    detail: entry.sub,
    focusMetricValue: roundMoney(entry.rawMetric),
    shareOfScopePercent: rankSharePercent(entry, focus, snapshot),
    direction: entry.isReduction ? 'reduction' : 'increase',
    initialBudget: roundMoney(entry.row.initialBudget),
    increases: roundMoney(entry.row.increases),
    reductions: roundMoney(entry.row.reductions),
    netChange: roundMoney(entry.row.netChange),
    updatedBudget: roundMoney(entry.row.updatedBudget),
  }));
}

/**
 * Monta o relatório JSON estruturado dos créditos adicionais, preparado para
 * consumo direto por outra IA ou scripts de análise.
 */
export function buildCreditsJsonReport(input: CreditsReportExportInput): CreditsStructuredJsonReport {
  const focus = input.focus ?? 'increases';
  const isAmendments = input.isAmendments ?? false;
  const generatedAt = (input.generatedAt ?? new Date()).toISOString();
  const snapshot = buildCreditsReportSnapshot(input.actions, focus);

  return {
    schemaVersion: '1.0',
    reportType: 'orcamento-creditos-adicionais',
    generatedAt,
    context: {
      institution: 'Governo do Estado do Acre — SEPLAN',
      module: 'Orçamentos Temáticos · Execução Orçamentária · Créditos Adicionais',
      year: input.year,
      referencePeriod: formatPeriodReference(input.vigenteImport, input.year),
      qddImport: input.vigenteImport
        ? {
            id: input.vigenteImport.id,
            filename: input.vigenteImport.filename,
            referenceMonth: input.vigenteImport.referenceMonth,
            periodType: input.vigenteImport.periodType,
            importedAt: input.vigenteImport.importedAt,
            status: input.vigenteImport.status,
          }
        : null,
      scope: isAmendments ? 'amendments' : 'geral',
      scopeLabel: isAmendments ? 'Emendas parlamentares' : 'Geral',
      sortFocus: focus,
      sortFocusLabel: snapshot.focusOption.label,
      filtersApplied: input.filterDescriptions ?? [],
      activeFilterValues: input.activeFilterValues ?? {},
    },
    methodology: {
      currency: 'BRL',
      qddSupplementedRule: CREDITS_METHODOLOGY_NOTE,
      definitions: {
        initialBudget: 'Dotação aprovada inicialmente na Lei Orçamentária Anual (LOA).',
        increases: 'Soma das variações positivas (atualizada - inicial > 0) nas linhas de despesa do QDD.',
        reductions: 'Soma das variações negativas (atualizada - inicial < 0) nas linhas de despesa do QDD, com sinal negativo.',
        netChange: 'Saldo líquido exato da dotação no recorte (updatedBudget - initialBudget = increases + reductions).',
        updatedBudget: 'Dotação atualizada após créditos adicionais, suplementações e anulações.',
        createdAfterLoa: 'Ações sem dotação inicial na LOA (initialBudget <= 0) que passaram a ter acréscimo no exercício.',
        lineCount: 'Quantidade de linhas de despesa (elemento + fonte) agregadas no item.',
      },
    },
    summary: {
      totalActionsInScope: input.actions.length,
      movedActionsCount: snapshot.movedActions.length,
      actionsWithIncreaseCount: snapshot.summary.actionsWithIncrease,
      actionsWithReductionCount: snapshot.summary.actionsWithReduction,
      actionsCreatedAfterLoaCount: snapshot.summary.actionsCreatedAfterLoa,
      totalOrganizationsInScope: snapshot.orgRows.length,
      movedOrganizationsCount: snapshot.movedOrgs.length,
      organizationsWithIncreaseCount: snapshot.summary.orgsWithIncrease,
      totalInitialBudget: roundMoney(snapshot.totals.initialBudget),
      totalIncreases: roundMoney(snapshot.summary.totalIncreases),
      totalReductions: roundMoney(snapshot.summary.totalReductions),
      netChange: roundMoney(snapshot.summary.netChange),
      netChangePercentOverInitial: roundPercent(
        netChangeRatioPercent(snapshot.totals.initialBudget, snapshot.summary.netChange),
      ),
      totalUpdatedBudget: roundMoney(snapshot.totals.updatedBudget),
    },
    rankings: {
      topOrganizations: toJsonRankItems(snapshot.topOrgs, focus, snapshot),
      topActions: toJsonRankItems(snapshot.topActions, focus, snapshot),
      topSources: toJsonRankItems(snapshot.topSources, focus, snapshot),
    },
    tables: {
      byExpenseGroup: snapshot.movedGroups.map((row) => toJsonBudgetRow(row, readableName(row.label))),
      byOrganization: snapshot.movedOrgs.map((row) => toJsonBudgetRow(row, formatCreditOrgTableLabel(row))),
      bySource: snapshot.movedSources.map((row) =>
        toJsonBudgetRow(row, `${row.key} — ${readableName(row.shortLabel)}`),
      ),
      byAction: snapshot.movedActions.map(toJsonActionRow),
    },
  };
}

function renderMarkdownBudgetTable(
  entityHeader: string,
  rows: BudgetChangeRow[],
  formatEntity: (row: BudgetChangeRow) => string,
  emptyMessage: string,
): string[] {
  if (rows.length === 0) return [`_${emptyMessage}_`, ''];

  let totalLines = 0;
  let totalInitial = 0;
  let totalIncreases = 0;
  let totalReductions = 0;
  let totalNet = 0;
  let totalUpdated = 0;

  const lines = [
    `| ${entityHeader} | Linhas | Dotação inicial | Acréscimos (+) | Reduções (−) | Saldo líquido | Variação (%) | Atualizada |`,
    '|---|---:|---:|---:|---:|---:|---:|---:|',
  ];

  for (const row of rows) {
    totalLines += row.count;
    totalInitial += row.initialBudget;
    totalIncreases += row.increases;
    totalReductions += row.reductions;
    totalNet += row.netChange;
    totalUpdated += row.updatedBudget;
    const pct = netChangeRatioPercent(row.initialBudget, row.netChange);
    const pctText =
      pct == null
        ? row.netChange > CREDIT_CENT_TOLERANCE
          ? 'Sem base na lei'
          : '—'
        : `${pct > 0 ? '+' : pct < 0 ? '−' : ''}${formatPercent(Math.abs(pct))}`;
    lines.push(
      `| ${mdCell(formatEntity(row))} | ${row.count.toLocaleString('pt-BR')} | ${formatMoney(row.initialBudget)} | ${signedMoney(row.increases)} | ${signedMoney(row.reductions)} | ${signedMoney(row.netChange)} | ${pctText} | ${formatMoney(row.updatedBudget)} |`,
    );
  }

  const totalPct = netChangeRatioPercent(totalInitial, totalNet);
  const totalPctText =
    totalPct == null ? '—' : `${totalPct > 0 ? '+' : totalPct < 0 ? '−' : ''}${formatPercent(Math.abs(totalPct))}`;
  lines.push(
    `| **Total no recorte** | **${totalLines.toLocaleString('pt-BR')}** | **${formatMoney(totalInitial)}** | **${signedMoney(totalIncreases)}** | **${signedMoney(totalReductions)}** | **${signedMoney(totalNet)}** | **${totalPctText}** | **${formatMoney(totalUpdated)}** |`,
    '',
  );
  return lines;
}

function renderMarkdownActionTable(rows: ActionBudgetChangeRow[]): string[] {
  if (rows.length === 0) return ['_Nenhuma ação teve alteração de dotação no recorte aplicado._', ''];

  let totalLines = 0;
  let totalInitial = 0;
  let totalIncreases = 0;
  let totalReductions = 0;
  let totalNet = 0;
  let totalUpdated = 0;

  const lines = [
    '| Código | Órgão | Unidade | Ação | Linhas | Criada após LOA | Dotação inicial | Acréscimos (+) | Reduções (−) | Saldo líquido | Atualizada | Execução (%) |',
    '|---|---|---|---|---:|---|---:|---:|---:|---:|---:|---:|',
  ];

  for (const row of rows) {
    totalLines += row.count;
    totalInitial += row.initialBudget;
    totalIncreases += row.increases;
    totalReductions += row.reductions;
    totalNet += row.netChange;
    totalUpdated += row.updatedBudget;
    const createdAfterLoa =
      row.initialBudget <= CREDIT_CENT_TOLERANCE && row.increases > CREDIT_CENT_TOLERANCE ? 'Sim' : 'Não';
    const orgText =
      row.organizationAcronym && row.organizationAcronym !== row.organizationCode
        ? `${row.organizationCode} (${row.organizationAcronym})`
        : row.organizationCode;
    lines.push(
      `| ${mdCell(row.projectActivity)} | ${mdCell(orgText)} | ${mdCell(`${row.unitCode} — ${readableName(row.unitName)}`)} | ${mdCell(readableName(row.application))} | ${row.count.toLocaleString('pt-BR')} | ${createdAfterLoa} | ${formatMoney(row.initialBudget)} | ${signedMoney(row.increases)} | ${signedMoney(row.reductions)} | ${signedMoney(row.netChange)} | ${formatMoney(row.updatedBudget)} | ${formatPercent(row.executionRate)} |`,
    );
  }

  lines.push(
    `| **Total no recorte** | — | — | **${rows.length.toLocaleString('pt-BR')} ação(ões)** | **${totalLines.toLocaleString('pt-BR')}** | — | **${formatMoney(totalInitial)}** | **${signedMoney(totalIncreases)}** | **${signedMoney(totalReductions)}** | **${signedMoney(totalNet)}** | **${formatMoney(totalUpdated)}** | — |`,
    '',
  );
  return lines;
}

function renderMarkdownRanking(
  title: string,
  entries: CreditsRankEntry[],
  focus: CreditFocus,
  snapshot: CreditsReportSnapshot,
  emptyMessage: string,
): string[] {
  const out = [`### ${title}`, ''];
  if (entries.length === 0) {
    out.push(`_${emptyMessage}_`, '');
    return out;
  }

  out.push(
    '| # | Item | Detalhe | Métrica em destaque | Part. (%) | Dotação inicial | Acréscimos (+) | Reduções (−) | Saldo líquido | Atualizada |',
    '|---:|---|---|---:|---:|---:|---:|---:|---:|---:|',
  );
  entries.forEach((entry, index) => {
    const share = rankSharePercent(entry, focus, snapshot);
    out.push(
      `| ${index + 1} | ${mdCell(entry.label)} | ${mdCell(entry.sub)} | ${signedMoney(entry.rawMetric)} | ${share == null ? '—' : formatPercent(share)} | ${formatMoney(entry.row.initialBudget)} | ${signedMoney(entry.row.increases)} | ${signedMoney(entry.row.reductions)} | ${signedMoney(entry.row.netChange)} | ${formatMoney(entry.row.updatedBudget)} |`,
    );
  });
  out.push('');
  return out;
}

/**
 * Monta o relatório em Markdown (com frontmatter YAML e tabelas GFM completas),
 * ideal para prompts e pipelines de sumarização/análise por outras IAs.
 */
export function buildCreditsMarkdownReport(input: CreditsReportExportInput): string {
  const focus = input.focus ?? 'increases';
  const isAmendments = input.isAmendments ?? false;
  const generatedAt = input.generatedAt ?? new Date();
  const snapshot = buildCreditsReportSnapshot(input.actions, focus);
  const periodText = formatPeriodReference(input.vigenteImport, input.year);
  const filters = input.filterDescriptions?.length ? input.filterDescriptions : ['Nenhum filtro aplicado'];
  const netPct = netChangeRatioPercent(snapshot.totals.initialBudget, snapshot.summary.netChange);
  const netPctText =
    netPct == null
      ? 'Sem dotação inicial na lei'
      : `${netPct > 0 ? '+' : netPct < 0 ? '−' : ''}${formatPercent(Math.abs(netPct))} sobre a lei inicial`;

  const lines: string[] = [
    '---',
    'report_type: orcamento-creditos-adicionais',
    'schema_version: "1.0"',
    'institution: "Governo do Estado do Acre — SEPLAN"',
    `year: ${input.year}`,
    `scope: ${isAmendments ? 'amendments' : 'geral'}`,
    `scope_label: ${JSON.stringify(isAmendments ? 'Emendas parlamentares' : 'Geral')}`,
    `sort_focus: ${focus}`,
    `sort_focus_label: ${JSON.stringify(snapshot.focusOption.label)}`,
    `reference_period: ${JSON.stringify(periodText)}`,
    `filters_applied: ${JSON.stringify(filters)}`,
    `generated_at: ${JSON.stringify(generatedAt.toISOString())}`,
    'currency: BRL',
    `total_actions_in_scope: ${input.actions.length}`,
    `moved_actions_count: ${snapshot.movedActions.length}`,
    `moved_organizations_count: ${snapshot.movedOrgs.length}`,
    `total_initial_budget_brl: ${roundMoney(snapshot.totals.initialBudget)}`,
    `total_increases_brl: ${roundMoney(snapshot.summary.totalIncreases)}`,
    `total_reductions_brl: ${roundMoney(snapshot.summary.totalReductions)}`,
    `net_change_brl: ${roundMoney(snapshot.summary.netChange)}`,
    `total_updated_budget_brl: ${roundMoney(snapshot.totals.updatedBudget)}`,
    '---',
    '',
    `# Relatório de Créditos Adicionais — Exercício ${input.year}`,
    '',
    '## Contexto e Metodologia',
    '',
    `- **Instituição:** Governo do Estado do Acre — SEPLAN (Orçamentos Temáticos)`,
    `- **Período de referência:** ${periodText}`,
    `- **Recorte:** ${isAmendments ? 'Emendas parlamentares' : 'Geral'}`,
    `- **Ordenação selecionada:** ${snapshot.focusOption.label}`,
    `- **Filtros aplicados:** ${filters.join(' · ')}`,
    ...(input.vigenteImport
      ? [`- **Arquivo QDD:** \`${input.vigenteImport.filename}\` (importado em ${input.vigenteImport.importedAt})`]
      : []),
    `- **Emitido em:** ${generatedAt.toLocaleString('pt-BR')}`,
    '',
    `> **Nota metodológica:** ${CREDITS_METHODOLOGY_NOTE} Valores monetários em reais (BRL).`,
    '',
    '## Resumo Executivo',
    '',
    '| Indicador | Valor | Detalhe |',
    '|---|---:|---|',
    `| Acréscimos (linhas +) | ${signedMoney(snapshot.summary.totalIncreases)} | ${snapshot.summary.actionsWithIncrease.toLocaleString('pt-BR')} ação(ões) com acréscimo (${snapshot.summary.actionsCreatedAfterLoa.toLocaleString('pt-BR')} sem dotação na lei) |`,
    `| Reduções (linhas −) | ${signedMoney(snapshot.summary.totalReductions)} | ${snapshot.summary.actionsWithReduction.toLocaleString('pt-BR')} ação(ões) com redução |`,
    `| Saldo líquido na dotação | ${signedMoney(snapshot.summary.netChange)} | ${netPctText} |`,
    `| Dotação inicial (LOA) no recorte | ${formatMoney(snapshot.totals.initialBudget)} | ${input.actions.length.toLocaleString('pt-BR')} ação(ões) no recorte |`,
    `| Dotação atualizada no recorte | ${formatMoney(snapshot.totals.updatedBudget)} | ${snapshot.movedActions.length.toLocaleString('pt-BR')} ação(ões) alterada(s) em ${snapshot.movedOrgs.length.toLocaleString('pt-BR')} órgão(s) |`,
    `| Órgãos com acréscimo | ${snapshot.summary.orgsWithIncrease.toLocaleString('pt-BR')} de ${snapshot.orgRows.length.toLocaleString('pt-BR')} | Órgãos presentes no recorte |`,
    '',
    `## Principais Destaques (${snapshot.focusOption.label})`,
    '',
    ...renderMarkdownRanking(
      'Principais órgãos',
      snapshot.topOrgs,
      focus,
      snapshot,
      'Nenhum órgão com movimentação no critério selecionado.',
    ),
    ...renderMarkdownRanking(
      'Principais ações orçamentárias',
      snapshot.topActions,
      focus,
      snapshot,
      'Nenhuma ação com movimentação no critério selecionado.',
    ),
    ...renderMarkdownRanking(
      'Principais fontes de recurso',
      snapshot.topSources,
      focus,
      snapshot,
      'Nenhuma fonte de recurso com movimentação no critério selecionado.',
    ),
    '## Tabelas Completas',
    '',
    '### 1. Créditos e reduções por grupo de despesa',
    '',
    ...renderMarkdownBudgetTable(
      'Grupo de despesa',
      snapshot.movedGroups,
      (row) => readableName(row.label),
      'Nenhuma alteração de dotação por grupo de despesa no recorte.',
    ),
    '### 2. Detalhamento por órgão',
    '',
    ...renderMarkdownBudgetTable(
      'Órgão',
      snapshot.movedOrgs,
      formatCreditOrgTableLabel,
      'Nenhum órgão teve alteração de dotação no recorte aplicado.',
    ),
    '### 3. Detalhamento por fonte de recurso',
    '',
    ...renderMarkdownBudgetTable(
      'Fonte de recurso',
      snapshot.movedSources,
      (row) => `${row.key} — ${readableName(row.shortLabel)}`,
      'Nenhuma fonte de recurso teve alteração de dotação no recorte aplicado.',
    ),
    '### 4. Detalhamento por ação orçamentária',
    '',
    ...renderMarkdownActionTable(snapshot.movedActions),
  ];

  return lines.join('\n');
}

/** Gera e baixa o relatório estruturado em JSON ou Markdown dos Créditos adicionais. */
export function exportCreditsStructured(
  input: CreditsReportExportInput,
  format: CreditsStructuredFormat,
): CreditsStructuredExportResult {
  const isAmendments = input.isAmendments ?? false;
  const snapshot = buildCreditsReportSnapshot(input.actions, input.focus ?? 'increases');
  const filename = formatCreditsReportFilename(input.year, isAmendments, format);

  if (format === 'json') {
    const payload = buildCreditsJsonReport(input);
    const blob = new Blob([JSON.stringify(payload, null, 2)], {
      type: 'application/json;charset=utf-8;',
    });
    downloadBlob(blob, filename);
  } else {
    const markdown = buildCreditsMarkdownReport(input);
    const blob = new Blob([markdown], {
      type: 'text/markdown;charset=utf-8;',
    });
    downloadBlob(blob, filename);
  }

  return {
    filename,
    format,
    movedActionsCount: snapshot.movedActions.length,
    movedOrgsCount: snapshot.movedOrgs.length,
  };
}
