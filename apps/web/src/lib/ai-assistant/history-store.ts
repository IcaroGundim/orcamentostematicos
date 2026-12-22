import 'server-only';

import type { Prisma } from '@prisma/client';
import { prisma } from '@/lib/prisma';
import type { AssistantTurn } from './conversation';
import type { ConversationSummary } from './history';

/**
 * Conversas do assistente. Toda função recebe o dono e filtra por ele: ninguém, nem outro
 * administrador, lê, altera ou apaga a conversa de outra pessoa.
 */
const LIST_LIMIT = 500;

export async function listConversations(userId: string): Promise<ConversationSummary[]> {
  const rows = await prisma.assistantConversation.findMany({
    where: { userId },
    orderBy: { updatedAt: 'desc' },
    take: LIST_LIMIT,
    select: { id: true, questions: true, updatedAt: true },
  });
  return rows.map((row) => ({ ...row, updatedAt: row.updatedAt.toISOString() }));
}

export async function readConversation(userId: string, id: string): Promise<AssistantTurn[] | null> {
  const row = await prisma.assistantConversation.findFirst({ where: { id, userId }, select: { turns: true } });
  return row ? (row.turns as unknown as AssistantTurn[]) : null;
}

/** Cria ou atualiza. `null` quando o identificador já é da conversa de outra pessoa. */
export async function saveConversation(
  userId: string,
  id: string,
  turns: ReadonlyArray<{ question: string }>,
): Promise<ConversationSummary | null> {
  const data = { questions: turns.map((turn) => turn.question), turns: turns as unknown as Prisma.InputJsonValue, updatedAt: new Date() };
  const updated = await prisma.assistantConversation.updateMany({ where: { id, userId }, data });
  if (updated.count === 0) {
    const created = await prisma.assistantConversation.createMany({ data: [{ id, userId, ...data }], skipDuplicates: true });
    if (created.count === 0) return null;
  }
  return { id, questions: data.questions, updatedAt: data.updatedAt.toISOString() };
}

export async function deleteConversation(userId: string, id: string): Promise<void> {
  await prisma.assistantConversation.deleteMany({ where: { id, userId } });
}
