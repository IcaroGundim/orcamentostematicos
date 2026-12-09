import 'server-only';

import type { AuthUser } from '@/lib/auth-server';
import { thematicBudgetContribution } from '@/lib/classification-rules';
import { actionIsAmendment } from '@/lib/functional-classification';
import { getFonteLabel } from '@/lib/fontes-recursos';
import { prisma } from '@/lib/prisma';
import { REVENUE_CATEGORIES, REVENUE_GROUP_LABELS } from '@/lib/revenue';
import { getCurrentYear, getSummary, getVigenteImportId, loadExercises } from '@/lib/store';
import type { ToolExecutionOutput } from './harness';
import type { AssistantToolDefinition } from './types';

export const BUDGET_ASSISTANT_TOOLS: AssistantToolDefinition[] = [
  {
    name: 'list_exercises',
    label: 'Exercícios financeiros',
    description:
      'Lista os exercícios financeiros disponíveis no sistema, indica qual é o exercício corrente, quais são apenas comparativos e os metadados da base QDD de cada ano (mês de referência, quantidade de ações e data da última importação).',
    parameters: {
      type: 'object',
      properties: {},
    },
  },
  {
    name: 'get_budget_overview',
    label: 'Resumo da execução orçamentária',
    description:
      'Retorna o panorama geral da execução orçamentária do exercício (dotação inicial, suplementado/créditos adicionais, dotação atualizada, empenhado, liquidado, pago, disponível e percentuais de execução) junto aos 10 maiores órgãos. Pode filtrar apenas emendas parlamentares.',
    parameters: {
      type: 'object',
      properties: {
        year: {
          type: 'integer',
          description: 'Exercício financeiro (ex.: 2026). Se omitido, usa o exercício ativo na tela.',
        },
        amendmentsOnly: {
          type: 'boolean',
          description: 'Se true, considera apenas ações de emendas parlamentares.',
        },
      },
    },
  },
  {
    name: 'query_organizations_execution',
    label: 'Execução por órgão',
    description:
      'Consulta e compara a execução orçamentária agregada por órgão no exercício. Permite buscar por código ou parte do nome/sigla do órgão e ordenar por dotação atualizada, empenhado, liquidado, pago, suplementado, disponível ou percentual de execução.',
    parameters: {
      type: 'object',
      properties: {
        year: {
          type: 'integer',
          description: 'Exercício financeiro. Se omitido, usa o exercício ativo.',
        },
        search: {
          type: 'string',
          description: 'Filtro opcional por código, sigla ou parte do nome do órgão (ex.: "SAUDE", "EDUCACAO", "20").',
        },
        sortBy: {
          type: 'string',
          description: 'Campo de ordenação.',
          enum: [
            'updatedBudget',
            'liquidated',
            'committed',
            'paid',
            'supplemented',
            'available',
            'executionPct',
          ],
        },
        order: {
          type: 'string',
          description: 'Direção da ordenação: desc (maior primeiro) ou asc (menor primeiro).',
          enum: ['desc', 'asc'],
        },
        limit: {
          type: 'integer',
          description: 'Quantidade máxima de órgãos retornados (padrão 15, máximo 40).',
        },
        amendmentsOnly: {
          type: 'boolean',
          description: 'Se true, agrega apenas ações de emendas parlamentares.',
        },
      },
    },
  },
  {
    name: 'search_budget_actions',
    label: 'Busca de ações do QDD',
    description:
      'Busca ações orçamentárias (BudgetAction) no QDD vigente do exercício por texto (projeto/atividade, programa funcional, unidade ou órgão), código do órgão, emendas parlamentares ou tema (OCAD, OSG, CLIMATICO).',
    parameters: {
      type: 'object',
      properties: {
        year: {
          type: 'integer',
          description: 'Exercício financeiro. Se omitido, usa o exercício ativo.',
        },
        query: {
          type: 'string',
          description: 'Texto para buscar no nome do projeto/atividade, programa funcional, unidade ou órgão.',
        },
        organizationCode: {
          type: 'string',
          description: 'Código exato do órgão para restringir a busca.',
        },
        theme: {
          type: 'string',
          description: 'Filtra ações marcadas em um orçamento temático específico.',
          enum: ['OCAD', 'OSG', 'CLIMATICO'],
        },
        amendmentsOnly: {
          type: 'boolean',
          description: 'Se true, retorna apenas ações de emendas parlamentares.',
        },
        sortBy: {
          type: 'string',
          description: 'Critério de ordenação das ações.',
          enum: ['updatedBudget', 'liquidated', 'committed', 'paid', 'supplemented', 'available'],
        },
        limit: {
          type: 'integer',
          description: 'Máximo de ações retornadas (padrão 15, máximo 30).',
        },
      },
    },
  },
  {
    name: 'get_action_expense_breakdown',
    label: 'Detalhamento de despesas da ação',
    description:
      'Retorna as linhas de despesa (ExpenseLine) de uma ação orçamentária específica, com natureza/elemento de despesa, fonte de recursos e todos os valores de execução.',
    parameters: {
      type: 'object',
      properties: {
        actionId: {
          type: 'string',
          description: 'ID da ação orçamentária (obtido em search_budget_actions).',
        },
      },
      required: ['actionId'],
    },
  },
  {
    name: 'get_budget_credits',
    label: 'Créditos adicionais',
    description:
      'Analisa os créditos adicionais (suplementações e reduções/anulações) no exercício: totais gerais, órgãos que mais receberam suplementações, órgãos com maior redução e maiores ações suplementadas.',
    parameters: {
      type: 'object',
      properties: {
        year: {
          type: 'integer',
          description: 'Exercício financeiro. Se omitido, usa o exercício ativo.',
        },
        organizationCode: {
          type: 'string',
          description: 'Código opcional de órgão para focar em um único órgão.',
        },
        limit: {
          type: 'integer',
          description: 'Quantidade de itens nos rankings (padrão 10, máximo 25).',
        },
      },
    },
  },
  {
    name: 'get_thematic_summary',
    label: 'Orçamentos Temáticos (OCAD, OSG e Climático)',
    description:
      'Retorna o resumo consolidado dos Orçamentos Temáticos (OCAD, OSG, CLIMATICO) no exercício: ações marcadas, contribuição orçamentária liquidada ponderada, detalhamento por eixo temático e situação das validações/entregas das secretarias.',
    parameters: {
      type: 'object',
      properties: {
        year: {
          type: 'integer',
          description: 'Exercício financeiro. Se omitido, usa o exercício ativo.',
        },
        theme: {
          type: 'string',
          description: 'Tema opcional para detalhar os eixos e principais ações.',
          enum: ['OCAD', 'OSG', 'CLIMATICO'],
        },
      },
    },
  },
  {
    name: 'get_payroll_summary',
    label: 'Folha de pagamento (agregados)',
    description:
      'Consulta os agregados da folha de pagamento do Estado coletados do Portal da Transparência (sem dados pessoais): total de vínculos, bruto, descontos, líquido e recortes por tipo de contrato, órgão ou carreira.',
    parameters: {
      type: 'object',
      properties: {
        dimension: {
          type: 'string',
          description: 'Recorte principal desejado além do resumo geral.',
          enum: ['CONTRACT_TYPE', 'ORGANIZATION', 'CAREER', 'ALL'],
        },
        search: {
          type: 'string',
          description: 'Filtro opcional por nome de órgão, carreira ou tipo de contrato.',
        },
        limit: {
          type: 'integer',
          description: 'Quantidade máxima de grupos retornados (padrão 15, máximo 30).',
        },
      },
    },
  },
  {
    name: 'get_revenue_summary',
    label: 'Receitas do Estado',
    description:
      'Consulta a arrecadação de receitas do Estado por exercício (ICMS, IPVA, FPE, FUNDEB, SUS, etc.): totais bruto, deduções, líquido, previsão atualizada, detalhamento por grupo/categoria e evolução mensal.',
    parameters: {
      type: 'object',
      properties: {
        year: {
          type: 'integer',
          description: 'Exercício financeiro. Se omitido, usa o ano mais recente com receitas coletadas.',
        },
        category: {
          type: 'string',
          description: 'Categoria opcional para ver a série mensal específica (ex.: "ICMS", "FPE", "IPVA", "FUNDEB", "SUS").',
        },
      },
    },
  },
];

