import { groupByEffort } from '@/lib/ai-assistant/model-efforts';
import { IMAGE_TYPE } from '@/lib/ai-assistant/images';
import type { AiAgentId, AiModelOption, AiReasoningEffort } from '@/lib/ai-assistant/types';

/**
 * O que muda de um agente para outro: argumentos, situação do login e leitura da saída.
 * Puro, para ser testado sem os programas. Contratos trazidos do Marginalia, conferidos lá
 * com Claude Code 2.1, Codex 0.162 e Antigravity 1.5.
 */

/** Sem `--model`: responde o modelo que o plano da pessoa usa por padrão. */
export const PLAN_DEFAULT_MODEL = 'auto';
export const MCP_NAME = 'orcamento';

type Json = Record<string, unknown>;
const isObject = (value: unknown): value is Json => typeof value === 'object' && value !== null && !Array.isArray(value);
const child = (value: Json, key: string): Json => (isObject(value[key]) ? (value[key] as Json) : {});
const text = (value: unknown): string => (typeof value === 'string' ? value : '');
const count = (value: unknown): number => (typeof value === 'number' && value > 0 ? value : 0);

/* ── Login ── */

export interface LoginStatus {
  connected: boolean;
  /** E-mail ou plano, para a pessoa conferir que a conta é a dela. */
  account: string | null;
}

export const STATUS_ARGS: Record<AiAgentId, string[]> = {
  'claude-cli': ['auth', 'status', '--json'],
  'codex-cli': ['login', 'status'],
  // Não há comando de situação: a lista de modelos só sai com login, e não gasta cota.
  'antigravity-cli': ['models'],
};

/** Lança quando a saída não diz nem que sim nem que não: dúvida não pode virar "desconectada". */
export function parseLoginStatus(agent: AiAgentId, stdout: string, stderr = ''): LoginStatus {
  const all = `${stdout}\n${stderr}`;
  const unclear = () => new Error(`situação de login não reconhecida: ${all.trim().slice(0, 200)}`);
  if (agent === 'claude-cli') {
    const status = JSON.parse(stdout) as Json;
    if (typeof status.loggedIn !== 'boolean') throw unclear();
    // Outra forma de login cobraria a API, não a assinatura.
    const connected = status.loggedIn && status.authMethod === 'claude.ai';
    const account = [text(status.email), text(status.subscriptionType)].filter(Boolean).join(', ');
    return { connected, account: connected && account ? account : null };
  }
  if (agent === 'codex-cli') {
    if (!/logged in/i.test(all)) throw unclear();
    return { connected: /logged in using chatgpt/i.test(all) && !/not logged in/i.test(all), account: null };
  }
  if (parseAntigravityModels(stdout).length > 0) return { connected: true, account: null };
  if (!/sign in|signed out|not signed|authentication required|unauthenticated|log ?in to/i.test(all)) throw unclear();
  return { connected: false, account: null };
}

