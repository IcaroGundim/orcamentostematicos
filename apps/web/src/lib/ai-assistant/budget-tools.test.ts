import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { BudgetAction, ExpenseLine } from '@/types/domain';

const db = vi.hoisted(() => {
  // Qualquer método não previsto (sobretudo de escrita) derruba o teste.
  const model = (methods: Record<string, unknown>) =>
    new Proxy(methods, {
      get(target, key) {
        if (typeof key === 'string' && !(key in target)) throw new Error(`Acesso inesperado ao banco: ${key}`);
        return target[key as string];
      },
    });
  return { model, listActions: vi.fn(), deliveries: [] as unknown[], procurements: [] as unknown[], revenue: [] as unknown[] };
});

vi.mock('server-only', () => ({}));
vi.mock('@/lib/prisma', () => ({
  prisma: {
    // Correções de valor do TCE-AC: nenhuma.
    $queryRaw: async () => [],
    budgetImport: db.model({
      findUnique: async ({ where }: { where: { year: number } }) =>
        where.year === 2025 || where.year === 2026
          ? {
              id: `imp-${where.year}`,
              year: where.year,
              referenceMonth: where.year === 2026 ? 11 : 12,
              periodType: 'ACUMULADO_ANUAL',
              importedAt: new Date('2026-12-01'),
              actionCount: 3,
            }
          : null,
    }),
    thematicAssignment: db.model({
      aggregate: async () => ({ _max: { updatedAt: new Date('2026-12-01') }, _count: { _all: 1 } }),
    }),
    actionValidation: db.model({ findMany: async () => db.deliveries }),
    revenueMonth: db.model({ findMany: async () => db.revenue }),
    exerciseOrganization: db.model({
      findMany: async () => [{ code: '721', name: 'SECRETARIA DE ESTADO DE SAÚDE - SESACRE', year: 2026 }],
    }),
    // Nenhuma nota coletada: as consultas delas avisam, e a busca geral segue sem elas.
    expenseNoteCollection: db.model({ findMany: async () => [] }),
    procurementRecord: db.model({
      aggregate: async () => ({ _max: { collectedAt: new Date('2026-12-10') }, _count: { _all: db.procurements.length } }),
      findMany: async ({ where }: { where: { type: { in?: string[]; notIn?: string[] } } }) =>
        (db.procurements as { type: string }[]).filter((row) =>
          where.type.in ? where.type.in.includes(row.type) : !where.type.notIn!.includes(row.type),
        ),
    }),
  },
}));
vi.mock('@/lib/store', () => ({
  getCurrentYear: async () => 2026,
  loadExercises: async () => ({
    currentYear: 2026,
    exercises: [
      { year: 2026, isCurrent: true, comparisonOnly: false, vigenteImportId: 'imp-2026' },
      { year: 2025, isCurrent: false, comparisonOnly: true, vigenteImportId: 'imp-2025' },
    ],
  }),
  listActions: db.listActions,
  isEmptyDraftValidation: (row: { status: string; realizedDescription?: string | null }) =>
    row.status === 'RASCUNHO' && !row.realizedDescription,
}));

import { NOTE_BALANCES, NOTE_DIMENSIONS } from '@/lib/expense-notes-store';
import { BUDGET_ASSISTANT_TOOLS, createBudgetToolExecutor } from './budget-tools';
import { describeQuery } from './query-label';
import { BALANCES, NOTE_GROUPS } from './tool-definitions';
import { withoutCpf } from './tool-args';
import { parseNoteReference } from './tools-notes';

function line(expenseAccount: string, source: string, initialBudget: number, updatedBudget: number, liquidated: number) {
  return {
    expenseAccount,
    source,
    expenseDescription: 'DESPESA',
    initialBudget,
    supplemented: updatedBudget - initialBudget,
    updatedBudget,
    committed: liquidated,
    liquidated,
    paid: liquidated,
    available: updatedBudget - liquidated,
  } as ExpenseLine;
}

function action(
  id: string,
  year: number,
  fields: Partial<BudgetAction> & { lines: ExpenseLine[] },
): BudgetAction {
  const { lines, ...rest } = fields;
  const sum = (key: 'initialBudget' | 'supplemented' | 'updatedBudget' | 'committed' | 'liquidated' | 'paid' | 'available') =>
    lines.reduce((total, item) => total + item[key], 0);
  return {
    id,
    year,
    organizationCode: '721',
    organizationName: 'SECRETARIA DE ESTADO DE SAÚDE - SESACRE',
    unitCode: '607',
    unitName: 'FUNDO ESTADUAL DE SAÚDE',
    application: 'MANUTENÇÃO',
    functionalProgram: '10 302 1400',
    projectActivity: '42000000',
    expenseLines: lines,
    expenseLinesCount: lines.length,
    assignments: [],
    totals: {
      initialBudget: sum('initialBudget'),
      supplemented: sum('supplemented'),
      updatedBudget: sum('updatedBudget'),
      committed: sum('committed'),
      liquidated: sum('liquidated'),
      paid: sum('paid'),
      available: sum('available'),
    },
    ...rest,
  };
}

