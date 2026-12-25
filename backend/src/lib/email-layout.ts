import { BRAND, SUPPORT_CONTACT } from '@rootslocker/shared';

/**
 * The one branded layout every RootsLocker email uses: an HTML part built for email clients (tables, inline styles,
 * no web fonts, no SVG, nothing that needs JavaScript or external CSS) and a plain-text part with the same content.
 *
 * Colours come from the brand sheet (docs/brand.md, frontend/tailwind.config.ts). The logo is a PNG rendered from the
 * master SVG (frontend/public/brand/rootslocker-logo-email.png) and loaded from the environment's own website, so a
 * staging email shows the staging site's copy; its alt text keeps the name visible when images are blocked.
 */

const C = {
  navy: '#1A245A',
  navyTint: '#EEF0F8',
  accent: '#EE7300',
  accentTint: '#FFE8D1',
  accentText: '#924500', // accent-700: orange text that passes AA on light backgrounds
  ink: '#181B2E',
  muted: '#5B6078',
  line: '#E3E6EF',
  page: '#F5F6FA',
  white: '#FFFFFF',
} as const;

const FONT = "Inter, 'Segoe UI', Roboto, Helvetica, Arial, sans-serif";
const MONO = "'SFMono-Regular', Menlo, Consolas, 'Liberation Mono', monospace";

/** Where the environment banner goes. The environment-aware sender fills it (integrations/email.ts). */
export const ENV_BANNER_SLOT = '<!--rl:env-banner-->';

export type EmailBlock =
  | { type: 'paragraph'; text: string }
  /** A one-time code or ID shown large, with a caption under it. */
  | { type: 'code'; code: string; caption?: string }
  | { type: 'button'; label: string; url: string }
  /** Label/value rows, e.g. sign-in details. */
  | { type: 'details'; rows: Array<[label: string, value: string]> }
  | { type: 'steps'; title?: string; items: Array<{ title: string; text: string }> }
  /** Small print in a tinted box, e.g. a security warning. */
  | { type: 'note'; text: string };

export interface BrandedEmail {
  /** The site the email links to and loads the logo from (deps.settings.appUrl). */
  appUrl: string;
  /** Inbox preview line (hidden in the body). */
  preheader: string;
  heading: string;
  blocks: EmailBlock[];
  /** Why the person received this email, shown in the footer. */
  reason?: string;
  /** A link in the footer to stop this kind of email (offers and reminders). */
  unsubscribe?: { label: string; url: string };
  /** The company's full postal address, shown in the footer of offer emails in place of the town. */
  address?: string;
}

export interface RenderedEmail {
  html: string;
  text: string;
}

export function escapeHtml(value: string): string {
  return value.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!);
}

/** Only http(s) links are ever put in an href. */
function safeUrl(url: string): string {
  return /^https?:\/\//i.test(url) ? url : '#';
}

