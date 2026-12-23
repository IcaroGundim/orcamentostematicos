'use client';

import { memo, useEffect, useId, useRef, useState } from 'react';
import { SearchIcon } from 'lucide-react';
import { SearchableCombobox } from '@/components/domain/searchable-combobox';
import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
import { Input } from '@/components/ui/input';
import { Skeleton } from '@/components/ui/skeleton';
import { formatMoney } from '@/lib/api';
import { STAGE_COLORS } from '@/lib/chart-palette';
import {
  CREDITOR_GROUPS,
  CREDITOR_GROUP_LABELS,
  creditorLabel,
  formatDocument,
  type CreditorDetailDto,
  type CreditorListDto,
  type CreditorOrganizationRow,
  type CreditorSort,
  type CreditorSummary,
  type CreditorYearRow,
  type NoteListDto,
  type NoteStage,
} from '@/lib/expense-notes';
import { expenseElementName } from '@/lib/expense-nature';
import { compactMoney, formatPercent } from '@/lib/number-format';
import { todayInRioBranco } from '@/lib/procurement';
import { readableName } from '@/lib/readable-name';
import { cn } from '@/lib/utils';
import { HorizontalBarList, MicroLabel, VizBlock, VizEmpty, type RankItem } from './execution-visuals';
import {
  CoverageNote,
  EmptyNotes,
  ExpenseNoteTable,
  Pager,
  RemoteError,
  STAGE_TEXT,
  TextSwitch,
  countLabel,
  formatCollectedAt,
  orgLabel,
  useDebounced,
  useRemote,
} from './expense-note-trail';
import { STAGE_OPTIONS } from './expense-notes-panel';
import { KpiCell } from './procurement-panel';
import { ColumnChart, SupplierDetail, SupplierPanel, type ColumnItem } from './supplier-panel';

export interface SelectedCreditor {
  key: string;
  label: string;
}

type Lens = 'notes' | 'contracts';

const LENSES: { value: Lens; label: string }[] = [
  { value: 'notes', label: 'Empenhos, liquidações e pagamentos' },
  { value: 'contracts', label: 'Contratos (TCE-AC)' },
];

const SORT_OPTIONS: { value: CreditorSort; label: string }[] = [
  { value: 'paid', label: 'Valor pago' },
  { value: 'committed', label: 'Valor empenhado' },
  { value: 'liquidated', label: 'Valor liquidado' },
  { value: 'payable', label: 'A pagar do ano' },
  { value: 'priorPayable', label: 'A pagar de anos anteriores' },
  { value: 'noteCount', label: 'Nº de empenhos' },
  { value: 'name', label: 'Nome' },
];

const CENT = 0.005;
const labelClassName = 'block text-xs font-medium text-[#4a504b]';

/** O portal nem sempre registra o pagamento feito depois do ano do empenho (contrato, seção 6.12). */
const PRIOR_PAYABLE_HINT =
  'Liquidado e sem pagamento no portal, de empenhos de anos anteriores. O portal pode não ter registrado o pagamento: confirme no SICAF antes de tratar como dívida.';

const yearSpan = (first: number, last: number) => (first === last ? String(first) : `${first} a ${last}`);

function stageRows(row: { committed: number; liquidated: number; paid: number }) {
  return [
    { label: 'Empenhado', value: formatMoney(row.committed) },
    { label: 'Liquidado', value: formatMoney(row.liquidated) },
    { label: 'Pago', value: formatMoney(row.paid) },
  ];
}

function yearColumns(rows: CreditorYearRow[], selected?: number | null, onSelect?: (year: number | null) => void): ColumnItem[] {
  return rows.map((row) => ({
    key: String(row.year),
    label: String(row.year),
    value: row.paid,
    title: `Empenhos de ${row.year}`,
    big: { label: 'Pago', value: formatMoney(row.paid) },
    rows: [
      { label: 'Empenhado', value: formatMoney(row.committed) },
      { label: 'Liquidado', value: formatMoney(row.liquidated) },
      { label: 'Empenhos', value: row.noteCount.toLocaleString('pt-BR') },
    ],
    selected: selected === row.year,
    onClick: onSelect ? () => onSelect(selected === row.year ? null : row.year) : undefined,
  }));
}

function payableBars(rows: CreditorSummary[], names: Record<string, string>): RankItem[] {
  return rows.map((row) => ({
    key: row.key,
    label: creditorLabel(row),
    value: row.payable,
    sub: `Principal órgão: ${orgLabel(row.topOrganizationCode, names).acronym}`,
    tooltipRows: stageRows(row),
  }));
}

