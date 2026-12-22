import { NextRequest } from 'next/server';
import { conversationBody, conversationId, MAX_CONVERSATION_CHARS } from '@/lib/ai-assistant/history';
import { deleteConversation, readConversation, saveConversation } from '@/lib/ai-assistant/history-store';
import { badRequest, conflict, getAuthUser, notFound, ok, requireRoles } from '@/lib/auth-server';

export const dynamic = 'force-dynamic';

type Context = { params: Promise<{ id: string }> };

/** O dono é sempre o usuário da sessão: não há parâmetro para chegar à conversa de outra pessoa. */
async function enter(req: NextRequest, { params }: Context) {
  const user = await getAuthUser(req);
  const refused = requireRoles(user, 'SEPLAN_ADMIN');
  if (refused) return { refused };
  const id = conversationId.safeParse((await params).id);
  if (!id.success) return { refused: badRequest('Conversa inválida.') };
  return { userId: user!.id, id: id.data };
}

export async function GET(req: NextRequest, context: Context) {
  const entry = await enter(req, context);
  if (entry.refused) return entry.refused;
  const turns = await readConversation(entry.userId, entry.id);
  return turns ? ok({ id: entry.id, turns }) : notFound('Esta conversa não está mais no histórico.');
}

export async function PUT(req: NextRequest, context: Context) {
  const entry = await enter(req, context);
  if (entry.refused) return entry.refused;
  const text = await req.text();
  if (text.length > MAX_CONVERSATION_CHARS) return badRequest('Conversa grande demais para o histórico.');
  let raw: unknown;
  try {
    // O PostgreSQL não guarda o caractere nulo.
    raw = JSON.parse(text, (_key, value: unknown) => (typeof value === 'string' ? value.replaceAll('\0', '') : value));
  } catch {
    return badRequest('Corpo da requisição inválido.');
  }
  const body = conversationBody.safeParse(raw);
  if (!body.success) return badRequest('Conversa inválida.');
  const saved = await saveConversation(entry.userId, entry.id, body.data.turns);
  return saved ? ok(saved) : conflict('Não foi possível gravar esta conversa.');
}

export async function DELETE(req: NextRequest, context: Context) {
  const entry = await enter(req, context);
  if (entry.refused) return entry.refused;
  await deleteConversation(entry.userId, entry.id);
  return ok({ id: entry.id });
}
