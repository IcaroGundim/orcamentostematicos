import 'server-only';

import { randomUUID } from 'node:crypto';
import { mkdir, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';
import type { RunHarnessResult, ToolExecutionOutput } from '@/lib/ai-assistant/harness';
import { IMAGE_TYPE } from '@/lib/ai-assistant/images';
import { effortFor } from '@/lib/ai-assistant/model-efforts';
import { AiProviderError } from '@/lib/ai-assistant/providers';
import { visibleArgs } from '@/lib/ai-assistant/report-spec';
import { serializeToolOutput } from '@/lib/ai-assistant/tool-output';
import {
  AI_PROVIDERS,
  type AiAgentId,
  type AiReasoningEffort,
  type AssistantProgressEvent,
  type AssistantToolDefinition,
  type ChatTurnMessage,
  type ToolTraceItem,
} from '@/lib/ai-assistant/types';
import { agentModels, codexLimits, requireAccount } from './accounts';
import { openMcpServer, type ToolReply } from './mcp-server';
import { startProcess } from './process';
import { buildInvocation, createOutputReader, explainFailure } from './protocols';

/** Um relatório pede várias consultas e um texto longo. */
const TIMEOUT_MS = 8 * 60_000;
const MAX_TOOL_CHARS = 24_000;
const MAX_HISTORY_CHARS = 120_000;
/** Cada pergunta abre um programa inteiro na VPS. */
const maxRuns = () => Number(process.env.ASSISTANT_AGENTS_MAX) || 4;
const shared = globalThis as typeof globalThis & { __agentRuns?: Set<string> };
const active = (shared.__agentRuns ??= new Set());

export interface RunAgentOptions {
  userId: string;
  agent: AiAgentId;
  model: string;
  effort?: AiReasoningEffort;
  systemPrompt: string;
  messages: ChatTurnMessage[];
  tools: AssistantToolDefinition[];
  executeTool: (name: string, args: Record<string, unknown>) => Promise<ToolExecutionOutput>;
  onProgress: (event: AssistantProgressEvent) => void;
  signal: AbortSignal;
}

/** O Antigravity só recebe texto na pergunta: as imagens chegam a ele como resultado de uma consulta. */
const IMAGES_TOOL: AssistantToolDefinition = {
  name: 'view_images',
  label: 'Imagens anexadas',
  description: 'Mostra as imagens que a pessoa anexou à conversa, na ordem em que o texto as numera. Chame antes de responder sobre elas.',
  parameters: { type: 'object', properties: {} },
};

/** Os agentes rodam sem sessão guardada: a conversa vai inteira, e as falas mais antigas saem primeiro. */
export function transcript(all: ChatTurnMessage[]): string {
  let numbered = 0;
  const messages = all.map(({ role, content, images }) => {
    if (!images) return { role, content };
    const numbers = images.map(() => `imagem ${(numbered += 1)}`).join(', ');
    return { role, content: `${content}\n[Anexo: ${numbers}]` };
  });
  const question = messages.at(-1)!.content;
  const lines: string[] = [];
  let size = 0;
  for (const message of messages.slice(0, -1).reverse()) {
    const line = `${message.role === 'user' ? 'Pessoa' : 'Assistente'}: ${message.content}`;
    size += line.length;
    if (size > MAX_HISTORY_CHARS) break;
    lines.unshift(line);
  }
  return lines.length > 0 ? `Conversa até aqui:\n\n${lines.join('\n\n')}\n\nPergunta atual:\n\n${question}` : question;
}

/** Uma pergunta respondida pelo agente da própria pessoa. O ciclo de consultas é dele; aqui só se acompanha. */
export async function runAgent(options: RunAgentOptions): Promise<RunHarnessResult> {
  const { agent, userId, onProgress: report } = options;
  const { shortLabel: label } = AI_PROVIDERS[agent];
  if (active.has(userId)) throw new AiProviderError(agent, 429, 'Você já tem uma pergunta em andamento. Espere ela terminar.');
  if (active.size >= maxRuns()) throw new AiProviderError(agent, 429, 'O servidor está ocupado com outras perguntas. Tente em instantes.');
  active.add(userId);

  const toolTrace: ToolTraceItem[] = [];
  let calls = 0;
  let running = 0;
  let round = 0;
  let thinkingSince: number | null = null;
  let told = 0;
  const reader = createOutputReader(agent);

  const think = () => {
    round += 1;
    thinkingSince = Date.now();
    report({ type: 'thinking', id: `m${round}`, closing: false });
  };
  const thought = (ok: boolean, final = false) => {
    if (thinkingSince === null) return;
    // Na conclusão, o texto é a própria resposta e chega com ela.
    const text = final ? undefined : reader.output.messages.slice(told).join('\n\n').trim() || undefined;
    told = reader.output.messages.length;
    report({ type: 'thought', id: `m${round}`, ok, durationMs: Date.now() - thinkingSince, text });
    thinkingSince = null;
  };

  let mcp: Awaited<ReturnType<typeof openMcpServer>> | null = null;
  let runDir: string | null = null;
  try {
    think();
    const { bin, home } = await requireAccount(userId, agent);
    const codex = agent === 'codex-cli' ? await codexLimits(bin, home) : undefined;
    // No Antigravity o nível faz parte do nome do modelo.
    const efforts = agent === 'antigravity-cli' ? (await agentModels(userId, agent)).find((item) => item.id === options.model)?.efforts : undefined;
    const model = efforts ? `${options.model}-${effortFor(efforts, options.effort)}` : options.model;
    const images = options.messages.flatMap((message) => message.images ?? []).map((image) => image.data);
    const byTool = agent === 'antigravity-cli' && images.length > 0;
    const tools = byTool ? [...options.tools, IMAGES_TOOL] : options.tools;
    mcp = await openMcpServer(tools, async (name, args): Promise<ToolReply> => {
      thought(true);
      calls += 1;
      running += 1;
      const id = `c${calls}`;
      const startedAt = Date.now();
      const toolLabel = tools.find((tool) => tool.name === name)?.label ?? name;
      report({ type: 'tool-start', id, name, label: toolLabel, args: visibleArgs(name, args) });
      let ok = true;
      let summary: string | undefined;
      let content: string;
      try {
        if (byTool && name === IMAGES_TOOL.name) {
          summary = images.length === 1 ? '1 imagem vista' : `${images.length} imagens vistas`;
          content = images.length === 1 ? 'A imagem 1:' : `As imagens 1 a ${images.length}, em ordem:`;
        } else {
          const result = await options.executeTool(name, args);
          content = serializeToolOutput(result.data, MAX_TOOL_CHARS);
          summary = result.summary;
        }
      } catch (error) {
        ok = false;
        summary = error instanceof Error ? error.message : 'Erro ao consultar dados do sistema.';
        content = summary;
      }
      const durationMs = Date.now() - startedAt;
      const viewed = byTool && name === IMAGES_TOOL.name;
      // Olhar o anexo não é consultar uma base.
      if (!viewed) toolTrace.push({ name, label: toolLabel, args: visibleArgs(name, args), durationMs, ok, summary });
      report({ type: 'tool-end', id, ok, durationMs, summary });
      running -= 1;
      if (running === 0) think();
      return { content, isError: !ok, ...(viewed ? { images: images.map((data) => ({ data, mimeType: IMAGE_TYPE })) } : {}) };
    });

    runDir = path.join(/* turbopackIgnore: true */ home, 'perguntas', randomUUID());
    await mkdir(runDir, { recursive: true, mode: 0o700 });
    const invocation = buildInvocation(agent, {
      model,
      effort: options.effort,
      system: `${options.systemPrompt}\n\nAs consultas citadas acima estão no servidor MCP "orcamento" e podem aparecer com o prefixo mcp__orcamento__. Use somente elas. Não descreva o que vai fazer: consulte e entregue só a resposta final.`,
      prompt: `${transcript(options.messages)}${byTool ? `\n\n[As imagens anexadas só aparecem pela consulta ${IMAGES_TOOL.name}. Chame-a primeiro.]` : ''}`,
      images,
      mcpUrl: mcp.url,
      runDir: runDir.replaceAll('\\', '/'),
      timeoutMs: TIMEOUT_MS,
      codex,
    });
    for (const [name, content] of Object.entries(invocation.files)) {
      const file = path.join(/* turbopackIgnore: true */ runDir, name);
      await mkdir(path.dirname(file), { recursive: true });
      await writeFile(file, content, { mode: 0o600 });
    }
    const result = await startProcess(bin, invocation.args, {
      home,
      cwd: runDir,
      stdin: invocation.stdin,
      timeoutMs: TIMEOUT_MS + 10_000,
      signal: options.signal,
      onOutput: reader.push,
    }).done;
    options.signal.throwIfAborted();
    const output = reader.end();
    const reply = output.messages.at(-1);
    if (!output.finished || !reply) {
      if (result.failure === 'timeout') throw new AiProviderError(agent, 504, `O ${label} demorou demais para responder. Tente uma pergunta mais específica.`);
      const detail = [output.error, result.stderr.slice(-600), result.failure].filter(Boolean).join(' | ');
      console.error(`[agentes] ${agent} (código ${result.code}):`, detail);
      throw new AiProviderError(agent, 502, explainFailure(label, detail));
    }
    thought(true, true);
    return { reply, model: options.model, toolTrace, usage: output.usage };
  } catch (error) {
    thought(false, true);
    throw error;
  } finally {
    active.delete(userId);
    mcp?.close();
    if (runDir) await rm(runDir, { recursive: true, force: true }).catch(() => {});
  }
}
