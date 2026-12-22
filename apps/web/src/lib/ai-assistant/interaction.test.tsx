import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { drawChart } from '@/components/domain/assistant/chart-svg';
import { CHART_OTHER } from '@/lib/chart-palette';
import { PALETTES } from './chart-colors';
import { CHART_KINDS, parseChart, type ChartSpec } from './chart-spec';
import { canHide, canSort, forExport, initialView, otherKinds, pieSlices, viewChart, type ChartView } from './chart-view';
import { cellNumber, tableOrder } from './table-view';
import { textTable, toHtml } from './visual-export';

const chart = (change: object) =>
  parseChart({ chart: 'bar', title: 'T', valueFormat: 'reais', labels: ['a', 'b', 'c'], series: [{ name: 'x', values: [10, 30, 20] }, { name: 'y', values: [1, null, 3] }], ...change }).spec!;
const see = (spec: ChartSpec, change: Partial<ChartView>) => viewChart(spec, { ...initialView(spec), ...change });

describe('mudar o gráfico na tela', () => {
  it('ocultar uma série não muda a cor das outras', () => {
    const viewed = see(chart({}), { hidden: [0] });
    expect(viewed.spec.series.map((item) => item.name)).toEqual(['y']);
    expect(viewed.legend).toMatchObject([{ hidden: true }, { hidden: false, color: PALETTES.variada.colors[1] }]);
    expect(canHide(viewed)).toBe(false);
  });

  it('ordena pela soma do que está visível', () => {
    expect(see(chart({}), { sorted: true }).spec.labels).toEqual(['b', 'c', 'a']);
    expect(see(chart({}), { sorted: true, hidden: [0] }).spec.labels).toEqual(['c', 'a', 'b']);
    expect(canSort(see(chart({ labels: ['2024', '2025', '2026'] }), {}), false)).toBe(false);
  });

  it('aproxima um trecho, em períodos e em plots', () => {
    const line = see(chart({ chart: 'line' }), { range: [1, 2] });
    expect(line).toMatchObject({ offset: 1, spec: { labels: ['b', 'c'] } });
    const plot = chart({ chart: 'scatter', labels: ['p', 'q', 'r'], series: [{ name: 's', x: [1, 5, 9], values: [1, 2, 3] }] });
    expect(see(plot, { range: [4, 9] }).spec).toMatchObject({ labels: ['q', 'r'], series: [{ x: [5, 9], values: [2, 3] }] });
  });

  it('só oferece tipos que não distorcem', () => {
    const one = [{ name: 'x', values: [10, 30, 20] }];
    expect(otherKinds(chart({ series: one }))).toEqual(['bar', 'horizontal']);
    expect(otherKinds(chart({ series: one, chart: 'pie' }))).toEqual(['bar', 'horizontal', 'pie']);
    expect(otherKinds(chart({ series: one, labels: ['jan', 'fev', 'mar'] }))).toEqual(['line', 'area', 'bar', 'horizontal']);
    expect(otherKinds(chart({}))).toEqual(['bar', 'horizontal']);
    expect(otherKinds(chart({ chart: 'stacked' }))).toEqual(['bar', 'horizontal', 'stacked']);
  });

  it('ano parcial com asterisco é período, e % no nome da série vira unidade', () => {
    const spec = chart({ chart: 'line', valueFormat: 'numero', labels: ['2024', '2025', '2026*'], series: [{ name: '% na receita', values: [4, 5, 5.2] }] });
    expect(otherKinds(spec)).toContain('area');
    expect(spec.valueFormat).toBe('percentual');
    expect(chart({ valueFormat: 'numero' }).valueFormat).toBe('numero');
  });

  it('até 6 períodos abrem em colunas; séries longas, em linhas', () => {
    const kind = (labels: string[], type = 'line') =>
      initialView(chart({ chart: type, labels, series: [{ name: 'x', values: labels.map((_, i) => i + 1) }] })).kind;
    expect(kind(['2022', '2023', '2024', '2025', '2026*'])).toBe('bar');
    const months = Array.from({ length: 7 }, (_, i) => `${String(i + 1).padStart(2, '0')}/2026`);
    expect(kind(months.slice(0, 6))).toBe('bar');
    expect(kind(months)).toBe('line');
    expect(kind(['2024', '2025'], 'area')).toBe('bar');
    expect(kind(months, 'area')).toBe('area');
  });

  it('escreve o número em cada coluna e em cada ponto da linha', () => {
    const labels = Array.from({ length: 10 }, (_, i) => `${String(i + 1).padStart(2, '0')}/2026`);
    const series = [0, 1, 2].map((s) => ({ name: `s${s}`, values: labels.map((_, i) => 1111 + s * 3000 + i * 10) }));
    const written = (type: string, width: number) => {
      const spec = chart({ chart: type, labels, valueFormat: 'reais', series });
      const html = renderToStaticMarkup(<>{drawChart(viewChart(spec, { ...initialView(spec), kind: spec.chart }), width, 'Arial').nodes}</>);
      return html.match(/data-cap/g)?.length ?? 0;
    };
    expect(written('bar', 720)).toBe(30);
    expect(written('bar', 400)).toBe(30);
    expect(written('line', 720)).toBe(30);
  });

  it('ocultar "Demais" tira da planilha tudo o que ele juntava', () => {
    const labels = Array.from({ length: 16 }, (_, i) => `n${i}`);
    const pie = chart({ chart: 'pie', labels, series: [{ name: 'x', values: labels.map((_, i) => 16 - i) }] });
    expect(pieSlices(pie).at(-1)).toMatchObject({ name: 'Demais (5)', value: 15, color: CHART_OTHER });
    expect(see(pie, { hidden: [11] }).spec.labels).toEqual(labels.slice(0, 11));
  });

  it('nenhuma combinação de cliques quebra o desenho', () => {
    const plots = [{ name: 'x', x: [1, 2, 3], values: [5, -2, 9] }, { name: 'y', x: [7, 8, 9], values: [1, 1, 1] }];
    let drawn = 0;
    for (const kind of CHART_KINDS) {
      const plot = kind === 'scatter' || kind === 'curve';
      const spec = chart({ chart: kind, ...(plot ? { labels: [], series: plots } : {}), ...(kind === 'pie' ? { series: [{ name: 'x', values: [10, 30, 20] }] } : {}) });
      for (const other of otherKinds(spec)) {
        for (const hidden of [[], [0], [1]]) {
          for (const range of [null, [0, 1], [1, 1], [2, 3]] as const) {
            for (const width of [240, 700]) {
              const viewed = see(spec, { kind: other, hidden: [...hidden], sorted: range === null, range: other === 'pie' ? null : range && [...range] });
              for (const touch of [undefined, { focus: 0, onFocus() {}, onToggle() {} }]) {
                const drawing = drawChart(viewed, width, 'x', touch);
                const markup = renderToStaticMarkup(<svg>{drawing.nodes}{drawing.hits.map((hit, i) => <g key={i}>{hit.mark}</g>)}</svg>);
                expect(`${markup}${drawing.height}`, `${kind}>${other} ${hidden} ${range}`).not.toMatch(/NaN|Infinity|undefined/);
                drawn += 1;
              }
            }
          }
        }
      }
    }
    expect(drawn).toBeGreaterThan(500);
  });

  it('o que se exporta diz o que foi ocultado e qual trecho ficou', () => {
    const pie = chart({ chart: 'pie', series: [{ name: 'x', values: [10, 30, 20] }], footnote: 'Fonte: QDD.' });
    const view = { ...initialView(pie), hidden: [0] };
    const drawing = drawChart(forExport(viewChart(pie, view), view), 700, 'x');
    expect(renderToStaticMarkup(<svg>{drawing.nodes}</svg>)).toContain('Fonte: QDD. Oculto nesta versão: b. Totais e percentuais só do que está visível.');
    const line = chart({ chart: 'line' });
    const part = { ...initialView(line), range: [1, 2] as [number, number] };
    expect(forExport(viewChart(line, part), part).spec.footnote).toBe('Só o trecho de b a c.');
    expect(forExport(viewChart(line), initialView(line)).spec.footnote).toBeUndefined();
  });

  it('a legenda exportada não traz o que foi ocultado', () => {
    const viewed = see(chart({ series: [1, 2, 3].map((n) => ({ name: `serie${n}`, values: [n, n, n] })) }), { hidden: [1] });
    const markup = (touch?: Parameters<typeof drawChart>[3]) => renderToStaticMarkup(<svg>{drawChart(viewed, 700, 'x', touch).nodes}</svg>);
    expect(markup()).not.toContain('serie2');
    expect(markup({ focus: null, onFocus() {}, onToggle() {} })).toContain('serie2');
  });
});

