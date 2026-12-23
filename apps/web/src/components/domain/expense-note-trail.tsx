'use client';

/**
 * Peças das notas usadas nas abas `Notas` e `Fornecedores` (contrato, seções 7.11 e 7.12):
 * a tabela paginada de um estágio e a sequência empenho → liquidações → pagamentos.
 */
import { Fragment, useCallback, useEffect, useState, type ReactNode } from 'react';
import { ChevronDownIcon, ChevronLeftIcon, ChevronRightIcon, DownloadIcon } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Skeleton } from '@/components/ui/skeleton';
import { useIsMobile } from '@/hooks/use-mobile';
import { api, formatMoney } from '@/lib/api';
import { STAGE_COLORS } from '@/lib/chart-palette';
import { expenseElementName, parseExpenseAccount } from '@/lib/expense-nature';
import {
  PERSON_KEY,
  creditorLabel,
  formatDocument,
  formatNatureCode,
  type NoteDetailDto,
  type NoteListDto,
  type NoteStage,
} from '@/lib/expense-notes';
import { getFonteLabel } from '@/lib/fontes-recursos';
import { formatFunctionLabel, formatSubfunctionLabel } from '@/lib/functional-classification';
import { formatPercent } from '@/lib/number-format';
import { organizationAcronym } from '@/lib/organization-acronym';
import { readableName } from '@/lib/readable-name';
import { cn } from '@/lib/utils';
import { MicroLabel, VizEmpty } from './execution-visuals';

export const STAGE_TEXT: Record<
  NoteStage,
  { tab: string; one: string; many: string; value: string; color: string }
> = {
  empenho: { tab: 'Empenhos', one: 'empenho', many: 'empenhos', value: 'Empenhado', color: STAGE_COLORS.committed },
  liquidacao: { tab: 'Liquidações', one: 'liquidação', many: 'liquidações', value: 'Liquidado', color: STAGE_COLORS.liquidated },
  pagamento: { tab: 'Pagamentos', one: 'pagamento', many: 'pagamentos', value: 'Pago', color: STAGE_COLORS.paid },
};

/** Abaixo de meio centavo, um saldo é zero. */
const CENT = 0.005;

export function countLabel(n: number, singular: string, plural: string) {
  return `${n.toLocaleString('pt-BR')} ${n === 1 ? singular : plural}`;
}

export function formatIsoDate(iso: string) {
  const [y, m, d] = iso.split('-');
  return `${d}/${m}/${y}`;
}

export function formatCollectedAt(iso: string | null) {
  if (!iso) return 'sem data de coleta';
  return new Intl.DateTimeFormat('pt-BR', {
    dateStyle: 'short',
    timeStyle: 'short',
    timeZone: 'America/Rio_Branco',
  }).format(new Date(iso));
}

export function orgLabel(code: string, names: Record<string, string>) {
  const name = names[code];
  return name ? { acronym: organizationAcronym(code, name), name: readableName(name) } : { acronym: code, name: `Órgão ${code}` };
}

/** Botão que busca o recorte inteiro e baixa o CSV; a falha aparece ao lado dele. */
export function ExportButton({ disabled, onExport }: { disabled?: boolean; onExport: () => Promise<void> }) {
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState<string | null>(null);
  const run = async () => {
    setBusy(true);
    setFailure(null);
    try {
      await onExport();
    } catch (error) {
      setFailure(error instanceof Error ? error.message : 'falha ao consultar a API');
    } finally {
      setBusy(false);
    }
  };
  return (
    <span className="inline-flex flex-wrap items-center gap-x-3 gap-y-1">
      {failure ? (
        <span role="alert" className="text-[12.5px] text-[#9b2c1f]">
          Não foi possível exportar: {failure}
        </span>
      ) : null}
      <Button type="button" variant="outline" size="sm" className="h-9" disabled={disabled || busy} onClick={run}>
        <DownloadIcon data-icon="inline-start" />
        {busy ? 'Exportando…' : 'Exportar CSV'}
      </Button>
    </span>
  );
}

/**
 * Consulta que guarda a última resposta boa: uma falha passageira não tira os filtros nem
 * a tabela da tela. `path` nulo não consulta.
 */
