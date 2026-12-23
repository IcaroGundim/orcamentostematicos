import 'server-only';
import { prisma } from '@/lib/prisma';
import { ADJUDICATION_OUTLIER_FACTOR } from '@/lib/procurement';
import {
  SCALE_ERROR_FACTOR,
  findScaleCorrections,
  type ProcurementCorrections,
  type ScaleErrorEvidence,
} from '@/lib/procurement-corrections';

type Pair = Omit<ScaleErrorEvidence, 'noteYear' | 'noteNumber' | 'noteCommitted' | 'noteCreditor'> & { organizationCode: string };

/**
 * Correções de valor vigentes, relidas a cada consulta porque o empenho e o portal mudam em
 * coletas diferentes. São duas consultas, e não uma: numa só, o planejador do Postgres lê a
 * tabela inteira de empenhos (~580 mil linhas); a segunda, à parte, usa o índice.
 */
export async function loadProcurementCorrections(): Promise<ProcurementCorrections> {
  const pairs = await prisma.$queryRaw<Pair[]>`
    WITH suspect AS MATERIALIZED (
      SELECT year, "externalId", "organizationCode", "estimatedValue", "adjudicatedValue"
      FROM "ProcurementRecord"
      WHERE type = 'LICITACAO' AND "externalId" IS NOT NULL AND "estimatedValue" > 0
        AND "adjudicatedValue" > "estimatedValue" * ${ADJUDICATION_OUTLIER_FACTOR}::float8
    )
    SELECT l.year AS "biddingYear", l."externalId" AS "biddingId",
           l."estimatedValue" AS "biddingEstimated", l."adjudicatedValue" AS "biddingAdjudicated",
           c.year AS "contractYear", c."externalId" AS "contractId",
           c."estimatedValue" AS "contractValue", c.supplier AS "contractSupplier", c."organizationCode"
    FROM suspect l
    JOIN "ProcurementRecord" c
      ON c.type = 'CONTRATO' AND c."externalId" IS NOT NULL AND c.year BETWEEN l.year AND l.year + 1
     AND c."organizationCode" = l."organizationCode"
     AND abs(c."estimatedValue" - l."adjudicatedValue") < 0.005`;
  if (pairs.length === 0) return new Map();

  const evidence = await Promise.all(
    pairs.map(async ({ organizationCode, ...pair }) => {
      const value = pair.contractValue / SCALE_ERROR_FACTOR;
      const notes = await prisma.expenseNote.findMany({
        where: {
          organizationCode,
          year: { in: [pair.contractYear, pair.contractYear + 1] },
          committed: { gt: value - 0.005, lt: value + 0.005 },
        },
        select: { year: true, number: true, committed: true, creditorName: true },
        orderBy: [{ year: 'desc' }, { number: 'desc' }],
      });
      return notes.map((note) => ({
        ...pair,
        noteYear: note.year,
        noteNumber: note.number,
        noteCommitted: note.committed,
        noteCreditor: note.creditorName,
      }));
    }),
  );
  return findScaleCorrections(evidence.flat());
}