export function buildBudgetSystemPrompt(
  defaultYear: number | null,
  customInstructions?: string | null,
): string {
  const yearNote =
    defaultYear != null
      ? `O exercício selecionado atualmente na interface do usuário é **${defaultYear}**. Quando o usuário não especificar outro ano, consulte esse exercício.`
      : 'Use `list_exercises` se precisar descobrir qual exercício financeiro está disponível.';

  const trimmedCustom = (customInstructions ?? '').trim().slice(0, 600);
  const customSection = trimmedCustom
    ? [
        '',
        'Preferências de formato/estilo definidas pelo analista (siga-as desde que não conflitem com as regras obrigatórias acima):',
        trimmedCustom,
      ]
    : [];

  return [
    'Você é o Assistente de Orçamento Público da SEPLAN do Estado do Acre (Sistema de Orçamentos Temáticos e Execução Orçamentária).',
    'Sua função é responder dúvidas técnicas e gerenciais exclusivamente com base nos dados reais armazenados no sistema.',
    '',
    'Regras obrigatórias:',
    '1. Sempre use as ferramentas disponíveis para consultar os números reais antes de responder. Nunca invente ou estime valores financeiros.',
    '2. Responda em português do Brasil, de forma clara, objetiva e bem estruturada (use listas ou tabelas curtas quando ajudar na leitura).',
    '3. Formate valores monetários em reais (ex.: R$ 12.345.678,90 ou R$ 12,35 mi quando for resumo executivo, mantendo precisão coerente) e percentuais com 1 ou 2 casas decimais.',
    '4. Informe sempre o exercício financeiro (e mês de referência do QDD, da folha ou da receita, quando disponível) a que os números se referem.',
    '5. Diferencie claramente os estágios da despesa: Dotação Inicial, Créditos Adicionais/Suplementado, Dotação Atualizada, Empenhado, Liquidado, Pago e Disponível.',
    '6. Sobre Orçamentos Temáticos: OCAD = Orçamento Criança e Adolescente, OSG = Orçamento Sensível a Gênero, CLIMATICO = Orçamento Climático. O valor liquidado temático considera o ponderador/classificação da marcação.',
    '7. Sobre a Folha de Pagamento: o sistema guarda apenas agregados estatísticos do Portal da Transparência — nunca há nomes, CPFs ou matrículas individuais.',
    '8. Se a consulta não encontrar dados para o filtro pedido, diga isso explicitamente e sugira como refinar a busca.',
    '',
    yearNote,
    ...customSection,
  ].join('\n');
}

