'use client';

import { memo, useEffect, useId, useRef, useState, type ReactNode } from 'react';
import {
  ChevronLeftIcon,
  ChevronRightIcon,
  DownloadIcon,
  ExternalLinkIcon,
  SearchIcon,
} from 'lucide-react';
import { SearchableCombobox, type SearchableComboboxItem } from '@/components/domain/searchable-combobox';
import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
import { Input } from '@/components/ui/input';
import { Skeleton } from '@/components/ui/skeleton';
import { api, formatMoney } from '@/lib/api';
import { CHART_CATEGORICAL, STAGE_COLORS } from '@/lib/chart-palette';
import { compactAxis, compactMoney, formatPercent } from '@/lib/number-format';
import { downloadBlob, escapeCsvCell, todayStamp } from '@/lib/export-utils';
import { organizationAcronym } from '@/lib/organization-acronym';
import {
  PROCUREMENT_SITUATION_LABELS,
  PROCUREMENT_TYPE_META,
  parseProcurementDate,
  procurementSituation,
  todayInRioBranco,
} from '@/lib/procurement';
import {
  SUPPLIER_UNMATCHED_ORG,
  type SupplierDetailDto,
  type SupplierListDto,
  type SupplierProfile,
  type SupplierRecordDto,
  type SupplierSort,
  type SupplierSummary,
} from '@/lib/procurement-suppliers';
import { readableName } from '@/lib/readable-name';
import { cn } from '@/lib/utils';
import { HorizontalBarList, MicroLabel, VizBlock, VizEmpty, useChartTooltip, type RankItem } from './execution-visuals';
import { KpiCell } from './procurement-panel';
import { PublishedValueNote } from './published-value-note';

const SORT_OPTIONS: { value: SupplierSort; label: string }[] = [
  { value: 'contractValue', label: 'Valor contratado' },
  { value: 'activeContractValue', label: 'Contratos vigentes' },
  { value: 'contractCount', label: 'Nº de contratos' },
  { value: 'otherValue', label: 'Outras contratações' },
  { value: 'name', label: 'Nome' },
];

const filterLabelClassName = 'block text-xs font-medium text-[#4a504b]';

/** Espera depois da última tecla antes de consultar a rota (cada busca é uma consulta). */
const SEARCH_DEBOUNCE_MS = 350;

function countLabel(n: number, singular: string, plural: string) {
  return `${n.toLocaleString('pt-BR')} ${n === 1 ? singular : plural}`;
}

function formatIsoDate(iso: string | null) {
  if (!iso) return '—';
  const [y, m, d] = iso.split('-');
  return `${d}/${m}/${y}`;
}

function formatCollectedAt(iso: string | null) {
  if (!iso) return 'não coletado';
  return new Intl.DateTimeFormat('pt-BR', {
    dateStyle: 'short',
    timeStyle: 'short',
    timeZone: 'America/Rio_Branco',
  }).format(new Date(iso));
}

const MONTH_LABELS = ['jan', 'fev', 'mar', 'abr', 'mai', 'jun', 'jul', 'ago', 'set', 'out', 'nov', 'dez'];

function monthLabel(month: string) {
  const [y, m] = month.split('-');
  return `${MONTH_LABELS[Number(m) - 1]}/${y.slice(2)}`;
}

/** Sigla e nome legível de um órgão do QDD; `null` = entidades sem vínculo. */
function orgLabelOf(code: string | null, names: Record<string, string>) {
  if (code == null || code === SUPPLIER_UNMATCHED_ORG) return { acronym: 'Sem vínculo', name: 'Entidades sem vínculo no QDD' };
  const name = names[code];
  return name ? { acronym: organizationAcronym(code, name), name: readableName(name) } : { acronym: code, name: code };
}

export interface ColumnItem {
  key: string;
  label: string;
  value: number;
  title: string;
  big: { label: string; value: string };
  rows?: { label: string; value: string }[];
  muted?: boolean;
  selected?: boolean;
  onClick?: () => void;
}

/**
 * Colunas simples (uma série), no estilo das colunas mensais da aba Licitações. `showValues`
 * escreve o valor sobre cada coluna e limita a largura dela, para poucos itens não virarem blocos.
 */
export function ColumnChart({
  items,
  color,
  height = 'h-48',
  showValues = false,
}: {
  items: ColumnItem[];
  color: string;
  height?: string;
  showValues?: boolean;
}) {
  const { bind, tooltip } = useChartTooltip();
  const max = Math.max(0, ...items.map((i) => i.value));
  const anySelected = items.some((i) => i.selected);
  return (
    <>
      <div className={cn('flex items-end gap-1.5 border-b border-[#c3c6bf]', height)}>
        {items.map((item) => {
          const share = max > 0 ? Math.max(item.value > 0 ? 1 : 0, (item.value / max) * 100) : 0;
          const bar = (
            <>
              {showValues ? (
                <span className="block whitespace-nowrap pb-0.5 text-center text-[11px] text-[#4a504b] tabular-nums max-sm:text-[9.5px]">
                  {compactAxis(item.value)}
                </span>
              ) : null}
              <span
                className="block w-full shrink-0"
                style={{
                  height: showValues ? `calc((100% - 1.25rem) * ${share / 100})` : `${share}%`,
                  backgroundColor: item.muted ? '#c3c6bf' : color,
                  opacity: anySelected && !item.selected ? 0.35 : 1,
                }}
              />
            </>
          );
          const common = {
            className: cn('flex h-full min-w-0 flex-1 flex-col justify-end', showValues && 'max-w-24', item.onClick && 'cursor-pointer'),
            ...bind({ title: item.title, big: item.big, rows: item.rows ?? [] }),
          };
          return item.onClick ? (
            <button
              key={item.key}
              type="button"
              aria-pressed={item.selected}
              aria-label={item.title}
              onClick={item.onClick}
              {...common}
            >
              {bar}
            </button>
          ) : (
            <div key={item.key} {...common}>
              {bar}
            </div>
          );
        })}
      </div>
      <div className="mt-1.5 flex gap-1.5 text-center text-[11px] text-[#80857f]">
        {items.map((item) => (
          <span key={item.key} className={cn('min-w-0 flex-1 truncate', showValues && 'max-w-24', item.selected && 'font-semibold text-[#141714]')}>
            {item.label}
          </span>
        ))}
      </div>
      {tooltip}
    </>
  );
}

