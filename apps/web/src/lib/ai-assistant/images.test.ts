import { describe, expect, it, vi } from 'vitest';
import { buildInvocation, type AgentCall } from '@/lib/ai-agents/protocols';
import { openMcpServer } from '@/lib/ai-agents/mcp-server';
import { transcript } from '@/lib/ai-agents/run';
import { chatHistory, type AssistantTurn } from './conversation';
import { chatImageSchema, fitImages, MAX_SENT_IMAGES, type ChatImage } from './images';
import { callAiProvider } from './providers';
import type { HarnessMessage } from './types';

vi.mock('server-only', () => ({}));
vi.mock('@/lib/ai-agents/accounts', () => ({}));

const jpeg = (fill: string, size = 200) => `/9j/${fill.repeat(size)}`;
const image = (name: string, data = jpeg('A')): ChatImage => ({ name, data, width: 10, height: 10 });
const model = { provider: 'codex-cli' as const, id: 'auto', label: 'x' };
const turn = (id: string, images?: ChatImage[]): AssistantTurn => ({ id, question: `pergunta ${id}`, images, requested: model, answer: { content: 'ok', trace: [], model } });

describe('o que vai junto na conversa', () => {
  it('as imagens novas têm prioridade, dentro do teto', () => {
    const past = [turn('1', [image('a'), image('b'), image('c')]), turn('2', [image('d'), image('e')]), turn('3')];
    const sent = chatHistory(past, 'e agora?', [image('f'), image('g')]);
    expect(sent.map((item) => item.images?.map((each) => each.name))).toEqual([['a', 'b'], undefined, ['d', 'e'], undefined, undefined, undefined, ['f', 'g']]);
    expect(sent.flatMap((item) => item.images ?? [])).toHaveLength(MAX_SENT_IMAGES);
  });

  it('conversa grande perde as imagens mais antigas, nunca o texto', () => {
    const turns = [turn('1', [image('a', jpeg('A', 5000))]), turn('2'), turn('3', [image('b', jpeg('B', 5000))])];
    const kept = fitImages(turns, 8000);
    expect(JSON.stringify(kept).length).toBeLessThan(8000);
    expect(kept[0]!.images![0]).toMatchObject({ name: 'a', data: '' });
    expect(kept[2]).toBe(turns[2]);
    expect(fitImages(turns, 100_000)).toEqual(turns);
    // A que perdeu o conteúdo não é mandada ao modelo.
    expect(chatHistory(kept, 'x')[0]!.images).toBeUndefined();
  });

  it('só entra JPEG de verdade, dentro do tamanho', () => {
    expect(chatImageSchema.safeParse(image('a')).success).toBe(true);
    for (const data of [`iVBORw0KGgo${'A'.repeat(200)}`, `/9j/${'"<svg'.repeat(60)}`, jpeg('A', 700_000), '']) expect(chatImageSchema.safeParse(image('a', data)).success).toBe(false);
  });
});

