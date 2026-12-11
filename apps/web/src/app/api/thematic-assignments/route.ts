import { NextRequest } from 'next/server';
import { getAuthUser, ok, unauthorized, forbidden, requireRoles, badRequest } from '@/lib/auth-server';
import { resolveWeightingFactor } from '@/lib/classification-rules';
import { prisma } from '@/lib/prisma';
import { CURATION_ROLES } from '@/lib/roles';
import {
  mapAssignment,
  getCurrentYear,
  getOrCreateImplicitCycle,
  getVigenteImportId,
  isComparisonOnlyYear,
  scopeWhere,
  userControlsUnit,
} from '@/lib/store';
import { resolveRequestYear } from '@/lib/exercise-request';
import { logUserActivity } from '@/lib/user-activity';

export async function GET(req: NextRequest) {
  const user = await getAuthUser(req);
  if (!user) return unauthorized();
  const denied = requireRoles(user, ...CURATION_ROLES);
  if (denied) return denied;

  const exercise = await resolveRequestYear(req, user);
  if (exercise.response) return exercise.response;
  const year = exercise.year;

  const actionScope = await scopeWhere(user, year);
  // Mesmo a SEPLAN passa a receber apenas o exercício selecionado: antes o `where`
  // ficava `undefined` e devolvia as marcações de todos os anos de uma vez.
  const yearScope = year == null ? {} : { year };
  const rows = await prisma.thematicAssignment.findMany({
    where: {
      action: user.role === 'SEPLAN_ADMIN'
        ? { ...yearScope, presentInCurrentQdd: true }
        : { ...actionScope, ...yearScope, presentInCurrentQdd: true },
    },
    orderBy: { createdAt: 'asc' },
  });
  return ok(rows.map(mapAssignment));
}

export async function POST(req: NextRequest) {
  const user = await getAuthUser(req);
  if (!user) return unauthorized();
  if (user.role !== 'SEPLAN_ADMIN' && user.role !== 'SECRETARIA_REPRESENTANTE') return forbidden();

  const body = await req.json().catch(() => null);
  if (!body?.actionId || !body?.theme || !body?.axis || !body?.classification) {
    return badRequest('actionId, theme, axis e classification são obrigatórios.');
  }

  const action = await prisma.budgetAction.findUnique({
    where: { id: body.actionId },
    select: {
      organizationCode: true,
      unitCode: true,
      year: true,
      importId: true,
      presentInCurrentQdd: true,
    },
  });
  if (!action) return badRequest('Ação orçamentária não encontrada.');
  if (!action.presentInCurrentQdd) return badRequest('A ação não está presente no QDD atual.');

  // As consultas abaixo são independentes entre si; rodam juntas e os resultados são
  // avaliados na mesma ordem de antes, então cada recusa continua sendo a mesma.
  const isSecretaria = user.role === 'SECRETARIA_REPRESENTANTE';
  const [vigenteImportId, comparisonOnly, currentYear, controlsUnit, existing] = await Promise.all([
    getVigenteImportId(action.year),
    isComparisonOnlyYear(action.year),
    isSecretaria ? getCurrentYear() : Promise.resolve(null),
    isSecretaria
      ? userControlsUnit(user, action.organizationCode, action.unitCode, action.year)
      : Promise.resolve(true),
    prisma.thematicAssignment.findFirst({
      where: {
        actionId: body.actionId,
        theme: body.theme,
      },
    }),
  ]);

  // A ação precisa pertencer ao QDD vigente do seu exercício. Sem esta amarração,
  // um id de ação de importação histórica seria aceito e a marcação nasceria presa
  // a dados aposentados.
  if (!vigenteImportId || action.importId !== vigenteImportId) {
    return badRequest('Esta ação não pertence ao QDD vigente do exercício.');
  }

  if (isSecretaria) {
    // Secretaria só atua no exercício corrente: exercícios comparativos são
    // exclusivos da SEPLAN e não têm entregas a preencher.
    if (comparisonOnly || action.year !== currentYear) return forbidden();
    if (!controlsUnit) return forbidden();
  }

  if (existing) {
    return badRequest('Esta ação já foi classificada para este orçamento temático.');
  }

  // Ciclo implícito do par tema/exercício — substitui a antiga "liberação" manual.
  // Exercício apenas comparativo não gera ciclo nem entrega: ele recebe execução e
  // marcações temáticas e para por aí.
  const cycle = comparisonOnly ? null : await getOrCreateImplicitCycle(body.theme, action.year);

  const row = await prisma.$transaction(async (tx) => {
    const assignment = await tx.thematicAssignment.create({
      data: {
        actionId: body.actionId,
        theme: body.theme,
        axis: body.axis,
        classification: body.classification,
        weightingFactor: resolveWeightingFactor(
          body.theme,
          body.classification,
          body.weightingFactor ?? null,
        ),
        justification: body.justification ?? null,
        status: body.status ?? 'PRONTO_PARA_VALIDACAO',
        createdBy: user.id,
      },
    });

    // A validação é gerada automaticamente: a secretaria já a vê na aba
    // Validações sem depender de a SEPLAN abrir um ciclo.
    if (cycle) {
      await tx.actionValidation.create({
        data: {
          cycleId: cycle.id,
          actionId: body.actionId,
          assignmentId: assignment.id,
          organizationCode: action.organizationCode,
          unitCode: action.unitCode,
          theme: body.theme,
          status: 'RASCUNHO',
          deliveries: [],
          evidences: [],
        },
      });
    }

    return assignment;
    // Mesma razão do login: o padrão de 2s do `maxWait` não cobre o despertar do
    // compute suspenso do Neon, e classificar uma ação falharia com P2028.
  }, { maxWait: 10000, timeout: 15000 });

  await logUserActivity({
    userId: user.id,
    action: 'ASSIGNMENT_CREATE',
    entityType: 'ThematicAssignment',
    entityId: row.id,
    organizationCode: action.organizationCode,
    unitCode: action.unitCode,
    metadata: { theme: row.theme, classification: row.classification },
  });

  return ok(mapAssignment(row));
}
