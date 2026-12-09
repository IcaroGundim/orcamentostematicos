import { describe, expect, it } from 'vitest';
import {
  EMPTY_PROCUREMENT_FILTERS,
  PROCUREMENT_UNMATCHED_KEY,
  addDaysIso,
  aggregateProcurementGroups,
  buildEntityMatcher,
  expiringContracts,
  filterProcurementRecords,
  mergeDuplicateProcurementRows,
  parseProcurementDate,
  procurementAdesaoShare,
  procurementDirectShare,
  procurementMonthlySeries,
  procurementSavings,
  procurementSituation,
  procurementStats,
  procurementSuccessRate,
  summarizeProcurementSuppliers,
  type ProcurementFilters,
  extractEmbeddedDataArray,
  normalizeRawTceRow,
  parseBrlMoney,
  parseTceHtml,
  summarizeProcurements,
  type ProcurementRecordDto,
} from './procurement';

const SAMPLE_ORGS = [
  { code: '446', name: 'SECRETARIA DE ESTADO DA CASA CIVIL' },
  { code: '447', name: 'CASA MILITAR' },
  { code: '714', name: 'SECRETARIA DE ESTADO DE ADMINISTRAÇÃO - SEAD' },
  { code: '715', name: 'SECRETARIA DE ESTADO DA FAZENDA - SEFAZ' },
  { code: '717', name: 'SECRETARIA DE ESTADO DA EDUCAÇÃO, CULTURA E ESPORTES - SEE' },
  { code: '721', name: 'SECRETARIA DE ESTADO DE SAÚDE - SESACRE' },
  { code: '744', name: 'SECRETARIA DE ESTADO DE HABITAÇÃO E URBANISMO - SEHURB' },
  { code: '753', name: 'SECRETARIA DE ESTADO DE AGRICULTURA - SEAGRI' },
  { code: '754', name: 'SECRETARIA DE ESTADO DE OBRAS PÚBLICAS - SEOP' },
  { code: '761', name: 'SECRETARIA DE ESTADO DE INDÚSTRIA, CIÊNCIA E TECNOLOGIA - SEICT' },
];

const SAMPLE_UNITS = [
  { organizationCode: '715', code: '510', name: 'BANCO DO ESTADO DO ACRE S.A. - BANACRE EM LIQUIDAÇÃO ORDINÁRIA', relocated: false },
  { organizationCode: '715', code: '501', name: 'COMPANHIA DE HABITAÇÃO DO ACRE - COHAB/ACRE', relocated: false },
  { organizationCode: '717', code: '303', name: 'FUNDAÇÃO DE CULTURA E COMUNICAÇÃO ELIAS MANSOUR - FEM', relocated: false },
  { organizationCode: '721', code: '302', name: 'FUNDAÇÃO HOSPITAL ESTADUAL DO ACRE- FUNDHACRE', relocated: false },
  { organizationCode: '744', code: '203', name: 'SERVIÇO DE ÁGUA E ESGOTO DO ESTADO DO ACRE - SANEACRE', relocated: false },
  { organizationCode: '754', code: '203', name: 'SERVIÇO DE ÁGUA E ESGOTO DO ESTADO DO ACRE - SANEACRE', relocated: true },
  { organizationCode: '753', code: '207', name: 'INSTITUTO DE DEFESA AGROPECUÁRIA FLORESTAL - IDAF', relocated: false },
  { organizationCode: '761', code: '506', name: 'AGÊNCIA DE NEGÓCIOS DO ACRE - ANAC', relocated: false },
];

describe('parseBrlMoney', () => {
  it('converts Brazilian formatted strings and plain numbers', () => {
    expect(parseBrlMoney('R$ 26.675.002,90')).toBeCloseTo(26675002.9);
    expect(parseBrlMoney('26675002,90')).toBeCloseTo(26675002.9);
    expect(parseBrlMoney('0,00')).toBe(0);
    expect(parseBrlMoney('—')).toBe(0);
    expect(parseBrlMoney(1234.5)).toBe(1234.5);
  });
});

