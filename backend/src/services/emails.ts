import { SUPPORT_CONTACT, type AdminRole } from '@rootslocker/shared';
import { renderBrandedEmail, type EmailBlock } from '../lib/email-layout';
import type { EmailMessage } from '../integrations/email';

/**
 * Transactional emails in the RootsLocker layout. Each builder returns a complete message (subject, text and HTML);
 * the environment label for staging is added by the sender, not here.
 */

const firstName = (name: string | undefined) => (name ?? '').trim().split(/\s+/)[0] || 'there';
const site = (appUrl: string) => appUrl.replace(/\/+$/, '');

/** Minutes a sign-up code stays valid (services/signup.ts). */
export const SIGN_UP_CODE_MINUTES = 15;
/** Days a staff temporary password stays valid: temporary_password_validity_days in infrastructure/modules/cognito. */
export const STAFF_TEMPORARY_PASSWORD_DAYS = 3;
/** Days a customer temporary password stays valid: the same Cognito module and setting as for staff. */
export const CUSTOMER_TEMPORARY_PASSWORD_DAYS = 3;

const ROLE_LABELS: Record<AdminRole, string> = {
  SUPER_ADMIN: 'Super Admin',
  OPERATIONS: 'Operations',
  SHOPPING_AGENT: 'Shopping Agent',
  FINANCE: 'Finance',
  CONTENT_MANAGER: 'Content Manager',
  SUPPORT: 'Support',
  AUDITOR: 'Auditor',
  PAYROLL_VIEWER: 'Payroll Viewer',
};
export const roleLabel = (role: AdminRole) => ROLE_LABELS[role] ?? role;

/** The one-time code that confirms a new customer's email address. */
export function signUpCodeEmail(p: { appUrl: string; to: string; code: string }): EmailMessage {
  const body = renderBrandedEmail({
    appUrl: p.appUrl,
    preheader: `Your verification code is ${p.code}. It expires in ${SIGN_UP_CODE_MINUTES} minutes.`,
    heading: 'Confirm your email address',
    blocks: [
      { type: 'paragraph', text: `Your RootsLocker verification code is ${p.code}` },
      { type: 'code', code: p.code, caption: `Expires in ${SIGN_UP_CODE_MINUTES} minutes` },
      { type: 'paragraph', text: 'Enter it on the sign-up page to finish creating your account.' },
      { type: 'note', text: 'Never share this code. RootsLocker staff will never ask you for it. If you did not ask to create a RootsLocker account, you can ignore this email.' },
    ],
    reason: 'You received this email because someone started creating a RootsLocker account with this address.',
  });
  return { to: p.to, subject: `${p.code} is your RootsLocker verification code`, ...body };
}

/** Sent instead of a code when the address already has an account, so sign-up never reveals which emails are taken. */
export function existingAccountEmail(p: { appUrl: string; to: string }): EmailMessage {
  const body = renderBrandedEmail({
    appUrl: p.appUrl,
    preheader: 'You already have a RootsLocker account with this email address.',
    heading: 'You already have an account',
    blocks: [
      { type: 'paragraph', text: 'Someone asked to create a RootsLocker account with this email address. You already have an account, so no new one was made.' },
      { type: 'button', label: 'Sign in', url: `${site(p.appUrl)}/login/` },
      { type: 'paragraph', text: `Forgot your password? Reset it: ${site(p.appUrl)}/forgot-password/` },
      { type: 'note', text: 'If this was not you, you can ignore this email. Your account has not changed.' },
    ],
    reason: 'You received this email because someone tried to create a RootsLocker account with this address.',
  });
  return { to: p.to, subject: 'Your RootsLocker account', ...body };
}

