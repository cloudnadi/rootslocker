import { randomBytes, timingSafeEqual } from 'node:crypto';
import { z } from 'zod';
import {
  GST_STATES,
  PIN_CODE_PATTERN,
  WALK_IN_OWNER,
  WALK_IN_PAYMENT_LABELS,
  WALK_IN_PAYMENT_METHODS,
  WALK_IN_QUOTE_DEFAULT_DAYS,
  WALK_IN_SERVICES,
  WALK_IN_SERVICE_TYPES,
  computeInvoiceTax,
  financialYear,
  formatIndianAddress,
  formatInvoiceNumber,
  gstReady,
  isValidGstin,
  stateNameFromCode,
  walkInPayPath,
  walkInQuoteStatus,
  walkInTaxContext,
  walkInTaxInput,
  type Invoice,
  type WalkInQuote,
  type WalkInService,
} from '@rootslocker/shared';
import type { ProviderWebhookResult } from '../integrations/payments';
import type { RazorpayPaymentProvider } from '../integrations/razorpay';
import { AppError, badRequest, notFound } from '../lib/errors';
import { humanRef } from '../lib/ids';
import { logger } from '../lib/logger';
import { parse, phone, requiredText, text } from '../lib/validation';
import { audit } from './audit';
import type { Actor, AdminActor, Deps } from './context';
import { walkInInvoiceEmail, walkInQuoteEmail } from './emails';
import { GstNotConfiguredError, invoiceFile } from './invoices';

/**
 * Walk-in quotes: staff price a pickup and delivery or a shipment within India for a customer who may have no account,
 * and send them a quote with a payment link. The customer pays online on that page (Razorpay), or staff record a
 * payment taken in person. Once paid, the GST invoice is issued (domestic D series), e-mailed to the customer when we
 * have their address, and downloadable from the same page.
 */

const GATEWAY: Actor = { type: 'SYSTEM', id: 'razorpay' };
const CUSTOMER: Actor = { type: 'SYSTEM', id: 'walk-in-customer' };
/** Razorpay order notes carry `walkin:<quote id>` where other payments carry our payment id. */
export const WALK_IN_PAYMENT_PREFIX = 'walkin:';

const stateCode = z.string().trim().refine((c) => GST_STATES.some((s) => s.code === c), 'Choose a state in India');
const address = z.object({
  line1: requiredText(200),
  line2: text(200).optional(),
  city: requiredText(100),
  stateCode,
  pincode: z.string().trim().regex(PIN_CODE_PATTERN, 'Enter a 6-digit PIN code'),
});
const email = z.string().trim().toLowerCase().email().max(254);

export const walkInQuoteInput = z.object({
  /** Sent once per form by the browser, so a double click or a retry never makes a second quote. */
  requestId: z.string().trim().regex(/^[A-Za-z0-9-]{8,64}$/, 'Invalid request id'),
  customerName: requiredText(120),
  phone,
  email: z.union([z.literal(''), email]).optional(),
  /** The customer's GSTIN, when they are a GST-registered business (B2B invoice). */
  gstin: z.union([z.literal(''), z.string().trim().toUpperCase().refine(isValidGstin, 'Not a valid GSTIN')]).optional(),
  pickup: address,
  delivery: address,
  billTo: z.enum(['PICKUP', 'DELIVERY']).default('PICKUP'),
  lines: z
    .array(z.object({
      service: z.enum(WALK_IN_SERVICE_TYPES as [WalkInService, ...WalkInService[]]),
      description: text(120).optional(),
      /** INR paise. */
      amountInr: z.number().int().positive('Enter an amount above zero').max(100_000_000),
    }))
    .min(1, 'Add at least one charge')
    .max(20),
  pricesIncludeGst: z.boolean().default(true),
  validDays: z.number().int().min(1).max(30).default(WALK_IN_QUOTE_DEFAULT_DAYS),
  /** E-mail the payment link to the customer (needs their e-mail). */
  sendEmail: z.boolean().default(true),
});

