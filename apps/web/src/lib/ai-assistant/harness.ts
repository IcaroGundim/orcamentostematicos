import { AiProviderError, callAiProvider, type ProviderCallInput } from './providers';
import { isFreeModelId } from './model-fallback';
import { REPORT_TOOLS } from './report-format';
import { REPORT_MARK, visibleArgs } from './report-spec';
import { serializeToolOutput } from './tool-output';
import type {
  AiKeyProviderId,
  AiReasoningEffort,
  AssistantProgressEvent,
  AssistantToolDefinition,
  AssistantUsage,
  ChatTurnMessage,
  HarnessMessage,
  HarnessToolCall,
  ProviderTurnResult,
  ToolTraceItem,
} from './types';

export interface ToolExecutionOutput {
  data: unknown;
  summary?: string;
}

export interface RunHarnessOptions {
  provider: AiKeyProviderId;
  model: string;
  /** Modelos para assumir, em ordem, se o escolhido não existir mais ou (gratuito) estiver lotado. */
  fallbackModels?: string[];
  apiKey: string;
  systemPrompt: string;
  messages: ChatTurnMessage[];
  tools: AssistantToolDefinition[];
  executeTool: (name: string, args: Record<string, unknown>) => Promise<ToolExecutionOutput>;
  effort?: AiReasoningEffort;
  maxSteps?: number;
  maxToolPayloadChars?: number;
  /** Tempo total da resposta; perto do fim, o modelo conclui com o que já consultou. */
  timeBudgetMs?: number;
  callProvider?: (input: ProviderCallInput) => Promise<ProviderTurnResult>;
  now?: () => number;
  /** Acompanha o trabalho enquanto ele acontece. */
  onProgress?: (event: AssistantProgressEvent) => void;
  /** Quem perguntou desistiu: para na próxima oportunidade. */
  signal?: AbortSignal;
}

export interface RunHarnessResult {
  reply: string;
  /** Modelo que concluiu a resposta e, se houve troca, por que o anterior saiu. */
  model: string;
  switchedBecause?: 'model' | 'busy';
  toolTrace: ToolTraceItem[];
  usage: AssistantUsage;
}

/** Consultas, uma rodada de gráficos, uma de correção e a conclusão. */
const DEFAULT_MAX_STEPS = 14;
const DEFAULT_MAX_TOOL_PAYLOAD_CHARS = 24_000;
/** O andamento sai aos poucos e quem pergunta pode parar: dá para esperar o esforço máximo. */
const DEFAULT_TIME_BUDGET_MS = 240_000;
const MAX_CALL_MS = 120_000;
/** Tempo guardado para o modelo escrever a conclusão, aconteça o que acontecer antes. */
const finalCallReserve = (budget: number) => Math.min(60_000, Math.max(30_000, budget / 4));
/** Menos que isto não dá para uma rodada de consulta: melhor concluir. */
const MIN_QUERY_CALL_MS = 12_000;

const FINAL_STEP_NOTE =
  '[Aviso do sistema] O limite de consultas foi atingido. Responda agora à pergunta com os dados já consultados e diga o que ficou sem verificar. Para gráfico já criado, use o marcador dele; para um novo, escreva um bloco ```chart com o JSON que create_chart receberia. ' +
  `Se a pessoa pediu mudança num relatório que já existe e ela não foi feita, diga isso. Se pediu um relatório novo e ele ainda não foi criado, escreva a linha ${REPORT_MARK} e, abaixo dela, "# Título" e o texto completo do relatório: o sistema o transforma em documento.`;

/** JSON com chaves ordenadas: `{a,b}` e `{b,a}` são a mesma consulta. */
function callKey(call: HarnessToolCall): string {
  const args = Object.entries(call.args)
    .filter(([, value]) => value !== undefined && value !== null && value !== '')
    .sort(([a], [b]) => a.localeCompare(b));
  return `${call.name}:${JSON.stringify(args)}`;
}

