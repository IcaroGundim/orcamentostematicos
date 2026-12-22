import { expect, it } from 'vitest';
import { createChartBook } from './chart-book';
import { isPalette, PALETTE_IDS, paletteFor } from './chart-colors';

const names = Array.from({ length: 400 }, (_, i) => `Despesa liquidada ${i}`);

it('todo nome de série sorteia uma paleta que existe, e todas são usadas', () => {
  const drawn = names.map((name) => paletteFor([name]));
  expect(drawn.every(isPalette)).toBe(true);
  expect(new Set(drawn).size).toBe(PALETTE_IDS.length);
});

it('cores escolhidas sem paleta não impedem o gráfico', () => {
  for (const name of names.slice(0, 40)) {
    for (const chart of ['bar', 'pie']) {
      const { data } = createChartBook().create({ chart, title: 'T', valueFormat: 'reais', labels: ['2025', '2026'], colors: ['#0b5fa5'], series: [{ name, values: [1, 2] }] });
      expect(data).toHaveProperty('marker');
    }
  }
});