const recordPaymentInput = z.object({ method: z.enum(WALK_IN_PAYMENT_METHODS), reference: text(80).optional() });
const tokenInput = z.object({ token: z.string().min(16).max(100) });
const confirmInput = tokenInput.extend({ razorpay_order_id: z.string().min(1).max(100), razorpay_payment_id: z.string().min(1).max(100), razorpay_signature: z.string().min(1).max(200) });
const emailInvoiceInput = tokenInput.extend({ email });

/** The end of the day in India, `days` from now. */
function endOfDayIst(now: Date, days: number): string {
  const ist = new Date(now.getTime() + 5.5 * 3_600_000 + days * 86_400_000).toISOString().slice(0, 10);
  return new Date(`${ist}T23:59:59.999+05:30`).toISOString();
}
const istDate = (iso: string) => new Date(Date.parse(iso) + 5.5 * 3_600_000).toISOString().slice(0, 10);
const payUrl = (deps: Deps, q: WalkInQuote) => `${deps.settings.appUrl.replace(/\/+$/, '')}${walkInPayPath(q)}`;

/** Staff view: the quote with its payment link and display status. */
function staffView(deps: Deps, q: WalkInQuote) {
  return { ...q, displayStatus: walkInQuoteStatus(q, deps.clock.now()), payUrl: payUrl(deps, q) };
}

/**
 * Makes a quote with a payment link. The GST is worked out now, with the same rules the invoice will use, so the
 * customer pays exactly what the invoice shows. Needs the GST settings (an invoice must be possible once paid).
 */
export async function createWalkInQuote(deps: Deps, input: unknown, actor: AdminActor) {
  const data = parse(walkInQuoteInput, input);
  const id = `WIQ-${data.requestId}`;
  const existing = await deps.repos.walkInQuotes.get(id);
  if (existing) return staffView(deps, existing);

  const config = await deps.repos.config.get();
  if (!gstReady(config.gst)) throw new GstNotConfiguredError();
  const billedAt = data.billTo === 'DELIVERY' ? data.delivery : data.pickup;
  const gstin = data.gstin || undefined;
  // A registered customer is billed at an address in the state of that registration.
  if (gstin && gstin.slice(0, 2) !== billedAt.stateCode) {
    throw badRequest(`The GSTIN is registered in ${stateNameFromCode(gstin.slice(0, 2)) ?? gstin.slice(0, 2)}, but the billing address is in ${stateNameFromCode(billedAt.stateCode)}. Bill the customer at an address in the GSTIN's state.`);
  }
  const ctx = walkInTaxContext(billedAt, gstin);
  const tax = computeInvoiceTax(walkInTaxInput(data.lines, config.gst, ctx, data.pricesIncludeGst), config.gst, ctx);
  const missing = tax.lines.filter((l) => (l.taxStatus === 'INTRA_STATE' || l.taxStatus === 'INTER_STATE') && !l.sac);
  if (missing.length) throw new AppError(409, 'SAC_HSN_MISSING', `No SAC code for: ${missing.map((l) => l.description).join(', ')}. Set it in Admin → GST.`);

  const now = deps.clock.now();
  const quote: WalkInQuote = {
    id,
    reference: humanRef('WI'),
    status: 'AWAITING_PAYMENT',
    customer: { name: data.customerName, phone: data.phone, ...(data.email ? { email: data.email } : {}), ...(gstin ? { gstin } : {}) },
    pickup: data.pickup,
    delivery: data.delivery,
    billTo: data.billTo,
    lines: data.lines,
    pricesIncludeGst: data.pricesIncludeGst,
    tax: { lines: tax.lines, totals: tax.totals, supply: tax.supply, placeOfSupply: tax.placeOfSupply },
    amountInr: tax.totals.total,
    validUntil: endOfDayIst(now, data.validDays),
    payToken: randomBytes(24).toString('base64url'),
    createdBy: actor.email ?? actor.id,
    createdAt: now.toISOString(),
    updatedAt: now.toISOString(),
    version: 1,
  };
  await deps.repos.walkInQuotes.create(quote);
  await audit(deps, actor, 'walk_in_quote.created', { type: 'WALK_IN_QUOTE', id }, undefined, { reference: quote.reference, amountInr: quote.amountInr, customer: quote.customer.name });
  if (data.sendEmail && quote.customer.email) await sendQuoteEmail(deps, quote);
  return staffView(deps, quote);
}

