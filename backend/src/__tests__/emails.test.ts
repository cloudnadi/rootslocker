import { describe, expect, it } from 'vitest';
import { EnvironmentEmailSender, OutboxEmailSender, parseAllowlist, senderAddress, type EmailSender } from '../integrations/email';
import { MemoryStaffDirectory, generateTemporaryPassword } from '../integrations/staff-directory';
import { ENV_BANNER_SLOT, environmentLabel, renderBrandedEmail } from '../lib/email-layout';
import { signUpCodeEmail, staffAccessEmail, welcomeEmail } from '../services/emails';
import { inviteStaff } from '../services/staff';
import { customer, testDeps } from './helpers';

const APP = 'https://stg.rootslocker.com';

describe('branded email layout', () => {
  it('renders an HTML and a plain-text part with the same content, escaping every value', () => {
    const { html, text } = renderBrandedEmail({
      appUrl: `${APP}/`,
      preheader: 'Preview',
      heading: 'Hello <Ravi>',
      blocks: [
        { type: 'paragraph', text: 'Tom & Jerry "quoted"' },
        { type: 'code', code: '123456', caption: 'Expires soon' },
        { type: 'button', label: 'Open', url: 'javascript:alert(1)' },
        { type: 'details', rows: [['Email', 'a@b.com']] },
        { type: 'steps', title: 'Next', items: [{ title: 'One', text: 'First' }] },
        { type: 'note', text: 'Careful' },
      ],
    });
    expect(html).toContain('Hello &lt;Ravi&gt;');
    expect(html).toContain('Tom &amp; Jerry &quot;quoted&quot;');
    expect(html).not.toContain('javascript:');
    expect(html).toContain(`src="${APP}/brand/rootslocker-logo-email.png"`);
    expect(html).toContain('alt="RootsLocker"');
    expect(html).toContain('#1A245A'); // brand navy
    expect(html).toContain(ENV_BANNER_SLOT);
    expect(text).toContain('Hello <Ravi>');
    expect(text).toContain('    123456');
    expect(text).toContain('Email: a@b.com');
    expect(text).toContain('1. One: First');
    expect(text).toContain('support@rootslocker.com');
    expect(text).toContain('ROOTSLOCKER GLOBAL PRIVATE LIMITED');
  });

  it('builds the sign-up code, welcome and staff emails', () => {
    const otp = signUpCodeEmail({ appUrl: APP, to: 'a@b.com', code: '042917' });
    expect(otp.subject).toBe('042917 is your RootsLocker verification code');
    expect(otp.text).toContain('Your RootsLocker verification code is 042917');
    expect(otp.html).toContain('042917');

    const welcome = welcomeEmail({ appUrl: APP, to: 'a@b.com', name: 'Asha Menon', lockerId: 'ROOTS-001234' });
    expect(welcome.text).toContain('Welcome to RootsLocker, Asha!');
    expect(welcome.text).toContain('ROOTS-001234');
    expect(welcome.text).toContain(`${APP}/account/`);

    const issued = generateTemporaryPassword();
    const staff = staffAccessEmail({ appUrl: APP, to: 's@b.com', name: 'Sam', roles: ['OPERATIONS'], temporaryPassword: issued, reason: 'INVITED', invitedBy: 'boss@b.com' });
    expect(staff.text).toContain(`Temporary password: ${issued}`);
    expect(staff.text).toContain('Role: Operations');
    expect(staff.text).toContain('by boss@b.com');
    expect(staff.text).toContain(`${APP}/admin/`);
  });
});

