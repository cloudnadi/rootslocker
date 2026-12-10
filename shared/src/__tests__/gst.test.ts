import { describe, expect, it } from 'vitest';
import { DEFAULT_GST, PURE_AGENT_LABEL, chargeKindOf, computeInvoiceTax, customerLocation, financialYear, formatInvoiceNumber, gstReady, gstTreatmentOf, isValidGstin, quotationTaxableInr, rupeesInWords, stateCodeFromName, withGstTreatment, type GstSettings, type TaxContext, type TaxInputLine } from '../gst';

const g: GstSettings = { ...DEFAULT_GST, gstin: '32AAAAA0000A1ZB', stateCode: '32', lutNumber: 'LUT-1' };
const lines: TaxInputLine[] = [
  { code: 'PRODUCT', description: 'Saree', amount: 1_000_000 },
  { code: 'SERVICE_FEE', description: 'Personal shopping fee', amount: 70_000 },
  { code: 'INTERNATIONAL_SHIPPING', description: 'International shipping', amount: 500_000 },
];
const sum = (r: ReturnType<typeof computeInvoiceTax>) => r.totals.total;

describe('GSTIN', () => {
  it('checks the format and the check digit', () => {
    expect(isValidGstin('32AAAAA0000A1ZB')).toBe(true);
    expect(isValidGstin('32AAAAA0000A1ZC')).toBe(false); // wrong check digit
    expect(isValidGstin('32AAAAA0000A1Z')).toBe(false);
    expect(isValidGstin('')).toBe(false);
    expect(isValidGstin('27AAPFU0939F1ZV')).toBe(true); // a well-known sample GSTIN
  });
  it('invoices need a valid GSTIN whose first digits match the state code', () => {
    expect(gstReady(g)).toBe(true);
    expect(gstReady({ gstin: '', stateCode: '32' })).toBe(false);
    expect(gstReady({ gstin: g.gstin, stateCode: '' })).toBe(false);
    expect(gstReady({ gstin: g.gstin, stateCode: '27' })).toBe(false);
    expect(gstReady(DEFAULT_GST)).toBe(false);
  });
});

describe('numbering and dates', () => {
  it('uses the Indian financial year (April to March, in IST)', () => {
    expect(financialYear(new Date('2026-04-01T00:00:00+05:30'))).toBe('2026-27');
    expect(financialYear(new Date('2026-03-31T23:59:00+05:30'))).toBe('2025-26');
    expect(financialYear(new Date('2026-11-08T10:00:00Z'))).toBe('2026-27');
    expect(financialYear(new Date('2027-03-31T20:00:00Z'))).toBe('2027-28'); // already 1 April in India
  });
  it('formats a GST-compliant number: 16 characters at most, only letters, digits, / and -', () => {
    const n = formatInvoiceNumber('RL', '2026-27', 42);
    expect(n).toBe('RL/26-27/000042');
    expect(n.length).toBeLessThanOrEqual(16);
    expect(n).toMatch(/^[A-Z0-9/-]+$/);
    expect(formatInvoiceNumber('RLG', '2026-27', 123456).length).toBe(16);
  });
});

describe('state codes and place of supply', () => {
  it('finds the GST code for a state name', () => {
    expect(stateCodeFromName('Kerala')).toBe('32');
    expect(stateCodeFromName('  tamil  nadu ')).toBe('33');
    expect(stateCodeFromName('Orissa')).toBe('21');
    expect(stateCodeFromName('27')).toBe('27');
    expect(stateCodeFromName('Narnia')).toBeUndefined();
    expect(stateCodeFromName('')).toBeUndefined();
  });
});

const JP: TaxContext = { customer: { country: 'JP' } };
const KL: TaxContext = { customer: { country: 'IN', stateCode: '32' } };
const MH: TaxContext = { customer: { country: 'IN', stateCode: '27' } };
const status = (r: ReturnType<typeof computeInvoiceTax>) => r.lines.map((l) => l.taxStatus);