async function sendQuoteEmail(deps: Deps, q: WalkInQuote) {
  if (!q.customer.email) return;
  try {
    await deps.email.send(walkInQuoteEmail({
      appUrl: deps.settings.appUrl,
      to: q.customer.email,
      name: q.customer.name,
      reference: q.reference,
      amountInr: q.amountInr,
      validUntil: istDate(q.validUntil),
      payPath: walkInPayPath(q),
      services: [...new Set(q.lines.map((l) => WALK_IN_SERVICES[l.service].label))],
    }));
  } catch (err) {
    // The quote stands; staff can still share the link another way.
    logger.error('walk-in quote email failed', { id: q.id, err });
  }
}

/** Staff: quotes newest first, optionally by status. */
export async function listWalkInQuotes(deps: Deps, opts: { status?: string; limit?: number; cursor?: string } = {}) {
  const page = opts.status ? await deps.repos.walkInQuotes.listByStatus(opts.status, opts) : await deps.repos.walkInQuotes.listAll(opts);
  return { ...page, items: page.items.map((q) => staffView(deps, q)) };
}

export async function getWalkInQuote(deps: Deps, id: string) {
  return staffView(deps, await deps.repos.walkInQuotes.getOrThrow(id, 'Quote'));
}

/** Staff: e-mail the payment link again (to the address on the quote, or a new one that is then kept). */
export async function resendWalkInQuote(deps: Deps, id: string, input: unknown, actor: AdminActor) {
  const data = parse(z.object({ email: email.optional() }), input ?? {});
  let q = await deps.repos.walkInQuotes.getOrThrow(id, 'Quote');
  if (walkInQuoteStatus(q, deps.clock.now()) !== 'AWAITING_PAYMENT') throw badRequest('Only an unpaid, current quote can be sent.');
  if (data.email && data.email !== q.customer.email) q = await deps.repos.walkInQuotes.save({ ...q, customer: { ...q.customer, email: data.email } });
  if (!q.customer.email) throw badRequest('Add the customer’s e-mail to send the link.');
  await sendQuoteEmail(deps, q);
  await audit(deps, actor, 'walk_in_quote.sent', { type: 'WALK_IN_QUOTE', id }, undefined, { to: q.customer.email });
  return staffView(deps, q);
}

/** Staff: cancel an unpaid quote; its link then says so. */
export async function cancelWalkInQuote(deps: Deps, id: string, actor: AdminActor) {
  const q = await deps.repos.walkInQuotes.getOrThrow(id, 'Quote');
  if (q.status !== 'AWAITING_PAYMENT') throw badRequest(`This quote is already ${q.status.toLowerCase()}.`);
  const saved = await deps.repos.walkInQuotes.save({ ...q, status: 'CANCELLED', cancelledAt: deps.clock.now().toISOString(), cancelledBy: actor.email ?? actor.id });
  await audit(deps, actor, 'walk_in_quote.cancelled', { type: 'WALK_IN_QUOTE', id }, { status: q.status }, { status: saved.status });
  return staffView(deps, saved);
}

