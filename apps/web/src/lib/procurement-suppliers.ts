/**
 * Fornecedores do Estado a partir das licitações e contratos do TCE-AC, em
 * **todos os anos coletados** (aba `Fornecedores` em `/orcamento`).
 *
 * Módulo puro (sem I/O), como `procurement.ts`: a rota `/api/suppliers` carrega os
 * registros, junta as linhas repetidas do portal (`mergeDuplicateProcurementRows`)
 * e chama estas funções; o componente só desenha.
 *
 * **Identidade do fornecedor.** O Portal das Licitações publica só o nome do
 * contratado, sem CNPJ/CPF (conferido na listagem e no detalhe em 2026-12-11).
 * A chave é o nome normalizado (`supplierKey`): sem acento, sem pontuação e sem
 * diferença de maiúsculas. Grafias diferentes da mesma empresa ("LTDA" x "LTDA.
 * ME") ficam como fornecedores distintos. Quando os pagamentos (empenhos do Portal
 * da Transparência, que trazem `cpfcnpjcredor`) chegarem, a ligação parte daqui.
 *
 * **Chave estável do contrato:** tipo + ano + `externalId` (o id do portal). O `id`
 * do banco muda a cada coleta, porque o coletor apaga e regrava o recorte.
 */

import {
  normalizeEntityText,
  parseProcurementDate,
  procurementSuppliersOf,
  type ProcurementRecordDto,
  type ProcurementType,
} from './procurement';

/** Chave do fornecedor: nome normalizado (sem CNPJ na fonte). */
export function supplierKey(name: string): string {
  return normalizeEntityText(name);
}

/** Chave estável de um registro do portal, para cruzar com dados futuros (pagamentos). */
export function procurementStableKey(rec: Pick<ProcurementRecordDto, 'type' | 'year' | 'externalId' | 'number'>): string {
  return `${rec.type}|${rec.year}|${rec.externalId ?? `sem-id:${rec.number}`}`;
}

/** Contratações sem contrato formal no portal, contadas à parte do fornecedor. */
export const SUPPLIER_OTHER_TYPES = ['DISPENSA', 'INEXIGIBILIDADE', 'ADESAO', 'EQUIVALENTE_CONTRATO'] as const;
export type SupplierOtherType = (typeof SUPPLIER_OTHER_TYPES)[number];

/** Tipos que a aba Fornecedores lê: contratos + as contratações acima. */
export const SUPPLIER_SOURCE_TYPES: readonly ProcurementType[] = ['CONTRATO', ...SUPPLIER_OTHER_TYPES];

const OTHER_TYPE_SET: ReadonlySet<ProcurementType> = new Set(SUPPLIER_OTHER_TYPES);

export interface SupplierSummary {
  key: string;
  /** Primeira grafia encontrada (registros do ano mais recente primeiro). */
  name: string;
  /** Contratos (tipo `CONTRATO`) em todos os anos. */
  contractCount: number;
  contractValue: number;
  /** Contratos com fim de vigência em hoje ou depois. */
  activeContractCount: number;
  activeContractValue: number;
  /** Dispensas, inexigibilidades, adesões e equivalentes, somados. */
  otherCount: number;
  otherValue: number;
  otherByType: Record<SupplierOtherType, { count: number; value: number }>;
  /** Órgãos distintos (código do QDD ou, sem vínculo, a entidade do TCE-AC). */
  organizationCount: number;
  firstYear: number;
  lastYear: number;
  /** Fim de vigência mais distante entre os contratos ("aaaa-mm-dd"). */
  lastContractEnd: string | null;
  /**
   * Órgão com mais valor (contratos + outras contratações) com o fornecedor: código
   * do QDD ou, sem vínculo, `null` com a entidade do TCE-AC em `topEntityName`.
   */
  topOrganizationCode: string | null;
  topEntityName: string | null;
  /** Parcela desse órgão no valor do fornecedor (0–100); `null` sem valor. */
  topOrganizationShare: number | null;
}

