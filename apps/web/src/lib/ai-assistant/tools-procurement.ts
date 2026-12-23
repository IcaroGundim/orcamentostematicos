/** Consultas do assistente sobre licitações, contratos e fornecedores (TCE-AC). */

import { organizationAcronym } from '@/lib/organization-acronym';
import {
  PROCUREMENT_SITUATIONS,
  PROCUREMENT_SITUATION_LABELS,
  PROCUREMENT_TYPES,
  PROCUREMENT_TYPE_META,
  addDaysIso,
  aggregateProcurementGroups,
  cachedProcurementSituation,
  cachedProcurementStart,
  parseProcurementDate,
  procurementAdesaoShare,
  procurementDirectShare,
  procurementSavings,
  procurementStats,
  procurementSuccessRate,
  procurementSuppliersOf,
  tceDetailUrl,
  type ProcurementGroupStats,
  type ProcurementRecordDto,
} from '@/lib/procurement';
import {
  SUPPLIER_SORTS,
  querySuppliers,
  supplierConcentration,
  supplierKey,
  supplierProfile,
  supplierRecords,
  type SupplierSummary,
} from '@/lib/procurement-suppliers';
import type { AssistantDataSource } from './data-sources';
import { FilterError, requireEntity, round2 } from './execution-query';
import type { ToolExecutionOutput } from './harness';
import { prepareSearchText, searchItems, type NamedEntity } from './text-search';
import {
  choiceArg,
  clip,
  flagArg,
  limitArg,
  pageArg,
  paged,
  pagingField,
  numberArg,
  orderArg,
  organizationLabel,
  plural,
  textArg,
  warningsField,
  withoutCpf,
  yearArg,
  type Args,
} from './tool-args';

type OrganizationNames = Map<string, string>;

const labelOfCode = (code: string, names: OrganizationNames) => organizationLabel(code, names.get(code) ?? code);
const roundOrNull = (value: number | null) => (value === null ? null : round2(value));

function requireOrganization(query: string, names: OrganizationNames): NamedEntity {
  return requireEntity(
    'órgão',
    query,
    [...names].map(([code, name]) => ({ code, name, acronym: organizationAcronym(code, name) })),
  );
}

const textCache = new WeakMap<ProcurementRecordDto, string>();

/** Texto de busca do registro, preparado uma vez: são dezenas de milhares por consulta. */
export function procurementSearchText(record: ProcurementRecordDto, names: OrganizationNames): string {
  let text = textCache.get(record);
  if (text === undefined) {
    const code = record.organizationCode;
    text = prepareSearchText(
      [
        record.object,
        record.number,
        record.processNumber,
        record.entityName,
        code && labelOfCode(code, names),
        code && names.get(code),
        record.modality,
        ...procurementSuppliersOf(record),
      ]
        .filter(Boolean)
        .join(' '),
    );
    textCache.set(record, text);
  }
  return text;
}

export function presentProcurement(record: ProcurementRecordDto, names: OrganizationNames, todayIso: string) {
  const situation = cachedProcurementSituation(record, todayIso);
  return {
    type: record.type,
    year: record.year,
    number: record.number,
    process: record.processNumber,
    organization: record.organizationCode ? labelOfCode(record.organizationCode, names) : record.entityName,
    object: clip(record.object, 260),
    modality: record.modality,
    situation: situation ? PROCUREMENT_SITUATION_LABELS[situation] : null,
    suppliers: procurementSuppliersOf(record).slice(0, 6).map(withoutCpf),
    value: round2(record.estimatedValue),
    ...(record.type === 'LICITACAO' ? { adjudicatedValue: round2(record.adjudicatedValue) } : {}),
    ...(record.correction && {
      correction: {
        publishedValue: round2(record.correction.published),
        reason: `O TCE-AC publica mil vezes o valor do empenho ${record.correction.noteNumber}/${record.correction.noteYear}; aqui vale o do empenho.`,
      },
    }),
    start: cachedProcurementStart(record, todayIso),
    end: parseProcurementDate(record.endDate),
    url: tceDetailUrl(record.type, record.year, record.externalId),
  };
}