/** Órgãos ou elementos pelo pago; o clique recorta a aba e, de novo, desfaz. */
function ShareBars({
  rows,
  describe,
  noun,
  selected,
  onSelect,
}: {
  rows: CreditorOrganizationRow[];
  /** Nome curto da barra e nome completo, para a dica. */
  describe: (code: string) => { short: string; full: string };
  noun: { one: string; many: string };
  selected: string;
  onSelect: (code: string) => void;
}) {
  const [showAll, setShowAll] = useState(false);
  const max = Math.max(0, ...rows.map((row) => row.paid));
  if (rows.length === 0) return <VizEmpty>Nenhum empenho no recorte.</VizEmpty>;
  return (
    <div>
      <div className={cn('grid gap-1', showAll && 'max-h-[26rem] overflow-y-auto pr-1')}>
        {(showAll ? rows : rows.slice(0, 10)).map((row) => {
          const label = describe(row.code);
          const active = selected === row.code;
          return (
            <button
              key={row.code}
              type="button"
              aria-pressed={active}
              title={`${label.full}. Empenhado ${formatMoney(row.committed)}, pago ${formatMoney(row.paid)}. Clique para ${active ? 'tirar o filtro' : `ver só este ${noun.one}`}.`}
              onClick={() => onSelect(active ? '' : row.code)}
              className={cn(
                'grid grid-cols-[minmax(0,1fr)_auto] items-center gap-x-3.5 gap-y-1 px-1.5 py-1 text-left text-sm hover:bg-[#f5f6f2]',
                active && 'bg-[#eef0ea]',
              )}
            >
              <span className="truncate">
                <span className="font-medium">{label.short}</span>
                <span className="text-[#5a605b]"> · {countLabel(row.creditorCount, 'credor', 'credores')}</span>
              </span>
              <span className="whitespace-nowrap text-[#4a504b] tabular-nums">{compactMoney(row.paid)}</span>
              <span className="col-span-2 h-2.5 bg-[#eff1ed]" aria-hidden>
                <span
                  className="block h-full"
                  style={{
                    width: `${row.paid > CENT && max > 0 ? Math.max(1, (row.paid / max) * 100) : 0}%`,
                    backgroundColor: STAGE_COLORS.paid,
                  }}
                />
              </span>
            </button>
          );
        })}
      </div>
      {rows.length > 10 ? (
        <button type="button" onClick={() => setShowAll((v) => !v)} className="mt-3 text-[13px] text-marca-escura hover:underline">
          {showAll ? 'Mostrar só os 10 maiores' : `Mostrar todos os ${rows.length} ${noun.many}`}
        </button>
      ) : null}
    </div>
  );
}

/** Nomes curtos dos elementos mais comuns em fornecedores; o oficial fica na dica. */
const SHORT_ELEMENTS: Record<string, string> = {
  '32': 'Material para distribuição gratuita',
  '33': 'Passagens e locomoção',
  '34': 'Terceirização de pessoal',
  '36': 'Serviços de pessoa física',
  '37': 'Locação de mão de obra',
  '39': 'Serviços de pessoa jurídica',
  '40': 'Tecnologia da informação',
  '52': 'Equipamentos',
  '92': 'Exercícios anteriores',
};
const elementName = (code: string) => SHORT_ELEMENTS[code] ?? expenseElementName(code);
const describeElement = (code: string) => ({ short: elementName(code), full: expenseElementName(code) });

// ── Perfil de um credor ──────────────────────────────────────────────────────

/** Notas de um credor: um estágio por vez, em todos os anos ou em um. */
function CreditorNotes({ creditorKey, commitmentYears }: { creditorKey: string; commitmentYears: number[] }) {
  const [stage, setStage] = useState<NoteStage>('empenho');
  const [year, setYear] = useState('');
  const [sort, setSort] = useState('data');
  const id = useId();
  const scope = new URLSearchParams({ credor: creditorKey, estagio: stage, ano: year, ordem: sort }).toString();
  const [pageOf, setPageOf] = useState<{ scope: string; page: number } | null>(null);
  const page = pageOf?.scope === scope ? pageOf.page : 1;
  const { data, error, refreshing, reload } = useRemote<NoteListDto>(`/expense-notes?${scope}&pagina=${page}`);
  // Um empenho de 2025 pode ser pago em 2026: nos outros estágios valem todos os anos coletados.
  const years = stage === 'empenho' ? commitmentYears : (data?.years ?? commitmentYears);
  return (
    <VizBlock
      title="Notas do credor"
      summary={
        data ? (
          <>
            <b>{countLabel(data.totals.count, STAGE_TEXT[data.stage].one, STAGE_TEXT[data.stage].many)}</b>
            {data.year != null ? ` em ${data.year}` : ' em todos os anos'}, somando <b>{formatMoney(data.totals.value)}</b>. Clique
            numa nota para ver o caminho dela.
          </>
        ) : (
          'Carregando as notas.'
        )
      }
    >
      <div className="mb-4 flex flex-wrap items-end gap-x-6 gap-y-3">
        <TextSwitch
          label="Tipo de nota"
          value={stage}
          options={STAGE_OPTIONS}
          onChange={(next) => {
            setStage(next);
            // O ano muda de sentido com o estágio (o do empenho ou o da nota).
            setYear('');
          }}
        />
        <div className="ml-auto flex flex-wrap items-end gap-3">
          <div className="w-32 space-y-1.5">
            <label htmlFor={`${id}-year`} className={labelClassName}>
              {stage === 'empenho' ? 'Ano do empenho' : 'Ano da nota'}
            </label>
            <SearchableCombobox
              inputId={`${id}-year`}
              ariaLabel="Ano"
              value={year}
              onChange={setYear}
              placeholder="Todos"
              items={[{ value: '', label: 'Todos' }, ...[...years].reverse().map((y) => ({ value: String(y), label: String(y) }))]}
            />
          </div>
          <div className="w-44 space-y-1.5">
            <label htmlFor={`${id}-sort`} className={labelClassName}>
              Ordenar por
            </label>
            <SearchableCombobox
              inputId={`${id}-sort`}
              ariaLabel="Ordenar por"
              value={sort}
              onChange={setSort}
              placeholder="Mais recentes"
              items={[
                { value: 'data', label: 'Mais recentes' },
                { value: 'valor', label: 'Maior valor' },
              ]}
            />
          </div>
        </div>
      </div>
      {error ? (
        <RemoteError message={error} onRetry={reload}>
          {data ? 'A última consulta falhou, e a lista mostra o resultado anterior.' : 'Não foi possível carregar as notas.'}
        </RemoteError>
      ) : null}
      {data ? (
        <div className="space-y-3">
          <CoverageNote data={data} />
          {data.rows.length === 0 ? (
            <EmptyNotes data={data} filtered={year !== ''} />
          ) : (
            <ExpenseNoteTable
              key={scope}
              data={data}
              refreshing={refreshing}
              showCreditor={false}
              onPage={(next) => setPageOf({ scope, page: next })}
            />
          )}
        </div>
      ) : error ? null : (
        <Skeleton className="h-64 w-full" />
      )}
    </VizBlock>
  );
}

