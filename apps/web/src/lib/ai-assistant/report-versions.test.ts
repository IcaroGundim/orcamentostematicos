import { expect, it } from 'vitest';
import type { AssistantTurn } from './conversation';
import { reportToEdit, versionsOf } from './report-versions';

const model = { provider: 'codex-cli' as const, id: 'auto', label: 'x' };
const turn = (id: string, report?: string | null): AssistantTurn => ({
  id,
  question: 'q',
  requested: model,
  answer: { content: 'r', trace: [], model, ...(report === undefined ? {} : { report: { ...(report ? { id: report } : {}), title: id, date: '2026-12-22', formats: ['pdf'], body: 'x' } }) },
});

it('junta as versões do mesmo documento, na ordem', () => {
  const turns = [turn('t1', 'a'), turn('t2'), turn('t3', 'b'), turn('t4', 'a')];
  expect(versionsOf(turns, 't4').map((item) => item.turn)).toEqual(['t1', 't4']);
  expect(versionsOf(turns, 't2')).toEqual([]);
  expect(versionsOf(turns, null)).toEqual([]);
});

it('a mudança vale sobre o que está aberto; sem nada aberto, sobre o mais recente', () => {
  const turns = [turn('t1', 'a'), turn('t2', 'a'), turn('t3')];
  expect(reportToEdit(turns, 't1')!.title).toBe('t1');
  expect(reportToEdit(turns, null)!.title).toBe('t2');
  // Ao refazer uma pergunta antiga, o que veio depois dela não conta.
  expect(reportToEdit(turns.slice(0, 1), 't2')!.title).toBe('t1');
  expect(reportToEdit([turn('t3')], null)).toBeUndefined();
});

it('relatório antigo, sem identificação, ganha a da resposta e segue ligado às mudanças', () => {
  expect(reportToEdit([turn('1766-abc', null)], null)!.id).toBe('1766-abc');
  expect(versionsOf([turn('1766-abc', null), turn('t2', '1766-abc')], 't2')).toHaveLength(2);
});