const emptyOther = (): Record<SupplierOtherType, { count: number; value: number }> => ({
  DISPENSA: { count: 0, value: 0 },
  INEXIGIBILIDADE: { count: 0, value: 0 },
  ADESAO: { count: 0, value: 0 },
  EQUIVALENTE_CONTRATO: { count: 0, value: 0 },
});

/**
 * Um resumo por fornecedor. Espera os registros **já juntados**
 * (`mergeDuplicateProcurementRows`). Processo com mais de um fornecedor tem o
 * valor rateado igualmente entre eles, como no ranking da aba Licitações: o portal
 * só informa o valor do processo, e o rateio faz o total fechar com a soma dos
 * processos. Fornecedor sem contrato (só dispensa, por exemplo) também entra.
 */
export function aggregateSuppliers(records: readonly ProcurementRecordDto[], todayIso: string): SupplierSummary[] {
  const map = new Map<
    string,
    SupplierSummary & { orgs: Map<string, { code: string | null; entity: string; value: number }> }
  >();
  // Ano mais recente primeiro: o nome exibido é a grafia atual.
  const ordered = [...records].sort((a, b) => b.year - a.year);
  for (const rec of ordered) {
    const isContract = rec.type === 'CONTRATO';
    if (!isContract && !OTHER_TYPE_SET.has(rec.type)) continue;
    const names = procurementSuppliersOf(rec);
    const keys = supplierKeysOf(rec);
    if (keys.length === 0) continue;
    // Rateio pelas chaves distintas: duas grafias do mesmo nome são um fornecedor só.
    const share = rec.estimatedValue / keys.length;
    const endIso = isContract ? parseProcurementDate(rec.endDate) : null;
    const seen = new Set<string>();
    for (const name of names) {
      const key = supplierKey(name);
      if (!key || seen.has(key)) continue;
      seen.add(key);
      let entry = map.get(key);
      if (!entry) {
        entry = {
          key,
          name,
          contractCount: 0,
          contractValue: 0,
          activeContractCount: 0,
          activeContractValue: 0,
          otherCount: 0,
          otherValue: 0,
          otherByType: emptyOther(),
          organizationCount: 0,
          firstYear: rec.year,
          lastYear: rec.year,
          lastContractEnd: null,
          topOrganizationCode: null,
          topEntityName: null,
          topOrganizationShare: null,
          orgs: new Map(),
        };
        map.set(key, entry);
      }
      const orgKey = rec.organizationCode ?? `TCE:${rec.entityName}`;
      const org = entry.orgs.get(orgKey) ?? { code: rec.organizationCode, entity: rec.entityName, value: 0 };
      org.value += share;
      entry.orgs.set(orgKey, org);
      entry.firstYear = Math.min(entry.firstYear, rec.year);
      entry.lastYear = Math.max(entry.lastYear, rec.year);
      if (isContract) {
        entry.contractCount += 1;
        entry.contractValue += share;
        if (endIso && endIso >= todayIso) {
          entry.activeContractCount += 1;
          entry.activeContractValue += share;
        }
        if (endIso && (!entry.lastContractEnd || endIso > entry.lastContractEnd)) entry.lastContractEnd = endIso;
      } else {
        const type = rec.type as SupplierOtherType;
        entry.otherCount += 1;
        entry.otherValue += share;
        entry.otherByType[type].count += 1;
        entry.otherByType[type].value += share;
      }
    }
  }
  return [...map.values()].map(({ orgs, ...entry }) => {
    let top: { code: string | null; entity: string; value: number } | null = null;
    for (const org of orgs.values()) if (!top || org.value > top.value) top = org;
    const total = entry.contractValue + entry.otherValue;
    return {
      ...entry,
      organizationCount: orgs.size,
      topOrganizationCode: top?.code ?? null,
      topEntityName: top && !top.code ? top.entity : null,
      topOrganizationShare: top && total > 0 ? (top.value / total) * 100 : null,
    };
  });
}

// ── Recortes, panorama e perfil ──────────────────────────────────────────────

/** Recorte da aba: órgão (código do QDD, `UNMATCHED` ou `null` = todos) e ano do registro. */
export interface SupplierScope {
  organization: string | null;
  year: number | null;
}

