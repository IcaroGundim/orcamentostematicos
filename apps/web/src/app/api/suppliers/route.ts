import { NextRequest } from 'next/server';
import { forbidden, getAuthUser, ok, unauthorized } from '@/lib/auth-server';
import { todayInRioBranco } from '@/lib/procurement';
import { loadSupplierData } from '@/lib/procurement-store';
import {
  SUPPLIER_SORTS,
  SUPPLIER_UNMATCHED_ORG,
  filterSupplierScope,
  querySuppliers,
  supplierConcentration,
  supplierContractsByYear,
  supplierExpirySchedule,
  supplierOrganizations,
  supplierTotals,
  type SupplierListDto,
  type SupplierScope,
  type SupplierSort,
} from '@/lib/procurement-suppliers';

const PAGE_SIZE = 50;

/**
 * GET /api/suppliers?orgao=&ano=&busca=&ordem=&pagina=&com_contrato=1&vigentes=0
 *
 * Fornecedores de **todos os anos** coletados do TCE-AC (não segue o exercício do
 * painel), com recorte opcional por órgão (`orgao`, código do QDD ou
 * `__SEM_VINCULO__`) e por ano do registro (`ano`). Devolve uma página da tabela,
 * os totais e o panorama do recorte (órgãos, série por ano, vencimentos, maiores).
 * Agregado no servidor e paginado, porque os registros de todos os anos passam de
 * 30 MB (contrato, R2).
 *
 * Restrita à SEPLAN (`SEPLAN_ADMIN`), somente leitura (contrato R10).
 */
export async function GET(req: NextRequest) {
  const user = await getAuthUser(req);
  if (!user) return unauthorized();
  if (user.role !== 'SEPLAN_ADMIN') return forbidden();

  const params = req.nextUrl.searchParams;
  const sortParam = params.get('ordem') as SupplierSort | null;
  const sort: SupplierSort = sortParam && SUPPLIER_SORTS.includes(sortParam) ? sortParam : 'contractValue';
  const todayIso = todayInRioBranco();

  // Ano e órgão inválidos caem em "todos" em vez de devolver vazio.
  const base = await loadSupplierData(todayIso);
  const yearParam = Number(params.get('ano'));
  const year = base.years.includes(yearParam) ? yearParam : null;
  const orgParam = params.get('orgao')?.trim() || null;
  const yearRecords = filterSupplierScope(base.allRecords, { organization: null, year });
  const organizations = supplierOrganizations(yearRecords);
  // Vale qualquer órgão com registro em algum ano e tipo: um órgão sem contrato no
  // ano escolhido (ou só com inexigibilidades) continua recortado e mostra vazio,
  // em vez de cair em silêncio no Estado inteiro com o filtro ainda na tela.
  const organization =
    orgParam &&
    (orgParam === SUPPLIER_UNMATCHED_ORG || base.allRecords.some((r) => r.organizationCode === orgParam))
      ? orgParam
      : null;
  const scope: SupplierScope = { organization, year };

  const data = await loadSupplierData(todayIso, scope);
  const result = querySuppliers(
    data.suppliers,
    {
      search: params.get('busca') ?? '',
      sort,
      onlyWithContracts: params.get('com_contrato') !== '0',
      onlyActive: params.get('vigentes') === '1',
      page: Number(params.get('pagina') ?? '1'),
      pageSize: PAGE_SIZE,
    },
    data.records,
    todayIso,
  );

  const topSuppliers = [...data.suppliers]
    .filter((s) => s.contractValue > 0)
    .sort((a, b) => b.contractValue - a.contractValue)
    .slice(0, 10);

  // Nomes só dos órgãos que a resposta cita.
  const cited = new Set<string>();
  if (organization && organization !== SUPPLIER_UNMATCHED_ORG) cited.add(organization);
  for (const o of organizations) if (o.code) cited.add(o.code);
  for (const s of [...result.rows, ...topSuppliers]) if (s.topOrganizationCode) cited.add(s.topOrganizationCode);
  const organizationNames: Record<string, string> = {};
  for (const code of cited) {
    const name = data.orgNameByCode.get(code);
    if (name) organizationNames[code] = name;
  }

  const body: SupplierListDto = {
    collectedAt: data.collectedAt,
    years: data.years,
    scope,
    organizationNames,
    totals: result.totals,
    overall: supplierTotals(data.suppliers, data.records, todayIso),
    overview: {
      organizations,
      byYear: supplierContractsByYear(filterSupplierScope(base.allRecords, { organization, year: null })),
      expiry: supplierExpirySchedule(data.records, todayIso),
      topSuppliers,
      concentration: supplierConcentration(data.suppliers),
    },
    rows: result.rows,
    matched: result.matched,
    page: result.page,
    pageSize: PAGE_SIZE,
    pageCount: result.pageCount,
  };
  return ok(body);
}
