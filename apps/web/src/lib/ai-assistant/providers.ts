import { IMAGE_TYPE, imageUrl } from './images';
import type {
  AiKeyProviderId,
  AiProviderId,
  AiReasoningEffort,
  AssistantToolDefinition,
  AssistantUsage,
  HarnessMessage,
  HarnessToolCall,
  ProviderTurnResult,
} from './types';

type ActiveReasoningEffort = Exclude<AiReasoningEffort, 'auto'>;

function resolveActiveEffort(effort?: AiReasoningEffort): ActiveReasoningEffort | undefined {
  if (!effort || effort === 'auto') return undefined;
  return effort;
}

const GEMINI_25_THINKING_BUDGET: Record<ActiveReasoningEffort, number> = {
  low: 1024,
  medium: 4096,
  high: 16384,
  xhigh: 24576,
  max: 24576,
};

const GEMINI_THINKING_LEVEL: Record<ActiveReasoningEffort, 'LOW' | 'MEDIUM' | 'HIGH' | 'XHIGH'> = {
  low: 'LOW',
  medium: 'MEDIUM',
  high: 'HIGH',
  xhigh: 'XHIGH',
  max: 'XHIGH',
};

function buildGeminiThinkingConfig(
  model: string,
  effort: ActiveReasoningEffort,
): Record<string, unknown> | undefined {
  if (/gemini-2\.0\b/i.test(model)) {
    return undefined;
  }
  if (/gemini-2\.5\b/i.test(model)) {
    return { thinkingBudget: GEMINI_25_THINKING_BUDGET[effort] };
  }
  return { thinkingLevel: GEMINI_THINKING_LEVEL[effort] };
}

const ANTHROPIC_MAX_TOKENS_BY_EFFORT: Record<ActiveReasoningEffort, number> = {
  low: 8192,
  medium: 16384,
  high: 16384,
  xhigh: 24576,
  max: 32768,
};

/**
 * O que dá para fazer com o erro:
 * - `model`: o modelo não existe mais ou não serve; outro pode responder;
 * - `busy`: o modelo está lotado ou fora do ar agora;
 * - `temperature` / `effort`: o modelo recusa esse ajuste; sem ele, responde.
 */
export type AiProviderErrorReason = 'model' | 'busy' | 'temperature' | 'effort';

export class AiProviderError extends Error {
  readonly status: number;
  readonly provider: AiProviderId;
  readonly reason?: AiProviderErrorReason;

  constructor(provider: AiProviderId, status: number, message: string, reason?: AiProviderErrorReason) {
    super(message);
    this.name = 'AiProviderError';
    this.provider = provider;
    this.status = status;
    this.reason = reason;
  }
}

export interface ProviderCallInput {
  provider: AiKeyProviderId;
  model: string;
  apiKey: string;
  systemPrompt: string;
  messages: HarnessMessage[];
  tools: AssistantToolDefinition[];
  /** `none`: as definições vão junto, mas o modelo só pode responder em texto. */
  toolChoice?: 'auto' | 'none';
  effort?: AiReasoningEffort;
  /** Modelo que só aceita a temperatura padrão. */
  omitTemperature?: boolean;
  fetchImpl?: typeof fetch;
  timeoutMs?: number;
  /** Cancela a chamada quando quem perguntou desiste. */
  signal?: AbortSignal;
}

const DEFAULT_TIMEOUT_MS = 45_000;

function extractErrorMessage(bodyText: string): string {
  try {
    const parsed = JSON.parse(bodyText) as {
      error?: { message?: string } | string;
      message?: string;
    };
    if (typeof parsed.error === 'string') return parsed.error;
    if (parsed.error && typeof parsed.error.message === 'string') return parsed.error.message;
    if (typeof parsed.message === 'string') return parsed.message;
  } catch {
    // ignore JSON parse errors
  }
  return bodyText.slice(0, 240);
}

