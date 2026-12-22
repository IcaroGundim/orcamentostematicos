import { describe, expect, it } from 'vitest';
import { AI_AGENT_IDS, type AiAgentId } from '@/lib/ai-assistant/types';
import { buildInvocation, createOutputReader, explainFailure, parseAntigravityModels, parseLoginScreen, parseLoginStatus, restrictCodexCatalog } from './protocols';

const read = (agent: AiAgentId, events: object[]) => {
  const reader = createOutputReader(agent);
  const all = events.map((event) => JSON.stringify(event)).join('\n');
  // Em pedaços pequenos, como chega de um processo.
  for (let i = 0; i < all.length; i += 7) reader.push(all.slice(i, i + 7));
  return reader.end();
};

describe('login', () => {
  it('só aceita a assinatura, nunca uma chave de API', () => {
    expect(parseLoginStatus('claude-cli', '{"loggedIn":true,"authMethod":"claude.ai","subscriptionType":"max"}')).toEqual({ connected: true, account: 'max' });
    expect(parseLoginStatus('claude-cli', '{"loggedIn":true,"authMethod":"api_key"}').connected).toBe(false);
    expect(parseLoginStatus('codex-cli', '', 'Logged in using ChatGPT').connected).toBe(true);
    expect(parseLoginStatus('codex-cli', '', 'Logged in using an API key').connected).toBe(false);
    expect(parseLoginStatus('codex-cli', 'Not logged in').connected).toBe(false);
  });

  it('na dúvida, falha em vez de dizer que está desconectada', () => {
    for (const agent of AI_AGENT_IDS) expect(() => parseLoginStatus(agent, 'erro de rede')).toThrow();
    expect(parseLoginStatus('claude-cli', '{"loggedIn":false}').connected).toBe(false);
    expect(parseLoginStatus('antigravity-cli', '', 'Error: Please sign in').connected).toBe(false);
  });

  it('espera o endereço chegar inteiro', () => {
    const url = 'https://claude.com/cai/oauth/authorize?code=true&state=abc';
    expect(parseLoginScreen('claude-cli', `visit: \x1b]8;;${url.slice(0, -4)}`)).toBeNull();
    expect(parseLoginScreen('claude-cli', `visit: \x1b]8;;${url}\x07${url}\x1b]8;;\x07`)).toEqual({ url, code: null });
    expect(parseLoginScreen('claude-cli', `visit: ${url}`)).toBeNull();
    expect(parseLoginScreen('claude-cli', `visit: ${url}\r\nPaste code here`)?.url).toBe(url);
    expect(parseLoginScreen('codex-cli', 'https://auth.openai.com/codex/device\n\x1b[1mABCD-12345\x1b[0m')).toEqual({ url: 'https://auth.openai.com/codex/device', code: 'ABCD-12345' });
    expect(parseLoginScreen('codex-cli', 'https://auth.openai.com/codex/device')).toBeNull();
  });
});

it('nenhum agente recebe ferramentas do servidor', () => {
  const call = { model: 'auto', effort: 'low' as const, system: 'S', prompt: 'P', mcpUrl: 'http://127.0.0.1:1/x', runDir: '/r', timeoutMs: 1000, codex: { features: ['shell_tool', 'code_mode_host'], catalog: '{}' } };
  const [codex, claude, agy] = AI_AGENT_IDS.map((agent) => buildInvocation(agent, call));
  expect(codex!.args.join(' ')).toContain('--sandbox read-only');
  expect(codex!.args.filter((_, i, all) => all[i - 1] === '--disable')).toEqual(['shell_tool']);
  expect(claude!.args[claude!.args.indexOf('--tools') + 1]).toBe('');
  expect(claude!.args).toContain('--strict-mcp-config');
  expect(agy!.files['.agents/agents/orcamento.md']).toContain('tools: []');
  for (const { args } of [codex!, claude!, agy!]) expect(args).not.toContain('--model');
});

it('o catálogo do Codex vai sem terminal nem edição de arquivos', () => {
  const model = { slug: 'x', shell_type: 'unified_exec', apply_patch_tool_type: 'freeform', supports_search_tool: true, experimental_supported_tools: ['clock'] };
  expect(JSON.parse(restrictCodexCatalog(JSON.stringify({ models: [model] }))!).models[0]).toEqual({
    slug: 'x', shell_type: 'disabled', apply_patch_tool_type: null, supports_search_tool: false, experimental_supported_tools: [], multi_agent_version: null,
  });
  expect(restrictCodexCatalog('{"outro":1}')).toBeNull();
});

describe('leitura da resposta', () => {
  it('Claude', () => {
    const say = (text: string) => ({ type: 'assistant', message: { content: [{ type: 'text', text }] } });
    const result = { type: 'result', subtype: 'success', result: 'São R$ 10.', usage: { input_tokens: 3, cache_read_input_tokens: 4, output_tokens: 2 } };
    expect(read('claude-cli', [say('Vou ver.'), say('São R$ 10.'), result])).toEqual({
      messages: ['Vou ver.', 'São R$ 10.'], finished: true, error: null, usage: { inputTokens: 7, outputTokens: 2 },
    });
    expect(read('claude-cli', [{ type: 'result', subtype: 'error_max_turns', is_error: true }])).toMatchObject({ finished: false, error: 'error_max_turns' });
  });

  it('Codex', () => {
    expect(read('codex-cli', [{ type: 'turn.failed', error: { message: 'usage limit' } }])).toMatchObject({ finished: false, error: 'usage limit' });
  });

  it('Antigravity', () => {
    const step = (step_index: number, text_delta: string) => ({ event: 'step_update', step_update: { step_type: 'agent_response', step_index, text_delta } });
    const done = { event: 'result', result: { status: 'SUCCESS', response: 'x', usage: { input_tokens: 1, output_tokens: 1 } } };
    expect(read('antigravity-cli', [step(1, 'Vou '), step(1, 'ver.'), step(3, 'São '), step(3, '10.'), done])).toMatchObject({ messages: ['Vou ver.', 'São 10.'], finished: true });
    expect(parseAntigravityModels('Fetching available models...\ngemini-x-high\tGemini X (High)\n')).toEqual([{ id: 'gemini-x', label: 'Gemini X', efforts: ['high'] }]);
  });
});

it('explica a falha sem repetir o texto do programa', () => {
  expect(explainFailure('ChatGPT', 'You hit your usage limit')).toMatch(/limite de uso/);
  expect(explainFailure('Claude', 'authentication_failed')).toMatch(/desconecte e conecte/);
  expect(explainFailure('Claude', '/srv/segredo quebrou')).not.toContain('segredo');
});
