/**
 * Leitura de `ProcurementRecord` em **todos os anos** para a aba Fornecedores.
 *
 * Os registros de todos os anos passam de 30 MB: mandar tudo para o navegador
 * seria lento na rede do Estado. A rota agrega no servidor e devolve uma página.
 * Para não reler ~28 mil linhas a cada página ou busca, o resultado fica na
 * memória do processo do servidor (a VPS mantém o processo de pé) enquanto a
 * coleta não mudar: a chave é a data da última coleta + a contagem de linhas +
 * as correções de valor, duas consultas baratas. Num reinício, a primeira consulta reconstrói.
 */
import 'server-only';
import { prisma } from '@/lib/prisma';
import {
  mergeDuplicateProcurementRows,
  type ProcurementRecordDto,
  type ProcurementType,
} from '@/lib/procurement';
import { applyCorrections, correctionsStamp, type ProcurementCorrections } from '@/lib/procurement-corrections';
import { loadProcurementCorrections } from '@/lib/procurement-corrections-store';
import {
  SUPPLIER_SOURCE_TYPES,
  aggregateSuppliers,
  filterSupplierScope,
  type SupplierScope,
  type SupplierSummary,
} from '@/lib/procurement-suppliers';

interface SupplierSnapshot {
  stamp: string;
  collectedAt: string | null;
  years: number[];
  records: ProcurementRecordDto[];
  /** Nome de cada órgão no catálogo mais recente em que aparece. */
  orgNameByCode: Map<string, string>;
  /**
   * Recortes já calculados, por "dia|órgão|ano": a vigência é medida contra hoje, e
   * cada recorte (órgão, ano) tem os seus fornecedores. Poucas dezenas de entradas.
   */
  scopes: Map<string, { records: ProcurementRecordDto[]; suppliers: SupplierSummary[] }>;
}

let snapshot: SupplierSnapshot | null = null;
let pending: Promise<SupplierSnapshot> | null = null;

async function readStamp(): Promise<{ stamp: string; collectedAt: string | null; corrections: ProcurementCorrections }> {
  const [agg, corrections] = await Promise.all([
    prisma.procurementRecord.aggregate({
      where: { type: { in: [...SUPPLIER_SOURCE_TYPES] } },
      _max: { collectedAt: true },
      _count: { _all: true },
    }),
    loadProcurementCorrections(),
  ]);
  const collectedAt = agg._max.collectedAt ? agg._max.collectedAt.toISOString() : null;
  return { stamp: `${collectedAt ?? 'nunca'}|${agg._count._all}|${correctionsStamp(corrections)}`, collectedAt, corrections };
}

async function buildSnapshot(
  stamp: string,
  collectedAt: string | null,
  corrections: ProcurementCorrections,
): Promise<SupplierSnapshot> {
  const [rows, orgs] = await Promise.all([
    prisma.procurementRecord.findMany({
      where: { type: { in: [...SUPPLIER_SOURCE_TYPES] } },
      orderBy: [{ year: 'asc' }, { type: 'asc' }, { number: 'asc' }],
    }),
    prisma.exerciseOrganization.findMany({
      select: { code: true, name: true, year: true },
      orderBy: { year: 'asc' },
    }),
  ]);

  const orgNameByCode = new Map<string, string>();
  for (const org of orgs) orgNameByCode.set(org.code, org.name);

  const raw: ProcurementRecordDto[] = rows.map((row) => ({
    id: row.id,
    year: row.year,
    type: row.type as ProcurementType,
    externalId: row.externalId,
    number: row.number,
    processNumber: row.processNumber,
    entityName: row.entityName,
    organizationCode: row.organizationCode,
    unitCode: row.unitCode,
    modality: row.modality,
    object: row.object,
    supplier: row.supplier,
    phase: row.phase,
    status: row.status,
    estimatedValue: row.estimatedValue,
    adjudicatedValue: row.adjudicatedValue,
    startDate: row.startDate,
    endDate: row.endDate,
    detailUrl: row.detailUrl,
  }));

  const years = [...new Set(raw.map((r) => r.year))].sort((a, b) => a - b);
  return {
    stamp,
    collectedAt,
    years,
    // O portal repete o processo numa linha por fornecedor: juntar antes de somar.
    records: applyCorrections(mergeDuplicateProcurementRows(raw), corrections),
    orgNameByCode,
    scopes: new Map(),
  };
}

async function loadSnapshot(): Promise<SupplierSnapshot> {
  const { stamp, collectedAt, corrections } = await readStamp();
  if (snapshot && snapshot.stamp === stamp) return snapshot;
  if (!pending) {
    pending = buildSnapshot(stamp, collectedAt, corrections)
      .then((built) => {
        snapshot = built;
        return built;
      })
      .finally(() => {
        pending = null;
      });
  }
  return pending;
}

/** Teto de recortes em memória; o mais antigo sai primeiro. */
const MAX_SCOPES = 48;

/**
 * Registros juntados e fornecedores de um recorte (órgão, ano), mais os dados de
 * todos os anos (nomes de órgãos, anos presentes, registros completos).
 */
export async function loadSupplierData(
  todayIso: string,
  scope: SupplierScope = { organization: null, year: null },
): Promise<{
  collectedAt: string | null;
  years: number[];
  /** Todos os registros juntados, sem recorte. */
  allRecords: ProcurementRecordDto[];
  /** Registros do recorte. */
  records: ProcurementRecordDto[];
  orgNameByCode: Map<string, string>;
  /** Fornecedores do recorte. */
  suppliers: SupplierSummary[];
}> {
  const snap = await loadSnapshot();
  const key = `${todayIso}|${scope.organization ?? '*'}|${scope.year ?? '*'}`;
  let entry = snap.scopes.get(key);
  if (!entry) {
    for (const cached of snap.scopes.keys()) {
      if (!cached.startsWith(`${todayIso}|`)) snap.scopes.delete(cached);
    }
    const records = filterSupplierScope(snap.records, scope);
    entry = { records, suppliers: aggregateSuppliers(records, todayIso) };
    if (snap.scopes.size >= MAX_SCOPES) snap.scopes.delete(snap.scopes.keys().next().value!);
    snap.scopes.set(key, entry);
  }
  return {
    collectedAt: snap.collectedAt,
    years: snap.years,
    allRecords: snap.records,
    records: entry.records,
    orgNameByCode: snap.orgNameByCode,
    suppliers: entry.suppliers,
  };
}
