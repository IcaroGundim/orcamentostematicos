import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { EffortPill } from '@/components/domain/assistant/effort-pill';
import {
  EFFORT_LAST_INDEX,
  effortIndex,
  effortIndexAt,
  effortIndexForKey,
  particleSpeed,
  purpleShare,
  trackFraction,
} from './effort-scale';
import { AI_EFFORT_OPTIONS } from './types';

describe('pílula de esforço', () => {
  it('encaixa no nível mais próximo do ponto solto', () => {
    // Trilho de 200 px começando em x = 100, com seis paradas a cada 40 px.
    const levelAt = (x: number) => AI_EFFORT_OPTIONS[effortIndexAt(trackFraction(x, 100, 200))]!.id;
    expect([100, 119, 121, 180, 259, 262, 300].map(levelAt)).toEqual([
      'auto', 'auto', 'low', 'medium', 'xhigh', 'xhigh', 'max',
    ]);
  });

  it('prende o arraste às pontas e não divide por zero', () => {
    expect(trackFraction(-500, 100, 200)).toBe(0);
    expect(trackFraction(9000, 100, 200)).toBe(1);
    expect(trackFraction(150, 100, 0)).toBe(0);
  });

  it('anda pelo teclado sem sair da escala', () => {
    expect(effortIndexForKey('ArrowRight', 0)).toBe(1);
    expect(effortIndexForKey('ArrowRight', EFFORT_LAST_INDEX)).toBe(EFFORT_LAST_INDEX);
    expect(effortIndexForKey('ArrowLeft', 0)).toBe(0);
    expect(effortIndexForKey('End', 0)).toBe(EFFORT_LAST_INDEX);
    expect(effortIndexForKey('Tab', 2)).toBeNull();
  });

  it('acelera a cada nível e só fica roxa no Máximo', () => {
    const levels = AI_EFFORT_OPTIONS.map((_, index) => index / EFFORT_LAST_INDEX);
    const speeds = levels.map(particleSpeed);
    for (let i = 1; i < speeds.length; i += 1) expect(speeds[i]! / speeds[i - 1]!).toBeCloseTo(2.07, 1);
    levels.slice(0, -1).forEach((level) => expect(purpleShare(level)).toBeCloseTo(0));
    expect(purpleShare(1)).toBeCloseTo(1);
    expect(purpleShare(0.9)).toBeCloseTo(0.5);
  });

  it('anuncia o nível a leitores de tela', () => {
    const html = renderToStaticMarkup(
      createElement(EffortPill, { value: 'high', onChange: () => {}, active: true }),
    );
    expect(html).toContain('role="slider"');
    expect(html).toContain(`aria-valuenow="${effortIndex('high')}"`);
    expect(html).toContain('aria-valuetext="Alto. Raciocínio mais profundo."');
  });
});
