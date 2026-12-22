import 'server-only';

import { existsSync } from 'node:fs';
import { rm } from 'node:fs/promises';
import path from 'node:path';
import { AI_AGENT_IDS, AI_PROVIDERS, type AgentAccountDto, type AgentLoginDto, type AiAgentId, type AiModelOption } from '@/lib/ai-assistant/types';
import { AiProviderError } from '@/lib/ai-assistant/providers';
import { prisma } from '@/lib/prisma';
import { accountHome, agentsRoot, ensureHome, findBinary, runProcess, startProcess, type AgentProcess } from './process';
import { asksLoginMethod, CLAUDE_MODELS, parseAntigravityModels, parseCodexFeatures, parseCodexModels, restrictCodexCatalog, parseLoginScreen, parseLoginStatus, STATUS_ARGS, type LoginStatus } from './protocols';

/** Contas dos agentes: cada usuário do Orçamentos conecta a própria e só ele a usa. */

const LOGIN_TTL_MS = 15 * 60_000;
const LOGIN_SCREEN_WAIT_MS = 25_000;
const CODE_WAIT_MS = 60_000;
const POLL_MS = 3_000;
const STATUS_TTL_MS = 60_000;
const LEAK_TTL_MS = 5 * 60_000;

interface Login {
  view: AgentLoginDto;
  process: AgentProcess;
  codeSentAt: number | null;
}
interface Memory {
  logins: Map<string, Login>;
  status: Map<string, { at: number; value: Promise<LoginStatus> }>;
  leaks: Map<AiAgentId, { at: number; value: Promise<boolean> }>;
  models: Map<string, { at: number; value: AiModelOption[] }>;
  catalogs: Map<string, { at: number; value: string }>;
  features: Map<string, string[]>;
}
// Cada rota do Next pode ter a própria cópia deste módulo; o login precisa ser um só.
const shared = globalThis as typeof globalThis & { __agentAccounts?: Memory };
const memory = (shared.__agentAccounts ??= { logins: new Map(), status: new Map(), leaks: new Map(), models: new Map(), catalogs: new Map(), features: new Map() });

/** Desligado até o servidor dizer quais: `ASSISTANT_AGENTS=codex-cli,antigravity-cli`. */
export function enabledAgents(): AiAgentId[] {
  const listed = (process.env.ASSISTANT_AGENTS ?? '').split(',').map((id) => id.trim());
  return AI_AGENT_IDS.filter((id) => listed.includes(id));
}

const emailList = (value: string) => value.toLowerCase().split(',').map((email) => email.trim()).filter(Boolean);

/**
 * Os agentes liberados para esta pessoa. O Claude só vale para os e-mails de
 * `ASSISTANT_CLAUDE_USERS`; sem a lista, para ninguém: os termos da Anthropic não deixam
 * claro se ele pode ser oferecido às equipes. No Antigravity, `ASSISTANT_ANTIGRAVITY_USERS`
 * serve para testar antes de abrir; sem ela, vale para todos.
 */
export async function agentsFor(userId: string): Promise<AiAgentId[]> {
  const agents = enabledAgents();
  const limits: Partial<Record<AiAgentId, string[]>> = { 'claude-cli': emailList(process.env.ASSISTANT_CLAUDE_USERS ?? '') };
  const testers = process.env.ASSISTANT_ANTIGRAVITY_USERS;
  if (testers !== undefined) limits['antigravity-cli'] = emailList(testers);
  if (!agents.some((id) => limits[id])) return agents;
  const user = await prisma.user.findUnique({ where: { id: userId }, select: { email: true, active: true } });
  const email = user?.active ? user.email.trim().toLowerCase() : null;
  return agents.filter((id) => !limits[id] || (email !== null && limits[id].includes(email)));
}

const slot = (userId: string, agent: AiAgentId) => `${userId}:${agent}`;

