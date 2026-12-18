import { z } from 'zod';
import { CALCULATOR_SERVICE_KEYS, DUTY_CATEGORY_IDS, DUTY_DISCLAIMER, calculatorContents, dutyCategoryLabel, getCountry, stateNameFromCode, staffShippingQuote, type StaffCalculatorInput, type StaffCalculatorResult } from '@rootslocker/shared';
import { humanRef } from '../lib/ids';
import { drawLogo, NAVY, ORANGE } from '../lib/letterhead';
import { PdfDocument, textWidth } from '../lib/pdf';
import { parse } from '../lib/validation';
import { audit } from './audit';
import type { AdminActor, Deps } from './context';

/**
 * Staff shipping cost calculator (Admin → Operations → Shipping calculator): prices a parcel with every service
 * that applies, from the live configuration, and makes a branded PDF quote. Nothing is saved except an audit
 * entry when a PDF is made, so the team can see which quotes were handed out.
 */

const paise = z.number().int().min(0).max(100_000_000);
const dims = z.object({ lengthCm: z.number().positive().max(300), widthCm: z.number().positive().max(300), heightCm: z.number().positive().max(300) });

export const calculatorInput = z.object({
  country: z.string().length(2),
  billing: z.object({ country: z.string().length(2), state: z.string().max(60).optional(), gstin: z.string().max(15).optional() }).optional(),
  actualWeightKg: z.number().positive().max(100),
  dimensionsCm: dims.optional(),
  optionId: z.string().max(80).optional(),
  carrierChargeOverrideInr: paise.optional(),
  itemCount: z.number().int().min(0).max(500).optional(),
  storageDays: z.number().int().min(0).max(3650).optional(),
  fragileItems: z.number().int().min(0).max(100).optional(),
  productValueInr: paise.optional(),
  domesticShippingInr: paise.optional(),
  localPickups: z.number().int().min(0).max(20).optional(),
  pickupCarrierInr: paise.optional(),
  insuranceInr: paise.optional(),
  declaredValueInr: paise.optional(),
  contents: z.array(z.object({ category: z.enum(DUTY_CATEGORY_IDS), valueInr: paise })).max(20).optional(),
  gift: z.boolean().optional(),
  otherCharges: z.array(z.object({ label: z.string().max(80), amountInr: paise })).max(10).optional(),
  discountInr: paise.optional(),
  selected: z.partialRecord(z.enum(CALCULATOR_SERVICE_KEYS), z.boolean()).optional(),
  applyGst: z.boolean().optional(),
});

const pdfInput = calculatorInput.extend({
  customer: z.object({ name: z.string().trim().max(120).optional(), email: z.string().trim().max(160).optional(), phone: z.string().trim().max(40).optional() }).optional(),
  notes: z.string().max(1000).optional(),
});

export async function calculateShippingCost(deps: Deps, input: unknown): Promise<StaffCalculatorResult> {
  const data = parse(calculatorInput, input) as StaffCalculatorInput;
  const config = await deps.repos.config.get();
  return staffShippingQuote(data, config, { stage: deps.settings.stage, today: deps.clock.now() });
}

