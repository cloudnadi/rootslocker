import { describe, expect, it } from 'vitest';
import { DEFAULT_GST, computeInvoiceTax, financialYear, formatInvoiceNumber, gstReady, gstTreatmentOf, isValidGstin, rupeesInWords, stateCodeFromName, supplyType, withGstTreatment, type GstSettings, type TaxInputLine } from '../gst';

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
  it('is an export outside India, intra-state in the supplier’s state, inter-state elsewhere', () => {
    expect(supplyType({ country: 'JP' }, '32')).toEqual({ supply: 'EXPORT', placeOfSupply: 'Outside India' });
    expect(supplyType({ country: 'IN', stateCode: '32' }, '32')).toMatchObject({ supply: 'INTRA_STATE', placeOfSupply: '32-Kerala' });
    expect(supplyType({ country: 'IN', stateCode: '27' }, '32')).toMatchObject({ supply: 'INTER_STATE', placeOfSupply: '27-Maharashtra' });
    expect(supplyType({ country: 'IN' }, '32')).toMatchObject({ supply: 'INTER_STATE' });
  });
});

describe('tax split', () => {
  it('zero-rates an export when the settings say so, and the invoice still adds up to what was paid', () => {
    const r = computeInvoiceTax(lines, g, 'EXPORT');
    expect(r.basis).toBe('ZERO_RATED_EXPORT');
    expect(r.totals).toEqual({ taxable: 1_570_000, cgst: 0, sgst: 0, igst: 0, total: 1_570_000 });
  });
  it('takes the GST out of tax-inclusive amounts: IGST for an export that is not zero-rated and for inter-state supplies', () => {
    const r = computeInvoiceTax(lines, { ...g, exportZeroRated: false }, 'EXPORT');
    expect(r.basis).toBe('INCLUSIVE_RATES');
    expect(sum(r)).toBe(1_570_000);
    expect(r.lines[1]).toMatchObject({ taxableValue: 59_322, igst: 10_678, ratePct: 18, sac: '998599' });
    expect(r.lines[2]).toMatchObject({ sac: '996812' });
    expect(r.totals.cgst + r.totals.sgst).toBe(0);
    expect(r.totals.taxable + r.totals.igst).toBe(1_570_000);
  });
  it('splits intra-state tax into equal CGST and SGST (SGST takes the odd paisa)', () => {
    const r = computeInvoiceTax([{ code: 'SERVICE_FEE', description: 'Fee', amount: 11_800 }], g, 'INTRA_STATE');
    expect(r.lines[0]).toMatchObject({ taxableValue: 10_000, cgst: 900, sgst: 900, igst: 0, total: 11_800 });
    const odd = computeInvoiceTax([{ code: 'SERVICE_FEE', description: 'Fee', amount: 10_001 }], g, 'INTRA_STATE').lines[0]!;
    expect(odd.cgst + odd.sgst).toBe(odd.total - odd.taxableValue);
    expect(odd.sgst - odd.cgst).toBeLessThanOrEqual(1);
  });
  it('uses per-line rates and a rate of 0 for nil-rated lines', () => {
    const r = computeInvoiceTax(lines, { ...g, exportZeroRated: false, rateByCode: { PRODUCT: 0, INTERNATIONAL_SHIPPING: 5 } }, 'INTER_STATE');
    expect(r.lines[0]).toMatchObject({ ratePct: 0, igst: 0, taxableValue: 1_000_000 });
    expect(r.lines[2]).toMatchObject({ ratePct: 5, igst: 23_810, taxableValue: 476_190 });
    expect(sum(r)).toBe(1_570_000);
  });
  it('when the quotation charged tax, that tax is the GST: shared across the lines, nothing added twice', () => {
    const quoted: TaxInputLine[] = [...lines, { code: 'TAX', description: 'GST 18%', amount: 282_600 }]; // 18% of 15,700.00
    const r = computeInvoiceTax(quoted, g, 'INTER_STATE');
    expect(r.basis).toBe('QUOTATION_TAX_LINES');
    expect(r.totals.taxable).toBe(1_570_000);
    expect(r.totals.igst).toBe(282_600);
    expect(r.totals.total).toBe(1_852_600);
    // Default switches: no GST on the product price, so the quoted tax sits on the fee and the shipping.
    expect(r.lines[0]).toMatchObject({ ratePct: 0, igst: 0 });
    expect(r.lines[1]!.igst + r.lines[2]!.igst).toBe(282_600);
    // With GST on the product price as well, it is shared across every line.
    const all = computeInvoiceTax(quoted, { ...g, applyTo: { serviceCharges: true, carrierCharges: true, domesticShipping: true, productPrice: true } }, 'INTER_STATE');
    expect(all.lines.every((l) => l.ratePct === 18)).toBe(true);
    // ...even for an export, because the customer was charged that tax
    expect(computeInvoiceTax(quoted, g, 'EXPORT').basis).toBe('QUOTATION_TAX_LINES');
  });
  it('GST switched off for carrier charges: no GST taken out of, or shared onto, the carrier line', () => {
    const noCarrier = { ...g, exportZeroRated: false, applyTo: { serviceCharges: true, carrierCharges: false, domesticShipping: true, productPrice: false } };
    const inclusive = computeInvoiceTax(lines, noCarrier, 'INTER_STATE');
    expect(inclusive.lines[2]).toMatchObject({ ratePct: 0, igst: 0, taxableValue: 500_000 });
    expect(inclusive.lines[1]).toMatchObject({ ratePct: 18, igst: 10_678 });
    expect(sum(inclusive)).toBe(1_570_000);
    const quoted = computeInvoiceTax([...lines, { code: 'TAX', description: 'GST 18%', amount: 12_600 }], noCarrier, 'INTER_STATE');
    expect(quoted.lines.map((l) => l.igst)).toEqual([0, 12_600, 0]);
    expect(quoted.totals.total).toBe(1_570_000 + 12_600);
  });
  it('an old quotation whose tax sits only on lines now switched off still adds up to what was paid', () => {
    const r = computeInvoiceTax([{ code: 'PRODUCT', description: 'Saree', amount: 100_000 }, { code: 'TAX', description: 'GST', amount: 18_000 }], g, 'INTER_STATE');
    expect(r.totals.total).toBe(118_000);
    expect(r.totals.igst).toBe(18_000);
  });
  it('shares quoted tax exactly, even when rounding leaves a paisa over', () => {
    const quoted: TaxInputLine[] = [{ code: 'SERVICE_FEE', description: 'A', amount: 3333 }, { code: 'HANDLING', description: 'B', amount: 3333 }, { code: 'OTHER', description: 'C', amount: 3334 }, { code: 'TAX', description: 'GST', amount: 1801 }];
    const r = computeInvoiceTax(quoted, g, 'INTRA_STATE');
    expect(r.totals.cgst + r.totals.sgst).toBe(1801);
    expect(r.totals.total).toBe(10_000 + 1801);
  });
  it('handles a discount line', () => {
    const r = computeInvoiceTax([...lines, { code: 'DISCOUNT', description: 'Discount', amount: -70_000 }], { ...g, exportZeroRated: false }, 'INTER_STATE');
    expect(sum(r)).toBe(1_500_000);
    expect(r.lines.at(-1)!.taxableValue).toBeLessThan(0);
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
    const tax = computeInvoiceTax(lines, g, 'INTRA_STATE');
    expect(tax.lines[0]).toMatchObject({ description: 'Carrier', ratePct: 0, cgst: 0, sgst: 0 });
    expect(tax.lines[0]!.total).toBe(600_000);
    expect(tax.totals.cgst + tax.totals.sgst).toBe(16_200);
    expect(tax.totals.total).toBe(600_000 + 90_000 + 16_200 - 9_000); // adds up to what was paid
  });
});