async function probe(agent: AiAgentId, home: string): Promise<LoginStatus> {
  const bin = findBinary(agent);
  if (!bin) return { connected: false, account: null };
  await ensureHome(home);
  if (agent === 'codex-cli') await ensureHome(path.join(home, 'codex')); // o Codex recusa pasta inexistente
  const out = await runProcess(bin, STATUS_ARGS[agent], home);
  if (out.failure) throw new Error(out.failure);
  return parseLoginStatus(agent, out.stdout, out.stderr);
}

/**
 * Uma conta vazia não pode aparecer conectada. Se aparece, o programa guarda o login fora da
 * pasta (no cofre do sistema, por exemplo) e a conta de uma pessoa serviria a outra.
 */
function sharesLogin(agent: AiAgentId): Promise<boolean> {
  const cached = memory.leaks.get(agent);
  if (cached && Date.now() - cached.at < LEAK_TTL_MS) return cached.value;
  const home = path.join(/* turbopackIgnore: true */ agentsRoot(), 'conta-vazia', agent);
  const value = rm(home, { recursive: true, force: true })
    .then(() => probe(agent, home))
    .then((status) => status.connected);
  memory.leaks.set(agent, { at: Date.now(), value });
  value.catch(() => memory.leaks.delete(agent));
  return value;
}

function loginStatus(userId: string, agent: AiAgentId, fresh = false): Promise<LoginStatus> {
  const key = slot(userId, agent);
  const cached = memory.status.get(key);
  if (!fresh && cached && Date.now() - cached.at < STATUS_TTL_MS) return cached.value;
  const value = probe(agent, accountHome(userId, agent));
  memory.status.set(key, { at: Date.now(), value });
  value.catch(() => memory.status.delete(key));
  return value;
}

export async function describeAccount(userId: string, agent: AiAgentId, fresh = false): Promise<AgentAccountDto> {
  const base = { agent, connected: false, account: null, login: memory.logins.get(slot(userId, agent))?.view ?? null };
  if (!findBinary(agent)) return { ...base, problem: 'O programa deste agente ainda não foi instalado no servidor.' };
  try {
    if (await sharesLogin(agent)) {
      return { ...base, login: null, problem: 'Bloqueado: neste servidor, este agente não separa uma conta da outra.' };
    }
    const status = await loginStatus(userId, agent, fresh);
    return { ...base, ...status, problem: null };
  } catch (error) {
    console.error(`[agentes] situação de ${agent}:`, error);
    return { ...base, problem: 'Não foi possível verificar este agente no servidor.' };
  }
}

export const listAccounts = async (userId: string, fresh = false) =>
  Promise.all((await agentsFor(userId)).map((agent) => describeAccount(userId, agent, fresh)));

/** Porta única para usar uma conta: a do próprio usuário, conectada e isolada. */
export async function requireAccount(userId: string, agent: AiAgentId): Promise<{ bin: string; home: string }> {
  const { shortLabel: label } = AI_PROVIDERS[agent];
  if (!(await agentsFor(userId)).includes(agent)) throw new AiProviderError(agent, 403, `${label} não está liberado para você.`);
  const account = await describeAccount(userId, agent);
  if (account.problem) throw new AiProviderError(agent, 503, account.problem);
  if (!account.connected) throw new AiProviderError(agent, 401, `Conecte a sua conta do ${label} nas configurações.`);
  return { bin: findBinary(agent)!, home: accountHome(userId, agent) };
}

/* ── Conectar ── */

export function cancelLogin(userId: string, agent: AiAgentId): void {
  const login = memory.logins.get(slot(userId, agent));
  memory.logins.delete(slot(userId, agent));
  login?.process.kill();
}

