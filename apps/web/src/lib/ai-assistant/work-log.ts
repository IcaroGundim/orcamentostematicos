/** As etapas do trabalho do assistente, montadas a partir do que o servidor conta (puro). */

import { describeQuery } from './query-label';
import type { AssistantProgressEvent } from './types';

export interface WorkStep {
  id: string;
  kind: 'model' | 'query' | 'switch';
  state: 'running' | 'done' | 'failed';
  title: string;
  /** O que está sendo procurado, ou o que o modelo disse antes de consultar. */
  detail?: string;
  /** O que voltou. */
  result?: string;
  reasoning?: string;
  /** Relógio do navegador; a duração final vem do servidor. */
  startedAt: number;
  durationMs?: number;
}

const START_ID = 'start';

/** Aparece no clique, antes de o servidor dizer qualquer coisa. */
export const firstSteps = (now: number): WorkStep[] => [
  { id: START_ID, kind: 'model', state: 'running', title: 'Entendendo a pergunta', startedAt: now },
];

const DONE_TITLES: Record<string, string> = {
  'Entendendo a pergunta': 'Entendeu a pergunta',
  'Analisando os resultados': 'Analisou os resultados',
  'Escrevendo a resposta': 'Escreveu a resposta',
};

export function applyProgress(steps: readonly WorkStep[], event: AssistantProgressEvent, now: number): WorkStep[] {
  const update = (id: string, change: (step: WorkStep) => Partial<WorkStep>) =>
    steps.map((step) => (step.id === id ? { ...step, ...change(step) } : step));

  switch (event.type) {
    case 'thinking': {
      const start = steps.find((step) => step.id === START_ID);
      const consulted = steps.some((step) => step.kind === 'query');
      return [
        ...steps.filter((step) => step !== start),
        {
          id: event.id,
          kind: 'model',
          state: 'running',
          // Sem a rodada final não dá para saber se vem resposta ou outra consulta.
          title: !consulted ? 'Entendendo a pergunta' : event.closing ? 'Escrevendo a resposta' : 'Analisando os resultados',
          startedAt: start?.startedAt ?? now,
        },
      ];
    }
    case 'thought':
      return update(event.id, (step) => ({
        state: event.ok ? 'done' : 'failed',
        title: event.ok ? (DONE_TITLES[step.title] ?? step.title) : 'O modelo não respondeu',
        detail: event.text,
        reasoning: event.reasoning,
        durationMs: event.durationMs,
      }));
    case 'tool-start':
      return [
        ...steps,
        {
          id: event.id,
          kind: 'query',
          state: 'running',
          title: event.label,
          detail: describeQuery(event.args) || undefined,
          startedAt: now,
        },
      ];
    case 'tool-end':
      return update(event.id, () => ({
        state: event.ok ? 'done' : 'failed',
        result: event.summary,
        durationMs: event.durationMs,
      }));
    case 'switch':
      return [
        ...steps,
        {
          id: `switch-${steps.length}`,
          kind: 'switch',
          state: 'done',
          title: `${event.to} assumiu`,
          detail: `${event.from} ${event.reason === 'busy' ? 'está lotado agora' : 'saiu do ar'}`,
          startedAt: now,
        },
      ];
  }
}

/** O trabalho parou no meio: nada pode continuar parecendo em andamento. */
export const interruptSteps = (steps: readonly WorkStep[]): WorkStep[] =>
  steps.map((step) => (step.state === 'running' ? { ...step, state: 'failed' } : step));

/** "0,4 s", "12 s", "1 min 05 s". */
export function formatDuration(ms: number): string {
  const seconds = Math.max(0, ms) / 1000;
  if (seconds < 10) return `${seconds.toLocaleString('pt-BR', { minimumFractionDigits: 1, maximumFractionDigits: 1 })} s`;
  const whole = Math.round(seconds);
  if (whole < 60) return `${whole} s`;
  return `${Math.floor(whole / 60)} min ${String(whole % 60).padStart(2, '0')} s`;
}
