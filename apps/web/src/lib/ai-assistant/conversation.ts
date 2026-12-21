/** A conversa do assistente: histórico enviado e avisos de troca de modelo (puro, sem I/O). */

import type { AiProviderId, ChatTurnMessage, ModelSwitch, ToolTraceItem } from './types';
import { interruptSteps, type WorkStep } from './work-log';

export interface ModelRef {
  provider: AiProviderId;
  id: string;
  label: string;
}

export interface AssistantTurn {
  id: string;
  question: string;
  /** Modelo escolhido quando a pergunta saiu. */
  requested: ModelRef;
  answer?: {
    content: string;
    trace: ToolTraceItem[];
    /** Modelo que respondeu; difere do pedido quando houve troca automática. */
    model: ModelRef;
    switched?: ModelSwitch;
  };
  error?: string;
  /** Quem perguntou mandou parar antes da resposta. */
  stopped?: boolean;
  /** O que o assistente fez para responder; `tookMs` só quando terminou. */
  work?: { startedAt: number; steps: WorkStep[]; tookMs?: number };
}

export const isPending = (turn: AssistantTurn) => !turn.answer && !turn.error && !turn.stopped;

/** Encerra a pergunta sem resposta: por erro ou porque mandaram parar. */
export function interruptTurn(turn: AssistantTurn, error?: string): AssistantTurn {
  return {
    ...turn,
    ...(error ? { error } : { stopped: true }),
    work: turn.work && { ...turn.work, steps: interruptSteps(turn.work.steps) },
  };
}

export type SwitchNotice = { kind: 'auto'; change: ModelSwitch } | { kind: 'manual'; to: string };

const MAX_PAST_TURNS = 10;
/** Teto de uma mensagem do assistente na rota do chat. */
const MAX_ANSWER_CHARS = 60_000;

const same = (a: ModelRef, b: ModelRef) => a.provider === b.provider && a.id === b.id;
const speaker = (turn: AssistantTurn) => turn.answer?.model ?? turn.requested;

/** Só entra no histórico o que foi respondido: pergunta sem resposta confunde o modelo. */
export function chatHistory(turns: readonly AssistantTurn[], question: string): ChatTurnMessage[] {
  const past = turns
    .filter((turn) => turn.answer)
    .slice(-MAX_PAST_TURNS)
    .flatMap((turn): ChatTurnMessage[] => [
      { role: 'user', content: turn.question },
      { role: 'assistant', content: turn.answer!.content.slice(0, MAX_ANSWER_CHARS) },
    ]);
  return [...past, { role: 'user', content: question }];
}

/** Aviso que antecede uma pergunta, quando quem responde mudou. */
export function noticeBefore(turns: readonly AssistantTurn[], index: number): SwitchNotice | null {
  const turn = turns[index]!;
  const previous = index > 0 ? turns[index - 1]! : undefined;
  if (previous && same(speaker(previous), speaker(turn))) return null;
  if (turn.answer?.switched) return { kind: 'auto', change: turn.answer.switched };
  // Sem resposta ainda, com o mesmo modelo pedido antes: quem vai responder não se sabe.
  if (!previous || (!turn.answer && same(previous.requested, turn.requested))) return null;
  return { kind: 'manual', to: speaker(turn).label };
}

/** O modelo da próxima resposta, se for diferente de quem respondeu por último. */
export function upcomingModel(turns: readonly AssistantTurn[], selected: ModelRef): ModelRef | null {
  const last = turns.at(-1);
  if (!last || same(last.requested, selected) || same(speaker(last), selected)) return null;
  return selected;
}