/** Welcome email for a new customer, with their locker ID and how the service works. */
export function welcomeEmail(p: { appUrl: string; to: string; name: string; lockerId?: string; link?: string }): EmailMessage {
  const blocks: EmailBlock[] = [
    { type: 'paragraph', text: `Hi ${firstName(p.name)}, your RootsLocker account is ready and your personal India locker is set up. Shop from any Indian store and we will receive, store, combine and ship your purchases to you, wherever you are.` },
  ];
  if (p.lockerId) blocks.push({ type: 'code', code: p.lockerId, caption: 'Your locker ID: add it to every order you send to us' });
  blocks.push(
    {
      type: 'steps',
      title: 'How it works',
      items: [
        { title: 'Shop in India', text: 'Buy from your favourite Indian stores and use your RootsLocker address (in your account) as the delivery address, or ask us to shop for you.' },
        { title: 'We receive and photograph', text: 'We check every package as it arrives, add photos to your locker and store it safely.' },
        { title: 'Combine and ship', text: 'When you are ready, request shipping. We pack your items together to save on international postage and send them to your door.' },
      ],
    },
    { type: 'button', label: 'Go to my account', url: `${site(p.appUrl)}${p.link ?? '/account/'}` },
    { type: 'paragraph', text: `Need help getting started? Write to ${SUPPORT_CONTACT.email} or message us on WhatsApp at ${SUPPORT_CONTACT.phoneDisplay}.` },
  );
  const body = renderBrandedEmail({
    appUrl: p.appUrl,
    preheader: p.lockerId ? `Your India locker ${p.lockerId} is ready.` : 'Your RootsLocker account is ready.',
    heading: `Welcome to RootsLocker, ${firstName(p.name)}!`,
    blocks,
    reason: 'You received this email because you created a RootsLocker account.',
  });
  return { to: p.to, subject: 'Welcome to RootsLocker: your India locker is ready', ...body };
}

export type CustomerAccessReason = 'REGISTERED' | 'RESENT';

/**
 * Sign-in details for an account that staff registered for a customer: the welcome (locker ID, how it works) and the
 * temporary password in one email, so the customer is not sent a separate welcome. RESENT carries a new password.
 */
export function customerAccessEmail(p: { appUrl: string; to: string; name: string; lockerId?: string; temporaryPassword: string; reason: CustomerAccessReason }): EmailMessage {
  const name = firstName(p.name);
  const c = p.reason === 'REGISTERED'
    ? {
        subject: 'Your RootsLocker account is ready: sign-in details inside',
        heading: `Welcome to RootsLocker, ${name}!`,
        intro: 'Our team has created a RootsLocker account for you, with your personal India locker. Shop from any Indian store and we will receive, store, combine and ship your purchases to you, wherever you are. Here are your sign-in details.',
      }
    : {
        subject: 'Your new RootsLocker sign-in details',
        heading: `Your sign-in details, ${name}`,
        intro: 'Our team sent you a new temporary password for your RootsLocker account. Any earlier one no longer works.',
      };
  const rows: Array<[string, string]> = [['Sign-in email', p.to], ['Temporary password', p.temporaryPassword]];
  if (p.lockerId) rows.push(['Your locker ID', p.lockerId]);
  const blocks: EmailBlock[] = [
    { type: 'paragraph', text: c.intro },
    { type: 'details', rows },
    { type: 'button', label: 'Sign in', url: `${site(p.appUrl)}/login/` },
    {
      type: 'steps',
      title: 'What to do next',
      items: [
        { title: 'Sign in', text: `Use your email and the temporary password above within ${CUSTOMER_TEMPORARY_PASSWORD_DAYS} days. If it has expired, ask us for a new one.` },
        { title: 'Choose your own password', text: 'You will be asked for it straight away: at least 12 characters, with upper- and lower-case letters, a number and a symbol.' },
        { title: 'Check your details', text: p.lockerId ? `Add your addresses in your account, and put your locker ID ${p.lockerId} on every order you send to us.` : 'Add your addresses in your account.' },
      ],
    },
    { type: 'paragraph', text: `Need help? Write to ${SUPPORT_CONTACT.email} or message us on WhatsApp at ${SUPPORT_CONTACT.phoneDisplay}.` },
    { type: 'note', text: 'Keep these details private and delete this email once you have signed in. RootsLocker staff will never ask for your password. If you did not ask us to create an account, write to ' + SUPPORT_CONTACT.email + '.' },
  ];
  const body = renderBrandedEmail({
    appUrl: p.appUrl,
    preheader: c.intro,
    heading: c.heading,
    blocks,
    reason: 'You received this email because the RootsLocker team created an account for this address at your request.',
  });
  return { to: p.to, subject: c.subject, ...body };
}

