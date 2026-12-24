import { describe, expect, it } from 'vitest';
import {
  PERSON_KEY,
  creditorConcentration,
  creditorGroupOf,
  creditorLabel,
  foldCreditors,
  foldTrends,
  formatDocument,
  formatNatureCode,
  isDetailPending,
  isPublicBody,
  matchContractSuppliers,
  normalizeNoteText,
  normalizePortalNote,
  parsePortalMoney,
  parsePortalOrganization,
  portalNoteId,
  queryCreditors,
  totalsMatch,
  type CreditorSlice,
  type PortalExpenseRow,
} from './expense-notes';
import { normalizeEntityText } from './procurement';

const raw = (partial: Partial<PortalExpenseRow> = {}): PortalExpenseRow => ({
  numeroempenho: '7171230001',
  anoempenho: '2026',
  dataempenho: '05/03/2026',
  motivoempenho: 'Despesas Diversas',
  cpfcnpjcredor: '04065033000170',
  classecredor: 'PRESTADOR DE SERVIÇO',
  razaosocial: 'ENERGISA  ACRE',
  unidade: '607',
  despesaorcamentaria: '3390390000',
  fonterecurso: '15000100',
  funcao: '10',
  subfuncao: '122',
  historico: 'ENERGIA DE  FEVEREIRO',
  completo: '721 - FUNDO ESTADUAL DE SAÚDE - FUNDES',
  valorempenhado: '100.00',
  totalanulado: '10.00',
  totalcomplemento: '5.00',
  totalempenho: '95.00',
  totalliquidacao: '95.00',
  totalpago: '40.00',
  ...partial,
});

const slice = (partial: Partial<CreditorSlice>): CreditorSlice => ({
  creditorKey: '04065033',
  creditorName: 'ENERGISA ACRE',
  creditorGroup: 'FORNECEDORES',
  organizationCode: '717',
  elementCode: '39',
  priorPayable: 0,
  noteCount: 1,
  firstYear: 2026,
  lastYear: 2026,
  committed: 0,
  liquidated: 0,
  paid: 0,
  ...partial,
});

describe('leitura do portal', () => {
  it('normaliza o empenho, com o código do órgão e o nome da unidade', () => {
    expect(normalizePortalNote(raw(), { includePersons: false })).toMatchObject({
      id: '2026-7171230001',
      issuedAt: '2026-03-05',
      organizationCode: '721',
      unitCode: '607',
      unitName: 'FUNDO ESTADUAL DE SAÚDE - FUNDES',
      creditorKey: '04065033',
      creditorName: 'ENERGISA ACRE',
      creditorGroup: 'FORNECEDORES',
      history: 'ENERGIA DE FEVEREIRO',
      committed: 95,
      paid: 40,
    });
  });

  it('não guarda nome, documento nem histórico de pessoa física, só os valores', () => {
    const person = raw({ cpfcnpjcredor: '***.123.456-**', razaosocial: 'FULANA DE TAL', classecredor: 'AJUDA DE CUSTO' });
    const note = normalizePortalNote(person, { includePersons: false });
    expect(note).toMatchObject({ creditorKey: PERSON_KEY, creditorName: null, creditorDocument: null, history: null, committed: 95 });
    expect(JSON.stringify(note)).not.toMatch(/FULANA|123\.456/);
    expect(normalizePortalNote(person, { includePersons: true })).toMatchObject({ creditorName: 'FULANA DE TAL' });
  });

  it('mostra quem recebeu diária, sem CPF nem histórico, e separa homônimos', () => {
    const daily = (cpfcnpjcredor: string, razaosocial: string | null = 'Fulana  d\'Ávila') =>
      normalizePortalNote(raw({ cpfcnpjcredor, razaosocial, classecredor: 'DIÁRIAS' }), { includePersons: false });
    expect(daily('***.123.456-**')).toMatchObject({
      creditorKey: 'PF-123456-FULANA-D-AVILA', creditorName: "Fulana d'Ávila", creditorDocument: null, history: null, creditorGroup: 'DIARIAS',
    });
    expect(daily('***.654.321-**').creditorKey).not.toBe(daily('***.123.456-**').creditorKey);
    expect(daily('***.123.456-**', null)).toMatchObject({ creditorKey: PERSON_KEY, creditorName: null });
  });

  it('esconde o servidor que aparece no CNPJ do Estado no suprimento de fundos', () => {
    const note = normalizePortalNote(
      raw({ cpfcnpjcredor: '04034484000140', razaosocial: 'FULANA DE TAL - SF', classecredor: 'SUPRIMENTO DE FUNDOS' }),
      { includePersons: false },
    );
    expect(note).toMatchObject({ creditorKey: '04034484', creditorName: null, history: null, creditorGroup: 'DIARIAS' });
  });

  it('falha alto em valor, data ou órgão ilegível', () => {
    expect(() => parsePortalMoney('1.234,50')).toThrow();
    expect(parsePortalMoney(null)).toBe(0);
    expect(() => normalizePortalNote(raw({ dataempenho: '2026-03-05' }), { includePersons: false })).toThrow();
    expect(() => parsePortalOrganization('SEM CÓDIGO')).toThrow();
  });

  it('formata códigos', () => {
    expect(portalNoteId({ year: 2026, number: '7171230001' })).toBe('71712300012026');
    expect(formatNatureCode('3390390000')).toBe('3.3.90.39.00.00');
    expect(formatDocument('04065033000170')).toBe('04.065.033/0001-70');
    expect(normalizeNoteText(' Ação   à Vista ')).toBe('ACAO A VISTA');
  });

  it('agrupa a classe do credor, e a desconhecida cai em Outros', () => {
    expect(creditorGroupOf('Fornecedor')).toBe('FORNECEDORES');
    expect(creditorGroupOf('FOLHA DE PAGAMENTO')).toBe('PESSOAL');
    expect(creditorGroupOf('CLASSE NOVA')).toBe('OUTROS');
    expect(creditorGroupOf(null)).toBe('OUTROS');
  });
});