export async function runAssistantHarness(options: RunHarnessOptions): Promise<RunHarnessResult> {
  const maxSteps = options.maxSteps ?? DEFAULT_MAX_STEPS;
  const maxPayload = options.maxToolPayloadChars ?? DEFAULT_MAX_TOOL_PAYLOAD_CHARS;
  const timeBudget = options.timeBudgetMs ?? DEFAULT_TIME_BUDGET_MS;
  const finalReserve = finalCallReserve(timeBudget);
  const invokeProvider = options.callProvider ?? callAiProvider;
  const now = options.now ?? Date.now;
  const report = options.onProgress ?? (() => {});
  const toolLabels = new Map(options.tools.map((t) => [t.name, t.label]));
  const startedAt = now();

  const history: HarnessMessage[] = options.messages.map((m) => ({
    role: m.role,
    content: m.content,
    ...(m.images ? { images: m.images } : {}),
  }));

  const toolTrace: ToolTraceItem[] = [];
  const usage: AssistantUsage = { inputTokens: 0, outputTokens: 0 };
  /** Consultas já respondidas com sucesso nesta pergunta. */
  const answered = new Set<string>();

  async function runTool(call: HarnessToolCall, id: string): Promise<{ traceItem: ToolTraceItem; message: HarnessMessage }> {
    const callStartedAt = now();
    const label = toolLabels.get(call.name) ?? call.name;
    const args = visibleArgs(call.name, call.args);
    report({ type: 'tool-start', id, name: call.name, label, args });
    const finish = (ok: boolean, content: string, summary?: string) => {
      const durationMs = now() - callStartedAt;
      report({ type: 'tool-end', id, ok, durationMs, summary });
      return {
        traceItem: { name: call.name, label, args, durationMs, ok, summary },
        message: { role: 'tool' as const, toolCallId: call.id, name: call.name, content },
      };
    };

    const key = callKey(call);
    // O relatório muda entre uma chamada e outra, e a mudança recusada pode ser repetida depois da correção.
    if (answered.has(key) && !REPORT_TOOLS.includes(call.name)) {
      return finish(
        true,
        JSON.stringify({ note: 'Consulta idêntica já respondida nesta conversa: use aquele resultado.' }),
        'Consulta repetida, reaproveitada',
      );
    }
    answered.add(key);
    try {
      const result = await options.executeTool(call.name, call.args);
      return finish(true, serializeToolOutput(result.data, maxPayload), result.summary);
    } catch (error) {
      answered.delete(key);
      const message = error instanceof Error ? error.message : 'Erro ao consultar dados do sistema.';
      return finish(false, JSON.stringify({ error: message }), message);
    }
  }

  let model = options.model;
  let switchedBecause: RunHarnessResult['switchedBecause'];
  const fallbacks = [...(options.fallbackModels ?? [])];
  let outOfTime = false;
  /** Conta também as rodadas repetidas: os ids dos provedores se repetem de uma para outra. */
  let round = 0;
  for (let step = 0; step < maxSteps; step += 1) {
    options.signal?.throwIfAborted();
    const remaining = timeBudget - (now() - startedAt);
    const isFinalStep =
      outOfTime || step === maxSteps - 1 || remaining < finalReserve + MIN_QUERY_CALL_MS;
    if (isFinalStep && toolTrace.length > 0) history.push({ role: 'user', content: FINAL_STEP_NOTE });

    round += 1;
    const thinkingId = `m${round}`;
    const thinkingSince = now();
    report({ type: 'thinking', id: thinkingId, closing: isFinalStep });
    let turn: ProviderTurnResult;
    try {
      turn = await invokeProvider({
        provider: options.provider,
        model,
        apiKey: options.apiKey,
        systemPrompt: options.systemPrompt,
        messages: history,
        // As definições seguem até o fim: há provedor que recusa um histórico com
        // consultas sem elas. Na última rodada, `toolChoice` é que impede novas.
        tools: options.tools,
        toolChoice: isFinalStep ? 'none' : 'auto',
        effort: options.effort,
        signal: options.signal,
        timeoutMs: Math.min(
          MAX_CALL_MS,
          isFinalStep ? Math.max(finalReserve, remaining) : remaining - finalReserve,
        ),
      });
    } catch (error) {
      report({ type: 'thought', id: thinkingId, ok: false, durationMs: now() - thinkingSince });
      options.signal?.throwIfAborted();
      const reason = error instanceof AiProviderError ? error.reason : undefined;
      // Lotação passa, e trocar um modelo pago por outro muda o custo: só o gratuito troca.
      const canSwitch = reason === 'model' || (reason === 'busy' && isFreeModelId(model));
      if (canSwitch && fallbacks.length > 0) {
        const from = model;
        model = fallbacks.shift()!;
        switchedBecause = reason as 'model' | 'busy';
        report({ type: 'switch', from, to: model, reason: reason === 'busy' ? 'busy' : 'retired' });
        // O raciocínio assinado é de outro modelo e seria recusado; o que ele consultou fica.
        for (const message of history) {
          if (message.role === 'assistant') delete message.providerContent;
        }
        if (isFinalStep && toolTrace.length > 0) history.pop();
        step -= 1;
        continue;
      }
      // O modelo demorou para decidir a próxima consulta: o que já foi consultado ainda
      // responde alguma coisa. Sem nada consultado, ou já concluindo, é erro mesmo.
      const timedOut = error instanceof AiProviderError && error.status === 504;
      if (!timedOut || isFinalStep || toolTrace.length === 0) throw error;
      outOfTime = true;
      continue;
    }

    if (turn.usage) {
      usage.inputTokens += turn.usage.inputTokens;
      usage.outputTokens += turn.usage.outputTokens;
    }

    const concluded = turn.toolCalls.length === 0 || isFinalStep;
    report({
      type: 'thought',
      id: thinkingId,
      ok: true,
      durationMs: now() - thinkingSince,
      // Na conclusão, o texto é a própria resposta e chega com ela.
      text: concluded ? undefined : turn.text || undefined,
      reasoning: turn.reasoning,
    });

    if (concluded) {
      return {
        reply:
          turn.text ||
          'Não consegui gerar uma resposta conclusiva com os dados consultados. Tente reformular a pergunta.',
        model,
        switchedBecause,
        toolTrace,
        usage,
      };
    }

    history.push({
      role: 'assistant',
      content: turn.text,
      toolCalls: turn.toolCalls,
      providerContent: turn.providerContent,
    });

    const executions = await Promise.all(
      turn.toolCalls.map((call, index) => runTool(call, `c${round}-${index + 1}`)),
    );
    for (const item of executions) {
      toolTrace.push(item.traceItem);
      history.push(item.message);
    }
  }

  return {
    reply: 'Limite de consultas atingido antes de concluir a análise. Tente uma pergunta mais específica.',
    model,
    switchedBecause,
    toolTrace,
    usage,
  };
}
