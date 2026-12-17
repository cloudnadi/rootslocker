import { describe, expect, it, vi } from 'vitest';
import { AdminCreateUserCommand, AdminGetUserCommand, AdminSetUserPasswordCommand, UsernameExistsException, UserNotFoundException } from '@aws-sdk/client-cognito-identity-provider';
import { hasPermission } from '@rootslocker/shared';
import { adminRouter } from '../api/admin-routes';
import { resolveAdminAuth } from '../auth/context';
import { CognitoCustomerIdentity, IdentityExistsError, MemoryCustomerIdentity, NotAwaitingFirstSignInError } from '../integrations/customer-identity';
import { createHttpHandler } from '../lib/http';
import { adminRegisterCustomer, adminSendCustomerTemporaryPassword } from '../services/admin-customers';
import { ADMIN, customer, event, testDeps } from './helpers';

const staff = (group: string) => ({ claims: { sub: `${group}-1`, email: `${group.toLowerCase()}@test`, 'cognito:groups': [group] } });
const NEW = { email: 'Meera@Example.com', fullName: 'Meera Nair', phone: '+971 50 123 4567', country: 'AE', preferredCurrency: 'AED' };

function setup() {
  const identity = new MemoryCustomerIdentity();
  const t = testDeps(undefined, { identity });
  const passwordIn = (to: string) => t.email.outbox.filter((m) => m.to === to).map((m) => /Temporary password\W+([A-Za-z0-9]{4}(?:-[A-Za-z0-9]{4}){3})/.exec(m.text)?.[1]).filter(Boolean).pop();
  return { ...t, identity, passwordIn };
}

describe('staff registering a customer', () => {
  it('gives the permission to super admin, operations and support only', () => {
    for (const role of ['SUPER_ADMIN', 'OPERATIONS', 'SUPPORT']) expect(hasPermission([role], 'customers:register')).toBe(true);
    for (const role of ['FINANCE', 'SHOPPING_AGENT', 'CONTENT_MANAGER', 'AUDITOR', 'PAYROLL_VIEWER']) expect(hasPermission([role], 'customers:register')).toBe(false);
  });

  it('creates the account, profile and locker, and emails one welcome with a temporary password', async () => {
    const { deps, email, identity, passwordIn } = setup();
    const p = await adminRegisterCustomer(deps, NEW, ADMIN);
    expect(p).toMatchObject({ email: 'meera@example.com', fullName: 'Meera Nair', phone: '+971 50 123 4567', country: 'AE', preferredCurrency: 'AED', status: 'ACTIVE' });
    expect(p.lockerId).toBeTruthy();
    expect(p.registeredByStaff).toMatchObject({ staffId: ADMIN.id, staffEmail: ADMIN.email });
    expect(await deps.repos.lockers.get(p.lockerId!)).toMatchObject({ userId: p.userId });

    const account = identity.accounts.get('meera@example.com')!;
    expect(account).toMatchObject({ sub: p.userId, mustChangePassword: true });
    // Only one email: the welcome with the sign-in details (no separate welcome or locker email).
    const sent = email.outbox.filter((m) => m.to === 'meera@example.com');
    expect(sent).toHaveLength(1);
    expect(sent[0]!.subject).toMatch(/account is ready/);
    expect(sent[0]!.text).toContain(p.lockerId!);
    expect(passwordIn('meera@example.com')).toBe(account.password);
    // The in-app notifications are still there.
    const notes = await deps.repos.notifications.listByOwner(p.userId, { limit: 10 });
    expect(notes.items.map((n) => n.event).sort()).toEqual(['ACCOUNT_CREATED', 'LOCKER_ACTIVATED']);
  });

  it('audits the registration without the password', async () => {
    const { deps, identity } = setup();
    const p = await adminRegisterCustomer(deps, NEW, ADMIN);
    const trail = await deps.repos.audit.forUser(p.userId);
    expect(trail.map((a) => a.action)).toContain('customer.registered_by_staff');
    expect(JSON.stringify(trail)).not.toContain(identity.accounts.get('meera@example.com')!.password);
  });

  it('refuses an email that already has a customer or a sign-in account', async () => {
    const { deps, identity } = setup();
    await customer(deps, 'u1');
    await expect(adminRegisterCustomer(deps, { ...NEW, email: 'u1@example.com' }, ADMIN)).rejects.toThrow(/already exists/);
    await identity.create({ email: 'own@example.com', password: 'Abcdefghij1!', fullName: 'Own', country: 'JP', currency: 'JPY' });
    await expect(adminRegisterCustomer(deps, { ...NEW, email: 'own@example.com' }, ADMIN)).rejects.toThrow(/already exists/);
  });

  it('checks the details like the registration form, before creating anything', async () => {
    const { deps, identity } = setup();
    await expect(adminRegisterCustomer(deps, { ...NEW, phone: undefined }, ADMIN)).rejects.toThrow(/invalid/i);
    await expect(adminRegisterCustomer(deps, { ...NEW, phone: '12345' }, ADMIN)).rejects.toThrow(/invalid/i);
    await expect(adminRegisterCustomer(deps, { ...NEW, email: 'not-an-email' }, ADMIN)).rejects.toThrow(/invalid/i);
    await expect(adminRegisterCustomer(deps, { ...NEW, country: 'ZZ' }, ADMIN)).rejects.toThrow(/Unsupported country|invalid/i);
    expect(identity.accounts.size).toBe(0);
  });

  it('undoes the sign-in account if the profile cannot be created', async () => {
    const { deps, identity } = setup();
    vi.spyOn(deps.repos.lockers, 'nextLockerId').mockRejectedValueOnce(new Error('store down'));
    await expect(adminRegisterCustomer(deps, NEW, ADMIN)).rejects.toThrow(/store down/);
    expect(identity.accounts.size).toBe(0);
  });

  it('keeps the account and tells staff when the email cannot be sent', async () => {
    const { deps, email } = setup();
    vi.spyOn(email, 'send').mockRejectedValueOnce(new Error('SES down'));
    await expect(adminRegisterCustomer(deps, NEW, ADMIN)).rejects.toMatchObject({ code: 'EMAIL_FAILED' });
    expect(await deps.repos.users.findByEmail('meera@example.com')).toBeTruthy();
  });

  it('is open to support through the admin API and closed to finance', async () => {
    const { deps } = setup();
    const handler = createHttpHandler({ name: 'a', router: adminRouter(() => deps), resolveAuth: resolveAdminAuth });
    expect((await handler(event('POST', '/admin/customers', { body: NEW, ...staff('FINANCE') }))).statusCode).toBe(403);
    const res = await handler(event('POST', '/admin/customers', { body: NEW, ...staff('SUPPORT') }));
    expect(res.statusCode).toBe(201);
    expect(res.body).not.toMatch(/password/i);
  });
});

