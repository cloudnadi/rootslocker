import { z } from 'zod';
import { ADMIN_ROLES, type AdminRole } from '@rootslocker/shared';
import type { StaffMember } from '../integrations/staff-directory';
import { AppError, badRequest, conflict } from '../lib/errors';
import { logger } from '../lib/logger';
import { parse, requiredText } from '../lib/validation';
import { audit } from './audit';
import type { AdminActor, Deps } from './context';
import { staffAccessEmail, type StaffAccessReason } from './emails';

const roles = z.array(z.enum(ADMIN_ROLES)).min(1, 'Choose at least one role').max(ADMIN_ROLES.length);

export const inviteInput = z.object({
  email: z.string().trim().toLowerCase().email().max(200),
  name: requiredText(120),
  roles,
});

export const rolesInput = z.object({ roles });

export const nameInput = z.object({ name: requiredText(120) });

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

/**
 * Emails sign-in details. A failure is logged (never the password) and reported to the admin, who can use "Send new
 * temporary password" once the problem is fixed; the account change itself has already happened and stays.
 */
async function emailAccess(deps: Deps, member: StaffMember, temporaryPassword: string, reason: StaffAccessReason, actor: AdminActor) {
  try {
    await deps.email.send(
      staffAccessEmail({ appUrl: deps.settings.appUrl, to: member.email, name: member.name, roles: member.roles, temporaryPassword, reason, invitedBy: actor.email }),
    );
  } catch (err) {
    logger.error('staff sign-in email failed', { err, staffId: member.id, reason });
    throw new AppError(502, 'EMAIL_FAILED', 'The account was updated, but the email with the sign-in details could not be sent. Try "Send new temporary password" in a few minutes.');
  }
}

export async function inviteStaff(deps: Deps, input: unknown, actor: AdminActor) {
  const data = parse(inviteInput, input);
  const { member: created, temporaryPassword } = await deps.staff.invite({ email: data.email, name: data.name });
  for (const role of data.roles) await deps.staff.addRole(created.id, role);
  const member = { ...created, roles: [...data.roles] };
  await audit(deps, actor, 'staff.invited', { type: 'STAFF', id: member.id }, undefined, snapshot(member));
  await emailAccess(deps, member, temporaryPassword, 'INVITED', actor);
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
  const { temporaryPassword } = await deps.staff.issueTemporaryPassword(staffId);
  const invited = current.status === 'INVITED';
  await audit(deps, actor, invited ? 'staff.invite_resent' : 'staff.password_reset', { type: 'STAFF', id: staffId });
  await emailAccess(deps, current, temporaryPassword, invited ? 'INVITE_RESENT' : 'PASSWORD_RESET', actor);
  return { ok: true };
}

/** The signed-in staff member's own profile: name, email and roles from the admin pool. */
export async function myStaffProfile(deps: Deps, actor: AdminActor) {
  const m = await deps.staff.get(actor.id);
  return { id: m.id, email: m.email, name: m.name, roles: m.roles };
}

/**
 * Changes a staff member's display name: your own (any signed-in staff member), or anyone's with staff:manage.
 * The email is the sign-in and stays as it is.
 */
export async function updateStaffName(deps: Deps, staffId: string, input: unknown, actor: AdminActor) {
  parse(id, staffId);
  const { name } = parse(nameInput, input);
  const current = await deps.staff.get(staffId);
  if (current.name === name) return current;
  await deps.staff.setName(staffId, name);
  const updated = { ...current, name };
  await audit(deps, actor, 'staff.name_changed', { type: 'STAFF', id: staffId }, snapshot(current), snapshot(updated));
  return updated;
}