/** Indicadores por tipo; tipo sem registro não aparece. Nunca há um total que misture tipos. */
function presentStats(stats: ProcurementGroupStats) {
  const { licitacao, contratos, direct, adesao, credenciamento, equivalentes, fiscais } = stats;
  const savings = procurementSavings(stats);
  return {
    records: stats.count,
    ...(licitacao.count > 0 && {
      biddings: {
        count: licitacao.count,
        estimated: round2(licitacao.value),
        homologated: licitacao.homologated,
        failed: licitacao.failed,
        cancelled: licitacao.cancelled,
        inProgress: licitacao.inProgress,
        successRatePct: roundOrNull(procurementSuccessRate(stats)),
        savings: round2(savings.value),
        savingsPct: roundOrNull(savings.rate),
      },
    }),
    ...(contratos.count > 0 && {
      contracts: {
        count: contratos.count,
        value: round2(contratos.value),
        active: contratos.active,
        activeValue: round2(contratos.activeValue),
        expiringIn90Days: contratos.expiring,
        expiringIn90DaysValue: round2(contratos.expiringValue),
      },
    }),
    ...(direct.count > 0 && {
      direct: {
        dispensas: direct.dispensaCount,
        inexigibilidades: direct.inexigibilidadeCount,
        value: round2(direct.value),
      },
    }),
    ...(adesao.count > 0 && { adesoes: { count: adesao.count, value: round2(adesao.value) } }),
    ...(credenciamento.count > 0 && { credenciamentos: credenciamento.count }),
    ...(equivalentes.count > 0 && {
      equivalentes: { count: equivalentes.count, value: round2(equivalentes.value) },
    }),
    ...(fiscais.count > 0 && { fiscais: fiscais.count }),
  };
}

const GROUPS = ['type', 'year', 'organization', 'modality', 'situation'] as const;

function groupKeyOf(
  record: ProcurementRecordDto,
  groupBy: (typeof GROUPS)[number],
  names: OrganizationNames,
  todayIso: string,
): string {
  switch (groupBy) {
    case 'type':
      return PROCUREMENT_TYPE_META[record.type].label;
    case 'year':
      return String(record.year);
    case 'modality':
      return record.modality ?? 'Sem modalidade';
    case 'situation': {
      const situation = cachedProcurementSituation(record, todayIso);
      return situation ? PROCUREMENT_SITUATION_LABELS[situation] : 'Sem situação';
    }
    case 'organization':
      return record.organizationCode
        ? labelOfCode(record.organizationCode, names)
        : `Sem vínculo: ${record.entityName}`;
  }
}

