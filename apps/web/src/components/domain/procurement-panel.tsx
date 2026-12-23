'use client';

import {
  ArrowDownIcon,
  ArrowUpIcon,
  ChevronDownIcon,
  ChevronLeftIcon,
  ChevronRightIcon,
  DownloadIcon,
  ExternalLinkIcon,
  SearchIcon,
  XIcon,
} from 'lucide-react';
import { Fragment, memo, useDeferredValue, useMemo, useState, type ReactNode } from 'react';
import { SearchableCombobox } from '@/components/domain/searchable-combobox';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Skeleton } from '@/components/ui/skeleton';
import { formatMoney } from '@/lib/api';
import { CHART_CATEGORICAL, CHART_OTHER, STAGE_COLORS } from '@/lib/chart-palette';
import { compactMoney, formatPercent } from '@/lib/number-format';
import { organizationAcronym } from '@/lib/organization-acronym';
import {
  CONTRACT_EXPIRY_WINDOW_DAYS,
  EMPTY_PROCUREMENT_FILTERS,
  PROCUREMENT_SITUATION_LABELS,
  PROCUREMENT_SITUATIONS,
  PROCUREMENT_TYPES,
  PROCUREMENT_TYPE_META,
  PROCUREMENT_UNMATCHED_KEY,
  PROCUREMENT_VALUE_RANGES,
  aggregateProcurementGroups,
  cachedProcurementSituation,
  cachedProcurementStart,
  countProcurementsBy,
  expiringContracts,
  filterProcurementRecords,
  procurementAdesaoShare,
  procurementDirectShare,
  procurementMonthlySeries,
  procurementProcessCount,
  procurementSavings,
  procurementSuppliersOf,
  procurementSituation,
  procurementStats,
  procurementSuccessRate,
  summarizeProcurementSuppliers,
  todayInRioBranco,
  type ProcurementDto,
  type ProcurementFilters,
  type ProcurementGroupStats,
  type ProcurementMonthGroup,
  type ProcurementPeriod,
  type ProcurementRecordDto,
  type ProcurementSituation,
  type ProcurementValueRange,
} from '@/lib/procurement';
import { readableName } from '@/lib/readable-name';
import { cn } from '@/lib/utils';
import type { BudgetAction, Organization } from '@/types/domain';
import { MicroLabel, Ring, VizBlock, VizEmpty, useChartTooltip } from './execution-visuals';
import { PublishedValueNote } from './published-value-note';
import { YearSelector } from './revenue-panel';

const ALL = 'ALL';
const UNMATCHED = PROCUREMENT_UNMATCHED_KEY;
const PAGE_SIZE = 25;
const RANKING_LIMIT = 12;

const MONTH_LABELS = ['jan', 'fev', 'mar', 'abr', 'mai', 'jun', 'jul', 'ago', 'set', 'out', 'nov', 'dez'];
const MONTH_NAMES = [
  'janeiro',
  'fevereiro',
  'março',
  'abril',
  'maio',
  'junho',
  'julho',
  'agosto',
  'setembro',
  'outubro',
  'novembro',
  'dezembro',
];

const PERIOD_OPTIONS: { value: ProcurementPeriod; label: string }[] = [
  { value: 'ALL', label: 'Período: ano todo' },
  { value: 'Q1', label: '1º trimestre' },
  { value: 'Q2', label: '2º trimestre' },
  { value: 'Q3', label: '3º trimestre' },
  { value: 'Q4', label: '4º trimestre' },
  ...MONTH_NAMES.map((name, i) => ({
    value: `M${i + 1}` as ProcurementPeriod,
    label: name.charAt(0).toUpperCase() + name.slice(1),
  })),
];

/** Situações das licitações, na ordem e nas cores das barras. */
const BID_SITUATIONS: { id: ProcurementSituation; color: string }[] = [
  { id: 'HOMOLOGADA', color: CHART_CATEGORICAL[2] },
  { id: 'EM_ANDAMENTO', color: CHART_CATEGORICAL[0] },
  { id: 'FRACASSADA_DESERTA', color: CHART_CATEGORICAL[3] },
  { id: 'REVOGADA_ANULADA', color: CHART_CATEGORICAL[7] },
];

const MONTH_GROUPS: { id: ProcurementMonthGroup; label: string; color: string }[] = [
  { id: 'licitacao', label: 'Licitações (estimado)', color: CHART_CATEGORICAL[0] },
  { id: 'adesao', label: 'Adesões (carona)', color: CHART_CATEGORICAL[3] },
  { id: 'direta', label: 'Contratação direta', color: CHART_CATEGORICAL[1] },
  { id: 'contrato', label: 'Contratos', color: CHART_CATEGORICAL[2] },
];

type RankingMetric = 'licitado' | 'contratado' | 'adesao' | 'direta' | 'processos';

const RANKING_METRICS: { id: RankingMetric; label: string }[] = [
  { id: 'contratado', label: 'Contratado' },
  { id: 'licitado', label: 'Licitado' },
  { id: 'adesao', label: 'Adesão' },
  { id: 'direta', label: 'Contratação direta' },
  { id: 'processos', label: 'Nº de processos' },
];

function rankingValue(stats: ProcurementGroupStats, metric: RankingMetric): number {
  switch (metric) {
    case 'licitado':
      return stats.licitacao.value;
    case 'contratado':
      return stats.contratos.value;
    case 'adesao':
      return stats.adesao.value;
    case 'direta':
      return stats.direct.value;
    default:
      return procurementProcessCount(stats);
  }
}

type OrgSortKey =
  | 'name'
  | 'budget'
  | 'licitado'
  | 'exito'
  | 'economia'
  | 'contratado'
  | 'adesao'
  | 'direta'
  | 'peso'
  | 'processos';

type RecordSort = 'value' | 'date' | 'organization';

interface BudgetSlice {
  updatedBudget: number;
  committed: number;
  liquidated: number;
}

function formatCollectedAt(iso: string | null) {
  if (!iso) return 'não coletado';
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return iso;
  return new Intl.DateTimeFormat('pt-BR', {
    dateStyle: 'short',
    timeStyle: 'short',
    timeZone: 'America/Rio_Branco',
  }).format(date);
}

function formatIsoDate(iso: string) {
  const [y, m, d] = iso.split('-');
  return `${d}/${m}/${y}`;
}

function countLabel(n: number, singular: string, plural: string) {
  return `${n.toLocaleString('pt-BR')} ${n === 1 ? singular : plural}`;
}