describe('conferência', () => {
  it('aceita só diferença de centavo contra o total do portal', () => {
    const portal = { committed: 100, liquidated: 90, paid: 80 };
    expect(totalsMatch({ ...portal }, portal)).toBe(true);
    expect(totalsMatch({ ...portal, paid: 79.9 }, portal)).toBe(false);
  });

  it('sabe quando as notas de um empenho ainda precisam ser lidas', () => {
    expect(isDetailPending(0, null)).toBe(false);
    expect(isDetailPending(10, null)).toBe(true);
    expect(isDetailPending(10, 10)).toBe(false);
    expect(isDetailPending(15, 10)).toBe(true);
  });
});

describe('credores', () => {
  const list = foldCreditors([
    slice({ committed: 100, liquidated: 80, paid: 50, noteCount: 2 }),
    slice({ committed: 300, liquidated: 300, paid: 300, organizationCode: '721', firstYear: 2024, lastYear: 2025 }),
    slice({ creditorName: 'FOLHA', creditorGroup: 'PESSOAL', committed: 900, paid: 0 }),
    slice({ creditorKey: PERSON_KEY, creditorName: null, creditorGroup: 'DIARIAS', committed: 10, liquidated: 10, paid: 10 }),
  ]);
  const energisa = list.find((item) => item.key === '04065033')!;

  it('soma por raiz de CNPJ e prefere o nome usado como fornecedor', () => {
    expect(energisa).toMatchObject({
      name: 'ENERGISA ACRE', noteCount: 4, committed: 1300, payable: 30, organizationCount: 2, topOrganizationCode: '717', firstYear: 2024, lastYear: 2026,
    });
    expect(creditorLabel(list.find((item) => item.key === PERSON_KEY)!)).toMatch(/pessoas físicas/);
  });

  it('busca por nome sem acento e por CNPJ inteiro ou parcial', () => {
    const find = (search: string) => queryCreditors(list, { search, sort: 'paid', page: 1, pageSize: 10 }).rows.map((row) => row.key);
    expect(find('acre energisa')).toEqual(['04065033']);
    expect(find('04.065.033/0001-70')).toEqual(['04065033']);
    expect(find('04065')).toEqual(['04065033']);
    expect(find('fisicas')).toEqual([PERSON_KEY]);
    expect(find('nada')).toEqual([]);
  });

  it('limita a página ao que existe', () => {
    expect(queryCreditors(list, { search: '', sort: 'name', page: 99, pageSize: 1 })).toMatchObject({ page: 2, pageCount: 2, matched: 2 });
    expect(queryCreditors([], { search: '', sort: 'paid', page: 0, pageSize: 1 })).toMatchObject({ page: 1, pageCount: 1 });
  });

  it('separa o a pagar do ano de referência do saldo de empenhos anteriores', () => {
    const [item] = foldCreditors([
      slice({ committed: 100, liquidated: 100, paid: 70 }),
      slice({ committed: 50, liquidated: 50, paid: 10, priorPayable: 40, firstYear: 2024 }),
    ]);
    expect(item).toMatchObject({ payable: 30, priorPayable: 40 });
    expect(queryCreditors([item!], { search: '', sort: 'priorPayable', page: 1, pageSize: 1 }).totals).toMatchObject({ payable: 30, priorPayable: 40 });
  });

  it('diz o que o credor mais fornece, sem contar exercícios anteriores', () => {
    const rows = [slice({ committed: 60, elementCode: '30' }), slice({ committed: 140, elementCode: '92' })];
    expect(foldCreditors(rows)[0]).toMatchObject({ topElementCode: '30', topElementShare: 30, elementCount: 2 });
    expect(foldCreditors([rows[1]!])[0]).toMatchObject({ topElementCode: '92', topElementShare: 100 });
  });

  it('reconhece ente público sem confundir com empresa de nome parecido', () => {
    const named = (name: string, key = '99999999') => isPublicBody({ key, name });
    expect(named('FUNDACAO HOSPITAL ESTADUAL DO ACRE-FUNDH', '63602940')).toBe(true);
    expect(named('PREFEITURA MUN DE RIO BRANCO')).toBe(true);
    expect(named('TRIBUNAL REGIONAL DO TRABALHO 14ª REGIAO')).toBe(true);
    for (const company of ['ENERGISA ACRE', 'FUNDACAO GETULIO VARGAS', 'ESTACAO VIP LTDA', 'EMPRESA BRAS DE CORREIOS', 'UNIAO FARMA LTDA']) {
      expect(named(company)).toBe(false);
    }
  });

  it('compara o mesmo período dos dois anos e ordena por aumento e queda', () => {
    const at = (creditorKey: string, year: number, committed: number, untilCutoff = committed) => ({ creditorKey, year, committed, untilCutoff });
    const trends = foldTrends(
      [at('A', 2024, 5), at('A', 2025, 100, 40), at('A', 2026, 60), at('B', 2025, 90), at('B', 2026, 10), at('C', 2026, 30)],
      [2024, 2025, 2026],
      2026,
    );
    // Contra 2025 inteiro (100), A pareceria cair; até o corte (40), subiu.
    expect(trends.get('A')).toEqual({ yearly: [5, 100, 60], current: 60, previous: 40 });
    const list = ['A', 'B', 'C'].map((key) => ({ ...foldCreditors([slice({ creditorKey: key, creditorName: key })])[0]!, ...trends.get(key)! }));
    const order = (sort: 'growth' | 'drop') => queryCreditors(list, { search: '', sort, page: 1, pageSize: 9 }).rows.map((row) => row.key);
    expect(order('growth')).toEqual(['C', 'A', 'B']);
    expect(order('drop')).toEqual(['B', 'A', 'C']);
  });

  it('mede a concentração pelo pago', () => {
    expect(creditorConcentration(list, 1)).toBeCloseTo((350 / 360) * 100);
    expect(creditorConcentration([])).toBeNull();
  });
});

