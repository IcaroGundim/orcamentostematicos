'use client';

import { memo, useId, useState } from 'react';
import { DownloadIcon, SearchIcon } from 'lucide-react';
import { SearchableCombobox } from '@/components/domain/searchable-combobox';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Skeleton } from '@/components/ui/skeleton';
import { api, formatMoney } from '@/lib/api';
import {
  CREDITOR_GROUPS,
  CREDITOR_GROUP_LABELS,
  NOTES_EXPORT_LIMIT,
  creditorLabel,
  formatDocument,
  type NoteListDto,
  type NoteSort,
  type NoteStage,
} from '@/lib/expense-notes';
import { csvMoney, downloadBlob, escapeCsvCell, todayStamp } from '@/lib/export-utils';
import { compactMoney, formatPercent } from '@/lib/number-format';
import { cn } from '@/lib/utils';
import { VizBlock, VizEmpty } from './execution-visuals';
import {
  CoverageNote,
  EmptyNotes,
  ExpenseNoteTable,
  RemoteError,
  STAGE_TEXT,
  TextSwitch,
  countLabel,
  formatCollectedAt,
  formatIsoDate,
  orgLabel,
  useDebounced,
  useRemote,
} from './expense-note-trail';
import { KpiCell } from './procurement-panel';
import { YearSelector } from './revenue-panel';
import { ColumnChart, type ColumnItem } from './supplier-panel';

export const STAGE_OPTIONS: { value: NoteStage; label: string }[] = [
  { value: 'empenho', label: STAGE_TEXT.empenho.tab },
  { value: 'liquidacao', label: STAGE_TEXT.liquidacao.tab },
  { value: 'pagamento', label: STAGE_TEXT.pagamento.tab },
];

const MONTHS = [
  'Janeiro', 'Fevereiro', 'Março', 'Abril', 'Maio', 'Junho',
  'Julho', 'Agosto', 'Setembro', 'Outubro', 'Novembro', 'Dezembro',
];

const labelClassName = 'block text-xs font-medium text-[#4a504b]';

/** `profile`: a lista é a do perfil de um credor, e o nome do arquivo diz qual e de que ano do empenho. */
export function exportNotesCsv(data: NoteListDto, profile?: { creditorKey: string; commitmentYear: number | null }) {
  const text = STAGE_TEXT[data.stage];
  const isCommitment = data.stage === 'empenho';
  const header = [
    'Data', 'Numero', ...(isCommitment ? [] : ['Empenho', 'Ano_do_empenho']),
    'Credor', 'CNPJ', 'Classe_do_credor', 'Codigo_Orgao', 'Orgao', 'Unidade', 'Historico',
    text.value, ...(isCommitment ? ['Liquidado', 'Pago'] : []),
  ];
  const lines = data.rows.map((row) =>
    [
      formatIsoDate(row.date), row.number, ...(isCommitment ? [] : [row.noteNumber, row.noteYear]),
      creditorLabel({ key: row.creditorKey, name: row.creditorName }), formatDocument(row.creditorDocument), row.creditorClass,
      row.organizationCode, data.organizationNames[row.organizationCode] ?? '', row.unitName, row.history ?? '',
      csvMoney(row.value), ...(isCommitment ? [csvMoney(row.liquidated), csvMoney(row.paid)] : []),
    ]
      .map((value) => escapeCsvCell(value))
      .join(';'),
  );
  const period = [
    data.year ?? (isCommitment ? profile?.commitmentYear : null) ?? (profile?.commitmentYear ? null : 'todos'),
    !isCommitment && profile?.commitmentYear ? `de-empenhos-${profile.commitmentYear}` : null,
  ];
  const stageName = text.many.normalize('NFD').replace(/[\u0300-\u036f]/g, '');
  downloadBlob(
    new Blob(['\ufeff' + [header.join(';'), ...lines].join('\n')], { type: 'text/csv;charset=utf-8;' }),
    `${['notas', profile?.creditorKey, stageName, ...period, todayStamp()].filter(Boolean).join('-')}.csv`,
  );
}

