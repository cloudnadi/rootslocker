import { customerFacingLines, DEFAULT_CONFIG, type AuditLogEntry, type Quotation } from '@rootslocker/shared';
import { AppError } from '../lib/errors';
import { drawLogo, NAVY, ORANGE } from '../lib/letterhead';
import { PdfDocument, textWidth } from '../lib/pdf';
import type { Deps } from './context';
import { indianDate } from './invoices';
import { plain } from './receipts';

const SUBJECT_LABEL: Record<Quotation['subjectType'], string> = {
  SHOPPING_REQUEST: 'Personal shopping',
  SHIPMENT: 'International shipping',
  STORE_ORDER: 'Store order',
  GIFT_ORDER: 'Gift hamper',
};

const STATUS_LABEL: Record<Quotation['status'], string> = {
  DRAFT: 'Draft',
  SENT: 'Awaiting approval',
  APPROVED: 'Approved',
  CHANGES_REQUESTED: 'Changes requested',
  EXPIRED: 'Expired',
  SUPERSEDED: 'Replaced by a newer quotation',
  CANCELLED: 'Cancelled',
};

const inr = (minor: number) => `INR ${(minor / 100).toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

/** When the quotation last went to the customer, from its history. */
const lastSentAt = (history: AuditLogEntry[]) =>
  history.filter((h) => h.action === 'quotation.sent').map((h) => h.timestamp).sort().at(-1);

/** Whether the customer ever received it: every status after DRAFT means so, except a draft that was cancelled unsent. */
export function wasSentToCustomer(q: Pick<Quotation, 'status'>, history: AuditLogEntry[]): boolean {
  if (q.status === 'DRAFT') return false;
  return q.status !== 'CANCELLED' || lastSentAt(history) !== undefined;
}

/** Splits text into lines no wider than `width` points, keeping its own line breaks (a longer word is cut). */
function wrap(text: string, width: number, size: number): string[] {
  const out: string[] = [];
  for (const paragraph of text.split(/\r?\n/)) {
    let cur = '';
    for (let word of paragraph.split(/\s+/).filter(Boolean)) {
      const next = cur ? `${cur} ${word}` : word;
      if (textWidth(next, size) <= width) { cur = next; continue; }
      if (cur) out.push(cur);
      while (textWidth(word, size) > width) {
        let n = word.length - 1;
        while (n > 1 && textWidth(word.slice(0, n), size) > width) n--;
        out.push(word.slice(0, n));
        word = word.slice(n);
      }
      cur = word;
    }
    if (cur) out.push(cur);
  }
  return out;
}

export interface QuotationPdfData {
  company: { legalName: string; registeredAddress: string; supportEmail: string };
  customer?: { name: string; email: string; lockerId?: string };
  quotation: Quotation;
  sentAt?: string;
  /** Allowed difference between the quoted and the billed shop price (Personal Shopper quotations). */
  priceTolerancePct: number;
}

/** A quotation as the customer sees it: the same combined lines and notes, without staff codes or duty staff notes. */
export function buildQuotationPdf(d: QuotationPdfData): Buffer {
  const doc = new PdfDocument();
  const { quotation: q } = d;
  const L = 44;
  const R = doc.pageWidth - 44;
  const bottom = doc.pageHeight - 60;
  let y = 104;
  const room = (height: number) => { if (y + height > bottom) { doc.addPage(); y = 60; } };
  const paragraph = (text: string, size = 8.5, gray = 0.35) => {
    for (const line of wrap(text, R - L, size)) { room(12); doc.text(line, L, y, { size, gray }); y += size + 3; }
  };
  const heading = (text: string) => { room(40); doc.text(text, L, y, { size: 9.5, bold: true, rgb: NAVY }); y += 14; };

  drawLogo(doc, L, 32, 46);
  doc.text('QUOTATION', R, 50, { size: 14, bold: true, align: 'right', rgb: NAVY });
  doc.text(q.quotationNumber, R, 66, { size: 10, align: 'right' });
  doc.rect(L, 84, R - L, 2.5, ORANGE);

  // Company on the left, dates and status on the right
  doc.text(d.company.legalName, L, y, { size: 10, bold: true });
  let left = y + 12;
  const configured = d.company.registeredAddress && !/TO BE CONFIGURED/i.test(d.company.registeredAddress);
  if (configured) for (const line of wrap(d.company.registeredAddress, 290, 8.5).slice(0, 4)) { doc.text(line, L, left, { size: 8.5, gray: 0.35 }); left += 11; }
  doc.text(d.company.supportEmail, L, left, { size: 8.5, gray: 0.35 });
  let right = y;
  const meta: [string, string | undefined][] = [
    ['Date', indianDate(d.sentAt ?? q.createdAt)],
    ['Valid until', q.validUntil && indianDate(q.validUntil)],
    ['Status', STATUS_LABEL[q.status]],
    ['For', SUBJECT_LABEL[q.subjectType]],
  ];
  for (const [label, value] of meta) {
    if (!value) continue;
    doc.text(label, 352, right, { size: 8.5, gray: 0.4 });
    doc.text(value, 412, right, { size: 9 });
    right += 12;
  }
  y = Math.max(left + 11, right) + 10;

  if (d.customer) {
    doc.rule(L, R, y);
    y += 16;
    doc.text('Prepared for', L, y, { size: 8.5, gray: 0.4 });
    y += 13;
    doc.text(d.customer.name, L, y, { size: 10, bold: true });
    y += 12;
    doc.text([d.customer.email, d.customer.lockerId && `Locker ${d.customer.lockerId}`].filter(Boolean).join('  |  '), L, y, { size: 8.5, gray: 0.35 });
    y += 20;
  }

  doc.rect(L, y, R - L, 20, NAVY);
  doc.text('Description', L + 8, y + 13.5, { size: 9, bold: true, rgb: [1, 1, 1] });
  doc.text('Amount', R - 8, y + 13.5, { size: 9, bold: true, align: 'right', rgb: [1, 1, 1] });
  y += 35;
  customerFacingLines(q.lines).forEach((l, i) => {
    const label = l.estimated && !/estimate/i.test(l.label) ? `${l.label} (estimate)` : l.label;
    const parts = wrap(label, R - L - 130, 9.5);
    const height = parts.length * 12 + 6;
    room(height);
    if (i % 2 === 1) doc.rect(L, y - 12, R - L, height, [0.96, 0.97, 0.98]);
    parts.forEach((p, j) => doc.text(p, L + 8, y + j * 12, { size: 9.5 }));
    doc.text(inr(l.amount), R - 8, y, { size: 9.5, align: 'right' });
    y += height;
  });
  room(60);
  doc.rule(L, R, y - 4);
  y += 16;
  doc.rect(282, y - 15, R - 282, 23, [1, 0.95, 0.88]);
  doc.text('Total payable', 290, y, { size: 11, bold: true });
  doc.text(inr(q.totalBase), R - 8, y, { size: 11, bold: true, align: 'right' });
  y += 22;
  if (q.displayCurrency !== 'INR') {
    doc.text(`Customer total: ${plain(q.totalDisplay, q.displayCurrency)} (1 ${q.displayCurrency} = INR ${q.exchangeRate})`, R - 8, y, { size: 9, align: 'right', gray: 0.35 });
    y += 16;
  }
  y += 8;

  const terms = q.shipmentTerms;
  const size = terms?.packageDimensions;
  const shipping = [
    terms?.carrierCode && `Carrier: ${[terms.carrierCode, terms.serviceLevel].filter(Boolean).join(' ').replace(/_/g, ' ')}`,
    terms?.estimatedDeliveryDays && `Delivery estimate: ${terms.estimatedDeliveryDays.min} to ${terms.estimatedDeliveryDays.max} days`,
    size && `Package size: ${size.lengthCm} x ${size.widthCm} x ${size.heightCm} cm`,
  ].filter((s): s is string => !!s);
  if (shipping.length) {
    heading('Shipping');
    for (const line of shipping) paragraph(line, 9, 0.2);
    y += 10;
  }

  // Paid by the recipient on arrival: kept apart from the total. Confidence, source and staff note are never printed.
  const duty = q.dutyEstimate;
  if (duty && duty.status !== 'NO_RULE') {
    heading('Estimated import duty & taxes at destination');
    const row = (label: string, local: number, inrMinor: number, bold = false) => {
      room(13);
      doc.text(label, L, y, { size: 9, bold });
      doc.text(`${duty.currency ?? ''} ${local.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`.trim(), R - 110, y, { size: 9, bold, align: 'right' });
      doc.text(inr(inrMinor), R - 8, y, { size: 9, bold, align: 'right' });
      y += 13;
    };
    if (duty.status === 'INCLUDED') paragraph('Included in the shipping price: nothing more to pay on arrival.', 9, 0.2);
    else if (duty.status === 'NO_VALUE') paragraph('We could not estimate import charges because the declared value of your packages is missing.', 9, 0.2);
    else {
      for (const l of duty.lines) row(l.label, l.amountLocal, l.amountInr);
      if (duty.status === 'ESTIMATED') row('Approximate amount paid on arrival', duty.totalLocal, duty.totalInr, true);
      else paragraph('Likely nothing to pay on arrival', 9, 0.2);
      for (const reason of duty.reasons) paragraph(reason);
    }
    paragraph('Not charged by RootsLocker and not included in the total above. Customs decide the final amount when the parcel arrives, and it is paid to the carrier or customs by the recipient. Based on the declared value of your packages.');
    y += 10;
  }

  if (q.notesToCustomer?.trim()) {
    heading('Notes from our team');
    paragraph(q.notesToCustomer, 9, 0.2);
    y += 10;
  }

  heading('Please note');
  if (q.subjectType === 'SHOPPING_REQUEST') {
    paragraph(`Product prices are the shop prices including GST, as we expect them. The shop's final bill may differ by up to ±${d.priceTolerancePct}%: the difference is added to or deducted from your final bill (the shipping quotation for these items). If a shop asks more than ${d.priceTolerancePct}% above this quote, we ask you before buying.`);
  }
  if (q.lines.some((l) => l.code === 'PRICE_ADJUSTMENT')) {
    paragraph('Personal Shopper price difference: what the shops actually billed (GST included) compared with the product price you paid on your shopping quotation. A higher bill is added here, a lower bill is deducted.');
  }
  paragraph('This is a quotation, not a tax invoice. All amounts are billed in Indian Rupees (INR).');

  const footer = `${d.company.legalName} - ${d.company.supportEmail}`;
  doc.text(footer, (doc.pageWidth - textWidth(footer, 7.5)) / 2, doc.pageHeight - 28, { size: 7.5, gray: 0.5 });
  return doc.build({ title: `Quotation ${q.quotationNumber}`, author: d.company.legalName, created: new Date(d.sentAt ?? q.createdAt) });
}

