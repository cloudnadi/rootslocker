import { z } from 'zod';
import { ADMIN_ROLES, type AdminRole } from '@rootslocker/shared';
import type { StaffMember } from '../integrations/staff-directory';
import { badRequest, conflict } from '../lib/errors';
import { parse, requiredText } from '../lib/validation';
import { audit } from './audit';
import type { AdminActor, Deps } from './context';

const roles = z.array(z.enum(ADMIN_ROLES)).min(1, 'Choose at least one role').max(ADMIN_ROLES.length);

export const inviteInput = z.object({
  email: z.string().trim().toLowerCase().email().max(200),
  name: requiredText(120),
  roles,
});

export const rolesInput = z.object({ roles });

const id = z.string().regex(/^[A-Za-z0-9_-]{1,128}$/);

/** What goes into the audit log for a staff member (no credentials ever exist here). */
const snapshot = (m: StaffMember) => ({ email: m.email, name: m.name, roles: [...m.roles].sort(), enabled: m.enabled, status: m.status });

/**
 * Super admins cannot lock the organisation out: there must always be at least one enabled
 * SUPER_ADMIN other than the person losing that access.
 */
async function assertAnotherSuperAdmin(deps: Deps, losingAccess: string) {
  const others = (await deps.staff.list()).filter((m) => m.id !== losingAccess && m.enabled && m.roles.includes('SUPER_ADMIN'));
  if (!others.length) throw conflict('At least one active Super Admin must remain. Give another person the Super Admin role first.');
}

export async function listStaff(deps: Deps) {
  const items = await deps.staff.list();
  return { items: items.sort((a, b) => a.email.localeCompare(b.email)), roles: ADMIN_ROLES };
}

export async function inviteStaff(deps: Deps, input: unknown, actor: AdminActor) {
  const data = parse(inviteInput, input);
  const created = await deps.staff.invite({ email: data.email, name: data.name });
  for (const role of data.roles) await deps.staff.addRole(created.id, role);
  const member = { ...created, roles: [...data.roles] };
  await audit(deps, actor, 'staff.invited', { type: 'STAFF', id: member.id }, undefined, snapshot(member));
  return member;
}

export async function updateStaffRoles(deps: Deps, staffId: string, input: unknown, actor: AdminActor) {
  parse(id, staffId);
  const next = new Set<AdminRole>(parse(rolesInput, input).roles);
  const current = await deps.staff.get(staffId);
  const removingSuper = current.roles.includes('SUPER_ADMIN') && !next.has('SUPER_ADMIN');
  if (removingSuper && staffId === actor.id) throw badRequest('You cannot remove your own Super Admin role. Ask another Super Admin.');
  if (removingSuper) await assertAnotherSuperAdmin(deps, staffId);

  for (const role of next) if (!current.roles.includes(role)) await deps.staff.addRole(staffId, role);
  for (const role of current.roles) if (!next.has(role)) await deps.staff.removeRole(staffId, role);
  const updated = { ...current, roles: ADMIN_ROLES.filter((r) => next.has(r)) };
  await audit(deps, actor, 'staff.roles_changed', { type: 'STAFF', id: staffId }, snapshot(current), snapshot(updated));
  return updated;
}

export async function setStaffEnabled(deps: Deps, staffId: string, enabled: boolean, actor: AdminActor) {
  parse(id, staffId);
  if (!enabled && staffId === actor.id) throw badRequest('You cannot disable your own account.');
  const current = await deps.staff.get(staffId);
  if (current.enabled === enabled) return current;
  if (!enabled && current.roles.includes('SUPER_ADMIN')) await assertAnotherSuperAdmin(deps, staffId);
  await deps.staff.setEnabled(staffId, enabled);
  const updated = { ...current, enabled };
  await audit(deps, actor, enabled ? 'staff.enabled' : 'staff.disabled', { type: 'STAFF', id: staffId }, snapshot(current), snapshot(updated));
  return updated;
}

/** Re-sends an invitation, or resets a forgotten password, by emailing a new temporary password. */
export async function sendStaffTemporaryPassword(deps: Deps, staffId: string, actor: AdminActor) {
  parse(id, staffId);
  if (staffId === actor.id) throw badRequest('You cannot reset your own password here.');
  const current = await deps.staff.get(staffId);
  if (!current.enabled) throw badRequest('Enable the account first.');
  await deps.staff.sendTemporaryPassword(staffId);
  await audit(deps, actor, current.status === 'INVITED' ? 'staff.invite_resent' : 'staff.password_reset', { type: 'STAFF', id: staffId });
  return { ok: true };
}
