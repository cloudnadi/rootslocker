/**
 * GST compliance scenarios (review of Dec 2026). Each test states the expected tax per line from the company's rule set.
 * Some of these fail against the current code on purpose: they mark the gaps listed in docs/gst-compliance-review.md.
 * Items marked "pending CA" in the rules are tested with the treatment the company proposed; they must stay configurable.
 */
import { describe, expect, it } from 'vitest';
import { DEFAULT_CONFIG } from '../config';
import { priceLocalGift } from '../gifts';
import { DEFAULT_GST, computeInvoiceTax, financialYear, formatInvoiceNumber, type GstSettings, type InvoiceLine, type TaxContext, type TaxInputLine } from '../gst';
import { calculateQuotation, type PricingInput } from '../pricing';

const g: GstSettings = { ...DEFAULT_GST, gstin: '32AAQCR4888L1ZJ', stateCode: '32', lutNumber: 'AD320000000000X' };
const GST_18 = [{ label: 'GST 18%', ratePct: 18 }];

/** The real pipeline: the quotation (with its GST line) as the customer is charged, then the invoice tax. */
function invoiceFor(pricing: PricingInput, ctx: TaxContext) {
  const { lines } = calculateQuotation({ ...pricing, taxes: GST_18 }, { config: { ...DEFAULT_CONFIG, gst: g }, tax: ctx });
  const input: TaxInputLine[] = lines.map((l) => ({ code: l.code, description: l.label, amount: l.amount }));
  return computeInvoiceTax(input, g, ctx);
}

const line = (lines: InvoiceLine[], re: RegExp) => {
  const found = lines.find((l) => re.test(l.description));
  if (!found) throw new Error(`No line matching ${re}: ${lines.map((l) => l.description).join(' | ')}`);
  return found;
};

/** CGST + SGST at 9% each, each exactly half of 18% of the line's taxable value. */
function expectCgstSgst(l: InvoiceLine) {
  const half = Math.round((l.taxableValue * 9) / 100);
  expect(l, l.description).toMatchObject({ taxStatus: 'INTRA_STATE', ratePct: 18, cgst: half, sgst: half, igst: 0 });
}
function expectIgst(l: InvoiceLine) {
  expect(l, l.description).toMatchObject({ taxStatus: 'INTER_STATE', ratePct: 18, cgst: 0, sgst: 0, igst: Math.round((l.taxableValue * 18) / 100) });
}

describe('(b) unregistered customer in Tamil Nadu: storage + domestic courier', () => {
  const ctx: TaxContext = { customer: { country: 'IN', stateCode: '33' } };
  const r = invoiceFor({ storageFeeInr: 20_000, domesticShippingInr: 15_000 }, ctx);

  it('storage is IGST (place of supply = customer state; pending CA, must be configurable)', () => {
    const storage = line(r.lines, /storage/i);
    expectIgst(storage);
    expect(storage.placeOfSupply).toBe('33-Tamil Nadu');
  });

  it('domestic courier is CGST + SGST (goods handed over in Kerala to an unregistered customer)', () => {
    const courier = line(r.lines, /domestic|courier|shipping/i);
    expectCgstSgst(courier);
    expect(courier.placeOfSupply).toBe('32-Kerala');
  });
});

describe('(c) registered customer in Karnataka: domestic courier', () => {
  it('is IGST, place of supply Karnataka', () => {
    const ctx: TaxContext = { customer: { country: 'IN', stateCode: '29', gstin: '29AAPFU0939F1ZV' } };
    const r = invoiceFor({ domesticShippingInr: 15_000 }, ctx);
    const courier = line(r.lines, /domestic|courier|shipping/i);
    expectIgst(courier);
    expect(courier.placeOfSupply).toBe('29-Karnataka');
  });
});