/** Contratos do TCE-AC ligados pelo nome; o perfil inteiro abre a pedido. */
function LinkedContracts({ suppliers }: { suppliers: CreditorDetailDto['contractSuppliers'] }) {
  const [open, setOpen] = useState<string | null>(null);
  const [todayIso] = useState(() => todayInRioBranco());
  return (
    <VizBlock
      title="Contratos no TCE-AC"
      summary={
        suppliers.length > 0
          ? 'Fornecedor de mesmo nome no Portal das Licitações do TCE-AC, que não publica CNPJ: a ligação é só pelo nome. Os valores contratados não se somam aos das notas.'
          : 'Nenhum fornecedor de mesmo nome no Portal das Licitações do TCE-AC. Isso não prova que não haja contrato: o portal não publica CNPJ, e um nome abreviado de outro jeito fica sem ligação. Confira na visão Contratos (TCE-AC).'
      }
    >
      {suppliers.length > 0 ? (
        <ul className="divide-y divide-[#e1e3dd] border-y border-[#e1e3dd]">
          {suppliers.map((supplier) => {
            const expanded = open === supplier.key;
            return (
              <li key={supplier.key} className="py-3">
                <div className="flex flex-wrap items-center gap-x-4 gap-y-2 text-[13.5px]">
                  <span className="font-medium">{supplier.name}</span>
                  <span className="text-[#4a504b] tabular-nums">
                    {countLabel(supplier.contractCount, 'contrato', 'contratos')}, {formatMoney(supplier.contractValue)}
                  </span>
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    aria-expanded={expanded}
                    onClick={() => setOpen(expanded ? null : supplier.key)}
                    className="ml-auto h-8"
                  >
                    {expanded ? 'Fechar contratos' : 'Ver contratos'}
                  </Button>
                </div>
                {expanded ? (
                  <div className="pt-5">
                    <SupplierDetail supplierKey={supplier.key} todayIso={todayIso} />
                  </div>
                ) : null}
              </li>
            );
          })}
        </ul>
      ) : null}
    </VizBlock>
  );
}

