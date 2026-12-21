import { describe, expect, it, vi } from 'vitest';
import { runAssistantHarness } from './harness';
import { AiProviderError, callAiProvider, type ProviderCallInput } from './providers';
import type { AssistantToolDefinition, ProviderTurnResult } from './types';

const SAMPLE_TOOLS: AssistantToolDefinition[] = [
  {
    name: 'get_budget_overview',
    label: 'Resumo da execução',
    description: 'Resumo geral do orçamento.',
    parameters: {
      type: 'object',
      properties: {
        year: { type: 'integer', description: 'Ano do exercício' },
      },
    },
  },
  {
    name: 'get_revenue_summary',
    label: 'Receitas do Estado',
    description: 'Resumo de receitas.',
    parameters: {
      type: 'object',
      properties: {
        year: { type: 'integer', description: 'Ano do exercício' },
      },
    },
  },
];

describe('runAssistantHarness', () => {
  it('executes parallel tool calls across turns and aggregates usage', async () => {
    const turns: ProviderTurnResult[] = [
      {
        text: '',
        toolCalls: [
          { id: 'tc-1', name: 'get_budget_overview', args: { year: 2026 } },
          { id: 'tc-2', name: 'get_revenue_summary', args: { year: 2026 } },
        ],
        usage: { inputTokens: 120, outputTokens: 35 },
      },
      {
        text: 'Em 2026, a dotação atualizada é de R$ 10 bi e a receita líquida é de R$ 9 bi.',
        toolCalls: [],
        usage: { inputTokens: 400, outputTokens: 80 },
      },
    ];
    let callIndex = 0;
    const callProvider = vi.fn(async () => turns[callIndex++]);
    const executeTool = vi.fn(async (name: string) => ({
      data: { tool: name, ok: true },
      summary: `ok:${name}`,
    }));

    const result = await runAssistantHarness({
      provider: 'openai',
      model: 'gpt-4.1-mini',
      apiKey: 'sk-test',
      systemPrompt: 'sys',
      messages: [{ role: 'user', content: 'Resumo de 2026?' }],
      tools: SAMPLE_TOOLS,
      executeTool,
      callProvider,
    });

    expect(callProvider).toHaveBeenCalledTimes(2);
    expect(executeTool).toHaveBeenCalledTimes(2);
    expect(result.reply).toContain('R$ 10 bi');
    expect(result.toolTrace).toHaveLength(2);
    expect(result.toolTrace[0]).toMatchObject({
      name: 'get_budget_overview',
      label: 'Resumo da execução',
      ok: true,
      summary: 'ok:get_budget_overview',
    });
    expect(result.usage).toEqual({ inputTokens: 520, outputTokens: 115 });
  });

  it('handles tool errors gracefully and passes error context back to the model', async () => {
    const callProvider = vi
      .fn()
      .mockResolvedValueOnce({
        text: '',
        toolCalls: [{ id: 'tc-err', name: 'get_budget_overview', args: { year: 1999 } }],
      })
      .mockResolvedValueOnce({
        text: 'Não há dados disponíveis para 1999.',
        toolCalls: [],
      });

    const executeTool = vi.fn(async () => {
      throw new Error('Falha simulada no banco');
    });

    const result = await runAssistantHarness({
      provider: 'gemini',
      model: 'gemini-2.5-flash',
      apiKey: 'AIza-test',
      systemPrompt: 'sys',
      messages: [{ role: 'user', content: 'Dados de 1999' }],
      tools: SAMPLE_TOOLS,
      executeTool,
      callProvider,
    });

    expect(result.toolTrace).toHaveLength(1);
    expect(result.toolTrace[0].ok).toBe(false);
    expect(result.toolTrace[0].summary).toContain('Falha simulada');
    expect(result.reply).toContain('1999');
  });

  it('forbids new tool calls on the final step, keeping the definitions', async () => {
    const received: Array<[number, string | undefined]> = [];
    const callProvider = vi.fn(async (input: ProviderCallInput) => {
      received.push([input.tools.length, input.toolChoice]);
      if (input.toolChoice !== 'none') {
        return {
          text: '',
          toolCalls: [{ id: 'tc-loop', name: 'get_budget_overview', args: {} }],
        };
      }
      return { text: 'Síntese final sem novas ferramentas.', toolCalls: [] };
    });

    const result = await runAssistantHarness({
      provider: 'anthropic',
      model: 'claude-sonnet-4-20250514',
      apiKey: 'sk-ant-test',
      systemPrompt: 'sys',
      messages: [{ role: 'user', content: 'Loop' }],
      tools: SAMPLE_TOOLS,
      maxSteps: 3,
      executeTool: async () => ({ data: { ok: true } }),
      callProvider,
    });

    expect(received).toEqual([
      [2, 'auto'],
      [2, 'auto'],
      [2, 'none'],
    ]);
    expect(result.reply).toBe('Síntese final sem novas ferramentas.');
  });

  it('answers identical queries once and does not cache failures', async () => {
    const call = (id: string, args: Record<string, unknown>) => ({ id, name: 'get_budget_overview', args });
    const turns: ProviderTurnResult[] = [
      { text: '', toolCalls: [call('1', { year: 2026, theme: 'OSG' })] },
      { text: '', toolCalls: [call('2', { theme: 'OSG', year: 2026 }), call('3', { year: 2025 })] },
      { text: '', toolCalls: [call('4', { year: 2025 })] },
      { text: 'ok', toolCalls: [] },
    ];
    let turn = 0;
    let failures = 0;
    const executeTool = vi.fn(async (_name: string, args: Record<string, unknown>) => {
      if (args.year === 2025 && failures++ === 0) throw new Error('queda');
      return { data: { ok: true } };
    });
    await runAssistantHarness({
      provider: 'openai',
      model: 'm',
      apiKey: 'k',
      systemPrompt: 's',
      messages: [{ role: 'user', content: 'x' }],
      tools: SAMPLE_TOOLS,
      executeTool,
      callProvider: async () => turns[turn++],
    });
    expect(executeTool.mock.calls.map(([, args]) => args.year)).toEqual([2026, 2025, 2025]);
  });

  const timed = (durations: number[], timeoutAt?: number) => {
    let clock = 0;
    const calls: Array<{ choice?: string; timeoutMs: number }> = [];
    const run = runAssistantHarness({
      provider: 'openai',
      model: 'm',
      apiKey: 'k',
      systemPrompt: 's',
      messages: [{ role: 'user', content: 'x' }],
      tools: SAMPLE_TOOLS,
      timeBudgetMs: 85_000,
      now: () => clock,
      executeTool: async () => ({ data: {} }),
      callProvider: async (input) => {
        const index = calls.length;
        calls.push({ choice: input.toolChoice, timeoutMs: input.timeoutMs! });
        clock += Math.min(durations[index] ?? 0, input.timeoutMs!);
        if (index === timeoutAt) throw new AiProviderError('openai', 504, 'demorou');
        return input.toolChoice === 'none'
          ? { text: 'Conclusão parcial.', toolCalls: [] }
          : { text: '', toolCalls: [{ id: `c${index}`, name: 'get_budget_overview', args: { year: index } }] };
      },
    });
    return { run, calls, elapsed: () => clock };
  };

  it('always keeps the reserve for the final answer and stays inside the budget', async () => {
    for (const durations of [[42_000, 60_000, 60_000], [20_000, 20_000, 60_000, 60_000], [45_000, 60_000]]) {
      const { run, calls, elapsed } = timed(durations);
      expect((await run).reply).toBe('Conclusão parcial.');
      expect(calls.at(-1)).toMatchObject({ choice: 'none' });
      expect(calls.at(-1)!.timeoutMs).toBeGreaterThanOrEqual(30_000);
      expect(elapsed()).toBeLessThanOrEqual(85_000);
    }
  });

  it('answers with the data already read when a later step times out', async () => {
    const { run, calls } = timed([20_000, 60_000, 5_000], 1);
    expect((await run).reply).toBe('Conclusão parcial.');
    expect(calls.map((call) => call.choice)).toEqual(['auto', 'auto', 'none']);
    await expect(timed([60_000], 0).run).rejects.toMatchObject({ status: 504 });
  });

  it('forwards effort to callProvider', async () => {
    const callProvider = vi.fn(async () => ({
      text: 'Resposta com esforço alto.',
      toolCalls: [],
    }));

    await runAssistantHarness({
      provider: 'openai',
      model: 'gpt-6.2-sol',
      apiKey: 'sk-test',
      systemPrompt: 'sys',
      messages: [{ role: 'user', content: 'Análise detalhada' }],
      tools: SAMPLE_TOOLS,
      effort: 'high',
      executeTool: async () => ({ data: {} }),
      callProvider,
    });

    expect(callProvider).toHaveBeenCalledWith(expect.objectContaining({ effort: 'high' }));
  });
});