describe('os três programas', () => {
  const call: AgentCall = { model: 'auto', system: 's', prompt: 'p', mcpUrl: 'http://x', runDir: '/r', timeoutMs: 1000, codex: { features: [], catalog: '{}' }, images: [jpeg('A'), jpeg('B')] };

  it('o texto numera as imagens na ordem em que elas vão', () => {
    const text = transcript([{ role: 'user', content: 'um', images: [image('a')] }, { role: 'assistant', content: 'ok' }, { role: 'user', content: 'dois', images: [image('b'), image('c')] }]);
    expect(text).toContain('Pessoa: um\n[Anexo: imagem 1]');
    expect(text).toMatch(/dois\n\[Anexo: imagem 2, imagem 3\]$/);
  });

  it('Claude recebe os blocos; sem imagem, segue em texto', () => {
    const { args, stdin } = buildInvocation('claude-cli', call);
    expect(args[args.indexOf('--input-format') + 1]).toBe('stream-json');
    expect(stdin.endsWith('\n') && stdin.trim().includes('\n')).toBe(false);
    const { type, message } = JSON.parse(stdin);
    expect([type, message.role]).toEqual(['user', 'user']);
    expect(message.content.map((block: { type: string }) => block.type)).toEqual(['text', 'image', 'text', 'image', 'text']);
    expect(message.content[3].source).toEqual({ type: 'base64', media_type: 'image/jpeg', data: jpeg('B') });
    expect(message.content[4].text).toBe('p');
    const plain = buildInvocation('claude-cli', { ...call, images: [] });
    expect([plain.args[plain.args.indexOf('--input-format') + 1], plain.stdin]).toEqual(['text', 'p']);
  });

  it('Codex recebe arquivos, sem engolir o fim dos argumentos', () => {
    const { args, stdin, files } = buildInvocation('codex-cli', call);
    expect(args.slice(0, 6)).toEqual(['exec', '--image', '/r/imagem-1.jpg', '--image', '/r/imagem-2.jpg', '--json']);
    expect([args.at(-1), stdin]).toEqual(['-', 'p']);
    expect([...(files['imagem-2.jpg'] as Buffer).subarray(0, 3)]).toEqual([0xff, 0xd8, 0xff]);
    expect(Object.keys(buildInvocation('codex-cli', { ...call, images: undefined }).files)).toEqual(['system.md', 'models.json']);
  });

  it('o Antigravity vê as imagens pela consulta', async () => {
    const server = await openMcpServer([{ name: 'view_images', label: 'x', description: 'x', parameters: { type: 'object', properties: {} } }], async () => ({ content: 'A imagem 1:', isError: false, images: [{ data: jpeg('A'), mimeType: 'image/jpeg' }] }));
    try {
      const response = await fetch(server.url, { method: 'POST', body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'view_images' } }) });
      expect((await response.json()).result.content).toEqual([{ type: 'text', text: 'A imagem 1:' }, { type: 'image', data: jpeg('A'), mimeType: 'image/jpeg' }]);
    } finally {
      server.close();
    }
  });
});

describe('provedores por chave', () => {
  const messages: HarnessMessage[] = [{ role: 'user', content: 'o que é?', images: [image('a')] }];
  const sent = async (provider: 'openai' | 'gemini' | 'anthropic' | 'openrouter', reply: () => Response) => {
    const fetchImpl = vi.fn(async (_url: unknown, _init?: RequestInit) => reply());
    const done = callAiProvider({ provider, model: 'm', apiKey: 'k', systemPrompt: 's', messages, tools: [], fetchImpl: fetchImpl as unknown as typeof fetch });
    await done.catch(() => {});
    return { body: JSON.parse(String(fetchImpl.mock.calls[0]![1]!.body)), done };
  };
  const ok = () => Response.json({});

  it('cada um no formato dele', async () => {
    expect((await sent('openai', ok)).body.messages[1].content).toEqual([{ type: 'text', text: 'o que é?' }, { type: 'image_url', image_url: { url: `data:image/jpeg;base64,${jpeg('A')}` } }]);
    expect((await sent('gemini', ok)).body.contents).toEqual([{ role: 'user', parts: [{ text: 'o que é?' }, { inlineData: { mimeType: 'image/jpeg', data: jpeg('A') } }] }]);
    expect((await sent('anthropic', ok)).body.messages[0].content).toEqual([{ type: 'image', source: { type: 'base64', media_type: 'image/jpeg', data: jpeg('A') } }, { type: 'text', text: 'o que é?' }]);
  });

  it('modelo sem visão: diz o que fazer, e não troca de modelo sozinho', async () => {
    const { done } = await sent('openrouter', () => Response.json({ error: { message: 'No endpoints found that support image input' } }, { status: 404 }));
    await expect(done).rejects.toMatchObject({ message: expect.stringContaining('leia imagens'), reason: undefined });
    const plain = callAiProvider({ provider: 'openrouter', model: 'm', apiKey: 'k', systemPrompt: 's', messages: [{ role: 'user', content: 'oi' }], tools: [], fetchImpl: (async () => Response.json({ error: { message: 'No endpoints found for this image model' } }, { status: 404 })) as typeof fetch });
    await expect(plain).rejects.toMatchObject({ reason: 'model' });
  });
});
