import { describe, expect, it } from 'vitest';
import { CHART_CATEGORICAL } from '@/lib/chart-palette';
import { createChartBook } from './chart-book';
import { contrastOnWhite, isDrawable, PALETTE_IDS, PALETTE_SIZE, PALETTES, paletteFor } from './chart-colors';
import { parseChart, parseChartJson } from './chart-spec';
import { initialView, viewChart } from './chart-view';

const base = { chart: 'bar', title: 'T', valueFormat: 'reais', labels: ['a', 'b'], series: [{ name: 'Pago', values: [1, 2] }, { name: 'Liquidado', values: [3, 4] }] };
const colorsOf = (input: object, view = {}) => {
  const spec = parseChart(input).spec!;
  return viewChart(spec, { ...initialView(spec), ...view }).legend.map((item) => item.color);
};

describe('cores dos gráficos', () => {
  it('são seis paletas de doze tons distintos e visíveis no branco', () => {
    for (const id of PALETTE_IDS) {
      expect(new Set(PALETTES[id].colors).size, id).toBe(PALETTE_SIZE);
      expect(PALETTES[id].colors.every((color) => contrastOnWhite(color) >= 2), id).toBe(true);
    }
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

  it('a paleta escolhida na tela vale mais que a cor pedida', () => {
    expect(colorsOf({ ...base, colors: ['#111111', '#222222'] }, { palette: 'terra' })).toEqual(PALETTES.terra.colors.slice(0, 2));
  });

  it('sem escolha, varia entre as respostas e repete para a mesma medida', () => {
    expect(paletteFor(['Pago'])).toBe(paletteFor(['Pago']));
    const names = ['Pago', 'ICMS', 'IPVA', 'FPE', 'Folha', 'Servidores', 'Contratos', 'Saúde', 'Educação', 'Dotação', 'Empenhado', 'Receita'];
    expect(new Set(names.map((name) => paletteFor([name]))).size).toBeGreaterThanOrEqual(4);
    const charts = createChartBook();
    charts.create(base);
    const block = charts.finish('[[grafico:1]]').match(/```chart\n(.*)\n```/)![1]!;
    expect(parseChartJson(block).spec?.palette).toBe(paletteFor(['Pago', 'Liquidado']));
  });
});
