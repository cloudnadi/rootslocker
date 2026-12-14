import { describe, expect, it } from 'vitest';
import { CognitoStaffDirectory, MemoryStaffDirectory } from '../integrations/staff-directory';
import { adminRouter } from '../api/admin-routes';
import { resolveAdminAuth } from '../auth/context';
import { createHttpHandler } from '../lib/http';
import { inviteStaff, listStaff, sendStaffTemporaryPassword, setStaffEnabled, updateStaffName, updateStaffRoles } from '../services/staff';
import type { AdminActor } from '../services/context';
import { event, testDeps } from './helpers';

const SUPER: AdminActor = { type: 'ADMIN', id: 'super-1', email: 'super@example.com' };

function setup() {
  const staff = new MemoryStaffDirectory([
    { id: 'super-1', email: 'super@example.com', name: 'Super', roles: ['SUPER_ADMIN'] },
    { id: 'ops-1', email: 'ops@example.com', name: 'Ops', roles: ['OPERATIONS'] },
  ]);
  const t = testDeps();
  const deps = { ...t.deps, staff };
  return { deps, staff, email: t.email };
}

const auditActions = async (deps: ReturnType<typeof setup>['deps']) => (await deps.repos.audit.recent({ limit: 50 })).items.map((a) => a.action);

describe('staff names', () => {
  const as = (sub: string, group: string) => ({ claims: { sub, email: `${sub}@example.com`, 'cognito:groups': [group] } });

  it('lets any staff member see and change their own name, and audits it', async () => {
    const { deps, staff } = setup();
    const handler = createHttpHandler({ name: 'a', router: adminRouter(() => deps), resolveAuth: resolveAdminAuth });
    const mine = await handler(event('GET', '/admin/me/profile', as('ops-1', 'OPERATIONS')));
    expect(mine.statusCode).toBe(200);
    expect(JSON.parse(mine.body!)).toMatchObject({ name: 'Ops', email: 'ops@example.com', roles: ['OPERATIONS'] });

    const saved = await handler(event('PATCH', '/admin/me/profile', { body: { name: '  Priya Nair ' }, ...as('ops-1', 'OPERATIONS') }));
    expect(saved.statusCode).toBe(200);
    expect((await staff.get('ops-1')).name).toBe('Priya Nair');
    expect((await staff.get('ops-1')).roles).toEqual(['OPERATIONS']);
    expect(await auditActions(deps)).toContain('staff.name_changed');

    const blank = await handler(event('PATCH', '/admin/me/profile', { body: { name: ' ' }, ...as('ops-1', 'OPERATIONS') }));
    expect(blank.statusCode).toBe(400);
  });

  it('lets only staff:manage rename someone else', async () => {
    const { deps, staff } = setup();
    const handler = createHttpHandler({ name: 'a', router: adminRouter(() => deps), resolveAuth: resolveAdminAuth });
    const denied = await handler(event('PATCH', '/admin/staff/super-1', { body: { name: 'Hacked' }, ...as('ops-1', 'OPERATIONS') }));
    expect(denied.statusCode).toBe(403);
    expect((await staff.get('super-1')).name).toBe('Super');
    await updateStaffName(deps, 'ops-1', { name: 'Ops Lead' }, SUPER);
    expect((await staff.get('ops-1')).name).toBe('Ops Lead');
  });
});

