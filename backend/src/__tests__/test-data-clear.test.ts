import { describe, expect, it } from 'vitest';
import type { GiftOrder } from '@rootslocker/shared';
import { notify } from '../services/notifications';
import { createContactTicket, createTicket } from '../services/support';
import { clearTestData, guestEmailMatcher } from '../services/test-data';
import { customer, testDeps } from './helpers';

const actor = (id: string) => ({ type: 'CUSTOMER' as const, id });
const gift = (id: string, userId: string): GiftOrder => ({
  id, giftOrderNumber: `GF-${id.toUpperCase()}`, userId, mode: 'LOCAL', status: 'REQUESTED', productName: 'Custom gift hamper', quantity: 1, unitPriceInr: 0,
  createdAt: '2026-09-01T09:00:00.000Z', updatedAt: '2026-09-01T09:00:00.000Z', version: 1,
} as unknown as GiftOrder);

/** QA account u1 and a real customer u2, each with a ticket, a gift request and a notification; guest messages from QA and real people. */
async function withSupportData() {
  const t = testDeps();
  await customer(t.deps, 'u1');
  await customer(t.deps, 'u2');
  for (const u of ['u1', 'u2']) {
    await createTicket(t.deps, u, { category: 'GENERAL', subject: `Help ${u}`, message: 'Hi' }, actor(u));
    await t.deps.repos.giftOrders.create(gift(`g-${u}`, u));
    await notify(t.deps, u, 'ACCOUNT_CREATED');
  }
  await createContactTicket(t.deps, { name: 'QA', email: 'qa.auto+quote@rootslocker.com', subject: 'QA quote', message: 'test' });
  await createContactTicket(t.deps, { name: 'QA', email: 'QA.Auto@rootslocker.com', subject: 'QA contact', message: 'test' });
  await createContactTicket(t.deps, { name: 'Ravi', email: 'qa.autox@rootslocker.com', subject: 'Not QA', message: 'look-alike mailbox' });
  await createContactTicket(t.deps, { name: 'Ravi', email: 'ravi@example.com', subject: 'Real customer', message: 'Do you ship to Oslo?' });
  return t;
}

const allTickets = async (deps: Awaited<ReturnType<typeof withSupportData>>['deps']) => (await deps.repos.tickets.listAll({ limit: 100 })).items;

