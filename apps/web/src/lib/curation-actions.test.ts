import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { BudgetAction, Summary } from '@/types/domain';

const apiMock = vi.hoisted(() => vi.fn());
vi.mock('@/lib/api', () => ({ api: apiMock }));

import { fetchCurationSnapshot, reconcileCurationSnapshot } from './curation-actions';

const action = (id: string, assignments = 1) =>
  ({
    id,
    assignments: Array.from({ length: assignments }, (_, i) => ({ id: `${id}-a${i}` })),
    assignmentIds: [],
  }) as unknown as BudgetAction;

const summary = (assignments: number) => ({ assignments }) as unknown as Summary;

/** Devolve, por rota, o que a API devolveria para o exercício pedido na query. */
function stubApi(byYear: Record<string, { actions: BudgetAction[]; summary: Summary }>) {
  apiMock.mockImplementation(async (path: string) => {
    const year = new URL(path, 'http://localhost').searchParams.get('year') ?? 'corrente';
    const data = byYear[year];
    if (!data) throw new Error(`exercício inesperado: ${year}`);
    return path.startsWith('/budget-actions') ? data.actions : data.summary;
  });
}

beforeEach(() => {
  apiMock.mockReset();
});

describe('fetchCurationSnapshot', () => {
  it('pede o exercício em uso nas duas rotas', async () => {
    stubApi({ '2025': { actions: [action('a25')], summary: summary(1) } });
    await fetchCurationSnapshot(2025);
    expect(apiMock.mock.calls.map(([path]) => path).sort()).toEqual([
      '/budget-actions?year=2025',
      '/reports/summary?year=2025',
    ]);
  });

  it('sem exercício (secretaria) segue sem ?year=, como antes', async () => {
    stubApi({ corrente: { actions: [action('a26')], summary: summary(1) } });
    await fetchCurationSnapshot(null);
    expect(apiMock.mock.calls.map(([path]) => path).sort()).toEqual([
      '/budget-actions',
      '/reports/summary',
    ]);
  });
});

describe('reconcileCurationSnapshot', () => {
  it('numa tela de exercício anterior, aplica o snapshot do MESMO exercício', async () => {
    stubApi({
      '2025': { actions: [action('a25', 2)], summary: summary(2) },
      corrente: { actions: [action('a26', 5), action('b26', 5)], summary: summary(10) },
    });
    const setActions = vi.fn();
    const setSummary = vi.fn();
    const applied = await reconcileCurationSnapshot([action('a25', 2)], setActions, setSummary, 2025);
    expect(applied).toBe(true);
    expect(setActions.mock.calls[0]![0].map((a: BudgetAction) => a.id)).toEqual(['a25']);
    expect(setSummary).toHaveBeenCalledWith(summary(2));
  });

  it('preserva o estado otimista quando o snapshot regride (comportamento existente)', async () => {
    stubApi({ '2025': { actions: [], summary: summary(0) } });
    const setActions = vi.fn();
    const setSummary = vi.fn();
    const applied = await reconcileCurationSnapshot([action('a25')], setActions, setSummary, 2025);
    expect(applied).toBe(false);
    expect(setActions).not.toHaveBeenCalled();
    expect(setSummary).not.toHaveBeenCalled();
  });
});
