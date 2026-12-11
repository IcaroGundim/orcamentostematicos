import { NextRequest } from 'next/server';
import { badRequest, forbidden, getAuthUser, notFound, ok, unauthorized } from '@/lib/auth-server';
import { procurementSuppliersOf, todayInRioBranco } from '@/lib/procurement';
import { loadSupplierData } from '@/lib/procurement-store';
import { supplierKey, supplierProfile, supplierRecords, type SupplierDetailDto } from '@/lib/procurement-suppliers';

/**
 * GET /api/suppliers/detail?chave=<nome normalizado>
 *
 * Perfil e registros de um fornecedor em **todos** os anos e órgãos (o recorte da
 * aba não se aplica: o perfil mostra a relação inteira do fornecedor com o Estado).
 * Restrita à SEPLAN (`SEPLAN_ADMIN`), somente leitura (contrato R10).
 */
export async function GET(req: NextRequest) {
  const user = await getAuthUser(req);
  if (!user) return unauthorized();
  if (user.role !== 'SEPLAN_ADMIN') return forbidden();

  const key = req.nextUrl.searchParams.get('chave')?.trim();
  if (!key) return badRequest('Informe o fornecedor (chave).');

  const data = await loadSupplierData(todayInRioBranco());
  const supplier = data.suppliers.find((s) => s.key === key);
  if (!supplier) return notFound('Fornecedor não encontrado.');

  const records = supplierRecords(data.allRecords, key);
  const organizationNames: Record<string, string> = {};
  for (const rec of records) {
    const name = rec.organizationCode ? data.orgNameByCode.get(rec.organizationCode) : undefined;
    if (rec.organizationCode && name) organizationNames[rec.organizationCode] = name;
  }

  const body: SupplierDetailDto = {
    supplier,
    profile: supplierProfile(records),
    organizationNames,
    records: records.map((rec) => ({
      ...rec,
      organizationName: rec.organizationCode ? (data.orgNameByCode.get(rec.organizationCode) ?? null) : null,
      supplierShare:
        rec.estimatedValue /
        Math.max(1, new Set(procurementSuppliersOf(rec).map(supplierKey).filter(Boolean)).size),
    })),
  };
  return ok(body);
}