const ACTIONS: Record<number, BudgetAction[]> = {
  2026: [
    action('a1', 2026, {
      application: 'CONSTRUÇÃO DO HOSPITAL REGIONAL',
      projectActivity: '12340000',
      lines: [
        line('4 4 90 51 00 00', '15000100', 100, 300, 150),
        line('3 3 90 14 00 00', '16000400', 100, 50, 50),
      ],
      assignments: [
        { id: 'm1', actionId: 'a1', theme: 'OSG', axis: 'SAUDE', classification: 'CATEGORIA_2', status: 'PRONTO_PARA_VALIDACAO' },
      ],
    }),
    action('a2', 2026, {
      organizationCode: '717',
      organizationName: 'SECRETARIA DE ESTADO DE EDUCAÇÃO - SEE',
      unitCode: '001',
      unitName: 'GABINETE DO SECRETARIO',
      application: 'ALIMENTAÇÃO ESCOLAR',
      functionalProgram: '12 306 1100',
      lines: [line('3 3 90 30 00 00', '15000100', 200, 200, 20)],
    }),
  ],
  2025: [
    action('b1', 2025, {
      application: 'CONSTRUÇÃO DO HOSPITAL REGIONAL',
      projectActivity: '12340000',
      lines: [line('4 4 90 51 00 00', '15000100', 80, 80, 80)],
    }),
  ],
};

const user = { id: 'u', name: 'U', email: 'u@example.test', role: 'SEPLAN_ADMIN' };
// eslint-disable-next-line @typescript-eslint/no-explicit-any
const run = async (name: string, args: Record<string, unknown> = {}): Promise<any> =>
  (await createBudgetToolExecutor({ user, defaultYear: 2026 })(name, args)).data;

beforeEach(() => {
  db.listActions.mockReset();
  db.listActions.mockImplementation(async (_user: unknown, { year }: { year: number }) => ACTIONS[year] ?? []);
  db.deliveries = [
    {
      id: 'v1', actionId: 'a1', assignmentId: 'm1', organizationCode: '721', unitCode: '607', theme: 'OSG',
      status: 'APROVADO', executionStatus: null, realizedDescription: 'Mutirão de mamografia',
      informedExecutedValue: null, observations: null, reviewerComment: null, submittedAt: null, reviewedAt: null,
      deliveries: [{ description: 'Exames', quantity: 10, municipality: 'Xapuri, Rio Branco', beneficiaries: 'Mulheres', executedValue: 70 }],
      evidences: [], assignment: { axis: 'SAUDE', classification: 'CATEGORIA_2' },
    },
  ];
  const record = {
    id: 'p', year: 2026, processNumber: null, entityName: 'SESACRE', organizationCode: '721', unitCode: '001',
    modality: null, phase: null, status: null, adjudicatedValue: 0, startDate: '01/02/2026', endDate: '31/12/2099', detailUrl: null,
  };
  db.procurements = [
    { ...record, type: 'CONTRATO', externalId: '1', number: '10/2026', object: 'Obra do hospital', supplier: 'CONSTRUTORA ALFA LTDA', estimatedValue: 500 },
    { ...record, type: 'INEXIGIBILIDADE', externalId: '2', number: '3/2026', object: 'Credenciados', supplier: 'CLINICA BETA', estimatedValue: 90 },
    { ...record, type: 'INEXIGIBILIDADE', externalId: '2', number: '3/2026', object: 'Credenciados', supplier: 'CLINICA GAMA', estimatedValue: 90 },
    { ...record, type: 'LICITACAO', externalId: '3', number: '7/2026', object: 'Obra do hospital', supplier: null, estimatedValue: 600, status: 'HOMOLOGADA' },
  ];
  db.revenue = [
    { year: 2025, month: 1, category: 'ICMS', gross: 100, deductions: -20, forecast: 1000, updatedForecast: 1000, collectedAt: new Date('2026-01-05') },
  ];
});

