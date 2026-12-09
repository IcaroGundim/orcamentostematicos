import { describe, expect, it } from 'vitest';
import { formatCreditsReportFilename } from './credits-report';
import { buildCreditsJsonReport, buildCreditsMarkdownReport } from './credits-structured-export';
import type { BudgetAction, BudgetImport, ExpenseLine } from '@/types/domain';

function makeLine(params: {
  id: string;
  organizationCode: string;
  organizationName: string;
  source: string;
  expenseAccount: string;
  initialBudget: number;
  updatedBudget: number;
}): ExpenseLine {
  return {
    id: params.id,
    organizationCode: params.organizationCode,
    organizationName: params.organizationName,
    unitCode: '001',
    unitName: 'UNIDADE | GESTORA',
    application: 'AÇÃO | TESTE\nCOM QUEBRA',
    functionalProgram: '',
    projectActivity: '20700000',
    expenseAccount: params.expenseAccount,
    expenseDescription: 'SERVIÇOS',
    reduced: '',
    source: params.source,
    initialBudget: params.initialBudget,
    supplemented: params.updatedBudget - params.initialBudget,
    updatedBudget: params.updatedBudget,
    committed: 0,
    liquidated: 50_000,
    payableToLiquidate: 0,
    paid: 0,
    payable: 0,
    available: params.updatedBudget,
  };
}

function makeAction(params: {
  id: string;
  organizationCode: string;
  organizationName: string;
  projectActivity: string;
  application: string;
  lines: ExpenseLine[];
}): BudgetAction {
  const initialBudget = params.lines.reduce((sum, l) => sum + l.initialBudget, 0);
  const updatedBudget = params.lines.reduce((sum, l) => sum + l.updatedBudget, 0);
  const liquidated = params.lines.reduce((sum, l) => sum + l.liquidated, 0);
  return {
    id: params.id,
    year: 2025,
    organizationCode: params.organizationCode,
    organizationName: params.organizationName,
    unitCode: '001',
    unitName: 'UNIDADE | GESTORA',
    application: params.application,
    functionalProgram: '',
    projectActivity: params.projectActivity,
    totals: {
      initialBudget,
      supplemented: updatedBudget - initialBudget,
      updatedBudget,
      committed: 0,
      liquidated,
      paid: 0,
      available: updatedBudget,
    },
    expenseLinesCount: params.lines.length,
    expenseLines: params.lines,
    assignments: [],
  } as BudgetAction;
}

