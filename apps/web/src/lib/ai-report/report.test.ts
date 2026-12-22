import { inflateRawSync } from 'node:zlib';
import { describe, expect, it, vi } from 'vitest';

vi.mock('server-only', () => ({}));

import { openMcpServer } from '@/lib/ai-agents/mcp-server';
import { createChartBook } from '@/lib/ai-assistant/chart-book';
import { conversationBody } from '@/lib/ai-assistant/history';
import { latexMath, mathProblem } from '@/lib/ai-assistant/math-safety';
import type { Report } from '@/lib/ai-assistant/report-format';
import { createReportBook, parseReport, REPORT_MARK, visibleArgs, type TryReport } from '@/lib/ai-assistant/report-spec';
import { BUDGET_ASSISTANT_TOOLS } from '@/lib/ai-assistant/tool-definitions';
import { chartImage } from './chart-image';
import { layoutTable, reportParts, typographic } from './content';
import { drawable, FONT_FILES, sansWidth } from './fonts';
import { latexDocument } from './latex';
import { reportWord } from './word';

const today = '2026-12-22';
const chart = { chart: 'bar', title: 'Pago por ano', valueFormat: 'reais', labels: ['2025', '2026'], series: [{ name: 'Pago', values: [10, 20] }] };
const filler = 'A execução do exercício seguiu o ritmo esperado para o período. '.repeat(5);
const read = (body: string, change: object = {}) => parseReport({ title: 'Título', body: `${body}\n\n${filler}`, ...change }, today);
const reportOf = (body: string) => read(body).report!;
const latex = (body: string, plainMath = false) => {
  const report = reportOf(body);
  return latexDocument(report, reportParts(report, sansWidth), { drawable, fonts: FONT_FILES, plainMath }).split('\\end{titlepage}')[1]!;
};
const every: TryReport = async (report) => ({ ready: report.formats, pages: 3 });

/** Um arquivo de dentro do .docx, que é um zip. */
function unzip(file: Buffer, name: string): string {
  let at = file.readUInt32LE(file.length - 22 + 16);
  for (;;) {
    expect(file.readUInt32LE(at)).toBe(0x02014b50);
    const [size, length, extra, comment, start] = [file.readUInt32LE(at + 20), file.readUInt16LE(at + 28), file.readUInt16LE(at + 30), file.readUInt16LE(at + 32), file.readUInt32LE(at + 42)];
    if (file.toString('utf8', at + 46, at + 46 + length) === name) {
      const from = start + 30 + file.readUInt16LE(start + 26) + file.readUInt16LE(start + 28);
      const data = file.subarray(from, from + size);
      return (file.readUInt16LE(at + 10) === 8 ? inflateRawSync(data) : data).toString('utf8');
    }
    at += 46 + length + extra + comment;
  }
}

describe('fórmulas do relatório', () => {
  it('recusa o que lê arquivo, redefine comando ou não é matemática', () => {
    for (const tex of ['\\input{/etc/passwd}', '\\def\\x{1}', '\\csname input\\endcsname', '\\catcode`\\%=12', '\\openin5=x', '^^5cinput{x}', '\\begin{filecontents}{a}\\end{filecontents}', '\\href{x}{y}', '\\write18{ls}', '\\text{\\input{x}}', '\\frac{1}{']) {
      expect(mathProblem(tex), tex).toBeTruthy();
    }
  });
  it('aceita o que os modelos costumam escrever', () => {
    for (const tex of ['E = \\frac{L}{D} \\times 100', '\\text{Execução} = 45,2%', '\\begin{aligned} a &= b \\\\ c &= d \\end{aligned}', '\\sum_{i=1}^{n} x_i ≤ 10', 'V = \\text{R$ 1.234,56}', 'execução = 2 × 3']) {
      expect(mathProblem(tex), tex).toBeNull();
    }
    expect(latexMath('execução × 2')).toBe('\\text{execução} \\times  2');
  });
});

