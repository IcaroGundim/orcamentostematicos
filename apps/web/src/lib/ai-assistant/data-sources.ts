/**
 * Leituras do banco para o assistente. **Somente leitura**: nada aqui pode gravar.
 *
 * Por isso as entregas vêm direto de `actionValidation`, e nunca de `listValidations`
 * (`store.ts`), que para a SEPLAN cria as validações que faltam — perguntar ao chat não
 * pode escrever em produção.
 *
 * Contas, sessões, senhas e o registro de atividade dos usuários ficam de fora de
 * propósito: o que sai daqui vai para o provedor de IA escolhido pelo usuário.
 *
 * As bases grandes ficam na memória do processo enquanto o carimbo delas não muda (a
 * mesma ideia de `procurement-store.ts`); o carimbo é uma consulta barata.
 */
import 'server-only';
import type { AuthUser } from '@/lib/auth-server';
import { buildVerifiedDeliveryExecutedMap } from '@/lib/classification-rules';
import { loadNoteCollections } from '@/lib/expense-notes-store';
import { prisma } from '@/lib/prisma';
import {
  mergeDuplicateProcurementRows,
  todayInRioBranco,
  type ProcurementRecordDto,
  type ProcurementType,
} from '@/lib/procurement';
import { SUPPLIER_SOURCE_TYPES, type SupplierScope } from '@/lib/procurement-suppliers';
import { applyCorrections, correctionsStamp } from '@/lib/procurement-corrections';
import { loadProcurementCorrections } from '@/lib/procurement-corrections-store';
import { loadSupplierData } from '@/lib/procurement-store';
import { summarizeRevenue, type RevenueDto } from '@/lib/revenue';
import { getCurrentYear, listActions, loadExercises } from '@/lib/store';
import type { BudgetAction, DeliveryReport, ThemeBudget, ValidationStatus } from '@/types/domain';
import { FilterError } from './execution-query';

export interface ExecutionYear {
  year: number;
  referenceMonth: number;
  periodType: string;
  importedAt: string;
  actions: BudgetAction[];
}

export interface DeliveryRow {
  id: string;
  actionId: string;
  assignmentId: string;
  organizationCode: string;
  unitCode: string;
  theme: ThemeBudget;
  status: ValidationStatus;
  executionStatus: string | null;
  realizedDescription: string | null;
  informedExecutedValue: number | null;
  observations: string | null;
  reviewerComment: string | null;
  submittedAt: Date | null;
  reviewedAt: Date | null;
  deliveries: DeliveryReport[];
  evidenceCount: number;
  axis: string;
  classification: string;
}

// ── Caches do processo ───────────────────────────────────────────────────────

const executionCache = new Map<number, { stamp: string; data: Promise<ExecutionYear> }>();
let otherProcurementCache: { stamp: string; data: Promise<ProcurementRecordDto[]> } | null = null;

/** Guarda a promessa, e a descarta se falhar, para o erro não ficar preso no cache. */
function guarded<T>(data: Promise<T>, forget: () => void): Promise<T> {
  data.catch(forget);
  return data;
}

async function readExecutionYear(user: AuthUser, year: number): Promise<ExecutionYear | null> {
  const [budgetImport, curation] = await Promise.all([
    prisma.budgetImport.findUnique({
      where: { year },
      select: { id: true, referenceMonth: true, periodType: true, importedAt: true, actionCount: true },
    }),
    // A curadoria muda sem importação nova: entra no carimbo.
    prisma.thematicAssignment.aggregate({
      where: { action: { year } },
      _max: { updatedAt: true },
      _count: { _all: true },
    }),
  ]);
  if (!budgetImport) return null;

  const load = async (): Promise<ExecutionYear> => ({
    year,
    referenceMonth: budgetImport.referenceMonth,
    periodType: budgetImport.periodType,
    importedAt: budgetImport.importedAt.toISOString(),
    actions: (await listActions(user, { year })) as BudgetAction[],
  });
  // Só a visão da SEPLAN (sem recorte por usuário) pode ser compartilhada.
  if (user.role !== 'SEPLAN_ADMIN') return load();

  const stamp = [
    budgetImport.id,
    budgetImport.importedAt.toISOString(),
    budgetImport.actionCount,
    curation._count._all,
    curation._max.updatedAt?.toISOString() ?? '',
  ].join('|');
  const cached = executionCache.get(year);
  if (cached?.stamp === stamp) return cached.data;
  const entry = {
    stamp,
    data: guarded(load(), () => {
      if (executionCache.get(year)?.stamp === stamp) executionCache.delete(year);
    }),
  };
  executionCache.set(year, entry);
  return entry.data;
}

