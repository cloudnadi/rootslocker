import { describe, expect, it } from 'vitest';
import { hasPermission, type PlatformConfig } from '@rootslocker/shared';
import { adminRouter } from '../api/admin-routes';
import { resolveAdminAuth } from '../auth/context';
import { createHttpHandler } from '../lib/http';
import { calculateShippingCost, shippingQuotePdf } from '../services/shipping-calculator';
import { ADMIN, event, testDeps } from './helpers';

const NOW = '2026-12-15T05:00:00.000Z';
const INDIA_POST = {
  code: 'TEST_POST', name: 'Test Post', serviceType: 'ECONOMY' as const, enabled: true, volumetricDivisor: 5000, weightStepKg: 0.5,
  serviceLevels: [{ code: 'STD', name: 'Standard' }],
  rateCard: [{ zone: 'Z1', countries: ['GB'], steps: [{ upToKg: 5, amountInr: 300000 }, { upToKg: 10, amountInr: 500000 }], estimatedDays: { min: 6, max: 12 } }],
};

async function setup(over: Partial<PlatformConfig> = {}) {
  const { deps } = testDeps(NOW);
  const cfg = await deps.repos.config.get();
  await deps.repos.config.save({
    ...cfg,
    version: cfg.version + 1,
    carriers: [INDIA_POST],
    handlingFeeInr: 5000,
    gst: { ...cfg.gst, gstin: '32ABCDE1234F1Z5', stateCode: '32', defaultRatePct: 18, exportZeroRated: true },
    ...over,
  }, cfg.version);
  return deps;
}

const base = { country: 'GB', actualWeightKg: 4.2 };

describe('staff shipping cost calculator', () => {
  it('lists every applicable service with its configured price and adds up the selected ones', async () => {
    const deps = await setup();
    const r = await calculateShippingCost(deps, { ...base, itemCount: 3, storageDays: 50, fragileItems: 2 });
    const svc = Object.fromEntries(r.services.map((s) => [s.key, s]));
    expect(r.option?.carrierCode).toBe('TEST_POST');
    expect(svc.INTERNATIONAL_SHIPPING!.amountInr).toBe(300000);
    // 10% of ₹3,000 is ₹300, above the ₹99 minimum.
    expect(svc.SHIPPING_HANDLING!.amountInr).toBe(30000);
    expect(svc.FORWARDING!.amountInr).toBe(24900);
    expect(svc.RECEIVING!.amountInr).toBe(15000);
    expect(svc.STORAGE!.amountInr).toBe(5 * 2500); // 45 days free
    expect(svc.FRAGILE_PROTECTION!.amountInr).toBe(2 * 14900);
    // Optional extras are priced but off until ticked.
    expect(svc.REPACK).toMatchObject({ available: true, selected: false, amountInr: 25000 });
    expect(svc.GIFT_PREPARATION!.selected).toBe(false);
    // Nothing entered: not available.
    expect(svc.PERSONAL_SHOPPING!.available).toBe(false);
    expect(svc.INSURANCE!.available).toBe(false);
    const selected = r.services.filter((s) => s.selected).reduce((s, x) => s + x.amountInr, 0);
    expect(r.subtotalInr).toBe(selected);
    expect(r.totalInr).toBe(r.subtotalInr + r.gst.totalInr);
  });

  it('charges GST as the invoice will: hub services in Kerala, exports zero-rated, for a customer abroad', async () => {
    const deps = await setup();
    const r = await calculateShippingCost(deps, { ...base, itemCount: 1, selected: { SHIPPING_HANDLING: false } });
    // Receiving (₹50) is performed at the hub: CGST + SGST. Carrier and forwarding are exports.
    expect(r.gst.totalInr).toBe(900);
    expect(r.gst.cgstInr + r.gst.sgstInr).toBe(900);
    expect(r.gst.igstInr).toBe(0);
    expect(r.gst.zeroRatedInr).toBe(300000 + 24900);
    expect(r.lines.at(-1)).toMatchObject({ code: 'TAX', label: 'GST (18%)', amount: 900 });
  });

  it('charges GST on everything for a customer billed in Kerala, and none when switched off', async () => {
    const deps = await setup();
    const kerala = await calculateShippingCost(deps, { ...base, billing: { country: 'IN', state: '32' } });
    expect(kerala.gst.cgstInr).toBeGreaterThan(0);
    expect(kerala.gst.totalInr).toBe(Math.round(kerala.subtotalInr * 0.18));
    const off = await calculateShippingCost(deps, { ...base, billing: { country: 'IN', state: '32' }, applyGst: false });
    expect(off.gst.totalInr).toBe(0);
    expect(off.totalInr).toBe(off.subtotalInr);
  });

  it('toggles services, uses a quoted carrier charge and takes a discount before GST', async () => {
    const deps = await setup();
    const r = await calculateShippingCost(deps, {
      ...base, carrierChargeOverrideInr: 420000, insuranceInr: 25000, productValueInr: 1000000, discountInr: 10000,
      selected: { FORWARDING: false, REPACK: true },
    });
    const svc = Object.fromEntries(r.services.map((s) => [s.key, s]));
    expect(svc.INTERNATIONAL_SHIPPING!.amountInr).toBe(420000);
    expect(svc.INTERNATIONAL_SHIPPING!.lines[0]!.estimated).toBeUndefined();
    expect(svc.SHIPPING_HANDLING!.amountInr).toBe(42000);
    expect(svc.FORWARDING!.selected).toBe(false);
    expect(svc.REPACK!.selected).toBe(true);
    expect(svc.PRODUCT!.amountInr).toBe(1000000);
    expect(svc.PERSONAL_SHOPPING!.amountInr).toBe(70000);
    expect(svc.INSURANCE!.amountInr).toBe(25000);
    expect(r.discountInr).toBe(10000);
    expect(r.lines.some((l) => l.label.startsWith('Forwarding'))).toBe(false);
    expect(r.subtotalInr).toBe(420000 + 42000 + 25000 + 1000000 + 70000 + 25000);
  });

  it('asks staff for the carrier charge when no rate card covers the parcel', async () => {
    const deps = await setup({ carriers: [] });
    const r = await calculateShippingCost(deps, { country: 'GB', actualWeightKg: 80 });
    const intl = r.services.find((s) => s.key === 'INTERNATIONAL_SHIPPING')!;
    expect(intl.available).toBe(false);
    expect(r.services.find((s) => s.key === 'FORWARDING')!.selected).toBe(true);
  });

  it('makes a PDF from the server-side figures and audits it', async () => {
    const deps = await setup();
    const file = await shippingQuotePdf(deps, { ...base, customer: { name: 'Anu Thomas', email: 'anu@example.com' }, notes: 'Two boxes of books.' }, ADMIN);
    const pdf = Buffer.from(file.contentBase64, 'base64').toString('latin1');
    expect(file.contentType).toBe('application/pdf');
    expect(file.filename).toMatch(/^RootsLocker-estimate-EST-/);
    expect(pdf.startsWith('%PDF-1.4')).toBe(true);
    expect(pdf).toContain('SHIPPING COST ESTIMATE');
    expect(pdf).toContain('Anu Thomas');
    expect(pdf).toContain('Estimated total');
    const logs = await deps.repos.audit.recent({ limit: 10 });
    expect(logs.items.some((l) => l.action === 'shipping_estimate.pdf')).toBe(true);
  });

  it('is open to operations, shopping, support and finance staff, not to content managers or auditors', async () => {
    for (const role of ['SUPER_ADMIN', 'OPERATIONS', 'SHOPPING_AGENT', 'SUPPORT', 'FINANCE']) expect(hasPermission([role], 'calculator:use')).toBe(true);
    for (const role of ['CONTENT_MANAGER', 'AUDITOR']) expect(hasPermission([role], 'calculator:use')).toBe(false);
    const deps = await setup();
    const handler = createHttpHandler({ name: 'a', router: adminRouter(() => deps), resolveAuth: resolveAdminAuth });
    const as = (group: string) => handler(event('POST', '/admin/shipping-calculator', { body: base, claims: { sub: `${group}-1`, email: `${group.toLowerCase()}@test`, 'cognito:groups': [group] } }));
    expect((await as('CONTENT_MANAGER')).statusCode).toBe(403);
    expect((await as('SUPPORT')).statusCode).toBe(200);
  });
});