describe('clearing test data: tickets, gift orders, notifications and guest submissions', () => {
  it('a dry run lists the account\'s tickets, gift orders and notifications and the matching guest messages, and changes nothing', async () => {
    const { deps } = await withSupportData();
    const r = await clearTestData(deps, { userIds: ['u1'], guestEmails: ['qa.auto+*@rootslocker.com'] });
    expect(r.tickets.map((t) => t.subject).sort()).toEqual(['Help u1', 'QA contact', 'QA quote']);
    expect(r.giftOrders.map((g) => g.giftOrderNumber)).toEqual(['GF-G-U1']);
    expect(r.notifications.length).toBeGreaterThan(0);
    expect(await allTickets(deps)).toHaveLength(6);
  });

  it('--apply deletes them with the ticket messages, and leaves the real customer and look-alike mailboxes alone', async () => {
    const { deps } = await withSupportData();
    const u1Ticket = (await deps.repos.tickets.listAllByOwner('u1'))[0]!;
    expect((await deps.repos.tickets.messages.list(u1Ticket.id)).length).toBeGreaterThan(0);
    const u2Notifications = (await deps.repos.notifications.listAllByOwner('u2')).length;

    const r = await clearTestData(deps, { userIds: ['u1'], guestEmails: ['qa.auto+*@rootslocker.com'], apply: true });

    expect(await deps.repos.tickets.listAllByOwner('u1')).toEqual([]);
    expect(await deps.repos.tickets.messages.list(u1Ticket.id)).toEqual([]); // no orphaned messages
    expect(r.ticketMessages).toBeGreaterThanOrEqual(3);
    expect(await deps.repos.giftOrders.listAllByOwner('u1')).toEqual([]);
    expect(await deps.repos.notifications.listAllByOwner('u1')).toEqual([]);
    expect((await allTickets(deps)).map((t) => t.subject).sort()).toEqual(['Help u2', 'Not QA', 'Real customer']);
    expect(await deps.repos.giftOrders.listAllByOwner('u2')).toHaveLength(1);
    expect(await deps.repos.notifications.listAllByOwner('u2')).toHaveLength(u2Notifications);
    expect(await deps.repos.users.get('u1')).toBeDefined(); // the account itself stays
  });

  it('can clear guest submissions alone, and --only limits the kinds', async () => {
    const { deps } = await withSupportData();
    await clearTestData(deps, { userIds: [], guestEmails: ['qa.auto@rootslocker.com'], apply: true });
    expect((await allTickets(deps)).map((t) => t.subject)).not.toContain('QA contact');
    expect((await allTickets(deps)).map((t) => t.subject)).toContain('QA quote'); // exact address only, no plus-tags

    await clearTestData(deps, { userIds: ['u1'], targets: ['notifications'], apply: true });
    expect(await deps.repos.notifications.listAllByOwner('u1')).toEqual([]);
    expect(await deps.repos.tickets.listAllByOwner('u1')).toHaveLength(1);
    expect(await deps.repos.giftOrders.listAllByOwner('u1')).toHaveLength(1);
  });

  it('keeps a gift order whose order is kept', async () => {
    const { deps } = await withSupportData();
    await clearTestData(deps, { userIds: ['u1'], targets: ['gift-orders'], apply: true }); // no order: deleted
    await deps.repos.giftOrders.create(gift('g-paid', 'u1'));
    await deps.repos.orders.create({ id: 'o-1', orderNumber: 'ORD-GIFT01', userId: 'u1', subjectType: 'GIFT_ORDER', subjectId: 'g-paid', status: 'PAID', createdAt: '2026-09-01T09:00:00.000Z', updatedAt: '2026-09-01T09:00:00.000Z', version: 1 } as never);
    const r = await clearTestData(deps, { userIds: ['u1'], targets: ['gift-orders'] });
    expect(r.giftOrders).toEqual([]);
    expect(r.giftOrdersKept[0]).toMatchObject({ giftOrderNumber: 'GF-G-PAID', reason: expect.stringContaining('ORD-GIFT01') });
  });

  it('needs accounts or guest e-mails, and refuses production', async () => {
    const { deps } = await withSupportData();
    await expect(clearTestData(deps, { userIds: [] })).rejects.toThrow(/no "all accounts" default/);
    await expect(clearTestData({ ...deps, settings: { ...deps.settings, stage: 'production' } }, { userIds: [], guestEmails: ['qa@rootslocker.com'] })).rejects.toThrow(/production/);
  });
});

describe('guest e-mail patterns', () => {
  it('matches an exact address, or a mailbox with its plus-tags, case-insensitively', () => {
    const tags = guestEmailMatcher('qa.auto+*@rootslocker.com');
    expect(['qa.auto@rootslocker.com', 'qa.auto+quote@rootslocker.com', 'QA.AUTO+Reg1@RootsLocker.com'].every(tags)).toBe(true);
    expect(['qa.autox@rootslocker.com', 'qa.auto@rootslocker.co', 'qa.auto+x@evil.rootslocker.com', 'xqa.auto@rootslocker.com'].some(tags)).toBe(false);
    const exact = guestEmailMatcher('qa@rootslocker.com');
    expect(exact('QA@rootslocker.com')).toBe(true);
    expect(exact('qa+1@rootslocker.com')).toBe(false);
  });

  it('refuses anything broader than one mailbox', () => {
    for (const p of ['*@rootslocker.com', 'qa*@rootslocker.com', 'qa+*@*', 'qa+*', 'not-an-email', 'qa+a*@rootslocker.com']) expect(() => guestEmailMatcher(p), p).toThrow();
  });
});
