import { describe, expect, it, vi } from 'vitest';
import { createChartBook } from './chart-book';
import { buildBudgetSystemPrompt, createBudgetToolExecutor } from './budget-tools';
import { runAssistantHarness } from './harness';
import { applyEdits, outline, readSection } from './report-edit';
import type { Report } from './report-format';
import { createReportBook, type TryReport } from './report-spec';
import type { ProviderTurnResult } from './types';

vi.mock('server-only', () => ({}));
vi.mock('./data-sources', () => ({ createDataSource: () => ({}) }));

const chart = (title: string, values = [1, 2]) => `\`\`\`chart\n${JSON.stringify({ chart: 'bar', title, valueFormat: 'reais', labels: ['a', 'b'], series: [{ name: 'Pago', values }], palette: 'rio' })}\n\`\`\``;
const filler = 'A execução do exercício seguiu o ritmo esperado para o período. '.repeat(4).trim();
const BODY = `## Resumo

${filler}

## Folha

A folha somou R$ 5,00.

### Por órgão

| Órgão | Pago |
|---|---:|
| SEE | R$ 3,00 |


### Por mês

${chart('Um')}

Comentário do mês.

## Conclusões

A folha somou R$ 5,00.  E *fim*.`;

const ok = (result: ReturnType<typeof applyEdits>) => {
  if ('problem' in result) throw new Error(result.problem);
  return result;
};

