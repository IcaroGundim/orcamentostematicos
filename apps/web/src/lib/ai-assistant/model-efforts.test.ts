import { expect, it } from 'vitest';
import { effortIndexForKey, nearestLevel } from './effort-scale';
import { effortFor, groupByEffort } from './model-efforts';

it('junta os níveis de um modelo e deixa os outros como estão', () => {
  const models = groupByEffort([
    { id: 'g-high', label: 'G (High)' },
    { id: 'g-xhigh', label: 'G (XHigh)' },
    { id: 'g-low', label: 'G (Low)' },
    { id: 'orq', label: 'Orchestrator (Neon)', supportsReasoning: false },
    { id: 'qwen-max', label: 'Qwen Max' },
  ]);
  expect(models).toEqual([
    { id: 'g', label: 'G', efforts: ['low', 'high', 'xhigh'] },
    { id: 'orq', label: 'Orchestrator (Neon)', supportsReasoning: false },
    { id: 'qwen-max', label: 'Qwen Max' },
  ]);
});

it('usa o nível pedido ou o mais próximo abaixo', () => {
  expect(effortFor(['low', 'medium', 'high'], 'max')).toBe('high');
  expect(effortFor(['low', 'medium', 'high'], 'auto')).toBe('medium');
  expect(effortFor(['high'], 'low')).toBe('high');
});

it('a pílula para só nos níveis que o modelo tem', () => {
  const levels = [0, 1, 3];
  expect(nearestLevel(5, levels)).toBe(3);
  expect(effortIndexForKey('ArrowRight', 1, levels)).toBe(3);
  expect(effortIndexForKey('ArrowLeft', 3, levels)).toBe(1);
  expect(effortIndexForKey('End', 0, levels)).toBe(3);
});
