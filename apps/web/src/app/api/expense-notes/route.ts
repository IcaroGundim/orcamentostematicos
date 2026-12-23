import { NextRequest } from 'next/server';
import { forbidden, getAuthUser, ok, unauthorized } from '@/lib/auth-server';
import { NOTE_SORTS, NOTE_STAGES } from '@/lib/expense-notes';
import { loadNotes, parseCreditorGroup, parseElement } from '@/lib/expense-notes-store';

/**
 * GET /api/expense-notes?estagio=empenho|liquidacao|pagamento&ano=&mes=&orgao=&grupo=&credor=&ano_empenho=&elemento=&busca=&ordem=data|valor&pagina=
 *
 * Notas de um estágio, com totais, meses e órgãos do recorte. O ano é o da nota do estágio.
 * `exportar=1` devolve o recorte inteiro, até o teto. Só a SEPLAN, somente leitura (R10).
 */
export async function GET(req: NextRequest) {
  const user = await getAuthUser(req);
  if (!user) return unauthorized();
  if (user.role !== 'SEPLAN_ADMIN') return forbidden();

  const params = req.nextUrl.searchParams;
  const month = Number(params.get('mes'));
  return ok(
    await loadNotes({
      stage: NOTE_STAGES.find((stage) => stage === params.get('estagio')) ?? 'empenho',
      year: Number(params.get('ano')) || null,
      commitmentYear: Number(params.get('ano_empenho')) || null,
      month: Number.isInteger(month) && month >= 1 && month <= 12 ? month : null,
      organization: params.get('orgao')?.trim() || null,
      group: parseCreditorGroup(params.get('grupo')),
      creditor: params.get('credor')?.trim() || null,
      element: parseElement(params.get('elemento')),
      search: params.get('busca')?.trim() ?? '',
      sort: NOTE_SORTS.find((sort) => sort === params.get('ordem')) ?? 'data',
      page: Number(params.get('pagina') ?? '1'),
      all: params.get('exportar') === '1',
    }),
  );
}