describe('buildEntityMatcher', () => {
  const match = buildEntityMatcher(SAMPLE_ORGS, SAMPLE_UNITS);

  it('matches secretariats with hyphen/en-dash acronym to unit 001', () => {
    expect(match('SECRETARIA DE ESTADO DE SAÚDE - SESACRE')).toMatchObject({
      organizationCode: '721',
      unitCode: '001',
    });
    expect(match('SECRETARIA DE ESTADO DE ADMINISTRAÇÃO – SEAD')).toMatchObject({
      organizationCode: '714',
      unitCode: '001',
    });
  });

  it('matches secretariats without acronym via known name fragment', () => {
    expect(match('CASA MILITAR')).toMatchObject({ organizationCode: '447', unitCode: '001' });
    expect(match('SECRETARIA DE ESTADO DA CASA CIVIL')).toMatchObject({
      organizationCode: '446',
      unitCode: '001',
    });
  });

  it('matches autarquias, fundacoes and empresas publicas to their unitCode', () => {
    expect(match('FUNDAÇÃO HOSPITAL ESTADUAL DO ACRE - FUNDHACRE')).toMatchObject({
      organizationCode: '721',
      unitCode: '302',
    });
    expect(match('INSTITUTO DE DEFESA AGROPECUÁRIA E FLORESTAL DO ESTADO DO ACRE - IDAF')).toMatchObject({
      organizationCode: '753',
      unitCode: '207',
    });
    expect(match('COMPANHIA DE HABITAÇÃO DO ACRE - COHAB-AC')).toMatchObject({
      organizationCode: '715',
      unitCode: '501',
    });
    expect(match('AGÊNCIA DE NEGÓCIOS DO ESTADO DO ACRE S.A - ANAC')).toMatchObject({
      organizationCode: '761',
      unitCode: '506',
    });
    expect(match('BANCO DO ESTADO DO ACRE S.A - BANACRE')).toMatchObject({
      organizationCode: '715',
      unitCode: '510',
    });
  });

  it('prefers non-relocated unit when the same unit code exists in two organizations', () => {
    expect(match('SERVIÇO DE AGUA E ESGOTO DO ESTADO DO ACRE - SANEACRE')).toMatchObject({
      organizationCode: '744',
      unitCode: '203',
    });
  });

  it('returns null codes for unknown external entities', () => {
    expect(match('ENTIDADE DESCONHECIDA QUALQUER')).toMatchObject({
      organizationCode: null,
      unitCode: null,
      strategy: 'unmatched',
    });
  });
});

describe('extractEmbeddedDataArray & parseTceHtml', () => {
  it('extracts JSON array embedded in script tags and normalizes LICITACAO rows', () => {
    const html = `
      <html><body><script>
        const DADOS = [{"id_licitacao":33398,"numero":"99","entidade":"SECRETARIA DE ESTADO DE SAÚDE - SESACRE","modalidade":"Pregão Eletrônico","objeto":"Aquisição de medicamentos","data_abertura":"14/12/2026","fase":"ANDAMENTO","valor_estimado":"26675002,90","valor_adjudicado":"0,00","status":"Reabrir"}];
      </script></body></html>
    `;
    const raw = extractEmbeddedDataArray(html);
    expect(raw).toHaveLength(1);
    const rows = parseTceHtml('LICITACAO', 2026, html);
    expect(rows[0]).toMatchObject({
      year: 2026,
      type: 'LICITACAO',
      externalId: '33398',
      number: '99',
      entityName: 'SECRETARIA DE ESTADO DE SAÚDE - SESACRE',
      estimatedValue: 26675002.9,
      adjudicatedValue: 0,
      phase: 'ANDAMENTO',
    });
    expect(rows[0].detailUrl).toContain('id_licitacao=33398');
  });

  it('omits personal civil servant names (Fiscal) on FISCAL_CONTRATO rows (R9)', () => {
    const row = normalizeRawTceRow('FISCAL_CONTRATO', 2026, {
      id_contrato: 123135,
      fiscal: 'FULANO DE TAL',
      funcao: 'Fiscal Suplente',
      sit_designacao: 'Vigente',
      entidade: 'SECRETARIA DE ESTADO DE EDUCAÇÃO E CULTURA - SEE',
      objeto: 'Fornecimento de água',
      sit_contrato: 'Vigente',
    });
    expect(JSON.stringify(row)).not.toContain('FULANO DE TAL');
    expect(row.modality).toBe('Fiscal Suplente');
    expect(row.detailUrl).toContain('contrato_govacre.php');
    expect(row.detailUrl).toContain('id_contrato=123135');
  });
});