function round2(n: number): number {
  return Math.round((n || 0) * 100) / 100;
}

function pct(part: number, total: number): number {
  if (!total || !Number.isFinite(total)) return 0;
  return round2((part / total) * 100);
}

function clampLimit(raw: unknown, fallback: number, max: number): number {
  const n = typeof raw === 'number' && Number.isFinite(raw) ? Math.trunc(raw) : fallback;
  return Math.max(1, Math.min(max, n));
}

function normalizeText(value: string): string {
  return value
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .trim();
}

export function createBudgetToolExecutor(context: {
  user: AuthUser;
  defaultYear: number | null;
}) {
  async function resolveYear(rawYear: unknown): Promise<number | null> {
    if (typeof rawYear === 'number' && Number.isInteger(rawYear) && rawYear >= 2000 && rawYear <= 2100) {
      return rawYear;
    }
    if (context.defaultYear != null) return context.defaultYear;
    return getCurrentYear();
  }

  return async function executeBudgetTool(
    name: string,
    args: Record<string, unknown>,
  ): Promise<ToolExecutionOutput> {
    switch (name) {
      case 'list_exercises': {
        const [{ exercises, currentYear }, imports] = await Promise.all([
          loadExercises(),
          prisma.budgetImport.findMany({
            orderBy: { year: 'desc' },
            select: {
              year: true,
              referenceMonth: true,
              periodType: true,
              actionCount: true,
              rowCount: true,
              importedAt: true,
              filename: true,
            },
          }),
        ]);
        const importByYear = new Map(imports.map((i) => [i.year, i]));
        const items = exercises.map((ex) => {
          const imp = importByYear.get(ex.year);
          return {
            year: ex.year,
            isCurrent: ex.isCurrent,
            comparisonOnly: ex.comparisonOnly,
            referenceMonth: imp?.referenceMonth ?? null,
            periodType: imp?.periodType ?? null,
            actionCount: imp?.actionCount ?? 0,
            importedAt: imp?.importedAt?.toISOString() ?? null,
          };
        });
        return {
          data: { currentYear, exercises: items },
          summary: `${items.length} exercício(s) disponível(is)`,
        };
      }

      case 'get_budget_overview': {
        const year = await resolveYear(args.year);
        const amendmentsOnly = args.amendmentsOnly === true;
        if (year == null) {
          return { data: { error: 'Nenhum exercício encontrado no banco.' }, summary: 'Sem exercício' };
        }
        const budgetImport = await prisma.budgetImport.findUnique({
          where: { year },
          select: { id: true, year: true, referenceMonth: true, periodType: true, importedAt: true },
        });
        if (!budgetImport) {
          return { data: { year, error: `Não há QDD importado para o exercício ${year}.` }, summary: `Sem QDD para ${year}` };
        }

        const actions = await prisma.budgetAction.findMany({
          where: { importId: budgetImport.id, presentInCurrentQdd: true },
          select: {
            organizationCode: true,
            organizationName: true,
            functionalProgram: true,
            projectActivity: true,
            initialBudget: true,
            supplemented: true,
            updatedBudget: true,
            committed: true,
            liquidated: true,
            paid: true,
            available: true,
          },
        });

        const filtered = amendmentsOnly ? actions.filter((a) => actionIsAmendment(a)) : actions;
        const totals = {
          actionCount: filtered.length,
          initialBudget: 0,
          supplemented: 0,
          updatedBudget: 0,
          committed: 0,
          liquidated: 0,
          paid: 0,
          available: 0,
        };
        const byOrg = new Map<
          string,
          {
            code: string;
            name: string;
            actionCount: number;
            updatedBudget: number;
            committed: number;
            liquidated: number;
            paid: number;
            supplemented: number;
            available: number;
          }
        >();

        for (const a of filtered) {
          totals.initialBudget += a.initialBudget;
          totals.supplemented += a.supplemented;
          totals.updatedBudget += a.updatedBudget;
          totals.committed += a.committed;
          totals.liquidated += a.liquidated;
          totals.paid += a.paid;
          totals.available += a.available;

          const cur = byOrg.get(a.organizationCode) ?? {
            code: a.organizationCode,
            name: a.organizationName,
            actionCount: 0,
            updatedBudget: 0,
            committed: 0,
            liquidated: 0,
            paid: 0,
            supplemented: 0,
            available: 0,
          };
          cur.actionCount += 1;
          cur.updatedBudget += a.updatedBudget;
          cur.committed += a.committed;
          cur.liquidated += a.liquidated;
          cur.paid += a.paid;
          cur.supplemented += a.supplemented;
          cur.available += a.available;
          byOrg.set(a.organizationCode, cur);
        }

        const topOrganizations = [...byOrg.values()]
          .sort((a, b) => b.updatedBudget - a.updatedBudget)
          .slice(0, 10)
          .map((o) => ({
            ...o,
            updatedBudget: round2(o.updatedBudget),
            committed: round2(o.committed),
            liquidated: round2(o.liquidated),
            paid: round2(o.paid),
            supplemented: round2(o.supplemented),
            available: round2(o.available),
            executionPct: pct(o.liquidated, o.updatedBudget),
          }));

        return {
          data: {
            year: budgetImport.year,
            referenceMonth: budgetImport.referenceMonth,
            periodType: budgetImport.periodType,
            importedAt: budgetImport.importedAt.toISOString(),
            amendmentsOnly,
            organizationCount: byOrg.size,
            totals: {
              actionCount: totals.actionCount,
              initialBudget: round2(totals.initialBudget),
              supplemented: round2(totals.supplemented),
              updatedBudget: round2(totals.updatedBudget),
              committed: round2(totals.committed),
              liquidated: round2(totals.liquidated),
              paid: round2(totals.paid),
              available: round2(totals.available),
              committedPct: pct(totals.committed, totals.updatedBudget),
              liquidatedPct: pct(totals.liquidated, totals.updatedBudget),
              paidPct: pct(totals.paid, totals.updatedBudget),
            },
            topOrganizations,
          },
          summary: `QDD ${budgetImport.year} (mês ${budgetImport.referenceMonth}) — ${totals.actionCount} ações`,
        };
      }

      case 'query_organizations_execution': {
        const year = await resolveYear(args.year);
        const search = typeof args.search === 'string' ? normalizeText(args.search) : '';
        const sortBy = typeof args.sortBy === 'string' ? args.sortBy : 'updatedBudget';
        const order = args.order === 'asc' ? 'asc' : 'desc';
        const limit = clampLimit(args.limit, 15, 40);
        const amendmentsOnly = args.amendmentsOnly === true;

        const importId = await getVigenteImportId(year);
        if (!importId || year == null) {
          return { data: { year, organizations: [], error: 'Sem QDD para o exercício.' }, summary: 'Sem QDD' };
        }

        const actions = await prisma.budgetAction.findMany({
          where: { importId, presentInCurrentQdd: true },
          select: {
            organizationCode: true,
            organizationName: true,
            functionalProgram: true,
            projectActivity: true,
            initialBudget: true,
            supplemented: true,
            updatedBudget: true,
            committed: true,
            liquidated: true,
            paid: true,
            available: true,
          },
        });

        const filtered = amendmentsOnly ? actions.filter((a) => actionIsAmendment(a)) : actions;
        const map = new Map<
          string,
          {
            code: string;
            name: string;
            actionCount: number;
            initialBudget: number;
            supplemented: number;
            updatedBudget: number;
            committed: number;
            liquidated: number;
            paid: number;
            available: number;
          }
        >();

        for (const a of filtered) {
          const cur = map.get(a.organizationCode) ?? {
            code: a.organizationCode,
            name: a.organizationName,
            actionCount: 0,
            initialBudget: 0,
            supplemented: 0,
            updatedBudget: 0,
            committed: 0,
            liquidated: 0,
            paid: 0,
            available: 0,
          };
          cur.actionCount += 1;
          cur.initialBudget += a.initialBudget;
          cur.supplemented += a.supplemented;
          cur.updatedBudget += a.updatedBudget;
          cur.committed += a.committed;
          cur.liquidated += a.liquidated;
          cur.paid += a.paid;
          cur.available += a.available;
          map.set(a.organizationCode, cur);
        }

        let rows = [...map.values()].map((o) => ({
          code: o.code,
          name: o.name,
          actionCount: o.actionCount,
          initialBudget: round2(o.initialBudget),
          supplemented: round2(o.supplemented),
          updatedBudget: round2(o.updatedBudget),
          committed: round2(o.committed),
          liquidated: round2(o.liquidated),
          paid: round2(o.paid),
          available: round2(o.available),
          committedPct: pct(o.committed, o.updatedBudget),
          executionPct: pct(o.liquidated, o.updatedBudget),
          paidPct: pct(o.paid, o.updatedBudget),
        }));

        if (search) {
          rows = rows.filter(
            (r) =>
              normalizeText(r.code).includes(search) ||
              normalizeText(r.name).includes(search),
          );
        }

        const dir = order === 'asc' ? 1 : -1;
        rows.sort((a, b) => {
          const av = (a as Record<string, number | string>)[sortBy];
          const bv = (b as Record<string, number | string>)[sortBy];
          return ((Number(av) || 0) - (Number(bv) || 0)) * dir;
        });

        const sliced = rows.slice(0, limit);
        return {
          data: {
            year,
            amendmentsOnly,
            totalMatched: rows.length,
            returned: sliced.length,
            organizations: sliced,
          },
          summary: `${sliced.length} de ${rows.length} órgão(s) em ${year}`,
        };
      }

      case 'search_budget_actions': {
        const year = await resolveYear(args.year);
        const query = typeof args.query === 'string' ? normalizeText(args.query) : '';
        const organizationCode = typeof args.organizationCode === 'string' ? args.organizationCode.trim() : '';
        const theme =
          args.theme === 'OCAD' || args.theme === 'OSG' || args.theme === 'CLIMATICO'
            ? args.theme
            : undefined;
        const amendmentsOnly = args.amendmentsOnly === true;
        const sortBy = typeof args.sortBy === 'string' ? args.sortBy : 'updatedBudget';
        const limit = clampLimit(args.limit, 15, 30);

        const importId = await getVigenteImportId(year);
        if (!importId || year == null) {
          return { data: { year, actions: [], error: 'Sem QDD para o exercício.' }, summary: 'Sem QDD' };
        }

        const actions = await prisma.budgetAction.findMany({
          where: {
            importId,
            presentInCurrentQdd: true,
            ...(organizationCode ? { organizationCode } : {}),
            ...(theme ? { assignments: { some: { theme } } } : {}),
          },
          select: {
            id: true,
            organizationCode: true,
            organizationName: true,
            unitCode: true,
            unitName: true,
            functionalProgram: true,
            projectActivity: true,
            initialBudget: true,
            supplemented: true,
            updatedBudget: true,
            committed: true,
            liquidated: true,
            paid: true,
            available: true,
            assignments: {
              select: {
                theme: true,
                axis: true,
                classification: true,
                weightingFactor: true,
              },
            },
          },
        });

        let filtered = actions;
        if (amendmentsOnly) {
          filtered = filtered.filter((a) => actionIsAmendment(a));
        }
        if (query) {
          const tokens = query.split(/\s+/).filter(Boolean);
          filtered = filtered.filter((a) => {
            const haystack = normalizeText(
              `${a.organizationCode} ${a.organizationName} ${a.unitCode} ${a.unitName} ${a.functionalProgram} ${a.projectActivity}`,
            );
            return tokens.every((t) => haystack.includes(t));
          });
        }

        filtered.sort((a, b) => {
          const av = Number((a as Record<string, unknown>)[sortBy]) || 0;
          const bv = Number((b as Record<string, unknown>)[sortBy]) || 0;
          return bv - av;
        });

        const totalMatched = filtered.length;
        const totals = filtered.reduce(
          (acc, a) => {
            acc.updatedBudget += a.updatedBudget;
            acc.committed += a.committed;
            acc.liquidated += a.liquidated;
            acc.paid += a.paid;
            return acc;
          },
          { updatedBudget: 0, committed: 0, liquidated: 0, paid: 0 },
        );

        const items = filtered.slice(0, limit).map((a) => ({
          id: a.id,
          organizationCode: a.organizationCode,
          organizationName: a.organizationName,
          unitCode: a.unitCode,
          unitName: a.unitName,
          functionalProgram: a.functionalProgram,
          projectActivity: a.projectActivity,
          initialBudget: round2(a.initialBudget),
          supplemented: round2(a.supplemented),
          updatedBudget: round2(a.updatedBudget),
          committed: round2(a.committed),
          liquidated: round2(a.liquidated),
          paid: round2(a.paid),
          available: round2(a.available),
          executionPct: pct(a.liquidated, a.updatedBudget),
          themes: a.assignments.map((asg) => ({
            theme: asg.theme,
            axis: asg.axis,
            classification: asg.classification,
            weightingFactor: asg.weightingFactor,
          })),
        }));

        return {
          data: {
            year,
            totalMatched,
            matchedTotals: {
              updatedBudget: round2(totals.updatedBudget),
              committed: round2(totals.committed),
              liquidated: round2(totals.liquidated),
              paid: round2(totals.paid),
            },
            actions: items,
          },
          summary: `${totalMatched} ação(ões) encontrada(s) em ${year}`,
        };
      }

      case 'get_action_expense_breakdown': {
        const actionId = typeof args.actionId === 'string' ? args.actionId.trim() : '';
        if (!actionId) {
          return { data: { error: 'Informe o actionId.' }, summary: 'actionId ausente' };
        }
        const action = await prisma.budgetAction.findUnique({
          where: { id: actionId },
          include: {
            expenseLines: {
              orderBy: { updatedBudget: 'desc' },
              take: 40,
            },
            assignments: {
              select: { theme: true, axis: true, classification: true, weightingFactor: true },
            },
          },
        });
        if (!action) {
          return { data: { error: 'Ação não encontrada.' }, summary: 'Ação não encontrada' };
        }
        return {
          data: {
            id: action.id,
            year: action.year,
            organizationCode: action.organizationCode,
            organizationName: action.organizationName,
            unitCode: action.unitCode,
            unitName: action.unitName,
            functionalProgram: action.functionalProgram,
            projectActivity: action.projectActivity,
            updatedBudget: round2(action.updatedBudget),
            committed: round2(action.committed),
            liquidated: round2(action.liquidated),
            paid: round2(action.paid),
            available: round2(action.available),
            assignments: action.assignments,
            expenseLines: action.expenseLines.map((l) => ({
              expenseAccount: l.expenseAccount,
              expenseDescription: l.expenseDescription,
              source: l.source,
              sourceLabel: getFonteLabel(l.source, action.year),
              initialBudget: round2(l.initialBudget),
              supplemented: round2(l.supplemented),
              updatedBudget: round2(l.updatedBudget),
              committed: round2(l.committed),
              liquidated: round2(l.liquidated),
              paid: round2(l.paid),
              available: round2(l.available),
            })),
          },
          summary: `${action.expenseLines.length} linha(s) de despesa`,
        };
      }

      case 'get_budget_credits': {
        const year = await resolveYear(args.year);
        const organizationCode = typeof args.organizationCode === 'string' ? args.organizationCode.trim() : '';
        const limit = clampLimit(args.limit, 10, 25);
        const importId = await getVigenteImportId(year);
        if (!importId || year == null) {
          return { data: { year, error: 'Sem QDD para o exercício.' }, summary: 'Sem QDD' };
        }

        const actions = await prisma.budgetAction.findMany({
          where: {
            importId,
            presentInCurrentQdd: true,
            ...(organizationCode ? { organizationCode } : {}),
          },
          select: {
            id: true,
            organizationCode: true,
            organizationName: true,
            projectActivity: true,
            functionalProgram: true,
            initialBudget: true,
            supplemented: true,
            updatedBudget: true,
          },
        });

        let totalAdditions = 0;
        let totalReductions = 0;
        let netChange = 0;
        const byOrg = new Map<
          string,
          { code: string; name: string; additions: number; reductions: number; net: number }
        >();

        for (const a of actions) {
          const diff = a.supplemented;
          netChange += diff;
          if (diff > 0) totalAdditions += diff;
          if (diff < 0) totalReductions += diff;

          const cur = byOrg.get(a.organizationCode) ?? {
            code: a.organizationCode,
            name: a.organizationName,
            additions: 0,
            reductions: 0,
            net: 0,
          };
          if (diff > 0) cur.additions += diff;
          if (diff < 0) cur.reductions += diff;
          cur.net += diff;
          byOrg.set(a.organizationCode, cur);
        }

        const orgList = [...byOrg.values()].map((o) => ({
          ...o,
          additions: round2(o.additions),
          reductions: round2(o.reductions),
          net: round2(o.net),
        }));

        const topSupplementedOrgs = [...orgList]
          .filter((o) => o.net > 0)
          .sort((a, b) => b.net - a.net)
          .slice(0, limit);

        const topReducedOrgs = [...orgList]
          .filter((o) => o.net < 0)
          .sort((a, b) => a.net - b.net)
          .slice(0, limit);

        const topSupplementedActions = actions
          .filter((a) => a.supplemented > 0)
          .sort((a, b) => b.supplemented - a.supplemented)
          .slice(0, limit)
          .map((a) => ({
            id: a.id,
            organizationCode: a.organizationCode,
            organizationName: a.organizationName,
            projectActivity: a.projectActivity,
            initialBudget: round2(a.initialBudget),
            supplemented: round2(a.supplemented),
            updatedBudget: round2(a.updatedBudget),
          }));

        return {
          data: {
            year,
            totals: {
              totalAdditions: round2(totalAdditions),
              totalReductions: round2(totalReductions),
              netChange: round2(netChange),
            },
            topSupplementedOrgs,
            topReducedOrgs,
            topSupplementedActions,
          },
          summary: `Créditos adicionais de ${year}`,
        };
      }

      case 'get_thematic_summary': {
        const year = await resolveYear(args.year);
        const themeFilter =
          args.theme === 'OCAD' || args.theme === 'OSG' || args.theme === 'CLIMATICO'
            ? args.theme
            : undefined;

        const [summary, importId] = await Promise.all([
          getSummary(context.user, year),
          getVigenteImportId(year),
        ]);

        let byAxis: Array<{
          theme: string;
          axis: string;
          actionCount: number;
          weightedLiquidated: number;
          updatedBudget: number;
        }> = [];

        if (importId) {
          const assignments = await prisma.thematicAssignment.findMany({
            where: {
              ...(themeFilter ? { theme: themeFilter } : {}),
              action: { importId, presentInCurrentQdd: true },
            },
            select: {
              theme: true,
              axis: true,
              classification: true,
              weightingFactor: true,
              action: {
                select: { id: true, initialBudget: true, updatedBudget: true, liquidated: true },
              },
            },
          });

          const axisMap = new Map<
            string,
            {
              theme: string;
              axis: string;
              actionCount: number;
              weightedLiquidated: number;
              updatedBudget: number;
            }
          >();

          for (const asg of assignments) {
            const key = `${asg.theme}::${asg.axis}`;
            const cur = axisMap.get(key) ?? {
              theme: asg.theme,
              axis: asg.axis,
              actionCount: 0,
              weightedLiquidated: 0,
              updatedBudget: 0,
            };
            cur.actionCount += 1;
            cur.updatedBudget += asg.action.updatedBudget;
            const contribution = thematicBudgetContribution({
              theme: asg.theme,
              classification: asg.classification,
              weightingFactor: asg.weightingFactor,
              initialBudget: asg.action.initialBudget,
              liquidated: asg.action.liquidated,
            });
            cur.weightedLiquidated += contribution.liquidated;
            axisMap.set(key, cur);
          }

          byAxis = [...axisMap.values()]
            .map((row) => ({
              ...row,
              updatedBudget: round2(row.updatedBudget),
              weightedLiquidated: round2(row.weightedLiquidated),
            }))
            .sort((a, b) => b.weightedLiquidated - a.weightedLiquidated)
            .slice(0, 25);
        }

        return {
          data: {
            year,
            themeFilter: themeFilter ?? 'ALL',
            overview: summary,
            byAxis,
          },
          summary: `Orçamentos temáticos ${year ?? ''} (${summary.assignments} marcações)`,
        };
      }

      case 'get_payroll_summary': {
        const dimension = typeof args.dimension === 'string' ? args.dimension : 'ALL';
        const search = typeof args.search === 'string' ? normalizeText(args.search) : '';
        const limit = clampLimit(args.limit, 15, 30);

        const snapshot = await prisma.payrollSnapshot.findFirst({
          orderBy: [{ year: 'desc' }, { month: 'desc' }],
          include: { groups: true },
        });
        if (!snapshot) {
          return {
            data: { snapshot: null, message: 'Nenhum dado de folha de pagamento coletado até o momento.' },
            summary: 'Sem folha coletada',
          };
        }

        const extract = (dim: string) => {
          let rows = snapshot.groups
            .filter((g) => g.dimension === dim)
            .map((g) => ({
              key: g.key,
              headcount: g.headcount,
              grossTotal: round2(g.grossTotal),
              deductionsTotal: round2(g.deductionsTotal),
              netTotal: round2(g.netTotal),
            }));
          if (search) {
            rows = rows.filter((r) => normalizeText(r.key).includes(search));
          }
          rows.sort((a, b) => b.grossTotal - a.grossTotal);
          return rows.slice(0, limit);
        };

        return {
          data: {
            snapshot: {
              year: snapshot.year,
              month: snapshot.month,
              collectedAt: snapshot.collectedAt.toISOString(),
              headcount: snapshot.headcount,
              portalHeadcount: snapshot.portalHeadcount,
              grossTotal: round2(snapshot.grossTotal),
              deductionsTotal: round2(snapshot.deductionsTotal),
              netTotal: round2(snapshot.netTotal),
            },
            ...(dimension === 'ALL' || dimension === 'CONTRACT_TYPE'
              ? { byContractType: extract('CONTRACT_TYPE') }
              : {}),
            ...(dimension === 'ALL' || dimension === 'ORGANIZATION'
              ? { byOrganization: extract('ORGANIZATION') }
              : {}),
            ...(dimension === 'ALL' || dimension === 'CAREER'
              ? { byCareer: extract('CAREER') }
              : {}),
          },
          summary: `Folha ${snapshot.month}/${snapshot.year} (${snapshot.headcount} vínculos)`,
        };
      }

      case 'get_revenue_summary': {
        const requestedYear =
          typeof args.year === 'number' && Number.isInteger(args.year) ? args.year : null;
        const categoryFilter =
          typeof args.category === 'string' && args.category.trim()
            ? args.category.trim().toUpperCase()
            : null;

        const availableYears = await prisma.revenueMonth.findMany({
          distinct: ['year'],
          orderBy: { year: 'desc' },
          select: { year: true },
        });
        const years = availableYears.map((r) => r.year);
        if (years.length === 0) {
          return {
            data: { years: [], message: 'Nenhum dado de receita coletado até o momento.' },
            summary: 'Sem receitas coletadas',
          };
        }

        const targetYear = requestedYear && years.includes(requestedYear) ? requestedYear : years[0];
        const rows = await prisma.revenueMonth.findMany({
          where: {
            year: targetYear,
            ...(categoryFilter ? { category: categoryFilter } : {}),
          },
          orderBy: [{ month: 'asc' }, { category: 'asc' }],
        });

        const categoryMeta = new Map(REVENUE_CATEGORIES.map((c) => [c.key, c]));
        let totalGross = 0;
        let totalDeductions = 0;
        let maxMonth = 0;

        const byCategory = new Map<
          string,
          {
            key: string;
            label: string;
            group: string;
            gross: number;
            deductions: number;
            net: number;
            latestUpdatedForecast: number;
            latestMonth: number;
          }
        >();
        const byMonth = new Map<number, { month: number; gross: number; deductions: number; net: number }>();

        for (const r of rows) {
          totalGross += r.gross;
          totalDeductions += r.deductions;
          if (r.month > maxMonth) maxMonth = r.month;

          const meta = categoryMeta.get(r.category);
          const curCat = byCategory.get(r.category) ?? {
            key: r.category,
            label: meta?.label ?? r.category,
            group: meta ? REVENUE_GROUP_LABELS[meta.group] : 'Demais receitas',
            gross: 0,
            deductions: 0,
            net: 0,
            latestUpdatedForecast: 0,
            latestMonth: 0,
          };
          curCat.gross += r.gross;
          curCat.deductions += r.deductions;
          curCat.net += r.gross + r.deductions;
          if (r.month >= curCat.latestMonth) {
            curCat.latestMonth = r.month;
            curCat.latestUpdatedForecast = r.updatedForecast;
          }
          byCategory.set(r.category, curCat);

          const curMonth = byMonth.get(r.month) ?? { month: r.month, gross: 0, deductions: 0, net: 0 };
          curMonth.gross += r.gross;
          curMonth.deductions += r.deductions;
          curMonth.net += r.gross + r.deductions;
          byMonth.set(r.month, curMonth);
        }

        const categories = [...byCategory.values()]
          .map((c) => ({
            key: c.key,
            label: c.label,
            group: c.group,
            gross: round2(c.gross),
            deductions: round2(c.deductions),
            net: round2(c.net),
            updatedForecast: round2(c.latestUpdatedForecast),
          }))
          .sort((a, b) => b.net - a.net);

        const monthly = [...byMonth.values()]
          .sort((a, b) => a.month - b.month)
          .map((m) => ({
            month: m.month,
            gross: round2(m.gross),
            deductions: round2(m.deductions),
            net: round2(m.net),
          }));

        return {
          data: {
            year: targetYear,
            availableYears: years,
            latestMonth: maxMonth,
            categoryFilter: categoryFilter ?? 'ALL',
            totals: {
              gross: round2(totalGross),
              deductions: round2(totalDeductions),
              net: round2(totalGross + totalDeductions),
            },
            byCategory: categories,
            monthly,
          },
          summary: `Receitas ${targetYear} (até mês ${maxMonth})`,
        };
      }

      default:
        return {
          data: { error: `Ferramenta desconhecida: ${name}` },
          summary: `Ferramenta desconhecida (${name})`,
        };
    }
  };
}
