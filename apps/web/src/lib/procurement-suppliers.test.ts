import { describe, expect, it } from 'vitest';
import { mergeDuplicateProcurementRows, nearestCatalogYear, type ProcurementRecordDto } from './procurement';
import {
  SUPPLIER_UNMATCHED_ORG,
  aggregateSuppliers,
  filterSupplierScope,
  procurementStableKey,
  supplierConcentration,
  supplierContractsByYear,
  supplierExpirySchedule,
  supplierOrganizations,
  supplierProfile,
  querySuppliers,
  supplierKey,
  supplierRecords,
  supplierTotals,
} from './procurement-suppliers';

const TODAY = '2026-12-11';

let seq = 0;
function rec(partial: Partial<ProcurementRecordDto>): ProcurementRecordDto {
  seq += 1;
  return {
    id: `r${seq}`,
    year: 2026,
    type: 'CONTRATO',
    externalId: `x${seq}`,
    number: String(seq).padStart(3, '0'),
    processNumber: null,
    entityName: 'SECRETARIA DE ESTADO DE SAÚDE - SESACRE',
    organizationCode: '721',
    unitCode: '001',
    modality: null,
    object: 'Objeto',
    supplier: 'EMPRESA A LTDA',
    phase: null,
    status: null,
    estimatedValue: 100,
    adjudicatedValue: 0,
    startDate: '01/01/2026',
    endDate: '31/12/2026',
    detailUrl: null,
    ...partial,
  };
}

describe('nearestCatalogYear', () => {
  it('usa o próprio ano quando há catálogo', () => {
    expect(nearestCatalogYear(2025, [2024, 2025, 2026])).toBe(2025);
  });
  it('anos antigos caem no catálogo mais antigo disponível', () => {
    expect(nearestCatalogYear(2021, [2024, 2025, 2026])).toBe(2024);
  });
  it('no empate prefere o mais recente', () => {
    expect(nearestCatalogYear(2025, [2024, 2026])).toBe(2026);
  });
  it('sem catálogo devolve null', () => {
    expect(nearestCatalogYear(2022, [])).toBeNull();
  });
});

describe('supplierKey e procurementStableKey', () => {
  it('ignora acento, pontuação e caixa', () => {
    expect(supplierKey('Comércio São João Ltda.')).toBe(supplierKey('COMERCIO SAO JOAO LTDA'));
  });
  it('a chave do contrato usa o id do portal, não o do banco', () => {
    expect(procurementStableKey(rec({ type: 'CONTRATO', year: 2023, externalId: '99' }))).toBe('CONTRATO|2023|99');
  });
});

describe('aggregateSuppliers', () => {
  it('soma contratos de todos os anos e separa os vigentes', () => {
    const list = aggregateSuppliers(
      [
        rec({ year: 2022, estimatedValue: 50, endDate: '31/12/2022' }),
        rec({ year: 2025, estimatedValue: 200, endDate: '30/06/2027' }),
        rec({ year: 2026, estimatedValue: 100, endDate: '11/12/2026', supplier: 'Empresa A Ltda.' }),
      ],
      TODAY,
    );
    expect(list).toHaveLength(1);
    const [a] = list;
    expect(a.contractCount).toBe(3);
    expect(a.contractValue).toBe(350);
    // Vence hoje ainda conta como vigente.
    expect(a.activeContractCount).toBe(2);
    expect(a.activeContractValue).toBe(300);
    expect(a.firstYear).toBe(2022);
    expect(a.lastYear).toBe(2026);
    expect(a.lastContractEnd).toBe('2027-06-30');
    // Grafia exibida é a do registro mais recente.
    expect(a.name).toBe('Empresa A Ltda.');
  });

  it('conta dispensa, inexigibilidade, adesão e equivalente à parte; ignora licitação e fiscais', () => {
    const [a] = aggregateSuppliers(
      [
        rec({ estimatedValue: 100 }),
        rec({ type: 'DISPENSA', estimatedValue: 10 }),
        rec({ type: 'INEXIGIBILIDADE', estimatedValue: 20 }),
        rec({ type: 'LICITACAO', estimatedValue: 999 }),
        rec({ type: 'FISCAL_CONTRATO', estimatedValue: 0 }),
      ],
      TODAY,
    );
    expect(a.contractValue).toBe(100);
    expect(a.otherCount).toBe(2);
    expect(a.otherValue).toBe(30);
    expect(a.otherByType.DISPENSA).toEqual({ count: 1, value: 10 });
  });

  it('rateia o processo com vários fornecedores e o total fecha com a soma dos processos', () => {
    const merged = mergeDuplicateProcurementRows([
      rec({ type: 'ADESAO', externalId: 'ata', supplier: 'A', estimatedValue: 90 }),
      rec({ type: 'ADESAO', externalId: 'ata', supplier: 'B', estimatedValue: 90 }),
      rec({ type: 'ADESAO', externalId: 'ata', supplier: 'C', estimatedValue: 90 }),
      rec({ type: 'ADESAO', externalId: 'ata', supplier: 'C', estimatedValue: 90 }),
    ]);
    const list = aggregateSuppliers(merged, TODAY);
    expect(list).toHaveLength(3);
    expect(list.every((s) => s.otherValue === 30)).toBe(true);
    expect(supplierTotals(list).otherValue).toBe(90);
  });

  it('conta órgãos distintos, inclusive entidades sem vínculo', () => {
    const [a] = aggregateSuppliers(
      [
        rec({ organizationCode: '721' }),
        rec({ organizationCode: '721' }),
        rec({ organizationCode: '717' }),
        rec({ organizationCode: null, entityName: 'IGESAC' }),
      ],
      TODAY,
    );
    expect(a.organizationCount).toBe(3);
  });
});