const inr = (minor: number) => `INR ${(minor / 100).toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
const day = (d: Date) => d.toISOString().slice(0, 10);
const countryName = (code: string) => getCountry(code)?.name ?? code;

function wrap(text: string, width: number): string[] {
  const out: string[] = [];
  let cur = '';
  for (const word of text.split(/\s+/).filter(Boolean)) {
    const next = cur ? `${cur} ${word}` : word;
    if (next.length <= width) cur = next;
    else { if (cur) out.push(cur); cur = word.slice(0, width); }
  }
  if (cur) out.push(cur);
  return out;
}

export interface QuotePdfData {
  reference: string;
  createdAt: Date;
  validUntil: Date;
  company: { legalName: string; registeredAddress: string; supportEmail: string };
  customer?: { name?: string; email?: string; phone?: string };
  preparedBy?: string;
  notes?: string;
  input: StaffCalculatorInput;
  result: StaffCalculatorResult;
}

/** The quote as a branded A4 PDF: letterhead, parcel details, the selected services, GST and the total. */
export function buildShippingQuotePdf(d: QuotePdfData): Buffer {
  const doc = new PdfDocument();
  const L = 44;
  const R = doc.pageWidth - 44;
  const { input, result } = d;

  // Letterhead: logo left, title right, an orange rule under it.
  drawLogo(doc, L, 32, 46);
  doc.text('SHIPPING COST ESTIMATE', R, 50, { size: 14, bold: true, align: 'right', rgb: NAVY });
  doc.text(d.reference, R, 66, { size: 10, align: 'right' });
  doc.rect(L, 84, R - L, 2.5, ORANGE);
  let y = 104;

  doc.text(d.company.legalName, L, y, { size: 10, bold: true });
  const configured = d.company.registeredAddress && !/TO BE CONFIGURED/i.test(d.company.registeredAddress);
  let ly = y + 12;
  if (configured) for (const line of d.company.registeredAddress.split(/\n|, (?=[A-Z0-9])/).slice(0, 3)) { doc.text(line.trim(), L, ly, { size: 8.5, gray: 0.35 }); ly += 11; }
  doc.text(d.company.supportEmail, L, ly, { size: 8.5, gray: 0.35 });
  ly += 11;

  const meta: [string, string][] = [
    ['Date', day(d.createdAt)],
    ['Valid until', day(d.validUntil)],
    ...(d.preparedBy ? ([['Prepared by', d.preparedBy]] as [string, string][]) : []),
  ];
  let my = y;
  for (const [k, v] of meta) { doc.text(k, 360, my, { size: 8.5, gray: 0.4 }); doc.text(v, 430, my, { size: 9 }); my += 12; }
  y = Math.max(ly, my) + 10;

  // Customer and parcel boxes
  doc.rect(L, y, R - L, 1, [0.85, 0.87, 0.9]);
  y += 18;
  const left: [string, string][] = [];
  if (d.customer?.name) left.push(['Prepared for', d.customer.name]);
  if (d.customer?.email) left.push(['Email', d.customer.email]);
  if (d.customer?.phone) left.push(['Phone', d.customer.phone]);
  const billingText = result.billing.abroad ? countryName(result.billing.country) : ['India', stateNameFromCode(result.billing.state) ?? result.billing.state, result.billing.gstin ? `GSTIN ${result.billing.gstin}` : undefined].filter(Boolean).join(', ');
  left.push(['Billed in', billingText]);
  const o = result.option;
  const contents = calculatorContents(input);
  const declared = input.declaredValueInr || contents.reduce((sum, c) => sum + c.valueInr, 0);
  const dimsText = input.dimensionsCm ? `${input.dimensionsCm.lengthCm} x ${input.dimensionsCm.widthCm} x ${input.dimensionsCm.heightCm} cm` : 'Not given';
  const right: [string, string][] = [
    ['Route', `India (Kerala) to ${countryName(input.country)}`],
    ['Actual weight', `${input.actualWeightKg} kg`],
    ['Dimensions', dimsText],
    ...(o?.chargeableWeightKg ? ([['Chargeable weight', `${o.chargeableWeightKg} kg`]] as [string, string][]) : []),
    ...(o ? ([['Service', o.label]] as [string, string][]) : []),
    ...(o?.transitDays ? ([['Transit (estimate)', `${o.transitDays.min}-${o.transitDays.max} business days`]] as [string, string][]) : []),
    ...(declared ? ([['Declared value', inr(declared)]] as [string, string][]) : []),
  ];
  const rows = Math.max(left.length, right.length);
  for (let i = 0; i < rows; i++) {
    const a = left[i];
    const b = right[i];
    if (a) { doc.text(a[0], L, y, { size: 8.5, gray: 0.4 }); doc.text(a[1].slice(0, 46), L + 72, y, { size: 9.5, bold: i === 0 && !!d.customer?.name }); }
    if (b) { doc.text(b[0], 300, y, { size: 8.5, gray: 0.4 }); doc.text(b[1].slice(0, 42), 388, y, { size: 9.5 }); }
    y += 14;
  }
  y += 12;

  // Services table
  doc.rect(L, y, R - L, 20, NAVY);
  doc.text('Service', L + 8, y + 13.5, { size: 9, bold: true, gray: 1 });
  doc.text('Amount (INR)', R - 8, y + 13.5, { size: 9, bold: true, gray: 1, align: 'right' });
  y += 36;
  const charges = result.lines.filter((l) => l.code !== 'TAX' && l.code !== 'DISCOUNT');
  charges.forEach((l, i) => {
    if (y > doc.pageHeight - 200) { doc.addPage(); y = 60; }
    const parts = wrap(l.label, 82);
    if (i % 2 === 1) doc.rect(L, y - 12, R - L, parts.length * 12 + 6, [0.96, 0.97, 0.98]);
    parts.forEach((p, j) => doc.text(p, L + 8, y + j * 12, { size: 9.5 }));
    doc.text(inr(l.amount), R - 8, y, { size: 9.5, align: 'right' });
    y += parts.length * 12 + 6;
  });
  doc.rule(L, R, y - 4);
  y += 12;
  const total = (label: string, value: string, bold = false) => {
    doc.text(label, 330, y, { size: bold ? 11 : 9.5, bold });
    doc.text(value, R - 8, y, { size: bold ? 11 : 9.5, bold, align: 'right' });
    y += bold ? 18 : 14;
  };
  total('Subtotal', inr(result.subtotalInr));
  if (result.discountInr) total('Discount', `- ${inr(result.discountInr)}`);
  if (result.gst.totalInr > 0) {
    if (result.gst.cgstInr) total('CGST', inr(result.gst.cgstInr));
    if (result.gst.sgstInr) total('SGST', inr(result.gst.sgstInr));
    if (result.gst.igstInr) total('IGST', inr(result.gst.igstInr));
  } else if (result.gst.applied) {
    total('GST', inr(0));
  }
  y += 2;
  doc.rect(322, y - 13, R - 322, 22, [1, 0.95, 0.88]);
  total('Estimated total', inr(result.totalInr), true);
  y += 8;

  // Destination duty and import tax: an approximation the recipient pays on arrival, kept apart from the total.
  const duty = result.duty;
  if (duty && (duty.status === 'ESTIMATED' || duty.status === 'NONE_DUE' || duty.status === 'INCLUDED')) {
    if (y > doc.pageHeight - 200) { doc.addPage(); y = 60; }
    const local = (n: number) => `${duty.currency} ${n.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
    doc.text(`Estimated import charges in ${countryName(input.country)} (paid by the recipient)`, L, y, { size: 9.5, bold: true, rgb: NAVY });
    y += 14;
    const what = contents.length > 1 || contents[0]?.category !== 'other' ? contents.map((c) => `${dutyCategoryLabel(c.category)} ${inr(c.valueInr)}`).join('; ') : `Declared value ${inr(declared)}`;
    for (const p of wrap(`Contents: ${what}`, 110)) { doc.text(p, L, y, { size: 8.5, gray: 0.35 }); y += 11; }
    y += 3;
    const row = (label: string, a: string, b: string, bold = false) => {
      doc.text(label, L + 8, y, { size: 9, bold });
      doc.text(a, R - 110, y, { size: 9, bold, align: 'right' });
      doc.text(b, R - 8, y, { size: 9, bold, align: 'right' });
      y += 13;
    };
    if (duty.status === 'INCLUDED') row("Included in the carrier's price", '', '');
    for (const l of duty.lines) row(l.label, local(l.amountLocal), inr(l.amountInr));
    row(duty.status === 'ESTIMATED' ? 'Approximate import charges' : duty.status === 'INCLUDED' ? 'Due on arrival' : 'Likely nothing due on arrival', local(duty.totalLocal), inr(duty.totalInr), true);
    for (const r of duty.reasons) for (const p of wrap(r, 110)) { doc.text(p, L + 8, y, { size: 8.5, gray: 0.35 }); y += 11; }
    for (const p of wrap(DUTY_DISCLAIMER, 110)) { doc.text(p, L + 8, y, { size: 8.5, gray: 0.35 }); y += 11; }
    y += 10;
  }

  // Notes and terms
  const notes: string[] = [];
  if (d.notes?.trim()) notes.push(...d.notes.trim().split(/\n+/));
  if (result.gst.applied && result.gst.zeroRatedInr > 0) notes.push(`${inr(result.gst.zeroRatedInr)} of the services are exports of services and carry no GST (zero-rated under LUT).`);
  if (!result.gst.applied) notes.push('GST is not included in this estimate.');
  notes.push(
    'This is an estimate, not an invoice. The final price is confirmed in a quotation after the parcel is received, weighed and measured.',
    duty && duty.status !== 'NO_RULE' && duty.status !== 'NO_VALUE'
      ? 'Destination customs duty and import taxes are shown above as an approximation only and are not part of the total. Carrier surcharges (remote area, oversize) are not included unless listed above.'
      : 'Destination customs duty, import taxes and any carrier surcharges (remote area, oversize) are not included unless listed above.',
    'All amounts are in Indian Rupees (INR).',
  );
  if (y > doc.pageHeight - 60 - notes.length * 24) { doc.addPage(); y = 60; }
  doc.text('Notes', L, y, { size: 9.5, bold: true, rgb: NAVY });
  y += 14;
  for (const n of notes) for (const p of wrap(n, 110)) { doc.text(p, L, y, { size: 8.5, gray: 0.35 }); y += 11; }
  const footer = `${d.company.legalName} - ${d.company.supportEmail}`;
  doc.text(footer, (doc.pageWidth - textWidth(footer, 7.5)) / 2, doc.pageHeight - 28, { size: 7.5, gray: 0.5 });
  return doc.build({ title: `Shipping cost estimate ${d.reference}`, author: d.company.legalName, created: d.createdAt });
}