describe('place of supply per line (tax adviser, Dec 2026)', () => {
  it('works out what each line is from its type and wording', () => {
    expect(chargeKindOf({ code: 'PACKAGING', description: 'Forwarding & consolidation' })).toBe('FORWARDING');
    expect(chargeKindOf({ code: 'PACKAGING', description: 'Repacking' })).toBe('REPACKING');
    expect(chargeKindOf({ code: 'PACKAGING', description: 'Extra protection for fragile items (2 × 150)' })).toBe('FRAGILE_PROTECTION');
    expect(chargeKindOf({ code: 'PACKAGING', description: 'Gift preparation' })).toBe('GIFT_PREPARATION');
    expect(chargeKindOf({ code: 'HANDLING', description: 'Shipping handling fee' })).toBe('SHIPPING_HANDLING');
    expect(chargeKindOf({ code: 'HANDLING', description: 'Receiving fee' })).toBe('RECEIVING');
    expect(chargeKindOf({ code: 'PRODUCT', description: 'Saree' })).toBe('PURE_AGENT');
    expect(chargeKindOf({ code: 'PRODUCT', description: 'Hamper' }, true)).toBe('GOODS');
  });

  it('customer abroad: hub services in Kerala are taxed, fees and the carrier are zero-rated exports, the product is a pure agent reimbursement', () => {
    const r = computeInvoiceTax(
      [
        { code: 'PRODUCT', description: 'Saree', amount: 1_000_000 },
        { code: 'SERVICE_FEE', description: 'Personal shopping fee', amount: 70_000 },
        { code: 'PACKAGING', description: 'Forwarding & consolidation', amount: 49_900 },
        { code: 'PACKAGING', description: 'Repacking', amount: 11_800 },
        { code: 'STORAGE', description: 'Extended storage', amount: 23_600 },
        { code: 'INTERNATIONAL_SHIPPING', description: 'International shipping', amount: 500_000 },
        { code: 'HANDLING', description: 'Shipping handling fee', amount: 50_000 },
      ],
      g,
      JP,
    );
    expect(status(r)).toEqual(['PURE_AGENT', 'EXPORT', 'EXPORT', 'INTRA_STATE', 'INTRA_STATE', 'EXPORT', 'EXPORT']);
    expect(r.lines[0]).toMatchObject({ description: `${PURE_AGENT_LABEL}: Saree`, sac: '', ratePct: 0, total: 1_000_000, placeOfSupply: '' });
    expect(r.lines[1]).toMatchObject({ sac: '998599', igst: 0, placeOfSupply: '96-Other Countries (Japan)' });
    expect(computeInvoiceTax([{ code: 'PRODUCT', description: 'Product price (incl. GST, as expected)', amount: 100 }], g, JP).lines[0]!.description).toBe(PURE_AGENT_LABEL);
    expect(r.lines[2]!.sac).toBe('996713');
    expect(r.lines[3]).toMatchObject({ sac: '998541', taxableValue: 10_000, cgst: 900, sgst: 900, placeOfSupply: '32-Kerala' });
    expect(r.lines[4]).toMatchObject({ sac: '996729', taxableValue: 20_000, cgst: 1_800, sgst: 1_800 });
    expect(r.lines[5]!.sac).toBe('996812');
    expect(r.supply).toBe('MIXED');
    expect(r.placeOfSupply).toBe('See each line');
    expect(r.series).toBe('E');
    expect(r.totals.total).toBe(1_000_000 + 70_000 + 49_900 + 11_800 + 23_600 + 500_000 + 50_000);
  });

  it('customer in Kerala: everything CGST + SGST, domestic series', () => {
    const r = computeInvoiceTax([{ code: 'SERVICE_FEE', description: 'Fee', amount: 11_800 }, { code: 'INTERNATIONAL_SHIPPING', description: 'Ship', amount: 118_000 }], g, KL);
    expect(status(r)).toEqual(['INTRA_STATE', 'INTRA_STATE']);
    expect(r.lines[0]).toMatchObject({ taxableValue: 10_000, cgst: 900, sgst: 900, igst: 0, total: 11_800 });
    expect(r).toMatchObject({ supply: 'INTRA_STATE', placeOfSupply: '32-Kerala', series: 'D' });
  });

  it('customer in another state: fees and storage IGST (proposal, pending CA), the carrier Kerala (unregistered) or IGST (registered there)', () => {
    const input: TaxInputLine[] = [
      { code: 'PACKAGING', description: 'Forwarding & consolidation', amount: 11_800 },
      { code: 'STORAGE', description: 'Storage', amount: 11_800 },
      { code: 'INTERNATIONAL_SHIPPING', description: 'Ship', amount: 11_800 },
    ];
    const r = computeInvoiceTax(input, g, MH);
    expect(status(r)).toEqual(['INTER_STATE', 'INTER_STATE', 'INTRA_STATE']);
    // The pending treatment lives in the GST settings: storage back to Kerala without a code change.
    expect(status(computeInvoiceTax(input, { ...g, placeRules: { india: { STORAGE: 'SUPPLIER' } } }, MH))).toEqual(['INTER_STATE', 'INTRA_STATE', 'INTRA_STATE']);
    expect(r.lines[0]).toMatchObject({ igst: 1_800, placeOfSupply: '27-Maharashtra' });
    expect(r.series).toBe('D');
    const registered = computeInvoiceTax(input, g, { customer: { ...MH.customer, gstin: '27AAPFU0939F1ZV' } });
    expect(registered.lines[2]).toMatchObject({ taxStatus: 'INTER_STATE', igst: 1_800 });
  });

  it('goods we sell follow the delivery address: export of goods, CGST + SGST in Kerala, IGST elsewhere', () => {
    const hamper: TaxInputLine[] = [{ code: 'PRODUCT', description: 'Onam hamper', amount: 11_800 }];
    const on = { ...g, applyTo: { ...g.applyTo!, productPrice: true }, sacByKind: { GOODS: '2106' } };
    expect(computeInvoiceTax(hamper, on, { ...JP, goods: true }).lines[0]).toMatchObject({ taxStatus: 'EXPORT', sac: '2106', total: 11_800 });
    expect(computeInvoiceTax(hamper, on, { ...JP, goods: true, deliveryTo: { country: 'IN', stateCode: '32' } }).lines[0]).toMatchObject({ taxStatus: 'INTRA_STATE', cgst: 900 });
    expect(computeInvoiceTax(hamper, on, { ...KL, goods: true, deliveryTo: { country: 'IN', stateCode: '33' } }).lines[0]).toMatchObject({ taxStatus: 'INTER_STATE', igst: 1_800 });
  });

  it('an export that is not zero-rated pays IGST', () => {
    const r = computeInvoiceTax([{ code: 'SERVICE_FEE', description: 'Fee', amount: 11_800 }], { ...g, exportZeroRated: false }, JP);
    expect(r.lines[0]).toMatchObject({ taxStatus: 'INTER_STATE', igst: 1_800 });
  });

  it('the quotation tax uses the same rules', () => {
    const q = [
      { code: 'SERVICE_FEE' as const, label: 'Personal shopping fee', amount: 70_000 },
      { code: 'PACKAGING' as const, label: 'Repacking', amount: 10_000 },
      { code: 'PRODUCT' as const, label: 'Saree', amount: 1_000_000 },
    ];
    expect(quotationTaxableInr(q, g, JP)).toBe(10_000);
    expect(quotationTaxableInr(q, g, KL)).toBe(80_000);
    expect(quotationTaxableInr(q, g)).toBe(80_000); // no customer: the switches only
  });

  it('numbers domestic and export invoices in their own series, within 16 characters', () => {
    expect(formatInvoiceNumber('RL', '2026-27', 1, 'D')).toBe('RL/26-27/D/00001');
    expect(formatInvoiceNumber('RL', '2026-27', 1, 'E')).toBe('RL/26-27/E/00001');
    expect(formatInvoiceNumber('RL', '2026-27', 1, 'CN')).toBe('RL/26-27/CN/0001');
    expect(formatInvoiceNumber('RL', '2026-27', 9999, 'CN')).toBe('RL/26-27/CN/9999');
    expect(formatInvoiceNumber('RL', '2026-27', 10000, 'CN')).toBe('RL/26-27/CN/A000');
    expect(formatInvoiceNumber('RL', '2026-27', 10999, 'CN')).toBe('RL/26-27/CN/A999');
    expect(formatInvoiceNumber('RL', '2026-27', 11000, 'CN')).toBe('RL/26-27/CN/B000');
    expect(formatInvoiceNumber('RL', '2026-27', 10000, 'CN').length).toBe(16);
    expect(() => formatInvoiceNumber('RL', '2026-27', 10000 + 26 * 1000, 'CN')).toThrow();
    expect(formatInvoiceNumber('RLG', '2026-27', 1, 'E').length).toBe(16);
  });

  it('finds the customer’s location from the address on record', () => {
    expect(customerLocation('in', 'Kerala')).toEqual({ country: 'IN', stateCode: '32' });
    expect(customerLocation('JP', 'Tokyo')).toEqual({ country: 'JP' });
  });
});

