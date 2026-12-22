/** Histórico de conversas do assistente: formato, validação e agrupamento (puro, sem I/O). */

import { z } from 'zod';
import { interruptTurn, isPending, type AssistantTurn } from './conversation';

export interface ConversationSummary {
  id: string;
  /** Todas as perguntas, na ordem; a primeira dá nome à conversa. */
  questions: string[];
  updatedAt: string;
}

/** Teto do corpo gravado, em caracteres. Uma conversa longa, com gráficos, não passa de algumas centenas de milhares. */
export const MAX_CONVERSATION_CHARS = 8_000_000;
export const conversationId = z.string().regex(/^[\w-]{8,80}$/);

const modelRef = z.looseObject({ provider: z.string().max(60), id: z.string().max(200), label: z.string().max(300) });
const turn = z.looseObject({
  id: z.string().max(80),
  question: z.string().trim().min(1).max(8000),
  requested: modelRef,
  answer: z.looseObject({ content: z.string(), trace: z.array(z.looseObject({ name: z.string(), label: z.string() })), model: modelRef }).optional(),
  error: z.string().optional(),
  stopped: z.boolean().optional(),
  work: z.looseObject({ startedAt: z.number(), steps: z.array(z.looseObject({})) }).optional(),
});
export const conversationBody = z.object({ turns: z.array(turn).min(1).max(300) });

/** Muda quando há algo novo a gravar: pergunta feita, respondida, refeita ou interrompida. */
export const saveMark = (turns: readonly AssistantTurn[]): string =>
  turns.map((item) => `${item.id}:${item.answer ? 'a' : item.error ? 'e' : item.stopped ? 's' : 'p'}`).join('|');

/** Pergunta gravada sem resposta: a página foi fechada no meio. */
export const reopenTurns = (turns: AssistantTurn[]): AssistantTurn[] =>
  turns.map((item) => (isPending(item) ? interruptTurn(item, 'A página foi fechada antes de a resposta chegar.') : item));

const plain = (value: string) => value.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase();

/** Conversas com todas as palavras buscadas numa mesma pergunta, e qual pergunta mostrar. */
export function searchConversations(items: readonly ConversationSummary[], text: string) {
  const words = plain(text).split(/\s+/).filter(Boolean);
  return items.flatMap((item) => {
    const shown = item.questions.find((question) => words.every((word) => plain(question).includes(word)));
    return shown === undefined ? [] : [{ item, shown }];
  });
}

const dayOf = (date: Date) => Date.UTC(date.getFullYear(), date.getMonth(), date.getDate()) / 86_400_000;

export function periodOf(updatedAt: string, now: Date): string {
  const date = new Date(updatedAt);
  const days = dayOf(now) - dayOf(date);
  if (days <= 0) return 'Hoje';
  if (days === 1) return 'Ontem';
  if (days < 7) return 'Últimos 7 dias';
  const month = date.toLocaleDateString('pt-BR', { month: 'long', year: 'numeric' });
  return month[0]!.toUpperCase() + month.slice(1);
}