describe('tabela na tela', () => {
  it('lê os números como se escrevem em português', () => {
    const cells = { 'R$ 1.234,50': 1234.5, 'R$ 1,92 bi': 1.92e9, 'R$ 610 mi': 6.1e8, '15 mil': 15000, '-3,2%': -3.2, '(12)': -12, '1.234': 1234, '1.5': 1.5, '-R$ 45 mi': -4.5e7 };
    for (const [cell, value] of Object.entries(cells)) expect(cellNumber(cell), cell).toBeCloseTo(value, 4);
    expect(cellNumber('SEE')).toBeNull();
  });

  const rows = [['SEE', 'R$ 610 mi'], ['Saúde', 'R$ 1,4 bi'], ['Água', '–'], ['Total', 'R$ 2 bi']];
  it('ordena pelo valor, com vazio e total no fim', () => {
    expect(tableOrder(rows, { column: 1, descending: true }, '')).toEqual([1, 0, 2, 3]);
    expect(tableOrder(rows, { column: 1, descending: false }, '')).toEqual([0, 1, 2, 3]);
    expect(tableOrder(rows, { column: 0, descending: false }, '')).toEqual([2, 1, 0, 3]);
    expect(tableOrder([['a', '02/01/2026'], ['b', '15/12/2025']], { column: 1, descending: false }, '')).toEqual([1, 0]);
  });
  it('filtra sem acento e sem o total', () => {
    expect(tableOrder(rows, null, 'agua')).toEqual([2]);
    expect(tableOrder(rows, null, 'r$')).toEqual([0, 1]);
  });
});