describe('summarizeProcurements', () => {
  it('aggregates counts, values, and linkage coverage accurately', () => {
    const records: ProcurementRecordDto[] = [
      {
        id: '1',
        year: 2026,
        type: 'LICITACAO',
        externalId: '10',
        number: '1',
        processNumber: null,
        entityName: 'SESACRE',
        organizationCode: '721',
        unitCode: '001',
        modality: 'Pregão Eletrônico',
        object: 'Medicamentos',
        supplier: null,
        phase: 'ANDAMENTO',
        status: null,
        estimatedValue: 1000,
        adjudicatedValue: 800,
        startDate: '01/02/2026',
        endDate: null,
        detailUrl: null,
      },
      {
        id: '2',
        year: 2026,
        type: 'CONTRATO',
        externalId: '20',
        number: '2',
        processNumber: null,
        entityName: 'FUNDHACRE',
        organizationCode: '721',
        unitCode: '302',
        modality: 'Pregão Eletrônico',
        object: 'Insumos',
        supplier: 'EMPRESA X',
        phase: 'Vigente',
        status: null,
        estimatedValue: 500,
        adjudicatedValue: 0,
        startDate: '05/02/2026',
        endDate: '31/12/2026',
        detailUrl: null,
      },
    ];
    const summary = summarizeProcurements(
      2026,
      records,
      new Map([['721', 'SECRETARIA DE ESTADO DE SAÚDE - SESACRE']]),
      new Map([['721/302', 'FUNDAÇÃO HOSPITAL ESTADUAL DO ACRE - FUNDHACRE']]),
      '2026-12-09T15:00:00.000Z',
    );
    expect(summary.totalCount).toBe(2);
    expect(summary.matchedCount).toBe(2);
    expect(summary.unmatchedCount).toBe(0);
    expect(summary.byOrganization).toHaveLength(1);
    expect(summary.byOrganization[0].estimatedTotal).toBe(1500);
    expect(summary.byOrganization[0].units).toHaveLength(2);
  });
});

