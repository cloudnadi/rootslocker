import { describe, expect, it } from 'vitest';
import { adminRouter } from '../api/admin-routes';
import { resolveAdminAuth } from '../auth/context';
import { createHttpHandler } from '../lib/http';
import { run, type DeleteIo } from '../scripts/delete-records';
import { adminUpdateItem, receivePackage } from '../services/locker';
import { createAddress } from '../services/profile';
import { requestConsolidation } from '../services/shipments';
import { ADMIN, customer, event, testDeps } from './helpers';

const actor = (id: string) => ({ type: 'CUSTOMER' as const, id });
const BASE = ['--by', 'ops@rootslocker.com', '--reason', 'two requests for one order'];

function io(answer = '') {
  const lines: string[] = [];
  const out: DeleteIo = { out: (l = '') => { lines.push(l); }, ask: async () => answer, env: { STAGE: 'test' } };
  return { out, text: () => lines.join('\n') };
}

/** A customer with two stored items, each put in its own shipment request, and a Personal Shopper package registered twice. */
async function setup() {
  const t = testDeps();
  const { deps } = t;
  const u = await customer(deps, 'u1');
  const stored = [];
  for (const name of ['Saree', 'Spices']) {
    const item = await receivePackage(deps, { lockerId: u.lockerId, noPhotosReason: 'test fixture', productName: name, weightGrams: 800, condition: 'GOOD' }, ADMIN);
    stored.push(await adminUpdateItem(deps, item.id, { expectedVersion: item.version, status: 'STORED', shippingEligibility: 'ALLOWED' }, ADMIN));
  }
  const addr = await createAddress(deps, 'u1', { type: 'SHIPPING', name: 'A', line1: 'x', city: 'Tokyo', postalCode: '106-0032', country: 'JP', phone: '+81 90 0000 0000' });
  const shipments = [];
  for (const item of stored) {
    const { shipment } = (await requestConsolidation(deps, 'u1', { itemIds: [item.id], addressId: addr.id, acknowledgeWarnings: true }, actor('u1'))) as { shipment: { id: string } };
    shipments.push(await deps.repos.shipments.getOrThrow(shipment.id));
  }
  const now = deps.clock.now().toISOString();
  const pkg = (id: string, createdAt: string) => ({
    id, lockerId: u.lockerId!, userId: 'u1', source: 'PERSONAL_SHOPPER' as const, status: 'EXPECTED' as const, productName: 'Kurta', photos: [],
    restrictionFlags: [], shippingEligibility: 'UNVERIFIED' as const, shoppingRequestId: 'sr-1', shoppingRequestItemId: 'line-1', createdAt, updatedAt: createdAt, version: 1,
  });
  await deps.repos.items.create(pkg('pkg-original', now));
  await deps.repos.items.create(pkg('pkg-dup', now));
  return { ...t, u, stored, shipments, numbers: shipments.map((s) => s.shipmentNumber) };
}