/** Staff: the customer paid in person (cash, UPI to our account, card machine, bank transfer). Issues the invoice. */
export async function recordWalkInPayment(deps: Deps, id: string, input: unknown, actor: AdminActor) {
  const data = parse(recordPaymentInput, input);
  const q = await deps.repos.walkInQuotes.getOrThrow(id, 'Quote');
  if (q.status !== 'AWAITING_PAYMENT') throw badRequest(`This quote is already ${q.status.toLowerCase()}.`);
  const paid = await markQuotePaid(deps, q, { method: data.method, ...(data.reference ? { reference: data.reference } : {}), recordedBy: actor.email ?? actor.id }, actor);
  return staffView(deps, paid);
}

/** Staff: the invoice PDF of a paid quote (issued now if it is still missing). */
export async function walkInQuoteInvoiceFile(deps: Deps, id: string) {
  const q = await deps.repos.walkInQuotes.getOrThrow(id, 'Quote');
  return invoiceFile(await ensureInvoice(deps, q));
}

/* ------------------------------------------------------------------------------------------------------------------ */
/* Payment and invoice                                                                                                 */

/**
 * Marks a quote paid, once, then issues and e-mails its invoice. A payment that reaches us after the quote was
 * cancelled or expired is still recorded (the money is in) and noted in the audit log for staff to follow up.
 */
async function markQuotePaid(deps: Deps, quote: WalkInQuote, payment: Omit<NonNullable<WalkInQuote['payment']>, 'paidAt'>, actor: Actor): Promise<WalkInQuote> {
  let q = quote;
  for (let attempt = 0; ; attempt++) {
    if (q.status === 'PAID') return q;
    try {
      const late = walkInQuoteStatus(q, deps.clock.now());
      q = await deps.repos.walkInQuotes.save({ ...q, status: 'PAID', payment: { ...payment, paidAt: deps.clock.now().toISOString() } });
      await audit(deps, actor, 'walk_in_quote.paid', { type: 'WALK_IN_QUOTE', id: q.id }, { status: late }, { status: 'PAID', method: payment.method, amountInr: q.amountInr, ...(late !== 'AWAITING_PAYMENT' ? { paidWhile: late } : {}) });
      break;
    } catch (err) {
      // Paid at the same moment by the webhook and the browser: read again and stop if the other one won.
      if ((err as Error).name !== 'VersionConflictError' || attempt > 2) throw err;
      q = await deps.repos.walkInQuotes.getOrThrow(q.id, 'Quote');
    }
  }
  try {
    const invoice = await ensureInvoice(deps, q);
    q = (await deps.repos.walkInQuotes.get(q.id)) ?? q;
    if (q.customer.email) q = await emailInvoice(deps, q, invoice, q.customer.email);
  } catch (err) {
    // The payment stands; the invoice is issued on the next download or by staff once the cause is fixed.
    logger.error('walk-in invoice not issued', { id: q.id, err });
  }
  return q;
}

