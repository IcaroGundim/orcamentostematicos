/** Cobertura das bases e busca de um assunto em todas elas de uma vez. */

import { totalsOf } from '@/lib/execution-monitor';
import { organizationAcronym } from '@/lib/organization-acronym';
import { REVENUE_CATEGORIES } from '@/lib/revenue';
import { isEmptyDraftValidation } from '@/lib/store';
import type { AssistantDataSource } from './data-sources';
import {
  FilterError,
  elementsOf,
  functionalOf,
  organizationsOf,
  presentTotals,
  round2,
  searchActions,
  sourcesOf,
  unitsOf,
} from './execution-query';
import type { ToolExecutionOutput } from './harness';
import { prepareSearchText, searchItems, type NamedEntity } from './text-search';
import { payrollFiles } from './payroll-store';
import { searchCreditorDomain, searchNotesDomain } from './tools-notes';
import { searchPayroll } from './tools-payroll';
import { clip, flagArg, plural, textArg, yearArg, type Args } from './tool-args';
import { presentProcurement, presentSupplier, procurementSearchText, searchSuppliers } from './tools-procurement';
import { deliverySearchText } from './tools-thematic';

const day = (date: Date | null | undefined) => date?.toISOString().slice(0, 10) ?? null;

async function importHistory(source: AssistantDataSource, year: number) {
  const { revisions, removed } = await source.importHistory(year);
  return {
    year,
    updates: revisions.map(({ createdAt, ...revision }) => ({ date: day(createdAt), ...revision })),
    // Fora do QDD vigente: não entram em total nenhum, e só aparecem aqui, à parte.
    markedActionsOutOfCurrentQdd: removed.map((action) => ({
      organization: organizationAcronym(action.organizationCode, action.organizationName),
      unit: action.unitName,
      code: action.projectActivity,
      name: action.application,
      themes: action.assignments.map((assignment) => assignment.theme),
      since: day(action.inactiveAt),
    })),
  };
}

export async function getDataCoverage(source: AssistantDataSource, args: Args): Promise<ToolExecutionOutput> {
  const detailedPayroll = await payrollFiles();
  const { exercises, currentYear, imports, revenue, payroll, procurement, cycles, notes } = await source.coverage();
  const historyYear = flagArg(args, 'history') ? (yearArg(args) ?? (await source.defaultYear())) : null;
  const importByYear = new Map(imports.map((item) => [item.year, item]));
  return {
    data: {
      today: source.todayIso,
      currentYear,
      screenYear: await source.defaultYear(),
      execution: {
        content: 'QDD: ações, linhas de despesa, fontes, créditos, emendas e marcações temáticas.',
        years: exercises.map((exercise) => {
          const item = importByYear.get(exercise.year);
          return {
            year: exercise.year,
            isCurrent: exercise.isCurrent,
            comparisonOnly: exercise.comparisonOnly,
            referenceMonth: item?.referenceMonth ?? null,
            periodType: item?.periodType ?? null,
            actions: item?.actionCount ?? 0,
            importedAt: day(item?.importedAt),
          };
        }),
      },
      deliveries: {
        content: 'Entregas das secretarias nas ações temáticas.',
        years: [...new Set(cycles.map((item) => item.year))],
        cycles: cycles.map((item) => ({ ...item, openedAt: day(item.openedAt), closedAt: day(item.closedAt) })),
      },
      revenue: {
        content: 'Arrecadação mensal por categoria.',
        years: revenue.map((item) => ({
          year: item.year,
          lastMonth: item._max.month,
          collectedAt: day(item._max.collectedAt),
        })),
      },
      payroll: {
        content: 'Folha do Executivo no Portal da Transparência: o detalhe tem pessoa, cargo, lotação e verba; o resumo, só somas.',
        detailedMonths: detailedPayroll?.months ?? [],
        summaryMonths: payroll.map((item) => ({ year: item.year, month: item.month, headcount: item.headcount })),
      },
      procurement: {
        content: 'Licitações, contratos e fornecedores publicados no TCE-AC.',
        years: procurement.map((item) => ({ year: item.year, collectedAt: day(item._max.collectedAt) })),
      },
      expenseNotes: {
        content:
          'Notas de empenho, liquidação e pagamento do Portal da Transparência, uma a uma, com credor, CNPJ, histórico e classificação. Sem ALEAC, TCE-AC e TJAC.',
        years: notes.map((item) => ({
          year: item.year,
          commitments: item.noteCount,
          committed: round2(item.committed),
          liquidated: round2(item.liquidated),
          paid: round2(item.paid),
          collectedAt: day(item.collectedAt),
        })),
      },
      ...(historyYear != null ? { importHistory: await importHistory(source, historyYear) } : {}),
      notAvailable: [
        'CPF e histórico das notas de pessoas físicas, e o nome delas fora das diárias',
        'Dotação e créditos mês a mês (cada QDD é uma posição única); empenho, liquidação e pagamento por mês estão nas notas',
        'Ligação direta da nota com a ação do QDD: em comum, só órgão, unidade, função, subfunção, natureza e fonte',
        'Receita por órgão ou fonte',
        'Contas de usuários, senhas e registros de acesso do sistema',
        'CPF e dados pessoais de servidores além do que a folha publica',
      ],
    },
    summary: `${plural(exercises.length, 'exercício', 'exercícios')} no QDD, mais receitas, folha, licitações, notas e entregas`,
  };
}