/** Lista de órgãos clicável: o clique filtra a aba pelo órgão (e de novo, desfaz). */
function OrganizationList({
  rows,
  names,
  selected,
  onSelect,
}: {
  rows: SupplierListDto['overview']['organizations'];
  names: Record<string, string>;
  selected: string;
  onSelect: (code: string) => void;
}) {
  const [showAll, setShowAll] = useState(false);
  const max = Math.max(0, ...rows.map((r) => r.contractValue));
  const visible = showAll ? rows : rows.slice(0, 10);
  if (rows.length === 0) return <VizEmpty>Nenhum contrato no recorte.</VizEmpty>;
  return (
    <div>
      <div className={cn('grid gap-1', showAll && 'max-h-[26rem] overflow-y-auto pr-1')}>
        {visible.map((row) => {
          const id = row.code ?? SUPPLIER_UNMATCHED_ORG;
          const label = orgLabelOf(row.code, names);
          const active = selected === id;
          return (
            <button
              key={id}
              type="button"
              aria-pressed={active}
              onClick={() => onSelect(active ? '' : id)}
              title={`${label.name} · ${countLabel(row.contractCount, 'contrato', 'contratos')} · ${countLabel(row.supplierCount, 'fornecedor', 'fornecedores')}. Clique para ${active ? 'tirar o filtro' : 'filtrar a aba por este órgão'}.`}
              className={cn(
                'grid grid-cols-[minmax(0,1fr)_auto] items-center gap-x-3.5 gap-y-1 px-1.5 py-1 text-left text-sm hover:bg-[#f5f6f2]',
                active && 'bg-[#eef0ea]',
              )}
            >
              <span className="truncate">
                <span className="font-medium">{label.acronym}</span>
                <span className="text-[#80857f]"> · {countLabel(row.supplierCount, 'fornecedor', 'fornecedores')}</span>
              </span>
              <span className="whitespace-nowrap text-[#4a504b] tabular-nums">{compactMoney(row.contractValue)}</span>
              <span className="col-span-2 h-2.5 bg-[#eff1ed]" aria-hidden>
                <span
                  className="block h-full"
                  style={{
                    width: `${max > 0 ? Math.max(1, (row.contractValue / max) * 100) : 0}%`,
                    backgroundColor: row.code == null ? '#c3c6bf' : STAGE_COLORS.budget,
                  }}
                />
              </span>
            </button>
          );
        })}
      </div>
      {rows.length > 10 ? (
        <button
          type="button"
          onClick={() => setShowAll((v) => !v)}
          className="mt-3 text-[13px] text-marca-escura hover:underline"
        >
          {showAll ? 'Mostrar só os 10 maiores' : `Mostrar todos os ${rows.length} órgãos`}
        </button>
      ) : null}
    </div>
  );
}

function organizationLabel(rec: SupplierRecordDto) {
  if (rec.organizationCode && rec.organizationName) {
    return {
      acronym: organizationAcronym(rec.organizationCode, rec.organizationName),
      name: readableName(rec.organizationName),
    };
  }
  return { acronym: null, name: readableName(rec.entityName) };
}

function exportSupplierCsv(detail: SupplierDetailDto, todayIso: string) {
  const header = [
    'Fornecedor',
    'Tipo',
    'Numero',
    'Ano',
    'Codigo_Orgao',
    'Orgao',
    'Entidade_TCE',
    'Objeto',
    'Inicio',
    'Fim',
    'Situacao',
    'Valor_do_processo',
    'Parcela_do_fornecedor',
    'Valor_publicado_se_corrigido',
    'Chave_TCE',
    'Link_TCE',
  ];
  const lines = [
    header.join(';'),
    ...detail.records.map((rec) => {
      const situation = procurementSituation(rec, todayIso);
      return [
        detail.supplier.name,
        PROCUREMENT_TYPE_META[rec.type].label,
        rec.number,
        rec.year,
        rec.organizationCode ?? '',
        rec.organizationName ?? '',
        rec.entityName,
        rec.object ?? '',
        rec.startDate ?? '',
        rec.endDate ?? '',
        situation ? PROCUREMENT_SITUATION_LABELS[situation] : '',
        rec.estimatedValue.toFixed(2).replace('.', ','),
        rec.supplierShare.toFixed(2).replace('.', ','),
        rec.correction ? rec.correction.published.toFixed(2).replace('.', ',') : '',
        rec.externalId ?? '',
        rec.detailUrl ?? '',
      ]
        .map((v) => escapeCsvCell(v))
        .join(';');
    }),
  ];
  const slug = detail.supplier.key.toLowerCase().replace(/\s+/g, '-').slice(0, 60);
  downloadBlob(
    new Blob(['﻿' + lines.join('\n')], { type: 'text/csv;charset=utf-8;' }),
    `fornecedor-${slug}-${todayStamp()}.csv`,
  );
}