describe('indicadores da aba Licitações', () => {
  const TODAY = '2026-12-09';
  const base: ProcurementRecordDto = {
    id: 'x',
    year: 2026,
    type: 'LICITACAO',
    externalId: null,
    number: '1',
    processNumber: null,
    entityName: 'SESACRE',
    organizationCode: '721',
    unitCode: '001',
    modality: 'Pregão Eletrônico',
    object: 'Medicamentos',
    supplier: null,
    phase: null,
    status: null,
    estimatedValue: 0,
    adjudicatedValue: 0,
    startDate: null,
    endDate: null,
    detailUrl: null,
  };
  const rec = (over: Partial<ProcurementRecordDto>): ProcurementRecordDto => ({ ...base, ...over });

  const records: ProcurementRecordDto[] = [
    rec({ id: 'l1', phase: 'CONCLUIDO', status: 'HOMOLOGADA', estimatedValue: 100, adjudicatedValue: 80, startDate: '10/02/2026' }),
    // adjudicado discrepante (erro de digitação no portal): fora da economia
    rec({ id: 'l2', phase: 'CONCLUIDO', status: 'HOMOLOGADA', estimatedValue: 100, adjudicatedValue: 100_000, startDate: '15/02/2026' }),
    rec({ id: 'l3', phase: 'ABERTO', status: 'FRACASSADA', estimatedValue: 50, startDate: '01/03/2026' }),
    rec({ id: 'l4', phase: 'ABERTO', status: 'REVOGADA', estimatedValue: 50, startDate: '01/04/2026' }),
    rec({ id: 'l5', phase: 'ABERTO', status: null, estimatedValue: 200, startDate: '20/11/2026', organizationCode: '714' }),
    rec({ id: 'c1', type: 'CONTRATO', supplier: 'Empresa A Ltda', estimatedValue: 300, startDate: '05/01/2026', endDate: '31/12/2026' }),
    rec({ id: 'c2', type: 'CONTRATO', supplier: 'EMPRESA A LTDA', estimatedValue: 200, startDate: '05/01/2026', endDate: '30/06/2027', organizationCode: '714' }),
    rec({ id: 'c3', type: 'CONTRATO', supplier: 'Empresa B', estimatedValue: 100, startDate: '05/12/2025', endDate: '01/06/2026' }),
    rec({ id: 'd1', type: 'DISPENSA', supplier: 'Empresa B', estimatedValue: 40, startDate: '03/05/2026' }),
    rec({ id: 'i1', type: 'INEXIGIBILIDADE', supplier: 'Empresa C', estimatedValue: 60, startDate: null }),
    rec({ id: 'a1', type: 'ADESAO', estimatedValue: 100, startDate: '03/05/2026', endDate: '03/06/2026' }),
    rec({ id: 'f1', type: 'FISCAL_CONTRATO', phase: 'Vigente', status: 'Vigente' }),
  ];

  it('parses dates and adds days', () => {
    expect(parseProcurementDate('07/10/2026')).toBe('2026-10-07');
    expect(parseProcurementDate('7/1/2026 09:00')).toBe('2026-01-07');
    expect(parseProcurementDate('2026-03-01T00:00')).toBe('2026-03-01');
    expect(parseProcurementDate('31/13/2026')).toBeNull();
    expect(parseProcurementDate(null)).toBeNull();
    expect(addDaysIso('2026-12-09', 90)).toBe('2027-03-09');
  });

  it('classifies situation by type', () => {
    expect(procurementSituation(records[0], TODAY)).toBe('HOMOLOGADA');
    expect(procurementSituation(records[2], TODAY)).toBe('FRACASSADA_DESERTA');
    expect(procurementSituation(records[3], TODAY)).toBe('REVOGADA_ANULADA');
    expect(procurementSituation(records[4], TODAY)).toBe('EM_ANDAMENTO');
    expect(procurementSituation(rec({ phase: 'CONCLUIDO' }), TODAY)).toBe('HOMOLOGADA');
    expect(procurementSituation(records[5], TODAY)).toBe('VIGENTE');
    expect(procurementSituation(records[7], TODAY)).toBe('ENCERRADO');
    expect(procurementSituation(rec({ type: 'CONTRATO' }), TODAY)).toBe('SEM_VIGENCIA');
    expect(procurementSituation(records[8], TODAY)).toBeNull();
    expect(procurementSituation(records[11], TODAY)).toBe('VIGENTE');
  });

  it('computes success rate, savings, contracts and direct share', () => {
    const stats = procurementStats(records, TODAY);
    expect(stats.count).toBe(records.length);
    expect(stats.licitacao).toMatchObject({ count: 5, value: 500, homologated: 2, failed: 1, cancelled: 1, inProgress: 1 });
    expect(procurementSuccessRate(stats)).toBeCloseTo(50);
    expect(stats.licitacao.savingsSample).toBe(1);
    expect(stats.licitacao.savingsExcluded).toBe(1);
    expect(procurementSavings(stats)).toEqual({ value: 20, rate: 20 });
    expect(stats.contratos).toMatchObject({ count: 3, value: 600, active: 2, activeValue: 500, expiring: 1, expiringValue: 300 });
    expect(stats.direct).toMatchObject({ count: 2, value: 100, dispensaCount: 1, inexigibilidadeCount: 1 });
    // direta = (40 dispensa + 60 inexig.) ÷ (500 licitado + 100 adesão + 100 direta);
    // a adesão (carona) fica fora do numerador
    expect(procurementDirectShare(stats)).toBeCloseTo((100 / 700) * 100);
    expect(procurementAdesaoShare(stats)).toBeCloseTo((100 / 700) * 100);
    expect(stats.fiscais).toEqual({ count: 1, active: 1 });
  });

  it('groups by organization and keeps totals closed', () => {
    const groups = aggregateProcurementGroups(records, (r) => r.organizationCode ?? '', TODAY);
    expect([...groups.keys()].sort()).toEqual(['714', '721']);
    const total = [...groups.values()].reduce((acc, g) => acc + g.count, 0);
    expect(total).toBe(records.length);
    expect(groups.get('714')?.licitacao.value).toBe(200);
    expect(groups.get('714')?.contratos.value).toBe(200);
  });

  it('ranks suppliers ignoring accents and case', () => {
    const { suppliers, totalValue } = summarizeProcurementSuppliers(records);
    expect(suppliers[0]).toMatchObject({ supplier: 'Empresa A Ltda', count: 2, value: 500, organizationCount: 2 });
    expect(suppliers[1]).toMatchObject({ supplier: 'Empresa B', count: 2, value: 140 });
    expect(totalValue).toBe(700);
  });

  it('builds monthly series with an outside bucket that closes the total', () => {
    const { months, outside } = procurementMonthlySeries(records, 2026);
    expect(months[1].byGroup.licitacao).toEqual({ count: 2, value: 200 });
    expect(months[4].byGroup.direta).toEqual({ count: 1, value: 40 });
    expect(months[4].byGroup.adesao).toEqual({ count: 1, value: 100 });
    expect(months[0].byGroup.contrato).toEqual({ count: 2, value: 500 });
    // c3 começou em 2025 e i1 não tem data
    expect(outside).toEqual({ count: 2, value: 160 });
    const inside = months.reduce((acc, m) => acc + m.count, 0);
    expect(inside + outside.count).toBe(records.filter((r) => r.type !== 'FISCAL_CONTRATO').length);
  });

  it('lists contracts expiring in the window', () => {
    expect(expiringContracts(records, TODAY).map((r) => r.id)).toEqual(['c1']);
  });

  it('filters by organization, situation, period, value range and search', () => {
    const f = (over: Partial<ProcurementFilters>, omit: (keyof ProcurementFilters)[] = []) =>
      filterProcurementRecords(records, { ...EMPTY_PROCUREMENT_FILTERS, ...over }, 2026, TODAY, omit).map((r) => r.id);
    expect(f({ organization: '714' })).toEqual(['l5', 'c2']);
    expect(f({ situation: 'HOMOLOGADA' })).toEqual(['l1', 'l2']);
    expect(f({ period: 'Q1' })).toEqual(['l1', 'l2', 'l3', 'c1', 'c2']);
    expect(f({ period: 'M5' })).toEqual(['d1', 'a1']);
    // sem valor (fiscal) não cai em faixa nenhuma
    expect(f({ valueRange: 'ATE_50K' })).not.toContain('f1');
    expect(f({ valueRange: 'ATE_50K' })).toHaveLength(records.length - 1);
    expect(f({ valueRange: 'ACIMA_10M' })).toEqual([]);
    expect(f({ search: 'empresa b' })).toEqual(['c3', 'd1']);
    expect(f({ type: 'CONTRATO', organization: '714' }, ['organization'])).toEqual(['c1', 'c2', 'c3']);
    expect(f({ organization: PROCUREMENT_UNMATCHED_KEY })).toEqual([]);
  });

  it('merges rows the portal repeats per supplier and splits supplier value', () => {
    const dup = [
      rec({ id: 'x1', type: 'INEXIGIBILIDADE', externalId: '4953', supplier: 'Inovadora', estimatedValue: 100 }),
      rec({ id: 'x2', type: 'INEXIGIBILIDADE', externalId: '4953', supplier: 'INOVADORA', estimatedValue: 100 }),
      rec({ id: 'x3', type: 'INEXIGIBILIDADE', externalId: '4953', supplier: 'Inovadora', estimatedValue: 100 }),
      rec({ id: 'a1', type: 'ADESAO', externalId: '28350', supplier: 'ACC', estimatedValue: 90 }),
      rec({ id: 'a2', type: 'ADESAO', externalId: '28350', supplier: 'Lettel', estimatedValue: 90 }),
      rec({ id: 'a3', type: 'ADESAO', externalId: '28350', supplier: 'Mais Um', estimatedValue: 90 }),
      // mesmo id em outro tipo não se junta
      rec({ id: 'c1', type: 'CONTRATO', externalId: '4953', supplier: 'Outra', estimatedValue: 10 }),
      // fiscais: titular e suplente ficam; a linha idêntica sai
      rec({ id: 'f1', type: 'FISCAL_CONTRATO', externalId: '9', modality: 'Fiscal' }),
      rec({ id: 'f2', type: 'FISCAL_CONTRATO', externalId: '9', modality: 'Fiscal Suplente' }),
      rec({ id: 'f3', type: 'FISCAL_CONTRATO', externalId: '9', modality: 'Fiscal' }),
      // sem id: fica
      rec({ id: 'n1', type: 'DISPENSA', externalId: null, supplier: 'Sem Id', estimatedValue: 5 }),
      rec({ id: 'n2', type: 'DISPENSA', externalId: null, supplier: 'Sem Id', estimatedValue: 5 }),
    ];
    const merged = mergeDuplicateProcurementRows(dup);
    expect(merged.map((r) => r.id)).toEqual(['x1', 'a1', 'c1', 'f1', 'f2', 'n1', 'n2']);
    expect(merged[0].suppliers).toEqual(['Inovadora']);
    expect(merged[1].suppliers).toEqual(['ACC', 'Lettel', 'Mais Um']);
    const stats = procurementStats(merged, TODAY);
    expect(stats.direct.value).toBe(100 + 10);
    expect(stats.adesao.value).toBe(90);
    expect(stats.fiscais.count).toBe(2);
    const { suppliers, totalValue } = summarizeProcurementSuppliers(merged);
    expect(totalValue).toBe(100 + 90 + 10 + 10);
    expect(suppliers.find((s) => s.supplier === 'Lettel')).toMatchObject({ count: 1, value: 30 });
    expect(suppliers.reduce((acc, s) => acc + s.value, 0)).toBeCloseTo(totalValue);
    expect(filterProcurementRecords(merged, { ...EMPTY_PROCUREMENT_FILTERS, search: 'lettel' }, 2026, TODAY).map((r) => r.id)).toEqual(['a1']);
  });
});