describe('credits-structured-export (JSON and Markdown for AI analysis)', () => {
  const sampleActions: BudgetAction[] = [
    makeAction({
      id: 'act-1',
      organizationCode: '714',
      organizationName: 'SECRETARIA DE ESTADO DE ADMINISTRACAO (SEAD)',
      projectActivity: '20700000',
      application: 'GESTAO DA FOLHA | SEAD\nGERAL',
      lines: [
        makeLine({
          id: 'l1',
          organizationCode: '714',
          organizationName: 'SECRETARIA DE ESTADO DE ADMINISTRACAO (SEAD)',
          source: '15000100',
          expenseAccount: '3 1 90 11 00 00',
          initialBudget: 1_000_000,
          updatedBudget: 1_400_000,
        }),
        makeLine({
          id: 'l2',
          organizationCode: '714',
          organizationName: 'SECRETARIA DE ESTADO DE ADMINISTRACAO (SEAD)',
          source: '15000100',
          expenseAccount: '3 3 90 39 00 00',
          initialBudget: 200_000,
          updatedBudget: 150_000,
        }),
      ],
    }),
    makeAction({
      id: 'act-2',
      organizationCode: '721',
      organizationName: 'SECRETARIA DE ESTADO DE SAUDE (SESACRE)',
      projectActivity: '22070000',
      application: 'ATENDIMENTO HOSPITALAR',
      lines: [
        makeLine({
          id: 'l3',
          organizationCode: '721',
          organizationName: 'SECRETARIA DE ESTADO DE SAUDE (SESACRE)',
          source: '15001002',
          expenseAccount: '3 3 90 30 00 00',
          initialBudget: 0,
          updatedBudget: 500_000,
        }),
      ],
    }),
  ];

  const vigenteImport: BudgetImport = {
    id: 'imp-2025',
    filename: 'QDD_2025.xls',
    year: 2025,
    referenceMonth: 12,
    periodType: 'ACUMULADO_ANUAL',
    importedAt: '2026-12-07T14:00:00Z',
    rowCount: 9279,
    actionCount: 1367,
    status: 'HISTORICO',
  };

  it('generates consistent filenames for pdf, json, and md', () => {
    expect(formatCreditsReportFilename(2025, false, 'pdf')).toMatch(/^creditos-adicionais-2025-\d{4}-\d{2}-\d{2}\.pdf$/);
    expect(formatCreditsReportFilename(2025, false, 'json')).toMatch(/^creditos-adicionais-2025-\d{4}-\d{2}-\d{2}\.json$/);
    expect(formatCreditsReportFilename(2025, true, 'md')).toMatch(
      /^creditos-adicionais-emendas-2025-\d{4}-\d{2}-\d{2}\.md$/,
    );
  });

  it('builds complete machine-readable JSON with methodology, summary, rankings, and 4 tables', () => {
    const json = buildCreditsJsonReport({
      actions: sampleActions,
      year: 2025,
      isAmendments: false,
      focus: 'increases',
      vigenteImport,
      filterDescriptions: ['Órgão: 714 — SEAD'],
      activeFilterValues: { organization: '714 — SEAD' },
      generatedAt: new Date('2026-12-07T16:00:00Z'),
    });

    expect(json.schemaVersion).toBe('1.0');
    expect(json.reportType).toBe('orcamento-creditos-adicionais');
    expect(json.context.year).toBe(2025);
    expect(json.context.referencePeriod).toBe('Acumulado até dezembro de 2025');
    expect(json.context.qddImport?.filename).toBe('QDD_2025.xls');
    expect(json.methodology.currency).toBe('BRL');
    expect(json.methodology.definitions.createdAfterLoa).toContain('LOA');

    expect(json.summary.totalInitialBudget).toBe(1_200_000);
    expect(json.summary.totalIncreases).toBe(900_000);
    expect(json.summary.totalReductions).toBe(-50_000);
    expect(json.summary.netChange).toBe(850_000);
    expect(json.summary.totalUpdatedBudget).toBe(2_050_000);
    expect(json.summary.actionsCreatedAfterLoaCount).toBe(1);

    expect(json.rankings.topOrganizations).toHaveLength(2);
    expect(json.rankings.topOrganizations[0]?.key).toBe('721');
    expect(json.rankings.topOrganizations[0]?.shareOfScopePercent).toBeCloseTo(55.56, 2);

    expect(json.tables.byExpenseGroup.length).toBeGreaterThanOrEqual(2);
    expect(json.tables.byOrganization).toHaveLength(2);
    expect(json.tables.bySource).toHaveLength(2);
    expect(json.tables.byAction).toHaveLength(2);
    expect(json.tables.byAction[0]?.createdAfterLoa).toBe(true);
    expect(json.tables.byAction[1]?.createdAfterLoa).toBe(false);
  });

  it('builds AI-ready Markdown with YAML frontmatter and safely escaped GFM tables', () => {
    const md = buildCreditsMarkdownReport({
      actions: sampleActions,
      year: 2025,
      isAmendments: false,
      focus: 'increases',
      vigenteImport,
      filterDescriptions: ['Órgão: 714 — SEAD'],
      generatedAt: new Date('2026-12-07T16:00:00Z'),
    });

    expect(md).toContain('---\nreport_type: orcamento-creditos-adicionais');
    expect(md).toContain('year: 2025');
    expect(md).toContain('filters_applied: ["Órgão: 714 — SEAD"]');
    expect(md).toContain('# Relatório de Créditos Adicionais — Exercício 2025');
    expect(md).toContain('## Contexto e Metodologia');
    expect(md).toContain('## Resumo Executivo');
    expect(md).toContain('### 3. Detalhamento por fonte de recurso');
    expect(md).toContain('### 4. Detalhamento por ação orçamentária');
    // Pipe e quebra de linha na descrição/unidade precisam sair escapados para não quebrar a tabela.
    expect(md).toContain('Unidade \\| Gestora');
    expect(md).toContain('Gestao da Folha \\| SEAD Geral');
    expect(md).toContain('**Total no recorte**');
  });

  it('handles empty action sets cleanly in both JSON and Markdown without NaN or broken tables', () => {
    const emptyJson = buildCreditsJsonReport({
      actions: [],
      year: 2026,
      isAmendments: true,
      focus: 'net',
    });
    expect(emptyJson.summary.netChangePercentOverInitial).toBeNull();
    expect(emptyJson.tables.byAction).toEqual([]);
    expect(emptyJson.tables.bySource).toEqual([]);

    const emptyMd = buildCreditsMarkdownReport({
      actions: [],
      year: 2026,
      isAmendments: true,
      focus: 'net',
    });
    expect(emptyMd).toContain('scope: amendments');
    expect(emptyMd).toContain('_Nenhuma ação teve alteração de dotação no recorte aplicado._');
  });
});