export function useRemote<T>(path: string | null) {
  const [result, setResult] = useState<{ path: string; data: T } | null>(null);
  const [failure, setFailure] = useState<{ path: string; message: string } | null>(null);
  const [retry, setRetry] = useState(0);

  useEffect(() => {
    if (path == null) return;
    const controller = new AbortController();
    api<T>(path, { signal: controller.signal })
      .then((data) => {
        if (controller.signal.aborted) return;
        setResult({ path, data });
        setFailure(null);
      })
      .catch((error: unknown) => {
        if (controller.signal.aborted) return;
        setFailure({ path, message: error instanceof Error ? error.message : 'falha ao consultar a API' });
      });
    return () => controller.abort();
  }, [path, retry]);

  const reload = useCallback(() => {
    setFailure(null);
    setRetry((n) => n + 1);
  }, []);

  const error = failure != null && failure.path === path ? failure.message : null;
  return {
    data: result?.data ?? null,
    error,
    refreshing: path != null && result?.path !== path && error == null,
    reload,
  };
}

/** Texto digitado, entregue depois da última tecla (cada busca é uma consulta). */
export function useDebounced(value: string, delay = 350) {
  const [settled, setSettled] = useState(value);
  useEffect(() => {
    const timer = setTimeout(() => setSettled(value), delay);
    return () => clearTimeout(timer);
  }, [value, delay]);
  return settled;
}

export function RemoteError({ message, onRetry, children }: { message: string; onRetry: () => void; children: ReactNode }) {
  return (
    <div role="alert" className="flex flex-wrap items-center gap-3 border-y border-[#e1e3dd] py-3 text-[13px] text-[#141714]">
      <span>
        {children} ({message})
      </span>
      <Button type="button" variant="outline" size="sm" className="h-8" onClick={onRetry}>
        Tentar de novo
      </Button>
    </div>
  );
}

/** Escolhas em texto, com a escolhida sublinhada — o mesmo desenho do seletor de anos. */
export function TextSwitch<T extends string>({
  label,
  value,
  options,
  onChange,
}: {
  label: string;
  value: T;
  options: readonly { value: T; label: string }[];
  onChange: (value: T) => void;
}) {
  return (
    <div role="group" aria-label={label} className="flex max-w-full shrink-0 flex-wrap gap-x-5 gap-y-1">
      {options.map((option) => (
        <button
          key={option.value}
          type="button"
          aria-pressed={option.value === value}
          onClick={() => onChange(option.value)}
          className={cn(
            'border-b-2 pb-0.5 text-sm transition-colors',
            option.value === value
              ? 'border-[#141714] font-semibold text-[#141714]'
              : 'border-transparent text-[#5a605b] hover:text-[#141714]',
          )}
        >
          {option.label}
        </button>
      ))}
    </div>
  );
}

export function Pager({
  page,
  pageCount,
  total,
  disabled,
  onPage,
}: {
  page: number;
  pageCount: number;
  total: string;
  disabled: boolean;
  onPage: (page: number) => void;
}) {
  return (
    <div className="mt-4 flex flex-wrap items-center justify-between gap-2 text-[13px] text-[#4a504b]">
      <div className="tabular-nums">
        Página {page.toLocaleString('pt-BR')} de {pageCount.toLocaleString('pt-BR')} ({total})
      </div>
      <div className="flex items-center gap-2">
        <Button type="button" variant="outline" size="sm" disabled={page <= 1 || disabled} onClick={() => onPage(page - 1)} className="h-8 gap-1">
          <ChevronLeftIcon className="size-4" />
          Anterior
        </Button>
        <Button
          type="button"
          variant="outline"
          size="sm"
          disabled={page >= pageCount || disabled}
          onClick={() => onPage(page + 1)}
          className="h-8 gap-1"
        >
          Próxima
          <ChevronRightIcon className="size-4" />
        </Button>
      </div>
    </div>
  );
}

