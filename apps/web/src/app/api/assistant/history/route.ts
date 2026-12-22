import { NextRequest } from 'next/server';
import { listConversations } from '@/lib/ai-assistant/history-store';
import { getAuthUser, ok, requireRoles } from '@/lib/auth-server';

export const dynamic = 'force-dynamic';

/** GET /api/assistant/history: as conversas de quem pergunta, da mais recente para a mais antiga. */
export async function GET(req: NextRequest) {
  const user = await getAuthUser(req);
  const roleError = requireRoles(user, 'SEPLAN_ADMIN');
  if (roleError) return roleError;
  return ok(await listConversations(user!.id));
}
