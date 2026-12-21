import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { AssistantEffortTrack } from '@/components/domain/assistant-effort-track';
import { EFFORT_LAST_INDEX, effortIndex, effortIndexAt, effortIndexForKey, trackFraction } from './effort-scale';
import { AI_EFFORT_OPTIONS } from './types';

describe('trilho de esforço', () => {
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

  it('anuncia o nível a leitores de tela', () => {
    const html = renderToStaticMarkup(
      createElement(AssistantEffortTrack, { value: 'high', onChange: () => {}, variant: 'full' }),
    );
    expect(html).toContain('role="slider"');
    expect(html).toContain(`aria-valuenow="${effortIndex('high')}"`);
    expect(html).toContain('aria-valuetext="Alto. Raciocínio mais profundo."');
  });
});