function mapProviderHttpError(provider: AiProviderId, status: number, bodyText: string, withImages: boolean): AiProviderError {
  const detail = extractErrorMessage(bodyText);
  // Antes do modelo: "No endpoints found that support image input" não se resolve trocando por outro qualquer.
  if (withImages && [400, 404, 415, 422].includes(status) && /\bimages?\b|image_url|\bvision\b|multimodal/i.test(detail)) {
    return new AiProviderError(provider, 400, 'Este modelo não aceitou a imagem. Escolha um modelo que leia imagens ou pergunte sem ela.');
  }
  // "Not a valid model ID", "does not exist", "no endpoints found that support tool use"…
  const modelRejected =
    status === 404 ||
    ((status === 400 || status === 403) &&
      /model|endpoint/i.test(detail) &&
      /not a valid|invalid model|not found|not exist|not have access|no longer|deprecated|retired|decommission|no endpoints|not support(ed)? .*tool|tool.* not support/i.test(
        detail,
      ));
  if (modelRejected) {
    return new AiProviderError(
      provider,
      400,
      `Modelo não encontrado ou indisponível para esta chave (${provider}): ${detail}`,
      'model',
    );
  }
  if (status === 401 || status === 403 || (status === 400 && /api key/i.test(detail))) {
    return new AiProviderError(
      provider,
      401,
      `Chave de API inválida ou sem permissão no provedor (${provider}). Verifique sua chave nas configurações.`,
    );
  }
  if (status === 429) {
    return new AiProviderError(
      provider,
      429,
      `Limite de requisições ou cota excedida no provedor (${provider}). Aguarde ou verifique seu plano.`,
      'busy',
    );
  }
  let reason: AiProviderErrorReason | undefined;
  if (status >= 500) reason = 'busy';
  else if (status === 400 && /temperature/i.test(detail)) reason = 'temperature';
  else if (status === 400 && /reasoning|effort|thinking/i.test(detail)) reason = 'effort';
  return new AiProviderError(
    provider,
    502,
    `Erro na API do provedor (${provider}, HTTP ${status}): ${detail || 'resposta inesperada.'}`,
    reason,
  );
}

/** O prazo vale até o fim da leitura: há provedor que abre a resposta logo e demora a completá-la. */
async function requestText(
  input: ProviderCallInput,
  url: string,
  init: RequestInit,
): Promise<{ ok: boolean; status: number; text: string }> {
  const { provider } = input;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), input.timeoutMs ?? DEFAULT_TIMEOUT_MS);
  const signal = input.signal ? AbortSignal.any([controller.signal, input.signal]) : controller.signal;
  try {
    const response = await (input.fetchImpl ?? fetch)(url, { ...init, signal });
    return { ok: response.ok, status: response.status, text: await response.text() };
  } catch (error) {
    if (controller.signal.aborted) {
      throw new AiProviderError(
        provider,
        504,
        `Tempo limite excedido ao aguardar resposta do provedor (${provider}). Tente novamente.`,
      );
    }
    throw new AiProviderError(
      provider,
      502,
      `Falha de conexão com o provedor (${provider}): ${error instanceof Error ? error.message : 'erro de rede.'}`,
    );
  } finally {
    clearTimeout(timer);
  }
}

async function requestJson<T>(input: ProviderCallInput, url: string, init: RequestInit): Promise<T> {
  const response = await requestText(input, url, init);
  if (!response.ok) {
    const withImages = input.messages.some((message) => message.role === 'user' && message.images);
    throw mapProviderHttpError(input.provider, response.status, response.text, withImages);
  }
  try {
    return JSON.parse(response.text) as T;
  } catch {
    throw new AiProviderError(
      input.provider,
      502,
      `O provedor (${input.provider}) devolveu uma resposta incompleta. Tente novamente.`,
    );
  }
}

const joined = (parts: string[]) => parts.map((part) => part.trim()).filter(Boolean).join('\n\n') || undefined;

function safeParseJsonObject(raw: unknown): Record<string, unknown> {
  if (raw && typeof raw === 'object' && !Array.isArray(raw)) {
    return raw as Record<string, unknown>;
  }
  if (typeof raw === 'string' && raw.trim()) {
    try {
      const parsed = JSON.parse(raw);
      if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
        return parsed as Record<string, unknown>;
      }
    } catch {
      return {};
    }
  }
  return {};
}

// ── OpenAI & OpenRouter (Chat Completions compatível) ───────────────────────