/** Quanto da lista de liquidações ou pagamentos já foi lido; nada quando está completa. */
export function CoverageNote({ data }: { data: NoteListDto }) {
  const { coverage, stage } = data;
  if (!coverage || coverage.pendingNotes === 0) return null;
  const text = STAGE_TEXT[stage];
  return (
    <p className="text-[13px] leading-normal text-[#4a504b]">
      <b className="font-semibold text-[#141714]">Lista incompleta.</b> O portal só entrega {text.many} um empenho por vez, e
      ainda faltam {countLabel(coverage.pendingNotes, 'empenho', 'empenhos')}
      {coverage.share != null ? `: já foram lidos ${formatPercent(coverage.share)} do valor ${text.value.toLowerCase()}` : ''}. Os
      totais de cada empenho, na lista de empenhos, estão completos.
    </p>
  );
}

// ── Sequência de uma nota ────────────────────────────────────────────────────

function StageColumn({
  title,
  value,
  base,
  color,
  children,
}: {
  title: string;
  value: number;
  base: number;
  color: string;
  children: ReactNode;
}) {
  const share = base > CENT ? (value / base) * 100 : null;
  return (
    <div className="min-w-0">
      <div className="flex items-baseline justify-between gap-3">
        <MicroLabel>{title}</MicroLabel>
        {share != null ? <span className="text-[12px] text-[#5a605b] tabular-nums">{formatPercent(share)}</span> : null}
      </div>
      <div className="mt-1 text-[15px] font-semibold tabular-nums">{formatMoney(value)}</div>
      <div className="mt-1.5 h-1.5 bg-[#e6e8e2]" aria-hidden>
        <div className="h-full" style={{ width: `${Math.min(100, share ?? 0)}%`, backgroundColor: color }} />
      </div>
      <div className="mt-2.5">{children}</div>
    </div>
  );
}

function StageNotes({
  notes,
  pending,
  total,
  stage,
}: {
  notes: { number: string; date: string; value: number; history?: string | null }[];
  pending: boolean;
  total: number;
  stage: 'liquidacao' | 'pagamento';
}) {
  const text = STAGE_TEXT[stage];
  if (notes.length === 0) {
    return (
      <p className="text-[13px] text-[#4a504b]">
        {pending
          ? `Há ${text.value.toLowerCase()} de ${formatMoney(total)}, mas as notas ainda não foram lidas do portal.`
          : total > CENT
            ? `Sem nota de ${text.one} no portal.`
            : `Nenhuma nota de ${text.one}.`}
      </p>
    );
  }
  return (
    <>
      <ul className="max-h-64 divide-y divide-[#e6e8e2] overflow-y-auto border-y border-[#e1e3dd] text-[13px]">
        {notes.map((note) => (
          <li key={note.number} className="py-1.5">
            <div className="flex items-baseline justify-between gap-3 tabular-nums">
              <span>
                {formatIsoDate(note.date)} <span className="text-[#5a605b]">nº {note.number}</span>
              </span>
              <span className="whitespace-nowrap">{formatMoney(note.value)}</span>
            </div>
            {note.history ? <p className="mt-0.5 text-[12.5px] leading-snug text-[#5a605b]">{note.history}</p> : null}
          </li>
        ))}
      </ul>
      {pending ? (
        <p className="mt-2 text-[12.5px] text-[#4a504b]">
          O total mudou desde a leitura destas notas; a próxima coleta completa a lista.
        </p>
      ) : null}
    </>
  );
}

function Fact({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="min-w-0">
      <dt>
        <MicroLabel>{label}</MicroLabel>
      </dt>
      <dd className="mt-1 text-[13px] leading-snug">{children}</dd>
    </div>
  );
}

