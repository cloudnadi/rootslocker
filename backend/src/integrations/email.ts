import { SESv2Client, SendEmailCommand } from '@aws-sdk/client-sesv2';
import { ENV_BANNER_SLOT, environmentBannerHtml, environmentBannerText, environmentLabel } from '../lib/email-layout';
import { logger } from '../lib/logger';

export interface EmailMessage {
  to: string;
  subject: string;
  /** Plain-text body. Always sent, so every client can read the email. */
  text: string;
  /** Optional HTML body (lib/email-layout.ts). Sent alongside the text part. */
  html?: string;
  /** Where replies go (e.g. the customer, on a team alert). */
  replyTo?: string;
  /** Files sent with the message (e.g. a GST invoice PDF). */
  attachments?: { filename: string; contentType: string; content: Buffer }[];
}

export interface EmailSender {
  send(msg: EmailMessage): Promise<void>;
}

export class SesEmailSender implements EmailSender {
  constructor(
    private readonly from: string,
    private readonly configurationSet?: string,
    private readonly client = new SESv2Client({}),
  ) {}

  async send(msg: EmailMessage) {
    await this.client.send(
      new SendEmailCommand({
        FromEmailAddress: this.from,
        Destination: { ToAddresses: [msg.to] },
        ...(msg.replyTo ? { ReplyToAddresses: [msg.replyTo] } : {}),
        ConfigurationSetName: this.configurationSet,
        Content: {
          Simple: {
            Subject: { Data: msg.subject, Charset: 'UTF-8' },
            Body: {
              Text: { Data: msg.text, Charset: 'UTF-8' },
              ...(msg.html ? { Html: { Data: msg.html, Charset: 'UTF-8' } } : {}),
            },
            ...(msg.attachments?.length
              ? { Attachments: msg.attachments.map((a) => ({ FileName: a.filename, ContentType: a.contentType, RawContent: new Uint8Array(a.content), ContentDisposition: 'ATTACHMENT' as const, ContentTransferEncoding: 'BASE64' as const })) }
              : {}),
          },
        },
      }),
    );
  }
}

/**
 * The From header: "RootsLocker <no-reply@…>" in production and "RootsLocker STAGING <no-reply@stg…>" elsewhere, so
 * the environment shows in the inbox list before the email is opened. An address that already has a name is kept.
 */
export function senderAddress(address: string, stage: string): string {
  if (address.includes('<')) return address;
  const label = environmentLabel(stage);
  return `RootsLocker${label ? ` ${label}` : ''} <${address}>`;
}

/** Parses EMAIL_RECIPIENT_ALLOWLIST: comma-separated addresses ("qa@example.com") and domains ("@example.com"). */
export function parseAllowlist(raw: string | undefined): string[] {
  return (raw ?? '')
    .split(',')
    .map((s) => s.trim().toLowerCase())
    .filter(Boolean);
}

function allowed(to: string, allowlist: string[]): boolean {
  const addr = to.trim().toLowerCase();
  return allowlist.some((entry) => (entry.startsWith('@') ? addr.endsWith(entry) : addr === entry));
}

/**
 * Keeps staging and production mail apart. Outside production every email:
 *  - has the environment in its subject ("[STAGING] …") and a banner at the top of its text and HTML parts, and
 *  - goes only to addresses on the recipient allowlist, when one is set. Others are dropped (and logged without the
 *    address), so a staging database holding real customers' emails cannot write to them.
 * In production it passes every message through unchanged and ignores the allowlist.
 */
export class EnvironmentEmailSender implements EmailSender {
  private readonly label: string | undefined;

  constructor(
    private readonly inner: EmailSender,
    stage: string,
    private readonly allowlist: string[] = [],
  ) {
    this.label = environmentLabel(stage);
  }

  async send(msg: EmailMessage) {
    const label = this.label;
    if (!label) return this.inner.send(msg);
    if (this.allowlist.length && !allowed(msg.to, this.allowlist)) {
      logger.warn('email to a recipient outside the non-production allowlist was not sent', { environment: label, subject: msg.subject });
      return;
    }
    const tag = `[${label}]`;
    const html = msg.html
      ? msg.html.includes(ENV_BANNER_SLOT)
        ? msg.html.replace(ENV_BANNER_SLOT, environmentBannerHtml(label))
        : msg.html.replace(/<body([^>]*)>/i, (m) => `${m}<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0">${environmentBannerHtml(label)}</table>`)
      : undefined;
    await this.inner.send({
      ...msg,
      subject: msg.subject.startsWith(tag) ? msg.subject : `${tag} ${msg.subject}`,
      text: `${environmentBannerText(label)}\n\n${msg.text}`,
      ...(html ? { html } : {}),
    });
  }
}

/** LOCAL DEVELOPMENT / TESTS: keeps messages in memory and logs a redacted line. */
export class OutboxEmailSender implements EmailSender {
  readonly outbox: EmailMessage[] = [];
  async send(msg: EmailMessage) {
    this.outbox.push(msg);
    logger.debug('email captured by local outbox', { to: msg.to, subject: msg.subject });
  }
}
