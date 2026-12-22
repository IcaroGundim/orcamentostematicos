import { NextRequest } from 'next/server';
import { z } from 'zod';
import { agentModels } from '@/lib/ai-agents/accounts';
import { runAgent } from '@/lib/ai-agents/run';
import {
  BUDGET_ASSISTANT_TOOLS,
  buildBudgetSystemPrompt,
  createBudgetToolExecutor,
} from '@/lib/ai-assistant/budget-tools';
import { createChartBook } from '@/lib/ai-assistant/chart-book';
import { eventStreamResponse } from '@/lib/ai-assistant/event-stream';
import { createReportBook, parseReport } from '@/lib/ai-assistant/report-spec';
import { chatImageSchema, MAX_SENT_IMAGES } from '@/lib/ai-assistant/images';
import { runAssistantHarness } from '@/lib/ai-assistant/harness';
import { answerWithoutLatex } from '@/lib/ai-assistant/latex-retry';
import { loadModelCatalog } from '@/lib/ai-assistant/model-catalog';
import { isListed, replacementsFor } from '@/lib/ai-assistant/model-fallback';
import { AiProviderError } from '@/lib/ai-assistant/providers';
import { AI_AGENT_IDS, AI_PROVIDERS, isAgent, type AssistantChatResponse, type AssistantStreamEvent } from '@/lib/ai-assistant/types';
import { tryReport } from '@/lib/ai-report/report';
import { badRequest, getAuthUser, requireRoles } from '@/lib/auth-server';
import { todayInRioBranco } from '@/lib/procurement';
import { getCurrentYear } from '@/lib/store';

export const dynamic = 'force-dynamic';
/** Acima do tempo total do harness (`DEFAULT_TIME_BUDGET_MS`), para ele concluir sozinho. */
export const maxDuration = 300;

// A resposta do assistente volta no histórico e pode ser bem maior que uma pergunta:
// com o mesmo teto, uma tabela longa fazia a pergunta seguinte ser recusada.
const chatMessageSchema = z.discriminatedUnion('role', [
  z.object({ role: z.literal('user'), content: z.string().trim().min(1).max(8000), images: z.array(chatImageSchema).min(1).max(MAX_SENT_IMAGES).optional() }),
  z.object({ role: z.literal('assistant'), content: z.string().trim().min(1).max(60_000) }),
]);

const chatRequestSchema = z.object({
  provider: z.enum(['openai', 'gemini', 'anthropic', 'openrouter', ...AI_AGENT_IDS]),
  model: z.string().trim().min(1).max(120).optional(),
  effort: z.enum(['auto', 'low', 'medium', 'high', 'xhigh', 'max']).optional(),
  year: z.number().int().min(2000).max(2100).nullable().optional(),
  customInstructions: z.string().trim().max(600).optional(),
  messages: z
    .array(chatMessageSchema)
    .min(1)
    .max(30)
    .refine((all) => all.reduce((total, item) => total + ((item.role === 'user' && item.images?.length) || 0), 0) <= MAX_SENT_IMAGES),
  /** O relatório aberto na conversa: as mudanças pedidas valem sobre ele. */
  report: z.unknown().optional(),
});

/**
 * POST /api/assistant/chat
 *
 * Harness de chatbot sobre os dados do sistema de orçamento público.
 * - Restrito a `SEPLAN_ADMIN`.
 * - BYOK (Bring Your Own Key): só executa quando o usuário envia sua própria
 *   chave de API no cabeçalho `x-ai-api-key`. A chave nunca é salva nem logada.
 * - Ou pela assinatura da própria pessoa, conectada em `/api/assistant/agents`.
 * - Responde em etapas, uma linha JSON por acontecimento (`AssistantStreamEvent`), para a
 *   tela mostrar o que está sendo feito. A última linha é `done` ou `error`.
 */
