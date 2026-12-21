/** Consultas do assistente sobre receita, duodécimo dos Poderes e folha de pagamento. */

import { DUODECIMO_ORGANIZATION_CODES, DUODECIMO_RULES, summarizeDuodecimo } from '@/lib/duodecimo';
import { treasuryAppropriationByOrganization } from '@/lib/execution-monitor';
import { REVENUE_CATEGORIES, compareSamePeriod, type RevenueDto } from '@/lib/revenue';
import type { AssistantDataSource } from './data-sources';
import { FilterError, pct, round2 } from './execution-query';
import type { ToolExecutionOutput } from './harness';
import { prepareSearchText, searchItems } from './text-search';
import { choiceArg, flagArg, limitArg, numberArg, plural, textArg, yearArg, type Args } from './tool-args';

const roundOrNull = (value: number | null) => (value === null ? null : round2(value));
const realizedPct = (net: number, forecast: number) => (forecast > 0 ? pct(net, forecast) : null);

/** Ano pedido precisa existir: cair em outro ano em silêncio responderia a pergunta errada. */
async function pickRevenue(source: AssistantDataSource, requested?: number) {
  const all = await source.revenue();
  if (all.length === 0) throw new FilterError('Nenhuma receita foi coletada até agora.');
  if (requested === undefined) {
    const screenYear = await source.defaultYear();
    return { all, current: all.find((item) => item.year === screenYear) ?? all[0]! };
  }
  const current = all.find((item) => item.year === requested);
  if (!current) {
    throw new FilterError(
      `Não há receita coletada para ${requested}. Anos disponíveis: ${all.map((item) => item.year).join(', ')}.`,
    );
  }
  return { all, current };
}

interface RevenueSlice {
  gross: number[];
  deductions: number[];
  net: number[];
  grossTotal: number;
  deductionsTotal: number;
  netTotal: number;
  forecast: number;
  updatedForecast: number;
}

/** O ano inteiro ou uma categoria dele, no mesmo formato. `null` se a categoria não arrecadou. */
function sliceRevenue(year: RevenueDto, category: string | undefined): RevenueSlice | null {
  if (category) return year.rows.find((row) => row.key === category) ?? null;
  return { ...year, gross: year.monthlyGross, deductions: year.monthlyDeductions, net: year.monthlyNet };
}

export async function getRevenue(source: AssistantDataSource, args: Args): Promise<ToolExecutionOutput> {
  const category = choiceArg(args, 'category', REVENUE_CATEGORIES.map((item) => item.key));
  const label = REVENUE_CATEGORIES.find((item) => item.key === category)?.label ?? 'Todas as receitas';
  const { all, current } = await pickRevenue(source, yearArg(args));

  if (flagArg(args, 'history')) {
    return {
      data: {
        category: label,
        note: 'Valores correntes, sem correção pela inflação. Ano com partialMonth ainda está em arrecadação.',
        years: [...all].reverse().map((item) => {
          const slice = sliceRevenue(item, category);
          return {
            year: item.year,
            months: item.months.length,
            partialMonth: item.partialMonth,
            gross: round2(slice?.grossTotal ?? 0),
            deductions: round2(slice?.deductionsTotal ?? 0),
            net: round2(slice?.netTotal ?? 0),
          };
        }),
      },
      summary: `${label}: série de ${plural(all.length, 'ano', 'anos')}`,
    };
  }

  const slice = sliceRevenue(current, category);
  if (!slice) throw new FilterError(`Não há arrecadação de ${label} em ${current.year}.`);
  const previousYear = all.find((item) => item.year === current.year - 1);
  const previous = previousYear ? sliceRevenue(previousYear, category) : null;
  const samePeriod = compareSamePeriod(
    { months: current.months, partialMonth: current.partialMonth, monthlyNet: slice.net },
    previous ? { monthlyNet: previous.net } : undefined,
  );

  return {
    data: {
      year: current.year,
      collectedAt: current.collectedAt.slice(0, 10),
      partialMonth: current.partialMonth,
      ...(current.partialMonth ? { note: `O mês ${current.partialMonth} ainda está em arrecadação.` } : {}),
      category: label,
      totals: {
        gross: round2(slice.grossTotal),
        deductions: round2(slice.deductionsTotal),
        net: round2(slice.netTotal),
        forecast: round2(slice.forecast),
        updatedForecast: round2(slice.updatedForecast),
        realizedPct: realizedPct(slice.netTotal, slice.updatedForecast),
      },
      samePeriodLastYear: samePeriod
        ? {
            year: current.year - 1,
            months: samePeriod.months,
            currentNet: round2(samePeriod.currentNet),
            previousNet: round2(samePeriod.previousNet),
            changePct: roundOrNull(samePeriod.change),
          }
        : null,
      ...(category
        ? {}
        : {
            byGroup: current.groups.map((group) => ({
              group: group.label,
              net: round2(group.netTotal),
              updatedForecast: round2(group.updatedForecast),
              realizedPct: realizedPct(group.netTotal, group.updatedForecast),
            })),
            byCategory: [...current.rows]
              .sort((a, b) => b.netTotal - a.netTotal)
              .map((row) => ({
                key: row.key,
                label: row.label,
                gross: round2(row.grossTotal),
                deductions: round2(row.deductionsTotal),
                net: round2(row.netTotal),
                updatedForecast: round2(row.updatedForecast),
                realizedPct: realizedPct(row.netTotal, row.updatedForecast),
              })),
          }),
      monthly: current.months.map((month) => ({
        month,
        gross: round2(slice.gross[month - 1] ?? 0),
        deductions: round2(slice.deductions[month - 1] ?? 0),
        net: round2(slice.net[month - 1] ?? 0),
      })),
    },
    summary: `${label} em ${current.year} (${plural(current.months.length, 'mês', 'meses')})`,
  };
}