/** Tipos que `loadSupplierData` não lê: licitações, credenciamentos e fiscais. */
const isSupplierType = (type: ProcurementType) => SUPPLIER_SOURCE_TYPES.includes(type);

async function readOtherProcurements(): Promise<ProcurementRecordDto[]> {
  const where = { type: { notIn: [...SUPPLIER_SOURCE_TYPES] } };
  const [agg, corrections] = await Promise.all([
    prisma.procurementRecord.aggregate({
      where,
      _max: { collectedAt: true },
      _count: { _all: true },
    }),
    loadProcurementCorrections(),
  ]);
  const stamp = `${agg._max.collectedAt?.toISOString() ?? ''}|${agg._count._all}|${correctionsStamp(corrections)}`;
  if (otherProcurementCache?.stamp === stamp) return otherProcurementCache.data;
  const entry = {
    stamp,
    data: guarded(
      prisma.procurementRecord
        .findMany({ where, omit: { collectedAt: true }, orderBy: [{ year: 'asc' }, { type: 'asc' }, { number: 'asc' }] })
        // O portal repete o processo numa linha por fornecedor: juntar antes de somar.
        .then((rows) => applyCorrections(mergeDuplicateProcurementRows(rows as ProcurementRecordDto[]), corrections)),
      () => {
        if (otherProcurementCache?.stamp === stamp) otherProcurementCache = null;
      },
    ),
  };
  otherProcurementCache = entry;
  return entry.data;
}

/** Ano e mês correntes em Rio Branco: o mês em curso ainda está arrecadando. */
function currentYearMonth(todayIso: string) {
  return { year: Number(todayIso.slice(0, 4)), month: Number(todayIso.slice(5, 7)) };
}

// ── Fonte de dados de uma conversa ───────────────────────────────────────────

/**
 * Uma instância por requisição: cada base é lida no máximo uma vez, mesmo com várias
 * consultas em paralelo.
 */
