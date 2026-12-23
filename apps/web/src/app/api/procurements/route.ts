import { NextRequest } from 'next/server';
import { forbidden, getAuthUser, ok, unauthorized } from '@/lib/auth-server';
import { prisma } from '@/lib/prisma';
import {
  encodeProcurementRecords,
  mergeDuplicateProcurementRows,
  nearestCatalogYear,
  parseProcurementDate,
  summarizeProcurements,
  todayInRioBranco,
  type ProcurementDto,
  type ProcurementRecordDto,
  type ProcurementType,
  type ProcurementWireDto,
} from '@/lib/procurement';
import { applyCorrections } from '@/lib/procurement-corrections';
import { loadProcurementCorrections } from '@/lib/procurement-corrections-store';

type ProcurementRow = Awaited<ReturnType<typeof prisma.procurementRecord.findMany>>[number];

function toDto(row: ProcurementRow): ProcurementRecordDto {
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
}

/** Resposta compacta (colunas + linhas): um ano inteiro em JSON comum chega a 5,7 MB. */
function wire(dto: ProcurementDto): ProcurementWireDto {
  return {
    ...dto,
    records: encodeProcurementRecords(dto.records),
    activeContractsOtherYears: encodeProcurementRecords(dto.activeContractsOtherYears ?? []),
  };
}

/**
 * GET /api/procurements?ano=2026
 *
 * Licitações, adesões, dispensas, inexigibilidades, credenciamentos, contratos,
 * designações de fiscalização (sem nome de pessoa física — R9) e equivalentes
 * de contrato de **um ano do portal**, coletados do TCE-AC pelo job
 * `scripts/collect-procurements.mjs` e vinculados aos órgãos e unidades do QDD.
 *
 * Não segue o exercício do painel (desde 2026-12-11): a aba tem seletor de ano
 * próprio, com todos os anos coletados — inclusive os que não têm QDD. Sem `ano`,
 * ou com um ano não coletado, vale o ano corrente, se coletado; senão o mais
 * recente. Os nomes de órgão e unidade vêm do catálogo do próprio ano ou, sem ele,
 * do ano mais próximo (`nearestCatalogYear`) — o mesmo usado no vínculo da coleta.
 *
 * Traz também os contratos **de outros anos** ainda vigentes hoje
 * (`activeContractsOtherYears`), para o alerta de vencimento: um contrato de 2024
 * que termina mês que vem precisa aparecer em 2026.
 *
 * A resposta vai compacta (`ProcurementWireDto`, colunas + linhas); a página
 * decodifica com `decodeProcurementDto`.
 *
 * Restrita à SEPLAN (`SEPLAN_ADMIN`), somente leitura (contrato R10).
 */
export async function GET(req: NextRequest) {
  const user = await getAuthUser(req);
  if (!user) return unauthorized();
  if (user.role !== 'SEPLAN_ADMIN') return forbidden();

  const [yearRows, catalogRows] = await Promise.all([
    prisma.procurementRecord.findMany({ distinct: ['year'], select: { year: true }, orderBy: { year: 'desc' } }),
    prisma.exerciseOrganization.findMany({ distinct: ['year'], select: { year: true } }),
  ]);
  const availableYears = yearRows.map((r) => r.year);
  // Ano corrente em Rio Branco: em UTC, a noite de 31/12 já seria o ano seguinte.
  const todayIso = todayInRioBranco();
  const currentYear = Number(todayIso.slice(0, 4));

  const requested = Number(req.nextUrl.searchParams.get('ano'));
  const year = availableYears.includes(requested)
    ? requested
    : availableYears.includes(currentYear)
      ? currentYear
      : (availableYears[0] ?? null);

  if (year == null) {
    return ok(
      wire({
        ...summarizeProcurements(currentYear, [], new Map(), new Map(), null),
        availableYears,
        catalogYear: null,
        activeContractsOtherYears: [],
      }),
    );
  }

  const catalogYear = nearestCatalogYear(
    year,
    catalogRows.map((r) => r.year),
  );

  const [rows, otherContracts, orgs, units, corrections] = await Promise.all([
    prisma.procurementRecord.findMany({
      where: { year },
      orderBy: [{ type: 'asc' }, { estimatedValue: 'desc' }, { number: 'asc' }],
    }),
    // Pré-filtro no banco: fim da vigência (texto "dd/mm/aaaa" ou "aaaa-mm-dd") no ano
    // corrente ou depois. O corte exato, contra hoje, vem abaixo.
    prisma.procurementRecord.findMany({
      where: {
        type: 'CONTRATO',
        year: { not: year },
        OR: Array.from({ length: 41 }, (_, i) => currentYear + i).flatMap((y) => [
          { endDate: { contains: `/${y}` } },
          { endDate: { startsWith: `${y}-` } },
        ]),
      },
      orderBy: [{ year: 'desc' }, { number: 'asc' }],
    }),
    catalogYear == null
      ? Promise.resolve([])
      : prisma.exerciseOrganization.findMany({
          where: { year: catalogYear },
          select: { code: true, name: true },
        }),
    catalogYear == null
      ? Promise.resolve([])
      : prisma.exerciseUnit.findMany({
          where: { year: catalogYear },
          select: { organizationCode: true, code: true, name: true },
        }),
    loadProcurementCorrections(),
  ]);

  const orgNameByCode = new Map(orgs.map((o) => [o.code, o.name]));
  const unitNameByKey = new Map(units.map((u) => [`${u.organizationCode}/${u.code}`, u.name]));

  let latestCollectedAt: Date | null = null;
  const rawRecords: ProcurementRecordDto[] = rows.map((row) => {
    if (!latestCollectedAt || row.collectedAt > latestCollectedAt) {
      latestCollectedAt = row.collectedAt;
    }
    return toDto(row);
  });

  // Vigentes hoje, de qualquer outro ano (o ano escolhido já vem inteiro acima).
  const activeContractsOtherYears = applyCorrections(
    mergeDuplicateProcurementRows(otherContracts.map(toDto)),
    corrections,
  ).filter((rec) => {
    const end = parseProcurementDate(rec.endDate);
    return end != null && end >= todayIso;
  });

  // O TCE-AC repete o processo numa linha por fornecedor (e às vezes a mesma linha
  // várias vezes): sem juntar, as somas contam o mesmo processo N vezes.
  // E alguns valores mil vezes maiores, corrigidos quando o empenho comprova o erro.
  const records = applyCorrections(mergeDuplicateProcurementRows(rawRecords), corrections);

  return ok(
    wire({
      ...summarizeProcurements(
        year,
        records,
        orgNameByCode,
        unitNameByKey,
        latestCollectedAt ? (latestCollectedAt as Date).toISOString() : null,
      ),
      availableYears,
      catalogYear,
      activeContractsOtherYears,
    }),
  );
}