describe('(d) customer in Kerala: every fee at CGST + SGST', () => {
  it('taxes all service lines at 9% + 9%, the product cost stays outside GST', () => {
    const ctx: TaxContext = { customer: { country: 'IN', stateCode: '32' } };
    const r = invoiceFor(
      {
        productValueInr: 500_000,
        applyServiceFee: true,
        applyHandlingFee: true,
        applyPackagingFee: true,
        repack: true,
        fragileProtectionItems: 1,
        giftPreparation: true,
        storageFeeInr: 10_000,
        domesticShippingInr: 8_000,
        internationalShippingInr: 300_000,
        applyShippingHandlingFee: true,
        otherCharges: [{ label: 'Concierge: buy and post a birthday card', amountInr: 20_000 }],
      },
      ctx,
    );
    for (const l of r.lines.filter((x) => x.taxStatus !== 'PURE_AGENT')) expectCgstSgst(l);
    expect(r.series).toBe('D');
    expect(r.lines.filter((l) => l.taxStatus === 'PURE_AGENT')).toHaveLength(1);
  });
});

describe('(f) customer in the UAE orders a hamper delivered to Kochi', () => {
  const ctx: TaxContext = { customer: { country: 'AE' }, goods: true, deliveryTo: { country: 'IN', stateCode: '32' } };
  const input: TaxInputLine[] = priceLocalGift(250_000, 1, { giftLocalDeliveryFeeInr: 15_000 }).lines.map((l) => ({ code: l.code, description: l.label, amount: l.amount }));
  const r = computeInvoiceTax(input, { ...g, sacByKind: { GOODS: '21069099' } }, ctx);

  it('is a domestic invoice (D series), not an export', () => {
    expect(r.series).toBe('D');
    expect(r.lines.some((l) => l.taxStatus === 'EXPORT')).toBe(false);
  });

  it('every line, the delivery charge included, is CGST + SGST with place of supply Kerala', () => {
    for (const l of r.lines) {
      expect(l.taxStatus, l.description).toBe('INTRA_STATE');
      expect(l.cgst, l.description).toBe(l.sgst);
      expect(l.placeOfSupply, l.description).toBe('32-Kerala');
    }
  });

  it('the hamper line carries a goods HSN, never blank and never a service SAC', () => {
    const hamper = line(r.lines, /hamper/i);
    expect(hamper.sac).toMatch(/^\d{4,8}$/);
    expect(hamper.sac.startsWith('99')).toBe(false);
  });

  it('without a configured HSN the hamper line does not fall back to a service SAC', () => {
    const plain = computeInvoiceTax(input, g, ctx);
    expect(line(plain.lines, /hamper/i).sac.startsWith('99')).toBe(false);
  });
});

describe('(g) credit note numbers', () => {
  const cases: [number, string][] = [
    [1, 'RL/26-27/CN/0001'],
    [9_999, 'RL/26-27/CN/9999'],
    [10_000, 'RL/26-27/CN/A000'],
    [10_999, 'RL/26-27/CN/A999'],
    [11_000, 'RL/26-27/CN/B000'],
    [35_999, 'RL/26-27/CN/Z999'],
  ];
  it.each(cases)('credit note %i is %s (at most 16 characters, letters, digits, "-" and "/")', (n, expected) => {
    const num = formatInvoiceNumber('RL', '2026-27', n, 'CN');
    expect(num).toBe(expected);
    expect(num.length).toBeLessThanOrEqual(16);
    expect(num).toMatch(/^[A-Z0-9/-]+$/);
  });
  it('refuses credit note 36000 (the series is used up) rather than print a bad number', () => {
    expect(() => formatInvoiceNumber('RL', '2026-27', 36_000, 'CN')).toThrow();
  });
});

describe('invoice numbers never exceed 16 characters', () => {
  it('refuses domestic or export invoice 100000 instead of printing a 17-character number', () => {
    for (const series of ['D', 'E'] as const) {
      expect(formatInvoiceNumber('RL', '2026-27', 99_999, series)).toBe(`RL/26-27/${series}/99999`);
      let out: string | undefined;
      try { out = formatInvoiceNumber('RL', '2026-27', 100_000, series); } catch { out = undefined; }
      if (out !== undefined) expect(out.length).toBeLessThanOrEqual(16);
    }
  });
});