export async function POST(req: NextRequest) {
  const user = await getAuthUser(req);
  const roleError = requireRoles(user, 'SEPLAN_ADMIN');
  if (roleError) return roleError;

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
  const requested = parsed.data.model || AI_PROVIDERS[provider].defaultModel;
  const apiKey = (req.headers.get('x-ai-api-key') ?? '').trim();
  if (!apiKey && !isAgent(provider)) {
    return badRequest(
      'Assistente desabilitado: informe sua chave de API de inteligência artificial nas configurações para habilitar o chat.',
    );
  }

  // Daqui em diante a resposta já está aberta: todo erro sai como evento, não como status.
  return eventStreamResponse<AssistantStreamEvent>(async (send, signal) => {
    try {
      const defaultYear = parsed.data.year ?? (await getCurrentYear());
      const today = todayInRioBranco();
      const charts = createChartBook();
      const base = parsed.data.report ? parseReport(parsed.data.report, today).report : undefined;
      const reports = createReportBook({ charts, today, attempt: tryReport, base });
      const systemPrompt = buildBudgetSystemPrompt(defaultYear, customInstructions, today, reports.brief());
      const executeTool = createBudgetToolExecutor({ user: user!, defaultYear, charts, reports });

      if (isAgent(provider)) {
        const result = await answerWithoutLatex({
          messages,
          reports,
          onProgress: send,
          signal,
          run: (asked, onProgress) =>
            runAgent({
              userId: user!.id,
              agent: provider,
              model: requested,
              effort,
              systemPrompt,
              messages: asked,
              tools: BUDGET_ASSISTANT_TOOLS,
              executeTool,
              onProgress,
              signal,
            }),
        });
        const models = await agentModels(user!.id, provider).catch(() => []);
        const response: AssistantChatResponse = {
          reply: result.reply,
          report: result.report,
          toolTrace: result.toolTrace,
          usage: result.usage,
          provider,
          model: requested,
          modelLabel:
            [...AI_PROVIDERS[provider].models, ...models].find((option) => option.id === requested)?.label ?? requested,
          year: defaultYear,
          effort: effort ?? 'auto',
        };
        send({ type: 'done', response });
        return;
      }

      const catalog = await loadModelCatalog(provider, apiKey);
      // Modelo que saiu do catálogo nem é tentado; os demais ficam de reserva para a falha.
      const replacements = catalog.live ? replacementsFor(requested, catalog.models).map((option) => option.id) : [];
      const retired = catalog.live && !isListed(requested, catalog.ids) && replacements.length > 0;
      const [model, ...fallbackModels] = retired ? replacements : [requested, ...replacements];
      // Quem saiu do catálogo só tem nome na lista do código.
      const optionOf = (id: string) =>
        [...catalog.models, ...AI_PROVIDERS[provider].models].find((option) => option.id === id);
      const nameOf = (id: string) => optionOf(id)?.label ?? id;
      if (retired) send({ type: 'switch', from: nameOf(requested), to: nameOf(model!), reason: 'retired' });

      const result = await answerWithoutLatex({
        messages,
        reports,
        onProgress: (event) =>
          send(event.type === 'switch' ? { ...event, from: nameOf(event.from), to: nameOf(event.to) } : event),
        signal,
        run: (asked, onProgress) =>
          runAssistantHarness({
            provider,
            model: model!,
            fallbackModels,
            apiKey,
            systemPrompt,
            messages: asked,
            effort,
            tools: BUDGET_ASSISTANT_TOOLS,
            executeTool,
            onProgress,
            signal,
          }),
      });

      const response: AssistantChatResponse = {
        reply: result.reply,
        report: result.report,
        toolTrace: result.toolTrace,
        usage: result.usage,
        provider,
        model: result.model,
        modelLabel: nameOf(result.model),
        ...(result.model !== requested
          ? {
              modelSwitch: {
                from: nameOf(requested),
                to: nameOf(result.model),
                reason: !retired && result.switchedBecause === 'busy' ? ('busy' as const) : ('retired' as const),
                free: optionOf(result.model)?.free === true,
              },
            }
          : {}),
        year: defaultYear,
        effort: effort ?? 'auto',
      };
      send({ type: 'done', response });
    } catch (error) {
      if (signal.aborted) return;
      if (error instanceof AiProviderError) {
        send({ type: 'error', message: error.message });
        return;
      }
      console.error('[assistant/chat] Erro inesperado ao executar harness:', error instanceof Error ? error.message : 'erro');
      send({ type: 'error', message: 'Não foi possível concluir a consulta ao assistente. Tente novamente.' });
    }
  });
}