describe('staff management', () => {
  it('invites a person with roles and audits it', async () => {
    const { deps, staff, email } = setup();
    const m = await inviteStaff(deps, { email: ' New.Person@Example.com ', name: 'New Person', roles: ['FINANCE', 'SUPPORT'] }, SUPER);
    expect(m).toMatchObject({ email: 'new.person@example.com', roles: ['FINANCE', 'SUPPORT'], status: 'INVITED' });
    expect(staff.invitesSent).toEqual(['new.person@example.com']);
    // One branded email with the sign-in details, the roles and the admin portal link.
    expect(email.outbox).toHaveLength(1);
    const sent = email.outbox[0]!;
    expect(sent).toMatchObject({ to: 'new.person@example.com', subject: 'You have been added to the RootsLocker team' });
    const password = /Temporary password: (\S+)/.exec(sent.text)?.[1];
    expect(password).toMatch(/^(?=.*[a-z])(?=.*[A-Z])(?=.*\d)(?=.*[^A-Za-z0-9]).{12,}$/);
    expect(sent.text).toContain('Roles: Finance, Support');
    expect(sent.text).toContain('/admin/');
    expect(sent.html).toContain(password);
    expect(sent.html).toContain('rootslocker-logo-email.png');
    // The password goes only into the email, never the audit log.
    expect(JSON.stringify((await deps.repos.audit.recent({ limit: 50 })).items)).not.toContain(password);
    expect((await staff.get(m.id)).roles).toEqual(['FINANCE', 'SUPPORT']);
    expect(await auditActions(deps)).toContain('staff.invited');
  });

  it('rejects invites without a role or with an unknown role, and duplicates', async () => {
    const { deps } = setup();
    await expect(inviteStaff(deps, { email: 'a@b.com', name: 'A', roles: [] }, SUPER)).rejects.toMatchObject({ statusCode: 400 });
    await expect(inviteStaff(deps, { email: 'a@b.com', name: 'A', roles: ['ROOT'] }, SUPER)).rejects.toMatchObject({ statusCode: 400 });
    await expect(inviteStaff(deps, { email: 'ops@example.com', name: 'Ops', roles: ['SUPPORT'] }, SUPER)).rejects.toMatchObject({ statusCode: 409 });
  });

  it('changes roles by adding and removing only the differences', async () => {
    const { deps, staff } = setup();
    const updated = await updateStaffRoles(deps, 'ops-1', { roles: ['SUPPORT', 'OPERATIONS'] }, SUPER);
    expect(updated.roles).toEqual(['OPERATIONS', 'SUPPORT']);
    expect((await staff.get('ops-1')).roles.sort()).toEqual(['OPERATIONS', 'SUPPORT']);
    const entry = (await deps.repos.audit.recent({ limit: 5 })).items.find((a) => a.action === 'staff.roles_changed');
    expect(entry?.newValue).toEqual({ roles: ['OPERATIONS', 'SUPPORT'] });
  });

  it('never leaves the organisation without an active Super Admin', async () => {
    const { deps } = setup();
    // Cannot demote or disable yourself.
    await expect(updateStaffRoles(deps, 'super-1', { roles: ['OPERATIONS'] }, SUPER)).rejects.toMatchObject({ statusCode: 400 });
    await expect(setStaffEnabled(deps, 'super-1', false, SUPER)).rejects.toMatchObject({ statusCode: 400 });
    // Another super admin cannot remove the last one either.
    await updateStaffRoles(deps, 'ops-1', { roles: ['SUPER_ADMIN'] }, SUPER);
    const other: AdminActor = { type: 'ADMIN', id: 'ops-1', email: 'ops@example.com' };
    await setStaffEnabled(deps, 'super-1', false, other);
    await expect(updateStaffRoles(deps, 'ops-1', { roles: ['SUPPORT'] }, { ...SUPER, id: 'someone-else' })).rejects.toMatchObject({ statusCode: 409 });
  });

  it('disables and re-enables accounts, auditing each change', async () => {
    const { deps, staff } = setup();
    expect((await setStaffEnabled(deps, 'ops-1', false, SUPER)).enabled).toBe(false);
    expect((await staff.get('ops-1')).enabled).toBe(false);
    await expect(sendStaffTemporaryPassword(deps, 'ops-1', SUPER)).rejects.toMatchObject({ statusCode: 400 });
    await setStaffEnabled(deps, 'ops-1', true, SUPER);
    expect(await auditActions(deps)).toEqual(expect.arrayContaining(['staff.disabled', 'staff.enabled']));
  });

  it('emails a new temporary password to someone else, never to yourself', async () => {
    const { deps, staff, email } = setup();
    await sendStaffTemporaryPassword(deps, 'ops-1', SUPER);
    expect(staff.invitesSent).toEqual(['ops@example.com']);
    expect(email.outbox.map((m) => [m.to, m.subject])).toEqual([['ops@example.com', 'Your RootsLocker staff password was reset']]);
    expect(email.outbox[0]!.text).toMatch(/Temporary password: \S{12,}/);
    expect((await staff.get('ops-1')).status).toBe('INVITED');
    await expect(sendStaffTemporaryPassword(deps, 'super-1', SUPER)).rejects.toMatchObject({ statusCode: 400 });
    expect(await auditActions(deps)).toContain('staff.password_reset');
  });

  it('lists staff sorted by email', async () => {
    const { deps } = setup();
    expect((await listStaff(deps)).items.map((m) => m.email)).toEqual(['ops@example.com', 'super@example.com']);
  });
});