export function createDataSource(context: { user: AuthUser; defaultYear: number | null }) {
  const { user } = context;
  const todayIso = todayInRioBranco();
  const memo = new Map<string, Promise<unknown>>();
  function once<T>(key: string, load: () => Promise<T>): Promise<T> {
    let pending = memo.get(key) as Promise<T> | undefined;
    if (!pending) {
      pending = guarded(load(), () => memo.delete(key));
      memo.set(key, pending);
    }
    return pending;
  }

  const exercises = () => once('exercises', loadExercises);

  const source = {
    todayIso,
    exercises,

    async defaultYear(): Promise<number | null> {
      return context.defaultYear ?? (await once('currentYear', getCurrentYear));
    },

    /** Execução de um exercício; ano sem QDD vira erro com os anos que existem. */
    async execution(requested?: number | null): Promise<ExecutionYear> {
      const year = requested ?? (await source.defaultYear());
      const data = year == null ? null : await once(`execution:${year}`, () => readExecutionYear(user, year));
      if (data) return data;
      const available = (await exercises()).exercises.map((exercise) => exercise.year);
      throw new FilterError(
        available.length > 0
          ? `Não há QDD carregado para ${year ?? 'o exercício pedido'}. Exercícios disponíveis: ${available.join(', ')}.`
          : 'Nenhum QDD foi carregado no sistema.',
      );
    },

    deliveries(year: number): Promise<DeliveryRow[]> {
      return once(`deliveries:${year}`, async () => {
        const rows = await prisma.actionValidation.findMany({
          where: { action: { year, presentInCurrentQdd: true } },
          select: {
            id: true,
            actionId: true,
            assignmentId: true,
            organizationCode: true,
            unitCode: true,
            theme: true,
            status: true,
            executionStatus: true,
            realizedDescription: true,
            informedExecutedValue: true,
            observations: true,
            reviewerComment: true,
            submittedAt: true,
            reviewedAt: true,
            deliveries: true,
            evidences: true,
            assignment: { select: { axis: true, classification: true } },
          },
          orderBy: { updatedAt: 'desc' },
        });
        return rows.map(({ assignment, evidences, deliveries, ...row }) => ({
          ...row,
          deliveries: (Array.isArray(deliveries) ? deliveries : []) as unknown as DeliveryReport[],
          evidenceCount: Array.isArray(evidences) ? evidences.length : 0,
          axis: assignment.axis,
          classification: assignment.classification,
        }));
      });
    },

    /** Valor executado das entregas aprovadas, por marcação (mesma regra das telas). */
    async deliveredValues(year: number): Promise<Map<string, number>> {
      return buildVerifiedDeliveryExecutedMap(await source.deliveries(year));
    },

    /** Receitas por ano, do mais recente ao mais antigo, como em `GET /api/revenue`. */
    revenue(): Promise<RevenueDto[]> {
      return once('revenue', async () => {
        const lines = await prisma.revenueMonth.findMany({ orderBy: [{ year: 'desc' }, { month: 'asc' }] });
        const byYear = new Map<number, typeof lines>();
        for (const line of lines) {
          const list = byYear.get(line.year);
          if (list) list.push(line);
          else byYear.set(line.year, [line]);
        }
        const now = currentYearMonth(todayIso);
        return [...byYear].map(([year, records]) => {
          const summary = summarizeRevenue(year, records);
          const lastMonth = summary.months.at(-1) ?? null;
          const collectedAt = Math.max(...records.map((record) => record.collectedAt.getTime()));
          return {
            ...summary,
            collectedAt: new Date(collectedAt).toISOString(),
            partialMonth: year === now.year && lastMonth === now.month ? lastMonth : null,
          };
        });
      });
    },

    payrollMonths() {
      return once('payrollMonths', () =>
        prisma.payrollSnapshot.findMany({
          orderBy: [{ year: 'desc' }, { month: 'desc' }],
          omit: { id: true },
        }),
      );
    },

    payroll(year: number, month: number) {
      return once(`payroll:${year}-${month}`, () =>
        prisma.payrollSnapshot.findUnique({
          where: { year_month: { year, month } },
          include: { groups: true },
        }),
      );
    },

    suppliers(scope?: SupplierScope) {
      return once(`suppliers:${scope?.organization ?? '*'}:${scope?.year ?? '*'}`, () =>
        loadSupplierData(todayIso, scope),
      );
    },

    /**
     * Registros do TCE-AC de todos os anos, já juntados por processo. Os fiscais são
     * designações, não contratações: só entram quando pedidos pelo tipo.
     */
    async procurements(type?: ProcurementType): Promise<ProcurementRecordDto[]> {
      if (type) {
        const pool = isSupplierType(type) ? (await source.suppliers()).allRecords : await source.otherProcurements();
        return pool.filter((record) => record.type === type);
      }
      const [withSuppliers, others] = await Promise.all([source.suppliers(), source.otherProcurements()]);
      return [...withSuppliers.allRecords, ...others.filter((record) => record.type !== 'FISCAL_CONTRATO')];
    },

    otherProcurements() {
      return once('otherProcurements', readOtherProcurements);
    },

    /** Atualizações do QDD de um exercício e as ações marcadas que saíram dele. */
    async importHistory(year: number) {
      const [revisions, removed] = await Promise.all([
        prisma.budgetImportRevision.findMany({
          where: { year },
          orderBy: { createdAt: 'desc' },
          take: 60,
          select: { createdAt: true, referenceMonth: true, periodType: true, source: true, filename: true, actionCount: true, rowCount: true },
        }),
        prisma.budgetAction.findMany({
          where: { year, presentInCurrentQdd: false },
          orderBy: [{ organizationCode: 'asc' }, { unitCode: 'asc' }, { projectActivity: 'asc' }],
          select: {
            organizationCode: true,
            organizationName: true,
            unitName: true,
            application: true,
            projectActivity: true,
            inactiveAt: true,
            assignments: { select: { theme: true } },
          },
        }),
      ]);
      return { revisions, removed };
    },

    /** O que existe em cada base, sem carregar as bases. */
    coverage() {
      return once('coverage', async () => {
        const [{ exercises: list, currentYear }, imports, revenue, payroll, procurement, cycles, notes] =
          await Promise.all([
            exercises(),
            prisma.budgetImport.findMany({
              orderBy: { year: 'desc' },
              select: { year: true, referenceMonth: true, periodType: true, actionCount: true, importedAt: true },
            }),
            prisma.revenueMonth.groupBy({
              by: ['year'],
              _max: { month: true, collectedAt: true },
              orderBy: { year: 'desc' },
            }),
            source.payrollMonths(),
            prisma.procurementRecord.groupBy({
              by: ['year'],
              _max: { collectedAt: true },
              orderBy: { year: 'desc' },
            }),
            prisma.validationCycle.findMany({
              orderBy: [{ year: 'desc' }, { theme: 'asc' }],
              select: { year: true, theme: true, name: true, status: true, openedAt: true, closedAt: true },
            }),
            loadNoteCollections(),
          ]);
        return { exercises: list, currentYear, imports, revenue, payroll, procurement, cycles, notes };
      });
    },
  };
  return source;
}

export type AssistantDataSource = ReturnType<typeof createDataSource>;