/** Valor do filtro de órgão para "sem vínculo com o QDD". */
export const SUPPLIER_UNMATCHED_ORG = '__SEM_VINCULO__';

export function filterSupplierScope(
  records: readonly ProcurementRecordDto[],
  scope: SupplierScope,
): ProcurementRecordDto[] {
  if (scope.organization == null && scope.year == null) return [...records];
  return records.filter((rec) => {
    if (scope.year != null && rec.year !== scope.year) return false;
    if (scope.organization == null) return true;
    if (scope.organization === SUPPLIER_UNMATCHED_ORG) return rec.organizationCode == null;
    return rec.organizationCode === scope.organization;
  });
}

export interface SupplierOrganizationRow {
  /** Código do QDD; `null` agrupa as entidades sem vínculo. */
  code: string | null;
  contractCount: number;
  contractValue: number;
  /** Fornecedores distintos com contrato no órgão. */
  supplierCount: number;
}

/** Órgãos pelo valor contratado (só contratos), com os sem vínculo juntos no fim. */
export function supplierOrganizations(records: readonly ProcurementRecordDto[]): SupplierOrganizationRow[] {
  const map = new Map<string, SupplierOrganizationRow & { suppliers: Set<string> }>();
  for (const rec of records) {
    if (rec.type !== 'CONTRATO') continue;
    const keys = supplierKeysOf(rec);
    const id = rec.organizationCode ?? SUPPLIER_UNMATCHED_ORG;
    let row = map.get(id);
    if (!row) {
      row = { code: rec.organizationCode, contractCount: 0, contractValue: 0, supplierCount: 0, suppliers: new Set() };
      map.set(id, row);
    }
    row.contractCount += 1;
    row.contractValue += rec.estimatedValue;
    for (const key of keys) row.suppliers.add(key);
  }
  return [...map.values()]
    .map(({ suppliers, ...row }) => ({ ...row, supplierCount: suppliers.size }))
    .sort((a, b) => {
      if (a.code === null && b.code !== null) return 1;
      if (b.code === null && a.code !== null) return -1;
      return b.contractValue - a.contractValue || b.contractCount - a.contractCount;
    });
}

export interface SupplierYearRow {
  year: number;
  contractCount: number;
  contractValue: number;
  /** Fornecedores distintos com contrato no ano. */
  supplierCount: number;
}

/** Contratos por ano do registro no portal (todos os anos presentes, em ordem). */
export function supplierContractsByYear(records: readonly ProcurementRecordDto[]): SupplierYearRow[] {
  const map = new Map<number, SupplierYearRow & { suppliers: Set<string> }>();
  for (const rec of records) {
    if (rec.type !== 'CONTRATO') continue;
    let row = map.get(rec.year);
    if (!row) {
      row = { year: rec.year, contractCount: 0, contractValue: 0, supplierCount: 0, suppliers: new Set() };
      map.set(rec.year, row);
    }
    row.contractCount += 1;
    row.contractValue += rec.estimatedValue;
    for (const key of supplierKeysOf(rec)) row.suppliers.add(key);
  }
  return [...map.values()]
    .map(({ suppliers, ...row }) => ({ ...row, supplierCount: suppliers.size }))
    .sort((a, b) => a.year - b.year);
}

export interface SupplierExpiryMonth {
  /** "aaaa-mm". */
  month: string;
  count: number;
  value: number;
}

/** Meses ("aaaa-mm") de hoje até `months` − 1 meses depois. */
function nextMonths(todayIso: string, months: number): string[] {
  const year = Number(todayIso.slice(0, 4));
  const month = Number(todayIso.slice(5, 7)) - 1;
  return Array.from({ length: months }, (_, i) => {
    const total = month + i;
    return `${year + Math.floor(total / 12)}-${String((total % 12) + 1).padStart(2, '0')}`;
  });
}

/**
 * Contratos vigentes hoje pelo mês do fim da vigência, nos próximos `months` meses
 * (o mês corrente incluso). O que vence depois vai para `later`, para o total fechar
 * com os vigentes.
 */
