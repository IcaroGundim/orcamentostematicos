import { NextRequest } from 'next/server';
import { forbidden, getAuthUser, ok, unauthorized } from '@/lib/auth-server';
import { CREDITOR_SITUATIONS, CREDITOR_SORTS } from '@/lib/expense-notes';
import { loadCreditors, parseCreditorGroup, parseElement } from '@/lib/expense-notes-store';

/**
 * GET /api/creditors?orgao=&ano=&grupo=FORNECEDORES&elemento=39&sem_entes=1&situacao=novos|parados|sem-pagamento&busca=&ordem=&pagina=&exportar=1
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
      element: parseElement(params.get('elemento')),
      hidePublicBodies: params.get('sem_entes') === '1',
      situation: CREDITOR_SITUATIONS.find((situation) => situation === params.get('situacao')) ?? null,
      search: params.get('busca')?.trim() ?? '',
      sort: CREDITOR_SORTS.find((sort) => sort === params.get('ordem')) ?? 'paid',
      page: Number(params.get('pagina') ?? '1'),
      all: params.get('exportar') === '1',
    }),
  );
}
