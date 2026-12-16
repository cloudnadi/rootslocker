import { describe, expect, it } from 'vitest';
import {
  calculateQuotation,
  chargeableWeightGrams,
  convertTotal,
  customerFacingLines,
  estimateInternationalShipping,
  lockerStorageFeeInr,
  storageFeeInr,
} from '../pricing';
import { DEFAULT_CONFIG, type CarrierConfig } from '../config';
import { convertFromInr, formatMoney, toMinor } from '../currency';

const ctx = { config: DEFAULT_CONFIG };

describe('quotation engine', () => {
  it('adds product, service fee, domestic shipping, handling and taxes', () => {
    const r = calculateQuotation(
      {
        productValueInr: toMinor(8500, 'INR'),
        applyServiceFee: true,
        domesticShippingInr: toMinor(100, 'INR'),
        applyHandlingFee: true,
        taxes: [{ label: 'GST on service', ratePct: 18 }],
      },
      { config: { ...DEFAULT_CONFIG, personalShoppingFeePct: 10, handlingFeeInr: 20000 } },
    );
    const byCode = Object.fromEntries(r.lines.map((l) => [l.code, l.amount]));
    expect(byCode.PRODUCT).toBe(850000);
    expect(byCode.SERVICE_FEE).toBe(85000); // 10%
    expect(byCode.DOMESTIC_SHIPPING).toBe(10000);
    expect(byCode.HANDLING).toBe(20000);
    // Default GST switches: not on the product price, so the tax is on the fee, domestic shipping and handling.
    const taxed = 85000 + 10000 + 20000;
    expect(byCode.TAX).toBe(Math.round(taxed * 0.18));
    expect(r.totalInr).toBe(850000 + taxed + Math.round(taxed * 0.18));
  });

  it('the tax line follows Admin → GST on: each kind of charge can be switched on or off', () => {
    const input = { productValueInr: 850000, applyServiceFee: true, domesticShippingInr: 10000, internationalShippingInr: 300000, applyShippingHandlingFee: true, taxes: [{ label: 'GST', ratePct: 18 }] };
    const base = { ...DEFAULT_CONFIG, personalShoppingFeePct: 10, shippingHandlingFeePct: 12.5, shippingHandlingFeeMinInr: 35000 };
    const tax = (applyTo: typeof DEFAULT_CONFIG.gst.applyTo) => calculateQuotation(input, { config: { ...base, gst: { ...base.gst, applyTo } } }).lines.find((l) => l.code === 'TAX')!.amount;
    // fee 85,000 · domestic 10,000 · carrier 300,000 · shipping handling 37,500 · product 850,000
    expect(tax({ serviceCharges: true, carrierCharges: false, domesticShipping: false, productPrice: false })).toBe(Math.round((85000 + 37500) * 0.18));
    expect(tax({ serviceCharges: true, carrierCharges: true, domesticShipping: false, productPrice: false })).toBe(Math.round((85000 + 37500 + 300000) * 0.18));
    // The product is a Personal Shopper product cost (pure agent): never taxed, whatever the goods switch says.
    expect(tax({ serviceCharges: false, carrierCharges: false, domesticShipping: true, productPrice: true })).toBe(Math.round(10000 * 0.18));
    // Goods we sell (a hamper quotation) follow the goods switch.
    const goods = calculateQuotation(input, { config: { ...base, gst: { ...base.gst, stateCode: '32', applyTo: { serviceCharges: false, carrierCharges: false, domesticShipping: false, productPrice: true } } }, tax: { customer: { country: 'IN', stateCode: '32' }, goods: true } });
    expect(goods.lines.find((l) => l.code === 'TAX')!.amount).toBe(Math.round(850000 * 0.18));
    // Older saved settings without the switches: the defaults (every charge; the product cost is a pure agent reimbursement).
    expect(calculateQuotation(input, { config: { ...base, gst: { ...base.gst, applyTo: undefined } } }).lines.find((l) => l.code === 'TAX')!.amount).toBe(Math.round((85000 + 10000 + 300000 + 37500) * 0.18));
  });

  it('uses the launch Personal Shopper fee: 7%, minimum ₹299 (₹5,000 → ₹350)', () => {
    const fee = (inr: number) => calculateQuotation({ productValueInr: toMinor(inr, 'INR'), applyServiceFee: true }, ctx).lines.find((l) => l.code === 'SERVICE_FEE')!.amount;
    expect(fee(5000)).toBe(35000);
    expect(fee(1000)).toBe(29900);
  });

  it('adds the shipping handling fee as max(10% of shipping, ₹350) and charges consolidation per shipment', () => {
    const r = calculateQuotation({ internationalShippingInr: 886700, applyShippingHandlingFee: true, applyPackagingFee: true, applyHandlingFee: true }, ctx);
    expect(r.lines.map((l) => [l.label, l.amount])).toEqual([
      ['Forwarding & consolidation', 49900],
      ['International shipping', 886700],
      ['Shipping handling fee', 88670],
    ]);
    const small = calculateQuotation({ internationalShippingInr: 100000, applyShippingHandlingFee: true }, ctx);
    expect(small.lines.at(-1)!.amount).toBe(35000);
  });

  it('applies the minimum service fee', () => {
    const r = calculateQuotation({ productValueInr: 10000, applyServiceFee: true }, ctx);
    expect(r.lines.find((l) => l.code === 'SERVICE_FEE')?.amount).toBe(DEFAULT_CONFIG.minimumServiceFeeInr);
  });

  it('honours a service fee override and discounts, never going negative', () => {
    const r = calculateQuotation({ productValueInr: 1000, applyServiceFee: true, serviceFeeOverrideInr: 0, discountInr: 5000 }, ctx);
    expect(r.totalInr).toBe(0);
  });

  it('rejects negative amounts', () => {
    expect(() => calculateQuotation({ productValueInr: -1 }, ctx)).toThrow();
  });
});

