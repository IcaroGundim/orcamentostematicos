import { describe, expect, it } from 'vitest';
import { eventStreamResponse, readEventStream } from './event-stream';
import { runAssistantHarness } from './harness';
import { AiProviderError } from './providers';
import { describeQuery } from './query-label';
import { BUDGET_ASSISTANT_TOOLS } from './tool-definitions';
import type { AssistantProgressEvent, ProviderTurnResult } from './types';
import { applyProgress, firstSteps, formatDuration, interruptSteps } from './work-log';

const replay = (events: AssistantProgressEvent[]) =>
  events.reduce((steps, event, i) => applyProgress(steps, event, i), firstSteps(0));

function harness(turns: Array<ProviderTurnResult | Error>, extra: object = {}) {
  const events: AssistantProgressEvent[] = [];
  let index = 0;
  const run = runAssistantHarness({
    provider: 'openrouter',
    model: 'a:free',
    apiKey: 'k',
    systemPrompt: 's',
    messages: [{ role: 'user', content: 'x' }],
    tools: BUDGET_ASSISTANT_TOOLS,
    executeTool: async (_name, args) => {
      if (args.year === 1999) throw new Error('Sem dados.');
      return { data: {}, summary: '3 ações de 2026' };
    },
    callProvider: async () => {
      const turn = turns[index++]!;
      if (turn instanceof Error) throw turn;
      return turn;
    },
    onProgress: (event) => events.push(event),
    ...extra,
  });
  return { run, events };
}

describe('andamento do assistente', () => {
  it('conta cada rodada e cada consulta, mesmo com ids repetidos pelo provedor', async () => {
    const call = (year: number) => ({ id: 'openrouter-tc-1', name: 'query_execution', args: { year } });
    const { run, events } = harness([
      { text: 'Vou olhar os dois anos.', toolCalls: [call(2026), call(1999)], reasoning: 'pensei' },
      { text: '', toolCalls: [call(2025)] },
      { text: 'Pronto.', toolCalls: [] },
    ]);
    await run;
    const steps = replay(events);
    expect(new Set(steps.map((step) => step.id)).size).toBe(steps.length);
    expect(steps.map((step) => [step.title, step.state])).toEqual([
      ['Entendeu a pergunta', 'done'],
      ['Execução orçamentária', 'done'],
      ['Execução orçamentária', 'failed'],
      ['Analisou os resultados', 'done'],
      ['Execução orçamentária', 'done'],
      ['Analisou os resultados', 'done'],
    ]);
    expect(steps[0]).toMatchObject({ detail: 'Vou olhar os dois anos.', reasoning: 'pensei' });
    expect(steps[1]).toMatchObject({ detail: '2026', result: '3 ações de 2026' });
    expect(steps[2]!.result).toBe('Sem dados.');
    // O texto da conclusão é a resposta e não se repete como etapa.
    expect(steps.at(-1)!.detail).toBeUndefined();
  });

  it('mostra a troca de modelo e não deixa a rodada que falhou em andamento', async () => {
    const { run, events } = harness(
      [new AiProviderError('openrouter', 429, 'lotado', 'busy'), { text: 'Pronto.', toolCalls: [] }],
      { fallbackModels: ['b:free'] },
    );
    await run;
    expect(replay(events).map((step) => [step.title, step.state])).toEqual([
      ['O modelo não respondeu', 'failed'],
      ['b:free assumiu', 'done'],
      ['Entendeu a pergunta', 'done'],
    ]);
  });

  it('para quando quem perguntou desiste', async () => {
    const abort = new AbortController();
    const { run } = harness(
      [{ text: '', toolCalls: [{ id: '1', name: 'query_execution', args: {} }] }, { text: 'não', toolCalls: [] }],
      { signal: abort.signal, onProgress: (e: AssistantProgressEvent) => e.type === 'tool-end' && abort.abort() },
    );
    await expect(run).rejects.toMatchObject({ name: 'AbortError' });
  });

  it('encerra o que estava em andamento', () => {
    expect(interruptSteps(firstSteps(0))[0]!.state).toBe('failed');
  });

  it('escreve durações como se lê', () => {
    expect([420, 9_940, 12_300, 59_800, 65_000].map(formatDuration)).toEqual([
      '0,4 s', '9,9 s', '12 s', '1 min 00 s', '1 min 05 s',
    ]);
  });
});

describe('describeQuery', () => {
  it('diz em português o que a consulta procura', () => {
    expect(describeQuery({ year: 2026, compareYear: 2025, organization: 'SESACRE', groupBy: 'element', limit: 5 })).toBe(
      '2026 contra 2025 · órgão SESACRE · por elemento de despesa',
    );
    expect(describeQuery({ query: 'merenda | alimentação escolar', type: 'CONTRATO', expiringInDays: 90 })).toBe(
      '“merenda” ou “alimentação escolar” · Contratos · vencem em até 90 dias',
    );
    expect(describeQuery({ year: 2026, month: 3, dimension: 'CAREER' })).toBe('mês 3 de 2026 · por carreira');
    expect(describeQuery({ minValue: 1500000, onlyActive: false, theme: 'CLIMATICO' })).toBe('Climático · a partir de R$ 1.500.000');
  });

  it('cala o que não sabe dizer', () => {
    expect(describeQuery({ sortBy: 'paid', actionId: 'x1', groupBy: 'inventado', year: null, foo: {} })).toBe('');
  });

  it('traduz todo valor fechado que o modelo pode mandar', () => {
    const silent = new Set(['sortBy', 'order', 'valueFormat']);
    for (const tool of BUDGET_ASSISTANT_TOOLS) {
      for (const [key, property] of Object.entries(tool.parameters.properties)) {
        if (silent.has(key)) continue;
        for (const value of property.enum ?? []) {
          expect(describeQuery({ [key]: value }), `${tool.name}.${key}=${value}`).not.toBe('');
        }
      }
    }
  });
});

describe('resposta em etapas', () => {
  const chunked = (text: string, size: number) => {
    const bytes = new TextEncoder().encode(text);
    return new Response(
      new ReadableStream({
        start(controller) {
          for (let i = 0; i < bytes.length; i += size) controller.enqueue(bytes.slice(i, i + size));
          controller.close();
        },
      }),
    );
  };

  it('junta linhas e acentos partidos, e lê a última sem quebra', async () => {
    const seen: unknown[] = [];
    await readEventStream(chunked('{"a":"ação"}\n\n{"a":"órgão"}\n{"a":3}', 1), (event) => seen.push(event));
    expect(seen).toEqual([{ a: 'ação' }, { a: 'órgão' }, { a: 3 }]);
  });

  it('entrega cada evento antes de o trabalho terminar', async () => {
    let release = () => {};
    const response = eventStreamResponse<number>(async (send) => {
      send(1);
      await new Promise<void>((resolve) => (release = resolve));
      send(2);
    });
    const seen: number[] = [];
    await readEventStream<number>(response, (event) => {
      seen.push(event);
      if (event === 1) release(); // só destrava porque o 1 já chegou
    });
    expect(seen).toEqual([1, 2]);
  });

  it('avisa a desistência e não escreve depois dela', async () => {
    let aborted = false;
    let late = () => {};
    const response = eventStreamResponse<number>(async (send, signal) => {
      signal.addEventListener('abort', () => (aborted = true));
      await new Promise<void>((resolve) => (late = () => (send(1), resolve())));
    });
    await response.body!.cancel();
    expect(aborted).toBe(true);
    expect(late).not.toThrow();
  });
});
