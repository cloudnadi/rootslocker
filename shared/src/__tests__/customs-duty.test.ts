import { describe, expect, it } from 'vitest';
import { DEFAULT_CUSTOMS_DUTY, DEFAULT_DUTY_RULES, SUPPORTED_DESTINATION_CODES, dutyCategoryFor, estimateCustomsDuty, type DutyRule } from '..';

const rules = DEFAULT_CUSTOMS_DUTY;
const rupees = (n: number) => n * 100;

describe('customs duty estimates', () => {
  it('has one row for every supported destination', () => {
    for (const code of SUPPORTED_DESTINATION_CODES) expect(DEFAULT_DUTY_RULES.some((r) => r.country === code), code).toBe(true);
    expect(new Set(DEFAULT_DUTY_RULES.map((r) => r.country)).size).toBe(DEFAULT_DUTY_RULES.length);
  });

  it('maps Ship Check categories to duty categories', () => {
    expect(dutyCategoryFor('dairy_ghee')).toBe('ghee');
    expect(dutyCategoryFor('perfume_attar')).toBe('cosmetics');
    expect(dutyCategoryFor('unknown')).toBe('other');
    expect(dutyCategoryFor(undefined)).toBe('other');
  });

  it('UK: no duty within £135 but 20% VAT on goods plus shipping, food zero-rated', () => {
    // ₹12,000 of clothing at ₹120/£ = £100; ₹2,400 shipping = £20 → VAT 20% of £120 = £24.
    const r = estimateCustomsDuty({ country: 'GB', contents: [{ category: 'clothing', valueInr: rupees(12000) }], shippingInr: rupees(2400) }, rules, { GBP: 120 });
    expect(r.status).toBe('ESTIMATED');
    expect(r.lines).toEqual([{ kind: 'TAX', label: 'Import VAT/GST (20%)', amountLocal: 24, amountInr: rupees(2880) }]);
    expect(r.reasons[0]).toMatch(/GBP 135 duty-free/);
    const food = estimateCustomsDuty({ country: 'GB', contents: [{ category: 'spices_tea', valueInr: rupees(6000) }] }, rules, { GBP: 120 });
    expect(food.status).toBe('NONE_DUE');
  });

  it('UK: personal gifts within £39 pay nothing', () => {
    const r = estimateCustomsDuty({ country: 'GB', contents: [{ category: 'clothing', valueInr: rupees(4200) }], gift: true }, rules, { GBP: 120 });
    expect(r).toMatchObject({ status: 'NONE_DUE', totalInr: 0 });
    expect(r.reasons[0]).toMatch(/gift allowance/);
  });

  it('UK above £135: duty by category, then VAT on value plus duty', () => {
    // £200 clothing: duty 12% = £24; VAT 20% of £224 = £44.80.
    const r = estimateCustomsDuty({ country: 'GB', contents: [{ category: 'clothing', valueInr: rupees(24000) }] }, rules, { GBP: 120 });
    expect(r.lines.map((l) => l.amountLocal)).toEqual([24, 44.8]);
    expect(r.totalLocal).toBe(68.8);
    expect(r.totalInr).toBe(rupees(68.8 * 120));
  });

  it('EU: €3 per item line within €150, and VAT at the country rate', () => {
    // Germany: €50 clothing + €50 spices (₹105/€), no shipping → €6 duty; VAT 19% on €53 + 7% on €53.
    const r = estimateCustomsDuty({ country: 'DE', contents: [{ category: 'clothing', valueInr: rupees(5250) }, { category: 'spices_tea', valueInr: rupees(5250) }] }, rules, { EUR: 105 });
    expect(r.lines[0]).toMatchObject({ kind: 'DUTY', amountLocal: 6 });
    expect(r.lines[0]!.label).toMatch(/× 2 item lines/);
    expect(r.lines[1]).toMatchObject({ kind: 'TAX', amountLocal: 13.78 });
  });

  it('US: no duty-free limit, the extra duty on products of India is added to each rate', () => {
    // $100 of clothing (₹90/$): 16% + 10% = $26. No sales tax at the border.
    const r = estimateCustomsDuty({ country: 'US', contents: [{ category: 'clothing', valueInr: rupees(9000) }], shippingInr: rupees(3000) }, rules, { USD: 90 });
    expect(r.lines).toEqual([{ kind: 'DUTY', label: 'Customs duty (26%)', amountLocal: 26, amountInr: rupees(2340) }]);
    expect(r.confidence).toBe('LOW');
  });

  it('Japan: taxed on 60% of the price, free up to ¥10,000 of that', () => {
    // ₹9,000 at ₹0.6/¥ = ¥15,000; 60% = ¥9,000 → free.
    expect(estimateCustomsDuty({ country: 'JP', contents: [{ category: 'clothing', valueInr: rupees(9000) }] }, rules, { JPY: 0.6 }).status).toBe('NONE_DUE');
    // ¥50,000 → ¥30,000 taxable: duty 10% = ¥3,000; tax 10% of ¥33,000 = ¥3,300.
    const r = estimateCustomsDuty({ country: 'JP', contents: [{ category: 'clothing', valueInr: rupees(30000) }] }, rules, { JPY: 0.6 });
    expect(r.lines.map((l) => l.amountLocal)).toEqual([3000, 3300]);
  });

  it('uses the rule’s own rate for a currency with no configured exchange rate, and waives tiny amounts', () => {
    // Switzerland: CHF 40 of cosmetics (₹112/CHF) → VAT 8.1% = CHF 3.24, under CHF 5: nothing collected.
    const r = estimateCustomsDuty({ country: 'CH', contents: [{ category: 'cosmetics', valueInr: rupees(4480) }] }, rules);
    expect(r).toMatchObject({ status: 'NONE_DUE', inrPerUnit: 112, totalInr: 0 });
  });

  it('reports included duties, missing values and destinations without rules', () => {
    const c = [{ category: 'other' as const, valueInr: rupees(50000) }];
    expect(estimateCustomsDuty({ country: 'GB', contents: c, dutiesIncluded: true }, rules).status).toBe('INCLUDED');
    expect(estimateCustomsDuty({ country: 'GB', contents: [] }, rules).status).toBe('NO_VALUE');
    expect(estimateCustomsDuty({ country: 'ZZ', contents: c }, rules).status).toBe('NO_RULE');
  });

  it('adds the clearance fee only when something is due', () => {
    const rule: DutyRule = { ...DEFAULT_DUTY_RULES.find((r) => r.country === 'AU')!, clearanceFee: 50 };
    const s = { rules: [rule] };
    expect(estimateCustomsDuty({ country: 'AU', contents: [{ category: 'other', valueInr: rupees(5900) }] }, s, { AUD: 59 }).lines).toEqual([]);
    const above = estimateCustomsDuty({ country: 'AU', contents: [{ category: 'other', valueInr: rupees(118000) }] }, s, { AUD: 59 });
    expect(above.lines.map((l) => l.kind)).toEqual(['DUTY', 'TAX', 'FEE']);
  });
});
