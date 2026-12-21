import { afterEach, describe, expect, it, vi } from 'vitest';
import { runAssistantHarness } from './harness';
import {
  loadModelCatalog,
  parseAnthropicCatalog,
  parseGeminiCatalog,
  parseOpenAiCatalog,
  parseOpenRouterCatalog,
} from './model-catalog';
import { FREE_ROUTER_ID, isListed, modelLine, replacementsFor } from './model-fallback';
import { AiProviderError, callAiProvider } from './providers';
import type { AssistantToolDefinition } from './types';

const entry = (id: string, created: number, extra: Record<string, unknown> = {}) => ({
  id,
  name: `Fornecedor: ${id.split('/').at(-1)}`,
  created,
  supported_parameters: ['tools', 'reasoning'],
  pricing: id.endsWith(':free') ? { prompt: '0', completion: '0' } : { prompt: '0.001', completion: '0.002' },
  ...extra,
});

const OPENROUTER = {
  data: [
    entry('anthropic/claude-sonnet-5.5', 300),
    entry('anthropic/claude-sonnet-5', 200),
    entry('~anthropic/claude-sonnet-latest', 100),
    entry('meta/muse-ember-1.1', 250),
    entry('novo/modelo-9:free', 500),
    entry('antigo/modelo-1:free', 50),
    entry(FREE_ROUTER_ID, 10, { pricing: { prompt: '0', completion: '0' } }),
    entry('openrouter/auto', 10, { pricing: { prompt: '-1', completion: '-1' } }),
    entry('mudo/sem-ferramentas', 900, { supported_parameters: ['temperature'] }),
    entry('meta/muse-old', 1, { expiration_date: '2027-01-12' }),
  ],
};
const { models, ids } = parseOpenRouterCatalog(OPENROUTER);
const replacementIds = (id: string) => replacementsFor(id, models).map((model) => model.id);

describe('catálogos', () => {
  it('OpenRouter: só o que faz consultas, com os sempre atuais no topo e a retirada anunciada', () => {
    expect(models.slice(0, 2).map((model) => model.id)).toEqual([FREE_ROUTER_ID, '~anthropic/claude-sonnet-latest']);
    expect(ids).not.toContain('mudo/sem-ferramentas');
    // Custo imprevisível não aparece na tela, mas continua valendo para quem já usa.
    expect(models.map((model) => model.id)).not.toContain('openrouter/auto');
    expect(ids).toContain('openrouter/auto');
    expect(models.find((model) => model.id === 'meta/muse-old')?.expiresAt).toBe('2027-01-12');
    // Preço por milhão de tokens; o catálogo informa por token.
    expect(models.find((model) => model.id === 'meta/muse-ember-1.1')).toMatchObject({
      vendor: 'Fornecedor',
      price: { input: 1000, output: 2000 },
    });
  });

  it('demais provedores: descarta o que não serve ao chat', () => {
    const openai = parseOpenAiCatalog({
      data: ['gpt-9', 'gpt-9-2027-01-01', 'gpt-9-audio', 'text-embedding-3', 'ft:gpt-9:org'].map((id, i) => ({ id, created: i })),
    });
    expect(openai.models.map((model) => model.id)).toEqual(['gpt-9']);
    expect(isListed('ft:gpt-9:org', openai.ids)).toBe(true);

    const gemini = parseGeminiCatalog({
      models: [
        { name: 'models/gemini-4-carbon', displayName: 'Gemini 4 Carbon', supportedGenerationMethods: ['generateContent'] },
        { name: 'models/gemini-4-image', supportedGenerationMethods: ['generateContent'] },
        { name: 'models/embedding-1', supportedGenerationMethods: ['embedContent'] },
      ],
    });
    expect(gemini.models).toEqual([{ id: 'gemini-4-carbon', label: 'Gemini 4 Carbon' }]);

    const anthropic = parseAnthropicCatalog({
      data: [
        { id: 'claude-haiku-4-5-20251001', display_name: 'Claude Haiku 4.5', created_at: '2025-10-01T00:00:00Z' },
        { id: 'claude-sonnet-5-5', display_name: 'Claude Sonnet 5.5', created_at: '2026-09-01T00:00:00Z' },
      ],
    });
    expect(anthropic.models[0]!.id).toBe('claude-sonnet-5-5');
    expect(isListed('claude-haiku-4-5', anthropic.ids)).toBe(true);
    expect(isListed('claude-3-5-haiku-latest', anthropic.ids)).toBe(false);
  });
});

describe('substituição de modelo', () => {
  it('reconhece a linha em nomes de estilos diferentes', () => {
    expect(modelLine('anthropic/claude-sonnet-4')).toBe(modelLine('~anthropic/claude-sonnet-latest'));
    expect(modelLine('claude-sonnet-4-20250514')).toBe(modelLine('claude-sonnet-5-5'));
    expect(modelLine('openai/gpt-4.1-mini')).toBe('openai/gpt-mini');
    expect(modelLine('moonshotai/kimi-k2.6')).toBe(modelLine('moonshotai/kimi-k3'));
    expect(modelLine('anthropic/claude-opus-5')).not.toBe(modelLine('anthropic/claude-sonnet-5'));
  });

  it('modelo pago vai para o sucessor da mesma linha, ou para nenhum', () => {
    expect(replacementIds('anthropic/claude-sonnet-4')).toEqual([
      '~anthropic/claude-sonnet-latest',
      'anthropic/claude-sonnet-5.5',
    ]);
    expect(replacementIds('sumido/modelo-7')).toEqual([]);
  });

  it('gratuito nunca vira pago, mesmo com a versão paga no catálogo', () => {
    expect(replacementIds('meta/muse-ember-1.1:free')).toEqual([FREE_ROUTER_ID, 'novo/modelo-9:free']);
    const zeroPriced = parseOpenRouterCatalog({
      data: [
        entry('casa/luz-1', 1, { pricing: { prompt: '0', completion: '0' } }),
        entry('casa/luz-2', 2),
      ],
    });
    expect(replacementsFor('casa/luz-1', zeroPriced.models)).toEqual([]);
  });
});