async function callOpenAiCompatible(
  input: ProviderCallInput,
  options: { url: string; extraHeaders?: Record<string, string> },
): Promise<ProviderTurnResult> {
  const messages: Array<Record<string, unknown>> = [
    { role: 'system', content: input.systemPrompt },
  ];

  for (const msg of input.messages) {
    if (msg.role === 'user') {
      messages.push({
        role: 'user',
        content: msg.images
          ? [{ type: 'text', text: msg.content }, ...msg.images.map((image) => ({ type: 'image_url', image_url: { url: imageUrl(image) } }))]
          : msg.content,
      });
    } else if (msg.role === 'assistant') {
      const entry: Record<string, unknown> = {
        role: 'assistant',
        content: msg.content || null,
      };
      if (msg.toolCalls && msg.toolCalls.length > 0) {
        entry.tool_calls = msg.toolCalls.map((tc) => ({
          id: tc.id,
          type: 'function',
          function: {
            name: tc.name,
            arguments: JSON.stringify(tc.args),
          },
        }));
      }
      if (msg.providerContent) entry.reasoning_details = msg.providerContent;
      messages.push(entry);
    } else if (msg.role === 'tool') {
      messages.push({
        role: 'tool',
        tool_call_id: msg.toolCallId,
        content: msg.content,
      });
    }
  }

  const activeEffort = resolveActiveEffort(input.effort);
  const body: Record<string, unknown> = {
    model: input.model,
    messages,
  };

  if (activeEffort) {
    // Modelos de raciocínio (OpenAI/OpenRouter) costumam rejeitar temperature customizada quando effort está ativo.
    if (input.provider === 'openrouter') {
      body.reasoning = { effort: activeEffort };
    } else {
      body.reasoning_effort = activeEffort;
    }
  } else if (!input.omitTemperature) {
    body.temperature = 0.2;
  }

  if (input.tools.length > 0) {
    body.tools = input.tools.map((t) => ({
      type: 'function',
      function: {
        name: t.name,
        description: t.description,
        parameters: t.parameters,
      },
    }));
    body.tool_choice = input.toolChoice ?? 'auto';
  }

  const data = await requestJson<{
    choices?: Array<{
      message?: {
        content?: string | null;
        /** Raciocínio em texto, só no OpenRouter. */
        reasoning?: string | null;
        /** Só o OpenRouter devolve; precisa voltar igual para o modelo seguir o raciocínio. */
        reasoning_details?: unknown[];
        tool_calls?: Array<{
          id?: string;
          function?: { name?: string; arguments?: string };
        }>;
      };
    }>;
    usage?: { prompt_tokens?: number; completion_tokens?: number };
  }>(input, options.url, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${input.apiKey}`,
      ...(options.extraHeaders ?? {}),
    },
    body: JSON.stringify(body),
  });

  const choice = data.choices?.[0]?.message;
  const toolCalls: HarnessToolCall[] = (choice?.tool_calls ?? [])
    .filter((tc) => tc.function?.name)
    .map((tc, index) => ({
      id: tc.id || `${input.provider}-tc-${index + 1}`,
      name: tc.function!.name!,
      args: safeParseJsonObject(tc.function?.arguments),
    }));

  const usage: AssistantUsage | undefined = data.usage
    ? {
        inputTokens: data.usage.prompt_tokens ?? 0,
        outputTokens: data.usage.completion_tokens ?? 0,
      }
    : undefined;

  return {
    text: choice?.content?.trim() ?? '',
    reasoning: choice?.reasoning?.trim() || undefined,
    toolCalls,
    usage,
    providerContent:
      input.provider === 'openrouter' && choice?.reasoning_details?.length
        ? choice.reasoning_details
        : undefined,
  };
}

// ── Google Gemini generateContent ───────────────────────────────────────────

async function callGemini(input: ProviderCallInput): Promise<ProviderTurnResult> {
  const contents: Array<{ role: 'user' | 'model'; parts: Array<Record<string, unknown>> }> = [];

  for (const msg of input.messages) {
    if (msg.role === 'user') {
      // O Gemini espera turnos alternados: texto logo após resultados entra no mesmo turno.
      const prev = contents[contents.length - 1];
      const parts = [{ text: msg.content }, ...(msg.images ?? []).map((image) => ({ inlineData: { mimeType: IMAGE_TYPE, data: image.data } }))];
      if (prev?.role === 'user') prev.parts.push(...parts);
      else contents.push({ role: 'user', parts });
    } else if (msg.role === 'assistant' && Array.isArray(msg.providerContent)) {
      contents.push({ role: 'model', parts: msg.providerContent as Array<Record<string, unknown>> });
    } else if (msg.role === 'assistant') {
      const parts: Array<Record<string, unknown>> = [];
      if (msg.content) parts.push({ text: msg.content });
      for (const tc of msg.toolCalls ?? []) {
        parts.push({
          functionCall: {
            name: tc.name,
            args: tc.args,
          },
        });
      }
      if (parts.length > 0) {
        contents.push({ role: 'model', parts });
      }
    } else if (msg.role === 'tool') {
      const part = {
        functionResponse: {
          name: msg.name,
          response: { result: safeParseJsonObject(msg.content) },
        },
      };
      const prev = contents[contents.length - 1];
      if (prev && prev.role === 'user' && prev.parts.every((p) => 'functionResponse' in p)) {
        prev.parts.push(part);
      } else {
        contents.push({ role: 'user', parts: [part] });
      }
    }
  }

  const activeEffort = resolveActiveEffort(input.effort);
  const thinkingConfig = activeEffort
    ? buildGeminiThinkingConfig(input.model, activeEffort)
    : undefined;
  const generationConfig: Record<string, unknown> = thinkingConfig
    ? { thinkingConfig }
    : input.omitTemperature
      ? {}
      : { temperature: 0.2 };

  const body: Record<string, unknown> = {
    systemInstruction: {
      parts: [{ text: input.systemPrompt }],
    },
    contents,
    generationConfig,
  };

  if (input.tools.length > 0) {
    body.tools = [
      {
        functionDeclarations: input.tools.map((t) => ({
          name: t.name,
          description: t.description,
          parameters: t.parameters,
        })),
      },
    ];
    if (input.toolChoice === 'none') {
      body.toolConfig = { functionCallingConfig: { mode: 'NONE' } };
    }
  }

  const encodedModel = encodeURIComponent(input.model);
  const url = `https://generativelanguage.googleapis.com/v1beta/models/${encodedModel}:generateContent`;

  const data = await requestJson<{
    candidates?: Array<{
      content?: {
        parts?: Array<{
          text?: string;
          /** Resumo do raciocínio, não resposta. */
          thought?: boolean;
          functionCall?: { name?: string; args?: Record<string, unknown> };
        }>;
      };
    }>;
    usageMetadata?: {
      promptTokenCount?: number;
      candidatesTokenCount?: number;
    };
  }>(input, url, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'x-goog-api-key': input.apiKey,
    },
    body: JSON.stringify(body),
  });

  const parts = data.candidates?.[0]?.content?.parts ?? [];
  const textParts: string[] = [];
  const toolCalls: HarnessToolCall[] = [];

  for (let i = 0; i < parts.length; i += 1) {
    const part = parts[i];
    if (typeof part.text === 'string' && part.text.trim() && !part.thought) {
      textParts.push(part.text.trim());
    }
    if (part.functionCall?.name) {
      toolCalls.push({
        id: `gemini-tc-${Date.now()}-${i + 1}`,
        name: part.functionCall.name,
        args: safeParseJsonObject(part.functionCall.args),
      });
    }
  }

  const usage: AssistantUsage | undefined = data.usageMetadata
    ? {
        inputTokens: data.usageMetadata.promptTokenCount ?? 0,
        outputTokens: data.usageMetadata.candidatesTokenCount ?? 0,
      }
    : undefined;

  return {
    text: textParts.join('\n\n'),
    reasoning: joined(parts.map((part) => (part.thought ? (part.text ?? '') : ''))),
    toolCalls,
    usage,
    providerContent: parts.length > 0 ? parts : undefined,
  };
}