export async function searchProcurements(source: AssistantDataSource, args: Args): Promise<ToolExecutionOutput> {
  const { todayIso } = source;
  const expiringInDays = numberArg(args, 'expiringInDays');
  const requestedType = choiceArg(args, 'type', PROCUREMENT_TYPES);
  if (expiringInDays !== undefined && requestedType && requestedType !== 'CONTRATO') {
    throw new FilterError('expiringInDays só vale para type=CONTRATO.');
  }
  const type = expiringInDays !== undefined ? 'CONTRATO' : requestedType;
  const [pool, { orgNameByCode: names, collectedAt }] = await Promise.all([
    source.procurements(type),
    source.suppliers(),
  ]);
  if (pool.length === 0) throw new FilterError('Nenhum registro desse tipo foi coletado do TCE-AC.');

  const applied: Record<string, unknown> = type ? { type } : {};
  const warnings: string[] = [];
  let approximate = false;
  let records = pool;

  const year = yearArg(args);
  if (year !== undefined) {
    records = records.filter((record) => record.year === year);
    if (records.length === 0) {
      const years = [...new Set(pool.map((record) => record.year))].sort((a, b) => a - b);
      throw new FilterError(`Não há registros de ${year}. Anos coletados: ${years.join(', ')}.`);
    }
    applied.year = year;
  }
  const organization = textArg(args, 'organization');
  if (organization) {
    const entity = requireOrganization(organization, names);
    records = records.filter((record) => record.organizationCode === entity.code);
    applied.organization = `${entity.code} — ${entity.name}`;
  }
  const situation = choiceArg(args, 'situation', PROCUREMENT_SITUATIONS);
  if (situation) {
    records = records.filter((record) => cachedProcurementSituation(record, todayIso) === situation);
    applied.situation = PROCUREMENT_SITUATION_LABELS[situation];
  }
  if (expiringInDays !== undefined) {
    const until = addDaysIso(todayIso, Math.max(0, Math.min(3650, Math.trunc(expiringInDays))));
    records = records.filter((record) => {
      const end = parseProcurementDate(record.endDate);
      return end !== null && end >= todayIso && end <= until;
    });
    applied.expiring = `de ${todayIso} a ${until}`;
  }
  const minValue = numberArg(args, 'minValue');
  const maxValue = numberArg(args, 'maxValue');
  if (minValue !== undefined || maxValue !== undefined) {
    // Sem valor informado não cai em faixa nenhuma, como no filtro da aba.
    records = records.filter(
      ({ estimatedValue: value }) => value > 0 && value >= (minValue ?? 0) && value <= (maxValue ?? Infinity),
    );
    applied.value = { min: minValue, max: maxValue };
  }
  const query = textArg(args, 'query');
  if (query) {
    const result = searchItems(records, query, (record) => procurementSearchText(record, names));
    records = result.items;
    applied.text = query;
    if (result.mode === 'partial') {
      approximate = true;
      warnings.push(
        'Nenhum registro contém todos os termos; vieram os mais próximos, sem totais. Não os apresente como resposta exata.',
      );
    }
    if (result.mode !== 'all' && result.missingTerms.length > 0) {
      warnings.push(`Termos sem ocorrência: ${result.missingTerms.join(', ')}.`);
    }
  }

  const stats = procurementStats(records, todayIso);
  const groupBy = approximate ? undefined : choiceArg(args, 'groupBy', GROUPS);
  const groups = groupBy
    ? [
        ...aggregateProcurementGroups(
          records,
          (record) => groupKeyOf(record, groupBy, names, todayIso),
          todayIso,
        ).values(),
      ].sort((a, b) => (groupBy === 'year' ? a.key.localeCompare(b.key) : b.count - a.count))
    : [];

  const sortBy =
    choiceArg(args, 'sortBy', ['value', 'start', 'end', 'relevance'] as const) ??
    (approximate ? 'relevance' : expiringInDays !== undefined ? 'end' : 'value');
  const direction = (orderArg(args) ?? (sortBy === 'end' ? 'asc' : 'desc')) === 'asc' ? 1 : -1;
  let sorted = records;
  if (sortBy === 'value') {
    sorted = [...records].sort((a, b) => (a.estimatedValue - b.estimatedValue) * direction);
  } else if (sortBy !== 'relevance') {
    const dateOf = (record: ProcurementRecordDto) =>
      sortBy === 'start' ? cachedProcurementStart(record, todayIso) : parseProcurementDate(record.endDate);
    sorted = [...records].sort((a, b) => {
      const left = dateOf(a);
      const right = dateOf(b);
      // Sem data vai para o fim nas duas direções.
      if (!left || !right) return Number(!left) - Number(!right);
      return left.localeCompare(right) * direction;
    });
  }

  const { rows: recordsOnPage, ...paging } = paged(args, sorted, 10, 40);
  return {
    data: {
      today: todayIso,
      collectedAt: collectedAt?.slice(0, 10) ?? null,
      applied,
      ...warningsField(warnings),
      note: 'Valores como publicados no TCE-AC, que tem erros de digitação: desconfie de valor muito fora da curva. Registro com `correction` já está corrigido, e as somas usam o valor certo: cite o publicado. Tipos diferentes não se somam.',
      totalMatched: records.length,
      ...(!approximate && {
        totals: {
          ...presentStats(stats),
          // Com um tipo só, a participação sairia 0% ou 100% por causa do filtro.
          ...(!type && {
            directSharePct: roundOrNull(procurementDirectShare(stats)),
            adesaoSharePct: roundOrNull(procurementAdesaoShare(stats)),
          }),
        },
      }),
      ...(groupBy && {
        groupBy,
        totalGroups: groups.length,
        groups: groups.slice(0, 40).map((group) => ({ key: group.key, ...presentStats(group) })),
      }),
      ...paging,
      records: recordsOnPage.map((record) => presentProcurement(record, names, todayIso)),
    },
    summary: `${plural(records.length, 'registro', 'registros')} do TCE-AC${year ? ` em ${year}` : ''}`,
  };
}