describe('Cognito staff directory', () => {
  function fakeClient(responses: Record<string, (input: Record<string, unknown>) => unknown>) {
    const calls: Array<{ name: string; input: Record<string, unknown> }> = [];
    const client = {
      send: async (cmd: { constructor: { name: string }; input: Record<string, unknown> }) => {
        const name = cmd.constructor.name;
        calls.push({ name, input: cmd.input });
        return responses[name]?.(cmd.input) ?? {};
      },
    };
    return { client: client as never, calls };
  }
  const user = (sub: string, email: string, status = 'CONFIRMED', enabled = true) => ({
    Username: sub, UserStatus: status, Enabled: enabled, UserCreateDate: new Date('2026-09-01T00:00:00Z'),
    Attributes: [{ Name: 'sub', Value: sub }, { Name: 'email', Value: email }, { Name: 'name', Value: email.split('@')[0] }],
  });

  it('lists users with their roles from group membership', async () => {
    const { client } = fakeClient({
      ListUsersCommand: () => ({ Users: [user('u1', 'a@x.com'), user('u2', 'b@x.com', 'FORCE_CHANGE_PASSWORD', false)] }),
      ListUsersInGroupCommand: (i) => ({ Users: i.GroupName === 'SUPER_ADMIN' ? [user('u1', 'a@x.com')] : i.GroupName === 'FINANCE' ? [user('u1', 'a@x.com'), user('u2', 'b@x.com')] : [] }),
    });
    const list = await new CognitoStaffDirectory('pool', client).list();
    expect(list).toEqual([
      expect.objectContaining({ id: 'u1', email: 'a@x.com', roles: ['SUPER_ADMIN', 'FINANCE'], status: 'ACTIVE', enabled: true }),
      expect.objectContaining({ id: 'u2', roles: ['FINANCE'], status: 'INVITED', enabled: false }),
    ]);
  });

  it('creates an account with its own temporary password and no Cognito email', async () => {
    const { client, calls } = fakeClient({ AdminCreateUserCommand: () => ({ User: user('u9', 'new@x.com', 'FORCE_CHANGE_PASSWORD') }) });
    const { member, temporaryPassword } = await new CognitoStaffDirectory('pool', client).invite({ email: 'new@x.com', name: 'New' });
    expect(member).toMatchObject({ id: 'u9', status: 'INVITED' });
    expect(calls[0]!.input).toMatchObject({ Username: 'new@x.com', MessageAction: 'SUPPRESS', TemporaryPassword: temporaryPassword });
    expect(temporaryPassword).toMatch(/^(?=.*[a-z])(?=.*[A-Z])(?=.*\d)(?=.*[^A-Za-z0-9]).{12,}$/);
  });

  it('resets an active account with a random temporary password and signs it out', async () => {
    const { client, calls } = fakeClient({
      AdminGetUserCommand: () => ({ ...user('u1', 'a@x.com'), UserAttributes: user('u1', 'a@x.com').Attributes }),
      AdminListGroupsForUserCommand: () => ({ Groups: [{ GroupName: 'SUPPORT' }] }),
    });
    const { temporaryPassword, member } = await new CognitoStaffDirectory('pool', client).issueTemporaryPassword('u1');
    const names = calls.map((c) => c.name);
    expect(names.slice(2)).toEqual(['AdminSetUserPasswordCommand', 'AdminUserGlobalSignOutCommand']);
    const set = calls.find((c) => c.name === 'AdminSetUserPasswordCommand')!.input;
    expect(set).toMatchObject({ UserPoolId: 'pool', Username: 'u1', Permanent: false, Password: temporaryPassword });
    expect(temporaryPassword).toMatch(/^(?=.*[a-z])(?=.*[A-Z])(?=.*\d)(?=.*[^A-Za-z0-9]).{12,}$/);
    expect(member).toMatchObject({ email: 'a@x.com', roles: ['SUPPORT'], status: 'INVITED' });
  });

  it('gives an invited account a new temporary password without signing it out', async () => {
    const { client, calls } = fakeClient({
      AdminGetUserCommand: () => ({ ...user('u2', 'b@x.com', 'FORCE_CHANGE_PASSWORD'), UserAttributes: user('u2', 'b@x.com').Attributes }),
    });
    await new CognitoStaffDirectory('pool', client).issueTemporaryPassword('u2');
    expect(calls.map((c) => c.name).slice(2)).toEqual(['AdminSetUserPasswordCommand']);
  });

  it('changes only the name attribute', async () => {
    const { client, calls } = fakeClient({});
    await new CognitoStaffDirectory('pool', client).setName('u1', 'New Name');
    expect(calls).toEqual([{ name: 'AdminUpdateUserAttributesCommand', input: { UserPoolId: 'pool', Username: 'u1', UserAttributes: [{ Name: 'name', Value: 'New Name' }] } }]);
  });

  it('disabling also revokes sessions', async () => {
    const { client, calls } = fakeClient({});
    await new CognitoStaffDirectory('pool', client).setEnabled('u1', false);
    expect(calls.map((c) => c.name)).toEqual(['AdminDisableUserCommand', 'AdminUserGlobalSignOutCommand']);
  });
});