describe('staff shipping cost calculator: local pickup', () => {
  it('lists local pickup only once a fee is configured, priced per pickup', async () => {
    const none = await calculateShippingCost(await setup(), { ...base, localPickups: 1 });
    expect(none.services.find((s) => s.key === 'LOCAL_PICKUP')).toMatchObject({ available: false, amountInr: 0 });
    const r = await calculateShippingCost(await setup({ localPickupFeeInr: 30000 }), { ...base, localPickups: 2 });
    expect(r.services.find((s) => s.key === 'LOCAL_PICKUP')).toMatchObject({ available: true, selected: true, amountInr: 60000 });
    expect(r.lines.some((l) => l.code === 'LOCAL_PICKUP')).toBe(true);
  });
});

describe('staff shipping cost calculator: customs duty estimate', () => {
  it('estimates duty from the contents and the carrier charge, apart from the total', async () => {
    const deps = await setup({ exchangeRates: { GBP: 120 } });
    // £200 of clothing (above £135): 12% duty on goods + shipping (₹3,000 = £25), then 20% VAT.
    const r = await calculateShippingCost(deps, { ...base, contents: [{ category: 'clothing', valueInr: 2_400_000 }] });
    expect(r.duty).toMatchObject({ status: 'ESTIMATED', currency: 'GBP', goodsValueLocal: 200 });
    expect(r.duty!.lines.map((l) => l.amountLocal)).toEqual([27, 50.4]);
    // The total is RootsLocker's charges only.
    expect(r.totalInr).toBe(r.subtotalInr + r.gst.totalInr);
  });

  it('falls back to the declared value, applies gift allowances and can be switched off', async () => {
    const deps = await setup({ exchangeRates: { GBP: 120 } });
    const declared = await calculateShippingCost(deps, { ...base, declaredValueInr: 400_000, gift: true });
    expect(declared.duty).toMatchObject({ status: 'NONE_DUE' });
    const off = await setup({ customsDuty: { enabled: false, showOnQuotations: false, rules: [] } });
    expect((await calculateShippingCost(off, { ...base, declaredValueInr: 400_000 })).duty).toBeUndefined();
  });

  it('says so when the carrier price includes duties', async () => {
    const deps = await setup({ carriers: [{ ...INDIA_POST, dutiesIncluded: true }] });
    const r = await calculateShippingCost(deps, { ...base, declaredValueInr: 4_000_000 });
    expect(r.duty?.status).toBe('INCLUDED');
  });

  it('prints the estimate and the disclaimer on the PDF', async () => {
    const deps = await setup({ exchangeRates: { GBP: 120 } });
    const file = await shippingQuotePdf(deps, { ...base, contents: [{ category: 'clothing', valueInr: 2_400_000 }] }, ADMIN);
    const pdf = Buffer.from(file.contentBase64, 'base64').toString('latin1');
    expect(pdf).toContain('Estimated import charges in United Kingdom');
    expect(pdf).toContain('Approximate import charges');
    expect(pdf).toContain('not charged by RootsLocker');
    expect(pdf).toContain('Declared value');
  });
});
