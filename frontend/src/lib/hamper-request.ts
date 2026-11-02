import { OCCASIONS } from '@rootslocker/shared';

/** What the "Request a custom hamper" form collects. */
export interface HamperRequest {
  name: string;
  email: string;
  occasion: string;
  budget: string;
  currency: string;
  /** ISO country code of the recipient (IN for India). */
  recipientCountry: string;
  /** YYYY-MM-DD */
  deliveryDate: string;
  message: string;
}

export type HamperRequestErrors = Partial<Record<'name' | 'email' | 'occasion' | 'budget' | 'recipientCountry' | 'deliveryDate', 'required' | 'invalid' | 'tooSoon'>>;

/** Earliest delivery date: today plus the configured lead time (YYYY-MM-DD, local date). */
export function earliestDeliveryDate(leadDays: number, today = new Date()): string {
  const d = new Date(today.getFullYear(), today.getMonth(), today.getDate() + leadDays);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

export function validateHamperRequest(r: HamperRequest, leadDays: number, today = new Date()): HamperRequestErrors {
  const e: HamperRequestErrors = {};
  if (!r.name.trim()) e.name = 'required';
  if (!r.email.trim()) e.email = 'required';
  else if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(r.email.trim())) e.email = 'invalid';
  if (!(OCCASIONS as readonly string[]).includes(r.occasion)) e.occasion = 'required';
  if (!r.budget.trim()) e.budget = 'required';
  else if (!(Number(r.budget) > 0) || !Number.isFinite(Number(r.budget))) e.budget = 'invalid';
  if (!r.recipientCountry) e.recipientCountry = 'required';
  if (!r.deliveryDate) e.deliveryDate = 'required';
  else if (!/^\d{4}-\d{2}-\d{2}$/.test(r.deliveryDate)) e.deliveryDate = 'invalid';
  else if (r.deliveryDate < earliestDeliveryDate(leadDays, today)) e.deliveryDate = 'tooSoon';
  return e;
}

/**
 * The text of the enquiry. It goes through the existing contact handler, so the team reads it in
 * Admin → Support like any other message (topic "Gift hampers").
 */
export function buildHamperRequestMessage(r: HamperRequest, labels: { occasion: string; recipientCountry: string }): string {
  return [
    'Custom hamper request',
    `Occasion: ${labels.occasion}`,
    `Budget: ${r.budget.trim()} ${r.currency}`,
    `Recipient country: ${labels.recipientCountry}`,
    `Delivery date: ${r.deliveryDate}`,
    '',
    r.message.trim() || '(no message)',
  ].join('\n');
}