export function supplierExpirySchedule(
  records: readonly ProcurementRecordDto[],
  todayIso: string,
  months = 12,
): { months: SupplierExpiryMonth[]; later: { count: number; value: number } } {
  const buckets = new Map(nextMonths(todayIso, months).map((m) => [m, { month: m, count: 0, value: 0 }]));
  const later = { count: 0, value: 0 };
  for (const rec of records) {
    if (rec.type !== 'CONTRATO' || supplierKeysOf(rec).length === 0) continue;
    const end = parseProcurementDate(rec.endDate);
    if (!end || end < todayIso) continue;
    const bucket = buckets.get(end.slice(0, 7));
    const target = bucket ?? later;
    target.count += 1;
    target.value += rec.estimatedValue;
  }
  return { months: [...buckets.values()], later };
}

/** Parcela (0–100) dos `n` maiores fornecedores no valor contratado; `null` sem valor. */
export function supplierConcentration(list: readonly SupplierSummary[], n = 10): number | null {
  const total = list.reduce((acc, s) => acc + s.contractValue, 0);
  if (total <= 0) return null;
  const top = [...list]
    .sort((a, b) => b.contractValue - a.contractValue)
    .slice(0, n)
    .reduce((acc, s) => acc + s.contractValue, 0);
  return (top / total) * 100;
}

export interface SupplierProfileOrg {
  code: string | null;
  entityName: string;
  contractCount: number;
  contractValue: number;
  otherCount: number;
  otherValue: number;
}

export interface SupplierProfile {
  byOrganization: SupplierProfileOrg[];
  byYear: { year: number; contractCount: number; contractValue: number; otherCount: number; otherValue: number }[];
  /** Valor médio por contrato (parcela do fornecedor); `null` sem contrato. */
  averageContract: number | null;
}

/** Perfil de um fornecedor a partir dos registros dele (`supplierRecords`), com a parcela rateada. */
export function supplierProfile(records: readonly ProcurementRecordDto[]): SupplierProfile {
  const orgs = new Map<string, SupplierProfileOrg>();
  const years = new Map<number, SupplierProfile['byYear'][number]>();
  let contractCount = 0;
  let contractValue = 0;
  for (const rec of records) {
    const keys = supplierKeysOf(rec);
    const share = rec.estimatedValue / Math.max(1, keys.length);
    const isContract = rec.type === 'CONTRATO';
    const orgKey = rec.organizationCode ?? `TCE:${rec.entityName}`;
    const org = orgs.get(orgKey) ?? {
      code: rec.organizationCode,
      entityName: rec.entityName,
      contractCount: 0,
      contractValue: 0,
      otherCount: 0,
      otherValue: 0,
    };
    const year = years.get(rec.year) ?? { year: rec.year, contractCount: 0, contractValue: 0, otherCount: 0, otherValue: 0 };
    if (isContract) {
      org.contractCount += 1;
      org.contractValue += share;
      year.contractCount += 1;
      year.contractValue += share;
      contractCount += 1;
      contractValue += share;
    } else {
      org.otherCount += 1;
      org.otherValue += share;
      year.otherCount += 1;
      year.otherValue += share;
    }
    orgs.set(orgKey, org);
    years.set(rec.year, year);
  }
  return {
    byOrganization: [...orgs.values()].sort(
      (a, b) => b.contractValue + b.otherValue - (a.contractValue + a.otherValue),
    ),
    byYear: [...years.values()].sort((a, b) => a.year - b.year),
    averageContract: contractCount > 0 ? contractValue / contractCount : null,
  };
}

export type SupplierSort = 'contractValue' | 'activeContractValue' | 'contractCount' | 'otherValue' | 'name';

export const SUPPLIER_SORTS: readonly SupplierSort[] = [
  'contractValue',
  'activeContractValue',
  'contractCount',
  'otherValue',
  'name',
];

export interface SupplierQuery {
  search: string;
  sort: SupplierSort;
  /** Só quem tem ao menos um contrato. */
  onlyWithContracts: boolean;
  /** Só quem tem ao menos um contrato vigente hoje. */
  onlyActive?: boolean;
  page: number;
  pageSize: number;
}