describe('callAiProvider adapters', () => {
  const reply = (body: unknown) => vi.fn<typeof fetch>(async () => new Response(JSON.stringify(body), { status: 200 }));
  const sentBody = (fetchImpl: ReturnType<typeof reply>) => JSON.parse(String(fetchImpl.mock.calls[0][1]?.body));
  const base = { model: 'm', apiKey: 'k', systemPrompt: 's', tools: SAMPLE_TOOLS };

  it('forbids tools natively in each provider while still sending the definitions', async () => {
    const messages = [{ role: 'user' as const, content: 'x' }];
    const anthropic = reply({ content: [{ type: 'text', text: 'ok' }] });
    await callAiProvider({ ...base, provider: 'anthropic', messages, toolChoice: 'none', fetchImpl: anthropic });
    expect(sentBody(anthropic)).toMatchObject({ tool_choice: { type: 'none' }, tools: [{}, {}] });
    const openai = reply({ choices: [{ message: { content: 'ok' } }] });
    await callAiProvider({ ...base, provider: 'openai', messages, toolChoice: 'none', fetchImpl: openai });
    expect(sentBody(openai)).toMatchObject({ tool_choice: 'none', tools: [{}, {}] });
    const gemini = reply({ candidates: [{ content: { parts: [{ text: 'ok' }] } }] });
    await callAiProvider({ ...base, provider: 'gemini', messages, toolChoice: 'none', fetchImpl: gemini });
    expect(sentBody(gemini).toolConfig).toEqual({ functionCallingConfig: { mode: 'NONE' } });
  });

  it('returns the reasoning of the previous turn untouched', async () => {
    const thinking = [
      { type: 'thinking', thinking: '', signature: 'sig' },
      { type: 'tool_use', id: 't1', name: 'get_budget_overview', input: {} },
    ];
    const first = await callAiProvider({
      ...base, provider: 'anthropic', messages: [{ role: 'user', content: 'x' }], fetchImpl: reply({ content: thinking }),
    });
    const anthropic = reply({ content: [{ type: 'text', text: 'ok' }] });
    await callAiProvider({
      ...base,
      provider: 'anthropic',
      fetchImpl: anthropic,
      messages: [
        { role: 'user', content: 'x' },
        { role: 'assistant', content: '', toolCalls: first.toolCalls, providerContent: first.providerContent },
        { role: 'tool', toolCallId: 't1', name: 'get_budget_overview', content: '{}' },
      ],
    });
    expect(sentBody(anthropic).messages[1].content).toEqual(thinking);

    const parts = [{ functionCall: { name: 'get_budget_overview', args: {} }, thoughtSignature: 'sig' }];
    const turn = await callAiProvider({
      ...base, provider: 'gemini', messages: [{ role: 'user', content: 'x' }], fetchImpl: reply({ candidates: [{ content: { parts } }] }),
    });
    const gemini = reply({ candidates: [{ content: { parts: [{ text: 'ok' }] } }] });
    await callAiProvider({
      ...base,
      provider: 'gemini',
      fetchImpl: gemini,
      messages: [
        { role: 'user', content: 'x' },
        { role: 'assistant', content: '', toolCalls: turn.toolCalls, providerContent: turn.providerContent },
      ],
    });
    expect(sentBody(gemini).contents[1]).toEqual({ role: 'model', parts });
  });

  it('sends OpenAI Authorization header and parses tool_calls', async () => {
    const fetchMock = vi.fn(async () =>
      new Response(
        JSON.stringify({
          choices: [
            {
              message: {
                content: null,
                tool_calls: [
                  {
                    id: 'call_1',
                    function: { name: 'get_budget_overview', arguments: '{"year":2026}' },
                  },
                ],
              },
            },
          ],
          usage: { prompt_tokens: 50, completion_tokens: 12 },
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } },
      ),
    ) as unknown as typeof fetch;

    const res = await callAiProvider({
      provider: 'openai',
      model: 'gpt-4.1-mini',
      apiKey: 'sk-secret',
      systemPrompt: 'sys',
      messages: [{ role: 'user', content: 'Oi' }],
      tools: SAMPLE_TOOLS,
      fetchImpl: fetchMock,
    });

    expect(fetchMock).toHaveBeenCalledWith(
      'https://api.openai.com/v1/chat/completions',
      expect.objectContaining({
        headers: expect.objectContaining({ Authorization: 'Bearer sk-secret' }),
      }),
    );
    expect(res.toolCalls).toEqual([
      { id: 'call_1', name: 'get_budget_overview', args: { year: 2026 } },
    ]);
    expect(res.usage).toEqual({ inputTokens: 50, outputTokens: 12 });
  });

  it('sends Gemini key in x-goog-api-key header (never in URL) and parses functionCall', async () => {
    const fetchMock = vi.fn(async () =>
      new Response(
        JSON.stringify({
          candidates: [
            {
              content: {
                parts: [{ functionCall: { name: 'get_revenue_summary', args: { year: 2026 } } }],
              },
            },
          ],
          usageMetadata: { promptTokenCount: 40, candidatesTokenCount: 15 },
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } },
      ),
    ) as unknown as typeof fetch;

    const res = await callAiProvider({
      provider: 'gemini',
      model: 'gemini-2.5-flash',
      apiKey: 'AIza-secret',
      systemPrompt: 'sys',
      messages: [{ role: 'user', content: 'Receita' }],
      tools: SAMPLE_TOOLS,
      fetchImpl: fetchMock,
    });

    const [url, init] = (fetchMock as unknown as ReturnType<typeof vi.fn>).mock.calls[0] as [
      string,
      RequestInit,
    ];
    expect(url).not.toContain('AIza-secret');
    expect((init.headers as Record<string, string>)['x-goog-api-key']).toBe('AIza-secret');
    expect(res.toolCalls[0]).toMatchObject({
      name: 'get_revenue_summary',
      args: { year: 2026 },
    });
  });

  it('sends Anthropic headers and parses tool_use blocks', async () => {
    const fetchMock = vi.fn(async () =>
      new Response(
        JSON.stringify({
          content: [
            { type: 'text', text: 'Vou consultar os dados.' },
            { type: 'tool_use', id: 'toolu_1', name: 'get_budget_overview', input: { year: 2026 } },
          ],
          usage: { input_tokens: 80, output_tokens: 25 },
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } },
      ),
    ) as unknown as typeof fetch;

    const res = await callAiProvider({
      provider: 'anthropic',
      model: 'claude-sonnet-4-20250514',
      apiKey: 'sk-ant-secret',
      systemPrompt: 'sys',
      messages: [{ role: 'user', content: 'Resumo' }],
      tools: SAMPLE_TOOLS,
      fetchImpl: fetchMock,
    });

    expect(fetchMock).toHaveBeenCalledWith(
      'https://api.anthropic.com/v1/messages',
      expect.objectContaining({
        headers: expect.objectContaining({
          'x-api-key': 'sk-ant-secret',
          'anthropic-version': '2023-06-01',
        }),
      }),
    );
    expect(res.text).toBe('Vou consultar os dados.');
    expect(res.toolCalls).toEqual([
      { id: 'toolu_1', name: 'get_budget_overview', args: { year: 2026 } },
    ]);
  });

  it('sends OpenRouter request with Bearer auth and X-Title header', async () => {
    const fetchMock = vi.fn(async () =>
      new Response(
        JSON.stringify({
          choices: [
            {
              message: {
                content: 'Resposta via OpenRouter.',
                tool_calls: [],
              },
            },
          ],
          usage: { prompt_tokens: 30, completion_tokens: 10 },
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } },
      ),
    ) as unknown as typeof fetch;

    const res = await callAiProvider({
      provider: 'openrouter',
      model: 'openai/gpt-4.1-mini',
      apiKey: 'sk-or-v1-secret',
      systemPrompt: 'sys',
      messages: [{ role: 'user', content: 'Oi' }],
      tools: SAMPLE_TOOLS,
      fetchImpl: fetchMock,
    });

    expect(fetchMock).toHaveBeenCalledWith(
      'https://openrouter.ai/api/v1/chat/completions',
      expect.objectContaining({
        headers: expect.objectContaining({
          Authorization: 'Bearer sk-or-v1-secret',
          'X-Title': 'Orcamentos Tematicos do Acre',
        }),
      }),
    );
    expect(res.text).toBe('Resposta via OpenRouter.');
    expect(res.usage).toEqual({ inputTokens: 30, outputTokens: 10 });
  });

  it('maps HTTP 401 from provider into AiProviderError(401)', async () => {
    const fetchMock = vi.fn(async () =>
      new Response(JSON.stringify({ error: { message: 'Invalid API key' } }), { status: 401 }),
    ) as unknown as typeof fetch;

    await expect(
      callAiProvider({
        provider: 'openai',
        model: 'gpt-4.1-mini',
        apiKey: 'bad-key',
        systemPrompt: 'sys',
        messages: [{ role: 'user', content: 'Oi' }],
        tools: [],
        fetchImpl: fetchMock,
      }),
    ).rejects.toMatchObject({
      name: 'AiProviderError',
      status: 401,
    } satisfies Partial<AiProviderError>);
  });

  it('sends reasoning_effort and omits temperature for OpenAI when effort is active', async () => {
    const fetchMock = vi.fn(async () =>
      new Response(JSON.stringify({ choices: [{ message: { content: 'ok' } }] }), { status: 200 }),
    ) as unknown as typeof fetch;

    await callAiProvider({
      provider: 'openai',
      model: 'gpt-6.2-sol',
      apiKey: 'sk-test',
      systemPrompt: 'sys',
      messages: [{ role: 'user', content: 'Oi' }],
      tools: [],
      effort: 'high',
      fetchImpl: fetchMock,
    });

    const [, init] = (fetchMock as unknown as ReturnType<typeof vi.fn>).mock.calls[0] as [
      string,
      RequestInit,
    ];
    const body = JSON.parse(init.body as string) as Record<string, unknown>;
    expect(body.reasoning_effort).toBe('high');
    expect(body.temperature).toBeUndefined();
  });

  it('omits reasoning_effort and preserves temperature for OpenAI when effort is auto', async () => {
    const fetchMock = vi.fn(async () =>
      new Response(JSON.stringify({ choices: [{ message: { content: 'ok' } }] }), { status: 200 }),
    ) as unknown as typeof fetch;

    await callAiProvider({
      provider: 'openai',
      model: 'gpt-4.1-mini',
      apiKey: 'sk-test',
      systemPrompt: 'sys',
      messages: [{ role: 'user', content: 'Oi' }],
      tools: [],
      effort: 'auto',
      fetchImpl: fetchMock,
    });

    const [, init] = (fetchMock as unknown as ReturnType<typeof vi.fn>).mock.calls[0] as [
      string,
      RequestInit,
    ];
    const body = JSON.parse(init.body as string) as Record<string, unknown>;
    expect(body.reasoning_effort).toBeUndefined();
    expect(body.temperature).toBe(0.2);
  });

  it('sends unified reasoning.effort (without reasoning_effort) and omits temperature for OpenRouter', async () => {
    const fetchMock = vi.fn(async () =>
      new Response(JSON.stringify({ choices: [{ message: { content: 'ok' } }] }), { status: 200 }),
    ) as unknown as typeof fetch;

    await callAiProvider({
      provider: 'openrouter',
      model: 'openai/gpt-6.2-sol',
      apiKey: 'sk-or-test',
      systemPrompt: 'sys',
      messages: [{ role: 'user', content: 'Oi' }],
      tools: [],
      effort: 'xhigh',
      fetchImpl: fetchMock,
    });

    const [, init] = (fetchMock as unknown as ReturnType<typeof vi.fn>).mock.calls[0] as [
      string,
      RequestInit,
    ];
    const body = JSON.parse(init.body as string) as Record<string, unknown>;
    expect(body.reasoning).toEqual({ effort: 'xhigh' });
    expect(body.reasoning_effort).toBeUndefined();
    expect(body.temperature).toBeUndefined();
  });

  it('maps effort to thinkingBudget for Gemini 2.5 and omits temperature', async () => {
    const fetchMock = vi.fn(async () =>
      new Response(JSON.stringify({ candidates: [{ content: { parts: [{ text: 'ok' }] } }] }), {
        status: 200,
      }),
    ) as unknown as typeof fetch;

    await callAiProvider({
      provider: 'gemini',
      model: 'gemini-2.5-pro',
      apiKey: 'AIza-test',
      systemPrompt: 'sys',
      messages: [{ role: 'user', content: 'Oi' }],
      tools: [],
      effort: 'medium',
      fetchImpl: fetchMock,
    });

    const [, init] = (fetchMock as unknown as ReturnType<typeof vi.fn>).mock.calls[0] as [
      string,
      RequestInit,
    ];
    const body = JSON.parse(init.body as string) as { generationConfig: Record<string, unknown> };
    expect(body.generationConfig.thinkingConfig).toEqual({ thinkingBudget: 4096 });
    expect(body.generationConfig.temperature).toBeUndefined();
  });

  it('maps effort to uppercase thinkingLevel for Gemini 4 and clamps max to XHIGH', async () => {
    const fetchMock = vi.fn(async () =>
      new Response(JSON.stringify({ candidates: [{ content: { parts: [{ text: 'ok' }] } }] }), {
        status: 200,
      }),
    ) as unknown as typeof fetch;

    await callAiProvider({
      provider: 'gemini',
      model: 'gemini-4-neon',
      apiKey: 'AIza-test',
      systemPrompt: 'sys',
      messages: [{ role: 'user', content: 'Oi' }],
      tools: [],
      effort: 'max',
      fetchImpl: fetchMock,
    });

    const [, init] = (fetchMock as unknown as ReturnType<typeof vi.fn>).mock.calls[0] as [
      string,
      RequestInit,
    ];
    const body = JSON.parse(init.body as string) as { generationConfig: Record<string, unknown> };
    expect(body.generationConfig.thinkingConfig).toEqual({ thinkingLevel: 'XHIGH' });
    expect(body.generationConfig.temperature).toBeUndefined();
  });

  it('omits thinkingConfig and preserves temperature for Gemini 2.0', async () => {
    const fetchMock = vi.fn(async () =>
      new Response(JSON.stringify({ candidates: [{ content: { parts: [{ text: 'ok' }] } }] }), {
        status: 200,
      }),
    ) as unknown as typeof fetch;

    await callAiProvider({
      provider: 'gemini',
      model: 'gemini-2.0-flash',
      apiKey: 'AIza-test',
      systemPrompt: 'sys',
      messages: [{ role: 'user', content: 'Oi' }],
      tools: [],
      effort: 'high',
      fetchImpl: fetchMock,
    });

    const [, init] = (fetchMock as unknown as ReturnType<typeof vi.fn>).mock.calls[0] as [
      string,
      RequestInit,
    ];
    const body = JSON.parse(init.body as string) as { generationConfig: Record<string, unknown> };
    expect(body.generationConfig.thinkingConfig).toBeUndefined();
    expect(body.generationConfig.temperature).toBe(0.2);
  });

  it('sends output_config.effort, scales max_tokens, and omits temperature for Anthropic', async () => {
    const fetchMock = vi.fn(async () =>
      new Response(JSON.stringify({ content: [{ type: 'text', text: 'ok' }] }), { status: 200 }),
    ) as unknown as typeof fetch;

    await callAiProvider({
      provider: 'anthropic',
      model: 'claude-opus-5.5',
      apiKey: 'sk-ant-test',
      systemPrompt: 'sys',
      messages: [{ role: 'user', content: 'Oi' }],
      tools: [],
      effort: 'max',
      fetchImpl: fetchMock,
    });

    const [, init] = (fetchMock as unknown as ReturnType<typeof vi.fn>).mock.calls[0] as [
      string,
      RequestInit,
    ];
    const body = JSON.parse(init.body as string) as Record<string, unknown>;
    expect(body.output_config).toEqual({ effort: 'max' });
    expect(body.max_tokens).toBe(32768);
    expect(body.temperature).toBeUndefined();
  });
});
