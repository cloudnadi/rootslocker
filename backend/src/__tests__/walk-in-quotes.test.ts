import { createHmac } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { ROLE_PERMISSIONS, WALK_IN_OWNER } from '@rootslocker/shared';
import { ManualPaymentProvider, PaymentProviderRegistry } from '../integrations/payments';
import { RazorpayPaymentProvider, type RazorpayCredentials } from '../integrations/razorpay';
import { updateConfig } from '../services/config';
import { buildInvoicePdf } from '../services/invoices';
import { handlePaymentWebhook } from '../services/payments';
import {
  cancelWalkInQuote,
  confirmWalkInPayment,
  createWalkInQuote,
  emailWalkInInvoice,
  listWalkInInvoices,
  publicWalkInInvoice,
  publicWalkInQuote,
  recordWalkInPayment,
  startWalkInCheckout,
} from '../services/walk-in-quotes';
import { ADMIN, testDeps } from './helpers';

const CREDS: RazorpayCredentials = { keyId: 'rzp_test_abc123', keySecret: 'key_secret_test', webhookSecret: 'whsec_test' };
const sign = (payload: string, secret: string) => createHmac('sha256', secret).update(payload).digest('hex');
const GST = { gstin: '32AAAAA0000A1ZB', stateCode: '32', invoicePrefix: 'RL', defaultRatePct: 18, rateByCode: {}, sacByCode: { DEFAULT: '998599' }, exportZeroRated: true };
const BUSINESS = { legalName: 'ROOTSLOCKER GLOBAL PRIVATE LIMITED', registeredAddress: '12 Example Road, Kochi, Kerala 682001', supportEmail: 'support@rootslocker.com', grievanceOfficerName: 'G', grievanceOfficerEmail: 'g@rootslocker.com', jurisdiction: 'Kochi' };
const KOCHI = { line1: '14 MG Road', city: 'Kochi', stateCode: '32', pincode: '682011' };
const CHENNAI = { line1: '7 Anna Salai', city: 'Chennai', stateCode: '33', pincode: '600002' };

async function setup(opts: { gst?: boolean; razorpay?: boolean } = {}) {
  const t = testDeps('2026-12-18T03:00:00.000Z');
  let n = 0;
  const orders: Array<Record<string, unknown>> = [];
  const http = (async (url: string, init: { body: string }) => {
    const body = JSON.parse(init.body) as Record<string, unknown>;
    orders.push(body);
    if (url.endsWith('/orders')) return new Response(JSON.stringify({ id: `order_WI${++n}`, amount: body.amount, currency: body.currency }), { status: 200 });
    return new Response('{}', { status: 404 });
  }) as unknown as typeof fetch;
  const razorpay = new RazorpayPaymentProvider(async () => (opts.razorpay === false ? null : CREDS), ['INR'], http);
  const deps = { ...t.deps, payments: new PaymentProviderRegistry([razorpay, new ManualPaymentProvider()], 'RAZORPAY') };
  await updateConfig(deps, { expectedVersion: 0, ...(opts.gst === false ? {} : { gst: GST }), business: BUSINESS }, ADMIN);
  return { ...t, deps, orders };
}

const input = (over: Record<string, unknown> = {}) => ({
  requestId: 'req-00000001',
  customerName: 'Anil Kumar',
  phone: '+91 98470 12345',
  email: 'anil@example.com',
  pickup: KOCHI,
  delivery: CHENNAI,
  lines: [{ service: 'PICKUP_DELIVERY', amountInr: 118_000 }],
  ...over,
});

const signed = (orderId: string, paymentId = 'pay_WI1') => ({ razorpay_order_id: orderId, razorpay_payment_id: paymentId, razorpay_signature: sign(`${orderId}|${paymentId}`, CREDS.keySecret) });

