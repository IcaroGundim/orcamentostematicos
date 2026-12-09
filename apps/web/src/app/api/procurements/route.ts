import { NextRequest } from 'next/server';
import { forbidden, getAuthUser, ok, unauthorized } from '@/lib/auth-server';
import { resolveRequestYear } from '@/lib/exercise-request';
import { prisma } from '@/lib/prisma';
import {
  mergeDuplicateProcurementRows,
  summarizeProcurements,
  type ProcurementRecordDto,
  type ProcurementType,
} from '@/lib/procurement';

/**
 * GET /api/procurements?year=2026
 *
 * Licitações, adesões, dispensas, inexigibilidades, credenciamentos, contratos,
 * designações de fiscalização (sem nome de pessoa física — R9) e equivalentes
 * de contrato do exercício selecionado, coletados do TCE-AC pelo job
 * `scripts/collect-procurements.mjs` e vinculados aos órgãos e unidades do QDD.
 *
 * Restrita à SEPLAN (`SEPLAN_ADMIN`), somente leitura (contrato R10).
 */
export async function GET(req: NextRequest) {
  const user = await getAuthUser(req);
  if (!user) return unauthorized();
  if (user.role !== 'SEPLAN_ADMIN') return forbidden();

  const resolved = await resolveRequestYear(req, user);
  if (resolved.response) return resolved.response;

  const year = resolved.year;
  if (year == null) {
    return ok(
      summarizeProcurements(new Date().getUTCFullYear(), [], new Map(), new Map(), null),
    );
  }

  const [rows, orgs, units] = await Promise.all([
    prisma.procurementRecord.findMany({
      where: { year },
      orderBy: [{ type: 'asc' }, { estimatedValue: 'desc' }, { number: 'asc' }],
    }),
    prisma.exerciseOrganization.findMany({
      where: { year },
      select: { code: true, name: true },
    }),
    prisma.exerciseUnit.findMany({
      where: { year },
      select: { organizationCode: true, code: true, name: true },
    }),
  ]);

  const orgNameByCode = new Map(orgs.map((o) => [o.code, o.name]));
  const unitNameByKey = new Map(units.map((u) => [`${u.organizationCode}/${u.code}`, u.name]));

  let latestCollectedAt: Date | null = null;
  const rawRecords: ProcurementRecordDto[] = rows.map((row) => {
    if (!latestCollectedAt || row.collectedAt > latestCollectedAt) {
      latestCollectedAt = row.collectedAt;
    }
    return {
      id: row.id,
      year: row.year,
      type: row.type as ProcurementType,
      externalId: row.externalId,
      number: row.number,
      processNumber: row.processNumber,
      entityName: row.entityName,
      organizationCode: row.organizationCode,
      unitCode: row.unitCode,
      modality: row.modality,
      object: row.object,
      supplier: row.supplier,
      phase: row.phase,
      status: row.status,
      estimatedValue: row.estimatedValue,
      adjudicatedValue: row.adjudicatedValue,
      startDate: row.startDate,
      endDate: row.endDate,
      detailUrl: row.detailUrl,
    };
  });

  // O TCE-AC repete o processo numa linha por fornecedor (e às vezes a mesma linha
  // várias vezes): sem juntar, as somas contam o mesmo processo N vezes.
  const records = mergeDuplicateProcurementRows(rawRecords);

  return ok(
    summarizeProcurements(
      year,
      records,
      orgNameByCode,
      unitNameByKey,
      latestCollectedAt ? (latestCollectedAt as Date).toISOString() : null,
    ),
  );
}
