/**
 * Mostra quais ferramentas o Codex instalado entrega ao modelo com as travas do assistente.
 * Não usa conta nem internet: um servidor local faz o papel da OpenAI. Rode a cada atualização
 * do Codex: `node scripts/prova-codex.mjs [caminho do codex]`. Com SEM_TRAVA=1 o terminal
 * precisa aparecer; é o que prova que o teste enxerga. Os argumentos repetem `protocols.ts`.
 */
import http from 'node:http';
import { spawn } from 'node:child_process';
import { mkdtempSync, mkdirSync, readFileSync, writeFileSync, rmSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
const bin = process.argv[2] ?? join(homedir(), '.local', 'bin', 'codex');
const source = readFileSync(new URL('../src/lib/ai-agents/protocols.ts', import.meta.url), 'utf8');
const list = source.match(/const CODEX_DISABLED = \[([\s\S]*?)\];/)?.[1].match(/[a-z0-9_]+/g) ?? [];
if (!list.includes('shell_tool')) throw new Error('CODEX_DISABLED não encontrada em protocols.ts');
const OFF = process.env.SEM_TRAVA ? [] : list;
const home = mkdtempSync(join(homedir(), '.prova-codex-'));
const run = join(home, 'run');
mkdirSync(run); mkdirSync(join(home, 'codex'));
const env = { PATH: process.env.PATH, SystemRoot: process.env.SystemRoot ?? '', HOME: home, USERPROFILE: home, CODEX_HOME: join(home, 'codex'), NO_PROXY: '127.0.0.1,localhost', NO_COLOR: '1' };
const call = (args, stdin = '') => new Promise((ok) => {
  const p = spawn(bin, args, { cwd: run, env }); let out = '', err = '';
  const t = setTimeout(() => p.kill(), 60000);
  p.stdout.on('data', (d) => (out += d)); p.stderr.on('data', (d) => (err += d));
  p.on('error', (e) => (err += e)); p.on('close', () => { clearTimeout(t); ok({ out, err }); });
  p.stdin.on('error', () => {}); p.stdin.end(stdin);
});
let seen = null, inside = null;
const OK = /^(exec|wait|request_user_input|message_user__request_user_input|list_mcp_resources|list_mcp_resource_templates|read_mcp_resource|consulta_teste|mcp__orcamento__consulta_teste)$/;
let bad = 0;
const server = http.createServer((q, r) => {
  let b = ''; q.on('data', (d) => (b += d)); q.on('end', () => {
    const json = (c, o) => { r.writeHead(c, { 'content-type': 'application/json' }); r.end(JSON.stringify(o)); };
    if (q.url.startsWith('/mcp')) {
      if (q.method !== 'POST') { r.writeHead(405); return r.end(); }
      const m = JSON.parse(b);
      if (m.id === undefined) { r.writeHead(202); return r.end(); }
      const result = m.method === 'initialize' ? { protocolVersion: m.params.protocolVersion, capabilities: { tools: {} }, serverInfo: { name: 'prova', version: '1' } }
        : m.method === 'tools/list' ? { tools: [{ name: 'consulta_teste', description: 'Consulta de teste', inputSchema: { type: 'object', properties: {} } }] } : {};
      return json(200, { jsonrpc: '2.0', id: m.id, result });
    }
    if (q.url.includes('/responses')) {
      let body; try { body = JSON.parse(b); } catch { body = { ilegivel: q.headers['content-encoding'] ?? 'json' }; }
      const answer = (body.input ?? []).find((i) => i.type === 'custom_tool_call_output');
      if (answer) inside = JSON.stringify(answer.output);
      else if (!seen) {
        seen = body;
        const item = { type: 'custom_tool_call', id: 'ctc_1', call_id: 'c1', name: 'exec', input: 'text("LISTA:" + ALL_TOOLS.map((t) => t.name).join(",") + ":FIM")' };
        if (/"namespace"[^{]*"functions"|"functions"[^{]*"namespace"/.test(b)) item.namespace = 'functions';
        r.writeHead(200, { 'content-type': 'text/event-stream' });
        for (const e of [{ type: 'response.created', response: { id: 'r1' } }, { type: 'response.output_item.done', output_index: 0, item }, { type: 'response.completed', response: { id: 'r1', usage: { input_tokens: 1, output_tokens: 1, total_tokens: 2 } } }]) r.write(`event: ${e.type}\ndata: ${JSON.stringify(e)}\n\n`);
        return r.end();
      }
    }
    json(400, { error: { message: 'fim da prova' } });
  });
});
await new Promise((ok) => server.listen(0, '127.0.0.1', ok));
const url = `http://127.0.0.1:${server.address().port}`;
try {
  console.log((await call(['--version'])).out.trim());
  const known = (await call(['features', 'list'])).out.split(/\r?\n/).map((l) => l.trim().split(/\s+/)[0]);
  const raw = (await call(['debug', 'models'])).out;
  const models = JSON.parse(raw.slice(raw.indexOf('{'))).models.map((m) => process.env.SEM_TRAVA ? m : ({ ...m, shell_type: 'disabled', apply_patch_tool_type: null, supports_search_tool: false, experimental_supported_tools: [], multi_agent_version: null }));
  writeFileSync(join(run, 'models.json'), JSON.stringify({ models }));
  writeFileSync(join(run, 'system.md'), 'Prova.');
  for (const m of models.filter((x) => x.visibility === 'list').slice(0, Number(process.env.MAX) || 99)) {
    seen = null; inside = null;
    const c = (v) => ['-c', v];
    const res = await call(['exec', '--json', '--ephemeral', '--skip-git-repo-check', '--ignore-user-config', '--ignore-rules', '--sandbox', 'read-only', '--cd', run, '--model', m.slug,
      ...c(`model_instructions_file=${JSON.stringify(join(run, 'system.md'))}`), ...c('web_search="disabled"'), ...c(`model_catalog_json=${JSON.stringify(join(run, 'models.json'))}`),
      ...OFF.filter((n) => known.includes(n)).flatMap((n) => ['--disable', n]),
      ...c(`mcp_servers.orcamento.url="${url}/mcp"`), ...c('mcp_servers.orcamento.default_tools_approval_mode="approve"'),
      ...c('model_provider="prova"'), ...c(`model_providers.prova={name="prova",base_url="${url}/v1",wire_api="responses",request_max_retries=0,stream_max_retries=0}`), '-'], 'oi');
    console.log(`\n## ${m.slug}`);
    if (!seen || seen.ilegivel) { bad++; console.log('INCONCLUSIVO:', seen?.ilegivel ?? (res.out + res.err).slice(-600)); continue; }
    const outer = [seen.tools ?? [], ...(seen.input ?? []).filter((i) => Array.isArray(i.tools)).map((i) => i.tools)].flat().flatMap((t) => t.tools ?? [t]).map((t) => t.name ?? t.type);
    console.log('por fora :', outer.join(', '));
    let nested = [];
    if (outer.includes('exec')) {
      const list = inside?.match(/LISTA:(.*?):FIM/);
      if (!list) { bad++; console.log('INCONCLUSIVO:', inside ?? (res.out + res.err).slice(-600)); continue; }
      nested = list[1].split(',').filter(Boolean);
      console.log('por dentro:', nested.join(', '));
    }
    const extra = [...outer, ...nested].filter((n) => !OK.test(n));
    if (![...outer, ...nested].some((n) => n.includes('consulta_teste'))) extra.push('(faltou a consulta)');
    if (extra.length) { bad++; console.log('ATENCAO:', extra.join(', ')); }
  }
  console.log(bad ? `\nRESULTADO: ${bad} modelo(s) para revisar` : '\nRESULTADO: só as consultas');
} catch (e) { console.log('FALHOU:', e.message); }
finally { server.close(); server.closeAllConnections(); rmSync(home, { recursive: true, force: true, maxRetries: 5, retryDelay: 300 }); }
