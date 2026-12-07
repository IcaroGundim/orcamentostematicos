'use client';

import { memo, useMemo, useState } from 'react';
import { ExecutionTablePanel, type MoneyColumn } from '@/components/domain/execution-breakdown-panel';
import {
  DumbbellChart,
  HorizontalBarList,
  MicroLabel,
  VizBlock,
  VizEmpty,
  type RankItem,
} from '@/components/domain/execution-visuals';
import { Button } from '@/components/ui/button';
import { formatMoney } from '@/lib/api';
import { shareOf } from '@/lib/chart-geometry';
import { CHANGE_COLORS, CHANGE_TEXT_COLORS } from '@/lib/chart-palette';
import {
  buildCreditsReportSnapshot,
  changeRateText,
  CREDIT_CENT_TOLERANCE,
  CREDIT_FOCUS_OPTIONS,
  formatCreditOrgTableLabel,
  type CreditFocus,
  type CreditsRankEntry,
} from '@/lib/credits-report';
import {
  compactMoney,
  formatPercent,
  signedCompactMoney,
  signedMoney,
} from '@/lib/number-format';
import { readableName } from '@/lib/readable-name';
import { cn } from '@/lib/utils';
import type { BudgetAction } from '@/types/domain';

const DEFAULT_ACTION_TABLE_LIMIT = 100;
const INK_2 = '#4a504b';

const CHANGE_MONEY_COLUMNS: MoneyColumn[] = [
  { metric: 'initialBudget', header: 'Dotação inicial' },
  {
    metric: 'increases',
    header: 'Acréscimos (+)',
    format: signedMoney,
    tone: (value) => (value > CREDIT_CENT_TOLERANCE ? CHANGE_TEXT_COLORS.increase : undefined),
  },
  {
    metric: 'reductions',
    header: 'Reduções (−)',
    format: signedMoney,
    tone: (value) => (value < -CREDIT_CENT_TOLERANCE ? CHANGE_TEXT_COLORS.reduction : undefined),
  },
  {
    metric: 'netChange',
    header: 'Saldo líquido',
    format: signedMoney,
    tone: (value) =>
      value > CREDIT_CENT_TOLERANCE
        ? CHANGE_TEXT_COLORS.increase
        : value < -CREDIT_CENT_TOLERANCE
          ? CHANGE_TEXT_COLORS.reduction
          : undefined,
  },
  { metric: 'updatedBudget', header: 'Atualizada' },
];

function entryToRankItem(entry: CreditsRankEntry, focus: CreditFocus): RankItem {
  const { row } = entry;
  const textColor = entry.isReduction ? CHANGE_TEXT_COLORS.reduction : CHANGE_TEXT_COLORS.increase;
  const bigLabel =
    focus === 'increases'
      ? 'acréscimos por linha do QDD'
      : focus === 'reductions'
        ? 'reduções por linha do QDD'
        : 'saldo líquido desde a lei';
  return {
    key: entry.key,
    label: entry.label,
    sub: entry.sub,
    value: entry.value,
    displayValue: entry.displayValue,
    color: entry.isReduction ? CHANGE_COLORS.reduction : CHANGE_COLORS.increase,
    tooltipBig: {
      label: bigLabel,
      value: signedMoney(entry.rawMetric),
      color: textColor,
    },
    tooltipRows: [
      { label: 'Dotação inicial (lei)', value: formatMoney(row.initialBudget), color: INK_2, marker: 'ring' },
      { label: 'Dotação atualizada', value: formatMoney(row.updatedBudget) },
      'divider',
      { label: 'Acréscimos (linhas +)', value: signedMoney(row.increases), color: CHANGE_COLORS.increase },
      { label: 'Reduções (linhas −)', value: signedMoney(row.reductions), color: CHANGE_COLORS.reduction },
      { label: 'Saldo líquido', value: signedMoney(row.netChange) },
      { label: 'Variação', value: changeRateText(row) },
    ],
    tooltipNote:
      'A coluna Suplementado do QDD já vem líquida por linha; acréscimos e reduções por linha são limites inferiores da movimentação bruta.',
  };
}

function SummaryCell({
  label,
  value,
  detail,
  tone,
}: {
  label: string;
  value: string;
  detail: string;
  tone?: string;
}) {
  return (
    <div className="min-w-0">
      <MicroLabel>{label}</MicroLabel>
      <div
        className="mt-1.5 whitespace-nowrap text-[16px] font-semibold tracking-tight tabular-nums sm:text-[19px]"
        style={tone ? { color: tone } : undefined}
      >
        {value}
      </div>
      <div className="mt-1 truncate text-[13px] text-[#4a504b] tabular-nums" title={detail}>
        {detail}
      </div>
    </div>
  );
}

