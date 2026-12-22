import { describe, expect, it } from 'vitest';
import katex from 'katex';
import { keepTogether, parseAnswer, parseInline, plainText, readyTex, tableCells } from './answer-markdown';
import { createChartBook } from './chart-book';
import { chartTable, fullValue, parseChart, parseChartJson, shortValue, shortWriter } from './chart-spec';
import { fileName, textTable, toCsv, toHtml, toLatex, toMarkdown } from './visual-export';
import { niceTicks, wrapText } from '@/components/domain/assistant/chart-svg';

const base = { chart: 'bar', title: 'Pago por órgão', valueFormat: 'reais', labels: ['SEE', 'SESACRE'], series: [{ name: 'Pago', values: [10.5, 20] }] };
const problem = (change: object) => parseChart({ ...base, ...change }).problem ?? '';

describe('conferência do gráfico', () => {
  it('aceita o formato certo, inclusive listas mandadas como texto', () => {
    expect(parseChart(base).spec).toMatchObject({ chart: 'bar', labels: ['SEE', 'SESACRE'] });
    expect(parseChart({ ...base, labels: '["SEE","SESACRE"]', series: JSON.stringify(base.series) }).spec?.series[0]!.values).toEqual([10.5, 20]);
  });

  it('recusa número em texto, em vez de ler "1.234" como 1,234', () => {
    expect(problem({ series: [{ name: 'Pago', values: ['1.234', 2] }] })).toContain('números puros');
    expect(problem({ series: [{ name: 'Pago', values: [NaN, 2] }] })).toContain('números puros');
  });

  it('diz ao modelo o que corrigir', () => {
    expect(problem({ chart: 'radar' })).toContain('line, area');
    expect(problem({ series: [{ name: 'Pago', values: [1] }] })).toContain('mesmo tamanho');
    expect(problem({ series: Array.from({ length: 13 }, (_, i) => ({ name: `s${i}`, values: [1, 2] })) })).toContain('12 séries');
    expect(problem({ series: [base.series[0], base.series[0]] })).toContain('nome diferente');
    expect(problem({ series: [{ name: 'Pago', values: [null, null] }] })).toContain('nenhum valor');
    expect(problem({ chart: 'pie', series: [{ name: 'Pago', values: [-1, 2] }] })).toContain('negativo');
    expect(problem({ chart: 'scatter' })).toContain('x');
    expect(problem({ chart: 'line', labels: ['jan'], series: [{ name: 'a', values: [1] }] })).toContain('2 pontos');
    expect(parseChartJson('{"chart":').problem).toContain('JSON');
    expect(parseChart(null).problem).toBeTruthy();
  });

  it('percentuais que não somam 100 não viram pizza', () => {
    const rates = { chart: 'pie', valueFormat: 'percentual', labels: ['a', 'b', 'c'] };
    expect(problem({ ...rates, series: [{ name: 'x', values: [80, 74, 76] }] })).toContain('somam 230');
    expect(problem({ ...rates, series: [{ name: 'x', values: [33.3, 33.3, 33.3] }] })).toBe('');
  });

  it('aceita dispersão com nome nos pontos', () => {
    const { spec } = parseChart({ ...base, chart: 'scatter', series: [{ name: 'Órgãos', x: [1, 2], values: [3, 4] }] });
    expect(chartTable(spec!).rows).toEqual([['SEE', 1, 3], ['SESACRE', 2, 4]]);
  });
});

describe('números em português', () => {
  it('por extenso e curtos', () => {
    expect(fullValue(-1234567.891, 'reais')).toBe('-R$ 1.234.567,89');
    expect(fullValue(45.2, 'percentual')).toBe('45,2%');
    expect(shortValue(1_234_567_890, 'reais')).toBe('R$ 1,2 bi');
    expect(shortValue(950, 'reais')).toBe('R$ 950');
  });
  it('o eixo inteiro usa a mesma escala e não arredonda um passo de 2,5', () => {
    expect([0, 2.5e6, 5e6].map(shortWriter('reais', 5e6, 2.5e6))).toEqual(['R$ 0', 'R$ 2,5 mi', 'R$ 5,0 mi']);
    expect(niceTicks(0, 97, 4)).toEqual([0, 25, 50, 75, 100]);
    expect(niceTicks(-30, 80, 4)).toEqual([-50, 0, 50, 100]);
    expect(niceTicks(0, 0, 4)[0]).toBe(0);
  });
  it('quebra nomes longos e corta com reticências', () => {
    const lines = wrapText('Secretaria de Estado de Planejamento e Orçamento', 120, 12, 'x', 2);
    expect(lines).toHaveLength(2);
    expect(lines[1]).toMatch(/…$/);
  });
});