export type AccountStatusChange = 'DEACTIVATED_BY_CUSTOMER' | 'DEACTIVATED_BY_STAFF' | 'REACTIVATED';

/**
 * Tells the customer their account was deactivated (by them or by our team) or reactivated. Sent whatever their
 * notification settings, because it is about their access to the account. The staff reason is not included: it is
 * written for the audit log, not for the customer.
 */
export function accountStatusEmail(p: { appUrl: string; to: string; name: string; lockerId?: string; change: AccountStatusChange }): EmailMessage {
  const name = firstName(p.name);
  const help = `Write to ${SUPPORT_CONTACT.email} or message us on WhatsApp at ${SUPPORT_CONTACT.phoneDisplay}.`;
  const c = p.change === 'REACTIVATED'
    ? {
        subject: 'Your RootsLocker account is active again',
        heading: `Welcome back, ${name}`,
        blocks: [
          { type: 'paragraph', text: `Your RootsLocker account has been reactivated${p.lockerId ? ` and your locker ${p.lockerId} is open again` : ''}. Sign in with your email and the password you had before. If you have forgotten it, use "Forgot password" on the sign-in page.` },
          { type: 'button', label: 'Sign in', url: `${site(p.appUrl)}/login/` },
          { type: 'paragraph', text: `Questions? ${help}` },
        ] as EmailBlock[],
      }
    : {
        subject: 'Your RootsLocker account has been deactivated',
        heading: `Your account is deactivated, ${name}`,
        blocks: [
          {
            type: 'paragraph',
            text: p.change === 'DEACTIVATED_BY_CUSTOMER'
              ? 'As you asked, we have deactivated your RootsLocker account. You can no longer sign in, and we will not accept new parcels for your locker.'
              : 'Our team has deactivated your RootsLocker account. You can no longer sign in, and we will not accept new parcels for your locker.',
          },
          { type: 'paragraph', text: 'Nothing has been deleted: your details, history and any RootsLocker Credit are kept. If anything was still on its way to you, our team will be in touch about it.' },
          { type: 'paragraph', text: `To use your account again, ask us to reactivate it. ${help}` },
          { type: 'note', text: p.change === 'DEACTIVATED_BY_CUSTOMER' ? `If you did not deactivate your account, contact us straight away at ${SUPPORT_CONTACT.email}.` : `If you think this is a mistake, contact us at ${SUPPORT_CONTACT.email}.` },
        ] as EmailBlock[],
      };
  const body = renderBrandedEmail({
    appUrl: p.appUrl,
    preheader: c.subject,
    heading: c.heading,
    blocks: c.blocks,
    reason: 'You received this email because the status of your RootsLocker account changed.',
  });
  return { to: p.to, subject: c.subject, ...body };
}

/**
 * The welcome offer for a customer who has not ordered yet: the first reminder introduces their personal code, later
 * ones remind them, and the last says it is the last reminder. Every one has a link to stop these emails.
 */
