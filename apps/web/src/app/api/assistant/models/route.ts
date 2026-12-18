import { NextRequest } from 'next/server';
import { OPENROUTER_FALLBACK_MODELS, type AiModelOption } from '@/lib/ai-assistant/types';
import { getAuthUser, ok, requireRoles } from '@/lib/auth-server';

export const dynamic = 'force-dynamic';

const FAMILY_ORDER: Array<{ prefix: string; group: string }> = [
  { prefix: 'openai/', group: 'OpenAI' },
  { prefix: 'anthropic/', group: 'Anthropic' },
  { prefix: 'google/', group: 'Google' },
  { prefix: 'deepseek/', group: 'DeepSeek' },
  { prefix: 'moonshotai/', group: 'Kimi (MoonshotAI)' },
  { prefix: 'z-ai/', group: 'GLM (Z.ai)' },
  { prefix: 'thinkingmachines/', group: 'Inkling (Thinking Machines)' },
  { prefix: 'meta/', group: 'Muse (Meta)' },
  { prefix: 'minimax/', group: 'MiniMax' },
  { prefix: 'tencent/', group: 'Tencent' },
  { prefix: 'upstage/', group: 'Solar (Upstage)' },
  { prefix: 'qwen/', group: 'Qwen' },
  { prefix: 'mistralai/', group: 'Mistral' },
  { prefix: 'x-ai/', group: 'xAI (Grok)' },
];

function stripVendorPrefix(name: string): string {
  const idx = name.indexOf(': ');
  return idx > 0 && idx < 28 ? name.slice(idx + 2).trim() : name.trim();
}

/**
 * GET /api/assistant/models
 *
 * Sincroniza a lista pública de modelos com suporte a ferramentas (tool calling)
 * do OpenRouter para as principais famílias de provedores. Em caso de falha de rede,
 * devolve o catálogo estático embutido.
 */
export async function GET(req: NextRequest) {
  const user = await getAuthUser(req);
  const roleError = requireRoles(user, 'SEPLAN_ADMIN');
  if (roleError) return roleError;

  try {
    const res = await fetch('https://openrouter.ai/api/v1/models', {
      headers: { Accept: 'application/json' },
      next: { revalidate: 3600 },
    });
    if (!res.ok) {
      return ok({ models: OPENROUTER_FALLBACK_MODELS, source: 'fallback' });
    }

    const payload = (await res.json()) as {
      data?: Array<{
        id?: string;
        name?: string;
        supported_parameters?: string[];
      }>;
    };

    const raw = payload.data ?? [];
    const grouped = new Map<string, AiModelOption[]>();
    for (const fam of FAMILY_ORDER) {
      grouped.set(fam.group, []);
    }

    for (const item of raw) {
      const id = (item.id ?? '').trim();
      if (!id || id.startsWith('~')) continue;
      if (id.endsWith(':batch') || id.endsWith(':tee') || id.endsWith(':extended')) continue;

      const supportsTools = Array.isArray(item.supported_parameters)
        ? item.supported_parameters.includes('tools')
        : false;
      if (!supportsTools) continue;

      const family = FAMILY_ORDER.find((f) => id.toLowerCase().startsWith(f.prefix));
      if (!family) continue;

      const supportsReasoning = Array.isArray(item.supported_parameters)
        ? item.supported_parameters.includes('reasoning')
        : undefined;

      const list = grouped.get(family.group)!;
      list.push({
        id,
        label: stripVendorPrefix(item.name || id),
        group: family.group,
        ...(supportsReasoning !== undefined ? { supportsReasoning } : {}),
      });
    }

    const models: AiModelOption[] = [];
    for (const fam of FAMILY_ORDER) {
      const list = grouped.get(fam.group) ?? [];
      if (list.length > 0) {
        models.push(...list);
      }
    }

    if (models.length === 0) {
      return ok({ models: OPENROUTER_FALLBACK_MODELS, source: 'fallback' });
    }

    return ok({ models, source: 'live' });
  } catch {
    return ok({ models: OPENROUTER_FALLBACK_MODELS, source: 'fallback' });
  }
}
