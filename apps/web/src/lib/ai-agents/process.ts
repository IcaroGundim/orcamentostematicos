import 'server-only';

import { spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync } from 'node:fs';
import { mkdir } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import type { AiAgentId } from '@/lib/ai-assistant/types';

/**
 * Processos dos agentes, com uma pasta de credenciais por usuário do Orçamentos.
 * O login de cada um fica nos arquivos do próprio programa: este código nunca os lê.
 */

const BINARIES: Record<AiAgentId, { command: string; env: string }> = {
  'claude-cli': { command: 'claude', env: 'ASSISTANT_CLAUDE_PATH' },
  'codex-cli': { command: 'codex', env: 'ASSISTANT_CODEX_PATH' },
  'antigravity-cli': { command: 'agy', env: 'ASSISTANT_AGY_PATH' },
};

/** Só isto passa ao agente. Lista do que entra, e não do que sai: o banco e as chaves do servidor ficam fora. */
const PASSED_ENV = ['PATH', 'LANG', 'LC_ALL', 'TZ', 'SSL_CERT_FILE', 'SSL_CERT_DIR', 'NODE_EXTRA_CA_CERTS', 'HTTPS_PROXY', 'HTTP_PROXY', 'SystemRoot', 'ComSpec', 'PATHEXT'];

const KILL_GRACE_MS = 5_000;
const MAX_CAPTURE = 4_000_000;

/** Fora da pasta do projeto: a publicação troca o código e não pode levar os logins junto. */
export function agentsRoot(): string {
  const configured = process.env.ASSISTANT_AGENTS_DIR?.trim();
  return configured || path.join(/* turbopackIgnore: true */ os.homedir(), '.orcamento-agentes');
}

export function accountHome(userId: string, agent: AiAgentId): string {
  const owner = createHash('sha256').update(userId).digest('hex').slice(0, 32);
  return path.join(/* turbopackIgnore: true */ agentsRoot(), 'contas', owner, agent);
}

export async function ensureHome(home: string): Promise<string> {
  await mkdir(home, { recursive: true, mode: 0o700 });
  return home;
}

export function findBinary(agent: AiAgentId): string | null {
  const { command, env } = BINARIES[agent];
  const configured = process.env[env]?.trim();
  if (configured) return existsSync(/* turbopackIgnore: true */ configured) ? configured : null;
  const names = process.platform === 'win32' ? [`${command}.exe`] : [command];
  const folders = [
    ...(process.env.PATH ?? '').split(path.delimiter),
    path.join(/* turbopackIgnore: true */ os.homedir(), '.local', 'bin'),
    '/usr/local/bin',
  ].filter(Boolean);
  for (const folder of folders) {
    for (const name of names) {
      const file = path.join(/* turbopackIgnore: true */ folder, name);
      if (existsSync(/* turbopackIgnore: true */ file)) return file;
    }
  }
  return null;
}

export function agentEnv(home: string): NodeJS.ProcessEnv {
  const env: Record<string, string> = {};
  for (const name of PASSED_ENV) {
    const value = process.env[name];
    if (value) env[name] = value;
  }
  return {
    ...env,
    // As consultas do orçamento chegam por 127.0.0.1 e não podem passar pelo proxy.
    NO_PROXY: [process.env.NO_PROXY, '127.0.0.1', 'localhost'].filter(Boolean).join(','),
    HOME: home,
    USERPROFILE: home,
    XDG_CONFIG_HOME: path.join(home, '.config'),
    XDG_DATA_HOME: path.join(home, '.local', 'share'),
    XDG_CACHE_HOME: path.join(home, '.cache'),
    // Sem cofre do sistema: ele é um só para o servidor inteiro e misturaria as contas.
    DBUS_SESSION_BUS_ADDRESS: 'unix:path=/dev/null',
    CLAUDE_CONFIG_DIR: path.join(home, 'claude'),
    CODEX_HOME: path.join(home, 'codex'),
    DISABLE_AUTOUPDATER: '1',
    NO_COLOR: '1',
  } as unknown as NodeJS.ProcessEnv;
}

export interface AgentProcess {
  write: (text: string) => void;
  kill: () => void;
  done: Promise<{ code: number | null; stdout: string; stderr: string; failure: string | null }>;
}

/** Sem shell: nada do que a pessoa escreve vira comando. */
export function startProcess(
  file: string,
  args: string[],
  options: { home: string; cwd?: string; env?: Record<string, string>; stdin?: string; keepStdin?: boolean; timeoutMs: number; signal?: AbortSignal; onOutput?: (text: string) => void },
): AgentProcess {
  const group = process.platform !== 'win32';
  const child = spawn(/* turbopackIgnore: true */ file, args, {
    cwd: options.cwd ?? options.home,
    env: { ...agentEnv(options.home), ...options.env } as NodeJS.ProcessEnv,
    windowsHide: true,
    // Grupo próprio: encerrar leva junto o que o agente abriu.
    detached: group,
    stdio: ['pipe', 'pipe', 'pipe'],
  });
  const out: string[] = [];
  let outSize = 0;
  let stderr = '';
  let failure: string | null = null;
  let closed = false;

  const send = (signal: NodeJS.Signals) => {
    if (closed || child.pid === undefined) return;
    try {
      if (group) process.kill(-child.pid, signal);
      else child.kill(signal);
    } catch {
      // já terminou
    }
  };
  let force: ReturnType<typeof setTimeout> | undefined;
  const kill = () => {
    send('SIGTERM');
    force ??= setTimeout(() => send('SIGKILL'), KILL_GRACE_MS);
  };
  const timer = setTimeout(() => {
    failure = 'timeout';
    kill();
  }, options.timeoutMs);
  options.signal?.addEventListener('abort', kill, { once: true });
  if (options.signal?.aborted) kill();

  child.stdout.setEncoding('utf8');
  child.stderr.setEncoding('utf8');
  child.stdout.on('data', (text: string) => {
    if (outSize < MAX_CAPTURE) out.push(text);
    outSize += text.length;
    options.onOutput?.(text);
  });
  child.stderr.on('data', (text: string) => {
    if (stderr.length < 20_000) stderr += text;
    if (options.keepStdin) options.onOutput?.(text);
  });
  child.stdin.on('error', () => {}); // saiu antes de ler
  if (!options.keepStdin) child.stdin.end(options.stdin ?? '');

  const done = new Promise<Awaited<AgentProcess['done']>>((resolve) => {
    const finish = (code: number | null) => {
      if (closed) return;
      closed = true;
      clearTimeout(timer);
      clearTimeout(force);
      options.signal?.removeEventListener('abort', kill);
      resolve({ code, stdout: out.join(''), stderr, failure });
    };
    child.on('error', (error) => {
      failure = error.message;
      finish(null);
    });
    child.on('close', finish);
  });
  return { write: (text) => void child.stdin.write(text), kill, done };
}

export const runProcess = (file: string, args: string[], home: string, timeoutMs = 30_000) =>
  startProcess(file, args, { home, timeoutMs }).done;