describe('conferência do relatório', () => {
  it('diz o que falta, sem aceitar meio relatório', () => {
    expect(parseReport({ body: filler }, today).problem).toContain('título');
    expect(parseReport({ title: 'T', body: '## Resumo' }, today).problem).toContain('completo');
    expect(read('| a | b | c | d | e | f | g | h | i | j |\n|---|---|\n| 1 | 2 |').problem).toContain('10 colunas');
    expect(read('Veja \\(\\input{x}\\).').problem).toContain('\\input');
    expect(read('```chart\n{"chart":"bar"}\n```').problem).toContain('defeito');
  });
  it('entrega os dois formatos sem preferência e só o pedido quando há', () => {
    expect(reportOf('').formats).toEqual(['pdf', 'word']);
    expect(read('', { formats: ['docx'] }).report!.formats).toEqual(['word']);
    expect(read('', { formats: 'pdf', date: '2026-13-45' }).report).toMatchObject({ formats: ['pdf'], date: today });
  });
  it('não repete o título da capa no texto', () => {
    expect(reportOf('# Título\n\n## Resumo').body.startsWith('## Resumo')).toBe(true);
  });
});

describe('relatório na resposta', () => {
  const setup = (attempt: TryReport = every) => {
    const charts = createChartBook();
    charts.create(chart);
    return createReportBook({ charts, today, attempt });
  };
  const args = { title: 'Pagamentos', body: `## Resumo\n\n[[grafico:1]]\n\n${filler}` };

  it('leva o gráfico para o documento e não o repete na conversa', async () => {
    const book = setup();
    expect((await book.create(args)).summary).toBe('Relatório pronto em PDF e Word, 3 páginas');
    const { reply, report } = book.finish('Os pagamentos dobraram.');
    expect(reply).toBe('Os pagamentos dobraram.');
    expect(report!.body).toContain('```chart');
    expect(report!.pages).toBe(3);
  });
  it('sem pedido, não há documento', () => {
    expect(setup().finish('Resposta comum.').report).toBeUndefined();
  });
  it('avisa o modelo do formato que falhou e do gráfico que não existe', async () => {
    const book = setup(async () => ({ ready: ['word'] }));
    expect(JSON.stringify((await book.create(args)).data)).toContain('PDF não pôde ser gerado');
    expect(book.finish('ok').report!.formats).toEqual(['word']);
    expect((await setup().create({ ...args, body: `[[grafico:7]] ${filler}` })).summary).toContain('gráfico 7');
    expect((await setup(async () => ({ ready: [] })).create(args)).data).toHaveProperty('error');
  });
  it('sem rodada para a ferramenta, o texto depois da marca vira o documento', () => {
    const { reply, report } = setup().finish(`Segue.\n\n${REPORT_MARK}\n# Pagamentos\n\n## Resumo\n\n[[grafico:1]]\n\n${filler}`);
    expect(reply).toBe('Segue.');
    expect(report).toMatchObject({ title: 'Pagamentos', formats: ['pdf', 'word'] });
    // Marca sem relatório aproveitável: o texto não se perde.
    expect(setup().finish(`${REPORT_MARK}\nSó isto.`).reply).toContain('Só isto.');
  });
  it('o texto não se repete no registro das consultas', () => {
    expect(visibleArgs('create_report', args)).toEqual({ title: 'Pagamentos' });
  });
  it('sobrevive ao histórico', async () => {
    const book = setup();
    await book.create(args);
    const { reply: content, report } = book.finish('Pronto.');
    const model = { provider: 'claude-cli', id: 'x', label: 'X' };
    const saved = conversationBody.parse({ turns: [{ id: 'a', question: 'q', requested: model, answer: { content, report, trace: [], model } }] });
    expect(parseReport((saved.turns[0]!.answer as unknown as { report: Report }).report, today).report).toEqual(report);
  });
  it('chega pelo mesmo servidor de consultas que os três programas usam', async () => {
    const book = setup();
    const server = await openMcpServer(BUDGET_ASSISTANT_TOOLS, async (_name, input) => ({ content: JSON.stringify((await book.create(input)).data), isError: false }));
    try {
      const ask = async (method: string, params: object) =>
        (await (await fetch(server.url, { method: 'POST', body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }) })).json()).result;
      expect((await ask('tools/list', {})).tools.map((tool: { name: string }) => tool.name)).toContain('create_report');
      expect((await ask('tools/call', { name: 'create_report', arguments: args })).content[0].text).toContain('"ready":true');
    } finally {
      server.close();
    }
  });
});

