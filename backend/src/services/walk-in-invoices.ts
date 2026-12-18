import { z } from 'zod';
import {
  GST_STATES,
  PIN_CODE_PATTERN,
  WALK_IN_OWNER,
  WALK_IN_PAYMENT_LABELS,
  WALK_IN_PAYMENT_METHODS,
  WALK_IN_SERVICE_TYPES,
  computeInvoiceTax,
  financialYear,
  formatIndianAddress,
  formatInvoiceNumber,
  gstReady,
  isValidGstin,
  stateNameFromCode,
  walkInTaxContext,
  walkInTaxInput,
  type Invoice,
} from '@rootslocker/shared';
import { AppError, badRequest, notFound } from '../lib/errors';
import { humanRef } from '../lib/ids';
import { parse, phone, requiredText, text } from '../lib/validation';
import { audit } from './audit';
import type { AdminActor, Deps } from './context';
import { GstNotConfiguredError, invoiceFile } from './invoices';

const stateCode = z.string().trim().refine((c) => GST_STATES.some((s) => s.code === c), 'Choose a state in India');
const address = z.object({
  line1: requiredText(200),
  line2: text(200).optional(),
  city: requiredText(100),
  stateCode,
  pincode: z.string().trim().regex(PIN_CODE_PATTERN, 'Enter a 6-digit PIN code'),
});

export const walkInInvoiceInput = z.object({
  /** Sent once per form by the browser, so a double click or a retry never issues a second invoice. */
  requestId: z.string().trim().regex(/^[A-Za-z0-9-]{8,64}$/, 'Invalid request id'),
  customerName: requiredText(120),
  phone,
  email: z.union([z.literal(''), z.string().trim().email().max(254)]).optional(),
  /** The customer's GSTIN, when they are a GST-registered business (B2B invoice). */
  gstin: z.union([z.literal(''), z.string().trim().toUpperCase().refine(isValidGstin, 'Not a valid GSTIN')]).optional(),
  pickup: address,
  delivery: address,
  billTo: z.enum(['PICKUP', 'DELIVERY']).default('PICKUP'),
  lines: z
    .array(z.object({
      service: z.enum(WALK_IN_SERVICE_TYPES as [string, ...string[]]),
      description: text(120).optional(),
      /** INR paise. */
      amountInr: z.number().int().positive('Enter an amount above zero').max(100_000_000),
    }))
    .min(1, 'Add at least one charge')
    .max(20),
  pricesIncludeGst: z.boolean().default(true),
  paymentMethod: z.enum(WALK_IN_PAYMENT_METHODS),
  paymentReference: text(80).optional(),
});

const idFor = (requestId: string) => `WALKIN-${requestId}`;

/**
 * Issues a GST invoice for a walk-in customer, who may have no account: a pickup and delivery or a shipment within
 * India. Numbered in the domestic (D) series with every other domestic invoice, and never edited afterwards. The same
 * request id returns the same invoice, so a retry never takes a second number.
 */
