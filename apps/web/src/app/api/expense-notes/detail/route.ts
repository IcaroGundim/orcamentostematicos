import { NextRequest } from 'next/server';
import { badRequest, forbidden, getAuthUser, notFound, ok, unauthorized } from '@/lib/auth-server';
import { loadNoteDetail } from '@/lib/expense-notes-store';

/** GET /api/expense-notes/detail?id=2026-3040012570 — um empenho com as liquidações e os pagamentos dele. */
export async function GET(req: NextRequest) {
  const user = await getAuthUser(req);
  if (!user) return unauthorized();
  if (user.role !== 'SEPLAN_ADMIN') return forbidden();

  const id = req.nextUrl.searchParams.get('id')?.trim();
  if (!id) return badRequest('Informe o empenho (id).');
  const detail = await loadNoteDetail(id);
  return detail ? ok(detail) : notFound('Empenho não encontrado.');
}
