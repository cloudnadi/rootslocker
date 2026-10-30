import { logger } from '../lib/logger';
import type { Deps } from './context';

/**
 * E-mails for website enquiries (shipping quote requests and contact messages).
 * Best-effort by design: a failed send — e.g. while SES is still in sandbox mode — is logged
 * and never fails or delays the customer's request, which is already safely stored.
 */
export interface Enquiry {
  kind: 'QUOTE' | 'CONTACT';
  reference: string;
  ticketId: string;
  name: string;
  email: string;
  /** Plain-text details for the team (never includes anything the customer did not send). */
  details: string;
}

const LABEL = { QUOTE: 'Shipping quote request', CONTACT: 'Contact message' } as const;

/** Header values must stay on one line: strip CR/LF and cap the length. */
const oneLine = (s: string, max = 80) => s.replace(/[\r\n]+/g, ' ').trim().slice(0, max);

export async function sendEnquiryEmails(deps: Deps, e: Enquiry): Promise<{ acknowledgementSent: boolean }> {
  const config = await deps.repos.config.get();
  const adminUrl = `${deps.settings.appUrl}/admin/support/view/?id=${encodeURIComponent(e.ticketId)}`;

  // Team alert — reply-to is the customer so the team can answer straight from their inbox.
  for (const to of config.enquiryAlertEmails) {
    try {
      await deps.email.send({
        to,
        replyTo: e.email,
        subject: `[RootsLocker] New ${LABEL[e.kind].toLowerCase()} ${e.reference} from ${oneLine(e.name, 60)}`,
        text: [`${LABEL[e.kind]} ${e.reference}`, `From: ${e.name} <${e.email}>`, '', e.details, '', `Open in Admin → Support: ${adminUrl}`].join('\n'),
      });
    } catch (err) {
      logger.warn('enquiry alert e-mail failed', { reference: e.reference, err });
    }
  }

  if (!config.enquiryAcknowledgements) return { acknowledgementSent: false };
  try {
    await deps.email.send({
      to: e.email,
      subject: `We received your ${LABEL[e.kind].toLowerCase()} — ${e.reference}`,
      text: [
        `Hello ${oneLine(e.name, 120)},`,
        '',
        e.kind === 'QUOTE'
          ? `Thank you for your shipping quote request. Our team will review the details and reply with the available options and a confirmed price. Nothing has been charged.`
          : `Thank you for contacting RootsLocker. Our team will reply to this e-mail address.`,
        '',
        `Your reference: ${e.reference}`,
        '',
        'If you did not send this request, you can ignore this e-mail.',
        '',
        '— RootsLocker',
      ].join('\n'),
    });
    return { acknowledgementSent: true };
  } catch (err) {
    logger.warn('enquiry acknowledgement e-mail failed', { reference: e.reference, err });
    return { acknowledgementSent: false };
  }
}
