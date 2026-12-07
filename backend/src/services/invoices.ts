import {
  computeInvoiceTax,
  financialYear,
  formatInvoiceNumber,
  gstReady,
  rupeesInWords,
  type Invoice,
  type LineTaxStatus,
  type Order,
  type Payment,
  type Quotation,
  type TaxInputLine,
} from '@rootslocker/shared';
import { AppError, notFound } from '../lib/errors';
import { drawLogo } from '../lib/letterhead';
import { logger } from '../lib/logger';
import { PdfDocument } from '../lib/pdf';
import { audit } from './audit';
import type { Actor, Deps } from './context';
import { RECEIPT_STATUSES, plain } from './receipts';
import { customerTaxLocation, taxContextFor } from './tax-context';

const inr = (paise: number) => `${(paise / 100).toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
const SYSTEM: Actor = { type: 'SYSTEM', id: 'system:invoices' };

/** What the customer paid for: the quotation's lines, else the order's items, else one line for the order; then any offer and credit. */
export function invoiceInputLines(order: Order, quotation?: Quotation): TaxInputLine[] {
  // An offer applied at checkout is a discount line, so the invoice adds up to what was paid.
  const offer: TaxInputLine[] = [
    ...(order.offer && order.offer.status !== 'RELEASED' ? [{ code: 'DISCOUNT' as const, description: order.offer.label, amount: -order.offer.discountInr }] : []),
    // RootsLocker Credit is shown like a discount; whether it lowers the taxable value is for the tax adviser to confirm.
    ...(order.credit && order.credit.status !== 'RELEASED' ? [{ code: 'DISCOUNT' as const, description: 'RootsLocker Credit', amount: -order.credit.amountInr }] : []),
  ];
  if (quotation) return [...quotation.lines.map((l) => ({ code: l.code, description: l.label, amount: l.amount })), ...offer];
  if (order.items?.length) return [...order.items.map((i) => ({ code: 'PRODUCT' as const, description: i.quantity > 1 ? `${i.description} x ${i.quantity}` : i.description, amount: i.unitPriceInr * i.quantity })), ...offer];
  return [{ code: 'OTHER', description: `Order ${order.orderNumber}`, amount: order.baseAmountInr }];
}

export class GstNotConfiguredError extends AppError {
  constructor() {
    super(409, 'GST_NOT_CONFIGURED', 'Tax invoices are not available yet. Our team is finishing the GST set-up; your receipt is available now.');
  }
}

/**
 * Issues the GST tax invoice for a paid payment, once: the invoice id is the payment id, so asking again returns the
 * same invoice and the number is never reused. Needs the company's GSTIN and state code in Admin → Configuration.
 */
export async function issueInvoiceForPayment(deps: Deps, payment: Payment, actor: Actor = SYSTEM): Promise<Invoice> {
  const existing = await deps.repos.invoices.get(payment.id);
  if (existing) return existing;
  if (!(RECEIPT_STATUSES as readonly string[]).includes(payment.status)) throw notFound('Invoice');
  const config = await deps.repos.config.get();
  if (!gstReady(config.gst)) throw new GstNotConfiguredError();

  const [order, profile, where] = await Promise.all([
    deps.repos.orders.getOrThrow(payment.orderId, 'Order'),
    deps.repos.users.getOrThrow(payment.userId, 'Profile'),
    customerTaxLocation(deps, payment.userId),
  ]);
  const quotation = order.quotationId ? await deps.repos.quotations.get(order.quotationId) : undefined;
  // Each line is taxed by its own place of supply (tax adviser, Dec 2026): hub services in Kerala, fees and the
  // carrier by the customer's location, Personal Shopper product cost as a pure agent reimbursement, goods by delivery.
  const ctx = await taxContextFor(deps, payment.userId, { transactionType: order.transactionType, subjectType: order.subjectType, subjectId: order.subjectId });
  const tax = computeInvoiceTax(invoiceInputLines(order, quotation && quotation.userId === payment.userId ? quotation : undefined), config.gst, ctx);
  const { supply, placeOfSupply } = tax;
  const customerState = where.location.stateCode;
  // Always the customer's registered billing address, never a shipping address or RootsLocker's own.
  const home = where.address;
  const billing = where.billing;

  const issuedAt = deps.clock.now();
  const fy = financialYear(issuedAt);
  // Domestic (D) and export-under-LUT (E) invoices are numbered in their own series.
  const sequence = await deps.repos.invoices.nextSequence(fy, tax.series);
  const invoice: Invoice = {
    id: payment.id,
    invoiceNumber: formatInvoiceNumber(config.gst.invoicePrefix, fy, sequence, tax.series),
    series: tax.series,
    financialYear: fy,
    userId: payment.userId,
    paymentId: payment.id,
    paymentRef: payment.paymentId,
    orderId: order.id,
    orderNumber: order.orderNumber,
    issuedAt: issuedAt.toISOString(),
    status: 'ISSUED',
    supplier: { legalName: config.business.legalName, gstin: config.gst.gstin, address: config.business.registeredAddress, stateCode: config.gst.stateCode, email: config.business.supportEmail },
    customer: {
      name: billing?.name || profile.fullName,
      email: profile.email,
      lockerId: profile.lockerId,
      country: billing?.country ?? profile.country,
      ...(customerState ? { stateCode: customerState } : {}),
      ...(home ? { address: home } : {}),
    },
    supply,
    placeOfSupply,
    taxBasis: tax.basis,
    lines: tax.lines,
    totals: tax.totals,
    charged: payment.amount,
    exchangeRate: order.exchangeRate,
    ...(tax.series === 'E' && config.gst.lutNumber ? { lutNumber: config.gst.lutNumber } : {}),
    ...(config.gst.invoiceNotes ? { notes: config.gst.invoiceNotes } : {}),
    createdAt: issuedAt.toISOString(),
    updatedAt: issuedAt.toISOString(),
    version: 1,
  };
  const saved = await deps.repos.invoices.create(invoice);
  await audit(deps, actor, 'invoice.issued', { type: 'INVOICE', id: invoice.id, userId: invoice.userId }, undefined, { invoiceNumber: invoice.invoiceNumber, total: invoice.totals.total, supply, basis: tax.basis });
  return saved;
}

/**
 * Called when a payment is marked paid. A failure must never undo the payment, so it is only logged, and staff are
 * told (e-mail, at most one a day). The daily `retryPendingInvoices` job then issues it as soon as the cause is fixed.
 */
export async function tryIssueInvoice(deps: Deps, payment: Payment) {
  try {
    await issueInvoiceForPayment(deps, payment);
  } catch (err) {
    if (err instanceof GstNotConfiguredError) logger.warn('invoice not issued: GST settings incomplete', { paymentId: payment.id });
    else logger.error('invoice issue failed', { paymentId: payment.id, err });
    await alertInvoicesPending(deps, [{ paymentId: payment.paymentId, reason: err instanceof GstNotConfiguredError ? 'GST settings are incomplete' : (err as Error).message }]);
  }
}

/** What the customer sees for a payment's invoice: issued (with its number) or pending, and why. */
export type InvoiceState = { status: 'ISSUED'; invoiceNumber: string } | { status: 'PENDING'; reason: 'GST_NOT_CONFIGURED' | 'RETRYING' };

/** Whether each payment has its invoice. Pending because GST is not set up yet, or because the last attempt failed and the daily job will retry. */
export async function invoiceStates(deps: Deps, userId: string, paymentIds: string[]): Promise<Map<string, InvoiceState>> {
  const [invoices, config] = await Promise.all([deps.repos.invoices.listAllByOwner(userId), deps.repos.config.get()]);
  const byPayment = new Map(invoices.map((i) => [i.paymentId, i]));
  const ready = gstReady(config.gst);
  return new Map(paymentIds.map((id) => {
    const inv = byPayment.get(id);
    return [id, inv ? { status: 'ISSUED', invoiceNumber: inv.invoiceNumber } : { status: 'PENDING', reason: ready ? 'RETRYING' : 'GST_NOT_CONFIGURED' }] as const;
  }));
}

const ALERT_ACTION = 'invoice.pending.alerted';

/** E-mails the staff alert addresses that invoices could not be issued. Once per calendar day (UTC), so a daily retry never floods the inbox. */
export async function alertInvoicesPending(deps: Deps, items: { paymentId: string; reason: string }[]) {
  if (!items.length) return { emailed: 0 };
  try {
    const config = await deps.repos.config.get();
    const now = deps.clock.now();
    const day = now.toISOString().slice(0, 10);
    const history = await deps.repos.audit.forEntity('INVOICE_JOB', 'pending');
    if (history.some((a) => a.action === ALERT_ACTION && a.timestamp.slice(0, 10) === day)) return { emailed: 0 };
    let emailed = 0;
    const setup = gstReady(config.gst) ? '' : ['', 'The GST settings are incomplete. Open Admin → Configuration → GST and enter the GSTIN and state code (and the supplier address and SAC codes). The pending invoices are then issued automatically.'].join('\n');
    for (const to of config.enquiryAlertEmails) {
      try {
        await deps.email.send({
          to,
          subject: `[RootsLocker] ${items.length} paid payment(s) have no GST invoice yet`,
          text: [`These payments are paid but their GST tax invoice could not be issued. Customers see the invoice button disabled until it is.`, '', ...items.map((i) => `${i.paymentId}: ${i.reason}`), setup].join('\n'),
        });
        emailed++;
      } catch {
        /* one bad address must not stop the others */
      }
    }
    if (emailed) await deps.repos.audit.add({ id: `invoice-pending-${day}`, actorId: 'system', actorType: 'SYSTEM', action: ALERT_ACTION, entityType: 'INVOICE_JOB', entityId: 'pending', newValue: { count: items.length, emailed }, timestamp: now.toISOString() });
    return { emailed };
  } catch (err) {
    logger.error('invoice alert failed', { err });
    return { emailed: 0 };
  }
}

export interface PendingInvoice { paymentId: string; id: string; reason: string }

/** Every paid (or refunded) payment that still has no invoice. */
export async function paymentsWithoutInvoice(deps: Deps): Promise<Payment[]> {
  const out: Payment[] = [];
  for (const status of RECEIPT_STATUSES) {
    let cursor: string | undefined;
    do {
      const page = await deps.repos.payments.listByStatus(status, { limit: 100, cursor });
      for (const p of page.items) if (!(await deps.repos.invoices.get(p.id))) out.push(p);
      cursor = page.nextCursor;
    } while (cursor);
  }
  return out;
}

/**
 * Daily job, and also run when the GST settings are saved: issues the invoice for every paid payment that has none
 * (the number comes from the same sequence, so nothing is skipped or reused). Whatever still cannot be issued is
 * e-mailed to the staff alert addresses (once a day). `apply: false` only reports what it would do.
 */
export async function retryPendingInvoices(deps: Deps, opts: { apply?: boolean } = {}) {
  const apply = opts.apply ?? true;
  const config = await deps.repos.config.get();
  const ready = gstReady(config.gst);
  const pending = await paymentsWithoutInvoice(deps);
  const issued: string[] = [];
  const failed: PendingInvoice[] = [];
  for (const p of pending) {
    if (!ready) { failed.push({ paymentId: p.paymentId, id: p.id, reason: 'GST settings are incomplete' }); continue; }
    if (!apply) continue;
    try {
      await issueInvoiceForPayment(deps, p);
      issued.push(p.paymentId);
    } catch (err) {
      failed.push({ paymentId: p.paymentId, id: p.id, reason: (err as Error).message });
    }
  }
  const alerted = apply && failed.length ? (await alertInvoicesPending(deps, failed)).emailed : 0;
  return { ready, pending: pending.map((p) => p.paymentId), issued, failed, alerted };
}

const SUPPLY_LABEL = {
  EXPORT: 'Export, zero-rated under LUT',
  INTRA_STATE: 'Intra-state supply (CGST + SGST)',
  INTER_STATE: 'Inter-state supply (IGST)',
  MIXED: 'Taxed line by line',
} as const;

/** The tax status printed under each line (adviser: show each line's tax status; one invoice can carry several). */
const LINE_STATUS_LABEL: Record<LineTaxStatus, string> = {
  INTRA_STATE: 'CGST + SGST',
  INTER_STATE: 'IGST',
  EXPORT: 'Zero-rated export under LUT',
  PURE_AGENT: 'Pure agent, outside GST',
  NOT_TAXED: 'No GST',
};
const EXPORT_WORDING = 'Supply meant for export under LUT without payment of IGST';
const hasExport = (inv: Invoice) => inv.series === 'E' || inv.supply === 'EXPORT' || inv.lines.some((l) => l.taxStatus === 'EXPORT');
const BASIS_LABEL = {
  QUOTATION_TAX_LINES: 'GST as charged on the quotation',
  INCLUSIVE_RATES: 'Prices include GST at the rates shown',
  ZERO_RATED_EXPORT: 'Zero-rated export of services',
} as const;

/** Splits text into lines of at most `width` characters at spaces (a longer word is cut). */
function wrapText(text: string, width: number): string[] {
  const out: string[] = [];
  let cur = '';
  for (const word of text.split(/\s+/)) {
    const next = cur ? `${cur} ${word}` : word;
    if (next.length <= width) cur = next;
    else { if (cur) out.push(cur); cur = word.slice(0, width); }
  }
  if (cur) out.push(cur);
  return out.length ? out : [''];
}

/** The invoice as a PDF (A4): logo, supplier and customer details, supply, lines with SAC and tax, totals, amount in words. */
export function buildInvoicePdf(inv: Invoice): Buffer {
  const doc = new PdfDocument();
  const L = 40;
  const R = doc.pageWidth - 40;
  let y = 44;
  drawLogo(doc, L, y - 6, 36);
  doc.text('TAX INVOICE', R, y + 6, { size: 15, bold: true, align: 'right' });
  doc.text(hasExport(inv) ? EXPORT_WORDING : '', R, y + 20, { size: 7.5, gray: 0.4, align: 'right' });
  y += 52;
  doc.rule(L, R, y);
  y += 16;

  // Supplier (left) and invoice details (right)
  doc.text(inv.supplier.legalName, L, y, { size: 11, bold: true });
  doc.text('Invoice no.', 340, y, { size: 8.5, gray: 0.4 });
  doc.text(inv.invoiceNumber, 400, y, { size: 10, bold: true });
  y += 13;
  const addr = inv.supplier.address && !/TO BE CONFIGURED/i.test(inv.supplier.address) ? inv.supplier.address : '';
  let ay = y;
  for (const line of addr ? addr.split(/\n|, (?=[A-Z0-9])/).slice(0, 4) : []) { doc.text(line.trim(), L, ay, { size: 8.5, gray: 0.3 }); ay += 11; }
  doc.text(`GSTIN: ${inv.supplier.gstin}`, L, ay, { size: 9 });
  ay += 11;
  doc.text(inv.supplier.email, L, ay, { size: 8.5, gray: 0.3 });
  doc.text('Date', 340, y, { size: 8.5, gray: 0.4 });
  doc.text(new Date(inv.issuedAt).toISOString().slice(0, 10), 400, y, { size: 9 });
  y += 13;
  doc.text('Order', 340, y, { size: 8.5, gray: 0.4 });
  doc.text(inv.orderNumber, 400, y, { size: 9 });
  y += 13;
  doc.text('Payment', 340, y, { size: 8.5, gray: 0.4 });
  doc.text(inv.paymentRef, 400, y, { size: 9 });
  y = Math.max(y, ay) + 18;
  doc.rule(L, R, y);
  y += 16;

  // Customer
  doc.text('Billed to', L, y, { size: 8.5, gray: 0.4 });
  doc.text('Place of supply', 340, y, { size: 8.5, gray: 0.4 });
  y += 13;
  doc.text(inv.customer.name, L, y, { size: 10, bold: true });
  doc.text(inv.placeOfSupply, 340, y, { size: 9 });
  y += 12;
  doc.text(inv.customer.email, L, y, { size: 8.5, gray: 0.3 });
  doc.text(SUPPLY_LABEL[inv.supply], 340, y, { size: 8.5, gray: 0.3 });
  y += 11;
  if (inv.customer.address) { doc.text(inv.customer.address.slice(0, 70), L, y, { size: 8.5, gray: 0.3 }); y += 11; }
  doc.text(`Country: ${inv.customer.country}${inv.customer.lockerId ? `  |  Locker ${inv.customer.lockerId}` : ''}`, L, y, { size: 8.5, gray: 0.3 });
  y += 24;

  // Lines: CGST, SGST and IGST columns, as one invoice can carry lines taxed in Kerala, in another state and exports.
  const cols = { desc: L, sac: 210, taxable: 308, rate: 340, cgst: 392, sgst: 442, igst: 492, total: R };
  const head = (t: string, x: number, right = true) => doc.text(t, x, y, { size: 8, bold: true, gray: 0.3, align: right ? 'right' : 'left' });
  head('Description', cols.desc, false);
  head('SAC/HSN', cols.sac, false);
  head('Taxable', cols.taxable);
  head('Rate', cols.rate);
  head('CGST', cols.cgst);
  head('SGST', cols.sgst);
  head('IGST', cols.igst);
  head('Total', cols.total);
  y += 6;
  doc.rule(L, R, y);
  y += 14;
  const num = (v: number, x: number, bold = false) => doc.text(inr(v), x, y, { size: 8.5, bold, align: 'right' });
  for (const l of inv.lines) {
    if (y > doc.pageHeight - 220) { doc.addPage(); y = 60; }
    const maxChars = 34;
    const [first, ...more] = wrapText(l.description, maxChars);
    doc.text(first ?? '', cols.desc, y, { size: 9 });
    doc.text(l.sac, cols.sac, y, { size: 9 });
    num(l.taxableValue, cols.taxable);
    doc.text(`${l.ratePct}%`, cols.rate, y, { size: 8.5, align: 'right' });
    num(l.cgst, cols.cgst);
    num(l.sgst, cols.sgst);
    num(l.igst, cols.igst);
    num(l.total, cols.total);
    // Long descriptions (the pure agent wording) continue below, then the line's tax status and place of supply.
    for (const rest of more.slice(0, 2)) { y += 11; doc.text(rest, cols.desc, y, { size: 9 }); }
    if (l.taxStatus) {
      y += 10;
      const pos = l.placeOfSupply ? `  |  Place of supply ${l.placeOfSupply}` : '';
      doc.text(`${LINE_STATUS_LABEL[l.taxStatus]}${pos}`, cols.desc + 6, y, { size: 7, gray: 0.45 });
    }
    y += 15;
  }
  doc.rule(L, R, y - 6);
  y += 8;
  doc.text('Total', cols.desc, y, { size: 10, bold: true });
  num(inv.totals.taxable, cols.taxable, true);
  num(inv.totals.cgst, cols.cgst, true);
  num(inv.totals.sgst, cols.sgst, true);
  num(inv.totals.igst, cols.igst, true);
  doc.text(inr(inv.totals.total), cols.total, y, { size: 10, bold: true, align: 'right' });
  y += 26;
  doc.text('Invoice value (INR)', L, y, { size: 12, bold: true });
  doc.text(`INR ${inr(inv.totals.total)}`, R, y, { size: 12, bold: true, align: 'right' });
  y += 16;
  doc.text(rupeesInWords(inv.totals.total), L, y, { size: 9 });
  y += 16;
  if (inv.charged.currency !== 'INR') {
    doc.text(`Charged to the customer: ${plain(inv.charged.amount, inv.charged.currency)} at 1 ${inv.charged.currency} = INR ${inv.exchangeRate}`, L, y, { size: 8.5, gray: 0.3 });
    y += 13;
  }
  doc.text(`Tax basis: ${BASIS_LABEL[inv.taxBasis]}`, L, y, { size: 8.5, gray: 0.3 });
  y += 13;
  if (hasExport(inv)) { doc.text(`${EXPORT_WORDING}${inv.lutNumber ? ` (LUT ARN ${inv.lutNumber})` : ''}.`, L, y, { size: 8.5, gray: 0.3 }); y += 13; }
  if (inv.notes) for (const line of inv.notes.split(/\n/).slice(0, 5)) { doc.text(line.slice(0, 110), L, y, { size: 8.5, gray: 0.3 }); y += 11; }
  y += 14;
  doc.text('This is a computer-generated invoice and needs no signature.', L, y, { size: 8, gray: 0.45 });
  return doc.build({ title: `Tax invoice ${inv.invoiceNumber}`, author: inv.supplier.legalName, created: new Date(inv.issuedAt) });
}

export function invoiceFile(inv: Invoice) {
  return { filename: `RootsLocker-invoice-${inv.invoiceNumber.replace(/\//g, '-')}.pdf`, contentType: 'application/pdf', invoiceNumber: inv.invoiceNumber, contentBase64: buildInvoicePdf(inv).toString('base64') };
}

/** The customer's tax invoice for one of their payments (issued on first request if it was not issued when the payment was made). */
export async function customerInvoice(deps: Deps, userId: string, paymentId: string) {
  const payment = await deps.repos.payments.getOwned(paymentId, userId, 'Payment');
  return invoiceFile(await issueInvoiceForPayment(deps, payment));
}

/** Staff: invoices newest first. */
export async function listInvoices(deps: Deps, opts: { limit?: number; cursor?: string } = {}) {
  return deps.repos.invoices.listAll(opts);
}

export async function adminInvoiceFile(deps: Deps, id: string) {
  return invoiceFile(await deps.repos.invoices.getOrThrow(id, 'Invoice'));
}