// ── Anthropic Messages API ──────────────────────────────────────────────────

async function callAnthropic(input: ProviderCallInput): Promise<ProviderTurnResult> {
  const messages: Array<{ role: 'user' | 'assistant'; content: unknown }> = [];

  for (const msg of input.messages) {
    if (msg.role === 'user') {
      messages.push({
        role: 'user',
        content: msg.images
          ? [...msg.images.map((image) => ({ type: 'image', source: { type: 'base64', media_type: IMAGE_TYPE, data: image.data } })), { type: 'text', text: msg.content }]
          : msg.content,
      });
    } else if (msg.role === 'assistant' && Array.isArray(msg.providerContent)) {
      messages.push({ role: 'assistant', content: msg.providerContent });
    } else if (msg.role === 'assistant') {
      const blocks: Array<Record<string, unknown>> = [];
      if (msg.content) {
        blocks.push({ type: 'text', text: msg.content });
      }
      for (const tc of msg.toolCalls ?? []) {
        blocks.push({
          type: 'tool_use',
          id: tc.id,
          name: tc.name,
          input: tc.args,
        });
      }
      if (blocks.length > 0) {
        messages.push({ role: 'assistant', content: blocks });
      }
    } else if (msg.role === 'tool') {
      const block = {
        type: 'tool_result',
        tool_use_id: msg.toolCallId,
        content: msg.content,
      };
      const prev = messages[messages.length - 1];
      if (prev && prev.role === 'user' && Array.isArray(prev.content)) {
        (prev.content as Array<Record<string, unknown>>).push(block);
      } else {
        messages.push({ role: 'user', content: [block] });
      }
    }
  }

  const activeEffort = resolveActiveEffort(input.effort);
  const body: Record<string, unknown> = {
    model: input.model,
    max_tokens: activeEffort ? ANTHROPIC_MAX_TOKENS_BY_EFFORT[activeEffort] : 16384,
    system: input.systemPrompt,
    messages,
  };

  if (activeEffort) {
    // Claude 4.7+/5.x rejeita temperature != 1 quando thinking/effort está ativo.
    body.output_config = { effort: activeEffort };
  } else if (!input.omitTemperature) {
    body.temperature = 0.2;
  }

  if (input.tools.length > 0) {
    body.tools = input.tools.map((t) => ({
      name: t.name,
      description: t.description,
      input_schema: t.parameters,
    }));
    if (input.toolChoice === 'none') body.tool_choice = { type: 'none' };
  }

  const data = await requestJson<{
    content?: Array<{
      type?: string;
      text?: string;
      thinking?: string;
      id?: string;
      name?: string;
      input?: Record<string, unknown>;
    }>;
    usage?: { input_tokens?: number; output_tokens?: number };
  }>(input, 'https://api.anthropic.com/v1/messages', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'x-api-key': input.apiKey,
      'anthropic-version': '2023-06-01',
    },
    body: JSON.stringify(body),
  });

  const textParts: string[] = [];
  const toolCalls: HarnessToolCall[] = [];

  for (const block of data.content ?? []) {
    if (block.type === 'text' && typeof block.text === 'string' && block.text.trim()) {
      textParts.push(block.text.trim());
    } else if (block.type === 'tool_use' && block.name) {
      toolCalls.push({
        id: block.id || `anthropic-tc-${toolCalls.length + 1}`,
        name: block.name,
        args: safeParseJsonObject(block.input),
      });
    }
  }

  const usage: AssistantUsage | undefined = data.usage
    ? {
        inputTokens: data.usage.input_tokens ?? 0,
        outputTokens: data.usage.output_tokens ?? 0,
      }
    : undefined;

  return {
    text: textParts.join('\n\n'),
    reasoning: joined((data.content ?? []).map((block) => block.thinking ?? '')),
    toolCalls,
    usage,
    providerContent: data.content?.length ? data.content : undefined,
  };
}