export interface SupplierTotals {
  suppliers: number;
  withContracts: number;
  contractCount: number;
  contractValue: number;
  activeContractCount: number;
  activeContractValue: number;
  otherCount: number;
  otherValue: number;
}

/** Chaves de fornecedor de um registro, calculadas uma vez (a rota repassa ~26 mil a cada consulta). */
const recordKeysCache = new WeakMap<ProcurementRecordDto, string[]>();

function supplierKeysOf(rec: ProcurementRecordDto): string[] {
  let keys = recordKeysCache.get(rec);
  if (!keys) {
    keys = [...new Set(procurementSuppliersOf(rec).map(supplierKey).filter(Boolean))];
    recordKeysCache.set(rec, keys);
  }
  return keys;
}

/**
 * Totais de um conjunto de fornecedores. As contagens são de **processos**, não de
 * vínculos: uma adesão com três detentores da ata é uma adesão só (somar os resumos
 * por fornecedor a contaria três vezes — 707 processos a mais em 2021–2026). Os
 * valores somam a parcela rateada de cada fornecedor do conjunto, então fecham com
 * a soma das linhas da tabela. Sem `records`, cai na soma dos resumos (só para
 * quando não há registros à mão; pode contar processo repetido).
 */
export function supplierTotals(
  list: readonly SupplierSummary[],
  records?: readonly ProcurementRecordDto[],
  todayIso?: string,
): SupplierTotals {
  const totals: SupplierTotals = {
    suppliers: list.length,
    withContracts: 0,
    contractCount: 0,
    contractValue: 0,
    activeContractCount: 0,
    activeContractValue: 0,
    otherCount: 0,
    otherValue: 0,
  };
  for (const s of list) if (s.contractCount > 0) totals.withContracts += 1;

  if (!records || !todayIso) {
    for (const s of list) {
      totals.contractCount += s.contractCount;
      totals.contractValue += s.contractValue;
      totals.activeContractCount += s.activeContractCount;
      totals.activeContractValue += s.activeContractValue;
      totals.otherCount += s.otherCount;
      totals.otherValue += s.otherValue;
    }
    return totals;
  }

  const inSet = new Set(list.map((s) => s.key));
  for (const rec of records) {
    const isContract = rec.type === 'CONTRATO';
    if (!isContract && !OTHER_TYPE_SET.has(rec.type)) continue;
    const keys = supplierKeysOf(rec);
    if (keys.length === 0) continue;
    const matched = keys.filter((key) => inSet.has(key)).length;
    if (matched === 0) continue;
    const value = (rec.estimatedValue / keys.length) * matched;
    if (isContract) {
      totals.contractCount += 1;
      totals.contractValue += value;
      const end = parseProcurementDate(rec.endDate);
      if (end && end >= todayIso) {
        totals.activeContractCount += 1;
        totals.activeContractValue += value;
      }
    } else {
      totals.otherCount += 1;
      totals.otherValue += value;
    }
  }
  return totals;
}

const byName = (a: SupplierSummary, b: SupplierSummary) => a.name.localeCompare(b.name, 'pt-BR');

const SORTERS: Record<SupplierSort, (a: SupplierSummary, b: SupplierSummary) => number> = {
  contractValue: (a, b) => b.contractValue - a.contractValue || b.otherValue - a.otherValue || byName(a, b),
  activeContractValue: (a, b) =>
    b.activeContractValue - a.activeContractValue || b.contractValue - a.contractValue || byName(a, b),
  contractCount: (a, b) => b.contractCount - a.contractCount || b.contractValue - a.contractValue || byName(a, b),
  otherValue: (a, b) => b.otherValue - a.otherValue || b.otherCount - a.otherCount || byName(a, b),
  name: byName,
};

/**
 * Busca (no nome, sem acento/caixa), recorte "só com contrato", ordenação e página.
 * Os totais refletem a busca e o recorte, não só a página.
 */