/**
 * Aba "Créditos adicionais": detalha o crescimento da dotação desde a lei inicial
 * por órgão, ação, fonte de recurso e grupo de despesa. Reutiliza as agregações
 * puras de `execution-monitor.ts` e `ExecutionTablePanel` (contrato, seções 6.7 e 10.13).
 */
export const BudgetCreditsPanel = memo(function BudgetCreditsPanel({
  actions,
  pagePadding,
  isAmendments = false,
  focus: controlledFocus,
  onFocusChange,
}: {
  actions: BudgetAction[];
  pagePadding: string;
  isAmendments?: boolean;
  focus?: CreditFocus;
  onFocusChange?: (focus: CreditFocus) => void;
}) {
  const [internalFocus, setInternalFocus] = useState<CreditFocus>('increases');
  const [showAllActions, setShowAllActions] = useState(false);

  const focus = controlledFocus ?? internalFocus;
  const setFocus = onFocusChange ?? setInternalFocus;

  const snapshot = useMemo(() => buildCreditsReportSnapshot(actions, focus), [actions, focus]);
  const {
    focusOption: activeFocusOption,
    totals,
    summary,
    orgRows,
    movedOrgs,
    movedActions,
    movedGroups,
  } = snapshot;

  const topOrgs = useMemo(
    () => snapshot.topOrgs.map((entry) => entryToRankItem(entry, focus)),
    [snapshot.topOrgs, focus],
  );
  const topActions = useMemo(
    () => snapshot.topActions.map((entry) => entryToRankItem(entry, focus)),
    [snapshot.topActions, focus],
  );
  const topSources = useMemo(
    () => snapshot.topSources.map((entry) => entryToRankItem(entry, focus)),
    [snapshot.topSources, focus],
  );

  const visibleActionTableRows = useMemo(() => {
    if (showAllActions || movedActions.length <= DEFAULT_ACTION_TABLE_LIMIT) return movedActions;
    return movedActions.slice(0, DEFAULT_ACTION_TABLE_LIMIT);
  }, [movedActions, showAllActions]);

  const rankColor = focus === 'reductions' ? CHANGE_COLORS.reduction : CHANGE_COLORS.increase;
  const topOrgShare = useMemo(() => {
    const first = snapshot.topOrgs[0]?.row;
    if (!first) return null;
    if (focus === 'increases') {
      return {
        name: first.chartLabel ?? first.shortLabel,
        value: compactMoney(first.increases),
        share: formatPercent(shareOf(first.increases, summary.totalIncreases)),
      };
    }
    if (focus === 'reductions') {
      return {
        name: first.chartLabel ?? first.shortLabel,
        value: compactMoney(-first.reductions),
        share: formatPercent(shareOf(-first.reductions, -summary.totalReductions)),
      };
    }
    return {
      name: first.chartLabel ?? first.shortLabel,
      value: signedCompactMoney(first.netChange),
      share: null,
    };
  }, [snapshot.topOrgs, focus, summary.totalIncreases, summary.totalReductions]);

  const netPctText =
    totals.initialBudget > CREDIT_CENT_TOLERANCE
      ? `${summary.netChange >= 0 ? '+' : '−'}${formatPercent(
          Math.abs((summary.netChange / totals.initialBudget) * 100),
        )} sobre a lei inicial`
      : 'sem dotação inicial na lei';

  const focusNoun =
    focus === 'increases' ? 'acréscimos' : focus === 'reductions' ? 'reduções' : 'saldo líquido';

  return (
    <div className="pb-10">
      <section
        aria-label="Resumo dos créditos adicionais"
        className={cn(
          'grid grid-cols-1 gap-x-8 gap-y-5 border-b border-[#e1e3dd] bg-white py-5 sm:grid-cols-2 lg:grid-cols-4',
          pagePadding,
        )}
      >
        <SummaryCell
          label="Acréscimos (linhas +)"
          value={signedMoney(summary.totalIncreases)}
          tone={summary.totalIncreases > CREDIT_CENT_TOLERANCE ? CHANGE_TEXT_COLORS.increase : undefined}
          detail={
            summary.actionsCreatedAfterLoa > 0
              ? `${summary.actionsWithIncrease.toLocaleString('pt-BR')} ações (${summary.actionsCreatedAfterLoa.toLocaleString('pt-BR')} sem dotação na lei)`
              : `em ${summary.actionsWithIncrease.toLocaleString('pt-BR')} ações no recorte`
          }
        />
        <SummaryCell
          label="Reduções (linhas −)"
          value={signedMoney(summary.totalReductions)}
          tone={summary.totalReductions < -CREDIT_CENT_TOLERANCE ? CHANGE_TEXT_COLORS.reduction : undefined}
          detail={`em ${summary.actionsWithReduction.toLocaleString('pt-BR')} ações com redução`}
        />
        <SummaryCell
          label="Saldo líquido na dotação"
          value={signedMoney(summary.netChange)}
          tone={
            summary.netChange > CREDIT_CENT_TOLERANCE
              ? CHANGE_TEXT_COLORS.increase
              : summary.netChange < -CREDIT_CENT_TOLERANCE
                ? CHANGE_TEXT_COLORS.reduction
                : undefined
          }
          detail={netPctText}
        />
        <SummaryCell
          label={isAmendments ? 'Órgãos com emenda acrescida' : 'Órgãos que receberam acréscimo'}
          value={`${summary.orgsWithIncrease.toLocaleString('pt-BR')} de ${orgRows.length.toLocaleString('pt-BR')}`}
          detail={`${movedActions.length.toLocaleString('pt-BR')} de ${actions.length.toLocaleString('pt-BR')} ações com alteração`}
        />
      </section>

      <div
        className={cn(
          'flex flex-wrap items-center justify-between gap-x-8 gap-y-2 border-b border-[#e1e3dd] bg-[#fafaf8] py-3',
          pagePadding,
        )}
      >
        <div className="flex flex-wrap items-baseline gap-4">
          <span className="text-[11.5px] font-semibold uppercase tracking-[0.09em] text-[#80857f]">
            Ordenar por
          </span>
          {CREDIT_FOCUS_OPTIONS.map((option) => (
            <button
              key={option.id}
              type="button"
              aria-pressed={focus === option.id}
              onClick={() => setFocus(option.id)}
              className={cn(
                'border-b-2 pb-0.5 text-sm transition-colors',
                focus === option.id
                  ? 'border-[#141714] font-semibold text-[#141714]'
                  : 'border-transparent text-[#80857f] hover:text-[#141714]',
              )}
            >
              {option.label}
            </button>
          ))}
        </div>
        <p className="text-xs text-[#4a504b]">
          A coluna Suplementado do QDD vem líquida por linha; acréscimos e reduções representam limites
          inferiores da movimentação bruta, e o saldo líquido é exato.
        </p>
      </div>

      <div className={cn('grid grid-cols-1 gap-x-10 gap-y-8 pt-8 min-[1180px]:grid-cols-2', pagePadding)}>
        <VizBlock
          title={
            focus === 'increases'
              ? 'Órgãos que mais receberam acréscimos'
              : focus === 'reductions'
                ? 'Órgãos com maiores reduções'
                : 'Órgãos com maior variação líquida'
          }
          summary={
            topOrgShare ? (
              <>
                {topOrgShare.name} lidera em {focusNoun} com <b>{topOrgShare.value}</b>
                {topOrgShare.share ? ` (${topOrgShare.share} do total no recorte)` : ''}.
              </>
            ) : undefined
          }
        >
          {topOrgs.length ? (
            <HorizontalBarList rows={topOrgs} color={rankColor} />
          ) : (
            <VizEmpty>Nenhum órgão com {focusNoun} no recorte aplicado.</VizEmpty>
          )}
        </VizBlock>

        <VizBlock
          title={
            focus === 'increases'
              ? 'Ações com mais acréscimo de dotação'
              : focus === 'reductions'
                ? 'Ações com maiores reduções de dotação'
                : 'Ações com maior saldo de dotação'
          }
          summary={
            topActions.length ? (
              <>
                {topActions[0]!.label} lidera com <b>{topActions[0]!.displayValue}</b> entre as{' '}
                {topActions.length} principais ações.
              </>
            ) : undefined
          }
        >
          {topActions.length ? (
            <HorizontalBarList rows={topActions} color={rankColor} />
          ) : (
            <VizEmpty>Nenhuma ação com {focusNoun} no recorte aplicado.</VizEmpty>
          )}
        </VizBlock>

        <VizBlock
          title="Como a dotação mudou por órgão (inicial → atualizada)"
          summary={
            movedOrgs.length ? (
              <>
                {movedOrgs.length} {movedOrgs.length === 1 ? 'órgão' : 'órgãos'} com alteração desde a lei,
                ordenados por {focusNoun}.
              </>
            ) : undefined
          }
        >
          {movedOrgs.length ? (
            <DumbbellChart rows={movedOrgs} />
          ) : (
            <VizEmpty>
              Nenhuma alteração de dotação no recorte: a dotação atualizada é igual à da lei em todas as linhas.
            </VizEmpty>
          )}
        </VizBlock>

        <VizBlock
          title={
            focus === 'increases'
              ? 'Fontes de recurso que mais receberam acréscimos'
              : focus === 'reductions'
                ? 'Fontes de recurso com maiores reduções'
                : 'Fontes de recurso com maior variação líquida'
          }
          summary={
            topSources.length ? (
              <>
                As {topSources.length} principais fontes concentram o detalhamento de {focusNoun} por origem do recurso.
              </>
            ) : undefined
          }
        >
          {topSources.length ? (
            <HorizontalBarList rows={topSources} color={rankColor} />
          ) : (
            <VizEmpty>Nenhuma fonte de recurso com {focusNoun} no recorte aplicado.</VizEmpty>
          )}
        </VizBlock>
      </div>

      <div className={cn('mt-8 flex flex-col gap-8', pagePadding)}>
        <ExecutionTablePanel
          title="Créditos e reduções por grupo de despesa"
          description="Distribuição da variação da dotação entre pessoal, despesas correntes e investimentos."
          rows={movedGroups}
          metric={activeFocusOption.metric}
          sortOrder={activeFocusOption.sortOrder}
          entityLabel="Grupo de despesa"
          countLabel="Linhas"
          moneyColumns={CHANGE_MONEY_COLUMNS}
          emptyMessage="Nenhuma alteração de dotação por grupo de despesa no recorte."
        />

        <ExecutionTablePanel
          title="Detalhamento por órgão"
          description="Comparativo entre dotação inicial da lei, acréscimos por linha, reduções por linha, saldo líquido e dotação atualizada."
          rows={movedOrgs}
          metric={activeFocusOption.metric}
          sortOrder={activeFocusOption.sortOrder}
          entityLabel="Órgão"
          countLabel="Linhas"
          moneyColumns={CHANGE_MONEY_COLUMNS}
          formatLabel={formatCreditOrgTableLabel}
          emptyMessage="Nenhum órgão teve alteração de dotação no recorte aplicado."
        />

        <ExecutionTablePanel
          title="Detalhamento por ação orçamentária"
          description={
            movedActions.length > DEFAULT_ACTION_TABLE_LIMIT && !showAllActions
              ? `Exibindo as ${DEFAULT_ACTION_TABLE_LIMIT.toLocaleString('pt-BR')} principais ações de ${movedActions.length.toLocaleString('pt-BR')} alteradas no recorte.`
              : 'Todas as ações com alteração entre a dotação inicial e a atualizada no recorte.'
          }
          rows={visibleActionTableRows}
          metric={activeFocusOption.metric}
          sortOrder={activeFocusOption.sortOrder}
          entityLabel="Ação orçamentária"
          countLabel="Linhas"
          moneyColumns={CHANGE_MONEY_COLUMNS}
          formatLabel={(row) => `${row.projectActivity} — ${readableName(row.application)}`}
          subLabel={(row) => `${row.organizationAcronym} · ${readableName(row.unitName)}`}
          emptyMessage="Nenhuma ação teve alteração de dotação no recorte aplicado."
          footer={
            movedActions.length > DEFAULT_ACTION_TABLE_LIMIT ? (
              <div className="flex items-center justify-between border-t border-[#e1e3dd] bg-stone-50/70 px-4 py-2.5 text-xs text-[#4a504b]">
                <span>
                  Mostrando {visibleActionTableRows.length.toLocaleString('pt-BR')} de{' '}
                  {movedActions.length.toLocaleString('pt-BR')} ações alteradas
                </span>
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  onClick={() => setShowAllActions((current) => !current)}
                >
                  {showAllActions
                    ? `Mostrar só as ${DEFAULT_ACTION_TABLE_LIMIT} principais`
                    : `Mostrar todas (${movedActions.length.toLocaleString('pt-BR')})`}
                </Button>
              </div>
            ) : null
          }
        />
      </div>
    </div>
  );
});
