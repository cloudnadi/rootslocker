import { OCCASIONS, TRANSIT_ESTIMATES, getCountry, isInternationalPhone } from '@rootslocker/shared';

/** What the "Request a hamper" form collects (a chosen ready-made hamper, or a custom one). */
export interface HamperRequest {
  /** You: the sender. */
  name: string;
  email: string;
  /** Slug of the chosen hamper; '' = a custom hamper. */
  hamper: string;
  occasion: string;
  /** Custom hampers only: what the sender wants to spend. */
  budget: string;
  currency: string;
  /** The recipient. */
  recipientName: string;
  recipientPhone: string;
  line1: string;
  line2: string;
  city: string;
  region: string;
  postalCode: string;
  /** ISO country code of the recipient (IN for India). */
  recipientCountry: string;
  /** YYYY-MM-DD */
  deliveryDate: string;
  /** What the sender has in mind (optional): contents, dietary needs. */
  message: string;
  /** The text for the card (optional). */
  cardMessage: string;
  consent: boolean;
}

export const EMPTY_HAMPER_REQUEST: HamperRequest = {
  name: '', email: '', hamper: '', occasion: '', budget: '', currency: 'INR',
  recipientName: '', recipientPhone: '', line1: '', line2: '', city: '', region: '', postalCode: '', recipientCountry: '',
  deliveryDate: '', message: '', cardMessage: '', consent: false,
};

export type HamperRequestErrors = Partial<Record<Exclude<keyof HamperRequest, 'hamper' | 'currency' | 'line2' | 'message' | 'cardMessage'>, 'required' | 'invalid' | 'invalidPhone' | 'tooSoon'>>;

/** Earliest delivery date: today plus the configured lead time (YYYY-MM-DD, local date). */
export function earliestDeliveryDate(leadDays: number, today = new Date()): string {
  const d = new Date(today.getFullYear(), today.getMonth(), today.getDate() + leadDays);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

/**
 * Days from today to the earliest delivery date for a hamper. Within India it is the configured lead time. Abroad it
 * is that lead time plus the fastest international transit (Express), because an international hamper follows the
 * carrier's delivery time like any other shipment. Business days (Monday to Saturday) are counted as calendar days
 * with one day added per six.
 */
export function hamperLeadDays(recipientCountry: string, giftMinLeadDays: number): number {
  if (!recipientCountry || recipientCountry === 'IN') return giftMinLeadDays;
  const transit = TRANSIT_ESTIMATES.EXPRESS.min;
  return giftMinLeadDays + transit + Math.ceil(transit / 6);
}

export function validateHamperRequest(r: HamperRequest, leadDays: number, today = new Date()): HamperRequestErrors {
  leadDays = hamperLeadDays(r.recipientCountry, leadDays);
  const e: HamperRequestErrors = {};
  if (!r.name.trim()) e.name = 'required';
  if (!r.email.trim()) e.email = 'required';
  else if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(r.email.trim())) e.email = 'invalid';
  if (!(OCCASIONS as readonly string[]).includes(r.occasion)) e.occasion = 'required';
  // A ready-made hamper has its own price; only a custom one needs a budget.
  if (!r.hamper) {
    if (!r.budget.trim()) e.budget = 'required';
    else if (!(Number(r.budget) > 0) || !Number.isFinite(Number(r.budget))) e.budget = 'invalid';
  }
  if (!r.recipientName.trim()) e.recipientName = 'required';
  if (!r.recipientPhone.trim()) e.recipientPhone = 'required';
  else if (!isInternationalPhone(r.recipientPhone)) e.recipientPhone = 'invalidPhone';
  if (!r.line1.trim()) e.line1 = 'required';
  if (!r.city.trim()) e.city = 'required';
  if (!r.region.trim()) e.region = 'required';
  if (!r.recipientCountry) e.recipientCountry = 'required';
  if (!r.postalCode.trim()) e.postalCode = 'required';
  else {
    const pattern = getCountry(r.recipientCountry)?.postalCodePattern;
    if (pattern && !new RegExp(pattern).test(r.postalCode.trim())) e.postalCode = 'invalid';
  }
  if (!r.deliveryDate) e.deliveryDate = 'required';
  else if (!/^\d{4}-\d{2}-\d{2}$/.test(r.deliveryDate)) e.deliveryDate = 'invalid';
  else if (r.deliveryDate < earliestDeliveryDate(leadDays, today)) e.deliveryDate = 'tooSoon';
  if (!r.consent) e.consent = 'required';
  return e;
}

/**
 * The text of the enquiry. It goes through the existing contact handler, so the team reads it in
 * Admin → Support like any other message (topic "Gift hampers").
 */
export function buildHamperRequestMessage(r: HamperRequest, labels: { occasion: string; recipientCountry: string; hamper?: string }): string {
  const address = [r.line1.trim(), r.line2.trim(), r.city.trim(), r.region.trim(), r.postalCode.trim(), labels.recipientCountry].filter(Boolean).join(', ');
  return [
    r.hamper ? 'Hamper request' : 'Custom hamper request',
    `Selected hamper: ${r.hamper ? labels.hamper ?? r.hamper : 'Custom hamper'}`,
    `Occasion: ${labels.occasion}`,
    ...(r.hamper ? [] : [`Budget: ${r.budget.trim()} ${r.currency}`]),
    `Delivery date: ${r.deliveryDate}`,
    '',
    `Recipient: ${r.recipientName.trim()}, phone ${r.recipientPhone.trim()}`,
    `Address: ${address}`,
    '',
    `Card message: ${r.cardMessage.trim() || '(none)'}`,
    `Details: ${r.message.trim() || '(none)'}`,
    'Consent: the sender agreed to the privacy policy and to these details being used to prepare the quote.',
  ].join('\n');
}
