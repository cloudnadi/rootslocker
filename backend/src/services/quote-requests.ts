import { z } from 'zod';
import {
  estimateShipment,
  formatMoney,
  getCountry,
  isInternationalPhone,
  PHONE_FORMAT_HINT,
  PARCEL_CONTENTS,
  validateShipmentInput,
  type ServiceEstimate,
  type ShipmentEstimateInput,
  type SupportTicket,
  SUPPORTED_DESTINATION_CODES,
} from '@rootslocker/shared';
import { badRequest } from '../lib/errors';
import { humanRef, newId } from '../lib/ids';
import { parse, requiredText, text } from '../lib/validation';
import type { Deps } from './context';
import { sendEnquiryEmails } from './enquiry-emails';
import { newMessage } from './support';

/**
 * Website "Request a Confirmed Quote" form. Stored as a SHIPPING_QUOTE support ticket so the
 * team handles it in Admin → Support. Nothing is e-mailed automatically, and the website says so.
 * Rate limiting is enforced by AWS WAF on /public/*; the hidden `website` field is a honeypot.
 */
const positive = z.number().finite().positive();

export const quoteRequestInput = z.object({
  name: requiredText(120),
  email: z.string().trim().toLowerCase().email().max(200),
  phone: z.string().trim().max(25).refine(isInternationalPhone, PHONE_FORMAT_HINT).optional().or(z.literal('').transform(() => undefined)),
  /** Optional: every parcel ships from our India hub (Kerala), so the website no longer asks for it. */
  originPin: z.string().trim().regex(/^[1-9]\d{5}$/, 'Enter a 6-digit Indian PIN code').optional(),
  destinationCountry: z.string().trim().length(2).toUpperCase(),
  destinationPostcode: text(20).optional(),
  actualWeightKg: positive.max(70),
  dimensionsCm: z.object({ lengthCm: positive.max(300), widthCm: positive.max(300), heightCm: positive.max(300) }),
  contents: z.enum(PARCEL_CONTENTS),
  contentsDescription: requiredText(1000),
  service: z.enum(['ECONOMY', 'EXPRESS', 'COMPARE']),
  shipmentValue: z.object({ amount: z.number().finite().nonnegative().max(1e8), currency: z.string().length(3).toUpperCase() }).optional(),
  notes: text(2000).optional(),
  consent: z.literal(true, { error: 'Please accept the privacy policy' }),
  website: z.string().max(0).optional(),
});

function describeEstimate(s: ServiceEstimate): string {
  if (s.estimateType === 'quote_required' || s.carrierAmountInr === undefined) return `${s.serviceType}: quote required (${s.quoteRequiredReason})`;
  const inr = (n: number) => formatMoney({ amount: n, currency: 'INR' });
  if (s.estimateType === 'estimated_range' && s.totalBeforeTaxesMaxInr !== undefined) {
    return `${s.serviceType}: estimated_range — ${s.carrierName ?? ''} about ${inr(s.totalBeforeTaxesInr!)}–${inr(s.totalBeforeTaxesMaxInr)} between the ${s.rangeFromKg} kg and ${s.rangeToKg} kg rates (chargeable ${s.chargeableWeightKg} kg)`;
  }
  return `${s.serviceType}: ${s.estimateType} — ${s.carrierName ?? ''} ${inr(s.carrierAmountInr)} + handling ${inr(s.handlingFeeInr!)} = ${inr(s.totalBeforeTaxesInr!)} (chargeable ${s.chargeableWeightKg} kg)`;
}

export async function createQuoteRequest(deps: Deps, input: unknown) {
  const data = parse(quoteRequestInput, input);
  const config = await deps.repos.config.get();
  // Destinations come from Admin → Configuration ("Supported destination countries").
  if (!SUPPORTED_DESTINATION_CODES.includes(data.destinationCountry)) throw badRequest('We do not ship to this destination yet', { destinationCountry: 'unsupported' });
  const shipment: ShipmentEstimateInput = {
    originPin: data.originPin,
    destinationCountry: data.destinationCountry,
    destinationPostcode: data.destinationPostcode,
    actualWeightKg: data.actualWeightKg,
    dimensionsCm: data.dimensionsCm,
    contents: data.contents,
    service: data.service,
    shipmentValue: data.shipmentValue,
  };
  // The destination postal code is optional (validated when given): the team asks for it if the carrier needs it.
  const issues = validateShipmentInput(shipment);
  if (issues.length) throw badRequest('Some fields are invalid', Object.fromEntries(issues.map((i) => [i.field, i.code])));

  const estimate = estimateShipment(shipment, {
    stage: deps.settings.stage,
    handlingFee: { pct: config.shippingHandlingFeePct, minInr: config.shippingHandlingFeeMinInr },
    carriers: config.carriers,
  });

  const d = data.dimensionsCm;
  const message = [
    `Shipping quote request`,
    `Origin: India, Kerala${data.originPin ? `, PIN ${data.originPin}` : ''}`,
    `Destination: ${getCountry(data.destinationCountry)?.name ?? data.destinationCountry}${data.destinationPostcode ? `, ${data.destinationPostcode}` : ''}`,
    `Weight: ${data.actualWeightKg} kg · Dimensions: ${d.lengthCm} × ${d.widthCm} × ${d.heightCm} cm`,
    `Contents: ${data.contents} — ${data.contentsDescription}`,
    `Preference: ${data.service}`,
    data.shipmentValue ? `Declared value: ${data.shipmentValue.amount} ${data.shipmentValue.currency}` : undefined,
    data.phone ? `Phone/WhatsApp: ${data.phone}` : undefined,
    data.notes ? `Notes: ${data.notes}` : undefined,
    ``,
    `Calculator result shown to the customer:`,
    ...estimate.services.map(describeEstimate),
    estimate.reviewReasons.length ? `Review: ${estimate.reviewReasons.join(', ')}` : undefined,
  ]
    .filter((l) => l !== undefined)
    .join('\n');

  const now = deps.clock.now().toISOString();
  const ticket: SupportTicket = {
    id: newId(),
    ticketNumber: humanRef('Q'),
    guestEmail: data.email,
    guestName: data.name,
    category: 'SHIPPING_QUOTE',
    subject: `Shipping quote: ${data.destinationCountry}, ${data.actualWeightKg} kg, ${data.service.toLowerCase()}`,
    status: 'OPEN',
    lastMessageAt: now,
    createdAt: now,
    updatedAt: now,
    version: 1,
  };
  await deps.repos.tickets.create(ticket);
  await deps.repos.tickets.messages.add(ticket.id, newMessage(ticket.id, 'CUSTOMER', message, false, now, undefined, data.name));
  const { acknowledgementSent } = await sendEnquiryEmails(deps, { kind: 'QUOTE', reference: ticket.ticketNumber, ticketId: ticket.id, name: data.name, email: data.email, details: message });
  return { reference: ticket.ticketNumber, acknowledgementSent };
}
