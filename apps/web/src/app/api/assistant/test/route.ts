import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { AiProviderError, callAiProvider } from '@/lib/ai-assistant/providers';
import { AI_PROVIDERS, type AssistantToolDefinition } from '@/lib/ai-assistant/types';
import { badRequest, getAuthUser, ok, requireRoles } from '@/lib/auth-server';

export const dynamic = 'force-dynamic';
export const maxDuration = 30;

const testSchema = z.object({
  provider: z.enum(['openai', 'gemini', 'anthropic', 'openrouter']),
  model: z.string().trim().min(1).max(120).optional(),
});

/** Consulta de mentira: há modelo que responde texto e recusa ferramentas, e o chat depende delas. */
const PROBE_TOOL: AssistantToolDefinition = {
  name: 'probe',
  label: 'Teste',
  description: 'Teste de compatibilidade. Não use.',
  parameters: { type: 'object', properties: { value: { type: 'string', description: 'Não usado.' } } },
};

/**
 * POST /api/assistant/test
 *
 * Valida a chave de API e o modelo selecionados junto ao provedor com uma
 * requisição mínima, que inclui uma ferramenta. A chave nunca é salva nem logada.
 */
export async function POST(req: NextRequest) {
  const user = await getAuthUser(req);
  const roleError = requireRoles(user, 'SEPLAN_ADMIN');
  if (roleError) return roleError;

  const apiKey = (req.headers.get('x-ai-api-key') ?? '').trim();
  if (!apiKey) {
    return badRequest('Informe a chave de API antes de testar.');
  }

  let rawBody: unknown;
  try {
    rawBody = await req.json();
  } catch {
    return badRequest('Corpo da requisição inválido.');
  }

  const parsed = testSchema.safeParse(rawBody);
  if (!parsed.success) {
    return badRequest('Parâmetros inválidos para teste de conexão.');
  }

  const { provider } = parsed.data;
  const model = parsed.data.model || AI_PROVIDERS[provider].defaultModel;
  const startedAt = Date.now();

  try {
    await callAiProvider({
      provider,
      model,
      apiKey,
      systemPrompt: 'Responda apenas "OK".',
      messages: [{ role: 'user', content: 'OK' }],
      tools: [PROBE_TOOL],
      timeoutMs: 20_000,
    });

    return ok({
      ok: true,
      provider,
      model,
      latencyMs: Date.now() - startedAt,
    });
  } catch (error) {
    if (error instanceof AiProviderError) {
      return NextResponse.json(
        { message: error.message, error: 'AiProviderError', statusCode: error.status },
        { status: error.status },
      );
    }
    return NextResponse.json(
      {
        message: 'Não foi possível validar a conexão com o provedor.',
        error: 'InternalServerError',
        statusCode: 502,
      },
      { status: 502 },
    );
  }
}