/** A nota inteira: de quem é, de onde sai o dinheiro e o caminho até o pagamento. */
export function ExpenseNoteTrail({ noteId }: { noteId: string }) {
  const { data, error, reload } = useRemote<NoteDetailDto>(`/expense-notes/detail?id=${encodeURIComponent(noteId)}`);
  if (error && !data) {
    return (
      <RemoteError message={error} onRetry={reload}>
        Não foi possível abrir esta nota.
      </RemoteError>
    );
  }
  if (!data) {
    return (
      <div role="status" aria-label="Carregando a nota">
        <Skeleton className="h-36 w-full" />
      </div>
    );
  }
  const { note } = data;
  const nature = parseExpenseAccount(formatNatureCode(note.nature));
  const source = getFonteLabel(note.source, note.year);
  const toLiquidate = note.committed - note.liquidated;
  const toPay = note.liquidated - note.paid;
  return (
    <div className="space-y-5">
      <dl className="grid gap-x-8 gap-y-3 sm:grid-cols-2 xl:grid-cols-4">
        <Fact label="Credor">
          {creditorLabel({ key: note.creditorKey, name: note.creditorName })}
          <div className="text-[12.5px] text-[#5a605b]">
            {[note.creditorDocument ? formatDocument(note.creditorDocument) : null, readableName(note.creditorClass)]
              .filter(Boolean)
              .join(' · ')}
          </div>
        </Fact>
        <Fact label="Órgão e unidade">
          {data.organizationName ? readableName(data.organizationName) : `Órgão ${note.organizationCode}`}
          <div className="text-[12.5px] text-[#5a605b]">
            {note.organizationCode}.{note.unitCode} · {readableName(note.unitName)}
          </div>
        </Fact>
        <Fact label="Natureza e fonte">
          {nature ? expenseElementName(nature.elementCode) : note.nature || '—'}
          <div className="text-[12.5px] text-[#5a605b]">
            {formatNatureCode(note.nature)} · fonte {note.source}
            {source ? ` — ${source}` : ''}
          </div>
        </Fact>
        <Fact label="Função e subfunção">
          {note.functionCode ? formatFunctionLabel(note.functionCode) : '—'}
          {note.subfunctionCode ? (
            <div className="text-[12.5px] text-[#5a605b]">{formatSubfunctionLabel(note.subfunctionCode, note.functionCode)}</div>
          ) : null}
        </Fact>
      </dl>

      {note.history || note.reason ? (
        <div>
          <MicroLabel>{note.reason ?? 'Histórico'}</MicroLabel>
          {note.history ? <p className="mt-1 max-w-[110ch] text-[13px] leading-normal">{note.history}</p> : null}
        </div>
      ) : null}

      <div className="grid gap-x-8 gap-y-6 lg:grid-cols-3">
        <StageColumn title="1. Empenhado" value={note.committed} base={note.committed} color={STAGE_COLORS.committed}>
          <dl className="divide-y divide-[#e6e8e2] border-y border-[#e1e3dd] text-[13px] tabular-nums">
            {[
              { label: `Empenho nº ${note.number}, ${formatIsoDate(note.issuedAt)}`, value: note.original, show: true },
              { label: 'Complementos', value: note.complemented, show: note.complemented > CENT },
              { label: 'Anulações', value: -note.cancelled, show: note.cancelled > CENT },
              { label: 'Falta liquidar', value: toLiquidate, show: toLiquidate > CENT },
            ]
              .filter((row) => row.show)
              .map((row) => (
                <div key={row.label} className="flex items-baseline justify-between gap-3 py-1.5">
                  <dt>{row.label}</dt>
                  <dd className="whitespace-nowrap">{row.value < 0 ? `−${formatMoney(-row.value)}` : formatMoney(row.value)}</dd>
                </div>
              ))}
          </dl>
        </StageColumn>
        <StageColumn title="2. Liquidado" value={note.liquidated} base={note.committed} color={STAGE_COLORS.liquidated}>
          <StageNotes notes={data.liquidations} pending={data.liquidationsPending} total={note.liquidated} stage="liquidacao" />
          {toPay > CENT ? (
            <p className="mt-2 flex justify-between gap-3 text-[13px] tabular-nums">
              <span>Falta pagar</span>
              <span>{formatMoney(toPay)}</span>
            </p>
          ) : null}
        </StageColumn>
        <StageColumn title="3. Pago" value={note.paid} base={note.committed} color={STAGE_COLORS.paid}>
          <StageNotes notes={data.payments} pending={data.paymentsPending} total={note.paid} stage="pagamento" />
        </StageColumn>
      </div>
    </div>
  );
}

// ── Tabela de um estágio ─────────────────────────────────────────────────────

const headClassName = 'px-3 py-2.5';