/** The quote's invoice: issued once (the same number on every call), from the GST worked out on the quote. */
async function ensureInvoice(deps: Deps, quote: WalkInQuote): Promise<Invoice> {
  if (quote.status !== 'PAID' || !quote.payment) throw badRequest('The invoice is available once the quote is paid.');
  const id = `WALKIN-${quote.id}`;
  const existing = await deps.repos.invoices.get(id);
  if (existing) return existing;
  const config = await deps.repos.config.get();
  if (!gstReady(config.gst)) throw new GstNotConfiguredError();
  if (!(await deps.repos.invoices.claimIssue(id, deps.clock.now()))) {
    for (let i = 1; i <= 20; i++) {
      await new Promise((r) => setTimeout(r, 25 * i));
      const found = await deps.repos.invoices.get(id);
      if (found) return found;
    }
    throw new AppError(409, 'INVOICE_IN_PROGRESS', 'The invoice is being issued. Please try again in a moment.');
  }
  try {
    const done = await deps.repos.invoices.get(id);
    if (done) return done;
    const issuedAt = deps.clock.now();
    const fy = financialYear(issuedAt);
    const invoiceNumber = formatInvoiceNumber(config.gst.invoicePrefix, fy, await deps.repos.invoices.nextSequence(fy, 'D'), 'D');
    const billedAt = quote.billTo === 'DELIVERY' ? quote.delivery : quote.pickup;
    const p = quote.payment;
    const paymentLabel = WALK_IN_PAYMENT_LABELS[p.method];
    const ref = p.reference ?? p.providerPaymentId;
    const invoice: Invoice = {
      id,
      invoiceNumber,
      series: 'D',
      financialYear: fy,
      userId: WALK_IN_OWNER,
      paymentId: quote.id,
      paymentRef: ref ? `${paymentLabel} ${ref}` : paymentLabel,
      orderId: quote.id,
      orderNumber: quote.reference,
      issuedAt: issuedAt.toISOString(),
      status: 'ISSUED',
      supplier: { legalName: config.business.legalName, gstin: config.gst.gstin, address: config.business.registeredAddress, stateCode: config.gst.stateCode, email: config.business.supportEmail },
      customer: {
        name: quote.customer.name,
        email: quote.customer.email ?? '',
        country: 'IN',
        stateCode: billedAt.stateCode,
        address: formatIndianAddress(billedAt),
        phone: quote.customer.phone,
        ...(quote.customer.gstin ? { gstin: quote.customer.gstin } : {}),
      },
      // The tax exactly as quoted and paid.
      supply: quote.tax.supply as Invoice['supply'],
      placeOfSupply: quote.tax.placeOfSupply,
      taxBasis: quote.pricesIncludeGst ? 'INCLUSIVE_RATES' : 'QUOTATION_TAX_LINES',
      lines: quote.tax.lines,
      totals: quote.tax.totals,
      charged: { amount: quote.amountInr, currency: 'INR' },
      exchangeRate: 1,
      ...(config.gst.invoiceNotes ? { notes: config.gst.invoiceNotes } : {}),
      walkIn: {
        reference: quote.reference,
        quoteId: quote.id,
        phone: quote.customer.phone,
        pickup: quote.pickup,
        delivery: quote.delivery,
        billTo: quote.billTo,
        paymentMethod: p.method,
        ...(ref ? { paymentReference: ref } : {}),
        pricesIncludeGst: quote.pricesIncludeGst,
        issuedBy: quote.createdBy,
      },
      createdAt: issuedAt.toISOString(),
      updatedAt: issuedAt.toISOString(),
      version: 1,
    };
    await deps.repos.invoices.createAll([invoice]);
    await audit(deps, { type: 'SYSTEM', id: 'system:invoices' }, 'invoice.walk_in_issued', { type: 'INVOICE', id }, undefined, { invoiceNumber, reference: quote.reference, quoteId: quote.id, total: invoice.totals.total });
    const latest = (await deps.repos.walkInQuotes.get(quote.id)) ?? quote;
    await deps.repos.walkInQuotes.save({ ...latest, invoiceId: id, invoiceNumber });
    return invoice;
  } catch (err) {
    await deps.repos.invoices.releaseIssue(id);
    throw err;
  }
}

async function emailInvoice(deps: Deps, q: WalkInQuote, invoice: Invoice, to: string): Promise<WalkInQuote> {
  const file = invoiceFile(invoice);
  await deps.email.send(walkInInvoiceEmail({
    appUrl: deps.settings.appUrl,
    to,
    name: q.customer.name,
    reference: q.reference,
    invoiceNumber: invoice.invoiceNumber,
    amountInr: invoice.totals.total,
    payPath: walkInPayPath(q),
    pdf: { filename: file.filename, content: Buffer.from(file.contentBase64, 'base64') },
  }));
  return deps.repos.walkInQuotes.save({ ...q, invoiceEmailedTo: [to, ...(q.invoiceEmailedTo ?? []).filter((e) => e !== to)].slice(0, 5) });
}