describe('staging and production emails are kept apart', () => {
  const message = () => signUpCodeEmail({ appUrl: APP, to: 'qa@rootslocker.com', code: '111222' });

  it('labels every non-production email in the subject, text and HTML', async () => {
    const outbox = new OutboxEmailSender();
    await new EnvironmentEmailSender(outbox, 'staging').send(message());
    const sent = outbox.outbox[0]!;
    expect(sent.subject).toBe('[STAGING] 111222 is your RootsLocker verification code');
    expect(sent.text.split('\n')[0]).toMatch(/STAGING ENVIRONMENT/);
    expect(sent.text).toContain('verification code is 111222');
    expect(sent.html).toContain('STAGING ENVIRONMENT');
    expect(sent.html).not.toContain(ENV_BANNER_SLOT);
    // Plain-text-only emails (team alerts etc.) are labelled too.
    await new EnvironmentEmailSender(outbox, 'dev').send({ to: 'x@y.com', subject: 'Alert', text: 'Body' });
    expect(outbox.outbox[1]).toMatchObject({ subject: '[DEV] Alert' });
    expect(outbox.outbox[1]!.html).toBeUndefined();
  });

  it('sends production email unchanged and ignores the allowlist there', async () => {
    const outbox = new OutboxEmailSender();
    const msg = message();
    await new EnvironmentEmailSender(outbox, 'production', ['@nowhere.example']).send(msg);
    expect(outbox.outbox).toEqual([msg]);
    expect(environmentLabel('production')).toBeUndefined();
    expect(environmentLabel('staging')).toBe('STAGING');
  });

  it('outside production, only writes to allowlisted addresses and domains when an allowlist is set', async () => {
    const outbox = new OutboxEmailSender();
    const sender = new EnvironmentEmailSender(outbox, 'staging', parseAllowlist(' QA@Example.com, @rootslocker.com ,'));
    await sender.send({ to: 'qa@example.com', subject: 's', text: 't' });
    await sender.send({ to: 'Tester@RootsLocker.com', subject: 's', text: 't' });
    await sender.send({ to: 'real.customer@gmail.com', subject: 's', text: 't' });
    await sender.send({ to: 'someone@evilrootslocker.com.example', subject: 's', text: 't' });
    expect(outbox.outbox.map((m) => m.to)).toEqual(['qa@example.com', 'Tester@RootsLocker.com']);
  });

  it('names the environment in the From header', () => {
    expect(senderAddress('no-reply@rootslocker.com', 'production')).toBe('RootsLocker <no-reply@rootslocker.com>');
    expect(senderAddress('no-reply@stg.rootslocker.com', 'staging')).toBe('RootsLocker STAGING <no-reply@stg.rootslocker.com>');
    expect(senderAddress('Ops <ops@rootslocker.com>', 'staging')).toBe('Ops <ops@rootslocker.com>');
  });
});

describe('customer and staff emails in context', () => {
  it('welcomes a new customer with their locker ID in the branded layout', async () => {
    const t = testDeps();
    const profile = await customer(t.deps, 'c1');
    const welcome = t.email.outbox.find((m) => m.subject.startsWith('Welcome to RootsLocker'))!;
    expect(welcome.to).toBe('c1@example.com');
    expect(welcome.text).toContain(profile.lockerId);
    expect(welcome.html).toContain(profile.lockerId);
    // Other notifications use the same layout, with a button to the page.
    const locker = t.email.outbox.find((m) => m.subject.includes('is active'))!;
    expect(locker.html).toContain('View in your account');
    expect(locker.text).toContain('/account/locker/');
  });

  it("uses the administrator's own welcome copy when it was changed in Configuration", async () => {
    const t = testDeps();
    const config = await t.deps.repos.config.get();
    await t.deps.repos.config.save({ ...config, notificationTemplates: { ACCOUNT_CREATED: { subject: 'Namaste {{name}}', body: 'Custom welcome.' } } }, config.version);
    await customer(t.deps, 'c2');
    const welcome = t.email.outbox.find((m) => m.subject === 'Namaste Customer c2')!;
    expect(welcome.text).toContain('Custom welcome.');
    expect(welcome.html).toContain('Custom welcome.');
  });

  it('tells the admin when the invitation email could not be sent, after the account was made', async () => {
    const failing: EmailSender = { send: async () => { throw new Error('SES down'); } };
    const t = testDeps('2026-09-01T09:00:00.000Z', { email: failing });
    const staff = new MemoryStaffDirectory();
    const deps = { ...t.deps, staff };
    await expect(inviteStaff(deps, { email: 'x@example.com', name: 'X', roles: ['SUPPORT'] }, { type: 'ADMIN', id: 'super-1', email: 's@example.com' })).rejects.toMatchObject({ statusCode: 502, code: 'EMAIL_FAILED' });
    expect((await staff.list()).map((m) => m.email)).toEqual(['x@example.com']);
  });
});
