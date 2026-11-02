import { describe, expect, it } from 'vitest';
import { OCCASIONS } from '@rootslocker/shared';
import { t } from '@/i18n';
import { buildHamperRequestMessage, earliestDeliveryDate, validateHamperRequest, type HamperRequest } from '@/lib/hamper-request';

const today = new Date(2026, 10, 2); // 2 Nov 2026
const valid: HamperRequest = { name: 'Anita Rao', email: 'anita@example.com', occasion: 'DIWALI', budget: '5000', currency: 'INR', recipientCountry: 'GB', deliveryDate: '2026-11-20', message: 'No nuts please.' };

describe('custom hamper request', () => {
  it('computes the earliest delivery date from the lead time', () => {
    expect(earliestDeliveryDate(3, today)).toBe('2026-11-05');
    expect(earliestDeliveryDate(0, today)).toBe('2026-11-02');
    expect(earliestDeliveryDate(30, today)).toBe('2026-12-02');
  });

  it('accepts a complete request', () => {
    expect(validateHamperRequest(valid, 3, today)).toEqual({});
  });

  it('requires every field except the message', () => {
    const errs = validateHamperRequest({ ...valid, name: '', email: '', occasion: '', budget: '', recipientCountry: '', deliveryDate: '', message: '' }, 3, today);
    expect(Object.keys(errs).sort()).toEqual(['budget', 'deliveryDate', 'email', 'name', 'occasion', 'recipientCountry']);
  });

  it('rejects bad e-mail, non-positive budget, unknown occasion and too-early dates', () => {
    expect(validateHamperRequest({ ...valid, email: 'nope' }, 3, today).email).toBe('invalid');
    expect(validateHamperRequest({ ...valid, budget: '0' }, 3, today).budget).toBe('invalid');
    expect(validateHamperRequest({ ...valid, budget: 'abc' }, 3, today).budget).toBe('invalid');
    expect(validateHamperRequest({ ...valid, occasion: 'MADE_UP' }, 3, today).occasion).toBe('required');
    expect(validateHamperRequest({ ...valid, deliveryDate: '2026-11-04' }, 3, today).deliveryDate).toBe('tooSoon');
    expect(validateHamperRequest({ ...valid, deliveryDate: '2026-11-05' }, 3, today).deliveryDate).toBeUndefined();
  });

  it('writes every answer into the enquiry text', () => {
    const msg = buildHamperRequestMessage(valid, { occasion: 'Diwali', recipientCountry: 'United Kingdom' });
    for (const part of ['Custom hamper request', 'Occasion: Diwali', 'Budget: 5000 INR', 'Recipient country: United Kingdom', 'Delivery date: 2026-11-20', 'No nuts please.']) expect(msg).toContain(part);
    expect(buildHamperRequestMessage({ ...valid, message: '  ' }, { occasion: 'Diwali', recipientCountry: 'UK' })).toContain('(no message)');
  });

  it('has a label for every occasion and every error', () => {
    for (const o of OCCASIONS) expect(t(`gifts.occasions.${o}`)).not.toContain('gifts.occasions');
    for (const c of ['required', 'invalid', 'tooSoon']) expect(t(`gifts.custom.errors.${c}`, { date: '2026-11-05' })).not.toContain('gifts.custom');
  });
});
