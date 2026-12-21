// Agente de mentira para os testes: guarda o "login" na pasta que recebeu e consulta pelo MCP.
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';

const args = process.argv.slice(2);
const home = process.env.CODEX_HOME;
// Na pasta "vaza", imita o programa que usa um cofre único para o servidor inteiro.
const vault = /^.*agentes-vaza-[^\\/]+/.exec(home)?.[0];
const auth = path.join(vault ?? home, 'auth.json');
const say = (event) => console.log(JSON.stringify(event));

if (args[0] === 'features') console.log('shell_tool stable true\ncode_mode_host stable true');
else if (args[0] === 'logout') console.log('ok');
else if (args[0] === 'debug') console.log(JSON.stringify({ models: [{ slug: 'gpt-x', display_name: 'GPT X', visibility: 'list' }] }));
else if (args[0] === 'login' && args[1] === 'status') {
  if (home.includes('confuso')) console.error('erro de rede');
  else console.error(existsSync(auth) ? 'Logged in using ChatGPT' : 'Not logged in');
} else if (args[0] === 'login') {
  console.log('Abra https://auth.openai.com/codex/device e digite ABCD-12345');
  setTimeout(() => {
    mkdirSync(path.dirname(auth), { recursive: true });
    writeFileSync(auth, String(process.pid));
  }, 200);
  setInterval(() => {}, 1000);
} else {
  const prompt = readFileSync(0, 'utf8');
  if (prompt.includes('demore')) setInterval(() => {}, 1000);
  else {
    const url = JSON.parse(args.find((arg) => arg.startsWith('mcp_servers.orcamento.url=')).split('=').slice(1).join('='));
    const rpc = async (method, params) =>
      (await (await fetch(url, { method: 'POST', body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }) })).json()).result;
    const { tools } = await rpc('tools/list');
    const result = await rpc('tools/call', { name: tools[0].name, arguments: { ano: 2026 } });
    say({ type: 'item.completed', item: { type: 'agent_message', text: 'Vou consultar.' } });
    const seen = { login: readFileSync(auth, 'utf8'), env: Object.keys(process.env), result: result.content[0].text, cwd: process.cwd() };
    say({ type: 'item.completed', item: { type: 'agent_message', text: JSON.stringify(seen) } });
    say({ type: 'turn.completed', usage: { input_tokens: 10, output_tokens: 5 } });
  }
}
