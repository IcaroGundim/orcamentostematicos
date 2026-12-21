import { NextRequest } from 'next/server';
import { loadModelCatalog } from '@/lib/ai-assistant/model-catalog';
import { agentModels } from '@/lib/ai-agents/accounts';
import { AI_PROVIDERS, isAgent, type AiProviderId, type ModelCatalogDto } from '@/lib/ai-assistant/types';
import { badRequest, getAuthUser, ok, requireRoles } from '@/lib/auth-server';

export const dynamic = 'force-dynamic';

/**
 * GET /api/assistant/models?provider=openrouter[&fresh=1]
 *
 * Modelos que o provedor oferece agora. O catálogo do OpenRouter é público; os demais
 * dependem da chave do usuário (cabeçalho `x-ai-api-key`), que não é gravada nem logada.
 * Nos agentes, a lista é a do plano da própria pessoa.
 * Sem chave ou sem resposta do provedor, devolve a lista de reserva com `live: false`.
 */
export async function GET(req: NextRequest) {
  const user = await getAuthUser(req);
  const roleError = requireRoles(user, 'SEPLAN_ADMIN');
  if (roleError) return roleError;

  const asked = req.nextUrl.searchParams.get('provider') ?? 'openrouter';
  if (!Object.hasOwn(AI_PROVIDERS, asked)) return badRequest('Provedor inválido.');
  const provider = asked as AiProviderId;
  const fresh = req.nextUrl.searchParams.get('fresh') === '1';

  if (isAgent(provider)) {
    const live = await agentModels(user!.id, provider, fresh).catch(() => null);
    const models = live ?? AI_PROVIDERS[provider].models;
    return ok({
      models,
      ids: models.map((model) => model.id),
      live: live !== null,
      checkedAt: live && new Date().toISOString(),
    } satisfies ModelCatalogDto);
  }

  const catalog: ModelCatalogDto = await loadModelCatalog(
    provider,
    (req.headers.get('x-ai-api-key') ?? '').trim(),
    { fresh },
  );
  return ok(catalog);
}