const TOP = 5;

function entityHits(entities: readonly NamedEntity[], query: string) {
  const { items } = searchItems(
    entities,
    query,
    (entity) => prepareSearchText(`${entity.code} ${entity.acronym ?? ''} ${entity.name}`),
    { toleratesBrokenWords: true, allowPartial: false },
  );
  if (items.length === 0) return null;
  return { total: items.length, top: items.slice(0, 8).map(({ code, name }) => ({ code, name })) };
}

/** Uma busca por base; `null` quando não há nada nela. */
type DomainSearch = (source: AssistantDataSource, query: string, year?: number) => Promise<object | null>;

const DOMAINS: Record<string, DomainSearch> = {
  async execution(source, query, year) {
    const { actions, ...reference } = await source.execution(year);
    const found = searchActions(actions, query);
    // Aproximado fica na ordem de relevância; só o resultado exato vai por valor.
    const top =
      found.mode === 'partial'
        ? found.items
        : [...found.items].sort((a, b) => b.totals.updatedBudget - a.totals.updatedBudget);
    const hits = {
      organizations: entityHits(organizationsOf(actions), query),
      units: entityHits(unitsOf(actions), query),
      functions: entityHits(functionalOf(actions, 'function'), query),
      subfunctions: entityHits(functionalOf(actions, 'subfunction'), query),
      sources: entityHits(sourcesOf(actions), query),
      elements: entityHits(elementsOf(actions), query),
      actions:
        top.length === 0
          ? null
          : {
              match: found.mode,
              total: top.length,
              // Soma de resultado parcial pareceria resposta: só quando todos os termos casam.
              ...(found.mode === 'all' ? { totals: presentTotals(totalsOf(top)) } : {}),
              top: top.slice(0, TOP).map((action) => ({
                id: action.id,
                name: action.application,
                organization: organizationAcronym(action.organizationCode, action.organizationName),
                updatedBudget: round2(action.totals.updatedBudget),
                liquidated: round2(action.totals.liquidated),
              })),
            },
    };
    const present = Object.entries(hits).filter(([, value]) => value !== null);
    if (present.length === 0) return null;
    return {
      year: reference.year,
      referenceMonth: reference.referenceMonth,
      next: 'query_execution ou search_budget_actions',
      ...Object.fromEntries(present),
    };
  },

  async deliveries(source, query, year) {
    const data = await source.execution(year);
    const byId = new Map(data.actions.map((action) => [action.id, action]));
    // Rascunho em branco só repetiria o nome da ação, que já aparece em execution.
    const filled = (await source.deliveries(data.year)).filter((row) => !isEmptyDraftValidation(row));
    const { items } = searchItems(filled, query, (row) => deliverySearchText(row, byId.get(row.actionId)), {
      allowPartial: false,
    });
    if (items.length === 0) return null;
    return {
      year: data.year,
      next: 'query_deliveries',
      total: items.length,
      top: items.slice(0, TOP).map((row) => ({
        action: byId.get(row.actionId)?.application ?? null,
        theme: row.theme,
        status: row.status,
        realized: clip(row.realizedDescription, 160),
      })),
    };
  },

  async procurements(source, query) {
    const [records, { orgNameByCode: names }] = await Promise.all([source.procurements(), source.suppliers()]);
    const { items, mode } = searchItems(records, query, (record) => procurementSearchText(record, names));
    if (items.length === 0) return null;
    const byType: Record<string, number> = {};
    for (const record of items) byType[record.type] = (byType[record.type] ?? 0) + 1;
    return {
      match: mode,
      next: 'search_procurements',
      years: 'todos',
      total: items.length,
      byType,
      top: (mode === 'partial' ? items : [...items].sort((a, b) => b.estimatedValue - a.estimatedValue))
        .slice(0, TOP)
        .map((record) => {
          const item = presentProcurement(record, names, source.todayIso);
          return {
            type: item.type,
            year: item.year,
            number: item.number,
            organization: item.organization,
            object: clip(item.object, 160),
            value: item.value,
            situation: item.situation,
          };
        }),
    };
  },

  async suppliers(source, query) {
    const { suppliers, orgNameByCode } = await source.suppliers();
    const { items } = searchSuppliers(suppliers, query, false);
    if (items.length === 0) return null;
    return {
      next: 'get_supplier_profile',
      total: items.length,
      top: [...items]
        .sort((a, b) => b.contractValue - a.contractValue)
        .slice(0, TOP)
        .map((supplier) => {
          const item = presentSupplier(supplier, orgNameByCode);
          return {
            name: item.name,
            contracts: item.contracts,
            contractValue: item.contractValue,
            topOrganization: item.topOrganization,
            years: item.years,
          };
        }),
    };
  },

  creditors: (_source, query) => searchCreditorDomain(query),

  async expenseNotes(source, query, year) {
    return searchNotesDomain(query, year ?? (await source.defaultYear()));
  },

  async revenue(_source, query) {
    const hits = entityHits(
      REVENUE_CATEGORIES.map(({ key, label }) => ({ code: key, name: label })),
      query,
    );
    return hits && { next: 'get_revenue', categories: hits.top };
  },

  async payroll(source, query) {
    if (await payrollFiles()) return searchPayroll(query);
    const latest = (await source.payrollMonths())[0];
    if (!latest) return null;
    const groups = (await source.payroll(latest.year, latest.month))?.groups ?? [];
    const { items } = searchItems(
      groups.filter((group) => group.dimension === 'ORGANIZATION' || group.dimension === 'CAREER'),
      query,
      (group) => prepareSearchText(`${group.key} ${group.secondaryKey ?? ''}`),
      { allowPartial: false },
    );
    if (items.length === 0) return null;
    return {
      next: 'get_payroll',
      reference: `${latest.month}/${latest.year}`,
      total: items.length,
      top: [...items]
        .sort((a, b) => b.grossTotal - a.grossTotal)
        .slice(0, TOP)
        .map((group) => ({
          dimension: group.dimension,
          name: group.key,
          headcount: group.headcount,
          gross: round2(group.grossTotal),
        })),
    };
  },
};