// eslint-disable-next-line no-control-regex
const plainScreen = (raw: string) => raw.replace(/\x1b\][^\x07\x1b]*(\x07|\x1b\\)/g, '').replace(/\x1b\[[0-9;?<>=]*[A-Za-z]/g, ' ');

/** Endereço (e código, no Codex) que o programa mostra durante o login. */
export function parseLoginScreen(agent: AiAgentId, raw: string): { url: string; code: string | null } | null {
  const screen = plainScreen(raw);
  if (agent === 'codex-cli') {
    const url = /https:\/\/auth\.openai\.com\/[^\s]+/.exec(screen)?.[0];
    const code = /\b([A-Z0-9]{4}-[A-Z0-9]{4,6})\b/.exec(screen)?.[1];
    return url && code ? { url, code } : null;
  }
  const address =
    agent === 'claude-cli'
      ? 'https://claude\\.(?:ai|com)/(?:[a-z]+/)?oauth/authorize'
      : 'https://accounts\\.google\\.com/';
  // O hiperlink do terminal traz o endereço inteiro; o texto visível pode vir quebrado.
  // Só vale com o fim à vista: a tela chega em pedaços.
  // eslint-disable-next-line no-control-regex
  const link = new RegExp(`\\x1b\\]8;[^;\\x07\\x1b]*;(${address}[^\\x07\\x1b\\s]+)(?=[\\x07\\x1b])`).exec(raw)?.[1];
  if (link) return { url: link, code: null };
  const visible = new RegExp(`${address}\\S+`).exec(screen)?.[0];
  const complete = agent === 'claude-cli' ? screen.includes('Paste code') : visible?.includes('&state=');
  return visible && complete ? { url: visible, code: null } : null;
}

export const asksLoginMethod = (raw: string) => plainScreen(raw).includes('Select login method');

/* ── Modelos ── */

/** O programa não lista modelos; estes apelidos seguem a versão mais nova de cada linha. */
export const CLAUDE_MODELS: AiModelOption[] = [
  { id: 'opus', label: 'Claude Opus (mais recente)', evergreen: true },
  { id: 'sonnet', label: 'Claude Sonnet (mais recente)', evergreen: true },
  { id: 'haiku', label: 'Claude Haiku (mais recente)', evergreen: true },
  { id: 'fable', label: 'Claude Fable (mais recente)', evergreen: true },
];

export function parseCodexModels(stdout: string): AiModelOption[] {
  try {
    const data = JSON.parse(stdout.slice(stdout.indexOf('{'))) as { models?: Json[] };
    return (data.models ?? [])
        .filter((model) => model.visibility === 'list' && text(model.slug))
        .sort((a, b) => (Number(a.priority) || 999) - (Number(b.priority) || 999))
        .map((model) => ({ id: text(model.slug), label: text(model.display_name) || text(model.slug) }));
  } catch {
    return [];
  }
}

/** Uma linha `id<TAB>nome` por modelo e nível de esforço, que aqui viram um modelo só. */
export function parseAntigravityModels(stdout: string): AiModelOption[] {
  const models = stdout
    .split(/\r?\n/)
    .map((line) => line.split('\t'))
    .filter(([id, label]) => label && /^[\w.:/-]+$/.test(id!))
    .map(([id, label]) => ({ id: id!, label: label!.trim(), supportsReasoning: false }));
  return groupByEffort(models);
}

/* ── Argumentos ── */

/**
 * Tudo o que dá ao Codex acesso ao servidor ou à internet. Só vão os nomes que a versão
 * instalada conhece: um desconhecido faz o programa recusar a chamada. `code_mode_host`
 * fica de fora de propósito: é por ele que o Codex chama as consultas.
 */
const CODEX_DISABLED = [
  'shell_tool', 'unified_exec', 'unified_exec_tty', 'unified_exec_zsh_fork', 'shell_snapshot', 'shell_snapshot_v2',
  'shell_zsh_fork', 'apply_patch_freeform', 'multi_agent', 'multi_agent_v2', 'sleep_tool', 'view_image', 'image_generation',
  'goals', 'hooks', 'plugin_hooks', 'plugins', 'apps', 'tool_suggest', 'browser_use', 'browser_use_external',
  'browser_use_full_cdp_access', 'browser_annotation_api', 'in_app_browser', 'computer_use', 'skill_search',
  'skill_mcp_dependency_install', 'workspace_dependencies', 'worktrees', 'remote_plugin', 'remote_control', 'plugin_sharing',
  'in_app_local_automation', 'realtime_conversation', 'js_repl', 'standalone_web_search', 'web_search_request',
  'web_search_cached', 'memories', 'artifact',
];

export const parseCodexFeatures = (stdout: string) =>
  stdout
    .split(/\r?\n/)
    .map((line) => line.trim().split(/\s+/)[0] ?? '')
    .filter((name) => /^[a-z0-9_]+$/.test(name));

/**
 * O catálogo do Codex com as ferramentas de cada modelo cortadas. Os modelos novos ganham a
 * edição de arquivos por aqui, mesmo com o recurso desligado; e, com busca de ferramentas, as
 * consultas do orçamento chegariam escondidas. `null`: formato desconhecido, melhor não usar.
 */
export function restrictCodexCatalog(stdout: string): string | null {
  try {
    const data = JSON.parse(stdout.slice(stdout.indexOf('{'))) as { models?: Json[] };
    if (!data.models?.length) return null;
    const models = data.models.map((model) => ({
      ...model,
      shell_type: 'disabled',
      apply_patch_tool_type: null,
      supports_search_tool: false,
      experimental_supported_tools: [],
      multi_agent_version: null,
    }));
    return JSON.stringify({ models });
  } catch {
    return null;
  }
}

export interface AgentCall {
  model: string;
  effort?: AiReasoningEffort;
  system: string;
  prompt: string;
  /** Anexadas à conversa, em JPEG e base64, na ordem em que o texto as numera. */
  images?: string[];
  mcpUrl: string;
  /** Pasta só desta pergunta, apagada no fim. */
  runDir: string;
  timeoutMs: number;
  /** Só no Codex: os recursos que a versão conhece e o catálogo restrito. */
  codex?: { features: string[]; catalog: string };
}

export interface AgentInvocation {
  args: string[];
  stdin: string;
  /** Arquivos a gravar em `runDir` antes de começar. */
  files: Record<string, string | Buffer>;
}

export function buildInvocation(agent: AiAgentId, call: AgentCall): AgentInvocation {
  const model = call.model === PLAN_DEFAULT_MODEL ? [] : ['--model', call.model];
  const effort = call.effort && call.effort !== 'auto' ? call.effort : null;
  const file = (name: string) => `${call.runDir}/${name}`;
  const images = call.images ?? [];
  if (agent === 'claude-cli') {
    return {
      args: [
        '-p', '--output-format', 'stream-json', '--verbose', '--input-format', images.length > 0 ? 'stream-json' : 'text', ...model,
        ...(effort ? ['--effort', effort] : []),
        '--system-prompt-file', file('system.md'),
        // Nenhuma ferramenta do programa (terminal, arquivos, internet) nem configuração de fora.
        '--tools', '', '--setting-sources', '', '--strict-mcp-config', '--mcp-config', file('mcp.json'),
        '--allowedTools', `mcp__${MCP_NAME}`, '--permission-mode', 'dontAsk', '--max-turns', '16', '--no-session-persistence',
      ],
      stdin:
        images.length > 0
          ? `${JSON.stringify({
              type: 'user',
              message: {
                role: 'user',
                content: [
                  ...images.flatMap((data, i) => [
                    { type: 'text', text: `Imagem ${i + 1}:` },
                    { type: 'image', source: { type: 'base64', media_type: IMAGE_TYPE, data } },
                  ]),
                  { type: 'text', text: call.prompt },
                ],
              },
            })}\n`
          : call.prompt,
      files: {
        'system.md': call.system,
        'mcp.json': JSON.stringify({ mcpServers: { [MCP_NAME]: { type: 'http', url: call.mcpUrl } } }),
      },
    };
  }
  if (agent === 'codex-cli') {
    if (!call.codex) throw new Error('Codex sem as restrições.');
    const known = new Set(call.codex.features);
    return {
      args: [
        // Antes de outra opção: `--image` aceita vários nomes e engoliria o `-` do fim.
        'exec', ...images.flatMap((_, i) => ['--image', file(`imagem-${i + 1}.jpg`)]), '--json', '--ephemeral', '--skip-git-repo-check', '--ignore-user-config', '--ignore-rules',
        '--sandbox', 'read-only', '--cd', call.runDir, ...model,
        '-c', `model_instructions_file=${JSON.stringify(file('system.md'))}`, '-c', 'web_search="disabled"',
        '-c', `model_catalog_json=${JSON.stringify(file('models.json'))}`,
        ...(effort ? ['-c', `model_reasoning_effort="${effort}"`] : []),
        ...CODEX_DISABLED.filter((name) => known.has(name)).flatMap((name) => ['--disable', name]),
        '-c', `mcp_servers.${MCP_NAME}.url=${JSON.stringify(call.mcpUrl)}`,
        '-c', `mcp_servers.${MCP_NAME}.default_tools_approval_mode="approve"`,
        '-',
      ],
      stdin: call.prompt,
      files: {
        'system.md': call.system,
        'models.json': call.codex.catalog,
        ...Object.fromEntries(images.map((data, i) => [`imagem-${i + 1}.jpg`, Buffer.from(data, 'base64')])),
      },
    };
  }
  return {
    args: [
      '--agent', MCP_NAME, '--sandbox', '--disable-slash-commands',
      // O servidor compartilhado do programa atenderia várias pessoas pelo mesmo processo.
      '--no-server',
      // Sem isto as consultas são negadas em silêncio; a proteção é a lista vazia de ferramentas do agente.
      '--dangerously-skip-permissions',
      '--input-format', 'stream-json', '--output-format', 'stream-json', ...model,
      '--print-timeout', `${Math.ceil(call.timeoutMs / 1000)}s`,
    ],
    stdin: `${JSON.stringify({ event: 'user', message: { role: 'user', content: call.prompt } })}\n`,
    files: {
      [`.agents/agents/${MCP_NAME}.md`]: `---\nname: ${MCP_NAME}\ndescription: Consulta ao orçamento\ntools: []\ncommandExecutionPolicy: "off"\n---\n\n${call.system}\n`,
      '.agents/mcp_config.json': JSON.stringify({ mcpServers: { [MCP_NAME]: { serverUrl: call.mcpUrl } } }),
    },
  };
}

/* ── Saída ── */

export interface AgentOutput {
  /** Falas do agente, na ordem; a última é a resposta. */
  messages: string[];
  finished: boolean;
  error: string | null;
  usage: { inputTokens: number; outputTokens: number };
}

/** Junta as linhas da saída e interpreta cada uma quando se completa. */
export function createOutputReader(agent: AiAgentId): { push: (chunk: string) => void; end: () => AgentOutput; output: AgentOutput } {
  const output: AgentOutput = { messages: [], finished: false, error: null, usage: { inputTokens: 0, outputTokens: 0 } };
  let pending = '';
  let step: unknown = null;
  const say = (message: string) => {
    if (message.trim()) output.messages.push(message.trim());
  };
  const blocks = (content: unknown) =>
    Array.isArray(content) ? content.filter((b) => isObject(b) && b.type === 'text').map((b) => text((b as Json).text)).join('') : '';

  function claude(event: Json) {
    if (event.type === 'assistant') {
      const said = blocks(child(event, 'message').content);
      if (text(event.error)) output.error = `${text(event.error)} ${said}`;
      else say(said);
    } else if (event.type === 'rate_limit_event' && child(event, 'rate_limit_info').status === 'rejected') {
      output.error = 'rate_limit';
    } else if (event.type === 'result') {
      const usage = child(event, 'usage');
      output.usage = {
        inputTokens: count(usage.input_tokens) + count(usage.cache_creation_input_tokens) + count(usage.cache_read_input_tokens),
        outputTokens: count(usage.output_tokens),
      };
      if (event.subtype === 'success' && event.is_error !== true) {
        output.finished = true;
        output.error = null;
        if (output.messages.at(-1) !== text(event.result).trim()) say(text(event.result));
      } else {
        output.error ??= text(event.result) || text(event.subtype) || 'falha';
      }
    }
  }
  function codex(event: Json) {
    const item = child(event, 'item');
    if (event.type === 'item.completed' && item.type === 'agent_message') say(text(item.text));
    else if (event.type === 'turn.completed') {
      const usage = child(event, 'usage');
      output.usage = { inputTokens: count(usage.input_tokens), outputTokens: count(usage.output_tokens) };
      output.finished = true;
    } else if (event.type === 'turn.failed') output.error = text(child(event, 'error').message) || 'falha';
    else if (event.type === 'error') output.error = text(event.message) || 'falha';
  }
  function antigravity(event: Json) {
    if (event.event === 'step_update') {
      const update = child(event, 'step_update');
      const delta = text(update.text_delta);
      if (update.step_type !== 'agent_response' || !delta) return;
      if (update.step_index !== step || output.messages.length === 0) output.messages.push('');
      step = update.step_index;
      output.messages[output.messages.length - 1] += delta;
    } else if (event.event === 'result') {
      const result = child(event, 'result');
      const usage = child(result, 'usage');
      output.usage = { inputTokens: count(usage.input_tokens), outputTokens: count(usage.output_tokens) };
      if (result.status === 'SUCCESS' && !text(result.error)) {
        output.finished = true;
        if (!output.messages.some((message) => message.trim())) say(text(result.response));
      } else output.error = text(result.error) || text(result.status) || 'falha';
    }
  }
  const read = agent === 'claude-cli' ? claude : agent === 'codex-cli' ? codex : antigravity;
  const line = (raw: string) => {
    if (!raw.trim().startsWith('{')) return;
    let event: unknown;
    try {
      event = JSON.parse(raw);
    } catch {
      return;
    }
    if (isObject(event)) read(event);
  };
  return {
    output,
    push(chunk) {
      const lines = (pending + chunk).split('\n');
      pending = lines.pop()!;
      lines.forEach(line);
    },
    end() {
      line(pending);
      pending = '';
      output.messages = output.messages.map((message) => message.trim()).filter(Boolean);
      return output;
    },
  };
}

/** O motivo em português; o texto cru do programa fica só no registro do servidor. */
export function explainFailure(label: string, detail: string): string {
  if (/rate.?limit|usage limit|quota|resource.?exhausted|too many requests|\b429\b|hit your .*limit/i.test(detail)) {
    return `O limite de uso do seu plano do ${label} foi atingido. Espere a renovação ou troque de modelo.`;
  }
  if (/model.{0,60}(not found|not available|not supported|does not exist|unavailable|invalid)|model_not_found|(invalid|unknown) model/i.test(detail)) {
    return `Este modelo não está disponível no seu plano do ${label}. Escolha outro.`;
  }
  if (/not logged in|authentication|unauthenticated|unauthorized|\b401\b|sign in|log ?in again|token.{0,20}(expired|invalid|revoked)/i.test(detail)) {
    return `Sua conta do ${label} não está mais valendo. Nas configurações, desconecte e conecte de novo.`;
  }
  if (/overloaded/i.test(detail)) return `O ${label} está sobrecarregado agora. Tente de novo em instantes.`;
  return `O ${label} não conseguiu responder. Tente de novo.`;
}
