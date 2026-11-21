import { describe, expect, it } from 'vitest';
import { SUPPORTED_DESTINATION_CODES, verdictOf, type ShipStatus } from '@rootslocker/shared';
import type { Deps } from '../services/context';
import * as locker from '../services/locker';
import * as shipCheck from '../services/ship-check';
import * as admin from '../services/ship-check-admin';
import * as shopping from '../services/shopping';
import * as list from '../services/shopping-list';
import { ADMIN, customer, drain, testDeps } from './helpers';

/**
 * One product to one country gets ONE answer, whichever screen asks: the public checker, the shopping list, a shopping
 * request, an expected package (and so the "Can this ship to Japan?" buttons on those forms).
 */
const PRODUCTS = ['MDH garam masala', 'Patanjali cow ghee 1L', 'Lakme lipstick', 'Power bank 20000mAh', 'Dell laptop'];
const who = [{ kind: 'customer' as const, userId: 'c1' }];
const actor = { type: 'CUSTOMER' as const, id: 'c1' };
const ip = [{ kind: 'ip' as const, ip: '203.0.113.9' }];

async function setup(verifiedImport = false) {
  const t = testDeps();
  await admin.loadStarterDataset(t.deps, ADMIN);
  await customer(t.deps, 'c1', 'JP');
  await list.setDestination(t.deps, 'c1', { country: 'JP' });
  if (verifiedImport) {
    // As if staff had reviewed the Japan import rules and the cosmetics/ghee carrier rules.
    for (const rule of await t.deps.repos.shipRules.all()) if (!rule.verified && (rule.country === 'JP' || rule.country === 'ALL')) await admin.verifyRule(t.deps, rule.id, { expectedVersion: rule.version }, ADMIN);
  }
  return t.deps;
}

/** The status each surface gives, per product. */
async function everySurface(deps: Deps) {
  const out: Record<string, Record<string, { status: ShipStatus; category?: string }>> = { checker: {}, list: {}, request: {}, parcel: {} };
  for (const q of PRODUCTS) {
    const res = await shipCheck.classifyProduct(deps, { query: q, destination: 'JP' }, ip);
    if (res.status !== 'OK') throw new Error(`no result for ${q}`);
    out.checker![q] = { status: res.result.status, category: res.classification.category };
    await list.addListItem(deps, 'c1', { productName: q }, who);
  }
  await drain(deps);
  for (const i of (await list.getShoppingList(deps, 'c1')).items) out.list![i.productName] = { status: i.check!.result.status, category: i.check!.classifierCategory };
  const req = await shopping.createShoppingRequest(deps, 'c1', { items: PRODUCTS.map((p) => ({ productName: p, quantity: 1 })), acknowledgeShipCheck: true }, actor);
  if (!('items' in req)) throw new Error('no request');
  for (const i of req.items) out.request![i.productName] = { status: i.shipCheck!.status, category: i.shipCheck!.category };
  for (const q of PRODUCTS) {
    const pkg = await locker.registerExpectedPackage(deps, 'c1', { seller: 'Amazon', productDescription: q, packageCount: 1, acknowledgeShipCheck: true }, actor);
    out.parcel![q] = { status: pkg.shipCheck!.status, category: pkg.shipCheck!.category };
  }
  return out;
}

const verdicts = (m: Record<string, { status: ShipStatus }>) => Object.fromEntries(PRODUCTS.map((p) => [p, verdictOf(m[p]!.status)]));

