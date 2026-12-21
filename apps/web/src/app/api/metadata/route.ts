import { NextRequest } from 'next/server';
import { getAuthUser, ok, unauthorized } from '@/lib/auth-server';
import { resolveRequestYear } from '@/lib/exercise-request';
import { prisma } from '@/lib/prisma';
import { loadExercises } from '@/lib/store';
import { THEME_AXES, THEME_CLASSIFICATIONS } from '@/lib/thematic-catalog';

export async function GET(req: NextRequest) {
  const user = await getAuthUser(req);
  if (!user) return unauthorized();

  const exercise = await resolveRequestYear(req, user);
  if (exercise.response) return exercise.response;

  const selectedYear = exercise.year;
  // `vigenteImport` continua sendo o do exercício selecionado: o campo é o mesmo de
  // antes, então nenhum consumidor precisou mudar. Independe da lista de exercícios,
  // por isso as duas consultas seguem juntas.
  const [{ exercises: allExercises, currentYear }, vigenteImport] = await Promise.all([
    loadExercises(),
    selectedYear == null
      ? Promise.resolve(null)
      : prisma.budgetImport.findUnique({ where: { year: selectedYear } }),
  ]);

  // Exercícios apenas comparativos são exclusivos da SEPLAN — as secretarias nem
  // chegam a vê-los no seletor.
  const exercises =
    user.role === 'SEPLAN_ADMIN' ? allExercises : allExercises.filter((e) => !e.comparisonOnly);

  return ok({
    themes: ['OCAD', 'OSG', 'CLIMATICO'],
    axes: THEME_AXES,
    classifications: THEME_CLASSIFICATIONS,
    validationStatuses: ['RASCUNHO', 'ENVIADO', 'DEVOLVIDO', 'APROVADO'],
    exercises: exercises.map((e) => ({
      year: e.year,
      comparisonOnly: e.comparisonOnly,
      isCurrent: e.isCurrent,
    })),
    currentYear,
    year: selectedYear,
    comparisonOnly: exercises.find((e) => e.year === selectedYear)?.comparisonOnly ?? false,
    vigenteImport: vigenteImport ? {
      id: vigenteImport.id,
      filename: vigenteImport.filename,
      year: vigenteImport.year,
      referenceMonth: vigenteImport.referenceMonth,
      periodType: vigenteImport.periodType,
      importedAt: vigenteImport.importedAt.toISOString(),
      rowCount: vigenteImport.rowCount,
      actionCount: vigenteImport.actionCount,
      status: vigenteImport.status,
    } : null,
  });
}
