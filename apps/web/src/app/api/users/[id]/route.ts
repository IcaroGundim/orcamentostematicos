import { NextRequest } from 'next/server';
import { badRequest, conflict, forbidden, getAuthUser, notFound, ok, unauthorized } from '@/lib/auth-server';
import { removeAccounts } from '@/lib/ai-agents/accounts';
import { ASSIGNABLE_ROLES } from '@/lib/roles';
import { prisma } from '@/lib/prisma';
import { logUserActivity } from '@/lib/user-activity';

export async function PATCH(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const user = await getAuthUser(req);
  if (!user) return unauthorized();
  if (user.role !== 'SEPLAN_ADMIN') return forbidden();

  const { id } = await params;
  const body = await req.json().catch(() => ({}));

  if (body.role !== undefined && !ASSIGNABLE_ROLES.includes(body.role)) {
    return badRequest('role inválido.');
  }

  const data: Record<string, unknown> = {};
  if (body.name !== undefined) data.name = String(body.name).trim();
  if (body.email !== undefined) data.email = String(body.email).toLowerCase().trim();
  if (body.username !== undefined) {
    const username = body.username ? String(body.username).toLowerCase().trim() : null;
    if (username) {
      const taken = await prisma.user.findUnique({ where: { username }, select: { id: true } });
      if (taken && taken.id !== id) {
        return conflict('Já existe um usuário com este nome de usuário.');
      }
    }
    data.username = username;
  }
  if (body.password) data.password = String(body.password);
  if (body.role !== undefined) data.role = body.role;
  if (body.organizationCode !== undefined) data.organizationCode = body.organizationCode || null;
  if (body.unitCode !== undefined) data.unitCode = body.unitCode || null;
  if (body.active !== undefined) data.active = !!body.active;

  const updated = await prisma.user.update({ where: { id }, data }).catch(() => null);
  if (!updated) return notFound('Usuário não encontrado.');

  // Se desativado, remove sessões existentes (logout forçado).
  if (body.active === false) {
    await prisma.session.deleteMany({ where: { userId: id } });
  }
  // As assinaturas de IA são da pessoa: não ficam para quem entrar com uma senha trocada por outro.
  if (body.active === false || (body.password && id !== user.id)) await removeAccounts(id);

  await logUserActivity({
    userId: user.id,
    action: 'USER_UPDATE',
    entityType: 'User',
    entityId: id,
    organizationCode: updated.organizationCode,
    unitCode: updated.unitCode,
    metadata: { fields: Object.keys(data) },
  });

  const { password: _pw, ...safe } = updated;
  return ok(safe);
}

export async function DELETE(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const user = await getAuthUser(req);
  if (!user) return unauthorized();
  if (user.role !== 'SEPLAN_ADMIN') return forbidden();

  const { id } = await params;
  if (id === user.id) return badRequest('Você não pode excluir o próprio usuário.');

  const target = await prisma.user.findUnique({
    where: { id },
    select: { id: true, name: true, email: true, role: true, organizationCode: true, unitCode: true },
  });
  if (!target) return notFound('Usuário não encontrado.');

  // ThematicAssignment.createdBy é FK sem cascade — bloqueia exclusão se houver
  // classificações criadas pelo usuário.
  const assignmentCount = await prisma.thematicAssignment.count({ where: { createdBy: id } });
  if (assignmentCount > 0) {
    return badRequest(
      'Usuário possui classificações temáticas criadas — desative em vez de excluir.',
    );
  }

  await prisma.user.delete({ where: { id } });
  await removeAccounts(id);

  await logUserActivity({
    userId: user.id,
    action: 'USER_DELETE',
    entityType: 'User',
    entityId: id,
    metadata: { name: target.name, email: target.email, role: target.role },
  });

  return ok({ success: true });
}