describe('walk-in quotes', () => {
  it('makes a quote with the GST worked out and e-mails the customer a payment link', async () => {
    const { deps, email } = await setup();
    const q = await createWalkInQuote(deps, input(), ADMIN);
    expect(q).toMatchObject({ status: 'AWAITING_PAYMENT', displayStatus: 'AWAITING_PAYMENT', amountInr: 118_000, createdBy: 'admin@test' });
    expect(q.tax.totals).toMatchObject({ taxable: 100_000, cgst: 9_000, sgst: 9_000, total: 118_000 });
    expect(q.reference).toMatch(/^WI-/);
    expect(q.payUrl).toBe(`http://localhost:3000/pay/?q=${q.id}&t=${q.payToken}`);
    // Valid for 7 days, to the end of that day in India.
    expect(q.validUntil).toBe('2026-12-25T18:29:59.999Z');
    expect(email.outbox).toHaveLength(1);
    expect(email.outbox[0]).toMatchObject({ to: 'anil@example.com', subject: `Your RootsLocker quote ${q.reference}` });
    expect(email.outbox[0]!.text).toContain(q.payUrl);
    // No invoice number is taken until it is paid.
    expect(await deps.repos.invoices.nextSequence('2026-27', 'D')).toBe(1);
    // The same request returns the same quote.
    expect((await createWalkInQuote(deps, input({ customerName: 'Other' }), ADMIN)).id).toBe(q.id);
  });

  it('adds GST on top when prices exclude it, charges IGST by the billing state, and checks a GSTIN', async () => {
    const { deps } = await setup();
    const q = await createWalkInQuote(deps, input({ billTo: 'DELIVERY', pricesIncludeGst: false, sendEmail: false, lines: [{ service: 'PICKUP_DELIVERY', amountInr: 50_000 }, { service: 'PACKING', description: 'Bubble wrap', amountInr: 20_000 }] }), ADMIN);
    expect(q.tax).toMatchObject({ supply: 'INTER_STATE', placeOfSupply: '33-Tamil Nadu' });
    expect(q.amountInr).toBe(82_600);
    await expect(createWalkInQuote(deps, input({ requestId: 'req-00000002', gstin: '29AAAAA0000A1ZY' }), ADMIN)).rejects.toThrow(/registered in Karnataka/);
  });

  it('lets the customer pay online from the link, then issues, e-mails and serves the invoice', async () => {
    const { deps, email, orders } = await setup();
    const q = await createWalkInQuote(deps, input(), ADMIN);
    const page = await publicWalkInQuote(deps, q.id, q.payToken);
    expect(page).toMatchObject({ reference: q.reference, status: 'AWAITING_PAYMENT', amountInr: 118_000, canPayOnline: true, customerName: 'Anil Kumar', pickup: '14 MG Road, Kochi, Kerala 682011' });
    expect(JSON.stringify(page)).not.toContain(q.payToken);
    expect(JSON.stringify(page)).not.toContain('anil@example.com');

    const { checkout } = await startWalkInCheckout(deps, q.id, { token: q.payToken });
    expect(checkout).toMatchObject({ provider: 'RAZORPAY', keyId: CREDS.keyId, orderId: 'order_WI1', amount: 118_000, currency: 'INR' });
    expect(orders[0]).toMatchObject({ amount: 118_000, currency: 'INR', notes: { paymentId: `walkin:${q.id}` } });
    // Trying again reuses the same Razorpay order.
    expect((await startWalkInCheckout(deps, q.id, { token: q.payToken })).checkout.orderId).toBe('order_WI1');

    await expect(confirmWalkInPayment(deps, q.id, { token: q.payToken, ...signed('order_WI1'), razorpay_signature: 'bad' })).rejects.toThrow(/verification failed/);
    const paid = await confirmWalkInPayment(deps, q.id, { token: q.payToken, ...signed('order_WI1') });
    expect(paid).toMatchObject({ status: 'PAID', invoiceNumber: 'RL/26-27/D/00001', invoiceEmailedTo: 'a***@example.com' });

    const inv = (await deps.repos.invoices.get(`WALKIN-${q.id}`))!;
    expect(inv).toMatchObject({ userId: WALK_IN_OWNER, orderNumber: q.reference, paymentRef: 'Paid online pay_WI1', totals: q.tax.totals, taxBasis: 'INCLUSIVE_RATES' });
    expect(inv.walkIn).toMatchObject({ quoteId: q.id, paymentMethod: 'ONLINE', pickup: KOCHI, delivery: CHENNAI });
    const mail = email.outbox.at(-1)!;
    expect(mail).toMatchObject({ to: 'anil@example.com', subject: 'Your RootsLocker invoice RL/26-27/D/00001' });
    expect(mail.attachments?.[0]).toMatchObject({ filename: 'RootsLocker-invoice-RL-26-27-D-00001.pdf', contentType: 'application/pdf' });
    expect(mail.attachments![0]!.content.subarray(0, 5).toString()).toBe('%PDF-');

    // The page offers the invoice; it is the same invoice every time.
    expect((await publicWalkInInvoice(deps, q.id, q.payToken)).invoiceNumber).toBe('RL/26-27/D/00001');
    const again = await emailWalkInInvoice(deps, q.id, { token: q.payToken, email: 'accounts@example.com' });
    expect(again.invoiceEmailedTo).toBe('a******@example.com');
    expect(email.outbox.at(-1)!.to).toBe('accounts@example.com');
    expect(await deps.repos.invoices.nextSequence('2026-27', 'D')).toBe(2);
    await expect(startWalkInCheckout(deps, q.id, { token: q.payToken })).rejects.toMatchObject({ code: 'ALREADY_PAID' });
  });

  it('is paid by the Razorpay webhook if the customer closes the page, once, and never on another amount', async () => {
    const { deps } = await setup();
    const q = await createWalkInQuote(deps, input({ email: '' }), ADMIN);
    await startWalkInCheckout(deps, q.id, { token: q.payToken });
    const hook = (amount: number) => {
      const raw = JSON.stringify({ event: 'payment.captured', payload: { payment: { entity: { id: 'pay_WI9', order_id: 'order_WI1', amount, currency: 'INR', status: 'captured', notes: { paymentId: `walkin:${q.id}` } } } } });
      return handlePaymentWebhook(deps, 'RAZORPAY', { 'x-razorpay-signature': sign(raw, CREDS.webhookSecret) }, raw);
    };
    expect(await hook(100)).toMatchObject({ ignored: true });
    expect((await deps.repos.walkInQuotes.get(q.id))!.status).toBe('AWAITING_PAYMENT');
    expect(await hook(118_000)).toEqual({ received: true });
    expect(await hook(118_000)).toEqual({ received: true });
    const saved = (await deps.repos.walkInQuotes.get(q.id))!;
    expect(saved).toMatchObject({ status: 'PAID', invoiceNumber: 'RL/26-27/D/00001', payment: { method: 'ONLINE', providerPaymentId: 'pay_WI9' } });
    expect(saved.invoiceEmailedTo).toBeUndefined(); // no e-mail on the quote: downloaded from the page instead
    // The browser confirming afterwards changes nothing.
    expect((await confirmWalkInPayment(deps, q.id, { token: q.payToken, ...signed('order_WI1', 'pay_WI9') })).invoiceNumber).toBe('RL/26-27/D/00001');
    expect((await listWalkInInvoices(deps)).items).toHaveLength(1);
  });

  it('lets staff record a payment taken in person, which issues the invoice', async () => {
    const { deps } = await setup();
    const q = await createWalkInQuote(deps, input({ sendEmail: false }), ADMIN);
    const paid = await recordWalkInPayment(deps, q.id, { method: 'UPI', reference: '412345678901' }, ADMIN);
    expect(paid).toMatchObject({ status: 'PAID', invoiceNumber: 'RL/26-27/D/00001', payment: { method: 'UPI', reference: '412345678901', recordedBy: 'admin@test' } });
    const inv = (await deps.repos.invoices.get(`WALKIN-${q.id}`))!;
    const pdf = buildInvoicePdf(inv).toString('latin1');
    for (const s of ['TAX INVOICE', 'Anil Kumar', '+91 98470 12345', 'Pickup from', 'Deliver to', 'UPI 412345678901', q.reference]) expect(pdf).toContain(s);
    await expect(recordWalkInPayment(deps, q.id, { method: 'CASH' }, ADMIN)).rejects.toThrow(/already paid/);
  });

  it('refuses a wrong token, an expired or cancelled link, and online payment while Razorpay is not set up', async () => {
    const { deps, advance } = await setup();
    const q = await createWalkInQuote(deps, input({ sendEmail: false }), ADMIN);
    await expect(publicWalkInQuote(deps, q.id, 'x'.repeat(32))).rejects.toMatchObject({ code: 'NOT_FOUND' });
    await expect(publicWalkInQuote(deps, 'WIQ-unknown', q.payToken)).rejects.toMatchObject({ code: 'NOT_FOUND' });
    await expect(publicWalkInInvoice(deps, q.id, q.payToken)).rejects.toThrow(/once the quote is paid/);
    advance(8);
    expect((await publicWalkInQuote(deps, q.id, q.payToken)).status).toBe('EXPIRED');
    await expect(startWalkInCheckout(deps, q.id, { token: q.payToken })).rejects.toMatchObject({ code: 'QUOTE_EXPIRED' });

    const c = await createWalkInQuote(deps, input({ requestId: 'req-00000003', sendEmail: false }), ADMIN);
    await cancelWalkInQuote(deps, c.id, ADMIN);
    await expect(startWalkInCheckout(deps, c.id, { token: c.payToken })).rejects.toMatchObject({ code: 'QUOTE_CANCELLED' });

    const off = await setup({ razorpay: false });
    const o = await createWalkInQuote(off.deps, input({ sendEmail: false }), ADMIN);
    expect((await publicWalkInQuote(off.deps, o.id, o.payToken)).canPayOnline).toBe(false);
    await expect(startWalkInCheckout(off.deps, o.id, { token: o.payToken })).rejects.toMatchObject({ code: 'ONLINE_PAYMENT_UNAVAILABLE' });
  });

  it('checks the input and needs the GST settings', async () => {
    const { deps } = await setup();
    await expect(createWalkInQuote(deps, input({ phone: '98470 12345' }), ADMIN)).rejects.toThrow(/invalid/i);
    await expect(createWalkInQuote(deps, input({ pickup: { ...KOCHI, pincode: '68201' } }), ADMIN)).rejects.toThrow(/invalid/i);
    await expect(createWalkInQuote(deps, input({ lines: [] }), ADMIN)).rejects.toThrow(/invalid/i);
    const unset = await setup({ gst: false });
    await expect(createWalkInQuote(unset.deps, input(), ADMIN)).rejects.toMatchObject({ code: 'GST_NOT_CONFIGURED' });
  });

  it('is open to operations and finance staff', () => {
    expect(ROLE_PERMISSIONS.OPERATIONS).toContain('invoices:create_walk_in');
    expect(ROLE_PERMISSIONS.FINANCE).toContain('invoices:create_walk_in');
    expect(ROLE_PERMISSIONS.AUDITOR).not.toContain('invoices:create_walk_in');
  });
});
