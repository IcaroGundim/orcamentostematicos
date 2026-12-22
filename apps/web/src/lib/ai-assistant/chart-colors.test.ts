import { describe, expect, it } from 'vitest';
import { CHART_CATEGORICAL } from '@/lib/chart-palette';
import { createChartBook } from './chart-book';
import { isDrawable, PALETTE_IDS, PALETTE_SIZE, PALETTES, paletteFor, readable } from './chart-colors';
import { contrastOnWhite, readsApart } from './color-math';
import { parseChart, parseChartJson } from './chart-spec';
import { initialView, viewChart } from './chart-view';

const base = { chart: 'bar', title: 'T', valueFormat: 'reais', labels: ['a', 'b'], series: [{ name: 'Pago', values: [1, 2] }, { name: 'Liquidado', values: [3, 4] }] };
const colorsOf = (input: object, view = {}) => {
  const spec = parseChart(input).spec!;
  return viewChart(spec, { ...initialView(spec), ...view }).legend.map((item) => item.color);
};

describe('cores dos gráficos', () => {
  it('são 24 paletas de doze tons, visíveis no branco e distintos do vizinho', () => {
    for (const id of PALETTE_IDS) {
      expect(new Set(PALETTES[id].colors).size, id).toBe(PALETTE_SIZE);
      expect(PALETTES[id].colors.every((color) => contrastOnWhite(color) >= 1.8), id).toBe(true);
      expect(PALETTES[id].colors.every((color, i, all) => i === 0 || readsApart(color, all[i - 1]!)), id).toBe(true);
    }
    expect(PALETTE_IDS).toHaveLength(24);
    expect(PALETTES.variada.colors.slice(0, 8)).toEqual([...CHART_CATEGORICAL]);
  });

  it('gráfico antigo, sem paleta, não muda de cor', () => {
    expect(colorsOf(base)).toEqual(CHART_CATEGORICAL.slice(0, 2));
  });

  it('aceita paleta e cor pedida, e ignora a que não serve', () => {
    expect(colorsOf({ ...base, palette: 'ipe' })).toEqual(PALETTES.ipe.colors.slice(0, 2));
    expect(colorsOf({ ...base, palette: 'inexistente' })).toEqual(CHART_CATEGORICAL.slice(0, 2));
    expect(colorsOf({ ...base, palette: 'ipe', colors: ['#FFFFFF', '#CC0000'] })).toEqual([PALETTES.ipe.colors[0], '#cc0000']);
    expect(['red', '#fff', '#ffffee', 3].some(isDrawable)).toBe(false);
  });

  it('na pizza, a cor pedida segue o item, mesmo com as fatias reordenadas', () => {
    const pie = { ...base, chart: 'pie', series: [base.series[0]], colors: ['#111111', '#222222'] };
    const spec = parseChart(pie).spec!;
    expect(viewChart(spec).legend.map(({ name, color }) => [name, color])).toEqual([['b', '#222222'], ['a', '#111111']]);
  });

  it('a escolha da IA fica como veio quando se lê bem, e é corrigida quando não', () => {
    expect(readable(['#cc0000', '#0055cc'], 2, 'ipe')).toEqual(['#cc0000', '#0055cc']);
    // Dois verdes iguais: o segundo muda de luz. Branco e cor faltando: vêm da paleta.
    const fixed = readable(['#2f7d4f', '#2f7d4f', null, '#fefefe'], 5, 'arara');
    expect(fixed[0]).toBe('#2f7d4f');
    expect(new Set(fixed).size).toBe(5);
    fixed.forEach((color, i) => i > 0 && expect(readsApart(color, fixed[i - 1]!), `${fixed[i - 1]} ${color}`).toBe(true));
    // Vermelho e verde de mesma luz se confundem no daltonismo.
    const [red, green] = readable(['#c0504d', '#6f8f3a'], 2, 'variada');
    expect(readsApart(red!, green!)).toBe(true);
  });

  it('as cores saem corrigidas da ferramenta', () => {
    const charts = createChartBook();
    charts.create({ ...base, chart: 'pie', labels: ['a', 'b', 'c'], series: [{ name: 'x', values: [10, 40, 30] }], colors: ['#0055cc', '#cc0000', '#cc0000'] });
    const spec = parseChartJson(charts.finish('[[grafico:1]]').match(/```chart\n(.*)\n```/)![1]!).spec!;
    expect(spec.colors!.slice(0, 2)).toEqual(['#0055cc', '#cc0000']);
    expect(readsApart(spec.colors![1]!, spec.colors![2]!)).toBe(true);
  });

  it('sem escolha, varia entre as respostas e repete para a mesma medida', () => {
    expect(paletteFor(['Pago'])).toBe(paletteFor(['Pago']));
    const names = ['Pago', 'ICMS', 'IPVA', 'FPE', 'Folha', 'Servidores', 'Contratos', 'Saúde', 'Educação', 'Dotação', 'Empenhado', 'Receita'];
    expect(new Set(names.map((name) => paletteFor([name]))).size).toBeGreaterThanOrEqual(8);
    const charts = createChartBook();
    charts.create(base);
    const block = charts.finish('[[grafico:1]]').match(/```chart\n(.*)\n```/)![1]!;
    expect(parseChartJson(block).spec?.palette).toBe(paletteFor(['Pago', 'Liquidado']));
  });
});