export async function createWalkInInvoice(deps: Deps, input: unknown, actor: AdminActor): Promise<Invoice> {
  const data = parse(walkInInvoiceInput, input);
  const id = idFor(data.requestId);
  const existing = await deps.repos.invoices.get(id);
  if (existing) return existing;

  const config = await deps.repos.config.get();
  if (!gstReady(config.gst)) throw new GstNotConfiguredError();
  const billedAt = data.billTo === 'DELIVERY' ? data.delivery : data.pickup;
  const gstin = data.gstin || undefined;
  // A registered customer is billed at an address in the state of that registration.
  if (gstin && gstin.slice(0, 2) !== billedAt.stateCode) {
    throw badRequest(`The GSTIN is registered in ${stateNameFromCode(gstin.slice(0, 2)) ?? gstin.slice(0, 2)}, but the billing address is in ${stateNameFromCode(billedAt.stateCode)}. Bill the customer at an address in the GSTIN's state.`);
  }
  const ctx = walkInTaxContext(billedAt, gstin);
  const lines = data.lines.map((l) => ({ ...l, service: l.service as (typeof WALK_IN_SERVICE_TYPES)[number] }));
  const tax = computeInvoiceTax(walkInTaxInput(lines, config.gst, ctx, data.pricesIncludeGst), config.gst, ctx);
  const missing = tax.lines.filter((l) => (l.taxStatus === 'INTRA_STATE' || l.taxStatus === 'INTER_STATE') && !l.sac);
  if (missing.length) throw new AppError(409, 'SAC_HSN_MISSING', `No SAC code for: ${missing.map((l) => l.description).join(', ')}. Set it in Admin → GST.`);

  if (!(await deps.repos.invoices.claimIssue(id, deps.clock.now()))) {
    throw new AppError(409, 'INVOICE_IN_PROGRESS', 'This invoice is being issued. Please wait a moment and check the list below.');
  }
  try {
    const done = await deps.repos.invoices.get(id);
    if (done) return done;
    const issuedAt = deps.clock.now();
    const fy = financialYear(issuedAt);
    const invoiceNumber = formatInvoiceNumber(config.gst.invoicePrefix, fy, await deps.repos.invoices.nextSequence(fy, 'D'), 'D');
    const reference = humanRef('WI');
    const paymentLabel = WALK_IN_PAYMENT_LABELS[data.paymentMethod];
    const invoice: Invoice = {
      id,
      invoiceNumber,
      series: 'D',
      financialYear: fy,
      userId: WALK_IN_OWNER,
      paymentId: id,
      paymentRef: data.paymentReference ? `${paymentLabel} ${data.paymentReference}` : paymentLabel,
      orderId: id,
      orderNumber: reference,
      issuedAt: issuedAt.toISOString(),
      status: 'ISSUED',
      supplier: { legalName: config.business.legalName, gstin: config.gst.gstin, address: config.business.registeredAddress, stateCode: config.gst.stateCode, email: config.business.supportEmail },
      customer: {
        name: data.customerName,
        email: data.email || '',
        country: 'IN',
        stateCode: billedAt.stateCode,
        address: formatIndianAddress(billedAt),
        phone: data.phone,
        ...(gstin ? { gstin } : {}),
      },
      supply: tax.supply,
      placeOfSupply: tax.placeOfSupply,
      taxBasis: tax.basis,
      lines: tax.lines,
      totals: tax.totals,
      charged: { amount: tax.totals.total, currency: 'INR' },
      exchangeRate: 1,
      ...(config.gst.invoiceNotes ? { notes: config.gst.invoiceNotes } : {}),
      walkIn: {
        reference,
        phone: data.phone,
        pickup: data.pickup,
        delivery: data.delivery,
        billTo: data.billTo,
        paymentMethod: data.paymentMethod,
        ...(data.paymentReference ? { paymentReference: data.paymentReference } : {}),
        pricesIncludeGst: data.pricesIncludeGst,
        issuedBy: actor.email ?? actor.id,
      },
      createdAt: issuedAt.toISOString(),
      updatedAt: issuedAt.toISOString(),
      version: 1,
    };
    await deps.repos.invoices.createAll([invoice]);
    await audit(deps, actor, 'invoice.walk_in_issued', { type: 'INVOICE', id }, undefined, { invoiceNumber, reference, total: invoice.totals.total, supply: invoice.supply, customer: data.customerName });
    return invoice;
  } catch (err) {
    await deps.repos.invoices.releaseIssue(id);
    throw err;
  }
}

/** Walk-in invoices, newest first. */
export async function listWalkInInvoices(deps: Deps, opts: { limit?: number; cursor?: string } = {}) {
  return deps.repos.invoices.listByOwner(WALK_IN_OWNER, opts);
}

/** A walk-in invoice as a PDF (only walk-in invoices: other invoices need payments:read). */
export async function walkInInvoiceFile(deps: Deps, id: string) {
  const inv = await deps.repos.invoices.get(id);
  if (!inv || inv.userId !== WALK_IN_OWNER) throw notFound('Invoice');
  return invoiceFile(inv);
}