describe('texto em LaTeX', () => {
  it('escapa tudo que o LaTeX interpretaria', () => {
    const text = latex('Custo 100% & R$ 5 #1 a_b {x} \\input{/etc/passwd} ~ ^');
    expect(text).toContain('Custo 100\\% \\& R\\$~5 \\#1 a\\_b \\{x\\} \\textbackslash{}input\\{/etc/passwd\\} \\textasciitilde{} \\textasciicircum{}');
    expect(latex('| a | b |\n|---|---|\n| [x] | * |')).toContain('{[}x] & {*}');
  });
  it('numera as seções, tira a numeração do modelo e mantém o ano', () => {
    const parts = reportParts(reportOf('## 1. Resumo\n### 1.1 Base\n## 2024 em números'), sansWidth).filter((part) => part.type === 'heading');
    expect(parts).toMatchObject([{ number: '1', level: 1, text: 'Resumo' }, { number: '1.1', level: 2, text: 'Base' }, { number: '2', text: '2024 em números' }]);
  });
  it('na segunda tentativa, as fórmulas vão como texto', () => {
    expect(latex('Veja \\(\\frac{a}{b}\\).')).toContain('\\(\\frac{a}{b}\\)');
    expect(latex('Veja \\(\\frac{a}{b}\\).', true)).toContain('\\textbackslash{}frac');
  });
  it('tira o emoji e curva as aspas', () => {
    expect(drawable('ok 🚀 → ≥ ç')).toBe('ok  → ≥ ç');
    expect(typographic('um "texto" entre (“a” "b")')).toBe('um “texto” entre (“a” “b”)');
  });
});

describe('tabelas do relatório', () => {
  it('ocupam a largura da página, sem quebrar número', () => {
    const many = Array.from({ length: 9 }, (_, i) => (i ? 'R$ 1.234.567.890,12' : 'Secretaria de Estado de Saúde'));
    for (const row of [['Saúde', 'R$ 1.234.567,89'], ['Nome de órgão muito comprido para caber numa linha só da tabela, com mais algumas palavras', 'R$ 1.234.567,89', '45,2%'], many]) {
      const table = layoutTable(row.map((_, i) => `Coluna ${i}`), [row, row], sansWidth);
      expect(table.shares.reduce((sum, item) => sum + item, 0)).toBeCloseTo(1, 5);
      row.forEach((cell, i) => {
        if (i) expect(table.shares[i]! * 453 - table.padding * 2, `${row.length} colunas`).toBeGreaterThanOrEqual(sansWidth(table.rows[0]![i]!, table.size) - 0.5);
        // O que sai da célula aparece no cabeçalho.
        expect(`${table.head[i]}${table.rows[0]![i]}`.includes('R$')).toBe(cell.includes('R$'));
      });
    }
  });
});

describe('arquivos', () => {
  it('desenha o gráfico em PNG, com as letras', () => {
    const { png, width } = chartImage(chart as never);
    expect(png.subarray(1, 4).toString()).toBe('PNG');
    expect(png.readUInt32BE(16)).toBe(width * 3);
  });
  it('monta um Word com títulos, tabela, imagem e equação', async () => {
    const file = await reportWord(reportOf(`## Resumo\n\n| Órgão | Pago |\n|---|---:|\n| SEE & SESACRE | R$ 5,00 |\n\n\`\`\`chart\n${JSON.stringify(chart)}\n\`\`\`\n\n$$ \\text{Execução} = \\frac{\\text{ação}}{\\text{b}} $$`));
    const xml = unzip(file, 'word/document.xml');
    expect(xml).toContain('SEE &amp; SESACRE');
    expect(xml).toContain('w:val="Heading1"');
    expect(xml.match(/<pic:pic/g)).toHaveLength(2);
    // Acentos inteiros, e numerador e denominador separados.
    expect(xml.match(/<m:oMath[\s\S]*<\/m:oMath>/)![0].match(/<m:t[ >][^<]*/g)!.map((item) => item.replace(/.*>/, ''))).toEqual(['Execução', '=', 'ação', 'b']);
  });
});
