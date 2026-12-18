import { describe, expect, it } from 'vitest';
import { updateConfig } from '../services/config';
import { createQuotation, getCustomerQuotation, previewQuotation, sendQuotation } from '../services/quotations';
import { createAddress } from '../services/profile';
import { adminUpdateItem, receivePackage } from '../services/locker';
import { adminUpdateShipment, requestConsolidation } from '../services/shipments';
import { ADMIN, customer, testDeps } from './helpers';

const actor = (id: string) => ({ type: 'CUSTOMER' as const, id });
const CARRIER = { code: 'DHL', name: 'DHL', enabled: true, volumetricDivisor: 5000, serviceLevels: [{ code: 'EXPRESS', name: 'Express' }], rateCard: [{ zone: 'GB', countries: ['GB'], baseInr: 100_000, perKgInr: 80_000, estimatedDays: { min: 3, max: 6 } }] };

/** A UK shipment of one saree (Ship Check: clothing) declared at ₹24,000 = £200. */
async function shipment(over: Record<string, unknown> = {}) {
  const { deps } = testDeps('2026-12-18T09:00:00.000Z');
  await updateConfig(deps, { expectedVersion: 0, carriers: [CARRIER], exchangeRates: { GBP: 120 }, ...over }, ADMIN);
  await customer(deps, 'u1', 'GB', 'GBP');
  const addr = await createAddress(deps, 'u1', { type: 'SHIPPING', name: 'A', line1: 'x', city: 'London', postalCode: 'SW1A 1AA', country: 'GB', phone: '+44 20 7946 0000' });
  const u = await deps.repos.users.getOrThrow('u1');
  const item = await receivePackage(deps, { lockerId: u.lockerId!, noPhotosReason: 'test fixture', productName: 'Saree', weightGrams: 900, condition: 'GOOD' }, ADMIN);
  const updated = await adminUpdateItem(deps, item.id, { expectedVersion: item.version, shippingEligibility: 'ALLOWED' }, ADMIN);
  await deps.repos.items.save({
    ...updated,
    declaredValue: { amount: 2_400_000, currency: 'INR' },
    shipCheck: { hsCode: '621142', category: 'clothing', categoryName: 'Clothing', confidence: 'high', destination: 'GB', status: 'ALLOWED', checkedAt: '2026-12-18T09:00:00.000Z', source: 'AUTO' },
  } as unknown as typeof updated);
  const { shipment: sh } = (await requestConsolidation(deps, 'u1', { itemIds: [item.id], addressId: addr.id, acknowledgeWarnings: true }, actor('u1'))) as { shipment: { id: string } };
  let s = await deps.repos.shipments.getOrThrow(sh.id);
  s = await adminUpdateShipment(deps, s.id, { expectedVersion: s.version, status: 'PREPARING' }, ADMIN);
  return { deps, s };
}

describe('customs duty on shipping quotations', () => {
  it('estimates duty from the packages and shows it to the customer without staff notes', async () => {
    const { deps, s } = await shipment();
    const preview = await previewQuotation(deps, { subjectType: 'SHIPMENT', subjectId: s.id, internationalShippingInr: 300_000 });
    expect(preview.dutyEstimate).toMatchObject({ status: 'ESTIMATED', currency: 'GBP' });

    const q = await createQuotation(deps, { subjectType: 'SHIPMENT', subjectId: s.id, pricing: { internationalShippingInr: 300_000 } }, ADMIN);
    // £200 + £25 shipping: 12% duty = £27; VAT 20% of £252 = £50.40.
    expect(q.dutyEstimate!.lines.map((l) => l.amountLocal)).toEqual([27, 50.4]);
    expect(q.dutyEstimate!.note).toBeTruthy();
    // Never part of what the customer pays us.
    expect(q.lines.some((l) => /duty/i.test(l.label))).toBe(false);

    await sendQuotation(deps, q.id, ADMIN);
    const seen = await getCustomerQuotation(deps, 'u1', q.id);
    expect(seen.dutyEstimate).toMatchObject({ status: 'ESTIMATED', totalLocal: 77.4 });
    expect(seen.dutyEstimate).not.toHaveProperty('note');
    expect(seen.dutyEstimate).not.toHaveProperty('confidence');
  });

  it('leaves it off quotations when the setting is off', async () => {
    const { deps, s } = await shipment();
    const cfg = await deps.repos.config.get();
    await updateConfig(deps, { expectedVersion: cfg.version, customsDuty: { ...cfg.customsDuty, showOnQuotations: false } }, ADMIN);
    const q = await createQuotation(deps, { subjectType: 'SHIPMENT', subjectId: s.id, pricing: { internationalShippingInr: 300_000 } }, ADMIN);
    expect(q.dutyEstimate).toBeUndefined();
  });

  it('rejects a duty table with two rows for one country', async () => {
    const { deps } = await shipment();
    const cfg = await deps.repos.config.get();
    const gb = cfg.customsDuty.rules.find((r) => r.country === 'GB')!;
    await expect(updateConfig(deps, { expectedVersion: cfg.version, customsDuty: { ...cfg.customsDuty, rules: [gb, gb] } }, ADMIN)).rejects.toThrow();
  });
});