export function welcomeOfferEmail(p: {
  appUrl: string;
  to: string;
  name: string;
  code: string;
  /** "25% off RootsLocker fees (up to ₹500)". */
  offer: string;
  /** "14 January 2027". */
  expiresOn: string;
  stage: 'FIRST' | 'REMINDER' | 'LAST';
  lockerId?: string;
  optOutUrl: string;
}): EmailMessage {
  const name = firstName(p.name);
  const copy = {
    FIRST: {
      subject: `A welcome gift for your first order: ${p.offer}`,
      heading: `A welcome gift for you, ${name}`,
      intro: `Thank you for joining RootsLocker. To help you get started, here is ${p.offer} on your first order: a shopping request (we buy for you), a shipping request for items in your locker, or a gift hamper.`,
    },
    REMINDER: {
      subject: `Your welcome code is waiting: ${p.offer}`,
      heading: `Your welcome gift is still waiting, ${name}`,
      intro: `Just a reminder: your personal code gives you ${p.offer} on your first order with RootsLocker. Tell us what you would like from India and we will take care of the rest.`,
    },
    LAST: {
      subject: `Last reminder: your welcome code expires on ${p.expiresOn}`,
      heading: `Last reminder, ${name}`,
      intro: `Your welcome code for ${p.offer} on your first order expires on ${p.expiresOn}. This is the last time we will remind you.`,
    },
  }[p.stage];
  const blocks: EmailBlock[] = [
    { type: 'paragraph', text: copy.intro },
    { type: 'code', code: p.code, caption: `Valid until ${p.expiresOn} · first order only · works only on your account` },
    {
      type: 'steps',
      title: 'How to use it',
      items: [
        { title: 'Start a request', text: p.lockerId ? `Ask us to shop for you, or send your Indian orders to your locker ${p.lockerId} and request shipping.` : 'Ask us to shop for you, or send your Indian orders to your RootsLocker address and request shipping.' },
        { title: 'Approve your quotation', text: `Enter ${p.code} in the discount code box before you confirm. The discount comes off before you pay and shows on your invoice.` },
      ],
    },
    { type: 'button', label: 'Start my first order', url: `${site(p.appUrl)}/account/` },
    { type: 'paragraph', text: `Not sure where to start? Reply to this email or message us on WhatsApp at ${SUPPORT_CONTACT.phoneDisplay} and tell us what you need.` },
  ];
  const body = renderBrandedEmail({
    appUrl: p.appUrl,
    preheader: `Your code ${p.code}: ${p.offer} on your first order, until ${p.expiresOn}.`,
    heading: copy.heading,
    blocks,
    reason: 'You received this email because you created a RootsLocker account and have not placed your first order yet.',
    unsubscribe: { label: 'Stop welcome offer emails', url: p.optOutUrl },
  });
  return { to: p.to, subject: copy.subject, replyTo: SUPPORT_CONTACT.email, ...body };
}

/** The New Year greeting with its offer, sent once by staff (see benefits/new-year.ts for who gets it). */
export function newYearOfferEmail(p: {
  appUrl: string;
  to: string;
  name: string;
  serviceFeePercent: number;
  handlingPercent: number;
  /** "31 December 2026, 23:59 IST", and the same moment in other countries. */
  deadline: { india: string; elsewhere: string };
  /** Registered office, shown in the footer. */
  address?: string;
  unsubscribeUrl: string;
}): EmailMessage {
  const free = p.serviceFeePercent === 100;
  const shopping = free ? 'Free personal shopping' : `${p.serviceFeePercent}% off personal shopping`;
  const body = renderBrandedEmail({
    appUrl: p.appUrl,
    preheader: `Plus ${p.handlingPercent}% off the shipping handling fee. Offer ends ${p.deadline.india}.`,
    heading: 'Happy New Year from all of us at RootsLocker',
    blocks: [
      { type: 'paragraph', text: `Hello ${firstName(p.name)},` },
      { type: 'paragraph', text: 'Thank you for being with us in our early days. Wherever you live, we hope the new year brings you good health, happy times and a little taste of home.' },
      { type: 'paragraph', text: `To start the year together, we have a small gift for you. Send us a shopping request by ${p.deadline.india} and enjoy both of these offers.` },
      { type: 'details', rows: [['Personal shopping fee', free ? 'Free' : `${p.serviceFeePercent}% off`], ['Shipping handling fee', `${p.handlingPercent}% off`]] },
      { type: 'button', label: 'Create a shopping request', url: `${site(p.appUrl)}/personal-shopper/request/` },
      { type: 'paragraph', text: `The offer ends ${p.deadline.india}. That is ${p.deadline.elsewhere}.` },
      {
        type: 'steps',
        title: 'How to use it',
        items: [
          { title: 'Send your request', text: 'Share product links or a shopping list. You do not need a code.' },
          { title: 'Check your quotation', text: 'We check the items and send you a quotation. The offer comes off before you pay.' },
          { title: 'We buy and ship', text: 'We buy, check, pack and ship to your door. The handling discount comes off your shipping quotation, even if it ships after the offer ends.' },
        ],
      },
      { type: 'note', text: `The ${p.handlingPercent}% discount is on our handling fee only, not on the carrier's shipping charge. Product cost, delivery within India, the carrier charge, the forwarding and consolidation fee, and any taxes or customs duties are payable as usual. Local sourcing requests are not included. One offer applies per order: if another offer gives you a bigger discount, you get that one.` },
      { type: 'paragraph', text: `Not sure what to order? Reply to this email or message us on WhatsApp at ${SUPPORT_CONTACT.phoneDisplay}. We are happy to help.` },
    ],
    reason: 'You received this email because you have a RootsLocker account. You can stop news and offers at any time.',
    unsubscribe: { label: 'Unsubscribe from news and offers', url: p.unsubscribeUrl },
    address: p.address,
  });
  return { to: p.to, subject: `Happy New Year! ${shopping} until ${p.deadline.india.split(/ \d{4},/)[0]}`, replyTo: SUPPORT_CONTACT.email, ...body };
}