describe('(h) financial year boundary', () => {
  it('31 March 2027 (IST) is 2026-27, 1 April 2027 (IST) is 2027-28', () => {
    expect(financialYear(new Date('2027-03-31T23:59:00+05:30'))).toBe('2026-27');
    expect(financialYear(new Date('2027-04-01T00:00:00+05:30'))).toBe('2027-28');
    expect(formatInvoiceNumber('RL', financialYear(new Date('2027-03-31T23:59:00+05:30')), 1, 'D')).toBe('RL/26-27/D/00001');
    expect(formatInvoiceNumber('RL', financialYear(new Date('2027-04-01T00:00:00+05:30')), 1, 'D')).toBe('RL/27-28/D/00001');
  });
});

describe('rule 3: concierge tasks for a customer abroad', () => {
  it('an errand or advice task (not performed on goods) is a zero-rated export', () => {
    const ctx: TaxContext = { customer: { country: 'US' } };
    const r = invoiceFor({ otherCharges: [{ label: 'Concierge: advice on buying a saree', amountInr: 50_000 }] }, ctx);
    expect(line(r.lines, /concierge/i)).toMatchObject({ taxStatus: 'EXPORT', cgst: 0, sgst: 0, igst: 0 });
  });
});

describe('rule 4: SAC mapping (proposal, pending CA)', () => {
  it('uses the proposed SAC codes by default', () => {
    const ctx: TaxContext = { customer: { country: 'IN', stateCode: '32' } };
    const r = computeInvoiceTax(
      [
        { code: 'HANDLING', description: 'Receiving fee', amount: 10_000 },
        { code: 'PACKAGING', description: 'Forwarding & consolidation', amount: 10_000 },
        { code: 'PACKAGING', description: 'Repacking', amount: 10_000 },
        { code: 'HANDLING', description: 'Shipping handling fee', amount: 10_000 },
      ],
      g,
      ctx,
    );
    expect(line(r.lines, /receiving/i).sac).toBe('996719');
    expect(line(r.lines, /forwarding/i).sac).toBe('996713');
    expect(line(r.lines, /repacking/i).sac).toBe('998541');
    expect(line(r.lines, /shipping handling/i).sac).toBe('996799');
  });
});

describe('rule 5: pure agent reimbursement', () => {
  it('is excluded from the taxable value and the GST totals', () => {
    const ctx: TaxContext = { customer: { country: 'US' } };
    const r = invoiceFor({ productValueInr: 850_000, applyServiceFee: true }, ctx);
    const fee = line(r.lines, /fee/i);
    expect(r.totals.taxable).toBe(fee.taxableValue);
  });
});

describe('rule 6: discounts lower the taxable value', () => {
  it('a domestic discount reduces the taxable value and the GST on it', () => {
    const ctx: TaxContext = { customer: { country: 'IN', stateCode: '32' } };
    const r = invoiceFor({ storageFeeInr: 100_000, discountInr: 10_000 }, ctx);
    expect(r.totals.taxable).toBe(90_000);
    expect(r.totals.cgst).toBe(8_100);
    expect(r.totals.sgst).toBe(8_100);
  });
});

describe('rule 7: CGST and SGST are each exactly half', () => {
  it('on a line whose 18% tax is an odd number of paise', () => {
    const ctx: TaxContext = { customer: { country: 'IN', stateCode: '32' } };
    const r = invoiceFor({ storageFeeInr: 10_050 }, ctx); // 18% = 1809 paise
    const storage = line(r.lines, /storage/i);
    expect(storage.cgst).toBe(storage.sgst);
    expect(storage.cgst).toBe(Math.round((10_050 * 9) / 100));
  });
});