// ── Fornecedores ─────────────────────────────────────────────────────────────

const SUPPLIER_NOTE =
  'O portal não publica CNPJ: grafias diferentes da mesma empresa aparecem separadas. Valor de contrato não é valor pago: CNPJ e pagamentos estão em query_creditors e get_creditor_profile.';

export function presentSupplier(supplier: SupplierSummary, names: OrganizationNames) {
  return {
    name: withoutCpf(supplier.name),
    contracts: supplier.contractCount,
    contractValue: round2(supplier.contractValue),
    activeContracts: supplier.activeContractCount,
    activeContractValue: round2(supplier.activeContractValue),
    otherHirings: supplier.otherCount,
    otherValue: round2(supplier.otherValue),
    organizations: supplier.organizationCount,
    topOrganization: supplier.topOrganizationCode
      ? labelOfCode(supplier.topOrganizationCode, names)
      : supplier.topEntityName,
    topOrganizationSharePct: roundOrNull(supplier.topOrganizationShare),
    years: `${supplier.firstYear}–${supplier.lastYear}`,
    lastContractEnd: supplier.lastContractEnd,
  };
}

const supplierTextCache = new WeakMap<SupplierSummary, string>();

export function searchSuppliers(suppliers: readonly SupplierSummary[], name: string, allowPartial = true) {
  return searchItems(
    suppliers,
    name,
    (supplier) => {
      let text = supplierTextCache.get(supplier);
      if (text === undefined) {
        text = prepareSearchText(supplier.key);
        supplierTextCache.set(supplier, text);
      }
      return text;
    },
    { allowPartial },
  );
}

export async function querySupplierRanking(source: AssistantDataSource, args: Args): Promise<ToolExecutionOutput> {
  const base = await source.suppliers();
  const year = yearArg(args);
  if (year !== undefined && !base.years.includes(year)) {
    throw new FilterError(`Não há registros de ${year}. Anos coletados: ${base.years.join(', ')}.`);
  }
  const organization = textArg(args, 'organization');
  const entity = organization ? requireOrganization(organization, base.orgNameByCode) : null;
  const scoped = await source.suppliers({ organization: entity?.code ?? null, year: year ?? null });
  const search = textArg(args, 'search');
  const found = search ? searchSuppliers(scoped.suppliers, search) : null;
  if (found?.mode === 'partial') {
    throw new FilterError(
      `Nenhum fornecedor contém todos os termos de "${search}". Veja os nomes parecidos e repita com um deles.`,
      found.items.slice(0, 15).map(({ name }) => ({ name: withoutCpf(name) })),
    );
  }
  const pageSize = limitArg(args, 10, 40);
  const result = querySuppliers(
    found ? found.items : scoped.suppliers,
    {
      search: '',
      sort: choiceArg(args, 'sortBy', SUPPLIER_SORTS) ?? 'contractValue',
      onlyWithContracts: false,
      onlyActive: flagArg(args, 'onlyActive'),
      page: pageArg(args),
      pageSize,
    },
    scoped.records,
    source.todayIso,
  );
  return {
    data: {
      today: source.todayIso,
      collectedAt: scoped.collectedAt?.slice(0, 10) ?? null,
      applied: {
        organization: entity ? `${entity.code} — ${entity.name}` : undefined,
        year: year ?? `todos (${base.years.join(', ')})`,
        search,
      },
      note: SUPPLIER_NOTE,
      totals: {
        ...result.totals,
        contractValue: round2(result.totals.contractValue),
        activeContractValue: round2(result.totals.activeContractValue),
        otherValue: round2(result.totals.otherValue),
      },
      top10SharePctBeforeSearch: roundOrNull(supplierConcentration(scoped.suppliers)),
      ...pagingField(pageArg(args, result.pageCount), result.pageCount, pageSize),
      suppliers: result.rows.map((supplier) => presentSupplier(supplier, base.orgNameByCode)),
    },
    summary: plural(result.matched, 'fornecedor', 'fornecedores'),
  };
}

