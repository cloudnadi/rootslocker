import { SESv2Client, SendEmailCommand } from '@aws-sdk/client-sesv2';
import { logger } from '../lib/logger';

export interface EmailMessage {
  to: string;
  subject: string;
  text: string;
  /** Where replies go (e.g. the customer, on a team alert). */
  replyTo?: string;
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
        Content: { Simple: { Subject: { Data: msg.subject }, Body: { Text: { Data: msg.text } } } },
      }),
    );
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
