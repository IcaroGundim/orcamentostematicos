import { describe, expect, it } from 'vitest';
import { buildCreditsPdfDocument, defaultCreditsPdfFilename, pdfSafeText } from './credits-pdf-export';
import { buildCreditsReportSnapshot, formatCreditOrgRankLabel } from './credits-report';
import type { BudgetAction, BudgetImport, ExpenseLine } from '@/types/domain';

function makeLine(
  id: string,
  organizationCode: string,
  organizationName: string,
  source: string,
  expenseAccount: string,
  initialBudget: number,
  updatedBudget: number,
): ExpenseLine {
  return {
    id,
    organizationCode,
    organizationName,
    unitCode: '001',
    unitName: 'UNIDADE GESTORA',
    application: 'MANUTENÇÃO DOS SERVIÇOS',
    functionalProgram: '',
    projectActivity: '20700000',
    expenseAccount,
    expenseDescription: 'OUTROS SERVIÇOS DE TERCEIROS',
    reduced: '',
    source,
    initialBudget,
    supplemented: updatedBudget - initialBudget,
    updatedBudget,
    committed: 0,
    liquidated: 0,
    payableToLiquidate: 0,
    paid: 0,
    payable: 0,
    available: updatedBudget,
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
  return {
    id: params.id,
    year: 2026,
    organizationCode: params.organizationCode,
    organizationName: params.organizationName,
    unitCode: '001',
    unitName: 'UNIDADE GESTORA',
    application: params.application,
    functionalProgram: '',
    projectActivity: params.projectActivity,
    totals: {
      initialBudget,
      supplemented: updatedBudget - initialBudget,
      updatedBudget,
      committed: 0,
      liquidated: 0,
      paid: 0,
      available: updatedBudget,
    },
    expenseLinesCount: params.lines.length,
    expenseLines: params.lines,
    assignments: [],
  } as BudgetAction;
}

describe('credits-report and credits-pdf-export', () => {
  const sampleActions: BudgetAction[] = [
    makeAction({
      id: 'act-1',
      organizationCode: '714',
      organizationName: 'SECRETARIA DE ESTADO DE ADMINISTRACAO (SEAD)',
      projectActivity: '20700000',
      application: 'GESTAO DA FOLHA DE PAGAMENTO',
      lines: [
        makeLine(
          'l1',
          '714',
          'SECRETARIA DE ESTADO DE ADMINISTRACAO (SEAD)',
          '15000100',
          '3 1 90 11 00 00',
          1_000_000,
          1_450_000,
        ),
        makeLine(
          'l2',
          '714',
          'SECRETARIA DE ESTADO DE ADMINISTRACAO (SEAD)',
          '15000100',
          '3 3 90 39 00 00',
          300_000,
          250_000,
        ),
      ],
    }),
    makeAction({
      id: 'act-2',
      organizationCode: '721',
      organizationName: 'SECRETARIA DE ESTADO DE SAUDE (SESACRE)',
      projectActivity: '22070000',
      application: 'GARANTIA DO ATENDIMENTO',
      lines: [
        makeLine(
          'l3',
          '721',
          'SECRETARIA DE ESTADO DE SAUDE (SESACRE)',
          '15001002',
          '3 3 90 30 00 00',
          0,
          600_000,
        ),
      ],
    }),
  ];

  it('normalizes WinAnsi unsafe characters while keeping Portuguese accents', () => {
    expect(pdfSafeText('−R$\u00a050.000,00 · Ação → Órgão — Çãé')).toBe(
      '-R$ 50.000,00 · Ação -> Órgão — Çãé',
    );
  });

  it('builds consistent filenames for general and amendment slices', () => {
    expect(defaultCreditsPdfFilename(2026, false)).toMatch(/^creditos-adicionais-2026-\d{4}-\d{2}-\d{2}\.pdf$/);
    expect(defaultCreditsPdfFilename(2025, true)).toMatch(
      /^creditos-adicionais-emendas-2025-\d{4}-\d{2}-\d{2}\.pdf$/,
    );
  });

  it('deduplicates trailing organization acronyms in ranking labels', () => {
    expect(
      formatCreditOrgRankLabel({
        label: '714 — SECRETARIA DE ESTADO DE ADMINISTRACAO (SEAD)',
        shortLabel: 'SEAD',
        chartLabel: 'SEAD',
      }),
    ).toBe('SEAD — Secretaria de Estado de Administracao');

    expect(
      formatCreditOrgRankLabel({
        label: '101 — TRIBUNAL DE JUSTICA',
        shortLabel: 'TJAC',
        chartLabel: 'TJAC',
      }),
    ).toBe('TJAC — Tribunal de Justica');
  });

  it('computes summary, rankings, and focus ordering consistently', () => {
    const incSnapshot = buildCreditsReportSnapshot(sampleActions, 'increases');
    expect(incSnapshot.summary.totalIncreases).toBe(1_050_000);
    expect(incSnapshot.summary.totalReductions).toBe(-50_000);
    expect(incSnapshot.summary.netChange).toBe(1_000_000);
    expect(incSnapshot.summary.actionsCreatedAfterLoa).toBe(1);
    expect(incSnapshot.topOrgs[0]?.key).toBe('721');

    const netSnapshot = buildCreditsReportSnapshot(sampleActions, 'net');
    expect(netSnapshot.topOrgs[0]?.key).toBe('721');

    const redSnapshot = buildCreditsReportSnapshot(sampleActions, 'reductions');
    expect(redSnapshot.topOrgs).toHaveLength(1);
    expect(redSnapshot.topOrgs[0]?.key).toBe('714');
    expect(redSnapshot.topOrgs[0]?.isReduction).toBe(true);
  });

  it('renders a multi-page valid PDF binary with executive summary, bars, and tables', () => {
    const vigenteImport: BudgetImport = {
      id: 'imp-1',
      filename: 'QDD_2026.xls',
      year: 2026,
      referenceMonth: 12,
      periodType: 'ACUMULADO_ANUAL',
      importedAt: '2026-12-07T12:00:00Z',
      rowCount: 3,
      actionCount: 2,
      status: 'VIGENTE',
    };

    const doc = buildCreditsPdfDocument({
      actions: sampleActions,
      year: 2026,
      isAmendments: false,
      focus: 'increases',
      vigenteImport,
      filterDescriptions: ['Órgão: 714 — SEAD', 'Busca: "folha"'],
      generatedAt: new Date('2026-12-07T10:30:00Z'),
    });

    expect(doc.getNumberOfPages()).toBeGreaterThanOrEqual(2);
    const bytes = new Uint8Array(doc.output('arraybuffer'));
    const header = new TextDecoder('ascii').decode(bytes.slice(0, 5));
    expect(header).toBe('%PDF-');
    expect(bytes.byteLength).toBeGreaterThan(2000);
  });

  it('renders cleanly when there are no matching actions', () => {
    const doc = buildCreditsPdfDocument({
      actions: [],
      year: 2025,
      isAmendments: true,
      focus: 'reductions',
    });

    expect(doc.getNumberOfPages()).toBeGreaterThanOrEqual(2);
    const bytes = new Uint8Array(doc.output('arraybuffer'));
    const header = new TextDecoder('ascii').decode(bytes.slice(0, 5));
    expect(header).toBe('%PDF-');
  });
});
