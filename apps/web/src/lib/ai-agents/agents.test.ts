import { existsSync } from 'node:fs';
import { mkdtemp, readdir, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import type { AssistantProgressEvent } from '@/lib/ai-assistant/types';

vi.mock('server-only', () => ({}));
const fake = fileURLToPath(new URL('./__fixtures__/fake-agent.mjs', import.meta.url));
// O arquivo "instalado" é este teste; quem roda no lugar dele é o agente de mentira.
vi.mock('node:child_process', async (original) => {
  const real = await original<typeof import('node:child_process')>();
  return { ...real, spawn: (_file: string, args: string[], options: object) => real.spawn(process.execPath, [fake, ...args], options) };
});

vi.mock('@/lib/prisma', () => ({
  prisma: { user: { findUnique: async ({ where }: { where: { id: string } }) => ({ email: `${where.id}@exemplo.test`, active: where.id !== 'inativa' }) } },
}));

import { agentModels, agentsFor, describeAccount, enabledAgents, listAccounts, removeAccounts, requireAccount, startLogin } from './accounts';
import { openMcpServer } from './mcp-server';
import { accountHome } from './process';
import { runAgent, transcript, type RunAgentOptions } from './run';

const shared = globalThis as { __agentAccounts?: Record<string, Map<string, unknown>> };
const AGENT = 'codex-cli';
let root: string;

async function useFolder(name: string) {
  root = await mkdtemp(path.join(os.tmpdir(), name));
  vi.stubEnv('ASSISTANT_AGENTS_DIR', root);
  Object.values(shared.__agentAccounts!).forEach((map) => map.clear());
}
async function connect(userId: string) {
  await startLogin(userId, AGENT);
  await vi.waitFor(async () => expect((await describeAccount(userId, AGENT)).connected).toBe(true), { timeout: 9000, interval: 200 });
}
const question = (userId: string, patch: Partial<RunAgentOptions> = {}): RunAgentOptions => ({
  userId,
  agent: AGENT,
  model: 'auto',
  systemPrompt: 'Sistema',
  messages: [{ role: 'user', content: 'Quanto?' }],
  tools: [{ name: 'query_execution', label: 'Execução', description: '', parameters: { type: 'object', properties: {} } }],
  executeTool: async () => ({ data: { dono: userId }, summary: '1 linha' }),
  onProgress: () => {},
  signal: new AbortController().signal,
  ...patch,
});

beforeAll(() => {
  vi.stubEnv('ASSISTANT_AGENTS', 'codex-cli, inexistente');
  vi.stubEnv('ASSISTANT_CODEX_PATH', fileURLToPath(import.meta.url));
  vi.stubEnv('DATABASE_URL', 'postgres://segredo');
});
beforeEach(() => useFolder('agentes-'));
afterAll(() => vi.unstubAllEnvs());

describe('contas separadas por usuário', () => {
  it('nada fica ligado sem o servidor liberar', () => {
    expect(enabledAgents()).toEqual(['codex-cli']);
    vi.stubEnv('ASSISTANT_AGENTS', '');
    expect(enabledAgents()).toEqual([]);
    vi.stubEnv('ASSISTANT_AGENTS', 'codex-cli');
  });

  it('o Claude só aparece para quem está na lista', async () => {
    vi.stubEnv('ASSISTANT_AGENTS', 'codex-cli,claude-cli');
    expect(await agentsFor('ana')).toEqual(['codex-cli']);
    vi.stubEnv('ASSISTANT_CLAUDE_USERS', 'Ana@exemplo.test, inativa@exemplo.test');
    expect(await agentsFor('ana')).toContain('claude-cli');
    expect(await agentsFor('inativa')).toEqual(['codex-cli']);
    expect((await listAccounts('bia')).map((account) => account.agent)).toEqual(['codex-cli']);
    await expect(requireAccount('bia', 'claude-cli')).rejects.toMatchObject({ status: 403 });
    vi.stubEnv('ASSISTANT_CLAUDE_USERS', '');
    vi.stubEnv('ASSISTANT_AGENTS', 'antigravity-cli');
    expect(await agentsFor('bia')).toEqual(['antigravity-cli']);
    vi.stubEnv('ASSISTANT_ANTIGRAVITY_USERS', 'ana@exemplo.test');
    expect(await agentsFor('ana')).toEqual(['antigravity-cli']);
    expect(await agentsFor('bia')).toEqual([]);
    vi.stubEnv('ASSISTANT_ANTIGRAVITY_USERS', undefined);
    vi.stubEnv('ASSISTANT_AGENTS', 'codex-cli');
  });

  it('a conta de uma pessoa não serve a outra', async () => {
    await connect('ana');
    expect((await describeAccount('bia', AGENT)).connected).toBe(false);
    await expect(runAgent(question('bia'))).rejects.toMatchObject({ status: 401 });

    await connect('bia');
    const [ana, bia] = await Promise.all([runAgent(question('ana')), runAgent(question('bia'))]);
    const seen = [ana, bia].map((result) => JSON.parse(result.reply));
    expect(seen[0].login).not.toBe(seen[1].login);
    expect(seen.map((item) => item.result)).toEqual(['{"dono":"ana"}', '{"dono":"bia"}']);

    await removeAccounts('ana');
    expect(existsSync(accountHome('ana', AGENT))).toBe(false);
    expect((await describeAccount('ana', AGENT, true)).connected).toBe(false);
    expect((await describeAccount('bia', AGENT, true)).connected).toBe(true);
  }, 30_000);

  it('bloqueia o agente que guarda o login fora da pasta', async () => {
    await useFolder('agentes-vaza-');
    await startLogin('ana', AGENT);
    await vi.waitFor(async () => expect((await describeAccount('bia', AGENT, true)).problem).toMatch(/não separa/), { timeout: 9000, interval: 200 });
    await expect(requireAccount('ana', AGENT)).rejects.toMatchObject({ status: 503 });
  }, 15_000);
});

it('sem conseguir verificar, não usa a conta nem começa outro login', async () => {
  await useFolder('agentes-confuso-');
  await startLogin('ana', AGENT);
  expect(await describeAccount('ana', AGENT)).toMatchObject({ connected: false, login: null, problem: expect.stringMatching(/verificar/) });
}, 15_000);

describe('pergunta pelo agente', () => {
  it('acompanha as consultas, não vaza segredos e não deixa restos', async () => {
    await connect('ana');
    const events: AssistantProgressEvent[] = [];
    const result = await runAgent(question('ana', { onProgress: (event) => events.push(event) }));
    const seen = JSON.parse(result.reply);
    expect(seen.env).not.toContain('DATABASE_URL');
    expect(seen.cwd).toContain('perguntas');
    expect(await readdir(path.join(accountHome('ana', AGENT), 'perguntas'))).toEqual([]);
    expect(events.map((event) => event.type)).toEqual(['thinking', 'thought', 'tool-start', 'tool-end', 'thinking', 'thought']);
    expect(result).toMatchObject({ usage: { inputTokens: 10, outputTokens: 5 }, toolTrace: [{ label: 'Execução', ok: true }] });
    expect((await agentModels('ana', AGENT)).map((model) => model.id)).toEqual(['auto', 'gpt-x']);
  }, 15_000);

  it('parar encerra o programa e libera a próxima pergunta', async () => {
    await connect('ana');
    const abort = new AbortController();
    const slow = runAgent(question('ana', { messages: [{ role: 'user', content: 'demore' }], signal: abort.signal }));
    slow.catch(() => {});
    await expect(runAgent(question('ana'))).rejects.toMatchObject({ status: 429 });
    setTimeout(() => abort.abort(), 600);
    await expect(slow).rejects.toThrow();
    await expect(runAgent(question('ana'))).resolves.toBeTruthy();
  }, 20_000);

  it('leva a conversa e corta as falas mais antigas', () => {
    const text = transcript([
      { role: 'user', content: 'a'.repeat(130_000) },
      { role: 'assistant', content: 'Foram 10.' },
      { role: 'user', content: 'E em 2025?' },
    ]);
    expect(text).toBe('Conversa até aqui:\n\nAssistente: Foram 10.\n\nPergunta atual:\n\nE em 2025?');
  });
});

it('as consultas só respondem a quem tem o segredo', async () => {
  const server = await openMcpServer([], async () => ({ content: '', isError: false }));
  const wrong = await fetch(new URL('/outro', server.url), { method: 'POST', body: '{}' });
  const unknown = await fetch(server.url, { method: 'POST', body: '{"jsonrpc":"2.0","id":1,"method":"x"}' });
  expect(wrong.status).toBe(404);
  expect((await unknown.json()).error.code).toBe(-32601);
  expect((await fetch(server.url)).status).toBe(405);
  server.close();
  await expect(fetch(server.url)).rejects.toThrow();
});

afterAll(() => rm(root, { recursive: true, force: true }));