describe('tax split', () => {
  it('splits intra-state tax into exactly equal CGST and SGST', () => {
    const odd = computeInvoiceTax([{ code: 'SERVICE_FEE', description: 'Fee', amount: 10_001 }], g, KL).lines[0]!;
    expect(odd.cgst + odd.sgst).toBe(odd.total - odd.taxableValue);
    expect(odd.sgst).toBe(odd.cgst);
  });
  it('uses per-line rates and a rate of 0 for nil-rated lines', () => {
    const r = computeInvoiceTax([{ code: 'INTERNATIONAL_SHIPPING', description: 'Ship', amount: 500_000 }, { code: 'SERVICE_FEE', description: 'Fee', amount: 70_000 }], { ...g, rateByCode: { INTERNATIONAL_SHIPPING: 5, SERVICE_FEE: 0 } }, MH);
    expect(r.lines[0]).toMatchObject({ ratePct: 5, taxableValue: 476_190 });
    expect(r.lines[1]).toMatchObject({ ratePct: 0, igst: 0, taxableValue: 70_000 });
  });
  it('when the quotation charged tax, that tax is the GST: shared across the taxed lines, nothing added twice', () => {
    const quoted: TaxInputLine[] = [...lines, { code: 'TAX', description: 'GST 18%', amount: 102_600 }]; // 18% of fee + shipping
    const r = computeInvoiceTax(quoted, g, MH);
    expect(r.basis).toBe('QUOTATION_TAX_LINES');
    expect(r.lines[0]).toMatchObject({ taxStatus: 'PURE_AGENT', ratePct: 0 });
    expect(r.lines[1]).toMatchObject({ taxStatus: 'INTER_STATE', igst: 12_600, ratePct: 18 });
    expect(r.lines[2]).toMatchObject({ taxStatus: 'INTRA_STATE', cgst: 45_000, sgst: 45_000 });
    expect(r.totals.total).toBe(1_570_000 + 102_600);
  });
  it('an old quotation that charged tax on what is now an export still adds up to what was paid (shown as IGST)', () => {
    const r = computeInvoiceTax([...lines, { code: 'TAX', description: 'GST 18%', amount: 102_600 }], g, JP);
    expect(r.totals.igst).toBe(102_600);
    expect(r.lines[0]!.igst).toBe(0); // never on the pure agent line
    expect(r.totals.total).toBe(1_570_000 + 102_600);
  });
  it('shares quoted tax exactly, even when rounding leaves a paisa over', () => {
    const quoted: TaxInputLine[] = [{ code: 'SERVICE_FEE', description: 'A', amount: 3333 }, { code: 'HANDLING', description: 'B', amount: 3333 }, { code: 'OTHER', description: 'C', amount: 3334 }, { code: 'TAX', description: 'GST', amount: 1801 }];
    const r = computeInvoiceTax(quoted, g, KL);
    expect(r.totals.cgst + r.totals.sgst).toBe(1801);
    expect(r.totals.total).toBe(10_000 + 1801);
  });
  it('deducts a discount from the line it applies to, and charges GST on the value after it', () => {
    const r = computeInvoiceTax([{ code: 'SERVICE_FEE', description: 'Fee', amount: 10_000 }, { code: 'TAX', description: 'GST', amount: 1_440 }, { code: 'DISCOUNT', description: 'Offer', amount: -2_000 }], g, KL);
    expect(r.lines).toHaveLength(1);
    expect(r.lines[0]).toMatchObject({ taxableValue: 8_000, discount: 2_000, discountLabel: 'Offer', cgst: 720, sgst: 720, ratePct: 18 });
    expect(r.totals).toMatchObject({ taxable: 8_000, total: 9_440 });
  });
  it('an older order whose tax was charged before the discount still adds up to what was paid', () => {
    const r = computeInvoiceTax([{ code: 'SERVICE_FEE', description: 'Fee', amount: 10_000 }, { code: 'TAX', description: 'GST', amount: 1_800 }, { code: 'DISCOUNT', description: 'Offer', amount: -2_000 }], g, KL);
    expect(r.lines[0]).toMatchObject({ taxableValue: 8_000, discount: 2_000, cgst: 900, sgst: 900 });
    expect(r.totals.total).toBe(9_800);
  });
  it('keeps RootsLocker Credit as its own line, outside the taxable value', () => {
    const r = computeInvoiceTax([{ code: 'SERVICE_FEE', description: 'Fee', amount: 10_000 }, { code: 'TAX', description: 'GST', amount: 1_800 }, { code: 'DISCOUNT', description: 'RootsLocker Credit', amount: -500, apportion: false }], g, KL);
    expect(r.lines[1]).toMatchObject({ description: 'RootsLocker Credit', taxStatus: 'NOT_TAXED', taxableValue: -500 });
    expect(r.totals).toMatchObject({ taxable: 10_000, cgst: 900, total: 11_300 });
  });
  it('GST switched off for carrier charges: none on the carrier line for a customer in India', () => {
    const noCarrier = { ...g, applyTo: { serviceCharges: true, carrierCharges: false, domesticShipping: true, productPrice: false } };
    const r = computeInvoiceTax([...lines, { code: 'TAX', description: 'GST 18%', amount: 12_600 }], noCarrier, MH);
    expect(r.lines.map((l) => l.igst + l.cgst + l.sgst)).toEqual([0, 12_600, 0]);
    expect(r.lines[2]!.taxStatus).toBe('NOT_TAXED');
  });
});