describe('records:delete', () => {
  it('a dry run lists the shipments, their items and related records, and changes nothing', async () => {
    const { deps, numbers, shipments } = await setup();
    const dry = io();
    await run(deps, [...BASE, '--shipment', numbers[0]!, '--shipment', numbers[1]!.toLowerCase(), '--item', 'pkg-dup'], dry.out);
    const text = dry.text();
    expect(text).toContain(`SHIPMENT ${numbers[0]}`);
    expect(text).toContain(`SHIPMENT ${numbers[1]}`);
    expect(text).toContain('Saree');
    expect(text).toContain('1 tracking event(s)');
    expect(text).toContain('pkg-original');
    expect(text).toContain('DRY RUN');
    expect(await deps.repos.shipments.get(shipments[0]!.id)).toBeTruthy();
    expect(await deps.repos.items.get('pkg-dup')).toBeTruthy();
  });

  it('deletes with --apply after DELETE is typed: items return to the locker, lookups, events and notifications go, audit kept', async () => {
    const { deps, numbers, shipments, stored } = await setup();
    const args = [...BASE, '--shipment', numbers[0]!, '--shipment', numbers[1]!, '--item', 'pkg-dup', '--apply'];
    const no = io('yes');
    await run(deps, args, no.out);
    expect(no.text()).toContain('Not confirmed');
    expect(await deps.repos.shipments.get(shipments[0]!.id)).toBeTruthy();

    const yes = io('DELETE');
    await run(deps, args, yes.out);
    for (const s of shipments) {
      expect(await deps.repos.shipments.get(s.id)).toBeUndefined();
      expect(await deps.repos.shipments.findByNumber(s.shipmentNumber)).toBeUndefined();
      expect(await deps.repos.shipments.events.list(s.id)).toHaveLength(0);
    }
    for (const i of stored) {
      const item = await deps.repos.items.getOrThrow(i.id);
      expect(item.status).toBe('STORED');
      expect(item.shipmentId).toBeUndefined();
    }
    expect(await deps.repos.items.get('pkg-dup')).toBeUndefined();
    expect(await deps.repos.items.get('pkg-original')).toBeTruthy();
    const notes = await deps.repos.notifications.listAllByOwner('u1');
    expect(notes.some((n) => shipments.some((s) => n.link?.includes(s.id)))).toBe(false);
    const actions = (await deps.repos.audit.recent({ limit: 200 })).items.filter((a) => a.actorId === 'script:records-delete:ops@rootslocker.com').map((a) => a.action);
    expect(actions.filter((a) => a === 'shipment.deleted')).toHaveLength(2);
    expect(actions).toContain('locker_item.deleted');

    // The items can go into one new shipment.
    const addr = (await deps.repos.addresses.listAllByOwner('u1')).find((a) => a.type === 'SHIPPING')!;
    const res = (await requestConsolidation(deps, 'u1', { itemIds: stored.map((i) => i.id), addressId: addr.id, acknowledgeWarnings: true }, actor('u1'))) as { shipment: { itemIds: string[] } };
    expect(res.shipment.itemIds).toHaveLength(2);
  });

  it('refuses a shipment with an order or an approved quotation, and deletes nothing in the run', async () => {
    const { deps, numbers, shipments } = await setup();
    const stamp = { createdAt: '2026-09-01T09:00:00.000Z', updatedAt: '2026-09-01T09:00:00.000Z', version: 1 };
    await deps.repos.quotations.create({ id: 'q1', quotationNumber: 'QT-1', userId: 'u1', status: 'APPROVED', subjectType: 'SHIPMENT', subjectId: shipments[1]!.id, ...stamp } as never);
    await deps.repos.orders.create({ id: 'o1', orderNumber: 'OR-1', userId: 'u1', status: 'PAID', subjectType: 'SHIPMENT', subjectId: shipments[1]!.id, ...stamp } as never);
    const r = io('DELETE');
    await expect(run(deps, [...BASE, '--shipment', numbers[0]!, '--shipment', numbers[1]!, '--apply'], r.out)).rejects.toThrow('Nothing was deleted');
    expect(r.text()).toContain('BLOCKED: Quotation QT-1 is APPROVED');
    expect(r.text()).toContain('BLOCKED: Order OR-1');
    expect(await deps.repos.shipments.get(shipments[0]!.id)).toBeTruthy();
  });

  it('refuses an item inside a shipment that stays, and a shopping request id given as an item', async () => {
    const { deps, stored, numbers } = await setup();
    await expect(run(deps, [...BASE, '--item', stored[0]!.id], io().out)).rejects.toThrow('Nothing was deleted');
    const r = io();
    await run(deps, [...BASE, '--item', stored[0]!.id, '--shipment', numbers[0]!], r.out);
    expect(r.text()).toContain('DRY RUN');
    await expect(run(deps, [...BASE, '--item', 'nope'], io().out)).rejects.toThrow('No locker item');
  });

  it('needs --by, --reason and something to delete', async () => {
    const { deps, numbers } = await setup();
    await expect(run(deps, ['--reason', 'x', '--shipment', numbers[0]!], io().out)).rejects.toThrow('--by');
    await expect(run(deps, ['--by', 'a@b.c', '--shipment', numbers[0]!], io().out)).rejects.toThrow('--reason');
    await expect(run(deps, BASE, io().out)).rejects.toThrow('Nothing to delete');
    await expect(run(deps, [...BASE, '--shipment', 'SH-NOPE00'], io().out)).rejects.toThrow('No shipment');
  });
});