function CreditorProfile({ selected, onBack }: { selected: SelectedCreditor; onBack: () => void }) {
  const heading = useRef<HTMLHeadingElement>(null);
  const { data, error, reload } = useRemote<CreditorDetailDto>(`/creditors/detail?chave=${encodeURIComponent(selected.key)}`);

  // O perfil troca a tela inteira: o foco vai para o título, e a página para o topo dele.
  useEffect(() => heading.current?.focus(), []);

  const creditor = data?.creditor;
  const names = data?.organizationNames ?? {};
  const spellings = data ? data.names.filter((name) => name !== creditor?.name) : [];
  return (
    <div className="space-y-7">
      <header className="flex flex-wrap items-start justify-between gap-x-6 gap-y-3">
        <div className="min-w-0 space-y-1">
          <h2 ref={heading} tabIndex={-1} className="scroll-mt-24 text-xl font-semibold outline-none sm:text-2xl">
            {creditor ? creditorLabel(creditor) : selected.label}
          </h2>
          {data ? (
            <p className="text-sm text-[#4a504b]">
              {creditor?.publicBody ? 'Ente público. ' : ''}
              {data.documents.length > 0
                ? `CNPJ ${data.documents.slice(0, 3).map(formatDocument).join(', ')}${data.documents.length > 3 ? ` e mais ${data.documents.length - 3}` : ''}. `
                : ''}
              Classe principal no portal: {readableName(data.classes[0]?.name).toLowerCase()}.
              {spellings.length > 0
                ? ` Também aparece como ${spellings.slice(0, 2).join(', ')}${spellings.length > 2 ? ` e mais ${countLabel(spellings.length - 2, 'nome', 'nomes')}` : ''}.`
                : ''}
            </p>
          ) : null}
        </div>
        <Button type="button" variant="outline" size="sm" className="h-9" onClick={onBack}>
          Voltar aos credores
        </Button>
      </header>

      {error && !data ? (
        <RemoteError message={error} onRetry={reload}>
          Não foi possível carregar este credor.
        </RemoteError>
      ) : null}
      {!data && !error ? (
        <div role="status" aria-label="Carregando o credor">
          <Skeleton className="h-64 w-full" />
        </div>
      ) : null}

      {data && creditor ? (
        <>
          <p className="text-[13px] text-[#4a504b]">
            Este perfil reúne todos os anos, órgãos e tipos de empenho do credor, sem os filtros da lista. Por isso os valores
            podem ser maiores que os de lá.
          </p>
          <dl className="grid gap-x-6 gap-y-4 border-y border-[#e1e3dd] py-4 sm:grid-cols-3 xl:grid-cols-5">
            {[
              {
                label: 'Empenhado',
                value: formatMoney(creditor.committed),
                detail: `${countLabel(creditor.noteCount, 'empenho', 'empenhos')}, de ${yearSpan(creditor.firstYear, creditor.lastYear)}`,
              },
              {
                label: 'Liquidado',
                value: formatMoney(creditor.liquidated),
                detail: creditor.committed > CENT ? `${formatPercent((creditor.liquidated / creditor.committed) * 100)} do empenhado` : null,
              },
              {
                label: 'Pago',
                value: formatMoney(creditor.paid),
                detail: creditor.committed > CENT ? `${formatPercent((creditor.paid / creditor.committed) * 100)} do empenhado` : null,
              },
              {
                label: `A pagar de ${data.payableYear}`,
                value: formatMoney(creditor.payable),
                detail: creditor.priorPayable > CENT ? `mais ${formatMoney(creditor.priorPayable)} de anos anteriores, a confirmar` : 'liquidado e ainda não pago',
                title: creditor.priorPayable > CENT ? PRIOR_PAYABLE_HINT : undefined,
              },
              {
                label: 'Principal órgão',
                value: orgLabel(creditor.topOrganizationCode, names).acronym,
                detail:
                  creditor.topOrganizationShare != null
                    ? `${formatPercent(creditor.topOrganizationShare)} do empenhado, entre ${countLabel(creditor.organizationCount, 'órgão', 'órgãos')}`
                    : countLabel(creditor.organizationCount, 'órgão', 'órgãos'),
              },
            ].map((fact) => (
              <div key={fact.label} className="min-w-0" title={fact.title}>
                <dt>
                  <MicroLabel>{fact.label}</MicroLabel>
                </dt>
                <dd className="mt-1 whitespace-nowrap text-[16px] font-semibold tabular-nums">{fact.value}</dd>
                {fact.detail ? <dd className="text-[12.5px] leading-snug text-[#4a504b]">{fact.detail}</dd> : null}
              </div>
            ))}
          </dl>

          <div className="grid gap-x-10 gap-y-8 min-[1180px]:grid-cols-2">
            <div className="space-y-8">
              <VizBlock
                title="O que foi comprado"
                summary={
                  data.elements.length > 5
                    ? `Pago por elemento de despesa: os 5 maiores, entre ${data.elements.length}.`
                    : 'Pago por elemento de despesa.'
                }
              >
                <HorizontalBarList
                  color={STAGE_COLORS.paid}
                  rows={data.elements.slice(0, 5).map((row) => ({
                    key: row.code,
                    label: elementName(row.code),
                    value: row.paid,
                    tooltipRows: [...stageRows(row), { label: 'Empenhos', value: row.noteCount.toLocaleString('pt-BR') }],
                  }))}
                />
              </VizBlock>
              <VizBlock title="Pago por ano do empenho" summary="Cada coluna é o que já foi pago dos empenhos daquele ano, mesmo que o pagamento tenha saído depois.">
                <ColumnChart items={yearColumns(data.byYear)} color={STAGE_COLORS.paid} height="h-40" />
              </VizBlock>
            </div>
            <VizBlock
              title="Pago por órgão"
              summary={
                data.organizations.length > 8
                  ? `Os 8 maiores, entre ${countLabel(data.organizations.length, 'órgão', 'órgãos')}.`
                  : 'Todos os órgãos que empenharam para este credor.'
              }
            >
              <HorizontalBarList
                color={STAGE_COLORS.paid}
                rows={data.organizations.slice(0, 8).map((row) => {
                  const label = orgLabel(row.code, names);
                  return {
                    key: row.code,
                    label: label.acronym === row.code ? label.name : `${label.acronym} · ${label.name}`,
                    value: row.paid,
                    tooltipRows: [...stageRows(row), { label: 'Empenhos', value: row.noteCount.toLocaleString('pt-BR') }],
                  };
                })}
              />
            </VizBlock>
          </div>

          <CreditorNotes creditorKey={creditor.key} commitmentYears={data.byYear.map((row) => row.year)} />
          <LinkedContracts suppliers={data.contractSuppliers} />
        </>
      ) : null}
    </div>
  );
}

