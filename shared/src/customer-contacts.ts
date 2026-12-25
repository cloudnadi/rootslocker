import type { UserProfile } from './types';

/** The columns of the customer contacts file, in the order Brevo's contact import uses. */
export const CUSTOMER_CONTACT_COLUMNS = ['CONTACT ID', 'EMAIL', 'FIRSTNAME', 'LASTNAME', 'SMS', 'LANDLINE_NUMBER', 'WHATSAPP'] as const;

/** The profile holds one full name: the first word is the first name and the rest is the last name ("Anil K P" → "Anil", "K P"). */
function splitName(fullName: string) {
  const [first = '', ...rest] = fullName.trim().split(/\s+/);
  return { first, last: rest.join(' ') };
}

/** Brevo wants "+" and digits only, without spaces or hyphens. */
const compactPhone = (phone?: string) => (phone ?? '').replace(/[^\d+]/g, '');

/** Customers type their own names, so a leading =, +, - or @ is dropped: a spreadsheet would run it as a formula. */
const safeText = (v: string) => v.replace(/^[=+\-@\s]+/, '');

const cell = (v: string) => (/[",\r\n]/.test(v) ? `"${v.replace(/"/g, '""')}"` : v);

/**
 * Customer contacts as CSV. A field we do not hold stays empty: CONTACT ID is Brevo's own number (it creates one for
 * each new contact, so ours must not go there), and we do not ask customers for a landline. WHATSAPP is
 * filled only when the customer gave a WhatsApp number; we do not assume that their phone number is on WhatsApp.
 */
export function customerContactsCsv(customers: Pick<UserProfile, 'email' | 'fullName' | 'phone' | 'whatsappNumber'>[]): string {
  const rows = customers.map((c) => {
    const { first, last } = splitName(safeText(c.fullName));
    return ['', c.email, first, safeText(last), compactPhone(c.phone), '', compactPhone(c.whatsappNumber)];
  });
  return [CUSTOMER_CONTACT_COLUMNS, ...rows].map((r) => r.map(cell).join(',')).join('\r\n') + '\r\n';
}