describe('one answer on every surface (Japan)', () => {
  it('before staff review the import rules', async () => {
    const out = await everySurface(await setup());
    for (const surface of ['list', 'request', 'parcel'] as const) expect(out[surface], surface).toEqual(out.checker);
    expect(Object.fromEntries(PRODUCTS.map((p) => [p, out.checker![p]]))).toMatchInlineSnapshot(`
      {
        "Dell laptop": {
          "category": "electronics_battery",
          "status": "needs_review",
        },
        "Lakme lipstick": {
          "category": "cosmetics",
          "status": "needs_review",
        },
        "MDH garam masala": {
          "category": "spices",
          "status": "needs_review",
        },
        "Patanjali cow ghee 1L": {
          "category": "dairy_ghee",
          "status": "needs_review",
        },
        "Power bank 20000mAh": {
          "category": "power_banks",
          "status": "restricted",
        },
      }
    `);
  });

  it('once the Japan rules are verified', async () => {
    const out = await everySurface(await setup(true));
    for (const surface of ['list', 'request', 'parcel'] as const) expect(out[surface], surface).toEqual(out.checker);
    expect(verdicts(out.checker!)).toMatchInlineSnapshot(`
      {
        "Dell laptop": "LIMITS",
        "Lakme lipstick": "LIMITS",
        "MDH garam masala": "NEEDS_CHECK",
        "Patanjali cow ghee 1L": "CANNOT_SHIP",
        "Power bank 20000mAh": "CANNOT_SHIP",
      }
    `);
  });

  it('a laptop is not grouped with power banks any more, and spellings of garam masala give the same answer', async () => {
    const deps = await setup();
    const status = async (q: string) => {
      const r = await shipCheck.classifyProduct(deps, { query: q, destination: 'JP' }, ip);
      if (r.status !== 'OK') throw new Error('no result');
      return { status: r.result.status, category: r.classification.category };
    };
    expect((await status('Dell laptop')).category).toBe('electronics_battery');
    expect((await status('MacBook Air')).category).toBe('electronics_battery');
    expect((await status('iPhone 15')).category).toBe('electronics_battery');
    expect((await status('laptop battery')).category).toBe('power_banks'); // a loose battery is not a device
    expect((await status('Anker portable charger')).category).toBe('power_banks');
    const masala = await status('MDH garam masala');
    for (const spelling of ['Gharam Masala', 'garam masala', 'Kashmiri Chilli Powder', 'Everest turmeric powder']) expect(await status(spelling), spelling).toEqual(masala);
  });
});

describe('destinations', () => {
  it('every checker surface offers exactly the countries we ship to (28), never the whole EU', async () => {
    const deps = await setup();
    const options = (await shipCheck.publicOptions(deps)).countries.map((c) => c.code).sort();
    expect(options).toEqual([...SUPPORTED_DESTINATION_CODES].sort());
    expect(options).toHaveLength(28);
    expect(options).not.toContain('AT');
    expect(options).not.toContain('EU');
    await expect(shipCheck.classifyProduct(deps, { query: 'ghee', destination: 'AT' }, ip)).rejects.toMatchObject({ statusCode: 400 });
    await expect(list.setDestination(deps, 'c1', { country: 'AT' })).rejects.toMatchObject({ statusCode: 400 });
    await expect(list.setDestination(deps, 'c1', { country: 'SG' })).resolves.toMatchObject({ destination: 'SG' }); // served, no rules yet
    const sg = await shipCheck.classifyProduct(deps, { query: 'Dell laptop', destination: 'SG' }, ip);
    expect(sg).toMatchObject({ status: 'OK', result: { status: 'needs_review' } }); // "we need to check this", never a made-up answer
  });
});

describe('battery rules migration', () => {
  it('dry run changes nothing; apply splits devices and power banks; running it again changes nothing', async () => {
    const t = testDeps();
    await admin.loadStarterDataset(t.deps, ADMIN);
    // An older database: one category, and the old carrier rule that restricted everything.
    await t.deps.repos.shipCategories.put({ id: 'electronics_battery', name: 'Electronics with lithium batteries, power banks', hsPrefixes: ['8507', '8504', '8517', '8471'] });
    const old = await t.deps.repos.shipRules.getOrThrow('carrier.ALL.electronics_battery');
    await t.deps.repos.shipRules.save({ ...old, status: 'restricted', verified: true, customerExplanation: 'old text' }, '2026-11-01T00:00:00.000Z');
    await t.deps.repos.shipRules.delete('carrier.ALL.power_banks');
    await t.deps.repos.shipCategories.delete('power_banks');

    const dry = await admin.migrateBatteryRules(t.deps, ADMIN, { apply: false });
    expect(dry.plan.map((p) => `${p.id}:${p.action}`).sort()).toEqual(['carrier.ALL.electronics_battery:update', 'carrier.ALL.power_banks:add', 'electronics_battery:update', 'power_banks:add']);
    expect((await t.deps.repos.shipRules.getOrThrow('carrier.ALL.electronics_battery')).status).toBe('restricted'); // untouched

    await admin.migrateBatteryRules(t.deps, ADMIN, { apply: true });
    expect((await t.deps.repos.shipRules.getOrThrow('carrier.ALL.electronics_battery')).status).toBe('limited');
    expect((await t.deps.repos.shipRules.getOrThrow('carrier.ALL.power_banks')).status).toBe('restricted');
    expect((await t.deps.repos.shipCategories.get('power_banks'))?.name).toBe('Power banks and loose batteries');
    const again = await admin.migrateBatteryRules(t.deps, ADMIN, { apply: true });
    expect(again.plan.every((p) => p.action === 'unchanged')).toBe(true);
  });
});