// ── Lista de credores ────────────────────────────────────────────────────────

function CreditorTable({
  data,
  refreshing,
  onOpen,
}: {
  data: CreditorListDto;
  refreshing: boolean;
  onOpen: (creditor: SelectedCreditor) => void;
}) {
  const names = data.organizationNames;
  // Com um ano escolhido, todo o saldo é dele.
  const showPrior = data.scope.year == null && data.years.length > 1;
  return (
    <div className={cn('overflow-x-auto border border-[#e1e3dd]', refreshing && 'opacity-60')}>
      <table className="w-full min-w-[78rem] border-collapse text-left text-[13px]">
        <thead>
          <tr className="border-b border-[#e1e3dd] bg-[#f5f6f2] text-[11px] font-semibold uppercase tracking-wide text-[#5a605b]">
            <th className="px-3 py-2.5">Credor</th>
            <th className="px-3 py-2.5" title="Elemento de despesa com mais valor empenhado para o credor, no recorte">
              O que mais fornece
            </th>
            <th className="px-3 py-2.5" title="Órgão com mais valor empenhado para o credor, no recorte">
              Principal órgão
            </th>
            <th className="px-3 py-2.5 text-right">Empenhos</th>
            <th className="px-3 py-2.5 text-right">Empenhado</th>
            <th className="px-3 py-2.5 text-right">Liquidado</th>
            <th className="px-3 py-2.5 text-right">Pago</th>
            <th className="px-3 py-2.5 text-right" title={`Liquidado e ainda não pago, dos empenhos de ${data.payableYear}`}>
              A pagar de {data.payableYear}
            </th>
            {showPrior ? (
              <th className="px-3 py-2.5 text-right" title={PRIOR_PAYABLE_HINT}>
                A pagar de anos anteriores
              </th>
            ) : null}
          </tr>
        </thead>
        <tbody className="divide-y divide-[#ecede8]">
          {data.rows.map((row) => {
            const label = creditorLabel(row);
            const org = orgLabel(row.topOrganizationCode, names);
            const open = () => onOpen({ key: row.key, label });
            return (
              <tr key={row.key} className="cursor-pointer align-top hover:bg-[#f7f8f4]" onClick={open}>
                <td className="max-w-[24rem] px-3 py-2.5">
                  <button type="button" className="text-left font-medium text-marca-escura hover:underline">
                    {label}
                  </button>
                  {row.publicBody ? <div className="text-[12px] text-[#5a605b]">Ente público</div> : null}
                </td>
                <td className="max-w-[15rem] px-3 py-2.5" title={expenseElementName(row.topElementCode)}>
                  <div className="truncate">{elementName(row.topElementCode)}</div>
                  {row.elementCount > 1 && row.topElementShare != null ? (
                    <div className="text-[12px] text-[#5a605b] tabular-nums">
                      {formatPercent(row.topElementShare)}, entre {row.elementCount} elementos
                    </div>
                  ) : null}
                </td>
                <td className="max-w-[14rem] px-3 py-2.5" title={org.name}>
                  <div className="truncate">{org.acronym}</div>
                  {row.organizationCount > 1 && row.topOrganizationShare != null ? (
                    <div className="whitespace-nowrap text-[12px] text-[#5a605b] tabular-nums">
                      {formatPercent(row.topOrganizationShare)}, entre {row.organizationCount} órgãos
                    </div>
                  ) : null}
                </td>
                <td className="whitespace-nowrap px-3 py-2.5 text-right tabular-nums">
                  {row.noteCount.toLocaleString('pt-BR')}
                  {data.scope.year == null ? (
                    <div className="text-[12px] text-[#5a605b]">
                      {row.firstYear === row.lastYear ? row.firstYear : `${row.firstYear}–${row.lastYear}`}
                    </div>
                  ) : null}
                </td>
                <td className="whitespace-nowrap px-3 py-2.5 text-right tabular-nums">{formatMoney(row.committed)}</td>
                <td className="whitespace-nowrap px-3 py-2.5 text-right tabular-nums">{formatMoney(row.liquidated)}</td>
                <td className="whitespace-nowrap px-3 py-2.5 text-right font-medium tabular-nums">{formatMoney(row.paid)}</td>
                <td className="whitespace-nowrap px-3 py-2.5 text-right tabular-nums">
                  {row.payable > CENT ? formatMoney(row.payable) : '—'}
                </td>
                {showPrior ? (
                  <td className="whitespace-nowrap px-3 py-2.5 text-right text-[#5a605b] tabular-nums">
                    {row.priorPayable > CENT ? formatMoney(row.priorPayable) : '—'}
                  </td>
                ) : null}
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}

/**
 * Aba `Fornecedores` (contrato, seção 7.12). A ótica principal são as notas de empenho,
 * liquidação e pagamento de cada credor; os contratos do TCE-AC (`SupplierPanel`) ficam na
 * segunda. Sem notas coletadas, abre nos contratos e diz por quê.
 */
export const CreditorPanel = memo(function CreditorPanel({
  active,
  pagePadding,
  selected,
  onSelect,
}: {
  active: boolean;
  pagePadding: string;
  /** Credor aberto; mora na página porque a aba `Notas` também o abre. */
  selected: SelectedCreditor | null;
  onSelect: (creditor: SelectedCreditor | null) => void;
}) {
  const [started, setStarted] = useState(active);
  if (active && !started) setStarted(true);

  const [pickedLens, setPickedLens] = useState<Lens | null>(null);
  const [search, setSearch] = useState('');
  const settledSearch = useDebounced(search.trim());
  const [organization, setOrganization] = useState('');
  const [year, setYear] = useState('');
  const [group, setGroup] = useState('FORNECEDORES');
  const [element, setElement] = useState('');
  const [hidePublicBodies, setHidePublicBodies] = useState(false);
  const [sort, setSort] = useState<CreditorSort>('paid');
  const id = useId();

  const scope = new URLSearchParams({
    orgao: organization,
    ano: year,
    grupo: group,
    elemento: element,
    sem_entes: hidePublicBodies ? '1' : '',
    busca: settledSearch,
    ordem: sort,
  }).toString();
  const [pageOf, setPageOf] = useState<{ scope: string; page: number } | null>(null);
  const page = pageOf?.scope === scope ? pageOf.page : 1;
  const { data, error, refreshing, reload } = useRemote<CreditorListDto>(started ? `/creditors?${scope}&pagina=${page}` : null);

  const uncollected = data != null && !data.ready;
  // Um credor aberto pela aba `Notas` traz a ótica das notas junto.
  const lens: Lens = selected ? 'notes' : (pickedLens ?? (uncollected ? 'contracts' : 'notes'));

  const switcher = (
    <div className={cn('flex flex-wrap items-center gap-x-8 gap-y-2 border-b border-[#e1e3dd] py-3.5', pagePadding)}>
      <TextSwitch
        label="Origem dos dados de fornecedores"
        value={lens}
        options={LENSES}
        onChange={(next) => {
          onSelect(null);
          setPickedLens(next);
        }}
      />
      {lens === 'notes' && data?.ready ? (
        <span role="status" className="text-[12.5px] text-[#5a605b] tabular-nums sm:ml-auto">
          {refreshing ? 'Atualizando…' : `Portal da Transparência, coleta em ${formatCollectedAt(data.collectedAt)}`}
        </span>
      ) : null}
      {lens === 'contracts' && uncollected ? (
        <span className="text-[12.5px] text-[#4a504b] sm:ml-auto">
          Mostrando os contratos porque as notas ainda não foram coletadas do Portal da Transparência.
        </span>
      ) : null}
    </div>
  );

  if (lens === 'contracts') {
    return (
      <>
        {switcher}
        <SupplierPanel active={active} pagePadding={pagePadding} />
      </>
    );
  }
  if (selected) {
    return (
      <div className="pb-12">
        {switcher}
        <section aria-label="Perfil do credor" className={cn('pt-6', pagePadding)}>
          <CreditorProfile
            key={selected.key}
            selected={selected}
            onBack={() => {
              onSelect(null);
              setPickedLens('notes');
            }}
          />
        </section>
      </div>
    );
  }
  if (!data) {
    return (
      <>
        {switcher}
        <div className={cn('space-y-6 py-8', pagePadding)}>
          {error ? (
            <RemoteError message={error} onRetry={reload}>
              Não foi possível carregar os credores.
            </RemoteError>
          ) : (
            <div role="status" aria-label="Carregando os credores" className="space-y-6">
              <Skeleton className="h-12 w-full" />
              <Skeleton className="h-24 w-full" />
              <Skeleton className="h-96 w-full" />
            </div>
          )}
        </div>
      </>
    );
  }
  if (!data.ready) {
    return (
      <>
        {switcher}
        <div className={cn('py-10', pagePadding)}>
          <VizEmpty>As notas de empenho, liquidação e pagamento ainda não foram coletadas do Portal da Transparência.</VizEmpty>
        </div>
      </>
    );
  }

  const { totals, overview, organizationNames: names } = data;
  const range = data.years.length > 1 ? `${data.years[0]} a ${data.years.at(-1)}` : String(data.years[0]);
  const scopeOrg = data.scope.organization ? orgLabel(data.scope.organization, names).acronym : null;
  const scopeLabel = `${scopeOrg ?? 'todos os órgãos'}, ${data.scope.year != null ? `empenhos de ${data.scope.year}` : `empenhos de ${range}`}${data.scope.element ? `, ${elementName(data.scope.element).toLowerCase()}` : ''}${data.scope.hidePublicBodies ? ', sem entes públicos' : ''}`;
  const latestYear = data.years.at(-1);
  const oldYear = data.scope.year != null && data.scope.year !== latestYear;
  const searching = settledSearch !== '';
  const bestYear = overview.byYear.reduce<CreditorYearRow | null>((best, row) => (!best || row.paid > best.paid ? row : best), null);
  const share = (value: number) => (totals.committed > CENT ? `${formatPercent((value / totals.committed) * 100)} do empenhado` : 'sem empenho');

  const organizationItems = [
    { value: '', label: 'Todos os órgãos' },
    ...overview.organizations
      .map((row) => {
        const label = orgLabel(row.code, names);
        return { value: row.code, label: `${label.acronym} · ${label.name}` };
      })
      .sort((a, b) => a.label.localeCompare(b.label, 'pt-BR')),
  ];
  if (organization && !organizationItems.some((item) => item.value === organization)) {
    organizationItems.push({ value: organization, label: orgLabel(organization, names).acronym });
  }
  const elementItems = [
    { value: '', label: 'Tudo' },
    ...overview.elements.map((row) => ({ value: row.code, label: elementName(row.code) })),
  ];
  if (element && !elementItems.some((item) => item.value === element)) {
    elementItems.push({ value: element, label: elementName(element) });
  }

  return (
    <div className="pb-12">
      {switcher}
      <section
        aria-label="Filtros de credores"
        className={cn(
          'orcamento-filters grid items-end gap-x-4 gap-y-3 border-b border-[#e1e3dd] py-3.5 sm:grid-cols-2 lg:grid-cols-3 min-[85rem]:grid-cols-[minmax(0,1.3fr)_minmax(0,1.2fr)_minmax(0,1.2fr)_minmax(0,0.7fr)_minmax(0,1.2fr)_minmax(0,1fr)]',
          pagePadding,
        )}
      >
        <div className="min-w-0 space-y-1.5">
          <label htmlFor={`${id}-search`} className={labelClassName}>
            Buscar credor
          </label>
          <div className="relative">
            <SearchIcon aria-hidden className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" />
            <Input
              id={`${id}-search`}
              value={search}
              onChange={(event) => setSearch(event.target.value)}
              placeholder="Nome ou CNPJ"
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
          <label htmlFor={`${id}-element`} className={labelClassName}>
            O que foi comprado
          </label>
          <SearchableCombobox
            inputId={`${id}-element`}
            ariaLabel="O que foi comprado"
            value={element}
            onChange={setElement}
            placeholder="Tudo"
            items={elementItems}
          />
        </div>
        <div className="min-w-0 space-y-1.5">
          <label htmlFor={`${id}-year`} className={labelClassName}>
            Ano do empenho
          </label>
          <SearchableCombobox
            inputId={`${id}-year`}
            ariaLabel="Ano do empenho"
            value={year}
            onChange={setYear}
            placeholder="Todos"
            items={[{ value: '', label: 'Todos' }, ...[...data.years].reverse().map((y) => ({ value: String(y), label: String(y) }))]}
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
            placeholder="Todos os credores"
            items={[
              { value: '', label: 'Todos os credores' },
              ...CREDITOR_GROUPS.map((value) => ({ value, label: CREDITOR_GROUP_LABELS[value] })),
            ]}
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
            onChange={(value) => setSort(value as CreditorSort)}
            placeholder="Valor pago"
            items={SORT_OPTIONS}
          />
        </div>
        <label className="col-span-full flex w-fit cursor-pointer items-center gap-2 text-[13px] text-[#4a504b]">
          <Checkbox checked={hidePublicBodies} onCheckedChange={(checked) => setHidePublicBodies(checked === true)} />
          Ocultar entes públicos (autarquias, fundações do Estado, prefeituras)
        </label>
      </section>

      <section
        aria-label="Indicadores de credores"
        className={cn(
          'orcamento-kpis grid gap-y-6 border-b border-[#e1e3dd] bg-[#f5f6f2] py-6',
          pagePadding,
          refreshing && 'opacity-60',
        )}
      >
        <KpiCell
          label="Credores"
          value={totals.creditors.toLocaleString('pt-BR')}
          detail={searching ? `de ${overview.overall.creditors.toLocaleString('pt-BR')} no recorte` : scopeLabel}
          title="Credores distintos pela raiz do CNPJ: matriz e filiais contam uma vez. As pessoas físicas contam como um só credor quando os nomes não são guardados."
        />
        <KpiCell
          label="Empenhado"
          value={formatMoney(totals.committed)}
          detail={countLabel(totals.noteCount, 'empenho', 'empenhos')}
          title="Com complementos e sem anulações."
        />
        <KpiCell label="Liquidado" value={formatMoney(totals.liquidated)} detail={share(totals.liquidated)} />
        <KpiCell
          label="Pago"
          value={formatMoney(totals.paid)}
          detail={share(totals.paid)}
          title="O que já foi pago dos empenhos do recorte, mesmo que o pagamento tenha saído em outro ano."
        />
        <KpiCell
          label={`A pagar de ${data.payableYear}`}
          value={formatMoney(totals.payable)}
          detail={
            oldYear
              ? 'sem pagamento no portal, a confirmar'
              : totals.priorPayable > CENT
                ? `mais ${formatMoney(totals.priorPayable)} de anos anteriores, a confirmar`
                : 'liquidado e ainda não pago'
          }
          title={oldYear || totals.priorPayable > CENT ? PRIOR_PAYABLE_HINT : 'Liquidado e ainda não pago.'}
        />
        <KpiCell
          label="Concentração"
          value={overview.concentration != null ? formatPercent(overview.concentration) : '—'}
          detail="do pago ficou com os 10 maiores"
          title="Calculada sobre o recorte dos filtros, sem a busca."
        />
      </section>

      {error ? (
        <div className={cn('pt-5', pagePadding)}>
          <RemoteError message={error} onRetry={reload}>
            A última consulta falhou, e a tela mostra o resultado anterior.
          </RemoteError>
        </div>
      ) : null}

      <section className={cn('pt-8', pagePadding)}>
        <VizBlock
          title={data.scope.group ? CREDITOR_GROUP_LABELS[data.scope.group] : 'Todos os credores'}
          summary={
            <>
              Recorte: {scopeLabel}. Clique num credor para ver as notas dele. O portal não publica as notas da ALEAC, do TCE e
              do TJAC.
            </>
          }
        >
          {data.rows.length === 0 ? (
            <VizEmpty>
              {searching ? `Nenhum credor com “${settledSearch}” no nome ou no CNPJ, neste recorte.` : 'Nenhum credor neste recorte.'}
            </VizEmpty>
          ) : (
            <>
              <CreditorTable data={data} refreshing={refreshing} onOpen={onSelect} />
              <Pager
                page={data.page}
                pageCount={data.pageCount}
                total={countLabel(data.matched, 'credor', 'credores')}
                disabled={refreshing}
                onPage={(next) => setPageOf({ scope, page: next })}
              />
            </>
          )}
        </VizBlock>
      </section>

      <section
        aria-label="Panorama dos credores"
        className={cn('grid gap-x-10 gap-y-8 pt-8 min-[1180px]:grid-cols-2', pagePadding, refreshing && 'opacity-60')}
      >
        <VizBlock title="O que foi comprado" summary="Pago por elemento de despesa. Clique num elemento para recortar a aba.">
          <ShareBars
            rows={overview.elements}
            describe={describeElement}
            noun={{ one: 'elemento', many: 'elementos' }}
            selected={element}
            onSelect={setElement}
          />
        </VizBlock>
        <VizBlock
          title="Quem mais tem a receber"
          summary={
            overview.topPayable[0] ? (
              <>
                Liquidado e ainda não pago dos empenhos de <b>{data.payableYear}</b>. O maior saldo é de <b>{creditorLabel(overview.topPayable[0])}</b>, com{' '}
                <b>{compactMoney(overview.topPayable[0].payable)}</b>.
              </>
            ) : (
              `Tudo o que foi liquidado dos empenhos de ${data.payableYear} já foi pago.`
            )
          }
        >
          {overview.topPayable.length > 0 ? (
            <HorizontalBarList rows={payableBars(overview.topPayable, names)} color={STAGE_COLORS.liquidated} />
          ) : (
            <VizEmpty>Nenhum valor a pagar no recorte.</VizEmpty>
          )}
        </VizBlock>
        <VizBlock
          title="Pago por órgão"
          summary={
            <>
              {data.scope.year != null ? (
                <>
                  Empenhos de <b>{data.scope.year}</b>.
                </>
              ) : (
                'Empenhos de todos os anos.'
              )}{' '}
              Clique num órgão para recortar a aba.
            </>
          }
        >
          <ShareBars
            rows={overview.organizations}
            describe={(code) => {
              const label = orgLabel(code, names);
              return { short: label.acronym, full: label.name };
            }}
            noun={{ one: 'órgão', many: 'órgãos' }}
            selected={organization}
            onSelect={setOrganization}
          />
        </VizBlock>
        <VizBlock
          title="Pago por ano do empenho"
          summary={
            bestYear ? (
              <>
                {scopeOrg ? (
                  <>
                    Em <b>{scopeOrg}</b>, o
                  </>
                ) : (
                  'O'
                )}{' '}
                maior ano foi <b>{bestYear.year}</b>, com <b>{compactMoney(bestYear.paid)}</b>. Clique num ano para recortar a aba.
              </>
            ) : (
              'Nenhum empenho no recorte.'
            )
          }
        >
          {overview.byYear.length > 0 ? (
            <ColumnChart
              items={yearColumns(overview.byYear, data.scope.year, (next) => setYear(next != null ? String(next) : ''))}
              color={STAGE_COLORS.paid}
            />
          ) : (
            <VizEmpty>Nenhum empenho no recorte.</VizEmpty>
          )}
        </VizBlock>
      </section>
    </div>
  );
});