const quote = (value: string) => `'${value.replaceAll("'", `'\\''`)}'`;

export async function startLogin(userId: string, agent: AiAgentId): Promise<void> {
  const key = slot(userId, agent);
  const account = await describeAccount(userId, agent, true);
  // O Codex apaga o login atual assim que outro começa.
  if (account.problem || account.connected) return;
  cancelLogin(userId, agent);
  const home = accountHome(userId, agent);
  const bin = findBinary(agent)!;
  const view: AgentLoginDto = { state: 'waiting', url: null, code: null, wantsCode: agent !== 'codex-cli', message: null };

  let file = bin;
  let args = ['login', '--device-auth'];
  if (agent !== 'codex-cli') {
    if (process.platform !== 'linux') {
      memory.logins.set(key, {
        view: { ...view, state: 'error', message: 'A conexão pela tela só funciona com o servidor em Linux.' },
        process: { write: () => {}, kill: () => {}, done: Promise.resolve({ code: 0, stdout: '', stderr: '', failure: null }) },
        codeSentAt: null,
      });
      return;
    }
    // Estes só entram por um terminal: o `script` do Linux oferece um, bem largo para o endereço não quebrar.
    const command = agent === 'claude-cli' ? `${quote(bin)} auth login --claudeai` : quote(bin);
    file = 'script';
    args = ['-qfc', `stty cols 4000 rows 50 2>/dev/null; exec ${command}`, '/dev/null'];
  }

  let screen = '';
  let choseMethod = false;
  let shown = () => {};
  const ready = new Promise<void>((resolve) => (shown = resolve));
  const running = startProcess(file, args, {
    home,
    env: { TERM: 'xterm-256color' },
    keepStdin: true,
    timeoutMs: LOGIN_TTL_MS,
    onOutput: (chunk) => {
      if (view.url || screen.length > 400_000) return;
      screen += chunk;
      if (agent === 'antigravity-cli' && !choseMethod && asksLoginMethod(screen)) {
        choseMethod = true;
        running.write('\r'); // "Google OAuth" já vem marcado
      }
      const found = parseLoginScreen(agent, screen);
      if (found) {
        Object.assign(view, found);
        shown();
      }
    },
  });
  const login: Login = { view, process: running, codeSentAt: null };
  memory.logins.set(key, login);
  const mine = () => memory.logins.get(key) === login;

  let connected = false;
  let refused = false;
  let checking = false;
  // Os programas não avisam que o login entrou, e alguns continuam abertos depois dele.
  const poll = setInterval(async () => {
    if (checking || (view.wantsCode ? login.codeSentAt === null : !view.url)) return;
    checking = true;
    connected = (await probe(agent, home).catch(() => null))?.connected ?? false;
    checking = false;
    refused = !connected && login.codeSentAt !== null && Date.now() - login.codeSentAt > CODE_WAIT_MS;
    if (connected || refused) running.kill();
  }, POLL_MS);

  void running.done.then(async (result) => {
    clearInterval(poll);
    if (!connected && mine()) connected = (await probe(agent, home).catch(() => null))?.connected ?? false;
    shown();
    // Antes do primeiro login não havia o que vazar: confere a separação agora.
    memory.leaks.delete(agent);
    memory.status.delete(key);
    memory.models.delete(key);
    if (!mine()) return;
    if (connected) {
      memory.logins.delete(key);
      return;
    }
    view.state = 'error';
    view.message = refused
      ? 'O código não foi aceito. Comece de novo e copie o código inteiro.'
      : result.failure === 'timeout'
        ? 'O tempo para conectar acabou. Comece de novo.'
        : view.url
          ? 'A conexão não foi concluída. Comece de novo.'
          : 'O agente não mostrou o endereço de login. Avise quem cuida do servidor.';
  });

  let wait: ReturnType<typeof setTimeout>;
  await Promise.race([ready, new Promise<void>((resolve) => (wait = setTimeout(resolve, LOGIN_SCREEN_WAIT_MS)))]);
  clearTimeout(wait!);
  if (!view.url) running.kill();
}

/** Devolve o motivo da recusa, ou `null` se o código foi entregue ao agente. */
export function submitLoginCode(userId: string, agent: AiAgentId, raw: string): string | null {
  const code = raw.trim();
  const login = memory.logins.get(slot(userId, agent));
  if (!/^[\x21-\x7e]{4,4096}$/.test(code)) return 'Copie só o código da página, sem espaços.';
  if (!login?.view.url || login.view.state !== 'waiting' || !login.view.wantsCode) return 'A conexão não está em andamento. Comece de novo.';
  login.process.write(code);
  setTimeout(() => login.process.write('\r'), 300);
  login.codeSentAt = Date.now();
  login.view.state = 'checking';
  return null;
}

export async function disconnect(userId: string, agent: AiAgentId): Promise<void> {
  cancelLogin(userId, agent);
  const bin = findBinary(agent);
  const home = accountHome(userId, agent);
  // Encerra também do lado do laboratório; apagar a pasta só tiraria a cópia daqui.
  if (bin && agent === 'claude-cli') await runProcess(bin, ['auth', 'logout'], home).catch(() => {});
  if (bin && agent === 'codex-cli') await runProcess(bin, ['logout'], home).catch(() => {});
  await rm(home, { recursive: true, force: true });
  memory.catalogs.delete(home);
  memory.status.delete(slot(userId, agent));
  memory.models.delete(slot(userId, agent));
}

/** Tira do servidor todas as contas de um usuário. Nunca lança: não pode impedir a exclusão dele. */
export async function removeAccounts(userId: string): Promise<void> {
  for (const agent of AI_AGENT_IDS) {
    if (existsSync(/* turbopackIgnore: true */ accountHome(userId, agent)) || memory.logins.has(slot(userId, agent))) {
      await disconnect(userId, agent).catch((error) => console.error(`[agentes] sair de ${agent}:`, error));
    }
  }
}

/* ── Modelos ── */

export async function agentModels(userId: string, agent: AiAgentId, fresh = false): Promise<AiModelOption[]> {
  const { bin, home } = await requireAccount(userId, agent);
  const key = slot(userId, agent);
  const cached = memory.models.get(key);
  if (cached && !fresh && Date.now() - cached.at < 10 * 60_000) return cached.value;
  let own = CLAUDE_MODELS;
  if (agent === 'codex-cli') own = parseCodexModels((await runProcess(bin, ['debug', 'models'], home)).stdout);
  if (agent === 'antigravity-cli') own = parseAntigravityModels((await runProcess(bin, ['models'], home)).stdout);
  const value = [...AI_PROVIDERS[agent].models, ...own];
  memory.models.set(key, { at: Date.now(), value });
  return value;
}

/** O que mantém o Codex sem terminal nem arquivos. Se algo faltar, a pergunta não é feita. */
export async function codexLimits(bin: string, home: string): Promise<{ features: string[]; catalog: string }> {
  const [features, catalog] = await Promise.all([codexFeatures(bin, home), codexCatalog(bin, home)]);
  return { features, catalog };
}

const unrestricted = () => new AiProviderError('codex-cli', 503, 'Não foi possível restringir o Codex neste servidor.');

async function codexCatalog(bin: string, home: string): Promise<string> {
  const cached = memory.catalogs.get(home);
  if (cached && Date.now() - cached.at < 10 * 60_000) return cached.value;
  const value = restrictCodexCatalog((await runProcess(bin, ['debug', 'models'], home)).stdout);
  if (!value) throw unrestricted();
  memory.catalogs.set(home, { at: Date.now(), value });
  return value;
}

async function codexFeatures(bin: string, home: string): Promise<string[]> {
  const known = memory.features.get(bin);
  if (known) return known;
  const features = parseCodexFeatures((await runProcess(bin, ['features', 'list'], home)).stdout);
  // Sem a lista não daria para desligar o terminal: melhor não responder.
  if (!features.includes('shell_tool')) throw unrestricted();
  memory.features.set(bin, features);
  // O programa se atualiza: a lista de ontem pode não valer amanhã.
  setTimeout(() => memory.features.delete(bin), 60 * 60_000).unref();
  return features;
}