/** Staff: a quotation that was sent to its customer, as a PDF to download. Refused for one the customer never received. */
export async function adminQuotationFile(deps: Deps, id: string) {
  const q = await deps.repos.quotations.getOrThrow(id, 'Quotation');
  const [user, history, config] = await Promise.all([deps.repos.users.get(q.userId), deps.repos.audit.forEntity('QUOTATION', q.id), deps.repos.config.get()]);
  if (!wasSentToCustomer(q, history)) throw new AppError(409, 'QUOTATION_NOT_SENT', 'This quotation was not sent to the customer, so there is nothing to download.');
  const expired = q.status === 'SENT' && !!q.validUntil && q.validUntil < deps.clock.now().toISOString();
  const pdf = buildQuotationPdf({
    company: { legalName: config.business.legalName, registeredAddress: config.business.registeredAddress, supportEmail: config.business.supportEmail },
    customer: user ? { name: user.fullName, email: user.email, lockerId: user.lockerId } : undefined,
    quotation: expired ? { ...q, status: 'EXPIRED' } : q,
    sentAt: lastSentAt(history),
    priceTolerancePct: config.personalShopperPriceTolerancePct ?? DEFAULT_CONFIG.personalShopperPriceTolerancePct,
  });
  return { filename: `RootsLocker-quotation-${q.quotationNumber}.pdf`, contentType: 'application/pdf', contentBase64: pdf.toString('base64') };
}