/** Perfil do fornecedor (todos os anos e órgãos): números, órgãos contratantes e série anual. */
function SupplierProfileView({
  supplier,
  profile,
  names,
  todayIso,
}: {
  supplier: SupplierSummary;
  profile: SupplierProfile;
  names: Record<string, string>;
  todayIso: string;
}) {
  const hasContracts = supplier.contractCount > 0;
  const countFor = (org: SupplierProfile['byOrganization'][number]) =>
    hasContracts ? org.contractCount : org.otherCount;
  const rankedOrgs = profile.byOrganization.filter((org) => countFor(org) > 0).sort((a, b) => countFor(b) - countFor(a));
  const orgRows: RankItem[] = rankedOrgs.slice(0, 8).map((org, i) => {
    const label = org.code ? orgLabelOf(org.code, names) : { acronym: readableName(org.entityName), name: readableName(org.entityName) };
    return {
      key: org.code ?? `TCE:${org.entityName}`,
      label: org.code ? `${label.acronym} · ${label.name}` : `${label.name} (sem vínculo no QDD)`,
      value: countFor(org),
      displayValue: hasContracts
        ? countLabel(org.contractCount, 'contrato', 'contratos')
        : countLabel(org.otherCount, 'processo', 'processos'),
      color: CHART_CATEGORICAL[i % CHART_CATEGORICAL.length],
      tooltipRows: [
        { label: `Contratos (${org.contractCount})`, value: formatMoney(org.contractValue) },
        { label: `Outras contratações (${org.otherCount})`, value: formatMoney(org.otherValue) },
      ],
    };
  });
  const restOrgs = rankedOrgs.length - orgRows.length;
  const years: ColumnItem[] = profile.byYear.map((y) => ({
    key: String(y.year),
    label: String(y.year),
    value: y.contractValue + y.otherValue,
    title: String(y.year),
    big: { label: 'Contratado no ano (parcela do fornecedor)', value: formatMoney(y.contractValue + y.otherValue) },
    rows: [
      { label: `Contratos (${y.contractCount})`, value: compactMoney(y.contractValue) },
      { label: `Outras contratações (${y.otherCount})`, value: compactMoney(y.otherValue) },
    ],
  }));
  const top = supplier.topOrganizationCode
    ? orgLabelOf(supplier.topOrganizationCode, names)
    : supplier.topEntityName
      ? { acronym: readableName(supplier.topEntityName), name: readableName(supplier.topEntityName) }
      : null;
  const facts: { label: string; value: string; detail?: string }[] = [
    {
      label: 'Contratado',
      value: formatMoney(supplier.contractValue),
      detail: countLabel(supplier.contractCount, 'contrato', 'contratos'),
    },
    {
      label: 'Vigente hoje',
      value: supplier.activeContractCount > 0 ? formatMoney(supplier.activeContractValue) : '—',
      detail:
        supplier.activeContractCount > 0
          ? `${countLabel(supplier.activeContractCount, 'contrato', 'contratos')} · até ${formatIsoDate(supplier.lastContractEnd)}`
          : supplier.lastContractEnd && supplier.lastContractEnd < todayIso
            ? `último venceu em ${formatIsoDate(supplier.lastContractEnd)}`
            : 'nenhum contrato vigente',
    },
    {
      label: 'Média por contrato',
      value: profile.averageContract != null ? formatMoney(profile.averageContract) : '—',
    },
    {
      label: 'Principal órgão por valor',
      value: top ? top.acronym : '—',
      detail:
        top && supplier.topOrganizationShare != null
          ? `${formatPercent(supplier.topOrganizationShare)} do contratado · ${countLabel(supplier.organizationCount, 'órgão', 'órgãos')} no total`
          : countLabel(supplier.organizationCount, 'órgão', 'órgãos'),
    },
    {
      label: 'Outras contratações',
      value: supplier.otherCount > 0 ? formatMoney(supplier.otherValue) : '—',
      detail: countLabel(supplier.otherCount, 'processo', 'processos'),
    },
  ];
  return (
    <div className="space-y-5">
      <dl className="grid gap-x-6 gap-y-3 sm:grid-cols-3 xl:grid-cols-5">
        {facts.map((f) => (
          <div key={f.label} className="min-w-0">
            <dt>
              <MicroLabel>{f.label}</MicroLabel>
            </dt>
            <dd className="mt-1 whitespace-nowrap text-[15px] font-semibold tabular-nums">{f.value}</dd>
            {f.detail ? <dd className="truncate text-[12.5px] text-[#4a504b]" title={f.detail}>{f.detail}</dd> : null}
          </div>
        ))}
      </dl>
      <div className="grid gap-x-10 gap-y-6 min-[1180px]:grid-cols-2">
        <div className="min-w-0">
          <MicroLabel>{hasContracts ? 'Órgãos com mais contratos' : 'Órgãos com mais processos'}</MicroLabel>
          <div className="mt-3">
            {orgRows.length > 0 ? <HorizontalBarList rows={orgRows} /> : <VizEmpty>Sem órgão identificado.</VizEmpty>}
            {restOrgs > 0 ? (
              <p className="mt-2 text-[12.5px] text-[#80857f]">e mais {countLabel(restOrgs, 'órgão', 'órgãos')}.</p>
            ) : null}
          </div>
        </div>
        <div className="min-w-0">
          <MicroLabel>Por ano do registro</MicroLabel>
          <div className="mt-3">
            <ColumnChart items={years} color={STAGE_COLORS.budget} height="h-36" />
          </div>
        </div>
      </div>
    </div>
  );
}

// ── Detalhe de um fornecedor ─────────────────────────────────────────────────

