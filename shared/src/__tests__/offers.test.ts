import { describe, expect, it } from 'vitest';
import {
  DEFAULT_OFFER_LINE_CODES,
  EMPTY_OFFER_USAGE,
  chooseOffer,
  describeOfferBenefit,
  eligibleChargesInr,
  evaluateOffer,
  normalizeOfferCode,
  offerRejectionMessage,
  type Offer,
  type OfferCheckContext,
} from '../benefits';

const offer = (o: Partial<Offer> = {}): Offer => ({
  id: 'o1',
  name: 'Welcome',
  code: 'WELCOMEHOME',
  automatic: false,
  status: 'ACTIVE',
  benefit: { type: 'PERCENT', percent: 10 },
  eligibleLineCodes: [...DEFAULT_OFFER_LINE_CODES],
  orderTypes: [],
  destinations: [],
  perCustomerLimit: 1,
  firstOrderOnly: false,
  usage: { ...EMPTY_OFFER_USAGE },
  createdBy: 'admin',
  createdAt: '2026-11-01T00:00:00.000Z',
  updatedAt: '2026-11-01T00:00:00.000Z',
  version: 1,
  ...o,
});

// The shipment example from the proposal: ₹6,000 carrier + ₹1,700 of RootsLocker fees.
const shipmentLines: OfferCheckContext['lines'] = [
  { code: 'INTERNATIONAL_SHIPPING', amount: 600_000 },
  { code: 'HANDLING', amount: 90_000 },
  { code: 'PACKAGING', amount: 30_000 },
  { code: 'PACKAGING', amount: 50_000 },
];

const ctx = (o: Partial<OfferCheckContext> = {}): OfferCheckContext => ({
  lines: shipmentLines,
  orderType: 'INTERNATIONAL_SHIPPING',
  destination: 'JP',
  now: new Date('2026-12-01T00:00:00.000Z'),
  isFirstOrder: true,
  customerUses: 0,
  ...o,
});

describe('eligibleChargesInr', () => {
  it('counts only the chosen charges, never carrier, tax or discount lines', () => {
    expect(eligibleChargesInr(shipmentLines, DEFAULT_OFFER_LINE_CODES)).toBe(170_000);
    expect(eligibleChargesInr([...shipmentLines, { code: 'TAX', amount: 10_000 }], DEFAULT_OFFER_LINE_CODES)).toBe(170_000);
    expect(eligibleChargesInr(shipmentLines, ['INTERNATIONAL_SHIPPING'])).toBe(600_000);
  });

  it('applies a staff discount first, in proportion to the charges', () => {
    // ₹770 staff discount on ₹7,700 of charges = 10% off everything → ₹1,530 of fees left.
    expect(eligibleChargesInr([...shipmentLines, { code: 'DISCOUNT', amount: -77_000 }], DEFAULT_OFFER_LINE_CODES)).toBe(153_000);
  });
});

describe('evaluateOffer', () => {
  it('gives 10% of the fees in the proposal example (₹170)', () => {
    expect(evaluateOffer(offer(), ctx())).toEqual({ ok: true, discountInr: 17_000, eligibleInr: 170_000 });
  });

  it('caps a percentage at its maximum and a fixed amount at the eligible charges', () => {
    expect(evaluateOffer(offer({ benefit: { type: 'PERCENT', percent: 50, maxDiscountInr: 50_000 } }), ctx())).toMatchObject({ discountInr: 50_000 });
    expect(evaluateOffer(offer({ benefit: { type: 'FIXED', amountInr: 500_000 } }), ctx())).toMatchObject({ discountInr: 170_000 });
  });

  it('can make one kind of charge free (100% off international shipping)', () => {
    expect(evaluateOffer(offer({ benefit: { type: 'PERCENT', percent: 100 }, eligibleLineCodes: ['INTERNATIONAL_SHIPPING'] }), ctx())).toMatchObject({ discountInr: 600_000 });
  });

  it.each([
    ['NOT_ACTIVE', offer({ status: 'PAUSED' }), ctx()],
    ['NOT_STARTED', offer({ startsAt: '2026-12-02T00:00:00.000Z' }), ctx()],
    ['ENDED', offer({ endsAt: '2026-11-30T23:59:59.000Z' }), ctx()],
    ['ORDER_TYPE', offer({ orderTypes: ['STORE_ORDER'] }), ctx()],
    ['DESTINATION', offer({ destinations: ['US', 'GB'] }), ctx()],
    ['FIRST_ORDER', offer({ firstOrderOnly: true }), ctx({ isFirstOrder: false })],
    ['MIN_ORDER', offer({ minOrderInr: 1_000_000 }), ctx()],
    ['NOT_ELIGIBLE', offer(), ctx({ lines: [{ code: 'PRODUCT', amount: 500_000 }], orderType: 'STORE_ORDER' })],
    ['CUSTOMER_LIMIT', offer({ perCustomerLimit: 1 }), ctx({ customerUses: 1 })],
    ['TOTAL_LIMIT', offer({ totalLimit: 2, usage: { ...EMPTY_OFFER_USAGE, reserved: 1, redeemed: 1 } }), ctx()],
    ['BUDGET', offer({ budgetInr: 100_000, usage: { ...EMPTY_OFFER_USAGE, redeemedDiscountInr: 90_000 } }), ctx()],
  ] as const)('rejects with %s', (reason, o, c) => {
    expect(evaluateOffer(o, c)).toEqual({ ok: false, reason });
  });

  it('accepts the destination in any case and an order exactly at the minimum', () => {
    expect(evaluateOffer(offer({ destinations: ['JP'], minOrderInr: 770_000 }), ctx({ destination: 'jp' })).ok).toBe(true);
  });
});

describe('chooseOffer', () => {
  const code = { offer: offer({ id: 'code' }), evaluation: { ok: true as const, discountInr: 17_000, eligibleInr: 170_000 } };
  const auto = { offer: offer({ id: 'auto', automatic: true }), evaluation: { ok: true as const, discountInr: 20_000, eligibleInr: 170_000 } };
  const tie = { offer: offer({ id: 'tie', automatic: true }), evaluation: { ok: true as const, discountInr: 17_000, eligibleInr: 170_000 } };
  const bad = { offer: offer({ id: 'bad' }), evaluation: { ok: false as const, reason: 'ENDED' as const } };

  it('gives the customer the larger discount', () => expect(chooseOffer(code, [auto])?.offer.id).toBe('auto'));
  it('prefers the code on a tie', () => expect(chooseOffer(code, [tie])?.offer.id).toBe('code'));
  it('falls back to an automatic offer when the code does not apply', () => expect(chooseOffer(bad, [tie])?.offer.id).toBe('tie'));
  it('returns nothing when nothing applies', () => expect(chooseOffer(bad, [])).toBeUndefined());
});

describe('helpers', () => {
  it('normalizes codes', () => expect(normalizeOfferCode('  welcome home ')).toBe('WELCOMEHOME'));
  it('describes benefits', () => {
    expect(describeOfferBenefit({ type: 'PERCENT', percent: 10, maxDiscountInr: 50_000 })).toBe('10% off (up to ₹500)');
    expect(describeOfferBenefit({ type: 'FIXED', amountInr: 50_000 })).toBe('₹500 off');
  });
  it('explains a minimum order in rupees', () => expect(offerRejectionMessage('MIN_ORDER', { minOrderInr: 500_000 })).toContain('₹5,000'));
});