describe('loadModelCatalog', () => {
  const okFetch = () => vi.fn<typeof fetch>(async () => new Response(JSON.stringify(OPENROUTER)));
  afterEach(() => vi.restoreAllMocks());

  it('guarda por dez minutos, atualiza quando pedido e sobrevive à queda do provedor', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    const fetchImpl = okFetch();
    let clock = 1_000_000;
    const load = (fresh = false, impl: typeof fetch = fetchImpl) =>
      loadModelCatalog('openrouter', '', { fresh, fetchImpl: impl, now: () => clock });
    expect((await load()).live).toBe(true);
    await load();
    expect(fetchImpl).toHaveBeenCalledTimes(1);
    await load(true);
    expect(fetchImpl).toHaveBeenCalledTimes(2);
    clock += 11 * 60_000;
    const down = vi.fn<typeof fetch>(async () => new Response('fora', { status: 503 }));
    expect((await load(false, down)).models).toHaveLength(models.length);
    const changedFormat = vi.fn<typeof fetch>(async () => new Response('{"itens":[]}'));
    expect((await load(true, changedFormat)).live).toBe(true);
  });

  it('sem chave usa a lista do código, sem chamar o provedor', async () => {
    const fetchImpl = okFetch();
    expect(await loadModelCatalog('anthropic', '', { fetchImpl })).toMatchObject({ live: false });
    expect(fetchImpl).not.toHaveBeenCalled();
  });
});

describe('troca durante a pergunta', () => {
  const tools: AssistantToolDefinition[] = [
    { name: 'consulta', label: 'Consulta', description: 'd', parameters: { type: 'object', properties: {} } },
  ];
  const ask = (model: string, reason: 'model' | 'busy', fallbackModels: string[]) => {
    const used: string[] = [];
    let failed = false;
    const run = runAssistantHarness({
      provider: 'openrouter', model, fallbackModels, apiKey: 'k', systemPrompt: 's', tools,
      messages: [{ role: 'user', content: 'x' }],
      executeTool: async () => ({ data: { valor: 1 } }),
      callProvider: async (input) => {
        used.push(input.model);
        const consulted = input.messages.some((message) => message.role === 'tool');
        // O primeiro modelo cai depois de já ter consultado os dados.
        if (consulted && !failed) {
          failed = true;
          throw new AiProviderError('openrouter', 400, 'falhou', reason);
        }
        if (consulted) {
          expect(input.messages.some((m) => m.role === 'assistant' && m.providerContent)).toBe(false);
          return { text: 'pronto', toolCalls: [] };
        }
        return { text: '', toolCalls: [{ id: '1', name: 'consulta', args: {} }], providerContent: [{ assinatura: 1 }] };
      },
    });
    return { run, used };
  };

  it('continua de onde parou com o próximo modelo, aproveitando as consultas', async () => {
    const { run, used } = ask('a/x:free', 'busy', ['b/y:free']);
    expect(await run).toMatchObject({ reply: 'pronto', model: 'b/y:free', switchedBecause: 'busy' });
    expect(used).toEqual(['a/x:free', 'a/x:free', 'b/y:free']);
  });

  it('pago lotado não é trocado por outro; pago retirado é', async () => {
    await expect(ask('a/x', 'busy', ['a/x2']).run).rejects.toMatchObject({ reason: 'busy' });
    expect((await ask('a/x', 'model', ['a/x2']).run).model).toBe('a/x2');
  });

  it('repete sem o ajuste que o modelo recusa e não erra de novo na próxima', async () => {
    const bodies: Record<string, unknown>[] = [];
    const fetchImpl = vi.fn<typeof fetch>(async (_url, init) => {
      const body = JSON.parse(String(init?.body));
      bodies.push(body);
      return 'temperature' in body
        ? new Response(JSON.stringify({ error: { message: 'Unsupported value: temperature' } }), { status: 400 })
        : new Response(JSON.stringify({ choices: [{ message: { content: 'ok' } }] }));
    });
    const call = () =>
      callAiProvider({
        provider: 'openai', model: 'gpt-exigente', apiKey: 'k', systemPrompt: 's', tools: [], fetchImpl,
        messages: [{ role: 'user', content: 'x' }],
      });
    expect((await call()).text).toBe('ok');
    expect((await call()).text).toBe('ok');
    expect(bodies.map((body) => 'temperature' in body)).toEqual([true, false, false]);
  });

  it('distingue modelo inexistente, lotação e chave inválida', async () => {
    const reasonOf = async (status: number, message: string) => {
      const fetchImpl = vi.fn<typeof fetch>(async () => new Response(JSON.stringify({ error: { message } }), { status }));
      const error = await callAiProvider({
        provider: 'openrouter', model: 'm', apiKey: 'k', systemPrompt: 's', tools: [], fetchImpl,
        messages: [{ role: 'user', content: 'x' }],
      }).catch((caught: AiProviderError) => caught);
      return [(error as AiProviderError).status, (error as AiProviderError).reason];
    };
    expect(await reasonOf(400, 'meta/x is not a valid model ID')).toEqual([400, 'model']);
    expect(await reasonOf(404, 'No endpoints found that support tool use')).toEqual([400, 'model']);
    expect(await reasonOf(429, 'rate limited')).toEqual([429, 'busy']);
    expect(await reasonOf(400, 'API key not valid')).toEqual([401, undefined]);
  });
});