/** Ajustes que cada modelo já recusou neste processo, para não errar de novo a cada rodada. */
const rejectedSettings = new Map<string, Set<'temperature' | 'effort'>>();

/**
 * Chama o provedor. Cada geração de modelos aceita ajustes diferentes, e não há catálogo
 * que diga quais: quando um é recusado, repete sem ele e guarda a lição.
 */
export async function callAiProvider(input: ProviderCallInput): Promise<ProviderTurnResult> {
  const key = `${input.provider}:${input.model}`;
  for (;;) {
    const rejected = rejectedSettings.get(key);
    try {
      return await callProviderOnce({
        ...input,
        effort: rejected?.has('effort') ? 'auto' : input.effort,
        omitTemperature: input.omitTemperature || rejected?.has('temperature'),
      });
    } catch (error) {
      const reason = error instanceof AiProviderError ? error.reason : undefined;
      if ((reason !== 'temperature' && reason !== 'effort') || rejected?.has(reason)) throw error;
      rejectedSettings.set(key, new Set([...(rejected ?? []), reason]));
    }
  }
}

async function callProviderOnce(input: ProviderCallInput): Promise<ProviderTurnResult> {
  switch (input.provider) {
    case 'openai':
      return callOpenAiCompatible(input, {
        url: 'https://api.openai.com/v1/chat/completions',
      });
    case 'openrouter':
      return callOpenAiCompatible(input, {
        url: 'https://openrouter.ai/api/v1/chat/completions',
        extraHeaders: {
          'X-Title': 'Orcamentos Tematicos do Acre',
        },
      });
    case 'gemini':
      return callGemini(input);
    case 'anthropic':
      return callAnthropic(input);
  }
}