describe('mudar por trechos', () => {
  it('lista e lê as seções, com ou sem número', () => {
    expect(outline(BODY)).toEqual(['1 Resumo', '2 Folha', '2.1 Por órgão', '2.2 Por mês', '3 Conclusões']);
    for (const name of ['2.1', 'Por órgão', 'por orgao', '2.1 Por órgão', '### Por órgão']) {
      expect(readSection(BODY, name)).toMatchObject({ text: expect.stringMatching(/^### Por órgão[\s\S]*3,00 \|$/) });
    }
    expect(readSection(BODY, 'Folha')).toMatchObject({ text: expect.stringContaining('Comentário do mês') });
    expect(readSection(BODY, 'Anexo')).toMatchObject({ problem: expect.stringContaining('3 Conclusões') });
  });

  it('o que não foi citado fica idêntico, letra por letra', () => {
    const [before, after] = BODY.split('### Por órgão');
    const { body, changes } = ok(applyEdits(BODY, [{ action: 'replace_text', find: 'R$ 3,00', text: 'R$ 4,00' }]));
    expect(body).toBe(BODY.replace('R$ 3,00', 'R$ 4,00'));
    expect(changes).toEqual(['Trecho alterado em “Por órgão”']);
    const rewritten = ok(applyEdits(BODY, [{ action: 'replace_section', section: '2.1', text: 'Só texto.' }])).body;
    expect(rewritten.startsWith(`${before}### Por órgão\n\nSó texto.\n\n### Por mês`)).toBe(true);
    expect(rewritten.endsWith(after!.slice(after!.indexOf('### Por mês')))).toBe(true);
  });

  it('acrescenta e retira seções no lugar certo', () => {
    const added = ok(applyEdits(BODY, [{ action: 'insert_section', section: 'Folha', text: '## Metas\n\nTexto.' }, { action: 'insert_section', text: '## Fontes\n\nQDD.' }, { action: 'delete_section', section: 'Por órgão' }]));
    expect(outline(added.body)).toEqual(['1 Resumo', '2 Folha', '2.1 Por mês', '3 Metas', '4 Conclusões', '5 Fontes']);
    expect(added.changes).toEqual(['“Metas” acrescentada', '“Fontes” acrescentada', '“Por órgão” retirada']);
  });

  it('trecho repetido, inexistente ou com espaço diferente', () => {
    const twice = { action: 'replace_text', find: 'A folha somou R$ 5,00.', text: 'A folha somou R$ 6,00.' };
    expect(applyEdits(BODY, [twice])).toMatchObject({ problem: expect.stringContaining('2 vezes') });
    expect(ok(applyEdits(BODY, [{ ...twice, all: true }])).body.match(/6,00/g)).toHaveLength(2);
    expect(ok(applyEdits(BODY, [{ action: 'replace_text', find: '5,00. E *fim*.', text: '7,00.' }])).body.endsWith('somou R$ 7,00.')).toBe(true);
    // Uma falha desfaz todas: nada de documento pela metade.
    expect(applyEdits(BODY, [{ ...twice, all: true }, { action: 'replace_text', find: 'não existe', text: 'x' }])).toMatchObject({ problem: expect.stringMatching(/Mudança 2 de 2.*Nada foi alterado/) });
    // `$&` no texto novo não é comando.
    expect(ok(applyEdits(BODY, [{ action: 'replace_text', find: '*fim*', text: 'R$& $1' }])).body.endsWith('E R$& $1.')).toBe(true);
  });

  it('título dentro de um bloco de código não é seção', () => {
    expect(outline('## A\n\n```text\n## B\n```\n\n## C')).toEqual(['1 A', '2 C']);
  });
});

describe('relatório aberto na conversa', () => {
  const base: Report = { id: 'doc-1', title: 'Folha', date: '2026-12-20', formats: ['pdf', 'word'], body: BODY, changes: ['antiga'] };
  const every: TryReport = async (report) => ({ ready: report.formats, pages: 4 });
  const setup = (attempt = every, from: Report | undefined = base) => {
    const charts = createChartBook();
    return { charts, book: createReportBook({ charts, today: '2026-12-22', attempt, base: from }) };
  };

  it('pergunta que não mexe nele não o entrega de novo, nem os gráficos dele', () => {
    const { book } = setup();
    expect(book.finish('Resposta.')).toEqual({ reply: 'Resposta.', report: undefined });
    expect(buildBudgetSystemPrompt(2026, null, '2026-12-22', book.brief())).toContain('2.2 Por mês');
  });

  it('a versão nova mantém o documento, a data e tudo o que não mudou', async () => {
    const { book } = setup();
    const read = (await book.read({ section: '2.2' })).data as { text: string };
    expect(read.text).toBe('### Por mês\n\n[[grafico:1]]\n\nComentário do mês.');
    const done = await book.edit({ edits: [{ action: 'replace_text', find: 'Comentário do mês.', text: 'Outro.' }] });
    expect(done.summary).toBe('1 mudança feita, pronto em PDF e Word, 4 páginas');
    expect(book.finish('Troquei o comentário.').report).toEqual({ ...base, body: BODY.replace('Comentário do mês.', 'Outro.'), changes: ['Trecho alterado em “Por mês”'], pages: 4 });
  });

  it('gráfico novo entra no lugar do antigo sem tomar o número dele', async () => {
    const { charts, book } = setup();
    expect(charts.create(JSON.parse(chart('Dois', [7, 8]).split('\n')[1]!)).data).toMatchObject({ marker: '[[grafico:2]]' });
    await book.edit({ edits: [{ action: 'replace_text', find: '[[grafico:1]]', text: '[[grafico:2]]' }] });
    const { reply, report } = book.finish('Pronto.');
    expect(reply).toBe('Pronto.');
    expect(report!.body).toContain('"Dois"');
    expect(report!.body).not.toContain('"Um"');
  });

  it('mudanças pedidas ao mesmo tempo se somam', async () => {
    const { book } = setup(async (report) => {
      await new Promise((resolve) => setTimeout(resolve, 5));
      return { ready: report.formats };
    });
    await Promise.all([book.edit({ title: 'Folha de 2026' }), book.edit({ edits: [{ action: 'delete_section', section: 'Resumo' }, { action: 'insert_section', text: `## Notas\n\n${filler}` }] })]);
    expect(book.finish('ok').report).toMatchObject({ title: 'Folha de 2026', changes: ['Título da capa', '“Resumo” retirada', '“Notas” acrescentada'] });
  });

  it('mudança recusada ou que quebra o documento deixa o relatório como estava', async () => {
    const { book } = setup();
    expect((await book.edit({ edits: [{ action: 'replace_text', find: 'Comentário', text: '\\(\\input{x}\\)' }] })).data).toHaveProperty('error');
    expect((await book.edit({ edits: [{ action: 'replace_text', find: 'Comentário', text: '[[grafico:9]]' }] })).summary).toContain('gráfico 9');
    expect((await book.edit({})).data).toHaveProperty('error');
    expect(((await book.read({})).data as { text: string }).text).toContain('Comentário do mês.');
    expect(book.finish('Não deu.').report).toBeUndefined();
    const failing = setup(async () => ({ ready: [] })).book;
    expect((await failing.edit({ title: 'X' })).data).toHaveProperty('error');
    expect(((await failing.read({})).data as { title: string }).title).toBe('Folha');
  });

  it('relatório novo é outro documento; corrigi-lo na mesma resposta não conta como mudança', async () => {
    const { book } = setup();
    await book.create({ title: 'Outro', body: `# Outro\n\n## A\n\n${filler}`, id: 'doc-1', changes: ['x'] });
    await book.edit({ edits: [{ action: 'replace_section', section: 'A', text: `${filler} Fim.` }] });
    const { report } = book.finish('ok');
    expect(report!.id).not.toBe('doc-1');
    expect(report!.changes).toBeUndefined();
    expect(report!.body).toBe(`## A\n\n${filler} Fim.`);
  });

  it('mudança recusada pode ser repetida igual depois de corrigido o que faltava', async () => {
    const { charts, book } = setup();
    const edit = { id: 'e', name: 'edit_report', args: { edits: [{ action: 'replace_text', find: '[[grafico:1]]', text: '[[grafico:2]]' }] } };
    const turns: ProviderTurnResult[] = [
      { text: '', toolCalls: [edit] },
      { text: '', toolCalls: [{ id: 'g', name: 'create_chart', args: JSON.parse(chart('Dois').split('\n')[1]!) }] },
      { text: '', toolCalls: [edit] },
      { text: 'Pronto.', toolCalls: [] },
    ];
    const result = await runAssistantHarness({
      provider: 'openai', model: 'm', apiKey: 'k', systemPrompt: 's', messages: [{ role: 'user', content: 'troque' }], tools: [],
      executeTool: createBudgetToolExecutor({ user: { role: 'SEPLAN_ADMIN' } as never, defaultYear: 2026, charts, reports: book }),
      callProvider: async () => turns.shift()!,
    });
    expect(book.finish(result.reply).report!.body).toContain('"Dois"');
  });

  it('texto longo é lido em partes, sem perder nada', async () => {
    const long = `## Um\n\n${`${filler}\n`.repeat(200)}`.trim();
    const { book } = setup(every, { ...base, body: long });
    const parts: string[] = [];
    const first = (await book.read({})).data as { parts: number };
    for (let part = 1; part <= first.parts; part += 1) parts.push(((await book.read({ part })).data as { text: string }).text);
    expect(first.parts).toBeGreaterThan(2);
    expect(parts.join('')).toBe(long);
  });
});