function blockHtml(b: EmailBlock): string {
  switch (b.type) {
    case 'paragraph':
      return `<p style="margin:0 0 16px;font-family:${FONT};font-size:15px;line-height:24px;color:${C.ink};">${escapeHtml(b.text)}</p>`;
    case 'code':
      return `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="margin:8px 0 20px;">
<tr><td align="center" style="background:${C.navyTint};border:1px solid ${C.line};border-radius:10px;padding:20px 16px;">
<div style="font-family:${MONO};font-size:30px;line-height:36px;font-weight:700;letter-spacing:6px;color:${C.navy};">${escapeHtml(b.code)}</div>
${b.caption ? `<div style="margin-top:8px;font-family:${FONT};font-size:13px;line-height:18px;color:${C.muted};">${escapeHtml(b.caption)}</div>` : ''}
</td></tr></table>`;
    case 'button':
      return `<table role="presentation" cellpadding="0" cellspacing="0" border="0" style="margin:8px 0 24px;">
<tr><td align="center" bgcolor="${C.navy}" style="border-radius:8px;">
<a href="${escapeHtml(safeUrl(b.url))}" target="_blank" style="display:inline-block;padding:13px 26px;font-family:${FONT};font-size:15px;font-weight:600;line-height:20px;color:${C.white};text-decoration:none;border-radius:8px;">${escapeHtml(b.label)}</a>
</td></tr></table>`;
    case 'details':
      return `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="margin:4px 0 20px;border:1px solid ${C.line};border-radius:10px;border-collapse:separate;">
${b.rows
  .map(
    ([label, value], i) => `<tr>
<td style="padding:12px 16px;${i ? `border-top:1px solid ${C.line};` : ''}font-family:${FONT};font-size:13px;line-height:20px;color:${C.muted};width:40%;vertical-align:top;">${escapeHtml(label)}</td>
<td style="padding:12px 16px;${i ? `border-top:1px solid ${C.line};` : ''}font-family:${FONT};font-size:15px;line-height:20px;color:${C.ink};font-weight:600;word-break:break-all;">${escapeHtml(value)}</td>
</tr>`,
  )
  .join('\n')}
</table>`;
    case 'steps':
      return `${b.title ? `<p style="margin:8px 0 12px;font-family:${FONT};font-size:15px;line-height:22px;font-weight:700;color:${C.navy};">${escapeHtml(b.title)}</p>` : ''}
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="margin:0 0 20px;">
${b.items
  .map(
    (s, i) => `<tr>
<td width="36" valign="top" style="padding:0 0 14px;"><div style="width:26px;height:26px;border-radius:13px;background:${C.accent};color:${C.navy};font-family:${FONT};font-size:13px;font-weight:700;line-height:26px;text-align:center;">${i + 1}</div></td>
<td valign="top" style="padding:2px 0 14px;font-family:${FONT};font-size:15px;line-height:22px;color:${C.ink};"><strong style="color:${C.navy};">${escapeHtml(s.title)}</strong><br>${escapeHtml(s.text)}</td>
</tr>`,
  )
  .join('\n')}
</table>`;
    case 'note':
      return `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="margin:4px 0 16px;">
<tr><td style="background:${C.accentTint};border-left:4px solid ${C.accent};border-radius:6px;padding:12px 16px;font-family:${FONT};font-size:13px;line-height:20px;color:${C.ink};">${escapeHtml(b.text)}</td></tr></table>`;
  }
}

function blockText(b: EmailBlock): string {
  switch (b.type) {
    case 'paragraph':
      return b.text;
    case 'code':
      return `    ${b.code}${b.caption ? `\n    (${b.caption})` : ''}`;
    case 'button':
      return `${b.label}: ${b.url}`;
    case 'details':
      return b.rows.map(([label, value]) => `${label}: ${value}`).join('\n');
    case 'steps':
      return [...(b.title ? [b.title] : []), ...b.items.map((s, i) => `${i + 1}. ${s.title}: ${s.text}`)].join('\n');
    case 'note':
      return `Note: ${b.text}`;
  }
}

const companyLine = (address = 'Kozhikode, Kerala, India') => `${BRAND.legalName} · ${address.replace(/\s*\n\s*/g, ', ')}`;

