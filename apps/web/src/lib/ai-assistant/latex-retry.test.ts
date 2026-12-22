import { describe, expect, it, vi } from 'vitest';
import type { RunHarnessResult } from './harness';
import { DELIVER_NOTE, NOT_DELIVERED, wantsSource, withoutLatex } from './latex-guard';
import { answerWithoutLatex } from './latex-retry';
import type { Report } from './report-format';

const DOC = '```latex\n\\documentclass{article}\n\\begin{document}\nOi\n\\end{document}\n```';
const result = (reply: string): RunHarnessResult => ({ reply, model: 'm', toolTrace: [{ name: 'a', label: 'A', args: {}, durationMs: 1, ok: true }], usage: { inputTokens: 1, outputTokens: 2 } });
const report = { title: 'T', body: 'x', date: '2026-12-22', formats: ['pdf'] } as Report;

function play(question: string, replies: Array<string | Error>, delivered: Array<Report | undefined>) {
  const run = vi.fn(async (_messages: unknown, onProgress: (event: never) => void) => {
    onProgress({ type: 'thinking', id: 'm1', closing: false } as never);
    const next = replies.shift()!;
    if (next instanceof Error) throw next;
    return result(next);
  });
  const events: Array<{ id: string }> = [];
  const answer = answerWithoutLatex({
    messages: [{ role: 'user', content: question }],
    reports: { finish: (reply) => ({ reply, report: delivered.shift() }) },
    run: run as never,
    onProgress: (event) => events.push(event as never),
  });
  return { run, events, answer };
}

describe('pedido em LaTeX', () => {
  it('código vira documento numa segunda tentativa', async () => {
    const { run, events, answer } = play('Crie um relatório em latex', [`Abaixo:\n\n${DOC}`, 'Pronto.'], [undefined, report]);
    const done = await answer;
    expect(done).toMatchObject({ reply: 'Pronto.', report, usage: { inputTokens: 2, outputTokens: 4 } });
    expect(done.toolTrace).toHaveLength(2);
    expect(run.mock.calls[1]![0]).toMatchObject([{ role: 'user' }, { role: 'assistant' }, { role: 'user', content: DELIVER_NOTE }]);
    expect(events.map((event) => event.id)).toEqual(['m1', 'r-m1']);
  });

  it('se insistir no código, ou falhar, ele não aparece e a pessoa fica sabendo', async () => {
    expect((await play('em latex', [DOC, DOC], []).answer).reply).toBe(NOT_DELIVERED);
    vi.spyOn(console, 'error').mockImplementation(() => {});
    expect((await play('em latex', [`Oi.\n\n${DOC}`, new Error('x')], []).answer).reply).toBe(`Oi.\n\n${NOT_DELIVERED}`);
  });

  it('caiu depois de entregar o documento: ele não se perde', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    expect(await play('em latex', [DOC, new Error('x')], [undefined, report]).answer).toMatchObject({ report, reply: 'O relatório está pronto para baixar.' });
  });

  it('com o documento entregue, só tira o código; resposta comum passa direto', async () => {
    const extra = play('em latex', [`Pronto.\n\n${DOC}`], [report]);
    expect(await extra.answer).toMatchObject({ reply: 'Pronto.', report });
    expect(extra.run).toHaveBeenCalledTimes(1);
    const common = play('quanto?', ['R$ 10.'], []);
    expect((await common.answer).reply).toBe('R$ 10.');
    expect(common.run).toHaveBeenCalledTimes(1);
  });

  it('o código vai quando é ele que se pede', async () => {
    expect((await play('me dê o código latex', [DOC], []).answer).reply).toBe(DOC);
    for (const text of ['quero o arquivo .tex', 'o código-fonte em LaTeX', 'me dê o código-fonte', 'para abrir no Overleaf']) expect(wantsSource(text)).toBe(true);
    for (const text of ['Crie um relatório em latex', 'em latex, sem o código', 'não quero código latex', 'código da ação 2001']) expect(wantsSource(text)).toBe(false);
  });

  it('fórmula em bloco de LaTeX é desenhada; sem cerca e cortado também sai', () => {
    expect(withoutLatex('Veja:\n```latex\n\\[ \\frac{a}{b} \\]\n```\nfim')).toEqual({ text: 'Veja:\n$$\n\\frac{a}{b}\n$$\nfim', removed: false });
    expect(withoutLatex('A\n\\documentclass{x}\n\\begin{document}b\\end{document}\nB').text).toBe('A\n\nB');
    expect(withoutLatex('A\n```\n\\begin{tabular}{l}\nx').text).toBe('A');
    expect(withoutLatex('```js\nlet a = 1\n```').removed).toBe(false);
  });
});