/** Any other customer notification: the (admin-editable) subject and body in the branded layout. */
export function notificationEmail(p: { appUrl: string; to: string; subject: string; body: string; link?: string }): EmailMessage {
  const blocks: EmailBlock[] = p.body.split(/\n{2,}/).map((text) => ({ type: 'paragraph', text }));
  if (p.link) blocks.push({ type: 'button', label: 'View in your account', url: `${site(p.appUrl)}${p.link}` });
  const body = renderBrandedEmail({
    appUrl: p.appUrl,
    preheader: p.body.slice(0, 140),
    heading: p.subject,
    blocks,
    reason: 'You received this email because email notifications are on for your RootsLocker account. You can change this in your account settings.',
  });
  return { to: p.to, subject: p.subject, ...body };
}

export type StaffAccessReason = 'INVITED' | 'INVITE_RESENT' | 'PASSWORD_RESET';

/** Sign-in details for a staff member: a new account, a re-sent invitation, or a password reset by a Super Admin. */
export function staffAccessEmail(p: {
  appUrl: string;
  to: string;
  name: string;
  roles: AdminRole[];
  temporaryPassword: string;
  reason: StaffAccessReason;
  invitedBy?: string;
}): EmailMessage {
  const roles = p.roles.map(roleLabel).join(', ') || 'No role yet';
  const by = p.invitedBy ? ` by ${p.invitedBy}` : '';
  const copy: Record<StaffAccessReason, { subject: string; heading: string; intro: string }> = {
    INVITED: {
      subject: 'You have been added to the RootsLocker team',
      heading: `Welcome to the team, ${firstName(p.name)}!`,
      intro: `You have been given a staff account on the RootsLocker admin portal${by}. Here are your sign-in details.`,
    },
    INVITE_RESENT: {
      subject: 'Your RootsLocker staff invitation',
      heading: `Your sign-in details, ${firstName(p.name)}`,
      intro: `Your invitation to the RootsLocker admin portal was sent again${by}, with a new temporary password. Any earlier one no longer works.`,
    },
    PASSWORD_RESET: {
      subject: 'Your RootsLocker staff password was reset',
      heading: 'Your password was reset',
      intro: `The password for your RootsLocker admin portal account was reset${by}, and you were signed out everywhere. Sign in with the temporary password below and choose a new one. Your authenticator app stays set up.`,
    },
  };
  const c = copy[p.reason];
  const steps =
    p.reason === 'PASSWORD_RESET'
      ? [
          { title: 'Sign in', text: `Use your email and the temporary password above within ${STAFF_TEMPORARY_PASSWORD_DAYS} days.` },
          { title: 'Choose a new password', text: 'At least 12 characters, with upper- and lower-case letters, a number and a symbol.' },
          { title: 'Enter your authenticator code', text: 'Use the RootsLocker entry in your authenticator app, as usual.' },
        ]
      : [
          { title: 'Sign in', text: `Use your email and the temporary password above within ${STAFF_TEMPORARY_PASSWORD_DAYS} days, or ask a Super Admin to send a new one.` },
          { title: 'Choose your own password', text: 'At least 12 characters, with upper- and lower-case letters, a number and a symbol.' },
          { title: 'Set up two-step sign-in', text: 'Scan the QR code with an authenticator app (such as Google Authenticator, Microsoft Authenticator or 1Password). Every staff account needs it.' },
        ];
  const body = renderBrandedEmail({
    appUrl: p.appUrl,
    preheader: c.intro,
    heading: c.heading,
    blocks: [
      { type: 'paragraph', text: c.intro },
      {
        type: 'details',
        rows: [
          ['Sign-in email', p.to],
          ['Temporary password', p.temporaryPassword],
          [p.roles.length > 1 ? 'Roles' : 'Role', roles],
        ],
      },
      { type: 'button', label: 'Sign in to the admin portal', url: `${site(p.appUrl)}/admin/` },
      { type: 'steps', title: 'What to do next', items: steps },
      { type: 'paragraph', text: 'If the admin portal shows "not found", open the admin entry link a Super Admin gave you first, then sign in.' },
      { type: 'note', text: 'Keep these details private and delete this email once you have signed in. RootsLocker will never ask for your password or authenticator codes. If you were not expecting this email, tell a Super Admin or write to ' + SUPPORT_CONTACT.email + '.' },
    ],
    reason: 'You received this email because a RootsLocker Super Admin manages a staff account for this address.',
  });
  return { to: p.to, subject: c.subject, ...body };
}