/** Órgãos pelo valor do estágio; o clique filtra a aba e, de novo, desfaz. */
function OrganizationBars({
  data,
  selected,
  onSelect,
}: {
  data: NoteListDto;
  selected: string;
  onSelect: (code: string) => void;
}) {
  const [showAll, setShowAll] = useState(false);
  const rows = data.byOrganization;
  const max = Math.max(0, ...rows.map((row) => row.value));
  const text = STAGE_TEXT[data.stage];
  if (rows.length === 0) return <VizEmpty>Nenhuma nota com estes filtros.</VizEmpty>;
  return (
    <div>
      <div className={cn('grid gap-1', showAll && 'max-h-[26rem] overflow-y-auto pr-1')}>
        {(showAll ? rows : rows.slice(0, 8)).map((row) => {
          const label = orgLabel(row.code, data.organizationNames);
          const active = selected === row.code;
          return (
            <button
              key={row.code}
              type="button"
              aria-pressed={active}
              title={`${label.name}. Clique para ${active ? 'tirar o filtro' : 'ver só este órgão'}.`}
              onClick={() => onSelect(active ? '' : row.code)}
              className={cn(
                'grid grid-cols-[minmax(0,1fr)_auto] items-center gap-x-3.5 gap-y-1 px-1.5 py-1 text-left text-sm hover:bg-[#f5f6f2]',
                active && 'bg-[#eef0ea]',
              )}
            >
              <span className="truncate">
                <span className="font-medium">{label.acronym}</span>
                <span className="text-[#5a605b]"> · {countLabel(row.count, text.one, text.many)}</span>
              </span>
              <span className="whitespace-nowrap text-[#4a504b] tabular-nums">{compactMoney(row.value)}</span>
              <span className="col-span-2 h-2.5 bg-[#eff1ed]" aria-hidden>
                <span
                  className="block h-full"
                  style={{ width: `${max > 0 ? Math.max(1, (row.value / max) * 100) : 0}%`, backgroundColor: text.color }}
                />
              </span>
            </button>
          );
        })}
      </div>
      {rows.length > 8 ? (
        <button type="button" onClick={() => setShowAll((v) => !v)} className="mt-3 text-[13px] text-marca-escura hover:underline">
          {showAll ? 'Mostrar só os 8 maiores' : `Mostrar todos os ${rows.length} órgãos`}
        </button>
      ) : null}
    </div>
  );
}

/**
 * Aba `Notas` (contrato, seção 7.11): empenhos, liquidações e pagamentos do Portal da
 * Transparência, um estágio por vez. Tudo é filtrado, somado e paginado no servidor; a
 * primeira consulta só sai quando a aba é aberta (`active`).
 */