describe('ligação com os contratos do TCE-AC', () => {
  const cut = 'NORTE CENTRO DE DISTRIBUICAO DE MERCADOR';
  it('liga pelo nome igual e pelo nome cortado sem ambiguidade', () => {
    expect(cut).toHaveLength(40);
    const one = [{ key: `${cut}IAS EM GERAL` }, { key: 'OUTRA' }];
    expect(matchContractSuppliers(['Outra'], one, normalizeNoteText)).toEqual([{ key: 'OUTRA' }]);
    expect(matchContractSuppliers([cut], one, normalizeNoteText)).toEqual([one[0]]);
    expect(matchContractSuppliers([cut], [...one, { key: `${cut}IAS LTDA` }], normalizeNoteText)).toEqual([]);
    expect(matchContractSuppliers(['OUT'], one, normalizeNoteText)).toEqual([]);
  });

  it('ignora forma jurídica e pontuação, mas não junta nomes de uma palavra só', () => {
    const link = (name: string, ...keys: string[]) =>
      matchContractSuppliers([name], keys.map((key) => ({ key })), normalizeEntityText).map((item) => item.key);
    expect(link('ORTIZ TAXI AEREO LTDA', 'ORTIZ TAXI AEREO LTDA - ME', 'ORTIZ FERREIRA LTDA')).toEqual(['ORTIZ TAXI AEREO LTDA - ME']);
    expect(link('REAL JG FACILITIES S/A', 'REAL JG FACILITIES LTDA')).toHaveLength(1);
    expect(link('TEC NEWS LTDA', 'TEC NEWS EIRELI', 'TEC NEWS LTDA')).toHaveLength(2);
    expect(link('PAS - PROJETOS, ASSESSORIA E SISTEMAS LT', 'PAS - PROJETOS ASSESSORIA E SISTEMAS LTDA')).toHaveLength(1);
    expect(link('MASTER LTDA', 'MASTER ME')).toEqual([]);
    expect(link('MASTER LTDA', 'MASTER LTDA')).toHaveLength(1);
  });
});
