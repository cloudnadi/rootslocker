import { describe, expect, it, vi } from 'vitest';
import { EMPTY_HAMPER_REQUEST, type HamperRequest } from '../hamper-request';
import { submitHamperRequest } from '../hamper-submit';

const values: HamperRequest = {
  ...EMPTY_HAMPER_REQUEST,
  name: 'Rahul Menon', email: 'rahul@example.com', occasion: 'BIRTHDAY', budget: '3000', currency: 'INR',
  recipientName: 'Amma', recipientPhone: '+91 98470 00000', line1: '12 Temple Road', city: 'Kochi', region: 'Kerala', postalCode: '682001', recipientCountry: 'IN',
  deliveryDate: '2026-12-20', message: 'No nuts please', cardMessage: 'Happy birthday!', consent: true,
};

describe('submitHamperRequest (BUG-005)', () => {
  it('signed in: creates a gift request the customer can follow, and does not use the contact form', async () => {
    const call = vi.fn(async () => ({ giftOrder: { id: 'g1' } }));
    const res = await submitHamperRequest(call, { signedIn: true, values });
    expect(res).toEqual({ kind: 'account', giftOrderId: 'g1' });
    expect(call).toHaveBeenCalledTimes(1);
    const [path, opts] = call.mock.calls[0] as unknown as [string, { realm?: string; body: Record<string, unknown> }];
    expect(path).toBe('/me/gift-orders/custom-request');
    expect(opts.realm).toBeUndefined(); // sent with the customer's token
    expect(opts.body).toMatchObject({
      occasion: 'BIRTHDAY', budget: { amount: 3000, currency: 'INR' }, preferredDeliveryDate: '2026-12-20', details: 'No nuts please',
      giftMessage: 'Happy birthday!', senderName: 'Rahul Menon', consent: true,
      recipient: { name: 'Amma', phone: '+91 98470 00000', line1: '12 Temple Road', city: 'Kochi', region: 'Kerala', postalCode: '682001', country: 'IN' },
    });
  });

  it('signed in, ready-made hamper: sends its name and no budget', async () => {
    const call = vi.fn(async () => ({ giftOrder: { id: 'g2' } }));
    await submitHamperRequest(call, { signedIn: true, values: { ...values, hamper: 'diwali', budget: '' }, hamperName: 'Diwali Hamper' });
    const body = (call.mock.calls[0] as unknown as [string, { body: Record<string, unknown> }])[1].body;
    expect(body).toMatchObject({ hamperName: 'Diwali Hamper' });
    expect(body.budget).toBeUndefined();
  });

  it('signed out: unchanged, posts the public contact message with the honeypot and bot-check token', async () => {
    const call = vi.fn(async () => ({ ticketNumber: 'T-ABC123', acknowledgementSent: true }));
    const res = await submitHamperRequest(call, { signedIn: false, values, honeypot: undefined, captchaToken: 'tok' });
    expect(res).toEqual({ kind: 'public', ref: 'T-ABC123', acknowledged: true });
    const [path, opts] = call.mock.calls[0] as unknown as [string, { realm?: string; body: Record<string, unknown> }];
    expect(path).toBe('/public/contact');
    expect(opts.realm).toBe('public');
    expect(opts.body).toMatchObject({ name: 'Rahul Menon', email: 'rahul@example.com', topic: 'gift-hampers', captchaToken: 'tok' });
    expect(String(opts.body.message)).toContain('Custom hamper request');
    expect(String(opts.body.message)).toContain('Budget: 3000 INR');
  });

  it('lets API errors through so the form can show them', async () => {
    const call = vi.fn(async () => { throw new Error('boom'); });
    await expect(submitHamperRequest(call, { signedIn: true, values })).rejects.toThrow('boom');
  });
});