export function querySuppliers(
  list: readonly SupplierSummary[],
  query: SupplierQuery,
  /** Registros juntados e hoje: com eles, os totais contam processos (ver `supplierTotals`). */
  records?: readonly ProcurementRecordDto[],
  todayIso?: string,
): { rows: SupplierSummary[]; matched: number; totals: SupplierTotals; page: number; pageCount: number } {
  const q = supplierKey(query.search);
  const filtered = list.filter(
    (s) =>
      (!query.onlyWithContracts || s.contractCount > 0) &&
      (!query.onlyActive || s.activeContractCount > 0) &&
      (!q || s.key.includes(q)),
  );
  filtered.sort(SORTERS[query.sort] ?? SORTERS.contractValue);
  const pageSize = Math.max(1, query.pageSize);
  const pageCount = Math.max(1, Math.ceil(filtered.length / pageSize));
  const page = Math.min(Math.max(1, Math.floor(query.page) || 1), pageCount);
  return {
    rows: filtered.slice((page - 1) * pageSize, page * pageSize),
    matched: filtered.length,
    totals: supplierTotals(filtered, records, todayIso),
    page,
    pageCount,
  };
}

/**
 * Registros de um fornecedor: contratos primeiro (do início de vigência mais
 * recente ao mais antigo), depois as demais contratações.
 */
export function supplierRecords(records: readonly ProcurementRecordDto[], key: string): ProcurementRecordDto[] {
  const out = records.filter(
    (rec) => (rec.type === 'CONTRATO' || OTHER_TYPE_SET.has(rec.type)) && supplierKeysOf(rec).includes(key),
  );
  const startOf = (rec: ProcurementRecordDto) => parseProcurementDate(rec.startDate) ?? `${rec.year}-00-00`;
  return out.sort(
    (a, b) =>
      Number(b.type === 'CONTRATO') - Number(a.type === 'CONTRATO') ||
      startOf(b).localeCompare(startOf(a)) ||
      b.estimatedValue - a.estimatedValue,
  );
}

// ── DTOs das rotas ───────────────────────────────────────────────────────────

export interface SupplierListDto {
  collectedAt: string | null;
  /** Anos presentes nos registros, do mais antigo ao mais recente. */
  years: number[];
  /** Recorte efetivamente aplicado (órgão e ano inválidos caem em "todos"). */
  scope: SupplierScope;
  /** Nome de cada órgão citado (catálogo mais recente em que aparece). */
  organizationNames: Record<string, string>;
  totals: SupplierTotals;
  /** Totais do recorte (órgão, ano), sem busca nem filtros de contrato. */
  overall: SupplierTotals;
  /** Panorama do recorte, que não segue a busca (seção 6.11). */
  overview: {
    /** Órgãos pelo valor contratado no ano escolhido (todos os órgãos: é o filtro). */
    organizations: SupplierOrganizationRow[];
    /** Contratos por ano, do órgão escolhido (todos os anos: é a série). */
    byYear: SupplierYearRow[];
    /** Vencimento dos contratos vigentes do recorte, nos próximos 12 meses. */
    expiry: { months: SupplierExpiryMonth[]; later: { count: number; value: number } };
    /** Os 10 maiores fornecedores do recorte pelo valor contratado. */
    topSuppliers: SupplierSummary[];
    /** Parcela dos 10 maiores no valor contratado do recorte (0–100). */
    concentration: number | null;
  };
  rows: SupplierSummary[];
  matched: number;
  page: number;
  pageSize: number;
  pageCount: number;
}

export interface SupplierRecordDto extends ProcurementRecordDto {
  /** Nome do órgão no catálogo mais recente; `null` sem vínculo com o QDD. */
  organizationName: string | null;
  /** Parcela do valor que cabe a este fornecedor (rateio entre fornecedores do processo). */
  supplierShare: number;
}

export interface SupplierDetailDto {
  /** Resumo do fornecedor em todos os anos e órgãos. */
  supplier: SupplierSummary;
  records: SupplierRecordDto[];
  profile: SupplierProfile;
  organizationNames: Record<string, string>;
}
