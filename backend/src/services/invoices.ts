import {
  computeInvoiceTax,
  financialYear,
  formatInvoiceNumber,
  gstReady,
  rupeesInWords,
  stateCodeFromName,
  supplyType,
  type Invoice,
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

const inr = (paise: number) => `${(paise / 100).toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
const SYSTEM: Actor = { type: 'SYSTEM', id: 'system:invoices' };

/** What the customer paid for: the quotation's lines, else the order's items, else one line for the order. */
export function invoiceInputLines(order: Order, quotation?: Quotation): TaxInputLine[] {
  if (quotation) return quotation.lines.map((l) => ({ code: l.code, description: l.label, amount: l.amount }));
  if (order.items?.length) return order.items.map((i) => ({ code: 'PRODUCT' as const, description: i.quantity > 1 ? `${i.description} x ${i.quantity}` : i.description, amount: i.unitPriceInr * i.quantity }));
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

  const [order, profile, addresses] = await Promise.all([
    deps.repos.orders.getOrThrow(payment.orderId, 'Order'),
    deps.repos.users.getOrThrow(payment.userId, 'Profile'),
    deps.repos.addresses.listAllByOwner(payment.userId),
  ]);
  const quotation = order.quotationId ? await deps.repos.quotations.get(order.quotationId) : undefined;
  const home = addresses.find((a) => a.isDefault && a.country === profile.country) ?? addresses.find((a) => a.country === profile.country);
  const customerState = profile.country === 'IN' ? stateCodeFromName(home?.region) : undefined;
  const { supply, placeOfSupply } = supplyType({ country: profile.country, stateCode: customerState }, config.gst.stateCode);
  const tax = computeInvoiceTax(invoiceInputLines(order, quotation && quotation.userId === payment.userId ? quotation : undefined), config.gst, supply);

  const issuedAt = deps.clock.now();
  const fy = financialYear(issuedAt);
  const sequence = await deps.repos.invoices.nextSequence(fy);
  const invoice: Invoice = {
    id: payment.id,
    invoiceNumber: formatInvoiceNumber(config.gst.invoicePrefix, fy, sequence),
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
      name: profile.fullName,
      email: profile.email,
      lockerId: profile.lockerId,
      country: profile.country,
      ...(customerState ? { stateCode: customerState } : {}),
      ...(home ? { address: [home.line1, home.line2, home.city, home.region, home.postalCode].filter(Boolean).join(', ') } : {}),
    },
    supply,
    placeOfSupply,
    taxBasis: tax.basis,
    lines: tax.lines,
    totals: tax.totals,
    charged: payment.amount,
    exchangeRate: order.exchangeRate,
    ...(supply === 'EXPORT' && tax.basis === 'ZERO_RATED_EXPORT' && config.gst.lutNumber ? { lutNumber: config.gst.lutNumber } : {}),
    ...(config.gst.invoiceNotes ? { notes: config.gst.invoiceNotes } : {}),
    createdAt: issuedAt.toISOString(),
    updatedAt: issuedAt.toISOString(),
    version: 1,
  };
  const saved = await deps.repos.invoices.create(invoice);
  await audit(deps, actor, 'invoice.issued', { type: 'INVOICE', id: invoice.id, userId: invoice.userId }, undefined, { invoiceNumber: invoice.invoiceNumber, total: invoice.totals.total, supply, basis: tax.basis });
  return saved;
}

/** Called when a payment is marked paid. A failure must never undo the payment, so it is only logged; the invoice is issued on first request instead. */
export async function tryIssueInvoice(deps: Deps, payment: Payment) {
  try {
    await issueInvoiceForPayment(deps, payment);
  } catch (err) {
    if (err instanceof GstNotConfiguredError) logger.warn('invoice not issued: GST settings incomplete', { paymentId: payment.id });
    else logger.error('invoice issue failed', { paymentId: payment.id, err });
  }
}

const SUPPLY_LABEL = { EXPORT: 'Export of services', INTRA_STATE: 'Intra-state supply (CGST + SGST)', INTER_STATE: 'Inter-state supply (IGST)' } as const;
const BASIS_LABEL = {
  QUOTATION_TAX_LINES: 'GST as charged on the quotation',
  INCLUSIVE_RATES: 'Prices include GST at the rates shown',
  ZERO_RATED_EXPORT: 'Zero-rated export of services',
} as const;

/** The invoice as a PDF (A4): logo, supplier and customer details, supply, lines with SAC and tax, totals, amount in words. */
export function buildInvoicePdf(inv: Invoice): Buffer {
  const doc = new PdfDocument();
  const L = 40;
  const R = doc.pageWidth - 40;
  let y = 44;
  drawLogo(doc, L, y - 6, 36);
  doc.text('TAX INVOICE', R, y + 6, { size: 15, bold: true, align: 'right' });
  doc.text(inv.supply === 'EXPORT' && inv.lutNumber ? 'Supply meant for export under LUT, without payment of IGST' : '', R, y + 20, { size: 7.5, gray: 0.4, align: 'right' });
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

  // Lines
  const intra = inv.supply === 'INTRA_STATE';
  const cols = intra
    ? { desc: L, sac: 246, taxable: 334, rate: 342, cgst: 420, sgst: 486, total: R }
    : { desc: L, sac: 252, taxable: 360, rate: 384, cgst: 0, sgst: 0, igst: 458, total: R };
  const head = (t: string, x: number, right = true) => doc.text(t, x, y, { size: 8, bold: true, gray: 0.3, align: right ? 'right' : 'left' });
  head('Description', cols.desc, false);
  head('SAC', cols.sac, false);
  head('Taxable (INR)', cols.taxable);
  head('Rate', cols.rate + 24);
  if (intra) { head('CGST', cols.cgst); head('SGST', cols.sgst); } else head('IGST', cols.igst!);
  head('Total (INR)', cols.total);
  y += 6;
  doc.rule(L, R, y);
  y += 14;
  for (const l of inv.lines) {
    if (y > doc.pageHeight - 220) { doc.addPage(); y = 60; }
    const maxChars = intra ? 38 : 44;
    doc.text(l.description.length > maxChars ? `${l.description.slice(0, maxChars - 1)}...` : l.description, cols.desc, y, { size: 9 });
    doc.text(l.sac, cols.sac, y, { size: 9 });
    doc.text(inr(l.taxableValue), cols.taxable, y, { size: 9, align: 'right' });
    doc.text(`${l.ratePct}%`, cols.rate + 24, y, { size: 9, align: 'right' });
    if (intra) { doc.text(inr(l.cgst), cols.cgst, y, { size: 9, align: 'right' }); doc.text(inr(l.sgst), cols.sgst, y, { size: 9, align: 'right' }); } else doc.text(inr(l.igst), cols.igst!, y, { size: 9, align: 'right' });
    doc.text(inr(l.total), cols.total, y, { size: 9, align: 'right' });
    y += 15;
  }
  doc.rule(L, R, y - 6);
  y += 8;
  doc.text('Total', cols.desc, y, { size: 10, bold: true });
  doc.text(inr(inv.totals.taxable), cols.taxable, y, { size: 9, bold: true, align: 'right' });
  if (intra) { doc.text(inr(inv.totals.cgst), cols.cgst, y, { size: 9, bold: true, align: 'right' }); doc.text(inr(inv.totals.sgst), cols.sgst, y, { size: 9, bold: true, align: 'right' }); } else doc.text(inr(inv.totals.igst), cols.igst!, y, { size: 9, bold: true, align: 'right' });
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
  if (inv.lutNumber) { doc.text(`Export under Letter of Undertaking (LUT): ${inv.lutNumber}`, L, y, { size: 8.5, gray: 0.3 }); y += 13; }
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