const rupees = (paise: number) => `₹${(paise / 100).toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

/** A walk-in customer's quote with the link to pay it online. */
export function walkInQuoteEmail(p: { appUrl: string; to: string; name: string; reference: string; amountInr: number; validUntil: string; payPath: string; services: string[] }): EmailMessage {
  const body = renderBrandedEmail({
    appUrl: p.appUrl,
    preheader: `Your RootsLocker quote ${p.reference}: ${rupees(p.amountInr)}, GST included.`,
    heading: `Your quote ${p.reference}`,
    blocks: [
      { type: 'paragraph', text: `Hi ${firstName(p.name)}, here is your quote for ${p.services.join(', ').toLowerCase()} within India. You can pay it online by card, UPI or net banking.` },
      { type: 'details', rows: [['Quote', p.reference], ['Amount (GST included)', rupees(p.amountInr)], ['Pay by', p.validUntil]] },
      { type: 'button', label: `Pay ${rupees(p.amountInr)}`, url: `${site(p.appUrl)}${p.payPath}` },
      { type: 'paragraph', text: 'Once you have paid, your GST invoice is e-mailed to you and you can download it from the same page.' },
      { type: 'note', text: `Questions about this quote? Write to ${SUPPORT_CONTACT.email} or message us on WhatsApp at ${SUPPORT_CONTACT.phoneDisplay}.` },
    ],
    reason: 'You received this email because you asked RootsLocker for a quote.',
  });
  return { to: p.to, subject: `Your RootsLocker quote ${p.reference}`, ...body };
}

/** The GST invoice for a paid walk-in quote, with the PDF attached. */
export function walkInInvoiceEmail(p: { appUrl: string; to: string; name: string; reference: string; invoiceNumber: string; amountInr: number; payPath: string; pdf: { filename: string; content: Buffer } }): EmailMessage {
  const body = renderBrandedEmail({
    appUrl: p.appUrl,
    preheader: `Payment received. Your GST invoice ${p.invoiceNumber} is attached.`,
    heading: 'Thank you for your payment',
    blocks: [
      { type: 'paragraph', text: `Hi ${firstName(p.name)}, we have received your payment for quote ${p.reference}. Your GST invoice is attached to this email.` },
      { type: 'details', rows: [['Invoice', p.invoiceNumber], ['Quote', p.reference], ['Amount paid', rupees(p.amountInr)]] },
      { type: 'button', label: 'Download the invoice again', url: `${site(p.appUrl)}${p.payPath}` },
      { type: 'note', text: `Questions? Write to ${SUPPORT_CONTACT.email} or message us on WhatsApp at ${SUPPORT_CONTACT.phoneDisplay}.` },
    ],
    reason: 'You received this email because you paid a RootsLocker quote.',
  });
  return { to: p.to, subject: `Your RootsLocker invoice ${p.invoiceNumber}`, ...body, attachments: [{ filename: p.pdf.filename, contentType: 'application/pdf', content: p.pdf.content }] };
}