/* ------------------------------------------------------------------------------------------------------------------ */
/* The customer's payment page (public: the link's token is the only key)                                              */

async function quoteForToken(deps: Deps, id: string, token: string): Promise<WalkInQuote> {
  const q = id.startsWith('WIQ-') ? await deps.repos.walkInQuotes.get(id) : undefined;
  const a = Buffer.from(q?.payToken ?? '');
  const b = Buffer.from(token);
  // The same answer for an unknown quote and a wrong token.
  if (!q || a.length !== b.length || !timingSafeEqual(a, b)) throw notFound('Quote');
  return q;
}

const maskEmail = (e: string) => e.replace(/^(.)(.*)(@.*)$/, (_m, first: string, rest: string, domain: string) => `${first}${'*'.repeat(Math.min(rest.length, 6))}${domain}`);

/** What the customer's page shows: no staff notes, no token, no full e-mail addresses. */
async function publicView(deps: Deps, q: WalkInQuote) {
  const status = walkInQuoteStatus(q, deps.clock.now());
  const config = await deps.repos.config.get();
  const provider = status === 'AWAITING_PAYMENT' ? await deps.payments.forCurrency('INR').catch(() => undefined) : undefined;
  return {
    id: q.id,
    reference: q.reference,
    status,
    supplier: config.business.legalName,
    customerName: q.customer.name,
    pickup: formatIndianAddress(q.pickup),
    delivery: formatIndianAddress(q.delivery),
    lines: q.tax.lines.map((l) => ({ description: l.description, taxableValue: l.taxableValue, ratePct: l.ratePct, gst: l.cgst + l.sgst + l.igst, total: l.total })),
    totals: { taxable: q.tax.totals.taxable, gst: q.tax.totals.cgst + q.tax.totals.sgst + q.tax.totals.igst, total: q.tax.totals.total },
    amountInr: q.amountInr,
    validUntil: q.validUntil,
    canPayOnline: provider?.code === 'RAZORPAY',
    ...(q.payment ? { paidAt: q.payment.paidAt } : {}),
    ...(q.invoiceNumber ? { invoiceNumber: q.invoiceNumber } : {}),
    ...(q.invoiceEmailedTo?.length ? { invoiceEmailedTo: maskEmail(q.invoiceEmailedTo[0]!) } : {}),
    hasEmail: !!q.customer.email,
  };
}

export async function publicWalkInQuote(deps: Deps, id: string, token: string) {
  return publicView(deps, await quoteForToken(deps, id, token));
}

/** Opens online payment: the Razorpay order for the quote's amount (created once, reused on every try). */
export async function startWalkInCheckout(deps: Deps, id: string, input: unknown) {
  const { token } = parse(tokenInput, input);
  const q = await quoteForToken(deps, id, token);
  const status = walkInQuoteStatus(q, deps.clock.now());
  if (status === 'PAID') throw new AppError(409, 'ALREADY_PAID', 'This quote is already paid.');
  if (status !== 'AWAITING_PAYMENT') throw new AppError(409, `QUOTE_${status}`, status === 'EXPIRED' ? 'This payment link has expired. Please ask us for a new quote.' : 'This quote was cancelled. Please ask us for a new quote.');
  if (q.checkout) return { checkout: q.checkout };
  const provider = await deps.payments.forCurrency('INR');
  if (provider.code !== 'RAZORPAY') throw new AppError(409, 'ONLINE_PAYMENT_UNAVAILABLE', 'Online payment is not available right now. Please contact us to pay.');
  const created = await provider.createPayment({ paymentId: `${WALK_IN_PAYMENT_PREFIX}${q.id}`, orderNumber: q.reference, amount: { amount: q.amountInr, currency: 'INR' }, customerEmail: q.customer.email ?? '', description: `Quote ${q.reference}`, returnUrl: payUrl(deps, q) });
  const checkout = created.nextAction.checkout;
  if (!checkout) throw new AppError(409, 'ONLINE_PAYMENT_UNAVAILABLE', 'Online payment is not available right now. Please contact us to pay.');
  try {
    await deps.repos.walkInQuotes.save({ ...q, checkout });
  } catch (err) {
    // Two tries at once: use the order the other one saved.
    if ((err as Error).name !== 'VersionConflictError') throw err;
    const saved = await deps.repos.walkInQuotes.getOrThrow(q.id, 'Quote');
    if (saved.checkout) return { checkout: saved.checkout };
    throw err;
  }
  return { checkout };
}