describe('querySuppliers', () => {
  const list = aggregateSuppliers(
    [
      rec({ supplier: 'ALFA', estimatedValue: 10 }),
      rec({ supplier: 'BETA', estimatedValue: 300 }),
      rec({ supplier: 'GAMA', estimatedValue: 50 }),
      rec({ type: 'DISPENSA', supplier: 'DELTA SÓ DISPENSA', estimatedValue: 5 }),
    ],
    TODAY,
  );

  it('só com contrato por padrão, ordenado pelo valor contratado', () => {
    const r = querySuppliers(list, { search: '', sort: 'contractValue', onlyWithContracts: true, page: 1, pageSize: 50 });
    expect(r.rows.map((s) => s.name)).toEqual(['BETA', 'GAMA', 'ALFA']);
    expect(r.totals.suppliers).toBe(3);
  });

  it('inclui quem só tem outras contratações quando pedido', () => {
    const r = querySuppliers(list, { search: '', sort: 'name', onlyWithContracts: false, page: 1, pageSize: 50 });
    expect(r.matched).toBe(4);
  });

  it('busca sem acento e pagina com os totais do recorte inteiro', () => {
    const r = querySuppliers(list, { search: 'só dispensa', sort: 'name', onlyWithContracts: false, page: 1, pageSize: 50 });
    expect(r.rows.map((s) => s.name)).toEqual(['DELTA SÓ DISPENSA']);
    const paged = querySuppliers(list, { search: '', sort: 'contractValue', onlyWithContracts: true, page: 9, pageSize: 2 });
    expect(paged.page).toBe(2);
    expect(paged.pageCount).toBe(2);
    expect(paged.rows.map((s) => s.name)).toEqual(['ALFA']);
    expect(paged.totals.contractValue).toBe(360);
  });
});

describe('supplierRecords', () => {
  it('traz contratos primeiro, do início mais recente ao mais antigo', () => {
    const records = [
      rec({ type: 'DISPENSA', supplier: 'ALFA', startDate: '01/12/2026' }),
      rec({ supplier: 'ALFA', startDate: '01/02/2024', year: 2024 }),
      rec({ supplier: 'ALFA', startDate: '01/03/2026' }),
      rec({ supplier: 'OUTRA' }),
    ];
    const out = supplierRecords(records, supplierKey('alfa'));
    expect(out.map((r) => `${r.type}:${r.startDate}`)).toEqual([
      'CONTRATO:01/03/2026',
      'CONTRATO:01/02/2024',
      'DISPENSA:01/12/2026',
    ]);
  });
});

describe('transporte compacto da rota /api/procurements', () => {
  it('ida e volta preserva os registros, inclusive fornecedores juntados', async () => {
    const { decodeProcurementRecords, encodeProcurementRecords, tceDetailUrl } = await import('./procurement');
    const merged = mergeDuplicateProcurementRows([
      rec({ type: 'ADESAO', externalId: '7', supplier: 'A', processNumber: '12/2026' }),
      rec({ type: 'ADESAO', externalId: '7', supplier: 'B', processNumber: '12/2026' }),
      rec({ type: 'CONTRATO', externalId: null, number: '044', supplier: null }),
    ]);
    const decoded = decodeProcurementRecords(JSON.parse(JSON.stringify(encodeProcurementRecords(merged))));
    expect(decoded).toHaveLength(2);
    const strip = ({ id: _id, detailUrl: _url, ...r }: ProcurementRecordDto) => r;
    expect(decoded.map(strip)).toEqual(merged.map(strip));
    expect(decoded[0].suppliers).toEqual(['A', 'B']);
    expect(decoded[0].detailUrl).toBe(tceDetailUrl('ADESAO', 2026, '7'));
    expect(new Set(decoded.map((r) => r.id)).size).toBe(2);
  });
});

