import { describe, expect, it } from 'vitest';
import { chatHistory } from './conversation';
import { passageLine, passageOf, withPassage } from './passage';
import { changedBlocks, locateBlocks, reportBlocks, type PageItem } from './report-blocks';

const CHART = '```chart\n{"chart":"bar","title":"Liquidado","valueFormat":"reais","labels":["2025","2026"],"series":[{"name":"Saúde","values":[1,2]}]}\n```';
const BODY = `## Resumo

A despesa **cresceu** 12% no exercício de 2026, puxada pela saúde.

- Pessoal: R$ 10 mi no ano inteiro
- Obras: R$ 5 mi no ano inteiro

## Análise

${CHART}

O índice \\(a/b\\) mede a execução da despesa autorizada no ano.

$$x = y$$

| Órgão | Valor |
| --- | --- |
| SESACRE | 10 |`;

const item = (page: number, line: number, text: string, extra: Partial<PageItem> = {}): PageItem => ({ page, text, left: 0.1, right: 0.6, top: line / 100, bottom: (line + 2) / 100, ...extra });
const PAGES: PageItem[] = [
  item(0, 20, 'Título da capa'), item(0, 10, '', { image: true }),
  item(1, 10, 'Sumário'), item(1, 14, '1 Resumo . . . 3'), item(1, 18, '2 Análise . . . 3'),
  item(2, 10, '1'), item(2, 10, 'Resumo'),
  item(2, 14, 'A despesa '), item(2, 14, 'cresceu', { left: 0.6, right: 0.7 }), item(2, 14, '12% no exer-', { right: 0.9 }), item(2, 17, 'cício de 2026, puxada pela saúde.'),
  item(2, 22, 'Pessoal: R$ 10 mi no ano inteiro'), item(2, 26, 'Obras: R$ 5 mi no ano inteiro'),
  item(2, 80, 'Análise'),
  item(3, 10, '', { image: true, bottom: 0.4 }),
  item(3, 44, 'O índice '), item(3, 44, 'a/b'), item(3, 44, 'mede a execução da despesa autorizada no ano.'),
  item(3, 50, 'x = y'),
  item(3, 56, 'Órgão'), item(3, 56, 'Valor'), item(3, 60, 'SESACRE'), item(3, 60, '10'),
];

describe('trechos do relatório', () => {
  const blocks = reportBlocks(BODY);

  it('separa o que se pode marcar, com a seção e o texto exato', () => {
    expect(blocks.map((block) => block.kind)).toEqual(['heading', 'paragraph', 'item', 'item', 'heading', 'chart', 'paragraph', 'math', 'table']);
    expect(blocks[2]).toMatchObject({ source: '- Pessoal: R$ 10 mi no ano inteiro', section: '1 Resumo' });
    expect(blocks[5]).toMatchObject({ source: 'Liquidado', section: '2 Análise' });
    expect(BODY).toContain(blocks[8]!.source);
  });

  it('acha cada um na página, sem confundir com a capa e o sumário', () => {
    const boxes = locateBlocks(blocks, PAGES);
    expect(boxes.map((list) => list.map((box) => [box.page, Math.round(box.top * 100), Math.round(box.bottom * 100)]))).toEqual([
      [[2, 10, 12]], [[2, 14, 19]], [[2, 22, 24]], [[2, 26, 28]], [[2, 80, 82]], [[3, 10, 40]], [[3, 44, 46]], [[3, 50, 52]], [[3, 56, 62]],
    ]);
    expect(new Set(boxes.flat().map((box) => `${box.left}-${box.right}`)).size).toBe(1);
  });

  it('a fórmula não leva o número do trecho seguinte', () => {
    const body = BODY.replace('| Órgão | Valor |\n| --- | --- |\n| SESACRE | 10 |', '1. Consulte a dotação atualizada');
    const page = [...PAGES.slice(0, -4), item(3, 56, '1.'), item(3, 56, 'Consulte a dotação atualizada')];
    expect(locateBlocks(reportBlocks(body), page)[7]).toMatchObject([{ page: 3, top: 0.5, bottom: 0.52 }]);
  });

  it('o que não está na página fica sem lugar, e os outros não se perdem', () => {
    const boxes = locateBlocks(blocks, PAGES.filter((one) => !one.text.startsWith('Pessoal')));
    expect(boxes[2]).toEqual([]);
    expect(boxes[3]).toHaveLength(1);
    expect(locateBlocks(blocks, [])).toEqual(blocks.map(() => []));
  });

  it('trecho mais curto na página não avança sobre o seguinte', () => {
    const boxes = locateBlocks(blocks, PAGES.map((one) => (one.text.startsWith('cício') ? { ...one, text: 'cício de 2026, pela saúde.' } : one)));
    expect(boxes[1]).toMatchObject([{ bottom: 0.19 }]);
    expect(boxes[2]).toMatchObject([{ top: 0.22 }]);
  });

  it('diz o que mudou entre duas versões', () => {
    expect(changedBlocks(blocks, reportBlocks(BODY.replace('Obras: R$ 5 mi', 'Obras: R$ 6 mi')))).toEqual([3]);
  });

  it('leva o trecho ao modelo sem passar do teto, e curto nas perguntas antigas', () => {
    const passage = passageOf([blocks[8]!], 4);
    expect(passageLine(passage)).toBe('Tabela em “Análise”, página 4');
    expect(withPassage('Resumir', passage)).toMatch(/^Resumir\n[\s\S]*seção 2 Análise[\s\S]*edit_report[\s\S]*\| SESACRE \| 10 \|$/);
    const long = { ...passage, parts: ['a'.repeat(30_000)] };
    const model = { provider: 'openai' as const, id: 'm', label: 'M' };
    const [past, , now] = chatHistory([{ id: '1', question: 'x', passage: long, requested: model, answer: { content: 'ok', trace: [], model } }], 'b'.repeat(2000), undefined, long);
    expect(past!.content.length).toBeLessThan(1000);
    expect(now!.content.length).toBeLessThan(8000);
  });
});