/** The browser's signed Razorpay result: verified, then the quote is paid and the invoice issued and e-mailed. */
export async function confirmWalkInPayment(deps: Deps, id: string, input: unknown) {
  const data = parse(confirmInput, input);
  const q = await quoteForToken(deps, id, data.token);
  if (q.status === 'PAID') return publicView(deps, q); // the webhook arrived first
  if (!q.checkout || data.razorpay_order_id !== q.checkout.orderId) throw badRequest('This payment does not belong to this quote.');
  const provider = deps.payments.find<RazorpayPaymentProvider>('RAZORPAY');
  if (!provider || !(await provider.verifyCheckout(data))) throw badRequest('Payment verification failed. If you were charged, it will be confirmed automatically or refunded.');
  const paid = await markQuotePaid(deps, q, { method: 'ONLINE', providerPaymentId: data.razorpay_payment_id }, GATEWAY);
  return publicView(deps, paid);
}

/** Razorpay's signed webhook for a quote's order: pays the quote even if the customer closed the page. */
export async function handleWalkInWebhook(deps: Deps, event: ProviderWebhookResult) {
  const q = await deps.repos.walkInQuotes.get(event.paymentId.slice(WALK_IN_PAYMENT_PREFIX.length));
  if (!q?.checkout || q.checkout.orderId !== event.providerReference) return { received: true, ignored: true };
  if (event.status !== 'PAID' || q.status === 'PAID') return { received: true };
  if (event.amount && (event.amount.amount !== q.amountInr || event.amount.currency !== 'INR')) {
    await audit(deps, GATEWAY, 'walk_in_quote.amount_mismatch', { type: 'WALK_IN_QUOTE', id: q.id }, { amountInr: q.amountInr }, { amount: event.amount });
    return { received: true, ignored: true };
  }
  await markQuotePaid(deps, q, { method: 'ONLINE', ...(event.providerPaymentId ? { providerPaymentId: event.providerPaymentId } : {}) }, GATEWAY);
  return { received: true };
}

/** The customer's invoice PDF, once paid. */
export async function publicWalkInInvoice(deps: Deps, id: string, token: string) {
  const q = await quoteForToken(deps, id, token);
  return invoiceFile(await ensureInvoice(deps, q));
}

/** E-mails the invoice to an address the customer types on the page (kept on the quote if it had none). */
export async function emailWalkInInvoice(deps: Deps, id: string, input: unknown) {
  const data = parse(emailInvoiceInput, input);
  let q = await quoteForToken(deps, id, data.token);
  const invoice = await ensureInvoice(deps, q);
  q = await deps.repos.walkInQuotes.getOrThrow(q.id, 'Quote');
  if (!q.customer.email) q = await deps.repos.walkInQuotes.save({ ...q, customer: { ...q.customer, email: data.email } });
  q = await emailInvoice(deps, q, invoice, data.email);
  await audit(deps, CUSTOMER, 'walk_in_quote.invoice_emailed', { type: 'WALK_IN_QUOTE', id: q.id }, undefined, { invoiceNumber: invoice.invoiceNumber });
  return publicView(deps, q);
}

/** Walk-in invoices, newest first. */
export async function listWalkInInvoices(deps: Deps, opts: { limit?: number; cursor?: string } = {}) {
  return deps.repos.invoices.listByOwner(WALK_IN_OWNER, opts);
}

