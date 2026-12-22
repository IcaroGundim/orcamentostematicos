import { NextRequest } from 'next/server';
import { z } from 'zod';
import { agentsFor, cancelLogin, describeAccount, disconnect, listAccounts, startLogin, submitLoginCode } from '@/lib/ai-agents/accounts';
import { AI_AGENT_IDS } from '@/lib/ai-assistant/types';
import { badRequest, getAuthUser, ok, requireRoles } from '@/lib/auth-server';

export const dynamic = 'force-dynamic';
export const maxDuration = 60;

const actionSchema = z.object({
  agent: z.enum(AI_AGENT_IDS),
  action: z.enum(['connect', 'code', 'cancel', 'disconnect']),
  code: z.string().max(5000).optional(),
});

/**
 * GET /api/assistant/agents[?fresh=1]
 *
 * Situação das contas de agentes de quem pergunta. O dono é sempre o usuário da sessão:
 * não há parâmetro para ver ou usar a conta de outra pessoa.
 */
export async function GET(req: NextRequest) {
  const user = await getAuthUser(req);
  const roleError = requireRoles(user, 'SEPLAN_ADMIN');
  if (roleError) return roleError;
  return ok(await listAccounts(user!.id, req.nextUrl.searchParams.get('fresh') === '1'));
}

/** POST /api/assistant/agents: conecta, confirma o código, cancela ou desconecta a própria conta. */
export async function POST(req: NextRequest) {
  const user = await getAuthUser(req);
  const roleError = requireRoles(user, 'SEPLAN_ADMIN');
  if (roleError) return roleError;

  const parsed = actionSchema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return badRequest('Parâmetros inválidos.');
  const { agent, action, code } = parsed.data;
  // Sair continua possível num agente que foi desligado: o login ainda está no servidor.
  if (action !== 'disconnect' && !(await agentsFor(user!.id)).includes(agent)) return badRequest('Este agente não está liberado para você.');

  if (action === 'connect') await startLogin(user!.id, agent);
  else if (action === 'cancel') cancelLogin(user!.id, agent);
  else if (action === 'disconnect') await disconnect(user!.id, agent);
  else {
    const refusal = submitLoginCode(user!.id, agent, code ?? '');
    if (refusal) return badRequest(refusal);
  }
  return ok(await describeAccount(user!.id, agent));
}