describe('staff sending a new temporary password to a customer', () => {
  it('replaces the password while the customer has not signed in, and audits it', async () => {
    const { deps, identity, passwordIn } = setup();
    const p = await adminRegisterCustomer(deps, NEW, ADMIN);
    const first = passwordIn('meera@example.com');
    await adminSendCustomerTemporaryPassword(deps, p.userId, ADMIN);
    const second = passwordIn('meera@example.com');
    expect(second).not.toBe(first);
    expect(identity.accounts.get('meera@example.com')!.password).toBe(second);
    expect((await deps.repos.audit.forUser(p.userId)).map((a) => a.action)).toContain('customer.temporary_password_sent');
  });

  it('refuses once the customer has chosen their own password, and for a suspended account', async () => {
    const { deps, identity } = setup();
    const p = await adminRegisterCustomer(deps, NEW, ADMIN);
    identity.accounts.get('meera@example.com')!.mustChangePassword = false;
    await expect(adminSendCustomerTemporaryPassword(deps, p.userId, ADMIN)).rejects.toThrow(/Forgot password/);
    identity.accounts.get('meera@example.com')!.mustChangePassword = true;
    await deps.repos.users.save({ ...p, status: 'SUSPENDED' });
    await expect(adminSendCustomerTemporaryPassword(deps, p.userId, ADMIN)).rejects.toThrow(/Reactivate/);
  });
});

describe('Cognito customer accounts created by staff', () => {
  it('creates the account with a temporary password and no Cognito email', async () => {
    const send = vi.fn(async (cmd: unknown) => {
      if (cmd instanceof AdminGetUserCommand) throw new UserNotFoundException({ message: 'no', $metadata: {} });
      if (cmd instanceof AdminCreateUserCommand) return { User: { Attributes: [{ Name: 'sub', Value: 'sub-1' }] } };
      return {};
    });
    const identity = new CognitoCustomerIdentity('eu-west-1_Pool', { send } as never);
    const res = await identity.createWithTemporaryPassword({ email: 'a@example.com', fullName: 'A', country: 'JP', currency: 'JPY' });
    expect(res.sub).toBe('sub-1');
    const create = send.mock.calls.map((c) => c[0]).find((c) => c instanceof AdminCreateUserCommand) as AdminCreateUserCommand;
    expect(create.input).toMatchObject({ MessageAction: 'SUPPRESS', TemporaryPassword: res.temporaryPassword });
    // No permanent password is set: the person must choose one at first sign-in.
    expect(send.mock.calls.some((c) => c[0] instanceof AdminSetUserPasswordCommand)).toBe(false);
  });

  it('maps a taken email to IdentityExistsError', async () => {
    const send = vi.fn(async (cmd: unknown) => {
      if (cmd instanceof AdminGetUserCommand) return { UserStatus: 'CONFIRMED' };
      throw new UsernameExistsException({ message: 'taken', $metadata: {} });
    });
    const identity = new CognitoCustomerIdentity('eu-west-1_Pool', { send } as never);
    await expect(identity.createWithTemporaryPassword({ email: 'a@example.com', fullName: 'A', country: 'JP', currency: 'JPY' })).rejects.toBeInstanceOf(IdentityExistsError);
  });

  it('reissues only while the account still needs a new password', async () => {
    let status = 'FORCE_CHANGE_PASSWORD';
    const send = vi.fn(async (cmd: unknown) => (cmd instanceof AdminGetUserCommand ? { UserStatus: status } : {}));
    const identity = new CognitoCustomerIdentity('eu-west-1_Pool', { send } as never);
    const { temporaryPassword } = await identity.reissueTemporaryPassword('a@example.com');
    const set = send.mock.calls.map((c) => c[0]).find((c) => c instanceof AdminSetUserPasswordCommand) as AdminSetUserPasswordCommand;
    expect(set.input).toMatchObject({ Password: temporaryPassword, Permanent: false });
    status = 'CONFIRMED';
    await expect(identity.reissueTemporaryPassword('a@example.com')).rejects.toBeInstanceOf(NotAwaitingFirstSignInError);
  });
});
