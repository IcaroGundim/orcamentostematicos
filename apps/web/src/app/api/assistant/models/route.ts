import { NextRequest } from 'next/server';
import { loadModelCatalog } from '@/lib/ai-assistant/model-catalog';
import { AI_PROVIDERS, type AiProviderId, type ModelCatalogDto } from '@/lib/ai-assistant/types';
import { badRequest, getAuthUser, ok, requireRoles } from '@/lib/auth-server';

export const dynamic = 'force-dynamic';

/**
 * GET /api/assistant/models?provider=openrouter[&fresh=1]
 *
 * Modelos que o provedor oferece agora. O catálogo do OpenRouter é público; os demais
 * dependem da chave do usuário (cabeçalho `x-ai-api-key`), que não é gravada nem logada.
 * Sem chave ou sem resposta do provedor, devolve a lista de reserva com `live: false`.
 */
export async function GET(req: NextRequest) {
  const user = await getAuthUser(req);
  const roleError = requireRoles(user, 'SEPLAN_ADMIN');
  if (roleError) return roleError;

  const provider = req.nextUrl.searchParams.get('provider') ?? 'openrouter';
  if (!Object.hasOwn(AI_PROVIDERS, provider)) return badRequest('Provedor inválido.');

  const catalog: ModelCatalogDto = await loadModelCatalog(
    provider as AiProviderId,
    (req.headers.get('x-ai-api-key') ?? '').trim(),
    { fresh: req.nextUrl.searchParams.get('fresh') === '1' },
  );
  return ok(catalog);
}