export function renderBrandedEmail(e: BrandedEmail): RenderedEmail {
  const site = e.appUrl.replace(/\/+$/, '');
  const logo = `${site}/brand/rootslocker-logo-email.png`;
  const html = `<!DOCTYPE html>
<html lang="en" xmlns="http://www.w3.org/1999/xhtml">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="x-apple-disable-message-reformatting">
<meta name="color-scheme" content="light">
<meta name="supported-color-schemes" content="light">
<title>${escapeHtml(e.heading)}</title>
</head>
<body style="margin:0;padding:0;background:${C.page};-webkit-text-size-adjust:100%;">
<div style="display:none;max-height:0;overflow:hidden;opacity:0;color:transparent;">${escapeHtml(e.preheader)}</div>
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="background:${C.page};">
<tr><td align="center" style="padding:24px 12px;">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="max-width:600px;">
${ENV_BANNER_SLOT}
<tr><td style="background:${C.white};border-radius:12px 12px 0 0;border-bottom:4px solid ${C.accent};padding:24px 32px;">
<a href="${escapeHtml(safeUrl(site + '/'))}" target="_blank" style="text-decoration:none;"><img src="${escapeHtml(logo)}" width="180" height="60" alt="RootsLocker" style="display:block;border:0;outline:none;width:180px;height:auto;font-family:${FONT};font-size:22px;font-weight:700;color:${C.navy};"></a>
</td></tr>
<tr><td style="background:${C.white};padding:32px 32px 16px;">
<h1 style="margin:0 0 20px;font-family:${FONT};font-size:22px;line-height:30px;font-weight:700;color:${C.navy};">${escapeHtml(e.heading)}</h1>
${e.blocks.map(blockHtml).join('\n')}
<p style="margin:8px 0 16px;font-family:${FONT};font-size:15px;line-height:24px;color:${C.ink};">The RootsLocker team</p>
</td></tr>
<tr><td style="background:${C.navy};border-radius:0 0 12px 12px;padding:20px 32px;">
<p style="margin:0 0 6px;font-family:${FONT};font-size:13px;line-height:20px;font-weight:600;color:${C.white};">${escapeHtml(BRAND.tagline)}</p>
<p style="margin:0 0 6px;font-family:${FONT};font-size:12px;line-height:18px;color:#DDE1F0;">Questions? <a href="mailto:${SUPPORT_CONTACT.email}" style="color:${C.white};text-decoration:underline;">${SUPPORT_CONTACT.email}</a> · WhatsApp ${escapeHtml(SUPPORT_CONTACT.phoneDisplay)} (${escapeHtml(SUPPORT_CONTACT.hours)})</p>
${e.reason ? `<p style="margin:0 0 6px;font-family:${FONT};font-size:12px;line-height:18px;color:#B9C0DE;">${escapeHtml(e.reason)}</p>` : ''}
${e.unsubscribe ? `<p style="margin:0 0 6px;font-family:${FONT};font-size:12px;line-height:18px;color:#B9C0DE;"><a href="${escapeHtml(safeUrl(e.unsubscribe.url))}" target="_blank" style="color:#DDE1F0;text-decoration:underline;">${escapeHtml(e.unsubscribe.label)}</a></p>` : ''}
<p style="margin:0;font-family:${FONT};font-size:11px;line-height:16px;color:#8E98C6;">${escapeHtml(companyLine(e.address))}</p>
</td></tr>
</table>
</td></tr>
</table>
</body>
</html>`;

  const text = [
    e.heading,
    '',
    ...e.blocks.flatMap((b) => [blockText(b), '']),
    'The RootsLocker team',
    '',
    '--',
    BRAND.tagline,
    `Questions? ${SUPPORT_CONTACT.email} · WhatsApp ${SUPPORT_CONTACT.phoneDisplay} (${SUPPORT_CONTACT.hours})`,
    ...(e.reason ? [e.reason] : []),
    ...(e.unsubscribe ? [`${e.unsubscribe.label}: ${e.unsubscribe.url}`] : []),
    companyLine(e.address),
  ].join('\n');

  return { html, text };
}

/**
 * The label shown on every email from a non-production environment, or undefined in production.
 * Anything not literally "production" counts as non-production, so a mistyped stage errs on the side of labelling.
 */
export function environmentLabel(stage: string): string | undefined {
  return stage === 'production' ? undefined : stage.toUpperCase();
}

export function environmentBannerHtml(label: string): string {
  return `<tr><td style="background:${C.accentTint};border:2px dashed ${C.accentText};border-radius:12px;padding:10px 16px;font-family:${FONT};font-size:13px;line-height:20px;color:${C.ink};text-align:center;">
<strong style="color:${C.accentText};letter-spacing:1px;">${escapeHtml(label)} ENVIRONMENT</strong> · This is a test email from a RootsLocker ${escapeHtml(label.toLowerCase())} system. It is not about a real order, payment or account.
</td></tr>
<tr><td style="height:12px;line-height:12px;font-size:0;">&nbsp;</td></tr>`;
}

export function environmentBannerText(label: string): string {
  return `*** ${label} ENVIRONMENT: this is a test email from a RootsLocker ${label.toLowerCase()} system. It is not about a real order, payment or account. ***`;
}
