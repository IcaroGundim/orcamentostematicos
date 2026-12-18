import { callAiProvider, type ProviderCallInput } from './providers';
import type {
  AiProviderId,
  AiReasoningEffort,
  AssistantToolDefinition,
  AssistantUsage,
  ChatTurnMessage,
  HarnessMessage,
  ProviderTurnResult,
  ToolTraceItem,
} from './types';

export interface ToolExecutionOutput {
  data: unknown;
  summary?: string;
}

export interface RunHarnessOptions {
  provider: AiProviderId;
  model: string;
  apiKey: string;
  systemPrompt: string;
  messages: ChatTurnMessage[];
  tools: AssistantToolDefinition[];
  executeTool: (name: string, args: Record<string, unknown>) => Promise<ToolExecutionOutput>;
  effort?: AiReasoningEffort;
  maxSteps?: number;
  maxToolPayloadChars?: number;
  callProvider?: (input: ProviderCallInput) => Promise<ProviderTurnResult>;
}

export interface RunHarnessResult {
  reply: string;
  toolTrace: ToolTraceItem[];
  usage: AssistantUsage;
}

const DEFAULT_MAX_STEPS = 6;
const DEFAULT_MAX_TOOL_PAYLOAD_CHARS = 24_000;

function serializeToolOutput(value: unknown, maxChars: number): string {
  const json = JSON.stringify(value);
  if (json.length <= maxChars) return json;
  return JSON.stringify({
    truncated: true,
    note: 'Resultado truncado por limite de tamanho. Refine os filtros para obter mais detalhes.',
    preview: json.slice(0, maxChars - 180),
  });
}

export async function runAssistantHarness(options: RunHarnessOptions): Promise<RunHarnessResult> {
  const maxSteps = options.maxSteps ?? DEFAULT_MAX_STEPS;
  const maxPayload = options.maxToolPayloadChars ?? DEFAULT_MAX_TOOL_PAYLOAD_CHARS;
  const invokeProvider = options.callProvider ?? callAiProvider;
  const toolLabels = new Map(options.tools.map((t) => [t.name, t.label]));

  const history: HarnessMessage[] = options.messages.map((m) => ({
    role: m.role,
    content: m.content,
  }));

  const toolTrace: ToolTraceItem[] = [];
  const usage: AssistantUsage = { inputTokens: 0, outputTokens: 0 };

  for (let step = 0; step < maxSteps; step += 1) {
    const isFinalStep = step === maxSteps - 1;
    const turn = await invokeProvider({
      provider: options.provider,
      model: options.model,
      apiKey: options.apiKey,
      systemPrompt: options.systemPrompt,
      messages: history,
      tools: isFinalStep ? [] : options.tools,
      effort: options.effort,
    });

    if (turn.usage) {
      usage.inputTokens += turn.usage.inputTokens;
      usage.outputTokens += turn.usage.outputTokens;
    }

    if (turn.toolCalls.length === 0 || isFinalStep) {
      return {
        reply:
          turn.text ||
          'Não consegui gerar uma resposta conclusiva com os dados consultados. Tente reformular a pergunta.',
        toolTrace,
        usage,
      };
    }

    history.push({
      role: 'assistant',
      content: turn.text,
      toolCalls: turn.toolCalls,
    });

    const executions = await Promise.all(
      turn.toolCalls.map(async (tc) => {
        const startedAt = Date.now();
        const label = toolLabels.get(tc.name) ?? tc.name;
        try {
          const result = await options.executeTool(tc.name, tc.args);
          const durationMs = Date.now() - startedAt;
          const traceItem: ToolTraceItem = {
            name: tc.name,
            label,
            args: tc.args,
            durationMs,
            ok: true,
            summary: result.summary,
          };
          return {
            traceItem,
            message: {
              role: 'tool' as const,
              toolCallId: tc.id,
              name: tc.name,
              content: serializeToolOutput(result.data, maxPayload),
            },
          };
        } catch (error) {
          const durationMs = Date.now() - startedAt;
          const errorMessage =
            error instanceof Error ? error.message : 'Erro ao consultar dados do sistema.';
          const traceItem: ToolTraceItem = {
            name: tc.name,
            label,
            args: tc.args,
            durationMs,
            ok: false,
            summary: errorMessage,
          };
          return {
            traceItem,
            message: {
              role: 'tool' as const,
              toolCallId: tc.id,
              name: tc.name,
              content: JSON.stringify({ error: errorMessage }),
            },
          };
        }
      }),
    );

    for (const item of executions) {
      toolTrace.push(item.traceItem);
      history.push(item.message);
    }
  }

  return {
    reply: 'Limite de consultas atingido antes de concluir a análise. Tente uma pergunta mais específica.',
    toolTrace,
    usage,
  };
}
