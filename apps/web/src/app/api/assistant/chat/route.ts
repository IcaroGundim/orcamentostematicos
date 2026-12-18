import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import {
  BUDGET_ASSISTANT_TOOLS,
  buildBudgetSystemPrompt,
  createBudgetToolExecutor,
} from '@/lib/ai-assistant/budget-tools';
import { runAssistantHarness } from '@/lib/ai-assistant/harness';
import { AiProviderError } from '@/lib/ai-assistant/providers';
import { AI_PROVIDERS, type AssistantChatResponse } from '@/lib/ai-assistant/types';
import { badRequest, getAuthUser, ok, requireRoles } from '@/lib/auth-server';
import { getCurrentYear } from '@/lib/store';

export const dynamic = 'force-dynamic';
export const maxDuration = 60;

const chatMessageSchema = z.object({
  role: z.enum(['user', 'assistant']),
  content: z.string().trim().min(1).max(8000),
});

const chatRequestSchema = z.object({
  provider: z.enum(['openai', 'gemini', 'anthropic', 'openrouter']),
  model: z.string().trim().min(1).max(120).optional(),
  effort: z.enum(['auto', 'low', 'medium', 'high', 'xhigh', 'max']).optional(),
  year: z.number().int().min(2000).max(2100).nullable().optional(),
  customInstructions: z.string().trim().max(600).optional(),
  messages: z.array(chatMessageSchema).min(1).max(30),
});

/**
 * POST /api/assistant/chat
 *
 * Harness de chatbot sobre os dados do sistema de orçamento público.
 * - Restrito a `SEPLAN_ADMIN`.
 * - BYOK (Bring Your Own Key): só executa quando o usuário envia sua própria
 *   chave de API no cabeçalho `x-ai-api-key`. A chave nunca é salva nem logada.
 */
export async function POST(req: NextRequest) {
  const user = await getAuthUser(req);
  const roleError = requireRoles(user, 'SEPLAN_ADMIN');
  if (roleError) return roleError;

  const apiKey = (req.headers.get('x-ai-api-key') ?? '').trim();
  if (!apiKey) {
    return badRequest(
      'Assistente desabilitado: informe sua chave de API de inteligência artificial nas configurações para habilitar o chat.',
    );
  }

  let rawBody: unknown;
  try {
    rawBody = await req.json();
  } catch {
    return badRequest('Corpo da requisição inválido.');
  }

  const parsed = chatRequestSchema.safeParse(rawBody);
  if (!parsed.success) {
    return badRequest('Parâmetros inválidos para o assistente de orçamento.');
  }

  const { provider, messages, customInstructions, effort } = parsed.data;
  const model = parsed.data.model || AI_PROVIDERS[provider].defaultModel;
  const defaultYear = parsed.data.year ?? (await getCurrentYear());

  try {
    const result = await runAssistantHarness({
      provider,
      model,
      apiKey,
      systemPrompt: buildBudgetSystemPrompt(defaultYear, customInstructions),
      messages,
      effort,
      tools: BUDGET_ASSISTANT_TOOLS,
      executeTool: createBudgetToolExecutor({ user: user!, defaultYear }),
    });

    const payload: AssistantChatResponse = {
      reply: result.reply,
      toolTrace: result.toolTrace,
      usage: result.usage,
      provider,
      model,
      year: defaultYear,
      effort: effort ?? 'auto',
    };
    return ok(payload);
  } catch (error) {
    if (error instanceof AiProviderError) {
      return NextResponse.json(
        { message: error.message, error: 'AiProviderError', statusCode: error.status },
        { status: error.status },
      );
    }
    console.error('[assistant/chat] Erro inesperado ao executar harness:', error instanceof Error ? error.message : 'erro');
    return NextResponse.json(
      {
        message: 'Não foi possível concluir a consulta ao assistente. Tente novamente.',
        error: 'InternalServerError',
        statusCode: 500,
      },
      { status: 500 },
    );
  }
}