export async function searchAllData(source: AssistantDataSource, args: Args): Promise<ToolExecutionOutput> {
  const query = textArg(args, 'query');
  if (!query) throw new FilterError('Informe o que procurar.');
  const year = yearArg(args);
  const names = Object.keys(DOMAINS);
  // Uma base com problema não pode esconder o que as outras acharam.
  const settled = await Promise.allSettled(names.map((name) => DOMAINS[name]!(source, query, year)));

  const results: Record<string, object> = {};
  const nothingIn: string[] = [];
  const unavailable: Record<string, string> = {};
  settled.forEach((outcome, index) => {
    const name = names[index]!;
    if (outcome.status === 'fulfilled') {
      if (outcome.value) results[name] = outcome.value;
      else nothingIn.push(name);
    } else if (outcome.reason instanceof FilterError) {
      unavailable[name] = outcome.reason.message;
    } else {
      console.error(`[assistant] busca em ${name}:`, outcome.reason);
      unavailable[name] = 'Falha ao consultar esta base.';
    }
  });

  const found = Object.keys(results).length;
  return {
    data: {
      query,
      results,
      nothingIn,
      ...(Object.keys(unavailable).length > 0 ? { unavailable } : {}),
      note: 'match "partial": nenhum registro contém todos os termos. Não some valores de bases diferentes.',
    },
    summary:
      found > 0
        ? `"${clip(query, 40)}" em ${plural(found, 'base', 'bases')}`
        : `Nada sobre "${clip(query, 40)}"`,
  };
}