export function SupplierDetail({ supplierKey, todayIso }: { supplierKey: string; todayIso: string }) {
  const [state, setState] = useState<{ data: SupplierDetailDto } | { error: string } | null>(null);
  const [retry, setRetry] = useState(0);

  useEffect(() => {
    const controller = new AbortController();
    api<SupplierDetailDto>(`/suppliers/detail?chave=${encodeURIComponent(supplierKey)}`, { signal: controller.signal })
      .then((data) => {
        if (!controller.signal.aborted) setState({ data });
      })
      .catch((error: unknown) => {
        if (!controller.signal.aborted) {
          setState({ error: error instanceof Error ? error.message : 'falha ao consultar a API.' });
        }
      });
    return () => controller.abort();
  }, [supplierKey, retry]);

  if (!state) {
    return (
      <div role="status" aria-label="Carregando perfil do fornecedor">
        <Skeleton className="h-32 w-full" />
      </div>
    );
  }
  if ('error' in state) {
    return (
      <div className="space-y-3">
        <VizEmpty>Não foi possível carregar o perfil deste fornecedor ({state.error}).</VizEmpty>
        <Button
          type="button"
          variant="outline"
          size="sm"
          onClick={() => {
            setState(null);
            setRetry((n) => n + 1);
          }}
        >
          Tentar de novo
        </Button>
      </div>
    );
  }
  const detail = state.data;
  const contracts = detail.records.filter((r) => r.type === 'CONTRATO');
  const others = detail.records.filter((r) => r.type !== 'CONTRATO');

  return (
    <div className="space-y-5">
      <SupplierProfileView
        supplier={detail.supplier}
        profile={detail.profile}
        names={detail.organizationNames}
        todayIso={todayIso}
      />
      <div className="flex flex-wrap items-center gap-3 border-t border-[#e1e3dd] pt-4 text-[13px] text-[#4a504b]">
        <span>
          {countLabel(contracts.length, 'contrato', 'contratos')}
          {others.length > 0 ? ` e ${countLabel(others.length, 'outra contratação', 'outras contratações')}` : ''},
          de {detail.supplier.firstYear} a {detail.supplier.lastYear}.
        </span>
        <Button
          type="button"
          variant="outline"
          size="sm"
          onClick={() => exportSupplierCsv(detail, todayIso)}
          className="ml-auto h-8 gap-1.5 text-[13px]"
        >
          <DownloadIcon className="size-3.5" />
          Exportar CSV ({detail.records.length.toLocaleString('pt-BR')})
        </Button>
      </div>
      <div className="overflow-x-auto border border-[#e1e3dd] bg-white">
        <table className="w-full min-w-[60rem] border-collapse text-left text-[13px]">
          <thead>
            <tr className="border-b border-[#e1e3dd] bg-[#f5f6f2] text-[11px] font-semibold uppercase tracking-wide text-[#5a605b]">
              <th className="px-3 py-2">Tipo / Nº</th>
              <th className="px-3 py-2">Órgão</th>
              <th className="px-3 py-2">Objeto</th>
              <th className="px-3 py-2">Vigência / Situação</th>
              <th className="px-3 py-2 text-right">Valor</th>
              <th className="px-3 py-2 text-right">TCE-AC</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-[#ecede8]">
            {detail.records.map((rec) => {
              const org = organizationLabel(rec);
              const situation = procurementSituation(rec, todayIso);
              const start = parseProcurementDate(rec.startDate);
              const end = parseProcurementDate(rec.endDate);
              const shared = rec.supplierShare < rec.estimatedValue - 0.005;
              return (
                <tr key={`${rec.type}|${rec.year}|${rec.externalId ?? rec.id}`} className="align-top">
                  <td className="whitespace-nowrap px-3 py-2">
                    <div className="font-medium">{PROCUREMENT_TYPE_META[rec.type].shortLabel}</div>
                    <div className="text-[#80857f] tabular-nums">
                      {rec.number}/{rec.year}
                    </div>
                  </td>
                  <td className="px-3 py-2">
                    {org.acronym ? <div className="font-medium">{org.acronym}</div> : null}
                    <div className="text-[12px] text-[#80857f]">{org.name}</div>
                  </td>
                  <td className="max-w-[28rem] px-3 py-2">
                    <div className="line-clamp-3" title={rec.object ?? undefined}>
                      {rec.object ?? '—'}
                    </div>
                  </td>
                  <td className="whitespace-nowrap px-3 py-2 tabular-nums">
                    <div>
                      {start ? formatIsoDate(start) : '—'}
                      {end ? ` a ${formatIsoDate(end)}` : ''}
                    </div>
                    {situation ? (
                      <div
                        className={cn(
                          'text-[12px]',
                          situation === 'VIGENTE' ? 'font-medium text-marca-escura' : 'text-[#80857f]',
                        )}
                      >
                        {PROCUREMENT_SITUATION_LABELS[situation]}
                      </div>
                    ) : null}
                  </td>
                  <td
                    className="whitespace-nowrap px-3 py-2 text-right tabular-nums"
                    title={
                      shared
                        ? `Processo de ${formatMoney(rec.estimatedValue)} com mais de um fornecedor: a parcela é o rateio igual entre eles.`
                        : undefined
                    }
                  >
                    {formatMoney(rec.supplierShare)}
                    {shared ? <div className="text-[12px] text-[#80857f]">de {formatMoney(rec.estimatedValue)}</div> : null}
                    <PublishedValueNote record={rec} className="ml-auto max-w-52" />
                  </td>
                  <td className="px-3 py-2 text-right">
                    {rec.detailUrl ? (
                      <a
                        href={rec.detailUrl}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="inline-flex items-center gap-1 text-marca-escura hover:underline"
                      >
                        Abrir
                        <ExternalLinkIcon className="size-3.5" />
                      </a>
                    ) : (
                      '—'
                    )}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </div>
  );
}

// ── Painel ───────────────────────────────────────────────────────────────────

/**
 * Ótica `Contratos (TCE-AC)` da aba `Fornecedores` (contrato, seção 7.10): quem o Estado contrata, em **todos os
 * anos** coletados do TCE-AC, com os contratos de cada um. Não segue o exercício do
 * cabeçalho. A rota agrega e pagina no servidor; a primeira consulta só sai quando a
 * aba é aberta (`active`), para não pesar a carga do restante do painel.
 *
 * Órgão e ano recortam tudo (régua, panorama e tabela); a busca e os filtros de
 * contrato só recortam a tabela, para o panorama continuar sendo do recorte inteiro.
 */
function SupplierSelector({
  selected,
  suggestions,
  onSelect,
  pagePadding,
  collectionStatus,
  children,
}: {
  selected: SearchableComboboxItem | null;
  suggestions: SupplierSummary[];
  onSelect: (supplier: SearchableComboboxItem | null) => void;
  pagePadding: string;
  collectionStatus: string;
  children?: ReactNode;
}) {
  const supplierId = useId();
  const [search, setSearch] = useState('');
  const [result, setResult] = useState<{ query: string; items: SearchableComboboxItem[]; failed?: boolean } | null>(null);
  const query = search.trim();

  useEffect(() => {
    if (!query) return;
    const controller = new AbortController();
    const timer = setTimeout(() => {
      api<SearchableComboboxItem[]>(`/suppliers/options?busca=${encodeURIComponent(query)}`, { signal: controller.signal })
        .then((items) => {
          if (!controller.signal.aborted) setResult({ query, items });
        })
        .catch(() => {
          if (!controller.signal.aborted) setResult({ query, items: [], failed: true });
        });
    }, SEARCH_DEBOUNCE_MS);
    return () => {
      clearTimeout(timer);
      controller.abort();
    };
  }, [query]);

  const current = result?.query === query ? result : null;
  const items = query
    ? current?.items ?? []
    : [
      { value: '', label: 'Todos os fornecedores' },
      ...(selected ? [selected] : []),
      ...suggestions
        .filter((supplier) => supplier.key !== selected?.value)
        .map((supplier) => ({ value: supplier.key, label: supplier.name })),
    ];
  const emptyMessage = !current ? 'Buscando fornecedores…'
    : current.failed ? 'Busca temporariamente indisponível.'
      : 'Nenhum fornecedor encontrado';

  return (
    <section aria-label="Filtros de fornecedores" className="orcamento-filters border-b border-[#e1e3dd]">
      <div className={cn('flex flex-wrap items-center gap-x-4 gap-y-2.5 py-3.5', children && 'border-b border-[#e1e3dd]', pagePadding)}>
        <div className="flex min-w-0 flex-1 basis-full flex-col gap-1.5 sm:max-w-[32rem] sm:basis-72 sm:flex-row sm:items-center sm:gap-3">
          <label htmlFor={supplierId} className="text-sm font-medium">Fornecedor</label>
          <SearchableCombobox
            className="min-w-0"
            inputId={supplierId}
            ariaLabel="Fornecedor"
            placeholder="Buscar fornecedor pelo nome"
            value={selected?.value ?? ''}
            items={items}
            emptyMessage={emptyMessage}
            onSearchChange={setSearch}
            onChange={(key) => onSelect(items.find((item) => item.value === key && key !== '') ?? null)}
          />
        </div>
        {selected ? (
          <Button type="button" variant="outline" size="sm" className="h-8 md:h-9" onClick={() => onSelect(null)}>
            Voltar à visão geral
          </Button>
        ) : (
          <span role="status" className="text-[12.5px] tabular-nums text-[#80857f] sm:ml-auto">
            {collectionStatus}
          </span>
        )}
      </div>
      {children}
    </section>
  );
}

export const SupplierPanel = memo(function SupplierPanel({
  active,
  pagePadding,
}: {
  active: boolean;
  pagePadding: string;
}) {
  const [started, setStarted] = useState(active);
  if (active && !started) setStarted(true);

  const [search, setSearch] = useState('');
  const [debouncedSearch, setDebouncedSearch] = useState('');
  const [organization, setOrganization] = useState('');
  const [year, setYear] = useState('');
  const [sort, setSort] = useState<SupplierSort>('contractValue');
  const [onlyWithContracts, setOnlyWithContracts] = useState(true);
  const [onlyActive, setOnlyActive] = useState(false);
  const [page, setPage] = useState(1);
  const [selectedSupplier, setSelectedSupplier] = useState<SearchableComboboxItem | null>(null);
  const filterId = useId();
  const profileHeading = useRef<HTMLHeadingElement>(null);
  // Última resposta boa (fica na tela) e o erro da consulta mais recente, separados:
  // uma falha passageira não pode tirar busca, filtros e páginas da tela.
  const [result, setResult] = useState<{ query: string; data: SupplierListDto } | null>(null);
  const [failure, setFailure] = useState<{ query: string; message: string } | null>(null);
  const [retry, setRetry] = useState(0);
  // Fixado na montagem: a vigência é medida contra hoje em Rio Branco, como na rota.
  const [todayIso] = useState(() => todayInRioBranco());

  // A página volta para 1 só quando a busca efetiva muda: zerar a cada tecla
  // dispararia uma consulta com a busca antiga antes da nova.
  useEffect(() => {
    const timer = setTimeout(() => {
      if (search === debouncedSearch) return;
      setDebouncedSearch(search);
      setPage(1);
    }, SEARCH_DEBOUNCE_MS);
    return () => clearTimeout(timer);
  }, [search, debouncedSearch]);

  const query =
    `?orgao=${encodeURIComponent(organization)}&ano=${year}` +
    `&busca=${encodeURIComponent(debouncedSearch.trim())}&ordem=${sort}&pagina=${page}` +
    `&com_contrato=${onlyWithContracts ? '1' : '0'}&vigentes=${onlyActive ? '1' : '0'}`;

  useEffect(() => {
    if (!started) return;
    let cancelled = false;
    api<SupplierListDto>(`/suppliers${query}`)
      .then((data) => {
        if (cancelled) return;
        setResult({ query, data });
        setFailure(null);
      })
      .catch((error: unknown) => {
        if (!cancelled) {
          setFailure({ query, message: error instanceof Error ? error.message : 'falha ao consultar a API.' });
        }
      });
    return () => {
      cancelled = true;
    };
  }, [started, query, retry]);

  const changeQuery = (apply: () => void) => {
    apply();
    setPage(1);
  };

  const retryButton = (
    <Button type="button" variant="outline" size="sm" className="h-8" onClick={() => setRetry((n) => n + 1)}>
      Tentar de novo
    </Button>
  );

  const data = result?.data;
  if (!data && failure) {
    return (
      <div className={cn('space-y-3 py-10', pagePadding)}>
        <VizEmpty>
          Não foi possível carregar os fornecedores ({failure.message}). Confira se o coletor{' '}
          <code className="font-mono text-xs">npm run collect:procurements</code> já gravou os contratos.
        </VizEmpty>
        {retryButton}
      </div>
    );
  }
  if (!data) {
    return (
      <div className={cn('space-y-6 py-8', pagePadding)}>
        <Skeleton className="h-12 w-full" />
        <Skeleton className="h-24 w-full" />
        <Skeleton className="h-96 w-full" />
      </div>
    );
  }

  if (data.overall.suppliers === 0 && !data.scope.organization && data.scope.year == null) {
    return (
      <div className={cn('py-10', pagePadding)}>
        <VizEmpty>
          Nenhum contrato coletado do TCE-AC. Execute{' '}
          <code className="font-mono text-xs">npm run collect:procurements</code> para carregar os anos desde 2021.
        </VizEmpty>
      </div>
    );
  }

  const failed = failure?.query === query;
  const refreshing = result.query !== query && !failed;
  const { totals, overview, organizationNames: names } = data;
  const firstYear = data.years[0];
  const lastYear = data.years.at(-1);
  const yearRange = firstYear === lastYear ? String(firstYear) : `${firstYear}–${lastYear}`;
  const collectionLabel = data.collectedAt ? `Coleta em ${formatCollectedAt(data.collectedAt)}` : 'Sem data de coleta';
  const collectionStatus = refreshing
    ? 'Atualizando dados…'
    : `Dados de ${yearRange} · ${collectionLabel}`;
  const renderControls = (filters?: ReactNode) => (
    <SupplierSelector
      selected={selectedSupplier}
      suggestions={overview.topSuppliers}
      onSelect={setSelectedSupplier}
      pagePadding={pagePadding}
      collectionStatus={collectionStatus}
    >
      {filters}
    </SupplierSelector>
  );
  if (selectedSupplier) {
    return (
      <div className="pb-12">
        {renderControls()}
        <section aria-label="Perfil do fornecedor" className={cn('space-y-6 pt-6', pagePadding)}>
          <header className="space-y-1">
            <h2 ref={profileHeading} tabIndex={-1} className="text-xl font-semibold sm:text-2xl">
              {selectedSupplier.label}
            </h2>
            <p className="text-sm text-muted-foreground">Histórico em todos os anos e órgãos com dados coletados.</p>
          </header>
          <SupplierDetail key={selectedSupplier.value} supplierKey={selectedSupplier.value} todayIso={todayIso} />
        </section>
      </div>
    );
  }

  const tableFiltered = debouncedSearch.trim() !== '' || !onlyWithContracts || onlyActive;
  const scopeOrg = data.scope.organization;
  const scopeOrgLabel = scopeOrg ? orgLabelOf(scopeOrg, names) : null;
  const scopeLabel =
    [scopeOrgLabel?.acronym, data.scope.year != null ? String(data.scope.year) : null].filter(Boolean).join(' · ') ||
    `todos os órgãos, ${yearRange}`;

  const organizationOptions = [
    { value: '', label: 'Todos os órgãos' },
    ...overview.organizations
      .filter((o) => o.code != null)
      .map((o) => {
        const label = orgLabelOf(o.code, names);
        return { value: o.code as string, label: `${label.acronym} · ${label.name}`, acronym: label.acronym };
      })
      .sort((a, b) => a.acronym.localeCompare(b.acronym, 'pt-BR'))
      .map(({ value, label }) => ({ value, label })),
    ...(overview.organizations.some((o) => o.code == null)
      ? [{ value: SUPPLIER_UNMATCHED_ORG, label: 'Sem vínculo no QDD' }]
      : []),
  ];
  // O órgão escolhido pode não ter contrato no ano: continua na lista para não sumir do filtro.
  if (organization && !organizationOptions.some((o) => o.value === organization)) {
    organizationOptions.push({ value: organization, label: `${orgLabelOf(organization, names).acronym} (sem contrato no ano)` });
  }
  const yearOptions = [
    { value: '', label: 'Todos' },
    ...[...data.years].reverse().map((y) => ({ value: String(y), label: String(y) })),
  ];

  const topRows: RankItem[] = overview.topSuppliers.map((s) => ({
    key: s.key,
    label: s.name,
    value: s.contractValue,
    sub: s.topOrganizationCode ? `Principal órgão: ${orgLabelOf(s.topOrganizationCode, names).acronym}` : undefined,
    tooltipRows: [
      { label: 'Contratado', value: formatMoney(s.contractValue) },
      { label: `Contratos`, value: s.contractCount.toLocaleString('pt-BR') },
      { label: 'Vigente hoje', value: formatMoney(s.activeContractValue) },
    ],
  }));
  const topValue = overview.topSuppliers.reduce((acc, s) => acc + s.contractValue, 0);

  const yearItems: ColumnItem[] = overview.byYear.map((y) => ({
    key: String(y.year),
    label: String(y.year),
    value: y.contractValue,
    title: `Contratos de ${y.year}`,
    big: { label: countLabel(y.contractCount, 'contrato', 'contratos'), value: formatMoney(y.contractValue) },
    rows: [{ label: 'Fornecedores', value: y.supplierCount.toLocaleString('pt-BR') }],
    selected: data.scope.year === y.year,
    onClick: () => changeQuery(() => setYear(data.scope.year === y.year ? '' : String(y.year))),
  }));
  const bestYear = overview.byYear.reduce<(typeof overview.byYear)[number] | null>(
    (best, y) => (!best || y.contractValue > best.contractValue ? y : best),
    null,
  );

  const expiryItems: ColumnItem[] = [
    ...overview.expiry.months.map((m) => ({
      key: m.month,
      label: monthLabel(m.month),
      value: m.value,
      title: `Vencem em ${monthLabel(m.month)}`,
      big: { label: countLabel(m.count, 'contrato', 'contratos'), value: formatMoney(m.value) },
    })),
    {
      key: 'later',
      label: 'depois',
      value: overview.expiry.later.value,
      title: 'Vencem depois de 12 meses',
      big: {
        label: countLabel(overview.expiry.later.count, 'contrato', 'contratos'),
        value: formatMoney(overview.expiry.later.value),
      },
      muted: true,
    },
  ];
  const expiry3 = overview.expiry.months.slice(0, 3);
  const expiry3Count = expiry3.reduce((acc, m) => acc + m.count, 0);
  const expiry3Value = expiry3.reduce((acc, m) => acc + m.value, 0);
  const expiry12Count = overview.expiry.months.reduce((acc, m) => acc + m.count, 0);

  return (
    <div className="pb-12">
      {renderControls(
        <div className={cn('grid items-start gap-x-5 gap-y-3.5 py-3.5 md:grid-cols-2 xl:grid-cols-[minmax(0,1fr)_minmax(0,1.15fr)_auto]', pagePadding)}>
          <div role="group" aria-label="Recorte do painel" className="grid grid-cols-[minmax(0,1fr)_minmax(8.25rem,0.55fr)] gap-x-2 gap-y-1.5">
            <label htmlFor={`${filterId}-org`} className={filterLabelClassName}>Órgão</label>
            <label htmlFor={`${filterId}-year`} className={filterLabelClassName}>Ano do registro</label>
            <SearchableCombobox
              className="min-w-0"
              inputId={`${filterId}-org`}
              ariaLabel="Órgão"
              value={organization}
              onChange={(v) => changeQuery(() => setOrganization(v))}
              placeholder="Todos os órgãos"
              items={organizationOptions}
            />
            <SearchableCombobox
              className="min-w-0"
              inputId={`${filterId}-year`}
              ariaLabel="Ano do registro"
              value={year}
              onChange={(v) => changeQuery(() => setYear(v))}
              placeholder="Todos"
              items={yearOptions}
            />
            {organization || year ? (
              <button
                type="button"
                onClick={() =>
                  changeQuery(() => {
                    setOrganization('');
                    setYear('');
                  })
                }
                className="col-span-2 w-fit py-0.5 text-xs text-marca-escura hover:underline"
              >
                Limpar recorte
              </button>
            ) : null}
          </div>
          <div role="group" aria-label="Lista de fornecedores" className="grid gap-2 min-[440px]:grid-cols-2 md:border-l md:border-[#e2e7df] md:pl-5">
            <div className="min-w-0 space-y-1.5">
              <label htmlFor={`${filterId}-search`} className={filterLabelClassName}>Buscar na lista</label>
              <div className="relative">
                <SearchIcon aria-hidden="true" className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" />
                <Input
                  id={`${filterId}-search`}
                  value={search}
                  onChange={(e) => setSearch(e.target.value)}
                  placeholder="Nome do fornecedor"
                  className="pl-9 md:h-9"
                />
              </div>
            </div>
            <div className="min-w-0 space-y-1.5">
              <label htmlFor={`${filterId}-sort`} className={filterLabelClassName}>Ordenar por</label>
              <SearchableCombobox
                inputId={`${filterId}-sort`}
                ariaLabel="Ordenar por"
                value={sort}
                onChange={(v) => changeQuery(() => setSort(v as SupplierSort))}
                placeholder="Valor contratado"
                items={SORT_OPTIONS}
              />
            </div>
          </div>
          <div role="group" aria-labelledby={`${filterId}-contracts`} className="min-w-0 md:col-span-2 xl:col-span-1 xl:border-l xl:border-[#e2e7df] xl:pl-5">
            <span id={`${filterId}-contracts`} className={cn(filterLabelClassName, 'mb-1.5')}>Contratos</span>
            <div className="flex min-h-8 flex-wrap items-center gap-x-4 gap-y-2 md:min-h-9">
              {[
                {
                  label: 'Só com contrato',
                  checked: onlyWithContracts,
                  toggle: () => setOnlyWithContracts((v) => !v),
                  title: 'Desmarcado, entram também os fornecedores que só têm inexigibilidade, adesão ou equivalente de contrato.',
                },
                {
                  label: 'Só com contrato vigente',
                  checked: onlyActive,
                  toggle: () => setOnlyActive((v) => !v),
                  title: 'Só os fornecedores com ao menos um contrato vigente hoje, no recorte.',
                },
              ].map(({ label, checked, toggle, title }) => (
                <label key={label} className="flex min-h-8 cursor-pointer items-center gap-2 text-[13px]" title={title}>
                  <Checkbox
                    checked={checked}
                    onCheckedChange={() => changeQuery(toggle)}
                    className="rounded-none border-[#80857f] shadow-none data-[state=checked]:border-[#141714] data-[state=checked]:bg-[#141714] data-[state=checked]:text-white"
                  />
                  {label}
                </label>
              ))}
            </div>
          </div>
        </div>,
      )}

      <section
        aria-label="Indicadores de fornecedores"
        className={cn(
          'orcamento-kpis grid gap-y-6 border-b border-[#e1e3dd] bg-[#f5f6f2] py-6 min-[1360px]:!grid-cols-5',
          pagePadding,
          refreshing && 'opacity-60',
        )}
      >
        <KpiCell
          label="Fornecedores"
          value={totals.suppliers.toLocaleString('pt-BR')}
          detail={
            tableFiltered
              ? `de ${data.overall.suppliers.toLocaleString('pt-BR')} no recorte · ${totals.withContracts.toLocaleString('pt-BR')} com contrato`
              : `${data.overall.withContracts.toLocaleString('pt-BR')} com contrato · ${scopeLabel}`
          }
          title="Fornecedores distintos pelo nome (sem acento, pontuação ou diferença de maiúsculas). O portal não publica CNPJ."
        />
        <KpiCell
          label="Contratado"
          value={formatMoney(totals.contractValue)}
          detail={countLabel(totals.contractCount, 'contrato', 'contratos')}
          title="Soma dos contratos (tipo Contrato do TCE-AC) do recorte. Contrato com mais de um fornecedor conta uma vez, e o valor de cada fornecedor é o rateio igual entre eles."
        />
        <KpiCell
          label="Contratos vigentes"
          value={formatMoney(totals.activeContractValue)}
          detail={countLabel(totals.activeContractCount, 'contrato vigente', 'contratos vigentes')}
          title="Contratos com fim da vigência hoje ou depois, de qualquer ano em que foram firmados."
        />
        <KpiCell
          label="Concentração"
          value={overview.concentration != null ? formatPercent(overview.concentration) : '—'}
          detail={`do contratado com os 10 maiores${topValue > 0 ? ` · ${compactMoney(topValue)}` : ''}`}
          title="Parcela do valor contratado no recorte (órgão e ano, sem a busca) que ficou com os 10 maiores fornecedores."
        />
        <KpiCell
          label="Outras contratações"
          value={formatMoney(totals.otherValue)}
          detail={countLabel(totals.otherCount, 'processo', 'processos')}
          title="Inexigibilidades, adesões (carona) e equivalentes de contrato do mesmo fornecedor, contados por processo. Ficam à parte porque o contrato pode nascer de uma delas. Dispensas não entram: o portal do TCE-AC não publica o contratado da dispensa."
        />
      </section>

      {failed ? (
        <div
          className={cn(
            'flex flex-wrap items-center gap-3 border-b border-[#e5d8b0] bg-[#fdfaf0] py-3 text-[13px] text-[#5c4813]',
            pagePadding,
          )}
        >
          <span>
            A última consulta falhou ({failure.message}). A tela mostra o resultado anterior, sem o filtro, a busca ou a
            página que você acabou de escolher.
          </span>
          {retryButton}
        </div>
      ) : null}

      <section
        aria-label="Panorama dos fornecedores"
        className={cn('grid gap-x-10 gap-y-8 pt-8 min-[1180px]:grid-cols-2', pagePadding, refreshing && 'opacity-60')}
      >
        <VizBlock
          title="Maiores fornecedores"
          summary={
            overview.topSuppliers.length > 0 ? (
              <>
                Os 10 maiores ficaram com <b>{formatPercent(overview.concentration ?? 0)}</b> do contratado em{' '}
                {scopeLabel}. O maior é <b>{overview.topSuppliers[0].name}</b>, com{' '}
                <b>{compactMoney(overview.topSuppliers[0].contractValue)}</b>.
              </>
            ) : (
              'Nenhum contrato no recorte.'
            )
          }
        >
          {topRows.length > 0 ? (
            <HorizontalBarList rows={topRows} color={STAGE_COLORS.budget} />
          ) : (
            <VizEmpty>Nenhum fornecedor com contrato no recorte.</VizEmpty>
          )}
        </VizBlock>

        <VizBlock
          title="Órgãos que mais contratam"
          summary={
            <>
              Valor dos contratos por órgão{data.scope.year != null ? <> em <b>{data.scope.year}</b></> : ' em todos os anos'}.
              Clique num órgão para recortar a aba por ele.
            </>
          }
        >
          <OrganizationList
            rows={overview.organizations}
            names={names}
            selected={organization}
            onSelect={(code) => changeQuery(() => setOrganization(code))}
          />
        </VizBlock>

        <VizBlock
          title="Contratado por ano"
          summary={
            bestYear ? (
              <>
                Contratos pelo ano do registro no portal{scopeOrgLabel ? <> em <b>{scopeOrgLabel.acronym}</b></> : ''}. O
                maior ano foi <b>{bestYear.year}</b>, com <b>{compactMoney(bestYear.contractValue)}</b>. Clique num ano
                para recortar a aba.
              </>
            ) : (
              'Nenhum contrato no recorte.'
            )
          }
        >
          {yearItems.length > 0 ? (
            <ColumnChart items={yearItems} color={STAGE_COLORS.budget} />
          ) : (
            <VizEmpty>Nenhum contrato no recorte.</VizEmpty>
          )}
        </VizBlock>

        <VizBlock
          title="Vencimento dos contratos vigentes"
          summary={
            <>
              <b>{countLabel(expiry3Count, 'contrato vence', 'contratos vencem')}</b> nos próximos 3 meses (
              <b>{compactMoney(expiry3Value)}</b>) e {countLabel(expiry12Count, 'contrato', 'contratos')} em 12 meses. A
              coluna cinza junta o que vence depois.
            </>
          }
        >
          {expiry12Count + overview.expiry.later.count > 0 ? (
            <ColumnChart items={expiryItems} color={CHART_CATEGORICAL[1]} />
          ) : (
            <VizEmpty>Nenhum contrato vigente no recorte.</VizEmpty>
          )}
        </VizBlock>
      </section>

      <section className={cn('pt-8', pagePadding)}>
        <VizBlock
          title="Fornecedores e contratos"
          summary={
            <>
              Todos os anos coletados do Portal das Licitações do TCE-AC, sem depender do exercício do cabeçalho
              {scopeOrg || data.scope.year != null ? <>, no recorte <b>{scopeLabel}</b></> : ''}. Clique num fornecedor
              para ver o perfil dele (de todos os anos e órgãos) e os contratos. O fornecedor é identificado pelo nome,
              porque o portal não publica CNPJ: grafias diferentes da mesma empresa aparecem separadas.
            </>
          }
        >
          {data.rows.length === 0 ? (
            <VizEmpty>
              {debouncedSearch.trim() ? (
                <>
                  Nenhum fornecedor com “{debouncedSearch.trim()}” no nome
                  {onlyWithContracts ? ' entre os que têm contrato' : ''} no recorte. Apague a busca para voltar à lista.
                </>
              ) : onlyActive ? (
                'Nenhum fornecedor com contrato vigente no recorte.'
              ) : (
                'Nenhum fornecedor com contrato no recorte. Desmarque “Só com contrato” para ver os que só têm outras contratações.'
              )}
            </VizEmpty>
          ) : (
            <>
              <div className={cn('overflow-x-auto border border-[#e1e3dd]', refreshing && 'opacity-60')}>
                <table className="w-full min-w-[70rem] border-collapse text-left text-[13px]">
                  <thead>
                    <tr className="border-b border-[#e1e3dd] bg-[#f5f6f2] text-[11px] font-semibold uppercase tracking-wide text-[#5a605b]">
                      <th className="px-3 py-2.5">Fornecedor</th>
                      <th className="px-3 py-2.5" title="Órgão com mais valor com o fornecedor no recorte">
                        Principal órgão
                      </th>
                      <th className="px-3 py-2.5 text-right">Contratos</th>
                      <th className="px-3 py-2.5 text-right">Valor contratado</th>
                      <th className="px-3 py-2.5 text-right">Vigentes</th>
                      <th className="px-3 py-2.5 text-right" title="Fim da vigência mais distante entre os contratos">
                        Vigência até
                      </th>
                      <th className="px-3 py-2.5 text-right">Outras contratações</th>
                      <th className="px-3 py-2.5 text-right">Órgãos</th>
                      <th className="px-3 py-2.5 text-right">Anos</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[#ecede8]">
                    {data.rows.map((row: SupplierSummary) => {
                      const top = row.topOrganizationCode
                        ? orgLabelOf(row.topOrganizationCode, names)
                        : row.topEntityName
                          ? { acronym: readableName(row.topEntityName), name: readableName(row.topEntityName) }
                          : null;
                      return (
                        <tr
                          key={row.key}
                          className="cursor-pointer align-top hover:bg-[#f7f8f4]"
                          onClick={() => {
                            setSelectedSupplier({ value: row.key, label: row.name });
                            requestAnimationFrame(() => profileHeading.current?.focus());
                          }}
                        >
                          <td className="px-3 py-2.5">
                            <button
                              type="button"
                              className="inline-flex items-start gap-1.5 text-left font-medium text-marca-escura hover:underline"
                            >
                              {row.name}
                            </button>
                          </td>
                          <td className="max-w-[14rem] px-3 py-2.5" title={top?.name}>
                            {top ? (
                              <>
                                <div className="truncate">{top.acronym}</div>
                                {row.topOrganizationShare != null && row.organizationCount > 1 ? (
                                  <div className="text-[12px] text-[#80857f] tabular-nums">
                                    {formatPercent(row.topOrganizationShare)} do valor
                                  </div>
                                ) : null}
                              </>
                            ) : (
                              '—'
                            )}
                          </td>
                          <td className="px-3 py-2.5 text-right tabular-nums">
                            {row.contractCount.toLocaleString('pt-BR')}
                          </td>
                          <td className="whitespace-nowrap px-3 py-2.5 text-right tabular-nums">
                            {formatMoney(row.contractValue)}
                          </td>
                          <td className="whitespace-nowrap px-3 py-2.5 text-right tabular-nums">
                            {row.activeContractCount > 0 ? (
                              <>
                                {formatMoney(row.activeContractValue)}
                                <div className="text-[12px] text-[#80857f]">
                                  {countLabel(row.activeContractCount, 'contrato', 'contratos')}
                                </div>
                              </>
                            ) : (
                              '—'
                            )}
                          </td>
                          <td className="whitespace-nowrap px-3 py-2.5 text-right tabular-nums">
                            {formatIsoDate(row.lastContractEnd)}
                          </td>
                          <td
                            className="whitespace-nowrap px-3 py-2.5 text-right tabular-nums"
                            title={`Inexigibilidades: ${row.otherByType.INEXIGIBILIDADE.count} · Adesões: ${row.otherByType.ADESAO.count} · Equivalentes: ${row.otherByType.EQUIVALENTE_CONTRATO.count}${row.otherByType.DISPENSA.count ? ` · Dispensas: ${row.otherByType.DISPENSA.count}` : ''}`}
                          >
                            {row.otherCount > 0 ? (
                              <>
                                {formatMoney(row.otherValue)}
                                <div className="text-[12px] text-[#80857f]">
                                  {countLabel(row.otherCount, 'processo', 'processos')}
                                </div>
                              </>
                            ) : (
                              '—'
                            )}
                          </td>
                          <td className="px-3 py-2.5 text-right tabular-nums">{row.organizationCount}</td>
                          <td className="whitespace-nowrap px-3 py-2.5 text-right tabular-nums">
                            {row.firstYear === row.lastYear ? row.firstYear : `${row.firstYear}–${row.lastYear}`}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>

              <div className="mt-4 flex items-center justify-between text-[13px] text-[#4a504b]">
                <div className="tabular-nums">
                  Página {data.page} de {data.pageCount} ({countLabel(data.matched, 'fornecedor', 'fornecedores')})
                </div>
                <div className="flex items-center gap-2">
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    disabled={data.page <= 1 || refreshing}
                    onClick={() => setPage(data.page - 1)}
                    className="h-8 gap-1"
                  >
                    <ChevronLeftIcon className="size-4" />
                    Anterior
                  </Button>
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    disabled={data.page >= data.pageCount || refreshing}
                    onClick={() => setPage(data.page + 1)}
                    className="h-8 gap-1"
                  >
                    Próxima
                    <ChevronRightIcon className="size-4" />
                  </Button>
                </div>
              </div>
            </>
          )}
        </VizBlock>
      </section>
    </div>
  );
});