export const ExpenseNotesPanel = memo(function ExpenseNotesPanel({
  active,
  defaultYear,
  pagePadding,
  onOpenCreditor,
}: {
  active: boolean;
  /** Exercício do cabeçalho: o ano de partida, até a pessoa escolher outro na aba. */
  defaultYear: number | null;
  pagePadding: string;
  onOpenCreditor: (creditor: { key: string; label: string }) => void;
}) {
  const [started, setStarted] = useState(active);
  if (active && !started) setStarted(true);

  const [stage, setStage] = useState<NoteStage>('empenho');
  const [pickedYear, setPickedYear] = useState<number | null>(null);
  const [month, setMonth] = useState('');
  const [organization, setOrganization] = useState('');
  const [group, setGroup] = useState('');
  const [sort, setSort] = useState<NoteSort>('data');
  const [search, setSearch] = useState('');
  const settledSearch = useDebounced(search.trim());
  const [exporting, setExporting] = useState(false);
  const [exportError, setExportError] = useState<string | null>(null);
  const id = useId();

  const year = pickedYear ?? defaultYear;
  const scope = new URLSearchParams({
    estagio: stage,
    ano: year != null ? String(year) : '',
    mes: month,
    orgao: organization,
    grupo: group,
    busca: settledSearch,
    ordem: sort,
  }).toString();
  // A página vale para o recorte em que foi escolhida: outro recorte volta à primeira.
  const [pageOf, setPageOf] = useState<{ scope: string; page: number } | null>(null);
  const page = pageOf?.scope === scope ? pageOf.page : 1;
  const { data, error, refreshing, reload } = useRemote<NoteListDto>(started ? `/expense-notes?${scope}&pagina=${page}` : null);

  if (!data) {
    return error ? (
      <div className={cn('py-10', pagePadding)}>
        <RemoteError message={error} onRetry={reload}>
          Não foi possível carregar as notas.
        </RemoteError>
      </div>
    ) : (
      <div role="status" aria-label="Carregando as notas" className={cn('space-y-6 py-8', pagePadding)}>
        <Skeleton className="h-12 w-full" />
        <Skeleton className="h-24 w-full" />
        <Skeleton className="h-96 w-full" />
      </div>
    );
  }
  if (!data.ready) {
    return (
      <div className={cn('py-10', pagePadding)}>
        <VizEmpty>As notas de empenho, liquidação e pagamento ainda não foram coletadas do Portal da Transparência.</VizEmpty>
      </div>
    );
  }

  // O que está na tela é o estágio da resposta, e não o do botão recém-clicado.
  const text = STAGE_TEXT[data.stage];
  const { totals } = data;
  const isCommitment = data.stage === 'empenho';
  const filtered = Boolean(month || organization || group || settledSearch);
  const share = (value: number) => (totals.value > 0 ? `${formatPercent((value / totals.value) * 100)} do empenhado` : 'sem empenho');
  const exported = Math.min(totals.count, NOTES_EXPORT_LIMIT);

  const byMonth = new Map(data.byMonth.map((row) => [row.month, row]));
  const monthItems: ColumnItem[] = MONTHS.map((name, index) => {
    const row = byMonth.get(index + 1);
    const value = String(index + 1);
    return {
      key: value,
      label: name.slice(0, 3).toLowerCase(),
      value: row?.value ?? 0,
      title: `${name} de ${data.year}`,
      big: { label: countLabel(row?.count ?? 0, text.one, text.many), value: formatMoney(row?.value ?? 0) },
      selected: month === value,
      onClick: () => setMonth(month === value ? '' : value),
    };
  });
  const topMonth = data.byMonth.reduce<NoteListDto['byMonth'][number] | null>(
    (best, row) => (!best || row.value > best.value ? row : best),
    null,
  );

  const organizationItems = [
    { value: '', label: 'Todos os órgãos' },
    ...data.byOrganization
      .map((row) => {
        const label = orgLabel(row.code, data.organizationNames);
        return { value: row.code, label: `${label.acronym} · ${label.name}` };
      })
      .sort((a, b) => a.label.localeCompare(b.label, 'pt-BR')),
  ];
  // O órgão escolhido fica na lista mesmo sem nota no recorte, para o filtro não sumir.
  if (organization && !organizationItems.some((item) => item.value === organization)) {
    organizationItems.push({ value: organization, label: orgLabel(organization, data.organizationNames).acronym });
  }

  const exportCsv = async () => {
    setExporting(true);
    setExportError(null);
    try {
      exportNotesCsv(await api<NoteListDto>(`/expense-notes?${scope}&exportar=1`));
    } catch (failure) {
      setExportError(failure instanceof Error ? failure.message : 'falha ao consultar a API');
    } finally {
      setExporting(false);
    }
  };

  return (
    <div className="pb-12">
      <div className={cn('flex flex-wrap items-center gap-x-8 gap-y-2 border-b border-[#e1e3dd] py-3.5', pagePadding)}>
        <TextSwitch label="Tipo de nota" value={stage} options={STAGE_OPTIONS} onChange={setStage} />
        <span role="status" className="text-[12.5px] text-[#5a605b] tabular-nums sm:ml-auto">
          {refreshing ? 'Atualizando…' : `Portal da Transparência, coleta em ${formatCollectedAt(data.collectedAt)}`}
        </span>
      </div>
      <YearSelector
        years={data.years}
        value={refreshing && year != null && data.years.includes(year) ? year : (data.year ?? data.years.at(-1)!)}
        onChange={setPickedYear}
        pagePadding={pagePadding}
        label={isCommitment ? 'Ano do empenho' : `Ano da data de ${text.one}`}
      />

      <section
        aria-label="Filtros das notas"
        className={cn(
          'orcamento-filters grid items-end gap-x-4 gap-y-3 border-b border-[#e1e3dd] py-3.5 sm:grid-cols-2 xl:grid-cols-[minmax(0,1.5fr)_minmax(0,1.3fr)_minmax(0,1.2fr)_minmax(0,0.7fr)_minmax(0,0.8fr)]',
          pagePadding,
        )}
      >
        <div className="min-w-0 space-y-1.5">
          <label htmlFor={`${id}-search`} className={labelClassName}>
            Buscar
          </label>
          <div className="relative">
            <SearchIcon aria-hidden className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" />
            <Input
              id={`${id}-search`}
              value={search}
              onChange={(event) => setSearch(event.target.value)}
              placeholder="Credor, CNPJ, número ou histórico"
              className="pl-9 md:h-9"
            />
          </div>
        </div>
        <div className="min-w-0 space-y-1.5">
          <label htmlFor={`${id}-org`} className={labelClassName}>
            Órgão
          </label>
          <SearchableCombobox
            inputId={`${id}-org`}
            ariaLabel="Órgão"
            value={organization}
            onChange={setOrganization}
            placeholder="Todos os órgãos"
            items={organizationItems}
          />
        </div>
        <div className="min-w-0 space-y-1.5">
          <label htmlFor={`${id}-group`} className={labelClassName}>
            Tipo de credor
          </label>
          <SearchableCombobox
            inputId={`${id}-group`}
            ariaLabel="Tipo de credor"
            value={group}
            onChange={setGroup}
            placeholder="Todos"
            items={[{ value: '', label: 'Todos' }, ...CREDITOR_GROUPS.map((value) => ({ value, label: CREDITOR_GROUP_LABELS[value] }))]}
          />
        </div>
        <div className="min-w-0 space-y-1.5">
          <label htmlFor={`${id}-month`} className={labelClassName}>
            Mês
          </label>
          <SearchableCombobox
            inputId={`${id}-month`}
            ariaLabel="Mês"
            value={month}
            onChange={setMonth}
            placeholder="Todos"
            items={[{ value: '', label: 'Todos' }, ...MONTHS.map((label, index) => ({ value: String(index + 1), label }))]}
          />
        </div>
        <div className="min-w-0 space-y-1.5">
          <label htmlFor={`${id}-sort`} className={labelClassName}>
            Ordenar por
          </label>
          <SearchableCombobox
            inputId={`${id}-sort`}
            ariaLabel="Ordenar por"
            value={sort}
            onChange={(value) => setSort(value as NoteSort)}
            placeholder="Mais recentes"
            items={[
              { value: 'data', label: 'Mais recentes' },
              { value: 'valor', label: 'Maior valor' },
            ]}
          />
        </div>
        {filtered ? (
          <button
            type="button"
            onClick={() => {
              setSearch('');
              setOrganization('');
              setGroup('');
              setMonth('');
            }}
            className="w-fit text-xs text-marca-escura hover:underline sm:col-span-2 xl:col-span-5"
          >
            Limpar filtros
          </button>
        ) : null}
      </section>

      <section
        aria-label="Indicadores das notas"
        className={cn(
          'orcamento-kpis grid gap-y-6 border-b border-[#e1e3dd] bg-[#f5f6f2] py-6',
          !isCommitment && 'min-[1360px]:!grid-cols-5',
          pagePadding,
          refreshing && 'opacity-60',
        )}
      >
        <KpiCell
          label={text.tab}
          value={totals.count.toLocaleString('pt-BR')}
          detail={`para ${countLabel(totals.creditors, 'credor', 'credores')}`}
          title="Credores distintos pela raiz do CNPJ. Quem recebeu diária conta pelo nome; as outras pessoas físicas contam como um só credor."
        />
        <KpiCell
          label={text.value}
          value={formatMoney(totals.value)}
          detail={isCommitment ? 'com complementos, sem anulações' : `pela data de ${text.one}`}
        />
        {isCommitment ? (
          <>
            <KpiCell label="Liquidado" value={formatMoney(totals.liquidated ?? 0)} detail={share(totals.liquidated ?? 0)} />
            <KpiCell label="Pago" value={formatMoney(totals.paid ?? 0)} detail={share(totals.paid ?? 0)} />
            <KpiCell
              label="A pagar"
              value={formatMoney((totals.liquidated ?? 0) - (totals.paid ?? 0))}
              detail="liquidado e ainda não pago"
            />
          </>
        ) : (
          <KpiCell
            label="Valor médio"
            value={totals.count > 0 ? formatMoney(totals.value / totals.count) : '—'}
            detail={`por nota de ${text.one}`}
          />
        )}
        <KpiCell label="Maior nota" value={totals.count > 0 ? formatMoney(totals.largest) : '—'} detail={`de ${text.one}`} />
        {isCommitment ? null : (
          <KpiCell
            label="Notas já lidas"
            value={data.coverage?.share != null ? formatPercent(data.coverage.share) : '—'}
            detail={`do valor ${text.value.toLowerCase()} dos empenhos do ano e do anterior, sem os filtros`}
          />
        )}
      </section>

      <div className={cn('space-y-4 pt-5', pagePadding)}>
        {error ? (
          <RemoteError message={error} onRetry={reload}>
            A última consulta falhou, e a tela mostra o resultado anterior.
          </RemoteError>
        ) : null}
        <CoverageNote data={data} />
      </div>

      <section
        aria-label="Panorama das notas"
        className={cn('grid gap-x-10 gap-y-8 pt-5 min-[1180px]:grid-cols-2', pagePadding, refreshing && 'opacity-60')}
      >
        <VizBlock
          title={`${text.value} por mês`}
          summary={
            topMonth ? (
              <>
                O maior mês foi <b>{MONTHS[topMonth.month - 1]!.toLowerCase()}</b>, com <b>{compactMoney(topMonth.value)}</b>
                {isCommitment ? ', pela data do empenho' : ''}. Clique num mês para ver só as notas dele.
              </>
            ) : (
              'Nenhuma nota com estes filtros.'
            )
          }
        >
          <ColumnChart items={monthItems} color={text.color} />
        </VizBlock>
        <VizBlock
          title={`${text.value} por órgão`}
          summary={
            data.byOrganization[0] ? (
              <>
                <b>{orgLabel(data.byOrganization[0].code, data.organizationNames).acronym}</b> tem o maior valor, com{' '}
                <b>{compactMoney(data.byOrganization[0].value)}</b>. Clique num órgão para ver só as notas dele.
              </>
            ) : (
              'Nenhuma nota com estes filtros.'
            )
          }
        >
          <OrganizationBars data={data} selected={organization} onSelect={setOrganization} />
        </VizBlock>
      </section>

      <section className={cn('pt-8', pagePadding)}>
        <VizBlock
          title={text.tab}
          summary={
            <>
              Clique numa nota para ver o caminho dela: empenho, liquidações e pagamentos. O portal não publica as notas da
              ALEAC, do TCE e do TJAC.
            </>
          }
          action={
            data.rows.length > 0 ? (
              <div className="flex flex-wrap items-center gap-3 text-[13px]">
                {exportError ? <span role="alert">Não foi possível exportar ({exportError}).</span> : null}
                {totals.count > exported ? (
                  <span className="text-[#4a504b]">A exportação traz só as primeiras {exported.toLocaleString('pt-BR')} notas, na ordem da lista.</span>
                ) : null}
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  disabled={exporting || refreshing}
                  onClick={exportCsv}
                  className="h-8 gap-1.5 text-[13px]"
                >
                  <DownloadIcon className="size-3.5" />
                  {exporting ? 'Exportando…' : `Exportar CSV (${exported.toLocaleString('pt-BR')})`}
                </Button>
              </div>
            ) : null
          }
        >
          {data.rows.length === 0 ? (
            <EmptyNotes data={data} filtered={filtered} />
          ) : (
            <ExpenseNoteTable
              key={scope}
              data={data}
              refreshing={refreshing}
              onPage={(next) => setPageOf({ scope, page: next })}
              onOpenCreditor={onOpenCreditor}
            />
          )}
        </VizBlock>
      </section>
    </div>
  );
});