function exportCsv(rows: ProcurementRecordDto[], year: number, todayIso: string) {
  const header = [
    'Tipo',
    'Numero',
    'Processo',
    'Codigo_Orgao',
    'Codigo_Unidade',
    'Entidade_TCE',
    'Modalidade_Natureza',
    'Objeto',
    'Fornecedor_Gerenciador',
    'Situacao',
    'Fase',
    'Status',
    'Valor_Estimado_ou_Contrato',
    'Valor_Adjudicado',
    'Valor_publicado_se_corrigido',
    'Data_Inicio',
    'Data_Fim',
    'Link_TCE',
  ];
  const escape = (v: unknown) => {
    const s = String(v ?? '').replace(/\r?\n/g, ' ').replace(/"/g, '""');
    return `"${s}"`;
  };
  const lines = [
    header.join(';'),
    ...rows.map((r) => {
      const situation = procurementSituation(r, todayIso);
      return [
        PROCUREMENT_TYPE_META[r.type].label,
        r.number,
        r.processNumber ?? '',
        r.organizationCode ?? '',
        r.unitCode ?? '',
        r.entityName,
        r.modality ?? '',
        r.object ?? '',
        procurementSuppliersOf(r).join(' | '),
        situation ? PROCUREMENT_SITUATION_LABELS[situation] : '',
        r.phase ?? '',
        r.status ?? '',
        r.estimatedValue.toFixed(2).replace('.', ','),
        r.adjudicatedValue.toFixed(2).replace('.', ','),
        r.correction ? r.correction.published.toFixed(2).replace('.', ',') : '',
        r.startDate ?? '',
        r.endDate ?? '',
        r.detailUrl ?? '',
      ]
        .map(escape)
        .join(';');
    }),
  ];
  const blob = new Blob(['﻿' + lines.join('\n')], { type: 'text/csv;charset=utf-8;' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = `licitacoes-contratos-${year}.csv`;
  a.click();
  URL.revokeObjectURL(url);
}

// ── Peças ────────────────────────────────────────────────────────────────────

export function KpiCell({
  label,
  value,
  detail,
  ring,
  ringColor,
  title,
  benchmark,
  muted,
}: {
  label: string;
  value: string;
  detail: ReactNode;
  ring?: number | null;
  ringColor?: string;
  title?: string;
  /** Referência do estado inteiro, quando há um órgão escolhido. */
  benchmark?: string | null;
  /** Indicador que não se aplica ao tipo filtrado. */
  muted?: boolean;
}) {
  return (
    <div
      title={muted ? `${title ? `${title} ` : ''}Não se aplica ao tipo de processo filtrado.` : title}
      className={cn(muted && 'opacity-40')}
    >
      <MicroLabel>{label}</MicroLabel>
      <div className="mt-1.5 flex items-center gap-2">
        {ring != null ? <Ring value={ring} size={22} width={4} color={ringColor} /> : null}
        <div className="whitespace-nowrap text-[14px] font-semibold tracking-tight tabular-nums sm:text-[17px]">
          {value}
        </div>
      </div>
      <div className="mt-1.5 line-clamp-2 text-[13px] leading-snug text-[#4a504b] tabular-nums">{detail}</div>
      {benchmark ? (
        <div className="mt-1 text-[12px] font-medium text-marca-escura tabular-nums">{benchmark}</div>
      ) : null}
    </div>
  );
}

function SortHeader({
  label,
  sortKey,
  current,
  direction,
  onSort,
  align = 'right',
  title,
}: {
  label: string;
  sortKey: OrgSortKey;
  current: OrgSortKey;
  direction: 'asc' | 'desc';
  onSort: (key: OrgSortKey) => void;
  align?: 'left' | 'right';
  title?: string;
}) {
  const active = current === sortKey;
  return (
    <th className={cn('px-3 py-2.5', align === 'right' ? 'text-right' : 'text-left')} title={title}>
      <button
        type="button"
        onClick={() => onSort(sortKey)}
        aria-sort={active ? (direction === 'asc' ? 'ascending' : 'descending') : undefined}
        className={cn(
          'inline-flex items-center gap-1 uppercase tracking-wide hover:text-[#141714]',
          active && 'text-[#141714]',
        )}
      >
        {label}
        {active ? (
          direction === 'asc' ? (
            <ArrowUpIcon className="size-3" />
          ) : (
            <ArrowDownIcon className="size-3" />
          )
        ) : null}
      </button>
    </th>
  );
}

// ── Painel ───────────────────────────────────────────────────────────────────

const EMPTY_ACTIONS: BudgetAction[] = [];
const EMPTY_ORGANIZATIONS: Organization[] = [];

interface ProcurementPanelProps {
  data: ProcurementDto | undefined;
  error: string | null;
  /** Ações e cadastro do exercício carregado no cabeçalho (dotação e nomes). */
  actions: BudgetAction[];
  organizations: Organization[];
  /**
   * Exercício do QDD carregado no cabeçalho. A dotação só entra quando ele é o ano
   * mostrado na aba: cruzar contratos de 2022 com a dotação de 2026 enganaria.
   */
  budgetYear: number | null;
  /** Ano escolhido no seletor da aba (`null` = o padrão da rota). */
  selectedYear: number | null;
  onYearChange: (year: number) => void;
  pagePadding: string;
  onOpenBudgetOrganization: (organizationCode: string, unitCode?: string | null) => void;
}

export const ProcurementPanel = memo(function ProcurementPanel({
  data,
  error,
  actions: headerActions,
  organizations: headerOrganizations,
  budgetYear,
  selectedYear,
  onYearChange,
  pagePadding,
  onOpenBudgetOrganization,
}: ProcurementPanelProps) {
  // O ano da aba é independente do exercício do cabeçalho (seção 7.9): dotação e
  // cadastro do cabeçalho só valem quando os dois anos coincidem. Fora disso, os
  // nomes vêm da própria rota (catálogo do ano ou do ano mais próximo).
  const budgetAvailable = data != null && budgetYear === data.year;
  const actions = useMemo(() => (budgetAvailable ? headerActions : EMPTY_ACTIONS), [budgetAvailable, headerActions]);
  const organizations = useMemo(
    () => (budgetAvailable ? headerOrganizations : EMPTY_ORGANIZATIONS),
    [budgetAvailable, headerOrganizations],
  );
  const [filters, setFilters] = useState<ProcurementFilters>(EMPTY_PROCUREMENT_FILTERS);
  const [page, setPage] = useState(1);
  const [expandedOrgs, setExpandedOrgs] = useState<Record<string, boolean>>({});
  const [rankingMetric, setRankingMetric] = useState<RankingMetric>('contratado');
  const [orgSort, setOrgSort] = useState<{ key: OrgSortKey; direction: 'asc' | 'desc' }>({
    key: 'contratado',
    direction: 'desc',
  });
  const [recordSort, setRecordSort] = useState<RecordSort>('value');
  // Fixado na montagem: a vigência dos contratos é medida contra hoje em Rio Branco.
  const [todayIso] = useState(() => todayInRioBranco());

  // Trocar o ano limpa os filtros (checklist, item 5): órgão, unidade e
  // modalidade de um ano podem não existir no outro. Ajuste no render, sem efeito.
  const [filtersYear, setFiltersYear] = useState<number | null>(data?.year ?? null);
  if (data && data.year !== filtersYear) {
    setFiltersYear(data.year);
    if (filtersYear !== null) {
      setFilters(EMPTY_PROCUREMENT_FILTERS);
      setPage(1);
      setExpandedOrgs({});
    }
  }

  // A busca filtra ~8 mil registros: o campo responde na hora e o recorte vem logo depois.
  const deferredSearch = useDeferredValue(filters.search);
  const activeFilters = useMemo(() => ({ ...filters, search: deferredSearch }), [filters, deferredSearch]);

  const year = data?.year ?? new Date().getFullYear();
  const records = data?.records;

  const updateFilters = (patch: Partial<ProcurementFilters>) => {
    setFilters((prev) => {
      const next = { ...prev, ...patch };
      // Cascata: trocar o órgão limpa a unidade.
      if ('organization' in patch && patch.organization !== prev.organization) next.unit = ALL;
      return next;
    });
    setPage(1);
  };

  const toggleOrganization = (code: string) => {
    updateFilters({ organization: filters.organization === code ? ALL : code });
  };

  // ── Nomes e orçamento do QDD ──
  const orgNameByCode = useMemo(() => {
    const map = new Map(organizations.map((o) => [o.code, o.name]));
    for (const o of data?.byOrganization ?? []) {
      if (o.organizationCode && !map.has(o.organizationCode)) map.set(o.organizationCode, o.organizationName);
    }
    return map;
  }, [organizations, data]);

  const unitNameByKey = useMemo(() => {
    const map = new Map<string, string>();
    for (const org of organizations) {
      for (const unit of org.units) map.set(`${org.code}/${unit.code}`, unit.name);
    }
    for (const org of data?.byOrganization ?? []) {
      if (!org.organizationCode) continue;
      for (const unit of org.units) {
        if (!unit.unitCode || unit.unitCode === '001') continue;
        const key = `${org.organizationCode}/${unit.unitCode}`;
        if (!map.has(key)) map.set(key, unit.unitName);
      }
    }
    return map;
  }, [organizations, data]);

  const { budgetByOrg, budgetByUnit } = useMemo(() => {
    const byOrg = new Map<string, BudgetSlice>();
    const byUnit = new Map<string, BudgetSlice>();
    const add = (map: Map<string, BudgetSlice>, key: string, action: BudgetAction) => {
      const cur = map.get(key) ?? { updatedBudget: 0, committed: 0, liquidated: 0 };
      cur.updatedBudget += action.totals.updatedBudget;
      cur.committed += action.totals.committed;
      cur.liquidated += action.totals.liquidated;
      map.set(key, cur);
    };
    for (const action of actions) {
      add(byOrg, action.organizationCode, action);
      add(byUnit, `${action.organizationCode}/${action.unitCode}`, action);
    }
    return { budgetByOrg: byOrg, budgetByUnit: byUnit };
  }, [actions]);

  const orgLabel = (code: string) => {
    const name = orgNameByCode.get(code) ?? `Órgão ${code}`;
    return { acronym: organizationAcronym(code, name), name: readableName(name) };
  };

  const unitLabel = (orgCode: string, unitCode: string | null) => {
    if (!unitCode || unitCode === '001') return 'Administração direta';
    return readableName(unitNameByKey.get(`${orgCode}/${unitCode}`) ?? `Unidade ${unitCode}`);
  };

  // ── Recortes ──
  const filtered = useMemo(
    () => (records ? filterProcurementRecords(records, activeFilters, year, todayIso) : []),
    [records, activeFilters, year, todayIso],
  );

  /** Sem o filtro de órgão/unidade: base do ranking e da tabela comparativa. */
  const filteredAllOrgs = useMemo(
    () => (records ? filterProcurementRecords(records, activeFilters, year, todayIso, ['organization', 'unit']) : []),
    [records, activeFilters, year, todayIso],
  );

  const typeCounts = useMemo(() => {
    if (!records) return new Map<string, number>();
    const base = filterProcurementRecords(records, activeFilters, year, todayIso, ['type']);
    return new Map(countProcurementsBy(base, (r) => r.type).map((c) => [c.key, c.count]));
  }, [records, activeFilters, year, todayIso]);

  const organizationOptions = useMemo(() => {
    const counts = new Map(
      countProcurementsBy(filteredAllOrgs, (r) => r.organizationCode ?? UNMATCHED).map((c) => [c.key, c.count]),
    );
    const codes = new Set(counts.keys());
    if (filters.organization !== ALL) codes.add(filters.organization);
    const items = [...codes]
      .filter((code) => code !== UNMATCHED)
      .map((code) => {
        const { acronym, name } = orgLabel(code);
        return { value: code, label: `${acronym} · ${name} (${(counts.get(code) ?? 0).toLocaleString('pt-BR')})`, acronym };
      })
      .sort((a, b) => a.acronym.localeCompare(b.acronym, 'pt-BR'))
      .map(({ value, label }) => ({ value, label }));
    if (codes.has(UNMATCHED)) {
      items.push({ value: UNMATCHED, label: `Sem vínculo no QDD (${(counts.get(UNMATCHED) ?? 0).toLocaleString('pt-BR')})` });
    }
    return [{ value: ALL, label: 'Órgão: todos' }, ...items];
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [filteredAllOrgs, filters.organization, orgNameByCode]);

  const unitOptions = useMemo(() => {
    if (!records || filters.organization === ALL || filters.organization === UNMATCHED) {
      return [{ value: ALL, label: 'Unidade: todas' }];
    }
    const base = filterProcurementRecords(records, activeFilters, year, todayIso, ['unit']);
    const counts = countProcurementsBy(base, (r) => r.unitCode ?? '001');
    return [
      { value: ALL, label: 'Unidade: todas' },
      ...counts.map((c) => ({
        value: c.key,
        label: `${c.key} · ${unitLabel(filters.organization, c.key)} (${c.count.toLocaleString('pt-BR')})`,
      })),
    ];
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [records, activeFilters, year, todayIso, unitNameByKey]);

  const modalityOptions = useMemo(() => {
    if (!records) return [{ value: ALL, label: 'Modalidade: todas' }];
    const base = filterProcurementRecords(records, activeFilters, year, todayIso, ['modality']);
    const counts = countProcurementsBy(base, (r) => r.modality);
    return [
      { value: ALL, label: 'Modalidade: todas' },
      ...counts.map((c) => ({ value: c.key, label: `${c.key} (${c.count.toLocaleString('pt-BR')})` })),
    ];
  }, [records, activeFilters, year, todayIso]);

  const situationOptions = useMemo(() => {
    if (!records) return [{ value: ALL, label: 'Situação: todas' }];
    const base = filterProcurementRecords(records, activeFilters, year, todayIso, ['situation']);
    const counts = new Map(
      countProcurementsBy(base, (r) => cachedProcurementSituation(r, todayIso)).map((c) => [c.key, c.count]),
    );
    return [
      { value: ALL, label: 'Situação: todas' },
      ...PROCUREMENT_SITUATIONS.filter((s) => counts.has(s) || filters.situation === s).map((s) => ({
        value: s,
        label: `${PROCUREMENT_SITUATION_LABELS[s]} (${(counts.get(s) ?? 0).toLocaleString('pt-BR')})`,
      })),
    ];
  }, [records, activeFilters, year, todayIso]);

  // ── Indicadores ──
  const stats = useMemo(() => procurementStats(filtered, todayIso), [filtered, todayIso]);
  const stateStats = useMemo(() => procurementStats(filteredAllOrgs, todayIso), [filteredAllOrgs, todayIso]);
  const stateSupplierCount = useMemo(
    () => summarizeProcurementSuppliers(filteredAllOrgs).suppliers.length,
    [filteredAllOrgs],
  );
  const totalBudget = useMemo(
    () => [...budgetByOrg.values()].reduce((acc, b) => acc + b.updatedBudget, 0),
    [budgetByOrg],
  );
  const supplierSummary = useMemo(() => summarizeProcurementSuppliers(filtered), [filtered]);
  const monthly = useMemo(() => procurementMonthlySeries(filtered, year), [filtered, year]);
  // O alerta é sobre hoje, não sobre o ano escolhido: entram também os contratos de
  // outros anos ainda vigentes, com os mesmos filtros (menos o período, que é do ano).
  const otherYearsActive = useMemo(
    () =>
      data?.activeContractsOtherYears
        ? filterProcurementRecords(data.activeContractsOtherYears, activeFilters, year, todayIso, ['period'])
        : [],
    [data, activeFilters, year, todayIso],
  );
  const expiring = useMemo(
    () => expiringContracts([...filtered, ...otherYearsActive], todayIso),
    [filtered, otherYearsActive, todayIso],
  );

  const orgGroups = useMemo(
    () => aggregateProcurementGroups(filteredAllOrgs, (r) => r.organizationCode ?? UNMATCHED, todayIso),
    [filteredAllOrgs, todayIso],
  );

  const unitGroupsByOrg = useMemo(() => {
    const groups = aggregateProcurementGroups(
      filteredAllOrgs,
      (r) => (r.organizationCode ? `${r.organizationCode}/${r.unitCode ?? '001'}` : `${UNMATCHED}/${r.entityName}`),
      todayIso,
    );
    const byOrg = new Map<string, ProcurementGroupStats[]>();
    for (const g of groups.values()) {
      const orgKey = g.key.slice(0, g.key.indexOf('/'));
      const list = byOrg.get(orgKey) ?? [];
      list.push(g);
      byOrg.set(orgKey, list);
    }
    return byOrg;
  }, [filteredAllOrgs, todayIso]);

  const orgRows = useMemo(() => {
    const rows = [...orgGroups.values()].map((g) => {
      const code = g.key === UNMATCHED ? null : g.key;
      const budget = code ? budgetByOrg.get(code) ?? null : null;
      const savings = procurementSavings(g);
      return {
        key: g.key,
        code,
        label: code ? orgLabel(code) : { acronym: '', name: 'Sem vínculo no QDD' },
        stats: g,
        budget,
        successRate: procurementSuccessRate(g),
        savings,
        directShare: procurementDirectShare(g),
        adesaoShare: procurementAdesaoShare(g),
        weight: budget && budget.updatedBudget > 0 ? (g.contratos.value / budget.updatedBudget) * 100 : null,
        processes: procurementProcessCount(g),
      };
    });
    const sign = orgSort.direction === 'asc' ? 1 : -1;
    const num = (v: number | null) => (v == null ? -Infinity : v);
    rows.sort((a, b) => {
      if (a.code === null && b.code !== null) return 1;
      if (b.code === null && a.code !== null) return -1;
      let diff = 0;
      switch (orgSort.key) {
        case 'name':
          diff = a.label.acronym.localeCompare(b.label.acronym, 'pt-BR');
          break;
        case 'budget':
          diff = num(a.budget?.updatedBudget ?? null) - num(b.budget?.updatedBudget ?? null);
          break;
        case 'licitado':
          diff = a.stats.licitacao.value - b.stats.licitacao.value;
          break;
        case 'exito':
          diff = num(a.successRate) - num(b.successRate);
          break;
        case 'economia':
          diff = num(a.savings.rate) - num(b.savings.rate);
          break;
        case 'contratado':
          diff = a.stats.contratos.value - b.stats.contratos.value;
          break;
        case 'adesao':
          diff = num(a.adesaoShare) - num(b.adesaoShare);
          break;
        case 'direta':
          diff = num(a.directShare) - num(b.directShare);
          break;
        case 'peso':
          diff = num(a.weight) - num(b.weight);
          break;
        case 'processos':
          diff = a.processes - b.processes;
          break;
      }
      return diff * sign || a.label.acronym.localeCompare(b.label.acronym, 'pt-BR');
    });
    return rows;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [orgGroups, budgetByOrg, orgSort, orgNameByCode]);

  const ranking = useMemo(() => {
    const rows = [...orgGroups.values()]
      .filter((g) => g.key !== UNMATCHED)
      .map((g) => ({ key: g.key, value: rankingValue(g, rankingMetric), stats: g }))
      .filter((r) => r.value > 0)
      .sort((a, b) => b.value - a.value);
    const top = rows.slice(0, RANKING_LIMIT);
    const selected = filters.organization;
    if (selected !== ALL && !top.some((r) => r.key === selected)) {
      const extra = rows.find((r) => r.key === selected);
      if (extra) top.push(extra);
    }
    const restRows = rows.filter((r) => !top.includes(r));
    const selectedIndex = selected === ALL ? -1 : rows.findIndex((r) => r.key === selected);
    const total = rows.reduce((acc, r) => acc + r.value, 0);
    return {
      top,
      rest: { count: restRows.length, value: restRows.reduce((acc, r) => acc + r.value, 0) },
      total,
      selectedRank:
        selectedIndex >= 0
          ? { key: rows[selectedIndex].key, value: rows[selectedIndex].value, position: selectedIndex + 1 }
          : null,
    };
  }, [orgGroups, rankingMetric, filters.organization]);

  const sortedRecords = useMemo(() => {
    const list = [...filtered];
    if (recordSort === 'value') list.sort((a, b) => b.estimatedValue - a.estimatedValue);
    else if (recordSort === 'date') {
      const key = (r: ProcurementRecordDto) => cachedProcurementStart(r, todayIso) ?? '';
      list.sort((a, b) => key(b).localeCompare(key(a)));
    } else {
      list.sort(
        (a, b) =>
          (a.organizationCode ?? 'zzz').localeCompare(b.organizationCode ?? 'zzz') ||
          (a.unitCode ?? '').localeCompare(b.unitCode ?? '') ||
          b.estimatedValue - a.estimatedValue,
      );
    }
    return list;
  }, [filtered, recordSort, todayIso]);

  const totalPages = Math.max(1, Math.ceil(sortedRecords.length / PAGE_SIZE));
  const safePage = Math.min(page, totalPages);
  const pageRecords = sortedRecords.slice((safePage - 1) * PAGE_SIZE, safePage * PAGE_SIZE);

  const hasFilters =
    filters.type !== ALL ||
    filters.organization !== ALL ||
    filters.unit !== ALL ||
    filters.modality !== ALL ||
    filters.situation !== ALL ||
    filters.period !== ALL ||
    filters.valueRange !== ALL ||
    filters.search.trim() !== '';

  // ── Seletor de ano da aba (independente do exercício do cabeçalho) ──
  const years = data?.availableYears ?? [];
  const shownYear = selectedYear ?? data?.year ?? null;
  const loadingYear = data != null && selectedYear != null && selectedYear !== data.year ? selectedYear : null;
  const catalogNote =
    data && data.catalogYear != null && data.catalogYear !== data.year
      ? `Sem QDD de ${data.year}: órgãos pelo cadastro de ${data.catalogYear} (aproximação).`
      : null;
  const yearBar =
    years.length > 0 && shownYear != null ? (
      <YearSelector
        label="Ano das licitações"
        years={years}
        value={shownYear}
        onChange={(next) => {
          // Clicar no ano já mostrado não reconsulta a rota.
          if (next !== shownYear) onYearChange(next);
        }}
        pagePadding={pagePadding}
        note={loadingYear != null && !error ? `Carregando ${loadingYear}…` : catalogNote}
      />
    ) : null;

  // ── Estados ──
  if (error) {
    return (
      <>
        {yearBar}
        <div className={cn('py-10', pagePadding)}>
          <VizEmpty>
            Não foi possível carregar as licitações ({error}). Confira se o coletor{' '}
            <code className="font-mono text-xs">npm run collect:procurements</code> já gravou o ano.
          </VizEmpty>
        </div>
      </>
    );
  }

  if (data === undefined) {
    return (
      <div className={cn('space-y-6 py-8', pagePadding)}>
        <Skeleton className="h-12 w-full" />
        <Skeleton className="h-24 w-full" />
        <div className="grid gap-6 xl:grid-cols-2">
          <Skeleton className="h-72 w-full" />
          <Skeleton className="h-72 w-full" />
        </div>
      </div>
    );
  }

  if (data.totalCount === 0) {
    return (
      <>
        {yearBar}
        <div className={cn('py-10', pagePadding)}>
          <VizEmpty>
            Nenhum registro de licitação ou contrato coletado para {data.year}. Execute{' '}
            <code className="font-mono text-xs">npm run collect:procurements -- --ano={data.year}</code> para
            carregar os dados do TCE-AC.
          </VizEmpty>
        </div>
      </>
    );
  }

  const selectedOrg =
    filters.organization !== ALL && filters.organization !== UNMATCHED ? filters.organization : null;
  const selectedBudget = selectedOrg
    ? filters.unit !== ALL
      ? budgetByUnit.get(`${selectedOrg}/${filters.unit}`) ?? null
      : budgetByOrg.get(selectedOrg) ?? null
    : null;

  const selectedRank = ranking.selectedRank;
  const stateSuccessRate = procurementSuccessRate(stateStats);
  const stateSavingsAll = procurementSavings(stateStats);
  const stateDirect = procurementDirectShare(stateStats);
  const stateAdesao = procurementAdesaoShare(stateStats);
  // Referência do estado (todos os órgãos, demais filtros iguais) para comparar o órgão.
  const stateSuccess = procurementSuccessRate(stateStats);
  const stateSavings = procurementSavings(stateStats);
  const stateDirectShare = procurementDirectShare(stateStats);
  const shareOfState = (part: number, whole: number) =>
    whole > 0 ? `${formatPercent((part / whole) * 100)} do estado` : null;
  const vsState = (rate: number | null) => (rate == null ? null : `Estado: ${formatPercent(rate)}`);
  const bench = selectedOrg || filters.organization === UNMATCHED;
  const t = filters.type;
  const relevant = {
    licitacao: t === ALL || t === 'LICITACAO',
    contratos: t === ALL || t === 'CONTRATO',
    direta: t === ALL || t === 'LICITACAO' || t === 'DISPENSA' || t === 'INEXIGIBILIDADE' || t === 'ADESAO',
    fornecedores: t === ALL || ['CONTRATO', 'DISPENSA', 'INEXIGIBILIDADE', 'ADESAO', 'EQUIVALENTE_CONTRATO'].includes(t),
  };
  const successRate = procurementSuccessRate(stats);
  const savings = procurementSavings(stats);
  const directShare = procurementDirectShare(stats);
  const adesaoShare = procurementAdesaoShare(stats);
  const closedBids = stats.licitacao.homologated + stats.licitacao.failed + stats.licitacao.cancelled;
  const top5 = supplierSummary.suppliers.slice(0, 5).reduce((acc, s) => acc + s.value, 0);
  const top5Share = supplierSummary.totalValue > 0 ? (top5 / supplierSummary.totalValue) * 100 : null;

  return (
    <div className="pb-12">
      {yearBar}
      {/* Linha de filtros: vale para régua, gráficos e tabelas da aba. */}
      <div
        className={cn(
          'orcamento-filters flex flex-wrap items-center gap-2.5 border-b border-[#e1e3dd] py-3.5',
          pagePadding,
        )}
      >
        <div className="relative w-52 max-w-full">
          <SearchIcon className="pointer-events-none absolute left-2.5 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" />
          <Input
            value={filters.search}
            onChange={(e) => updateFilters({ search: e.target.value })}
            placeholder="Objeto, fornecedor, nº…"
            aria-label="Buscar licitações e contratos"
            className="pl-8"
          />
        </div>
        <SearchableCombobox
          className="relative w-44 min-w-0"
          value={filters.organization}
          onChange={(v) => updateFilters({ organization: v })}
          placeholder="Órgão: todos"
          items={organizationOptions}
        />
        <SearchableCombobox
          className="relative w-40 min-w-0"
          value={filters.unit}
          onChange={(v) => updateFilters({ unit: v })}
          placeholder="Unidade: todas"
          items={unitOptions}
          disabled={unitOptions.length <= 1}
        />
        <SearchableCombobox
          className="relative w-40 min-w-0"
          value={filters.modality}
          onChange={(v) => updateFilters({ modality: v })}
          placeholder="Modalidade: todas"
          items={modalityOptions}
        />
        <SearchableCombobox
          className="relative w-36 min-w-0"
          value={filters.situation}
          onChange={(v) => updateFilters({ situation: v as ProcurementFilters['situation'] })}
          placeholder="Situação: todas"
          items={situationOptions}
        />
        <SearchableCombobox
          className="relative w-36 min-w-0"
          value={filters.period}
          onChange={(v) => updateFilters({ period: v as ProcurementPeriod })}
          placeholder="Período: ano todo"
          items={PERIOD_OPTIONS}
        />
        <SearchableCombobox
          className="relative w-36 min-w-0"
          value={filters.valueRange}
          onChange={(v) => updateFilters({ valueRange: v as ProcurementValueRange })}
          placeholder="Valor: todos"
          items={PROCUREMENT_VALUE_RANGES.map((r) => ({ value: r.id, label: r.label }))}
        />
        <Button
          variant={hasFilters ? 'destructive' : 'ghost'}
          onClick={() => {
            setFilters(EMPTY_PROCUREMENT_FILTERS);
            setPage(1);
          }}
          disabled={!hasFilters}
          className="text-[13.5px]"
        >
          Limpar
        </Button>
        <span className="min-w-0 flex-1 basis-0 truncate text-right text-[13px] text-[#80857f]">
          {filtered.length.toLocaleString('pt-BR')} de {data.totalCount.toLocaleString('pt-BR')} registros · coleta{' '}
          {formatCollectedAt(data.collectedAt)}
        </span>
      </div>

      {/* Tipos de processo (contagens com os demais filtros aplicados). */}
      <div className={cn('flex flex-wrap items-center gap-2 border-b border-[#e1e3dd] py-3', pagePadding)}>
        {(['ALL', ...PROCUREMENT_TYPES] as const).map((type) => {
          const active = filters.type === type;
          const count =
            type === 'ALL'
              ? [...typeCounts.values()].reduce((acc, n) => acc + n, 0)
              : typeCounts.get(type) ?? 0;
          return (
            <button
              key={type}
              type="button"
              aria-pressed={active}
              onClick={() => updateFilters({ type: type as ProcurementFilters['type'] })}
              className={cn(
                'border px-3 py-1.5 text-[13px] tabular-nums transition-colors',
                active
                  ? 'border-marca-escura bg-marca-escura font-semibold text-marca-contraste'
                  : 'border-[#d5d8d0] bg-white text-[#2f3530] hover:border-[#9ea59d]',
                !active && count === 0 && 'text-[#a3a8a2]',
              )}
            >
              {type === 'ALL' ? 'Todos' : PROCUREMENT_TYPE_META[type].shortLabel} ({count.toLocaleString('pt-BR')})
            </button>
          );
        })}
      </div>

      {/* Perfil do órgão escolhido: cruza as contratações com o orçamento dele. */}
      {selectedOrg ? (
        <section
          aria-label="Órgão selecionado"
          className={cn('flex flex-wrap items-center gap-x-8 gap-y-3 border-b border-[#e1e3dd] py-4', pagePadding)}
        >
          <div className="min-w-0">
            <MicroLabel>
              Órgão {selectedOrg}
              {filters.unit !== ALL ? ` · unidade ${filters.unit}` : ''}
            </MicroLabel>
            <div className="mt-1 flex items-baseline gap-2">
              <span className="text-[22px] font-bold tracking-tight text-marca-escura">
                {orgLabel(selectedOrg).acronym}
              </span>
              <span className="truncate text-[14px] text-[#2f3530]">
                {filters.unit !== ALL ? unitLabel(selectedOrg, filters.unit) : orgLabel(selectedOrg).name}
              </span>
            </div>
          </div>
          {selectedBudget ? (
            <>
              <div>
                <MicroLabel>Dotação atualizada</MicroLabel>
                <div className="mt-1 text-[15px] font-semibold tabular-nums">
                  {formatMoney(selectedBudget.updatedBudget)}
                </div>
              </div>
              <div>
                <MicroLabel>Empenhado</MicroLabel>
                <div className="mt-1 text-[15px] font-semibold tabular-nums">
                  {formatMoney(selectedBudget.committed)}{' '}
                  <span className="text-[12px] font-normal text-[#4a504b]">
                    {formatPercent(
                      selectedBudget.updatedBudget > 0
                        ? (selectedBudget.committed / selectedBudget.updatedBudget) * 100
                        : 0,
                    )}
                  </span>
                </div>
              </div>
              <div title="Valor dos contratos firmados no exercício dividido pela dotação atualizada do QDD. Indicativo: um contrato pode cobrir mais de um exercício.">
                <MicroLabel>Contratos ÷ dotação</MicroLabel>
                <div className="mt-1 text-[15px] font-semibold tabular-nums">
                  {selectedBudget.updatedBudget > 0
                    ? formatPercent((stats.contratos.value / selectedBudget.updatedBudget) * 100)
                    : '—'}
                </div>
              </div>
            </>
          ) : (
            <span className="text-[13px] text-[#80857f]">
              {budgetAvailable
                ? `Sem dotação no QDD de ${data.year} para este recorte.`
                : `A dotação aparece com o exercício ${data.year} escolhido no cabeçalho.`}
            </span>
          )}
          <div className="ml-auto flex gap-2">
            <Button
              variant="outline"
              size="sm"
              onClick={() => onOpenBudgetOrganization(selectedOrg, filters.unit !== ALL ? filters.unit : null)}
            >
              Ver execução orçamentária
            </Button>
            <Button variant="ghost" size="sm" onClick={() => updateFilters({ organization: ALL })}>
              <XIcon className="size-3.5" />
              Todos os órgãos
            </Button>
          </div>
        </section>
      ) : null}

      {/* Régua de indicadores do recorte. */}
      <section
        aria-label="Indicadores de licitações e contratos"
        className={cn('orcamento-kpis grid gap-y-6 border-b border-[#e1e3dd] bg-[#f5f6f2] py-6', pagePadding)}
      >
        <KpiCell
          label="Licitado (estimado)"
          value={formatMoney(stats.licitacao.value)}
          detail={`${countLabel(stats.licitacao.count, 'licitação', 'licitações')} · ${stats.licitacao.inProgress.toLocaleString('pt-BR')} em andamento`}
          benchmark={bench ? shareOfState(stats.licitacao.value, stateStats.licitacao.value) : null}
          muted={!relevant.licitacao}
        />
        <KpiCell
          label="Taxa de êxito"
          value={successRate == null ? '—' : formatPercent(successRate)}
          ring={successRate}
          ringColor={CHART_CATEGORICAL[2]}
          detail={`${stats.licitacao.homologated.toLocaleString('pt-BR')} homologadas de ${closedBids.toLocaleString('pt-BR')} encerradas`}
          title={`Homologadas ÷ (homologadas + fracassadas ou desertas + revogadas ou anuladas). Fracassadas ou desertas: ${stats.licitacao.failed}; revogadas ou anuladas: ${stats.licitacao.cancelled}. As em andamento ficam fora da base.`}
          benchmark={bench ? vsState(stateSuccess) : null}
          muted={!relevant.licitacao}
        />
        <KpiCell
          label="Economia nas homologadas"
          value={savings.rate == null ? '—' : formatMoney(savings.value)}
          ring={savings.rate}
          ringColor={STAGE_COLORS.paid}
          detail={
            savings.rate == null
              ? 'sem homologada com valor adjudicado'
              : `${formatPercent(savings.rate)} do estimado · ${countLabel(stats.licitacao.savingsSample, 'licitação', 'licitações')}`
          }
          title={`Estimado − adjudicado das licitações homologadas. ${stats.licitacao.savingsExcluded} homologada(s) ficaram fora por não terem valor adjudicado ou por ele passar de 3 vezes o estimado (erro de digitação no portal).`}
          benchmark={bench ? vsState(stateSavings.rate) : null}
          muted={!relevant.licitacao}
        />
        <KpiCell
          label="Contratos firmados"
          value={formatMoney(stats.contratos.value)}
          detail={`${countLabel(stats.contratos.active, 'vigente', 'vigentes')} · ${expiring.length.toLocaleString('pt-BR')} de qualquer ano vencem em ${CONTRACT_EXPIRY_WINDOW_DAYS} dias`}
          title={`${countLabel(stats.contratos.count, 'contrato', 'contratos')} firmados em ${data.year}. Vigente: fim da vigência a partir de hoje (${formatIsoDate(todayIso)}). Contratos de outros anos ainda vigentes no recorte: ${otherYearsActive.length.toLocaleString('pt-BR')} (entram no alerta de vencimento abaixo e na aba Fornecedores).`}
          benchmark={bench ? shareOfState(stats.contratos.value, stateStats.contratos.value) : null}
          muted={!relevant.contratos}
        />
        <KpiCell
          label="Contratação direta"
          value={directShare == null ? '—' : formatPercent(directShare)}
          ring={directShare}
          ringColor={CHART_CATEGORICAL[1]}
          detail={`${compactMoney(stats.direct.value)} em ${countLabel(stats.direct.count, 'processo', 'processos')} · adesões: ${adesaoShare == null ? '—' : formatPercent(adesaoShare)} (${compactMoney(stats.adesao.value)})`}
          title={`(Dispensas + inexigibilidades) ÷ (licitações + adesões + dispensas + inexigibilidades). A adesão a ata de registro de preços (carona) não conta como direta: a ata vem de uma licitação. Dispensas: ${stats.direct.dispensaCount}; inexigibilidades: ${stats.direct.inexigibilidadeCount}; adesões: ${stats.adesao.count}.`}
          benchmark={bench ? vsState(stateDirectShare) : null}
          muted={!relevant.direta}
        />
        <KpiCell
          label="Fornecedores"
          value={supplierSummary.suppliers.length.toLocaleString('pt-BR')}
          detail={top5Share == null ? 'sem fornecedor informado' : `5 maiores: ${formatPercent(top5Share)} do valor`}
          title="Fornecedores distintos em contratos, dispensas, inexigibilidades, adesões e equivalentes. A concentração mostra a parcela do valor nos cinco maiores."
          benchmark={bench ? `Estado: ${stateSupplierCount.toLocaleString('pt-BR')}` : null}
          muted={!relevant.fornecedores}
        />
      </section>

      {/* Visuais */}
      <div className={cn('grid gap-x-10 gap-y-8 pt-8 xl:grid-cols-2', pagePadding)}>
        <VizBlock
          title="Contratações por órgão"
          summary={
            ranking.top.length > 0 ? (
              <>
                <b>{orgLabel(ranking.top[0].key).acronym}</b> lidera em{' '}
                {RANKING_METRICS.find((m) => m.id === rankingMetric)?.label.toLowerCase()} com{' '}
                <b>
                  {rankingMetric === 'processos'
                    ? ranking.top[0].value.toLocaleString('pt-BR')
                    : compactMoney(ranking.top[0].value)}
                </b>{' '}
                ({formatPercent(ranking.total > 0 ? (ranking.top[0].value / ranking.total) * 100 : 0)} do total).{' '}
                {selectedRank ? (
                  <>
                    <b>{orgLabel(selectedRank.key).acronym}</b> está em {selectedRank.position}º lugar, com{' '}
                    <b>
                      {rankingMetric === 'processos'
                        ? selectedRank.value.toLocaleString('pt-BR')
                        : compactMoney(selectedRank.value)}
                    </b>
                    .
                  </>
                ) : (
                  'Clique num órgão para filtrar a aba.'
                )}
              </>
            ) : null
          }
        >
          <OrganizationRanking
            ranking={ranking}
            metric={rankingMetric}
            onMetricChange={setRankingMetric}
            selected={filters.organization}
            onSelect={toggleOrganization}
            labelOf={orgLabel}
          />
        </VizBlock>

        <VizBlock
          title="Situação das licitações e modalidades"
          summary={
            stats.licitacao.count > 0 ? (
              <>
                De <b>{countLabel(stats.licitacao.count, 'licitação', 'licitações')}</b>,{' '}
                <b>{stats.licitacao.homologated.toLocaleString('pt-BR')}</b> foram homologadas e{' '}
                <b>{(stats.licitacao.failed + stats.licitacao.cancelled).toLocaleString('pt-BR')}</b> não chegaram ao
                fim (fracassadas, desertas, revogadas ou anuladas).
              </>
            ) : null
          }
        >
          <SituationBlock
            stats={stats}
            records={filtered}
            selected={filters.situation}
            onSelect={(s) => updateFilters({ situation: filters.situation === s ? ALL : s, type: 'LICITACAO' })}
            selectedModality={filters.modality}
            onSelectModality={(m) => updateFilters({ modality: filters.modality === m ? ALL : m })}
          />
        </VizBlock>

        <VizBlock
          title="Processos por mês de início"
          summary={
            <>
              Mês de abertura (licitação), autorização (dispensa), cadastro (inexigibilidade), adesão ou
              início da vigência (contrato).
              {monthly.outside.count > 0 ? (
                <>
                  {' '}
                  <b>{monthly.outside.count.toLocaleString('pt-BR')}</b> registros começaram fora de {data.year} ou sem
                  data ({compactMoney(monthly.outside.value)}).
                </>
              ) : null}
            </>
          }
        >
          <MonthlyColumns months={monthly.months} />
        </VizBlock>

        <VizBlock
          title="Principais fornecedores"
          summary={
            supplierSummary.suppliers.length > 0 ? (
              <>
                <b>{supplierSummary.suppliers.length.toLocaleString('pt-BR')}</b> fornecedores somam{' '}
                <b>{compactMoney(supplierSummary.totalValue)}</b> em contratos, dispensas, inexigibilidades, adesões e
                equivalentes. Clique para buscar os processos de um fornecedor.
              </>
            ) : null
          }
        >
          <SupplierList
            suppliers={supplierSummary.suppliers.slice(0, 10)}
            total={supplierSummary.totalValue}
            onSelect={(name) => updateFilters({ search: name })}
          />
        </VizBlock>
      </div>

      <section className={cn('pt-8', pagePadding)}>
        <VizBlock
          title={`Contratos que vencem nos próximos ${CONTRACT_EXPIRY_WINDOW_DAYS} dias`}
          summary={
            expiring.length > 0 ? (
              <>
                <b>{countLabel(expiring.length, 'contrato', 'contratos')}</b> ({compactMoney(
                  expiring.reduce((acc, r) => acc + r.estimatedValue, 0),
                )}) terminam até {formatIsoDate(expiring[expiring.length - 1].endIso)}: prazo para renovar, aditivar ou
                licitar de novo. Entram contratos firmados em qualquer ano, não só em {data.year}.
              </>
            ) : null
          }
        >
          <ExpiringList
            rows={expiring}
            todayIso={todayIso}
            labelOf={orgLabel}
            onSelectOrganization={toggleOrganization}
          />
        </VizBlock>
      </section>

      {/* Comparativo por órgão */}
      <section className={cn('pt-8', pagePadding)}>
        <VizBlock
          title="Comparativo por órgão"
          summary={
            <>
              Indicadores de cada órgão com os filtros aplicados (exceto órgão e unidade)
              {budgetAvailable
                ? `, cruzados com a dotação atualizada do QDD de ${data.year}`
                : `; a dotação só entra com o exercício ${data.year} escolhido no cabeçalho`}
              . Clique no cabeçalho para ordenar e no órgão para filtrar a aba.
            </>
          }
        >
          <div className="overflow-x-auto border border-[#e1e3dd]">
            <table className="w-full min-w-[78rem] border-collapse text-left text-[13px]">
              <thead>
                <tr className="border-b border-[#e1e3dd] bg-[#f5f6f2] text-[11px] font-semibold text-[#5a605b]">
                  <SortHeader label="Órgão" sortKey="name" align="left" current={orgSort.key} direction={orgSort.direction} onSort={sortBy} />
                  <SortHeader label="Dotação atualizada" sortKey="budget" current={orgSort.key} direction={orgSort.direction} onSort={sortBy} />
                  <SortHeader label="Licitado" sortKey="licitado" current={orgSort.key} direction={orgSort.direction} onSort={sortBy} />
                  <SortHeader
                    label="Êxito"
                    sortKey="exito"
                    current={orgSort.key}
                    direction={orgSort.direction}
                    onSort={sortBy}
                    title="Homologadas ÷ licitações encerradas"
                  />
                  <SortHeader
                    label="Economia"
                    sortKey="economia"
                    current={orgSort.key}
                    direction={orgSort.direction}
                    onSort={sortBy}
                    title="(Estimado − adjudicado) ÷ estimado das homologadas"
                  />
                  <SortHeader label="Contratado" sortKey="contratado" current={orgSort.key} direction={orgSort.direction} onSort={sortBy} />
                  <SortHeader
                    label="Adesão"
                    sortKey="adesao"
                    current={orgSort.key}
                    direction={orgSort.direction}
                    onSort={sortBy}
                    title="Adesões a ata de registro de preços (carona), em % do valor de licitações + adesões + dispensas + inexigibilidades"
                  />
                  <SortHeader
                    label="Contr. direta"
                    sortKey="direta"
                    current={orgSort.key}
                    direction={orgSort.direction}
                    onSort={sortBy}
                    title="Dispensas + inexigibilidades, em % do valor de licitações + adesões + dispensas + inexigibilidades"
                  />
                  <SortHeader
                    label="Contr. ÷ dotação"
                    sortKey="peso"
                    current={orgSort.key}
                    direction={orgSort.direction}
                    onSort={sortBy}
                    title="Valor contratado ÷ dotação atualizada (indicativo)"
                  />
                  <SortHeader label="Processos" sortKey="processos" current={orgSort.key} direction={orgSort.direction} onSort={sortBy} />
                  <th className="px-3 py-2.5" />
                </tr>
              </thead>
              <tbody className="divide-y divide-[#ecede8]">
                {orgRows.length === 0 ? (
                  <tr>
                    <td colSpan={11} className="px-3 py-6 text-center text-[#80857f]">
                      Nenhum órgão com processos nos filtros aplicados.
                    </td>
                  </tr>
                ) : null}
                {orgRows.map((row) => {
                  const isSelected = filters.organization === row.key;
                  const units = unitGroupsByOrg.get(row.key) ?? [];
                  const hasUnits = units.length > 1 || (units.length === 1 && !units[0].key.endsWith('/001'));
                  const isExpanded = Boolean(expandedOrgs[row.key]);
                  return (
                    <Fragment key={row.key}>
                      <tr className={cn('hover:bg-[#f9faf7]', isSelected && 'bg-[#eef4ef]')}>
                        <td className="px-3 py-2.5">
                          <div className="flex items-center gap-2">
                            {hasUnits ? (
                              <button
                                type="button"
                                onClick={() => setExpandedOrgs((prev) => ({ ...prev, [row.key]: !prev[row.key] }))}
                                className="p-0.5 text-[#5a605b] hover:bg-[#e7eae3]"
                                aria-label={isExpanded ? 'Recolher unidades' : 'Expandir unidades'}
                                aria-expanded={isExpanded}
                              >
                                <ChevronDownIcon className={cn('size-4 transition-transform', !isExpanded && '-rotate-90')} />
                              </button>
                            ) : (
                              <span className="inline-block w-5" />
                            )}
                            <button
                              type="button"
                              onClick={() => toggleOrganization(row.key)}
                              className="min-w-0 text-left"
                              title={row.code ? `${row.code} — ${row.label.name}` : undefined}
                            >
                              {row.code ? (
                                <>
                                  <span className="mr-1.5 font-mono text-[11px] text-[#6d736e]">{row.code}</span>
                                  <span className="font-semibold text-marca-escura">{row.label.acronym}</span>
                                  <span className="block max-w-[16rem] truncate text-[11.5px] text-[#5a605b]">
                                    {row.label.name}
                                  </span>
                                </>
                              ) : (
                                <span className="font-medium text-[#805500]">Sem vínculo no QDD</span>
                              )}
                            </button>
                          </div>
                        </td>
                        <td className="whitespace-nowrap px-3 py-2.5 text-right tabular-nums text-[#2f3530]">
                          {row.budget ? compactMoney(row.budget.updatedBudget) : '—'}
                        </td>
                        <td className="whitespace-nowrap px-3 py-2.5 text-right tabular-nums">
                          <div className="font-medium">{compactMoney(row.stats.licitacao.value)}</div>
                          <div className="text-[11px] text-[#6d736e]">{row.stats.licitacao.count.toLocaleString('pt-BR')} proc.</div>
                        </td>
                        <td className="whitespace-nowrap px-3 py-2.5 text-right tabular-nums">
                          {row.successRate == null ? '—' : formatPercent(row.successRate)}
                        </td>
                        <td className="whitespace-nowrap px-3 py-2.5 text-right tabular-nums">
                          {row.savings.rate == null ? (
                            '—'
                          ) : (
                            <>
                              <div className="font-medium">{formatPercent(row.savings.rate)}</div>
                              <div className="text-[11px] text-[#6d736e]">{compactMoney(row.savings.value)}</div>
                            </>
                          )}
                        </td>
                        <td className="whitespace-nowrap px-3 py-2.5 text-right tabular-nums">
                          <div className="font-medium">{compactMoney(row.stats.contratos.value)}</div>
                          <div className="text-[11px] text-[#6d736e]">
                            {row.stats.contratos.count.toLocaleString('pt-BR')} contr. ·{' '}
                            {row.stats.contratos.active.toLocaleString('pt-BR')} vig.
                          </div>
                        </td>
                        <td className="whitespace-nowrap px-3 py-2.5 text-right tabular-nums">
                          <div className="font-medium">{row.adesaoShare == null ? '—' : formatPercent(row.adesaoShare)}</div>
                          <div className="text-[11px] text-[#6d736e]">
                            {compactMoney(row.stats.adesao.value)} · {row.stats.adesao.count.toLocaleString('pt-BR')}
                          </div>
                        </td>
                        <td className="whitespace-nowrap px-3 py-2.5 text-right tabular-nums">
                          <div className="font-medium">{row.directShare == null ? '—' : formatPercent(row.directShare)}</div>
                          <div className="text-[11px] text-[#6d736e]">
                            {compactMoney(row.stats.direct.value)} · {row.stats.direct.count.toLocaleString('pt-BR')}
                          </div>
                        </td>
                        <td className="whitespace-nowrap px-3 py-2.5 text-right tabular-nums">
                          {row.weight == null ? '—' : formatPercent(row.weight)}
                        </td>
                        <td className="whitespace-nowrap px-3 py-2.5 text-right font-semibold tabular-nums">
                          {row.processes.toLocaleString('pt-BR')}
                        </td>
                        <td className="whitespace-nowrap px-3 py-2.5 text-right">
                          {row.code ? (
                            <Button
                              type="button"
                              variant="ghost"
                              size="sm"
                              className="h-7 px-2 text-[12px] text-marca-escura"
                              onClick={() => onOpenBudgetOrganization(row.code!)}
                            >
                              Orçamento
                            </Button>
                          ) : null}
                        </td>
                      </tr>
                      {isExpanded
                        ? units
                            .sort((a, b) => b.contratos.value - a.contratos.value || b.count - a.count)
                            .map((unit) => {
                              const unitCode = unit.key.slice(unit.key.indexOf('/') + 1);
                              const unitBudget = row.code ? budgetByUnit.get(unit.key) ?? null : null;
                              const unitSuccess = procurementSuccessRate(unit);
                              const unitSavings = procurementSavings(unit);
                              const unitShare = procurementDirectShare(unit);
                              const unitAdesao = procurementAdesaoShare(unit);
                              const isUnitSelected = isSelected && filters.unit === unitCode;
                              return (
                                <tr
                                  key={unit.key}
                                  className={cn('bg-[#fafbf9] text-[12px] text-[#4a504b]', isUnitSelected && 'bg-[#eef4ef]')}
                                >
                                  <td className="py-2 pl-11 pr-3">
                                    {row.code ? (
                                      <button
                                        type="button"
                                        className="text-left hover:underline"
                                        onClick={() => selectUnit(row.code!, unitCode, isUnitSelected)}
                                      >
                                        <span className="mr-1.5 font-mono text-[11px] text-[#6d736e]">{unitCode}</span>
                                        {unitLabel(row.code, unitCode)}
                                      </button>
                                    ) : (
                                      unitCode
                                    )}
                                  </td>
                                  <td className="whitespace-nowrap px-3 py-2 text-right tabular-nums">
                                    {unitBudget ? compactMoney(unitBudget.updatedBudget) : '—'}
                                  </td>
                                  <td className="whitespace-nowrap px-3 py-2 text-right tabular-nums">
                                    {compactMoney(unit.licitacao.value)}
                                  </td>
                                  <td className="whitespace-nowrap px-3 py-2 text-right tabular-nums">
                                    {unitSuccess == null ? '—' : formatPercent(unitSuccess)}
                                  </td>
                                  <td className="whitespace-nowrap px-3 py-2 text-right tabular-nums">
                                    {unitSavings.rate == null ? '—' : formatPercent(unitSavings.rate)}
                                  </td>
                                  <td className="whitespace-nowrap px-3 py-2 text-right tabular-nums">
                                    {compactMoney(unit.contratos.value)}
                                  </td>
                                  <td className="whitespace-nowrap px-3 py-2 text-right tabular-nums">
                                    {unitAdesao == null ? '—' : formatPercent(unitAdesao)}
                                  </td>
                                  <td className="whitespace-nowrap px-3 py-2 text-right tabular-nums">
                                    {unitShare == null ? '—' : formatPercent(unitShare)}
                                  </td>
                                  <td className="whitespace-nowrap px-3 py-2 text-right tabular-nums">
                                    {unitBudget && unitBudget.updatedBudget > 0
                                      ? formatPercent((unit.contratos.value / unitBudget.updatedBudget) * 100)
                                      : '—'}
                                  </td>
                                  <td className="whitespace-nowrap px-3 py-2 text-right font-medium tabular-nums">
                                    {procurementProcessCount(unit).toLocaleString('pt-BR')}
                                  </td>
                                  <td className="whitespace-nowrap px-3 py-2 text-right">
                                    {row.code ? (
                                      <Button
                                        type="button"
                                        variant="ghost"
                                        size="sm"
                                        className="h-6 px-2 text-[11px] text-marca-escura"
                                        onClick={() => onOpenBudgetOrganization(row.code!, unitCode)}
                                      >
                                        Orçamento
                                      </Button>
                                    ) : null}
                                  </td>
                                </tr>
                              );
                            })
                        : null}
                    </Fragment>
                  );
                })}
              </tbody>
              {orgRows.length > 0 ? (
                <tfoot>
                  <tr className="border-t-2 border-[#c3c6bf] bg-[#f5f6f2] font-semibold">
                    <td className="px-3 py-2.5 pl-10" title="Soma dos órgãos com os filtros aplicados (exceto órgão e unidade)">
                      Total do estado
                    </td>
                    <td className="whitespace-nowrap px-3 py-2.5 text-right tabular-nums">{compactMoney(totalBudget)}</td>
                    <td className="whitespace-nowrap px-3 py-2.5 text-right tabular-nums">
                      <div>{compactMoney(stateStats.licitacao.value)}</div>
                      <div className="text-[11px] font-normal text-[#6d736e]">{stateStats.licitacao.count.toLocaleString('pt-BR')} proc.</div>
                    </td>
                    <td className="whitespace-nowrap px-3 py-2.5 text-right tabular-nums">
                      {stateSuccessRate == null ? '—' : formatPercent(stateSuccessRate)}
                    </td>
                    <td className="whitespace-nowrap px-3 py-2.5 text-right tabular-nums">
                      {stateSavingsAll.rate == null ? '—' : formatPercent(stateSavingsAll.rate)}
                    </td>
                    <td className="whitespace-nowrap px-3 py-2.5 text-right tabular-nums">
                      <div>{compactMoney(stateStats.contratos.value)}</div>
                      <div className="text-[11px] font-normal text-[#6d736e]">
                        {stateStats.contratos.count.toLocaleString('pt-BR')} contr. ·{' '}
                        {stateStats.contratos.active.toLocaleString('pt-BR')} vig.
                      </div>
                    </td>
                    <td className="whitespace-nowrap px-3 py-2.5 text-right tabular-nums">
                      {stateAdesao == null ? '—' : formatPercent(stateAdesao)}
                    </td>
                    <td className="whitespace-nowrap px-3 py-2.5 text-right tabular-nums">
                      {stateDirect == null ? '—' : formatPercent(stateDirect)}
                    </td>
                    <td className="whitespace-nowrap px-3 py-2.5 text-right tabular-nums">
                      {totalBudget > 0 ? formatPercent((stateStats.contratos.value / totalBudget) * 100) : '—'}
                    </td>
                    <td className="whitespace-nowrap px-3 py-2.5 text-right tabular-nums">
                      {procurementProcessCount(stateStats).toLocaleString('pt-BR')}
                    </td>
                    <td />
                  </tr>
                </tfoot>
              ) : null}
            </table>
          </div>
        </VizBlock>
      </section>

      {/* Processos detalhados */}
      <section className={cn('pt-8', pagePadding)}>
        <VizBlock
          title="Processos detalhados"
          summary={
            <>
              Exibindo <b>{filtered.length.toLocaleString('pt-BR')}</b> de {data.totalCount.toLocaleString('pt-BR')}{' '}
              registros. Última coleta: {formatCollectedAt(data.collectedAt)}.
            </>
          }
        >
          <div className="mb-4 flex flex-wrap items-center gap-2.5">
            <SearchableCombobox
              className="relative w-44 min-w-0"
              value={recordSort}
              onChange={(v) => {
                setRecordSort(v as RecordSort);
                setPage(1);
              }}
              items={[
                { value: 'value', label: 'Ordenar: maior valor' },
                { value: 'date', label: 'Ordenar: mais recente' },
                { value: 'organization', label: 'Ordenar: órgão' },
              ]}
            />
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={() => exportCsv(sortedRecords, data.year, todayIso)}
              className="ml-auto h-9 gap-1.5 text-[13px]"
            >
              <DownloadIcon className="size-3.5" />
              Exportar CSV ({filtered.length.toLocaleString('pt-BR')})
            </Button>
          </div>

          {pageRecords.length === 0 ? (
            <VizEmpty>Nenhum processo com os filtros aplicados. Use Limpar para voltar a todos os registros.</VizEmpty>
          ) : (
            <>
              <div className="overflow-x-auto border border-[#e1e3dd]">
                <table className="w-full min-w-[64rem] border-collapse text-left text-[13px]">
                  <thead>
                    <tr className="border-b border-[#e1e3dd] bg-[#f5f6f2] text-[11px] font-semibold uppercase tracking-wide text-[#5a605b]">
                      <th className="px-3 py-2.5">Tipo / Nº</th>
                      <th className="px-3 py-2.5">Órgão / Unidade (QDD)</th>
                      <th className="px-3 py-2.5">Modalidade / Objeto</th>
                      <th className="px-3 py-2.5">Fornecedor / Gerenciador</th>
                      <th className="px-3 py-2.5">Situação / Datas</th>
                      <th className="px-3 py-2.5 text-right">Valor</th>
                      <th className="px-3 py-2.5 text-right">TCE-AC</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[#ecede8]">
                    {pageRecords.map((rec) => (
                      <RecordRow
                        key={rec.id}
                        rec={rec}
                        todayIso={todayIso}
                        labelOf={orgLabel}
                        unitLabel={unitLabel}
                        onSelectOrganization={(code) => updateFilters({ organization: code })}
                      />
                    ))}
                  </tbody>
                </table>
              </div>

              <div className="mt-4 flex items-center justify-between text-[13px] text-[#4a504b]">
                <div className="tabular-nums">
                  Página {safePage} de {totalPages} ({filtered.length.toLocaleString('pt-BR')} registros)
                </div>
                <div className="flex items-center gap-2">
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    disabled={safePage <= 1}
                    onClick={() => setPage(Math.max(1, safePage - 1))}
                    className="h-8 gap-1"
                  >
                    <ChevronLeftIcon className="size-4" />
                    Anterior
                  </Button>
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    disabled={safePage >= totalPages}
                    onClick={() => setPage(Math.min(totalPages, safePage + 1))}
                    className="h-8 gap-1"
                  >
                    Próxima
                    <ChevronRightIcon className="size-4" />
                  </Button>
                </div>
              </div>
            </>
          )}

          {data.unmatchedEntities.length > 0 ? (
            <div className="mt-6 border border-[#e5d8b0] bg-[#fdfaf0] px-4 py-3 text-[12px] text-[#5c4813]">
              <span className="font-semibold">Entidades do TCE-AC sem correspondência no cadastro de {data.catalogYear ?? data.year}:</span>{' '}
              {data.unmatchedEntities.map((e) => `${e.entityName} (${e.count})`).join(' · ')}
            </div>
          ) : null}
        </VizBlock>
      </section>
    </div>
  );

  /** Escolhe órgão e unidade juntos (sem a cascata que limparia a unidade); de novo, volta ao órgão. */
  function selectUnit(orgCode: string, unitCode: string, isSelected: boolean) {
    if (isSelected) {
      updateFilters({ unit: ALL });
      return;
    }
    setFilters((prev) => ({ ...prev, organization: orgCode, unit: unitCode }));
    setPage(1);
  }

  function sortBy(key: OrgSortKey) {
    setOrgSort((prev) =>
      prev.key === key
        ? { key, direction: prev.direction === 'asc' ? 'desc' : 'asc' }
        : { key, direction: key === 'name' ? 'asc' : 'desc' },
    );
  }
});

// ── Blocos ───────────────────────────────────────────────────────────────────

type LabelOf = (code: string) => { acronym: string; name: string };

function OrganizationRanking({
  ranking,
  metric,
  onMetricChange,
  selected,
  onSelect,
  labelOf,
}: {
  ranking: {
    top: { key: string; value: number; stats: ProcurementGroupStats }[];
    rest: { count: number; value: number };
    total: number;
  };
  metric: RankingMetric;
  onMetricChange: (m: RankingMetric) => void;
  selected: string;
  onSelect: (code: string) => void;
  labelOf: LabelOf;
}) {
  const { bind, tooltip } = useChartTooltip();
  const max = Math.max(0, ...ranking.top.map((r) => r.value), ranking.rest.value);
  const fmt = (v: number) => (metric === 'processos' ? v.toLocaleString('pt-BR') : compactMoney(v));
  return (
    <>
      <div className="mb-4 flex flex-wrap gap-4" role="group" aria-label="Medida do ranking">
        {RANKING_METRICS.map((m) => (
          <button
            key={m.id}
            type="button"
            aria-pressed={metric === m.id}
            onClick={() => onMetricChange(m.id)}
            className={cn(
              'border-b-2 pb-0.5 text-[13px]',
              metric === m.id ? 'border-[#141714] font-semibold' : 'border-transparent text-[#80857f] hover:text-[#141714]',
            )}
          >
            {m.label}
          </button>
        ))}
      </div>
      {ranking.top.length === 0 ? (
        <VizEmpty>Nenhum órgão com valor nesta medida para os filtros aplicados.</VizEmpty>
      ) : (
        <div className="grid gap-2.5">
          {ranking.top.map((row) => {
            const { acronym, name } = labelOf(row.key);
            const width = max > 0 ? Math.max(1.5, (row.value / max) * 100) : 1.5;
            const isSelected = selected === row.key;
            const dimmed = selected !== 'ALL' && !isSelected;
            const s = row.stats;
            return (
              <button
                key={row.key}
                type="button"
                onClick={() => onSelect(row.key)}
                aria-pressed={isSelected}
                className={cn(
                  'grid grid-cols-[5.5rem_minmax(0,1fr)_5.5rem] items-center gap-3 text-left text-[13px] hover:bg-[#f5f6f2]',
                  dimmed && 'opacity-45',
                )}
                {...bind({
                  sub: `Órgão ${row.key}`,
                  title: name,
                  big: {
                    label: RANKING_METRICS.find((m) => m.id === metric)!.label,
                    value: metric === 'processos' ? row.value.toLocaleString('pt-BR') : formatMoney(row.value),
                  },
                  rows: [
                    { label: 'Licitado', value: compactMoney(s.licitacao.value), color: CHART_CATEGORICAL[0] },
                    { label: 'Contratado', value: compactMoney(s.contratos.value), color: CHART_CATEGORICAL[2] },
                    { label: 'Adesão (carona)', value: compactMoney(s.adesao.value), color: CHART_CATEGORICAL[3] },
                    { label: 'Contratação direta', value: compactMoney(s.direct.value), color: CHART_CATEGORICAL[1] },
                    'divider',
                    { label: 'Processos', value: procurementProcessCount(s).toLocaleString('pt-BR') },
                  ],
                  note: isSelected ? 'Clique para voltar a todos os órgãos.' : 'Clique para filtrar a aba por este órgão.',
                })}
              >
                <span className={cn('truncate font-semibold', isSelected ? 'text-marca-escura' : 'text-[#2f3530]')}>
                  {acronym}
                </span>
                <span className="relative h-4 bg-[#eff1ed]" aria-hidden>
                  <span
                    className="block h-full"
                    style={{ width: `${width}%`, backgroundColor: isSelected ? 'var(--marca-escura)' : STAGE_COLORS.liquidated }}
                  />
                </span>
                <span className="text-right tabular-nums text-[#4a504b]">{fmt(row.value)}</span>
              </button>
            );
          })}
          {ranking.rest.count > 0 ? (
            <div className="grid grid-cols-[5.5rem_minmax(0,1fr)_5.5rem] items-center gap-3 text-[13px] text-[#80857f]">
              <span className="truncate">Demais ({ranking.rest.count})</span>
              <span className="relative h-4 bg-[#eff1ed]" aria-hidden>
                <span
                  className="block h-full"
                  style={{
                    width: `${max > 0 ? Math.max(1.5, (ranking.rest.value / max) * 100) : 1.5}%`,
                    backgroundColor: CHART_OTHER,
                  }}
                />
              </span>
              <span className="text-right tabular-nums">{fmt(ranking.rest.value)}</span>
            </div>
          ) : null}
        </div>
      )}
      {tooltip}
    </>
  );
}

function SituationBlock({
  stats,
  records,
  selected,
  onSelect,
  selectedModality,
  onSelectModality,
}: {
  stats: ProcurementGroupStats;
  records: ProcurementRecordDto[];
  selected: string;
  onSelect: (s: ProcurementSituation) => void;
  selectedModality: string;
  onSelectModality: (m: string) => void;
}) {
  const l = stats.licitacao;
  const counts: Record<string, number> = {
    HOMOLOGADA: l.homologated,
    EM_ANDAMENTO: l.inProgress,
    FRACASSADA_DESERTA: l.failed,
    REVOGADA_ANULADA: l.cancelled,
  };
  const modalities = useMemo(
    () =>
      countProcurementsBy(
        records.filter((r) => r.type !== 'FISCAL_CONTRATO'),
        (r) => r.modality,
      ).slice(0, 8),
    [records],
  );
  const maxModality = Math.max(0, ...modalities.map((m) => m.count));

  return (
    <div className="grid gap-6">
      {l.count === 0 ? (
        <VizEmpty>Nenhuma licitação nos filtros aplicados.</VizEmpty>
      ) : (
        <div>
          <MicroLabel>Licitações por situação</MicroLabel>
          <div className="mt-2 flex h-6 w-full overflow-hidden bg-[#eff1ed]" aria-hidden>
            {BID_SITUATIONS.map((s) =>
              counts[s.id] > 0 ? (
                <span key={s.id} style={{ width: `${(counts[s.id] / l.count) * 100}%`, backgroundColor: s.color }} />
              ) : null,
            )}
          </div>
          <div className="mt-3 grid gap-x-6 gap-y-1.5 sm:grid-cols-2">
            {BID_SITUATIONS.map((s) => (
              <button
                key={s.id}
                type="button"
                aria-pressed={selected === s.id}
                onClick={() => onSelect(s.id)}
                className={cn(
                  'flex items-center justify-between gap-3 px-1 py-0.5 text-left text-[13px] hover:bg-[#f5f6f2]',
                  selected === s.id && 'bg-[#eef4ef] font-semibold',
                )}
              >
                <span className="inline-flex items-center gap-2">
                  <i aria-hidden className="inline-block size-[9px]" style={{ backgroundColor: s.color }} />
                  {PROCUREMENT_SITUATION_LABELS[s.id]}
                </span>
                <span className="tabular-nums text-[#4a504b]">
                  {counts[s.id].toLocaleString('pt-BR')} · {formatPercent((counts[s.id] / l.count) * 100)}
                </span>
              </button>
            ))}
          </div>
        </div>
      )}
      <div>
        <MicroLabel>Modalidade ou natureza (nº de processos)</MicroLabel>
        {modalities.length === 0 ? (
          <p className="mt-2 text-[13px] text-[#80857f]">Nenhuma modalidade informada nos registros filtrados.</p>
        ) : (
          <div className="mt-2 grid gap-1.5">
            {modalities.map((m) => (
              <button
                key={m.key}
                type="button"
                aria-pressed={selectedModality === m.key}
                onClick={() => onSelectModality(m.key)}
                className={cn(
                  'grid grid-cols-[minmax(0,12rem)_minmax(0,1fr)_3.5rem] items-center gap-3 text-left text-[12.5px] hover:bg-[#f5f6f2]',
                  selectedModality === m.key && 'bg-[#eef4ef] font-semibold',
                )}
              >
                <span className="truncate" title={m.key}>
                  {m.key}
                </span>
                <span className="h-2.5 bg-[#eff1ed]" aria-hidden>
                  <span
                    className="block h-full"
                    style={{ width: `${maxModality > 0 ? (m.count / maxModality) * 100 : 0}%`, backgroundColor: STAGE_COLORS.budget }}
                  />
                </span>
                <span className="text-right tabular-nums text-[#4a504b]">{m.count.toLocaleString('pt-BR')}</span>
              </button>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}

function MonthlyColumns({ months }: { months: ReturnType<typeof procurementMonthlySeries>['months'] }) {
  const { bind, tooltip } = useChartTooltip();
  // Por valor, poucas inexigibilidades grandes achatam os outros meses; por
  // quantidade, aparece o ritmo de trabalho das compras.
  const [measure, setMeasure] = useState<'value' | 'count'>('value');
  const pick = (cell: { count: number; value: number }) => (measure === 'value' ? cell.value : cell.count);
  const fmt = (v: number) => (measure === 'value' ? compactMoney(v) : v.toLocaleString('pt-BR'));
  const max = Math.max(0, ...months.map((m) => MONTH_GROUPS.reduce((acc, g) => acc + pick(m.byGroup[g.id]), 0)));
  if (max === 0) return <VizEmpty>Nenhum processo com data de início no exercício para os filtros aplicados.</VizEmpty>;
  return (
    <>
      <div className="mb-4 flex gap-4" role="group" aria-label="Medida das colunas">
        {(
          [
            ['value', 'Valor'],
            ['count', 'Quantidade'],
          ] as const
        ).map(([id, label]) => (
          <button
            key={id}
            type="button"
            aria-pressed={measure === id}
            onClick={() => setMeasure(id)}
            className={cn(
              'border-b-2 pb-0.5 text-[13px]',
              measure === id ? 'border-[#141714] font-semibold' : 'border-transparent text-[#80857f] hover:text-[#141714]',
            )}
          >
            {label}
          </button>
        ))}
      </div>
      <div className="flex h-56 items-end gap-1.5 border-b border-[#c3c6bf]">
        {months.map((m) => {
          const total = MONTH_GROUPS.reduce((acc, g) => acc + m.byGroup[g.id].value, 0);
          const count = MONTH_GROUPS.reduce((acc, g) => acc + m.byGroup[g.id].count, 0);
          return (
            <div
              key={m.month}
              className="flex h-full flex-1 flex-col justify-end"
              {...bind({
                title: `${MONTH_NAMES[m.month - 1]}`,
                big:
                  measure === 'value'
                    ? { label: `Valor no mês · ${countLabel(count, 'processo', 'processos')}`, value: formatMoney(total) }
                    : { label: `Processos no mês · ${compactMoney(total)}`, value: count.toLocaleString('pt-BR') },
                rows: MONTH_GROUPS.map((g) => ({
                  label: `${g.label} (${m.byGroup[g.id].count})`,
                  value: compactMoney(m.byGroup[g.id].value),
                  color: g.color,
                })),
              })}
            >
              {MONTH_GROUPS.slice()
                .reverse()
                .map((g) =>
                  pick(m.byGroup[g.id]) > 0 ? (
                    <span
                      key={g.id}
                      className="block w-full"
                      style={{ height: `${(pick(m.byGroup[g.id]) / max) * 100}%`, backgroundColor: g.color }}
                    />
                  ) : null,
                )}
            </div>
          );
        })}
      </div>
      <div className="mt-1.5 flex gap-1.5 text-center text-[11px] text-[#80857f]">
        {months.map((m) => (
          <span key={m.month} className="flex-1">
            {MONTH_LABELS[m.month - 1]}
          </span>
        ))}
      </div>
      <div className="mt-3 flex flex-wrap gap-x-5 gap-y-1 text-[12.5px] text-[#4a504b]">
        {MONTH_GROUPS.map((g) => (
          <span key={g.id} className="inline-flex items-center gap-2">
            <i aria-hidden className="inline-block size-[9px]" style={{ backgroundColor: g.color }} />
            {g.label}
          </span>
        ))}
        <span className="ml-auto tabular-nums text-[#80857f]">maior mês: {fmt(max)}</span>
      </div>
      {tooltip}
    </>
  );
}

function SupplierList({
  suppliers,
  total,
  onSelect,
}: {
  suppliers: ReturnType<typeof summarizeProcurementSuppliers>['suppliers'];
  total: number;
  onSelect: (name: string) => void;
}) {
  if (suppliers.length === 0) {
    return <VizEmpty>Nenhum fornecedor informado nos registros filtrados (licitações e fiscais não trazem contratado).</VizEmpty>;
  }
  const max = suppliers[0].value;
  return (
    <div className="grid gap-2.5">
      {suppliers.map((s, i) => (
        <button
          key={s.supplier}
          type="button"
          onClick={() => onSelect(s.supplier)}
          className="grid grid-cols-[1.5rem_minmax(0,1fr)_auto] items-center gap-x-3 gap-y-1 text-left text-[13px] hover:bg-[#f5f6f2]"
          title={`${s.supplier}: ${formatMoney(s.value)} em ${s.count} processo(s) de ${s.organizationCount} órgão(s)`}
        >
          <span className="row-span-2 text-right tabular-nums text-[#80857f]">{i + 1}</span>
          <span className="truncate font-medium text-[#141714]">{s.supplier}</span>
          <span className="whitespace-nowrap text-right tabular-nums">
            {compactMoney(s.value)}{' '}
            <span className="text-[11.5px] text-[#80857f]">{formatPercent(total > 0 ? (s.value / total) * 100 : 0)}</span>
          </span>
          <span className="h-1.5 bg-[#eff1ed]" aria-hidden>
            <span
              className="block h-full"
              style={{ width: `${max > 0 ? (s.value / max) * 100 : 0}%`, backgroundColor: CHART_CATEGORICAL[6] }}
            />
          </span>
          <span className="whitespace-nowrap text-right text-[11.5px] text-[#80857f] tabular-nums">
            {countLabel(s.count, 'processo', 'processos')} · {countLabel(s.organizationCount, 'órgão', 'órgãos')}
          </span>
        </button>
      ))}
    </div>
  );
}

function ExpiringList({
  rows,
  todayIso,
  labelOf,
  onSelectOrganization,
}: {
  rows: ReturnType<typeof expiringContracts>;
  todayIso: string;
  labelOf: LabelOf;
  onSelectOrganization: (code: string) => void;
}) {
  const [showAll, setShowAll] = useState(false);
  if (rows.length === 0) {
    return (
      <VizEmpty>
        Nenhum contrato termina nos próximos {CONTRACT_EXPIRY_WINDOW_DAYS} dias (a partir de {formatIsoDate(todayIso)}) nos
        filtros aplicados.
      </VizEmpty>
    );
  }
  const visible = showAll ? rows : rows.slice(0, 10);
  const daysUntil = (iso: string) =>
    Math.round((Date.parse(`${iso}T00:00:00Z`) - Date.parse(`${todayIso}T00:00:00Z`)) / 86_400_000);
  return (
    <>
      <div className="overflow-x-auto border border-[#e1e3dd]">
        <table className="w-full min-w-[52rem] border-collapse text-left text-[13px]">
          <thead>
            <tr className="border-b border-[#e1e3dd] bg-[#f5f6f2] text-[11px] font-semibold uppercase tracking-wide text-[#5a605b]">
              <th className="px-3 py-2">Fim da vigência</th>
              <th className="px-3 py-2">Órgão</th>
              <th className="px-3 py-2">Contrato / Objeto</th>
              <th className="px-3 py-2">Fornecedor</th>
              <th className="px-3 py-2 text-right">Valor</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-[#ecede8]">
            {visible.map((r) => {
              const days = daysUntil(r.endIso);
              return (
                <tr key={r.id} className="align-top hover:bg-[#f9faf7]">
                  <td className="whitespace-nowrap px-3 py-2">
                    <div className="font-medium tabular-nums">{formatIsoDate(r.endIso)}</div>
                    <div className={cn('text-[11px] tabular-nums', days <= 30 ? 'font-semibold text-[#b42318]' : 'text-[#6d736e]')}>
                      {days === 0 ? 'vence hoje' : `em ${countLabel(days, 'dia', 'dias')}`}
                    </div>
                  </td>
                  <td className="whitespace-nowrap px-3 py-2">
                    {r.organizationCode ? (
                      <button
                        type="button"
                        className="font-semibold text-marca-escura hover:underline"
                        onClick={() => onSelectOrganization(r.organizationCode!)}
                      >
                        {labelOf(r.organizationCode).acronym}
                      </button>
                    ) : (
                      <span className="text-[#805500]">Sem vínculo</span>
                    )}
                  </td>
                  <td className="max-w-[28rem] px-3 py-2">
                    <div className="font-mono text-[12px]">
                      {r.number}/{r.year}
                    </div>
                    <div className="line-clamp-1 text-[12px] text-[#4a504b]" title={r.object ?? ''}>
                      {r.object ?? '—'}
                    </div>
                  </td>
                  <td className="max-w-[16rem] truncate px-3 py-2 text-[12px]" title={r.supplier ?? ''}>
                    {r.supplier ?? '—'}
                  </td>
                  <td className="whitespace-nowrap px-3 py-2 text-right font-medium tabular-nums">
                    {r.estimatedValue > 0 ? formatMoney(r.estimatedValue) : '—'}
                    <PublishedValueNote record={r} className="ml-auto max-w-52" />
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      {rows.length > 10 ? (
        <Button variant="ghost" size="sm" className="mt-2" onClick={() => setShowAll((v) => !v)}>
          {showAll ? 'Mostrar os 10 primeiros' : `Mostrar todos os ${rows.length.toLocaleString('pt-BR')}`}
        </Button>
      ) : null}
    </>
  );
}

/** Fornecedor do processo; com vários, o primeiro e "+N", com a lista na dica. */
function SupplierCell({ names }: { names: string[] }) {
  if (names.length === 0) return <div className="text-[12px] text-[#2f3530]">—</div>;
  return (
    <div className="text-[12px] text-[#2f3530]" title={names.join('\n')}>
      <div className="line-clamp-2">{names[0]}</div>
      {names.length > 1 ? (
        <div className="mt-0.5 text-[11px] font-medium text-[#5a605b]">
          + {countLabel(names.length - 1, 'outro fornecedor', 'outros fornecedores')}
        </div>
      ) : null}
    </div>
  );
}

function RecordRow({
  rec,
  todayIso,
  labelOf,
  unitLabel,
  onSelectOrganization,
}: {
  rec: ProcurementRecordDto;
  todayIso: string;
  labelOf: LabelOf;
  unitLabel: (orgCode: string, unitCode: string | null) => string;
  onSelectOrganization: (code: string) => void;
}) {
  const situation = procurementSituation(rec, todayIso);
  const situationColor =
    situation === 'HOMOLOGADA' || situation === 'VIGENTE'
      ? 'text-[#0b6b47]'
      : situation === 'FRACASSADA_DESERTA' || situation === 'REVOGADA_ANULADA'
        ? 'text-[#b42318]'
        : 'text-[#2f3530]';
  return (
    <tr className="align-top hover:bg-[#f9faf7]">
      <td className="whitespace-nowrap px-3 py-2.5">
        <div className="text-[11px] font-semibold uppercase text-marca-escura">{PROCUREMENT_TYPE_META[rec.type].shortLabel}</div>
        <div className="font-mono text-[12px] text-[#141714]">
          {rec.number}/{rec.year}
        </div>
        {rec.processNumber ? <div className="text-[11px] text-[#6d736e]">{rec.processNumber}</div> : null}
      </td>
      <td className="max-w-[230px] px-3 py-2.5">
        {rec.organizationCode ? (
          <div>
            <button
              type="button"
              onClick={() => onSelectOrganization(rec.organizationCode!)}
              className="text-left font-medium text-marca-escura hover:underline"
            >
              {rec.organizationCode} · {labelOf(rec.organizationCode).acronym}
              {rec.unitCode && rec.unitCode !== '001' ? ` / ${rec.unitCode}` : ''}
            </button>
            <div className="mt-0.5 truncate text-[11px] text-[#5a605b]" title={rec.entityName}>
              {rec.unitCode && rec.unitCode !== '001' ? unitLabel(rec.organizationCode, rec.unitCode) : readableName(rec.entityName)}
            </div>
          </div>
        ) : (
          <div>
            <span className="text-[11px] font-medium text-[#805500]">Sem vínculo no QDD</span>
            <div className="mt-0.5 truncate text-[11px] text-[#5a605b]" title={rec.entityName}>
              {rec.entityName}
            </div>
          </div>
        )}
      </td>
      <td className="max-w-[360px] px-3 py-2.5">
        {rec.modality ? <div className="text-[11px] font-medium text-[#5a605b]">{rec.modality}</div> : null}
        <div className="line-clamp-2 text-[12px] text-[#141714]" title={rec.object ?? ''}>
          {rec.object ?? '—'}
        </div>
      </td>
      <td className="max-w-[200px] px-3 py-2.5">
        <SupplierCell names={procurementSuppliersOf(rec)} />
      </td>
      <td className="whitespace-nowrap px-3 py-2.5 text-[12px] text-[#4a504b]">
        {situation ? (
          <div className={cn('text-[11px] font-semibold', situationColor)}>{PROCUREMENT_SITUATION_LABELS[situation]}</div>
        ) : null}
        <div>
          {rec.startDate ?? '—'}
          {rec.endDate ? ` a ${rec.endDate}` : ''}
        </div>
      </td>
      <td className="whitespace-nowrap px-3 py-2.5 text-right tabular-nums">
        <div className="font-medium text-[#141714]">{rec.estimatedValue > 0 ? formatMoney(rec.estimatedValue) : '—'}</div>
        {rec.adjudicatedValue > 0 ? (
          <div className="text-[11px] text-[#4a504b]">Adj.: {compactMoney(rec.adjudicatedValue)}</div>
        ) : null}
        <PublishedValueNote record={rec} className="ml-auto max-w-52" />
      </td>
      <td className="whitespace-nowrap px-3 py-2.5 text-right">
        {rec.detailUrl ? (
          <a
            href={rec.detailUrl}
            target="_blank"
            rel="noreferrer"
            className="inline-flex items-center gap-1 text-[12px] font-medium text-marca-escura hover:underline"
          >
            Detalhe
            <ExternalLinkIcon className="size-3.5" />
          </a>
        ) : (
          <span className="text-[#80857f]">—</span>
        )}
      </td>
    </tr>
  );
}

