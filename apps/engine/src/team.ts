import { randomBytes } from 'node:crypto';
import { db, must } from './db.ts';
import type { JobRow } from './types.ts';

const INVITABLE = ['admin', 'agent', 'creator'];

/** Creates a teammate's account with a one-time password the admin passes on. */
export async function inviteTeammate(job: JobRow) {
  const { email, name, role } = job.payload as { email?: string; name?: string; role?: string };
  if (!job.created_by) throw new Error('Invites must come from a signed-in admin');
  const inviter = must(await db.from('profiles').select('role, active').eq('id', job.created_by).maybeSingle()) as { role: string; active: boolean } | null;
  if (!inviter?.active || !['owner', 'admin'].includes(inviter.role)) throw new Error('Only owners and admins can invite teammates');
  if (!email || !/^\S+@\S+\.\S+$/.test(email)) throw new Error('A valid email is required');
  if (!role || !INVITABLE.includes(role)) throw new Error('Role must be admin, agent or creator');

  const password = randomBytes(12).toString('base64url');
  const { error } = await db.auth.admin.createUser({
    email,
    password,
    email_confirm: true,
    user_metadata: { name: name?.trim() || email.split('@')[0] },
    app_metadata: { role, invited: true },
  });
  if (error) throw new Error(error.message);
  return { email, password };
}