export async function getPowersTransfer(source: AssistantDataSource, args: Args): Promise<ToolExecutionOutput> {
  const { current } = await pickRevenue(source, yearArg(args));
  const hasQdd = (await source.exercises()).exercises.some((exercise) => exercise.year === current.year);
  // A dotação só vale do mesmo exercício da receita (contrato, seção 6.9).
  const appropriations = hasQdd
    ? treasuryAppropriationByOrganization(
        (await source.execution(current.year)).actions,
        DUODECIMO_ORGANIZATION_CODES,
      )
    : null;
  const summary = summarizeDuodecimo(
    current.year,
    current.rows,
    current.months,
    current.partialMonth,
    appropriations,
  );
  if (!summary) {
    throw new FilterError(
      `Não há regra de duodécimo cadastrada para ${current.year}. Exercícios com regra: ${Object.keys(DUODECIMO_RULES).join(', ')}.`,
    );
  }
  const base = summary.baseClosed;
  return {
    data: {
      year: current.year,
      law: summary.rule.law,
      closedMonths: summary.closedMonths,
      note: 'Só meses fechados. "due" é o devido pela receita realizada; "installments" são os duodécimos da dotação atualizada na fonte 100. As transferências efetivas não são publicadas.',
      base: {
        revenue: round2(base.revenue),
        municipalities: round2(base.municipalities),
        pasep: round2(base.pasep),
        education: round2(base.education),
        health: round2(base.health),
        netRevenue: round2(base.netRevenue),
      },
      totalLegalPct: round2(summary.totalPercent),
      totalEffectivePct: roundOrNull(summary.totalEffectivePercent),
      branches: summary.branches.map((branch) => ({
        name: branch.label,
        legalPct: branch.percent,
        effectivePct: roundOrNull(branch.effectivePercent),
        due: round2(branch.dueClosed),
        initialAppropriation: roundOrNull(branch.appropriation),
        updatedAppropriation: roundOrNull(branch.updatedAppropriation),
        monthlyInstallment: roundOrNull(branch.monthlyInstallment),
        installments: roundOrNull(branch.installmentsClosed),
      })),
    },
    summary: `Duodécimo de ${current.year} (${plural(summary.closedMonths.length, 'mês fechado', 'meses fechados')})`,
  };
}

interface PayrollTotals {
  headcount: number;
  grossTotal: number;
  deductionsTotal: number;
  netTotal: number;
}

const presentPayroll = (item: PayrollTotals) => ({
  headcount: item.headcount,
  gross: round2(item.grossTotal),
  deductions: round2(item.deductionsTotal),
  net: round2(item.netTotal),
  averageGross: item.headcount > 0 ? round2(item.grossTotal / item.headcount) : null,
});

export async function getPayroll(source: AssistantDataSource, args: Args): Promise<ToolExecutionOutput> {
  const months = await source.payrollMonths();
  if (months.length === 0) throw new FilterError('Nenhuma folha de pagamento foi coletada até agora.');
  const year = yearArg(args);
  const month = numberArg(args, 'month');
  const chosen = months.find(
    (item) => (year === undefined || item.year === year) && (month === undefined || item.month === month),
  );
  const availableMonths = months.map((item) => `${String(item.month).padStart(2, '0')}/${item.year}`);
  const snapshot = chosen && (await source.payroll(chosen.year, chosen.month));
  if (!snapshot) {
    throw new FilterError(`Não há folha coletada para esse período. Meses disponíveis: ${availableMonths.join(', ')}.`);
  }

  const dimension =
    choiceArg(args, 'dimension', ['CONTRACT_TYPE', 'ORGANIZATION', 'CAREER', 'ORGANIZATION_CONTRACT'] as const) ??
    'CONTRACT_TYPE';
  const search = textArg(args, 'search');
  const groups = snapshot.groups.filter((group) => group.dimension === dimension);
  const matched = search
    ? searchItems(groups, search, (group) => prepareSearchText(`${group.key} ${group.secondaryKey ?? ''}`), {
        allowPartial: false,
      }).items
    : [...groups];
  matched.sort((a, b) => b.grossTotal - a.grossTotal);
  const matchedTotals = matched.reduce<PayrollTotals>(
    (total, item) => ({
      headcount: total.headcount + item.headcount,
      grossTotal: total.grossTotal + item.grossTotal,
      deductionsTotal: total.deductionsTotal + item.deductionsTotal,
      netTotal: total.netTotal + item.netTotal,
    }),
    { headcount: 0, grossTotal: 0, deductionsTotal: 0, netTotal: 0 },
  );

  return {
    data: {
      reference: { year: snapshot.year, month: snapshot.month },
      availableMonths,
      note: 'Conta vínculos, não pessoas. Inclui aposentados e pensionistas.',
      statewide: presentPayroll(snapshot),
      dimension,
      ...(search ? { search, matchedTotals: presentPayroll(matchedTotals) } : {}),
      totalGroups: matched.length,
      groups: matched.slice(0, limitArg(args, 20, 60)).map((group) => ({
        name: group.key,
        ...(group.secondaryKey
          ? { [dimension === 'CAREER' ? 'situation' : 'contractType']: group.secondaryKey }
          : {}),
        ...presentPayroll(group),
      })),
    },
    summary: `Folha de ${snapshot.month}/${snapshot.year}: ${plural(matched.length, 'grupo', 'grupos')}`,
  };
}
