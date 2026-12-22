import 'server-only';

import { randomBytes } from 'node:crypto';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import type { AssistantToolDefinition } from '@/lib/ai-assistant/types';

/**
 * As consultas do orçamento para os agentes, por MCP. Vive só durante uma pergunta, numa
 * porta sorteada de 127.0.0.1 e atrás de um segredo: não passa pelas rotas públicas.
 */

type Json = Record<string, unknown>;
export interface ToolReply {
  content: string;
  isError: boolean;
  /** Imagens em base64, devolvidas junto com o texto. */
  images?: Array<{ data: string; mimeType: string }>;
}

const MAX_BODY = 1_000_000;
const isObject = (value: unknown): value is Json => typeof value === 'object' && value !== null && !Array.isArray(value);

async function answer(
  message: unknown,
  tools: AssistantToolDefinition[],
  call: (name: string, args: Json) => Promise<ToolReply>,
): Promise<Json | null> {
  if (!isObject(message) || typeof message.method !== 'string') {
    return { jsonrpc: '2.0', id: null, error: { code: -32600, message: 'Invalid Request' } };
  }
  const { id, method } = message;
  if (id === undefined || id === null) return null; // notificação
  const params = isObject(message.params) ? message.params : {};
  const result = (value: unknown) => ({ jsonrpc: '2.0', id, result: value });
  switch (method) {
    case 'initialize':
      return result({
        protocolVersion: typeof params.protocolVersion === 'string' ? params.protocolVersion : '2025-06-18',
        capabilities: { tools: {} },
        serverInfo: { name: 'orcamento', version: '1.0.0' },
      });
    case 'ping':
      return result({});
    case 'tools/list':
      return result({
        tools: tools.map((tool) => ({
          name: tool.name,
          description: tool.description,
          inputSchema: tool.parameters,
          annotations: { readOnlyHint: true },
        })),
      });
    case 'tools/call': {
      const name = String(params.name ?? '');
      const reply: ToolReply = tools.some((tool) => tool.name === name)
        ? await call(name, isObject(params.arguments) ? params.arguments : {})
        : { content: `Ferramenta desconhecida: ${name}.`, isError: true };
      const images = (reply.images ?? []).map((image) => ({ type: 'image', ...image }));
      return result({ content: [{ type: 'text', text: reply.content }, ...images], isError: reply.isError });
    }
    default:
      return { jsonrpc: '2.0', id, error: { code: -32601, message: `Method not found: ${method}` } };
  }
}

export async function openMcpServer(
  tools: AssistantToolDefinition[],
  call: (name: string, args: Json) => Promise<ToolReply>,
): Promise<{ url: string; close: () => void }> {
  const route = `/${randomBytes(32).toString('hex')}`;
  const server = createServer(async (req, res) => {
    const end = (status: number, body?: unknown) => {
      res.writeHead(status, body === undefined ? undefined : { 'Content-Type': 'application/json' });
      res.end(body === undefined ? undefined : JSON.stringify(body));
    };
    try {
      if (req.url !== route) return end(404);
      if (req.method !== 'POST') return end(405);
      const chunks: Buffer[] = [];
      let size = 0;
      for await (const chunk of req) {
        size += (chunk as Buffer).length;
        if (size > MAX_BODY) return end(413);
        chunks.push(chunk as Buffer);
      }
      const payload: unknown = JSON.parse(Buffer.concat(chunks).toString('utf8'));
      if (!Array.isArray(payload)) {
        const reply = await answer(payload, tools, call);
        return reply ? end(200, reply) : end(202);
      }
      const replies = (await Promise.all(payload.map((item) => answer(item, tools, call)))).filter(Boolean);
      return replies.length > 0 ? end(200, replies) : end(202);
    } catch {
      if (!res.headersSent) end(400);
    }
  });
  await new Promise<void>((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', resolve);
  });
  return {
    url: `http://127.0.0.1:${(server.address() as AddressInfo).port}${route}`,
    close: () => {
      server.close();
      server.closeAllConnections();
    },
  };
}
