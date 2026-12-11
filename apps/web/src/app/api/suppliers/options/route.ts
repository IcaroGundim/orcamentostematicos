import { NextRequest } from 'next/server';
import { forbidden, getAuthUser, ok, unauthorized } from '@/lib/auth-server';
import { todayInRioBranco } from '@/lib/procurement';
import { loadSupplierData } from '@/lib/procurement-store';
import { querySuppliers } from '@/lib/procurement-suppliers';

export async function GET(req: NextRequest) {
  const user = await getAuthUser(req);
  if (!user) return unauthorized();
  if (user.role !== 'SEPLAN_ADMIN') return forbidden();

  const search = req.nextUrl.searchParams.get('busca')?.trim();
  if (!search) return ok([]);

  const { suppliers } = await loadSupplierData(todayInRioBranco());
  const { rows } = querySuppliers(suppliers, {
    search,
    sort: 'contractValue',
    onlyWithContracts: false,
    page: 1,
    pageSize: 20,
  });

  return ok(rows.map(({ key, name }) => ({ value: key, label: name })));
}