describe('admin screens: delete a shipment request or package', () => {
  const as = (groups: string[]) => ({ sub: 'staff-1', email: 'staff@rootslocker.com', 'cognito:groups': groups });

  it('only Super Admin can preview or delete; Operations gets 403', async () => {
    const { deps, shipments } = await setup();
    const api = createHttpHandler({ name: 'a', router: adminRouter(() => deps), resolveAuth: resolveAdminAuth });
    const id = shipments[0]!.id;
    expect((await api(event('GET', `/admin/shipments/${id}/deletion-preview`, { claims: as(['OPERATIONS']) }))).statusCode).toBe(403);
    expect((await api(event('POST', `/admin/shipments/${id}/delete`, { claims: as(['OPERATIONS']), body: { reason: 'dup', confirm: shipments[0]!.shipmentNumber } }))).statusCode).toBe(403);
    expect((await api(event('POST', '/admin/locker-items/pkg-dup/delete', { claims: as(['OPERATIONS']), body: { reason: 'dup', confirm: 'DELETE' } }))).statusCode).toBe(403);
    const preview = await api(event('GET', `/admin/shipments/${id}/deletion-preview`, { claims: as(['SUPER_ADMIN']) }));
    expect(preview.statusCode).toBe(200);
    expect(JSON.parse(preview.body)).toMatchObject({ blockers: [], trackingEvents: 1, items: [expect.objectContaining({ returnsToLocker: true })] });
  });

  it('deletes a shipment once its number is typed, with the actor in the audit log', async () => {
    const { deps, shipments, stored } = await setup();
    const api = createHttpHandler({ name: 'a', router: adminRouter(() => deps), resolveAuth: resolveAdminAuth });
    const s = shipments[0]!;
    const wrong = await api(event('POST', `/admin/shipments/${s.id}/delete`, { claims: as(['SUPER_ADMIN']), body: { reason: 'duplicate request', confirm: 'SH-WRONG1' } }));
    expect(wrong.statusCode).toBe(400);
    expect(await deps.repos.shipments.get(s.id)).toBeTruthy();
    const ok = await api(event('POST', `/admin/shipments/${s.id}/delete`, { claims: as(['SUPER_ADMIN']), body: { reason: 'duplicate request', confirm: s.shipmentNumber.toLowerCase() } }));
    expect(ok.statusCode).toBe(200);
    expect(JSON.parse(ok.body)).toMatchObject({ deleted: true, itemsReturnedToLocker: 1 });
    expect(await deps.repos.shipments.get(s.id)).toBeUndefined();
    expect((await deps.repos.items.getOrThrow(stored[0]!.id)).status).toBe('STORED');
    const entry = (await deps.repos.audit.forEntity('SHIPMENT', s.id)).find((a) => a.action === 'shipment.deleted');
    expect(entry?.actorId).toBe('staff-1');
  });

  it('refuses a shipment with an approved quotation, and an item inside a shipment', async () => {
    const { deps, shipments, stored } = await setup();
    const api = createHttpHandler({ name: 'a', router: adminRouter(() => deps), resolveAuth: resolveAdminAuth });
    const stamp = { createdAt: '2026-09-01T09:00:00.000Z', updatedAt: '2026-09-01T09:00:00.000Z', version: 1 };
    await deps.repos.quotations.create({ id: 'q1', quotationNumber: 'QT-1', userId: 'u1', status: 'APPROVED', subjectType: 'SHIPMENT', subjectId: shipments[0]!.id, ...stamp } as never);
    const preview = JSON.parse((await api(event('GET', `/admin/shipments/${shipments[0]!.id}/deletion-preview`, { claims: as(['SUPER_ADMIN']) }))).body);
    expect(preview.blockers[0]).toContain('APPROVED');
    const res = await api(event('POST', `/admin/shipments/${shipments[0]!.id}/delete`, { claims: as(['SUPER_ADMIN']), body: { reason: 'duplicate', confirm: shipments[0]!.shipmentNumber } }));
    expect(res.statusCode).toBe(400);
    expect(await deps.repos.shipments.get(shipments[0]!.id)).toBeTruthy();
    const item = await api(event('POST', `/admin/locker-items/${stored[1]!.id}/delete`, { claims: as(['SUPER_ADMIN']), body: { reason: 'duplicate', confirm: 'DELETE' } }));
    expect(item.statusCode).toBe(400);
  });

  it('deletes a duplicate package, showing the copy that stays in the preview', async () => {
    const { deps } = await setup();
    const api = createHttpHandler({ name: 'a', router: adminRouter(() => deps), resolveAuth: resolveAdminAuth });
    const preview = JSON.parse((await api(event('GET', '/admin/locker-items/pkg-dup/deletion-preview', { claims: as(['SUPER_ADMIN']) }))).body);
    expect(preview.siblings.map((x: { id: string }) => x.id)).toEqual(['pkg-original']);
    const res = await api(event('POST', '/admin/locker-items/pkg-dup/delete', { claims: as(['SUPER_ADMIN']), body: { reason: 'registered twice', confirm: 'DELETE' } }));
    expect(res.statusCode).toBe(200);
    expect(await deps.repos.items.get('pkg-dup')).toBeUndefined();
    expect(await deps.repos.items.get('pkg-original')).toBeTruthy();
  });
});