export async function getSupplierProfile(source: AssistantDataSource, args: Args): Promise<ToolExecutionOutput> {
  const name = textArg(args, 'name');
  if (!name) throw new FilterError('Informe o nome do fornecedor.');
  const { suppliers, allRecords, orgNameByCode: names, collectedAt } = await source.suppliers();
  const exact = suppliers.find((supplier) => supplier.key === supplierKey(name));
  const search = exact ? null : searchSuppliers(suppliers, name);
  const candidates = exact ? [exact] : search!.items;
  if (candidates.length === 0) throw new FilterError(`Nenhum fornecedor corresponde a "${name}".`);
  if (candidates.length > 1) {
    // Nome aproximado: a ordem de semelhança vale mais que a de valor.
    const ranked =
      search?.mode === 'partial'
        ? candidates
        : [...candidates].sort((a, b) => b.contractValue + b.otherValue - (a.contractValue + a.otherValue));
    return {
      data: {
        note: `${candidates.length} fornecedores correspondem a "${name}": podem ser grafias da mesma empresa ou empresas diferentes. Repita com o nome completo.`,
        suppliers: ranked.slice(0, 15).map((supplier) => presentSupplier(supplier, names)),
      },
      summary: `${candidates.length} fornecedores possíveis`,
    };
  }

  const supplier = candidates[0]!;
  const records = supplierRecords(allRecords, supplier.key);
  const profile = supplierProfile(records);
  const { rows: recordsOnPage, ...paging } = paged(args, records, 12, 40);
  return {
    data: {
      today: source.todayIso,
      collectedAt: collectedAt?.slice(0, 10) ?? null,
      note: SUPPLIER_NOTE,
      ...warningsField(
        prepareSearchText(supplier.key) === prepareSearchText(name)
          ? []
          : [`O nome mais próximo de "${name}" é "${withoutCpf(supplier.name)}". Confirme que é a empresa procurada.`],
      ),
      supplier: presentSupplier(supplier, names),
      averageContract: roundOrNull(profile.averageContract),
      byOrganization: profile.byOrganization.slice(0, 15).map((row) => ({
        organization: row.code ? labelOfCode(row.code, names) : row.entityName,
        contracts: row.contractCount,
        contractValue: round2(row.contractValue),
        otherHirings: row.otherCount,
        otherValue: round2(row.otherValue),
      })),
      byYear: profile.byYear.map((row) => ({
        year: row.year,
        contracts: row.contractCount,
        contractValue: round2(row.contractValue),
        otherHirings: row.otherCount,
        otherValue: round2(row.otherValue),
      })),
      totalRecords: records.length,
      ...paging,
      records: recordsOnPage.map((record) => presentProcurement(record, names, source.todayIso)),
    },
    summary: `${withoutCpf(supplier.name)}: ${plural(records.length, 'registro', 'registros')}`,
  };
}