/** Notas de um estágio; abrir uma linha mostra a sequência inteira do empenho dela. */
export function ExpenseNoteTable({
  data,
  refreshing,
  showCreditor = true,
  onPage,
  onOpenCreditor,
}: {
  data: NoteListDto;
  refreshing: boolean;
  /** `false` no perfil do credor, onde a coluna repetiria o mesmo nome. */
  showCreditor?: boolean;
  onPage: (page: number) => void;
  onOpenCreditor?: (creditor: { key: string; label: string }) => void;
}) {
  const [open, setOpen] = useState<string | null>(null);
  const mobile = useIsMobile();
  const { stage, organizationNames: names } = data;
  const isCommitment = stage === 'empenho';
  const columns = (showCreditor ? 1 : 0) + (isCommitment ? 6 : 5);
  const pager = (
    <Pager
      page={data.page}
      pageCount={data.pageCount}
      total={countLabel(data.totals.count, STAGE_TEXT[stage].one, STAGE_TEXT[stage].many)}
      disabled={refreshing}
      onPage={(page) => {
        setOpen(null);
        onPage(page);
      }}
    />
  );
  if (mobile) {
    return (
      <>
        <ul className={cn('divide-y divide-[#e1e3dd] border-y border-[#e1e3dd]', refreshing && 'opacity-60')}>
          {data.rows.map((row) => {
            const expanded = open === row.key;
            const creditor = creditorLabel({ key: row.creditorKey, name: row.creditorName });
            return (
              <li key={row.key} className="py-3 text-[13px]">
                <button type="button" aria-expanded={expanded} onClick={() => setOpen(expanded ? null : row.key)} className="block w-full text-left">
                  <span className="flex items-baseline justify-between gap-3">
                    <span className="text-[#5a605b] tabular-nums">
                      {formatIsoDate(row.date)} · {row.number}
                    </span>
                    <span className="whitespace-nowrap font-semibold tabular-nums">{formatMoney(row.value)}</span>
                  </span>
                  {showCreditor ? <span className="mt-0.5 block font-medium">{creditor}</span> : null}
                  <span className="mt-0.5 line-clamp-2">
                    {orgLabel(row.organizationCode, names).acronym}. {row.history ?? readableName(row.creditorClass)}
                  </span>
                  {isCommitment ? (
                    <span className="mt-0.5 block text-[12px] text-[#5a605b] tabular-nums">Pago {formatMoney(row.paid)}</span>
                  ) : null}
                </button>
                {expanded ? (
                  <div className="pt-4">
                    {onOpenCreditor && row.creditorKey !== PERSON_KEY ? (
                      <button
                        type="button"
                        onClick={() => onOpenCreditor({ key: row.creditorKey, label: creditor })}
                        className="mb-3 text-marca-escura underline underline-offset-2"
                      >
                        Abrir o perfil do credor
                      </button>
                    ) : null}
                    <ExpenseNoteTrail noteId={row.noteId} />
                  </div>
                ) : null}
              </li>
            );
          })}
        </ul>
        {pager}
      </>
    );
  }
  return (
    <>
      <div className={cn('overflow-x-auto border border-[#e1e3dd]', refreshing && 'opacity-60')}>
        <table className="w-full min-w-[64rem] border-collapse text-left text-[13px]">
          <thead>
            <tr className="border-b border-[#e1e3dd] bg-[#f5f6f2] text-[11px] font-semibold uppercase tracking-wide text-[#5a605b]">
              <th className={headClassName}>Data e nº</th>
              {showCreditor ? <th className={headClassName}>Credor</th> : null}
              <th className={headClassName}>Órgão</th>
              <th className={headClassName}>Histórico</th>
              {isCommitment ? null : <th className={headClassName}>Empenho</th>}
              <th className={cn(headClassName, 'text-right')}>{STAGE_TEXT[stage].value}</th>
              {isCommitment ? (
                <>
                  <th className={cn(headClassName, 'text-right')}>Liquidado</th>
                  <th className={cn(headClassName, 'text-right')}>Pago</th>
                </>
              ) : null}
            </tr>
          </thead>
          <tbody className="divide-y divide-[#ecede8]">
            {data.rows.map((row) => {
              const expanded = open === row.key;
              const org = orgLabel(row.organizationCode, names);
              const creditor = creditorLabel({ key: row.creditorKey, name: row.creditorName });
              return (
                <Fragment key={row.key}>
                  <tr
                    className={cn('cursor-pointer align-top hover:bg-[#f7f8f4]', expanded && 'bg-[#f7f8f4]')}
                    onClick={() => setOpen(expanded ? null : row.key)}
                  >
                    <td className="whitespace-nowrap px-3 py-2.5 tabular-nums">
                      <button
                        type="button"
                        aria-expanded={expanded}
                        aria-label={`${expanded ? 'Fechar' : 'Abrir'} ${STAGE_TEXT[stage].one} ${row.number}`}
                        className="flex items-start gap-1.5 text-left"
                      >
                        <ChevronDownIcon aria-hidden className={cn('mt-0.5 size-4 shrink-0 text-[#5a605b]', !expanded && '-rotate-90')} />
                        <span>
                          <span className="block">{formatIsoDate(row.date)}</span>
                          <span className="block text-[12px] text-[#5a605b]">{row.number}</span>
                        </span>
                      </button>
                    </td>
                    {showCreditor ? (
                      <td className="max-w-[18rem] px-3 py-2.5">
                        {onOpenCreditor && row.creditorKey !== PERSON_KEY ? (
                          <button
                            type="button"
                            title="Abrir o perfil do credor"
                            onClick={(event) => {
                              event.stopPropagation();
                              onOpenCreditor({ key: row.creditorKey, label: creditor });
                            }}
                            className="text-left font-medium text-marca-escura hover:underline"
                          >
                            {creditor}
                          </button>
                        ) : (
                          <span className="font-medium">{creditor}</span>
                        )}
                        <div className="text-[12px] text-[#5a605b] tabular-nums">
                          {row.creditorDocument ? formatDocument(row.creditorDocument) : readableName(row.creditorClass)}
                        </div>
                      </td>
                    ) : null}
                    <td className="max-w-[14rem] px-3 py-2.5" title={org.name}>
                      <div className="font-medium">{org.acronym}</div>
                      <div className="line-clamp-2 text-[12px] text-[#5a605b]">{readableName(row.unitName)}</div>
                    </td>
                    <td className="max-w-[26rem] px-3 py-2.5">
                      <div className="line-clamp-2" title={row.history ?? undefined}>
                        {row.history ?? readableName(row.creditorClass)}
                      </div>
                    </td>
                    {isCommitment ? null : (
                      <td className="whitespace-nowrap px-3 py-2.5 tabular-nums">
                        {row.noteNumber}
                        <div className="text-[12px] text-[#5a605b]">de {row.noteYear}</div>
                      </td>
                    )}
                    <td className="whitespace-nowrap px-3 py-2.5 text-right font-medium tabular-nums">{formatMoney(row.value)}</td>
                    {isCommitment ? (
                      <>
                        <td className="whitespace-nowrap px-3 py-2.5 text-right tabular-nums">
                          {row.liquidated > CENT ? formatMoney(row.liquidated) : '—'}
                        </td>
                        <td className="whitespace-nowrap px-3 py-2.5 text-right tabular-nums">
                          {row.paid > CENT ? formatMoney(row.paid) : '—'}
                        </td>
                      </>
                    ) : null}
                  </tr>
                  {expanded ? (
                    <tr>
                      <td colSpan={columns} className="bg-[#fafbf8] px-5 py-5">
                        <ExpenseNoteTrail noteId={row.noteId} />
                      </td>
                    </tr>
                  ) : null}
                </Fragment>
              );
            })}
          </tbody>
        </table>
      </div>
      {pager}
    </>
  );
}

/** Lista vazia: diz se não há nota ou se ela ainda não foi lida do portal. */
export function EmptyNotes({ data, filtered }: { data: NoteListDto; filtered: boolean }) {
  const text = STAGE_TEXT[data.stage];
  if (data.coverage && data.coverage.pendingNotes > 0) {
    return (
      <VizEmpty>
        Nenhuma nota de {text.one} entre as já lidas do portal. Ainda faltam{' '}
        {countLabel(data.coverage.pendingNotes, 'empenho', 'empenhos')} para ler, então pode haver {text.many} fora desta lista.
      </VizEmpty>
    );
  }
  return (
    <VizEmpty>
      {filtered ? `Nenhuma nota de ${text.one} com estes filtros.` : `Nenhuma nota de ${text.one} no período.`}
    </VizEmpty>
  );
}
