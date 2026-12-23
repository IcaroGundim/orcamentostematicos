import { NextRequest } from 'next/server';
import { badRequest, forbidden, getAuthUser, notFound, ok, unauthorized } from '@/lib/auth-server';
import { loadCreditorDetail } from '@/lib/expense-notes-store';

/** GET /api/creditors/detail?chave=<raiz do CNPJ> — perfil do credor em todos os anos e órgãos. */
export async function GET(req: NextRequest) {
  const user = await getAuthUser(req);
  if (!user) return unauthorized();
  if (user.role !== 'SEPLAN_ADMIN') return forbidden();

  const key = req.nextUrl.searchParams.get('chave')?.trim();
  if (!key) return badRequest('Informe o credor (chave).');
  const detail = await loadCreditorDetail(key);
  return detail ? ok(detail) : notFound('Credor não encontrado.');
}
