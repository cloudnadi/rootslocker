import { describe, expect, it } from 'vitest';
import { OCCASIONS } from '@rootslocker/shared';
import { t } from '@/i18n';
import { EMPTY_HAMPER_REQUEST, buildHamperRequestMessage, earliestDeliveryDate, hamperLeadDays, validateHamperRequest, type HamperRequest } from '@/lib/hamper-request';

const today = new Date(2026, 10, 2); // 2 Nov 2026
const valid: HamperRequest = {
  name: 'Anita Rao', email: 'anita@example.com', hamper: '', occasion: 'DIWALI', budget: '5000', currency: 'INR',
  recipientName: 'Priya Rao', recipientPhone: '+44 7700 900123', line1: '10 Test Street', line2: '', city: 'London', region: 'England', postalCode: 'SW1A 1AA', recipientCountry: 'GB',
  deliveryDate: '2026-11-20', message: 'No nuts please.', cardMessage: 'Happy Diwali!', consent: true,
};

describe('hamper request', () => {
  it('computes the earliest delivery date from the lead time', () => {
    expect(earliestDeliveryDate(3, today)).toBe('2026-11-05');
    expect(earliestDeliveryDate(0, today)).toBe('2026-11-02');
    expect(earliestDeliveryDate(30, today)).toBe('2026-12-02');
  });

  it('accepts a complete request', () => {
    expect(validateHamperRequest(valid, 3, today)).toEqual({});
  });

  it('an empty form fails on every required field, so nothing would be sent', () => {
    const errs = validateHamperRequest(EMPTY_HAMPER_REQUEST, 3, today);
    expect(Object.keys(errs).sort()).toEqual(['budget', 'city', 'consent', 'deliveryDate', 'email', 'line1', 'name', 'occasion', 'postalCode', 'recipientCountry', 'recipientName', 'recipientPhone', 'region']);
  });

  it('the optional fields are line 2, the details and the card message', () => {
    expect(validateHamperRequest({ ...valid, line2: '', message: '', cardMessage: '' }, 3, today)).toEqual({});
  });

  it('a chosen ready-made hamper needs no budget', () => {
    expect(validateHamperRequest({ ...valid, hamper: 'diwali-box', budget: '' }, 3, today)).toEqual({});
    expect(validateHamperRequest({ ...valid, hamper: '', budget: '' }, 3, today).budget).toBe('required');
  });

  it('rejects bad e-mail, phone, budget, occasion, postal code and too-early dates', () => {
    expect(validateHamperRequest({ ...valid, email: 'nope' }, 3, today).email).toBe('invalid');
    expect(validateHamperRequest({ ...valid, recipientPhone: 'call me' }, 3, today).recipientPhone).toBe('invalidPhone');
    expect(validateHamperRequest({ ...valid, recipientPhone: '98470 11111' }, 3, today).recipientPhone).toBe('invalidPhone'); // no country code;
    expect(validateHamperRequest({ ...valid, budget: '0' }, 3, today).budget).toBe('invalid');
    expect(validateHamperRequest({ ...valid, budget: 'abc' }, 3, today).budget).toBe('invalid');
    expect(validateHamperRequest({ ...valid, occasion: 'MADE_UP' }, 3, today).occasion).toBe('required');
    expect(validateHamperRequest({ ...valid, postalCode: '12' }, 3, today).postalCode).toBe('invalid'); // not a UK postcode
    // Within India: the configured lead time.
    const india = { ...valid, recipientCountry: 'IN', postalCode: '682001', recipientPhone: '+91 98470 12345' };
    expect(validateHamperRequest({ ...india, deliveryDate: '2026-11-04' }, 3, today).deliveryDate).toBe('tooSoon');
    expect(validateHamperRequest({ ...india, deliveryDate: '2026-11-05' }, 3, today).deliveryDate).toBeUndefined();
  });

  it('an international hamper follows the carrier lead time (lead time + fastest transit)', () => {
    expect(hamperLeadDays('IN', 3)).toBe(3);
    expect(hamperLeadDays('GB', 3)).toBe(7); // 3 days + Express 3 business days (≈ 4 calendar days)
    expect(validateHamperRequest({ ...valid, deliveryDate: '2026-11-08' }, 3, today).deliveryDate).toBe('tooSoon');
    expect(validateHamperRequest({ ...valid, deliveryDate: '2026-11-09' }, 3, today).deliveryDate).toBeUndefined();
  });

  it('consent is required', () => {
    expect(validateHamperRequest({ ...valid, consent: false }, 3, today).consent).toBe('required');
  });

  it('writes every answer into the enquiry text', () => {
    const msg = buildHamperRequestMessage(valid, { occasion: 'Diwali', recipientCountry: 'United Kingdom' });
    for (const part of ['Custom hamper request', 'Selected hamper: Custom hamper', 'Occasion: Diwali', 'Budget: 5000 INR', 'Delivery date: 2026-11-20', 'Priya Rao', '+44 7700 900123', '10 Test Street, London, England, SW1A 1AA, United Kingdom', 'Card message: Happy Diwali!', 'No nuts please.', 'Consent']) expect(msg).toContain(part);
    const chosen = buildHamperRequestMessage({ ...valid, hamper: 'diwali-box', budget: '' }, { occasion: 'Diwali', recipientCountry: 'UK', hamper: 'Diwali Sweets Box' });
    expect(chosen).toContain('Hamper request');
    expect(chosen).toContain('Selected hamper: Diwali Sweets Box');
    expect(chosen).not.toContain('Budget:');
    expect(buildHamperRequestMessage({ ...valid, message: '  ', cardMessage: '' }, { occasion: 'Diwali', recipientCountry: 'UK' })).toContain('Details: (none)');
  });

  it('has a label for every occasion and every error, and every new field', () => {
    for (const o of OCCASIONS) expect(t(`gifts.occasions.${o}`)).not.toContain('gifts.occasions');
    for (const c of ['required', 'invalid', 'invalidPhone', 'tooSoon']) expect(t(`gifts.custom.errors.${c}`, { date: '2026-11-05' })).not.toContain('gifts.custom');
    for (const k of ['selectedHamper', 'customOption', 'recipientName', 'recipientPhone', 'line1', 'line2', 'city', 'region', 'postalCode', 'cardMessage', 'consent']) expect(t(`gifts.custom.${k}`)).not.toContain('gifts.custom');
    expect(t('gifts.comingSoon')).toBe('Every hamper is made to order. Tell us the occasion, your budget and who it is for, and we will propose one with a quotation within 1 business day.');
  });
});