describe('totais por processo', () => {
  it('uma adesão com três detentores conta uma vez, e o valor fecha', () => {
    const merged = mergeDuplicateProcurementRows([
      rec({ type: 'ADESAO', externalId: 'ata', supplier: 'A', estimatedValue: 90 }),
      rec({ type: 'ADESAO', externalId: 'ata', supplier: 'B', estimatedValue: 90 }),
      rec({ type: 'ADESAO', externalId: 'ata', supplier: 'C', estimatedValue: 90 }),
      rec({ supplier: 'A', estimatedValue: 10, endDate: '31/12/2027' }),
    ]);
    const list = aggregateSuppliers(merged, TODAY);
    const all = supplierTotals(list, merged, TODAY);
    expect(all.otherCount).toBe(1);
    expect(all.otherValue).toBe(90);
    expect(all.contractCount).toBe(1);
    expect(all.activeContractCount).toBe(1);
    // Recorte: só A e B → a mesma adesão, uma vez, com a parcela dos dois.
    const ab = supplierTotals(list.filter((s) => s.name !== 'C'), merged, TODAY);
    expect(ab.otherCount).toBe(1);
    expect(ab.otherValue).toBe(60);
  });

  it('duas grafias do mesmo fornecedor no processo não dividem o valor', () => {
    const merged = mergeDuplicateProcurementRows([
      rec({ type: 'INEXIGIBILIDADE', externalId: 'i', supplier: 'Empresa X Ltda', estimatedValue: 100 }),
      rec({ type: 'INEXIGIBILIDADE', externalId: 'i', supplier: 'EMPRESA X LTDA.', estimatedValue: 100 }),
    ]);
    const list = aggregateSuppliers(merged, TODAY);
    expect(list).toHaveLength(1);
    expect(list[0].otherValue).toBe(100);
    expect(list[0].otherCount).toBe(1);
  });
});

describe('recortes e panorama', () => {
  const records = [
    rec({ supplier: 'A', estimatedValue: 300, organizationCode: '721', year: 2025, endDate: '15/01/2027' }),
    rec({ supplier: 'B', estimatedValue: 100, organizationCode: '721', year: 2026, endDate: '20/12/2026' }),
    rec({ supplier: 'A', estimatedValue: 50, organizationCode: null, year: 2026, endDate: '01/06/2028' }),
    rec({ supplier: 'A', type: 'INEXIGIBILIDADE', estimatedValue: 999, organizationCode: '721', year: 2026 }),
    rec({ supplier: 'C', estimatedValue: 80, organizationCode: '510', year: 2026, endDate: '01/01/2026' }),
  ];

  it('filtra por órgão, sem vínculo e ano', () => {
    expect(filterSupplierScope(records, { organization: '721', year: null })).toHaveLength(3);
    expect(filterSupplierScope(records, { organization: SUPPLIER_UNMATCHED_ORG, year: null })).toHaveLength(1);
    expect(filterSupplierScope(records, { organization: '721', year: 2026 })).toHaveLength(2);
  });

  it('órgãos só com contratos, sem vínculo no fim', () => {
    const orgs = supplierOrganizations(records);
    expect(orgs.map((o) => o.code)).toEqual(['721', '510', null]);
    expect(orgs[0]).toMatchObject({ contractCount: 2, contractValue: 400, supplierCount: 2 });
  });

  it('série por ano conta contratos e fornecedores', () => {
    expect(supplierContractsByYear(records)).toEqual([
      { year: 2025, contractCount: 1, contractValue: 300, supplierCount: 1 },
      { year: 2026, contractCount: 3, contractValue: 230, supplierCount: 3 },
    ]);
  });

  it('vencimentos: mês corrente incluso, vencidos fora, o resto em "depois"', () => {
    const { months, later } = supplierExpirySchedule(records, TODAY, 12);
    expect(months).toHaveLength(12);
    expect(months[0]).toEqual({ month: '2026-12', count: 1, value: 100 });
    expect(months[1]).toEqual({ month: '2027-01', count: 1, value: 300 });
    expect(later).toEqual({ count: 1, value: 50 });
  });

  it('concentração dos maiores', () => {
    const list = aggregateSuppliers(records, TODAY);
    expect(supplierConcentration(list, 1)).toBeCloseTo((350 / 530) * 100);
    expect(supplierConcentration([], 10)).toBeNull();
  });

  it('perfil rateia processos com mais de um fornecedor', () => {
    const profile = supplierProfile([
      rec({ supplier: 'A', estimatedValue: 100, year: 2025 }),
      rec({ supplier: 'A', suppliers: ['A', 'B'], estimatedValue: 100, year: 2026 }),
      rec({ supplier: 'A', type: 'ADESAO', estimatedValue: 40, year: 2026, organizationCode: null }),
    ]);
    expect(profile.averageContract).toBe(75);
    expect(profile.byYear).toEqual([
      { year: 2025, contractCount: 1, contractValue: 100, otherCount: 0, otherValue: 0 },
      { year: 2026, contractCount: 1, contractValue: 50, otherCount: 1, otherValue: 40 },
    ]);
    expect(profile.byOrganization[0]).toMatchObject({ code: '721', contractValue: 150 });
  });
});
