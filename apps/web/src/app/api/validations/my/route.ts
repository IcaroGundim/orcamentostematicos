import { NextRequest } from 'next/server';
import { getAuthUser, ok, requireRoles, unauthorized } from '@/lib/auth-server';
import { CURATION_ROLES } from '@/lib/roles';
import { resolveRequestYear } from '@/lib/exercise-request';
import { listValidations } from '@/lib/store';

export async function GET(req: NextRequest) {
  const user = await getAuthUser(req);
  if (!user) return unauthorized();
  const denied = requireRoles(user, ...CURATION_ROLES);
  if (denied) return denied;

  const exercise = await resolveRequestYear(req, user);
  if (exercise.response) return exercise.response;

  return ok(await listValidations(user, exercise.year));
}
