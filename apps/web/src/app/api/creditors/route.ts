import { NextRequest } from 'next/server';
import { forbidden, getAuthUser, ok, unauthorized } from '@/lib/auth-server';
import { CREDITOR_SORTS } from '@/lib/expense-notes';
import { loadCreditors, parseCreditorGroup } from '@/lib/expense-notes-store';

/**
 * GET /api/creditors?orgao=&ano=&grupo=FORNECEDORES&elemento=39&sem_entes=1&busca=&ordem=&pagina=
 *
 * Credores pelas notas de empenho, liquidação e pagamento. O ano é o do empenho; sem
 * `grupo`, entram todos. Só a SEPLAN, somente leitura (R10).
 */
export async function GET(req: NextRequest) {
  const user = await getAuthUser(req);
  if (!user) return unauthorized();
  if (user.role !== 'SEPLAN_ADMIN') return forbidden();

  const params = req.nextUrl.searchParams;
  return ok(
    await loadCreditors({
      organization: params.get('orgao')?.trim() || null,
      year: Number(params.get('ano')) || null,
      group: parseCreditorGroup(params.get('grupo')),
      element: /^\d{2}$/.exec(params.get('elemento') ?? '')?.[0] ?? null,
      hidePublicBodies: params.get('sem_entes') === '1',
      search: params.get('busca')?.trim() ?? '',
      sort: CREDITOR_SORTS.find((sort) => sort === params.get('ordem')) ?? 'paid',
      page: Number(params.get('pagina') ?? '1'),
    }),
  );
}