describe('amount in words', () => {
  it.each([
    [0, 'Indian Rupees Zero Only'],
    [100, 'Indian Rupees One Only'],
    [125_000, 'Indian Rupees One Thousand Two Hundred and Fifty Only'],
    [1_570_050, 'Indian Rupees Fifteen Thousand Seven Hundred and Fifty Paise Only'],
    [10_000_000, 'Indian Rupees One Lakh Only'],
    [123_456_789, 'Indian Rupees Twelve Lakh Thirty Four Thousand Five Hundred and Sixty Seven and Eighty Nine Paise Only'],
    [1_000_000_000, 'Indian Rupees One Crore Only'],
    [101, 'Indian Rupees One and One Paise Only'],
    [-50_000, 'Minus Indian Rupees Five Hundred Only'],
  ])('%i paise', (paise, words) => expect(rupeesInWords(paise)).toBe(words));
});

describe('GST treatment (Services only / Total cost)', () => {
  const base = { serviceCharges: true, carrierCharges: true, domesticShipping: true, productPrice: false };

  it('sets the service, carrier and domestic switches and keeps the product-price switch', () => {
    expect(withGstTreatment(base, 'SERVICES_ONLY')).toEqual({ serviceCharges: true, carrierCharges: false, domesticShipping: false, productPrice: false });
    expect(withGstTreatment({ ...base, carrierCharges: false, productPrice: true }, 'TOTAL_COST')).toEqual({ serviceCharges: true, carrierCharges: true, domesticShipping: true, productPrice: true });
  });

  it('names the treatment the switches match, else CUSTOM (the product price does not matter)', () => {
    expect(gstTreatmentOf(base)).toBe('TOTAL_COST'); // the defaults
    expect(gstTreatmentOf({ ...base, productPrice: true })).toBe('TOTAL_COST');
    expect(gstTreatmentOf(withGstTreatment(base, 'SERVICES_ONLY'))).toBe('SERVICES_ONLY');
    expect(gstTreatmentOf({ ...base, domesticShipping: false })).toBe('CUSTOM');
  });

  it('Services only: the carrier line carries no GST on the invoice; the quoted tax sits on the fees and the discount', () => {
    const g = { ...DEFAULT_GST, gstin: '32AAAAA0000A1ZB', stateCode: '32', exportZeroRated: false, applyTo: withGstTreatment(base, 'SERVICES_ONLY') };
    const lines = [
      { code: 'INTERNATIONAL_SHIPPING' as const, description: 'Carrier', amount: 600_000 },
      { code: 'HANDLING' as const, description: 'Handling', amount: 90_000 },
      { code: 'TAX' as const, description: 'GST 18%', amount: 16_200 },
      { code: 'DISCOUNT' as const, description: 'Offer WELCOMEHOME', amount: -9_000 },
    ];
    const tax = computeInvoiceTax(lines, g, { customer: { country: 'IN', stateCode: '32' } });
    expect(tax.lines[0]).toMatchObject({ description: 'Carrier', ratePct: 0, cgst: 0, sgst: 0 });
    expect(tax.lines[0]!.total).toBe(600_000);
    expect(tax.totals.cgst + tax.totals.sgst).toBe(16_200);
    expect(tax.totals.total).toBe(600_000 + 90_000 + 16_200 - 9_000); // adds up to what was paid
  });
});
