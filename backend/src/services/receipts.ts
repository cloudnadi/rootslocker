import { CURRENCY_DECIMALS, customerFacingLines, type CurrencyCode, type Order, type Payment, type Quotation } from '@rootslocker/shared';
import { notFound } from '../lib/errors';
import { drawLogo } from '../lib/letterhead';
import { PdfDocument } from '../lib/pdf';
import type { Deps } from './context';

/** Payments that have money behind them. A receipt for a pending or failed payment would be misleading. */
export const RECEIPT_STATUSES = ['PAID', 'REFUNDED', 'PARTIALLY_REFUNDED'] as const;

const inr = (minor: number) => `INR ${(minor / 100).toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
/** "GBP 1,234.50": the code instead of a symbol, because the PDF's standard fonts cannot draw every currency sign. */
export const plain = (minor: number, currency: CurrencyCode) => {
  const d = CURRENCY_DECIMALS[currency];
  return `${currency} ${(minor / 10 ** d).toLocaleString('en-GB', { minimumFractionDigits: d, maximumFractionDigits: d })}`;
};
const dateTime = (iso?: string) => (iso ? new Date(iso).toISOString().replace('T', ' ').slice(0, 16) + ' UTC' : '-');

export interface ReceiptData {
  company: { legalName: string; registeredAddress: string; supportEmail: string };
  customer: { name: string; email: string; lockerId?: string };
  payment: Payment;
  order: Order;
  quotation?: Quotation;
}

/** Lines to print: a quotation's lines (INR; handling folded into shipping, as the customer saw them), else the order's items; then any offer and credit as negative lines. */
export function receiptLines(order: Order, quotation?: Quotation): { description: string; amountInr: number; tax: boolean }[] {
  const offer = [
    ...(order.offer && order.offer.status !== 'RELEASED' ? [{ description: order.offer.label, amountInr: -order.offer.discountInr, tax: false }] : []),
    // GST is charged on the value after the discount, so the GST on the discount comes off too.
    ...(order.offer && order.offer.status !== 'RELEASED' && order.offer.taxReliefInr ? [{ description: 'GST on the discount', amountInr: -order.offer.taxReliefInr, tax: true }] : []),
    ...(order.credit && order.credit.status !== 'RELEASED' ? [{ description: 'RootsLocker Credit', amountInr: -order.credit.amountInr, tax: false }] : []),
  ];
  if (quotation) return [...customerFacingLines(quotation.lines).map((l) => ({ description: l.label, amountInr: l.amount, tax: l.code === 'TAX' })), ...offer];
  return [...(order.items ?? []).map((i) => ({ description: i.quantity > 1 ? `${i.description} x ${i.quantity}` : i.description, amountInr: i.unitPriceInr * i.quantity, tax: false })), ...offer];
}

/** The receipt as a PDF: company details, payment and order references, lines, tax, totals, currency and date. */
export function buildReceiptPdf(d: ReceiptData): Buffer {
  const doc = new PdfDocument();
  const L = 48;
  const R = doc.pageWidth - 48;
  let y = 96;
  drawLogo(doc, L, 30, 44);
  const { payment: p, order: o } = d;
  const configured = d.company.registeredAddress && !/TO BE CONFIGURED/i.test(d.company.registeredAddress);

  doc.text(d.company.legalName, L, y, { size: 16, bold: true });
  y += 16;
  if (configured) for (const line of d.company.registeredAddress.split(/\n|, (?=[A-Z0-9])/).slice(0, 4)) { doc.text(line.trim(), L, y, { size: 9, gray: 0.35 }); y += 12; }
  doc.text(d.company.supportEmail, L, y, { size: 9, gray: 0.35 });
  doc.text('PAYMENT RECEIPT', R, 56, { size: 14, bold: true, align: 'right' });
  doc.text(p.paymentId, R, 72, { size: 10, align: 'right' });
  y += 26;
  doc.rule(L, R, y);
  y += 22;

  const pair = (label: string, value: string, x = L, w = 70) => {
    doc.text(label, x, y, { size: 9, gray: 0.4 });
    doc.text(value, x + w, y, { size: 10 });
  };
  pair('Payment ID', p.paymentId);
  pair('Date paid', dateTime(p.paidAt ?? p.updatedAt), 300, 62);
  y += 16;
  pair('Order', o.orderNumber);
  pair('Status', p.status.replace('_', ' ').toLowerCase(), 300, 62);
  y += 16;
  pair('Billed to', d.customer.name);
  pair('Method', p.provider.toLowerCase().replace(/^./, (c) => c.toUpperCase()), 300, 62);
  y += 16;
  pair('Email', d.customer.email);
  if (p.providerPaymentId) pair('Reference', p.providerPaymentId, 300, 62);
  y += 16;
  if (d.customer.lockerId) { pair('Locker ID', d.customer.lockerId); y += 16; }
  y += 8;

  doc.text('Items and services', L, y, { size: 11, bold: true });
  doc.text('Amount (INR)', R, y, { size: 9, gray: 0.4, align: 'right' });
  y += 8;
  doc.rule(L, R, y);
  y += 16;
  const lines = receiptLines(o, d.quotation);
  const items = lines.filter((l) => !l.tax);
  const taxes = lines.filter((l) => l.tax);
  for (const l of items) {
    if (y > doc.pageHeight - 140) { doc.addPage(); y = 60; }
    doc.text(l.description.slice(0, 80), L, y, { size: 10 });
    doc.text(inr(l.amountInr), R, y, { size: 10, align: 'right' });
    y += 16;
  }
  doc.rule(L, R, y - 6);
  y += 8;
  const subtotal = items.reduce((s, l) => s + l.amountInr, 0);
  doc.text('Subtotal', L, y, { size: 10 });
  doc.text(inr(subtotal), R, y, { size: 10, align: 'right' });
  y += 16;
  if (taxes.length) {
    for (const t of taxes) { doc.text(t.description, L, y, { size: 10 }); doc.text(inr(t.amountInr), R, y, { size: 10, align: 'right' }); y += 16; }
  } else {
    doc.text('Tax', L, y, { size: 10 });
    doc.text('No tax line on this payment', R, y, { size: 10, align: 'right', gray: 0.4 });
    y += 16;
  }
  doc.text('Total (INR)', L, y, { size: 10, bold: true });
  doc.text(inr(o.baseAmountInr), R, y, { size: 10, bold: true, align: 'right' });
  y += 22;
  doc.rule(L, R, y - 10, 0.5);

  doc.text(`Amount charged (${p.amount.currency})`, L, y, { size: 12, bold: true });
  doc.text(plain(p.amount.amount, p.amount.currency), R, y, { size: 12, bold: true, align: 'right' });
  y += 16;
  if (p.amount.currency !== 'INR') {
    doc.text(`Exchange rate used: 1 ${p.amount.currency} = INR ${o.exchangeRate}`, L, y, { size: 9, gray: 0.4 });
    y += 14;
  }
  if (p.refundedAmount > 0) {
    doc.text('Refunded', L, y, { size: 10 });
    doc.text(plain(p.refundedAmount, p.amount.currency), R, y, { size: 10, align: 'right' });
    y += 16;
  }
  y += 24;
  doc.text('This receipt was generated by RootsLocker for the payment above. Keep it for your records.', L, y, { size: 8.5, gray: 0.45 });
  doc.text('All amounts are billed in INR. Any amount in another currency shown on the website is an approximation only.', L, y + 12, { size: 8.5, gray: 0.45 });
  return doc.build({ title: `Receipt ${p.paymentId}`, author: d.company.legalName, created: new Date(p.paidAt ?? p.updatedAt) });
}

/** The receipt for one of the customer's own payments, ready to download. */
export async function customerReceipt(deps: Deps, userId: string, id: string) {
  const payment = await deps.repos.payments.getOwned(id, userId, 'Payment');
  if (!(RECEIPT_STATUSES as readonly string[]).includes(payment.status)) throw notFound('Receipt');
  const [order, profile, config] = await Promise.all([deps.repos.orders.getOwned(payment.orderId, userId, 'Order'), deps.repos.users.getOrThrow(userId, 'Profile'), deps.repos.config.get()]);
  const quotation = order.quotationId ? await deps.repos.quotations.get(order.quotationId) : undefined;
  const pdf = buildReceiptPdf({
    company: { legalName: config.business.legalName, registeredAddress: config.business.registeredAddress, supportEmail: config.business.supportEmail },
    customer: { name: profile.fullName, email: profile.email, lockerId: profile.lockerId },
    payment,
    order,
    quotation: quotation && quotation.userId === userId ? quotation : undefined,
  });
  return { filename: `RootsLocker-receipt-${payment.paymentId}.pdf`, contentType: 'application/pdf', contentBase64: pdf.toString('base64') };
}
