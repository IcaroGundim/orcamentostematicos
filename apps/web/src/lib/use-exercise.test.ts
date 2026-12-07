import { describe, expect, it } from 'vitest';
import { buildExerciseQuery, exerciseQuery, resolveLoadedYearMismatch } from './use-exercise';

describe('use-exercise helpers', () => {
  it('sets exercicio parameter for non-current years while preserving other query params', () => {
    expect(buildExerciseQuery('aba=credits', 2025, 2026)).toBe('aba=credits&exercicio=2025');
    expect(buildExerciseQuery('', 2025, null)).toBe('exercicio=2025');
  });

  it('removes exercicio parameter when selecting the current year', () => {
    expect(buildExerciseQuery('exercicio=2025&aba=credits', 2026, 2026)).toBe('aba=credits');
    expect(buildExerciseQuery('exercicio=2025', 2026, 2026)).toBe('');
  });

  it('builds API query suffix only when year is resolved', () => {
    expect(exerciseQuery(null)).toBe('');
    expect(exerciseQuery(2025)).toBe('?year=2025');
    expect(exerciseQuery(2025, '&')).toBe('&year=2025');
  });

  it('only emits a fallback year when the server returned a different year for that exact request', () => {
    // Troca 2026 -> 2025 bem-sucedida: mesmo ano retornado pelo servidor, nada a reescrever.
    expect(resolveLoadedYearMismatch(2025, 2025)).toBeNull();
    // Sem parâmetro explícito na URL: nada a reescrever.
    expect(resolveLoadedYearMismatch(null, 2026)).toBeNull();
    // Exercício inexistente na URL (?exercicio=2099): alinha para o devolvido pelo servidor.
    expect(resolveLoadedYearMismatch(2099, 2026)).toBe(2026);
  });
});