describe('página exportada', () => {
  it('ordena datas pela data e avisa do filtro', () => {
    const page = toHtml({ ...textTable('T', ['Contrato', 'Fim'], [['a', '02/01/2026'], ['b', '']]), note: 'Filtro “a”: 1 de 2 linhas.' });
    expect(page).toContain('data-v="20260102"');
    expect(page).toContain('<p>Filtro “a”: 1 de 2 linhas.</p>');
  });

  it('leva as leituras sem deixar um nome virar código', () => {
    const page = toHtml(textTable('T', ['Órgão', 'Valor'], [['</script><script>alert(1)</script>', '-R$ 45 mi'], ['Total', 'R$ 1 mi']]), {
      svg: '<svg></svg>', margin: 28, area: [0, 10], seek: 'x',
      hits: [{ x: 1, y: 2, title: '</script><script>alert(1)</script>', rows: [] }],
    });
    expect(page).not.toContain('<script>alert');
    expect(page.match(/<\/script>/g)).toHaveLength(2);
    expect(page).toContain('data-v="-45000000"');
    expect(page).toContain('data-total="1"');
    const script = page.slice(page.lastIndexOf('<script>') + 8, page.lastIndexOf('</script>'));
    expect(() => new Function(script)).not.toThrow();
  });
});