describe('gráficos na resposta', () => {
  const book = () => {
    const charts = createChartBook();
    charts.create(base);
    charts.create({ ...base, title: 'Outro' });
    return charts;
  };
  const kinds = (reply: string) => parseAnswer(reply).map((block) => block.type);

  it('troca o marcador pelo gráfico, no lugar', () => {
    const reply = book().finish('Antes.\n\n[[grafico:1]]\n\nMeio.\n`[[Gráfico: 2]]`\nFim.');
    expect(kinds(reply)).toEqual(['paragraph', 'chart', 'paragraph', 'chart', 'paragraph']);
    expect(parseChartJson(parseAnswer(reply)[1]!.type === 'chart' ? (parseAnswer(reply)[1] as { text: string }).text : '').spec?.title).toBe('Pago por órgão');
  });

  it('não perde o esquecido, não repete e apaga marcador sem gráfico', () => {
    expect(kinds(book().finish('Só texto.'))).toEqual(['paragraph', 'chart', 'chart']);
    expect(kinds(book().finish('[[grafico:1]]\n\n[[grafico:1]]\n\n[[grafico:9]]\n\n[[grafico:2]]'))).toEqual(['chart', 'chart']);
  });

  it('a versão corrigida substitui a anterior quando nenhuma foi citada', () => {
    const charts = createChartBook();
    charts.create(base);
    charts.create({ ...base, chart: 'horizontal' });
    const reply = charts.finish('Texto.');
    expect(reply.match(/```chart/g)).toHaveLength(1);
    expect(reply).toContain('"horizontal"');
  });

  it('não repete o gráfico que o modelo também escreveu por conta própria', () => {
    const charts = createChartBook();
    charts.create(base);
    const own = (change: object) => `Veja:\n\`\`\`chart\n${JSON.stringify({ ...base, ...change }, null, 2)}\n\`\`\`\nFim.`;
    expect(kinds(charts.finish(own({})))).toEqual(['paragraph', 'chart', 'paragraph']);
    expect(kinds(charts.finish(own({ title: 'Outro nome' })))).toEqual(['paragraph', 'chart', 'paragraph']);
    expect(kinds(charts.finish(own({ title: 'Outro', series: [{ name: 'x', values: [1, 2] }] })))).toEqual(['paragraph', 'chart', 'paragraph', 'chart']);
  });

  it('marcador dentro de um bloco não engole o resto da resposta', () => {
    for (const language of ['chart', '', 'text']) {
      expect(kinds(book().finish(`A\n\`\`\`${language}\n[[grafico:1]]\n\`\`\`\nB\n\n[[grafico:2]]`))).toEqual(['paragraph', 'chart', 'paragraph', 'chart']);
    }
  });

  it('devolve o erro ao modelo e limita a quantidade', () => {
    const charts = createChartBook();
    expect(charts.create({ chart: 'bar' }).data).toHaveProperty('error');
    for (let i = 0; i < 16; i += 1) charts.create({ ...base, title: `g${i}` });
    expect(charts.create(base).data).toHaveProperty('error');
  });

  it('título com crases ou marcação não escapa do bloco', () => {
    const charts = createChartBook();
    charts.create({ ...base, title: '``` <img src=x onerror=alert(1)> $& [[grafico:1]]' });
    expect(kinds(charts.finish('[[grafico:1]]'))).toEqual(['chart']);
  });
});

describe('fórmulas', () => {
  const maths = (text: string) => parseInline(text).flatMap((part) => (part.type === 'math' ? [part.text] : []));

  it.each([
    'Empenhou R$ 10 mi e pagou R$ 20 mi.',
    'De US$ 5 a US$ 9, ou R$5 e R$9.',
    'Custa $5 e depois $10 no total.',
    '**R$ 1.234,50** contra **R$ 2.000,00** (R$ 765,50 a menos)',
    'Em R$: 10; em US$: 20',
  ])('dinheiro não é fórmula: %s', (text) => {
    expect(maths(text)).toEqual([]);
    expect(plainText(text)).toBe(text.replace(/\*\*/g, ''));
  });

  it('reconhece as formas do LaTeX', () => {
    expect(maths('Taxa \\(\\frac{L}{D}\\), $x^2$, $n$ e $$a+b$$.')).toEqual(['\\frac{L}{D}', 'x^2', 'n', 'a+b']);
    expect(maths('R$ 10 mi, com $\\frac{a}{b}$, e R$ 20 mi')).toEqual(['\\frac{a}{b}']);
    expect(maths('`$x^2$`')).toEqual([]);
  });

  it('em destaque, numa linha, em várias ou em bloco', () => {
    const block = (text: string) => parseAnswer(text);
    expect(block('$$x = 1$$')).toEqual([{ type: 'math', text: 'x = 1' }]);
    expect(block('A:\n\\[\nx\n= 1\n\\]\nB')).toEqual([{ type: 'paragraph', text: 'A:' }, { type: 'math', text: 'x\n= 1' }, { type: 'paragraph', text: 'B' }]);
    expect(block('```math\nx\n```')).toEqual([{ type: 'math', text: 'x' }]);
    expect(block('$$ sem fim\n\ntexto').map((item) => item.type)).toEqual(['paragraph', 'paragraph']);
  });

  it('o KaTeX aceita o que se escreve em português', () => {
    const tex = '\\text{Execução} = \\frac{\\text{R$ 1.234,50}}{\\text{R\\$ 2.000,00}} \\times 100 = 61,7%';
    expect(readyTex(tex)).toContain('61{,}7\\%');
    expect(() => katex.renderToString(readyTex(tex), { throwOnError: true, strict: false })).not.toThrow();
    expect(katex.renderToString('\\href{javascript:alert(1)}{x}', { throwOnError: false, trust: false })).not.toContain('href=');
  });
});

describe('texto da resposta', () => {
  it('mantém listas, títulos, código e bloco sem fechamento', () => {
    const text = '## Título\n- a\n- b\n3. c\n---\n```sql\nselect 1\n\n| x |\n```\nfim\n```chart\n{"a":1';
    expect(parseAnswer(text)).toEqual([
      { type: 'heading', text: 'Título', level: 2 },
      { type: 'bullets', items: ['a', 'b'] },
      { type: 'numbers', start: 3, items: ['c'] },
      { type: 'code', language: 'sql', text: 'select 1\n\n| x |' },
      { type: 'paragraph', text: 'fim' },
      { type: 'chart', text: '{"a":1' },
    ]);
  });
  it('a barra dentro de fórmula, código ou escapada não divide a célula', () => {
    expect(tableCells('| a \\| b | `x|y` | \\(|z|\\) | R$ 1 |')).toEqual(['a | b', '`x|y`', '\\(|z|\\)', 'R$ 1']);
  });
});

describe('exportação', () => {
  const table = textTable('Órgãos & <b>', ['Órgão', '**Pago**'], [['A <script>|', '-3,2%'], ['=cmd()', 'R$ 1.234,50'], ['curta']]);

  it('planilha: vírgula decimal, número negativo intacto e fórmula neutralizada', () => {
    expect(toCsv(table.head, table.rows)).toBe('\ufeffÓrgão;Pago\r\nA <script>|;-3,2%\r\n\'=cmd();R$ 1.234,50\r\ncurta;');
    expect(toCsv(['a'], [[-1234.5], [null]])).toBe('\ufeffa\r\n-1234,5\r\n');
  });
  it('HTML escapa todo texto', () => {
    const page = toHtml(table);
    expect(page).not.toContain('A <script>');
    expect(page).toContain('A &lt;script&gt;|');
    expect(page).toContain('<title>Órgãos &amp; &lt;b&gt;</title>');
  });
  it('LaTeX e Markdown', () => {
    expect(toLatex(table)).toContain('-3,2\\%');
    expect(toLatex(table)).toContain('R\\$ 1.234,50');
    expect(toMarkdown(table).split('\n')[2]).toBe('| A <script>\\| | -3,2% |');
  });
  it('pergunta longa vira um título curto', () => {
    expect(textTable(`a\n b${'c'.repeat(300)}`, [], []).title).toHaveLength(140);
    expect(textTable('Curto', [], []).title).toBe('Curto');
  });
  it('nome de arquivo', () => {
    expect(fileName('Execução 2026: órgãos')).toBe('execucao-2026-orgaos');
    expect(fileName('???')).toBe('orcamento');
  });
});

describe('texto da resposta', () => {
  it('itálico vira itálico; nota com asterisco e nomes com sublinhado ficam como estão', () => {
    expect(parseInline('de *adiantamento de 13º salário* (sim)')[1]).toEqual({ type: 'em', text: 'adiantamento de 13º salário' });
    expect(parseInline('(*Vencimento em Atr*: R$ 1; *Grat LC274/14*: R$ 2)').filter((part) => part.type === 'em')).toHaveLength(2);
    expect(parseInline('**negrito** e _itálico_').map((part) => part.type)).toEqual(['strong', 'text', 'em']);
    for (const text of ['2026* e 2025* parciais', '* parcial até novembro', '2 * 3 * 4', 'get_payroll e get_pensions', '*sem fim']) {
      expect(parseInline(text)).toEqual([{ type: 'text', text }]);
    }
    expect(plainText('*a* **b**')).toBe('a b');
  });

  it('observação com ">" vira bloco e o "R$" não se separa do número', () => {
    expect(parseAnswer('> **Observação:** bruto\n> da folha\n\nfim')).toEqual([
      { type: 'quote', blocks: [{ type: 'paragraph', text: '**Observação:** bruto' }, { type: 'paragraph', text: 'da folha' }] },
      { type: 'paragraph', text: 'fim' },
    ]);
    expect(keepTogether('com R$ 356,26 e 15,5 mi em 10 minutos')).toBe('com R$\u00a0356,26 e 15,5\u00a0mi em 10 minutos');
  });
});