describe('currency', () => {
  it('converts INR to JPY with zero decimals', () => {
    // 1 JPY = 0.58 INR → ₹1,000 = 1724 JPY
    expect(convertFromInr(100000, 'JPY', 0.58)).toBe(1724);
  });
  it('requires a configured rate', () => {
    expect(() => convertTotal(1000, 'USD', {})).toThrow(/exchange rate/);
    expect(convertTotal(1000, 'INR', {})).toEqual({ amount: 1000, rate: 1 });
  });
  it('formats money', () => {
    expect(formatMoney({ amount: 123456, currency: 'INR' })).toContain('1,234.56');
  });
});

describe('shipping estimate', () => {
  const carriers: CarrierConfig[] = [
    {
      code: 'TEST',
      name: 'Test Carrier',
      enabled: true,
      serviceLevels: [{ code: 'STD', name: 'Standard' }],
      volumetricDivisor: 5000,
      rateCard: [{ zone: 'ASIA', countries: ['JP'], baseInr: 100000, perKgInr: 50000, estimatedDays: { min: 3, max: 6 } }],
    },
  ];

  it('uses the greater of actual and volumetric weight, rounded to 0.5kg', () => {
    expect(chargeableWeightGrams(1200)).toBe(1500);
    expect(chargeableWeightGrams(500, { lengthCm: 40, widthCm: 30, heightCm: 20 })).toBe(5000);
  });

  it('returns no estimate when no rate card covers the destination', () => {
    expect(estimateInternationalShipping({ weightGrams: 1000, country: 'US' }, carriers)).toEqual([]);
  });

  it('estimates base + per-kg for covered destinations', () => {
    const [e] = estimateInternationalShipping({ weightGrams: 1800, country: 'jp' }, carriers);
    expect(e?.chargeableWeightGrams).toBe(2000);
    expect(e?.amountInr).toBe(100000 + 100000);
  });
});

describe('storage fee', () => {
  it('charges only after the free period', () => {
    const now = new Date('2026-03-01T00:00:00Z');
    expect(storageFeeInr('2026-02-01T00:00:00Z', now, 45, 2000)).toBe(0);
    expect(storageFeeInr('2026-01-01T00:00:00Z', now, 45, 2000)).toBe((59 - 45) * 2000);
  });
  it('charges storage per locker per day, not per item: the oldest item sets the charge', () => {
    const now = new Date('2026-03-01T00:00:00Z');
    // Three items: 59, 40 and 10 days in the locker, 30 free days, ₹75 a day.
    const items = ['2026-01-01T00:00:00Z', '2026-01-20T00:00:00Z', '2026-02-19T00:00:00Z'];
    expect(lockerStorageFeeInr(items, now, 30, 7500)).toBe((59 - 30) * 7500);
    expect(lockerStorageFeeInr(['2026-02-19T00:00:00Z'], now, 30, 7500)).toBe(0);
    expect(lockerStorageFeeInr([], now, 30, 7500)).toBe(0);
  });
});

describe('customerFacingLines', () => {
  it('folds the shipping handling fee into one international shipping line, keeping the total', () => {
    const lines = [
      { code: 'PACKAGING' as const, label: 'Forwarding & consolidation', amount: 49_900 },
      { code: 'HANDLING' as const, label: 'Receiving fee', amount: 5_000 },
      { code: 'INTERNATIONAL_SHIPPING' as const, label: 'International shipping', amount: 587_900 },
      { code: 'HANDLING' as const, label: 'Shipping handling fee', amount: 58_800 },
      { code: 'TAX' as const, label: 'GST', amount: 1_000 },
    ];
    const shown = customerFacingLines(lines);
    expect(shown.map((l) => [l.label, l.amount])).toEqual([
      ['Forwarding & consolidation', 49_900],
      ['Receiving fee', 5_000],
      ['International shipping', 646_700],
      ['GST', 1_000],
    ]);
    expect(shown.reduce((s, l) => s + l.amount, 0)).toBe(lines.reduce((s, l) => s + l.amount, 0));
    expect(lines).toHaveLength(5); // the stored lines are not changed
  });

  it('keeps the estimate flag and leaves lines without international shipping alone', () => {
    const shown = customerFacingLines([
      { code: 'INTERNATIONAL_SHIPPING', label: 'International shipping (estimate)', amount: 300_000, estimated: true },
      { code: 'HANDLING', label: 'Shipping handling fee', amount: 35_000, estimated: true },
    ]);
    expect(shown).toEqual([{ code: 'INTERNATIONAL_SHIPPING', label: 'International shipping (estimate)', amount: 335_000, estimated: true }]);
    const noShipping = [{ code: 'HANDLING' as const, label: 'Shipping handling fee', amount: 35_000 }];
    expect(customerFacingLines(noShipping)).toBe(noShipping);
  });
});