describe('execução', () => {
  it('acha a ação pelo nome, que antes não entrava na busca', async () => {
    const data = await run('search_budget_actions', { query: 'hospitais regionais' });
    expect(data.actions.map((a: { id: string }) => a.id)).toEqual(['a1']);
    expect(data.actions[0].name).toBe('CONSTRUÇÃO DO HOSPITAL REGIONAL');
  });

  it('soma só as linhas do filtro de elemento e de fonte', async () => {
    const works = await run('query_execution', { element: 'obras', groupBy: 'source' });
    expect(works.totals).toMatchObject({ updatedBudget: 300, liquidated: 150, executionPct: 50 });
    const treasury = await run('query_execution', { source: '100' });
    expect(treasury.totals).toMatchObject({ actionCount: 2, updatedBudget: 500 });
  });

  it('compara exercícios pela chave estável da ação e avisa meses diferentes', async () => {
    const data = await run('query_execution', { groupBy: 'action', compareYear: 2025, text: 'hospital' });
    expect(data.rows).toHaveLength(1);
    expect(data.rows[0]).toMatchObject({ updatedBudget: 350, previous: { updatedBudget: 80 } });
    expect(data.warnings.join(' ')).toContain('11/2026 e 12/2025');
  });

  it('não soma resultado aproximado: sugere as ações parecidas', async () => {
    const summed = await run('query_execution', { text: 'hospital veterinário' });
    expect(summed.totals).toBeUndefined();
    expect(summed.options).toEqual([{ code: '12340000', name: 'CONSTRUÇÃO DO HOSPITAL REGIONAL' }]);
    const listed = await run('search_budget_actions', { query: 'hospital veterinário' });
    expect(listed.actions).toHaveLength(1);
    expect(listed.matchedTotals).toBeUndefined();
    const contracts = await run('search_procurements', { query: 'obra veterinária' });
    expect(contracts.totals).toBeUndefined();
    expect(contracts.warnings[0]).toContain('mais próximos');
  });

  it('compara com zero quando o recorte não existe no outro ano', async () => {
    const data = await run('query_execution', { organization: 'SEE', compareYear: 2025 });
    expect(data.comparison.totals).toMatchObject({ actionCount: 0, updatedBudget: 0 });
    expect(data.rows[0]).toMatchObject({ updatedBudget: 200, previous: null });
  });

  it('mede créditos linha a linha, sem esconder a redução dentro da ação', async () => {
    const data = await run('get_budget_credits', { organization: 'SESACRE' });
    expect(data.totals).toMatchObject({ increases: 200, reductions: -50, net: 150 });
  });

  it('devolve opções quando o filtro não existe e os anos quando não há QDD', async () => {
    expect(await run('query_execution', { organization: 'turismo' })).toMatchObject({
      error: expect.stringContaining('turismo'),
      options: expect.arrayContaining([expect.objectContaining({ code: '721' })]),
    });
    expect((await run('query_execution', { year: 2019 })).error).toContain('2026, 2025');
    expect((await run('query_execution', { groupBy: 'planeta' })).error).toContain('organization');
  });

  it('lê cada exercício uma vez, mesmo com consultas em paralelo', async () => {
    const execute = createBudgetToolExecutor({ user: { ...user }, defaultYear: 2025 });
    db.listActions.mockClear();
    await Promise.all([execute('query_execution', {}), execute('get_budget_credits', {}), execute('search_budget_actions', {})]);
    expect(db.listActions.mock.calls.length).toBeLessThanOrEqual(1);
  });
});

describe('demais bases', () => {
  it('soma no temático o valor das entregas aprovadas', async () => {
    const data = await run('get_thematic_summary', { theme: 'OSG' });
    expect(data.byTheme[0]).toMatchObject({ actions: 1, liquidated: 70, planned: 70 });
    expect(data.byAxis).toEqual([expect.objectContaining({ label: 'Saúde', liquidated: 70 })]);
  });

  it('filtra entregas por município sem gravar nada', async () => {
    expect((await run('query_deliveries', { municipality: 'xapuri' })).counts.total).toBe(1);
    expect((await run('query_deliveries', { municipality: 'Feijó' })).counts.total).toBe(0);
  });

  it('junta as linhas repetidas do portal antes de somar', async () => {
    const data = await run('search_procurements', { type: 'INEXIGIBILIDADE' });
    expect(data.totals.direct).toMatchObject({ inexigibilidades: 1, value: 90 });
    expect(data.records[0].suppliers).toEqual(['CLINICA BETA', 'CLINICA GAMA']);
  });

  it('mantém licitação e contrato em totais separados', async () => {
    const data = await run('search_procurements', { query: 'obra hospital' });
    expect(data.totals.contracts).toMatchObject({ count: 1, value: 500, active: 1 });
    expect(data.totals.biddings).toMatchObject({ count: 1, estimated: 600 });
  });

  it('abre o fornecedor pelo nome parcial', async () => {
    const data = await run('get_supplier_profile', { name: 'construtora alfa' });
    expect(data.supplier).toMatchObject({ name: 'CONSTRUTORA ALFA LTDA', contractValue: 500 });
  });

  it('não troca o ano da receita em silêncio', async () => {
    expect((await run('get_revenue', { year: 2026 })).error).toContain('Anos disponíveis: 2025');
    expect((await run('get_revenue', { category: 'ICMS' })).totals).toMatchObject({ gross: 100, net: 80 });
  });

  it('procura em todas as bases, e uma com falha não esconde as outras', async () => {
    const quiet = vi.spyOn(console, 'error').mockImplementation(() => {});
    const data = await run('search_all_data', { query: 'hospital' });
    expect(Object.keys(data.results).sort()).toEqual(['deliveries', 'execution', 'procurements']);
    expect(data.results.procurements.byType).toEqual({ CONTRATO: 1, LICITACAO: 1 });
    // `payrollSnapshot` não existe neste banco de teste: a base aparece como indisponível.
    expect(Object.keys(data.unavailable)).toEqual(['payroll']);
    quiet.mockRestore();
  });
});