/** Works the quote out again on the server (never trusting client totals) and returns it as a PDF to download. */
export async function shippingQuotePdf(deps: Deps, input: unknown, actor: AdminActor) {
  const data = parse(pdfInput, input);
  const { customer, notes, ...calc } = data;
  const config = await deps.repos.config.get();
  const now = deps.clock.now();
  const result = staffShippingQuote(calc as StaffCalculatorInput, config, { stage: deps.settings.stage, today: now });
  const reference = humanRef('EST');
  const pdf = buildShippingQuotePdf({
    reference,
    createdAt: now,
    validUntil: new Date(now.getTime() + config.quotationValidityDays * 86_400_000),
    company: { legalName: config.business.legalName, registeredAddress: config.business.registeredAddress, supportEmail: config.business.supportEmail },
    customer,
    preparedBy: actor.email,
    notes,
    input: calc as StaffCalculatorInput,
    result,
  });
  await audit(deps, actor, 'shipping_estimate.pdf', { type: 'SHIPPING_ESTIMATE', id: reference }, undefined, {
    country: calc.country,
    weightKg: calc.actualWeightKg,
    option: result.option?.id,
    services: result.services.filter((s) => s.selected).map((s) => s.key),
    totalInr: result.totalInr,
    customer: customer?.name,
  });
  return { reference, totalInr: result.totalInr, filename: `RootsLocker-estimate-${reference}.pdf`, contentType: 'application/pdf', contentBase64: pdf.toString('base64') };
}