describe('páginas e notas', () => {
  it('a segunda página continua a primeira, e passar do fim é avisado', async () => {
    const whole = await run('search_procurements', { limit: 10 });
    const first = await run('search_procurements', { limit: 2 });
    const second = await run('search_procurements', { limit: 2, page: 2 });
    expect(first.paging).toEqual({ page: 1, pageCount: 2, pageSize: 2 });
    expect([...first.records, ...second.records]).toEqual(whole.records);
    expect(whole.paging).toBeUndefined();
    expect((await run('search_procurements', { limit: 2, page: 3 })).error).toContain('página 2');
  });

  it('sem coleta, as consultas de notas avisam em vez de responder zero', async () => {
    for (const [name, args] of [
      ['query_expense_notes', {}],
      ['get_expense_note', { number: '1' }],
      ['query_creditors', {}],
      ['get_creditor_profile', { creditor: 'ALFA' }],
    ] as const) {
      expect((await run(name, args)).error).toContain('ainda não foram coletadas');
    }
  });

  it('entende o número da nota nas formas em que ele é escrito', () => {
    const id = { number: '7216070184', year: 2026 };
    // Só o id abre direto: o número sozinho também é de liquidações e pagamentos de outros empenhos.
    expect(parseNoteReference('2026-7216070184', null)).toEqual({ ...id, id: '2026-7216070184' });
    expect(parseNoteReference('2026-7216070184|7216079999', null)).toEqual({ ...id, id: '2026-7216070184' });
    expect(parseNoteReference('7216070184 / 2026', 2025)).toEqual(id);
    expect(parseNoteReference('nº 7216070184', 2026)).toEqual(id);
    expect(parseNoteReference('7216070184', null)).toEqual({ ...id, year: null });
    expect(parseNoteReference('sem número', null)).toBeNull();
  });

  it('não manda CPF para a IA, nem confunde com ele outro número', () => {
    expect(withoutCpf('FULANA DE TAL 52998224725')).toBe('FULANA DE TAL');
    expect(withoutCpf('PAGAMENTO A 529.982.247-25 REF. MAIO')).toBe('PAGAMENTO A [CPF omitido] REF. MAIO');
    expect(withoutCpf('PROCESSO 12345678901, NOTA 7216070184, CNPJ 04.090.759/0001-63')).toBe(
      'PROCESSO 12345678901, NOTA 7216070184, CNPJ 04.090.759/0001-63',
    );
  });

  it('as opções anunciadas são as que a consulta aceita', () => {
    expect([...NOTE_GROUPS].sort()).toEqual([...NOTE_DIMENSIONS].sort());
    expect([...BALANCES]).toEqual([...NOTE_BALANCES]);
  });

  it('mostra em português o que cada consulta de nota procura', () => {
    expect(describeQuery({ stage: 'pagamento', creditor: 'ENERGISA', dateFrom: '2026-03-01', groupBy: 'month', page: 2 })).toBe(
      'pagamentos · “ENERGISA” · desde 01/03/2026 · por mês · página 2',
    );
    expect(describeQuery({ number: '2026-7216070184' })).toBe('nota 2026-7216070184');
  });
});

describe('definições', () => {
  it('toda consulta anunciada ao modelo existe no executor', async () => {
    const quiet = vi.spyOn(console, 'error').mockImplementation(() => {});
    const done = async () => ({ data: {} });
    const reports = { create: done, read: done, edit: done, brief: () => null, finish: (reply: string) => ({ reply }) };
    const execute = createBudgetToolExecutor({ user, defaultYear: 2026, reports });
    for (const tool of BUDGET_ASSISTANT_TOOLS) {
      const result = await execute(tool.name, {}).catch(() => null);
      expect(result?.summary ?? '').not.toContain('Ferramenta desconhecida');
    }
    quiet.mockRestore();
  });

  it('recusa quem não é da SEPLAN', () => {
    expect(() =>
      createBudgetToolExecutor({ user: { ...user, role: 'ORCAMENTO_VISUALIZADOR' }, defaultYear: 2026 }),
    ).toThrow();
  });
});
