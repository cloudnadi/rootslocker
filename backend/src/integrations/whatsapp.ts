import type { UserProfile } from '@rootslocker/shared';
import { logger } from '../lib/logger';
import type { NotificationChannelSender } from '../services/notifications';

/**
 * WhatsApp Business Cloud API (Meta) sender for customer status updates.
 *
 * Business-initiated WhatsApp messages must use a pre-approved TEMPLATE. We use one generic
 * UTILITY template with two body parameters, so every notification event (and any admin-edited
 * copy) reuses it without a new Meta approval per event:
 *
 *   Name: rootslocker_update   Category: Utility   Language: en
 *   Body: "{{1}}\n\n{{2}}\n\n— RootsLocker"      ({{1}} = title, {{2}} = message)
 *
 * Only customers who ticked the WhatsApp preference and have a phone number are messaged
 * (the opt-in check lives in `notify`). Promotions are NOT sent through this path: they need a
 * separate MARKETING template and explicit marketing consent.
 */
export interface WhatsAppCredentials {
  accessToken: string;
  phoneNumberId: string;
  /** Meta app secret: verifies the signature on inbound webhook calls (STOP replies). */
  appSecret?: string;
  /** Shared string we give Meta when subscribing the webhook; echoed back in its verification request. */
  verifyToken?: string;
}

/** Template sending and webhook secrets, used by promotions and the inbound webhook. */
export interface WhatsAppTemplateSender {
  sendTemplate(params: {
    to: string;
    templateName: string;
    languageCode: string;
    parameters: string[];
  }): Promise<void>;
  webhookSecrets(): Promise<{ appSecret?: string; verifyToken?: string } | null>;
}

export interface WhatsAppOptions {
  templateName: string;
  languageCode: string;
  apiVersion: string;
  apiBaseUrl: string;
}

export const DEFAULT_WHATSAPP_OPTIONS: WhatsAppOptions = {
  templateName: 'rootslocker_update',
  languageCode: 'en',
  apiVersion: 'v21.0',
  apiBaseUrl: 'https://graph.facebook.com',
};

/** Missing or Terraform-placeholder values mean "not configured". */
export function isConfigured(
  c: Partial<WhatsAppCredentials> | null | undefined,
): c is WhatsAppCredentials {
  return (
    !!c &&
    [c.accessToken, c.phoneNumberId].every(
      (v) => typeof v === 'string' && v.length > 0 && !v.includes('PLACEHOLDER'),
    )
  );
}

/**
 * WhatsApp wants digits only, with country code. Accepts "+91 79949 72262", "0091-…" and similar.
 * A bare 10-digit number is assumed Indian (the platform's home market); anything else must
 * carry its country code. Returns undefined when it cannot be a valid number.
 */
export function toWhatsAppNumber(phone: string | undefined): string | undefined {
  if (!phone) return undefined;
  let digits = phone.replace(/[^\d+]/g, '');
  if (digits.startsWith('+')) digits = digits.slice(1);
  else if (digits.startsWith('00')) digits = digits.slice(2);
  else if (digits.length === 10) digits = `91${digits}`;
  return /^[1-9]\d{9,14}$/.test(digits) ? digits : undefined;
}

type Fetch = typeof fetch;

export class WhatsAppCloudSender implements NotificationChannelSender, WhatsAppTemplateSender {
  readonly channel = 'WHATSAPP' as const;

  constructor(
    private readonly credentials: () => Promise<WhatsAppCredentials | null>,
    private readonly options: WhatsAppOptions = DEFAULT_WHATSAPP_OPTIONS,
    private readonly http: Fetch = fetch,
  ) {}

  async send({
    user,
    subject,
    body,
    event,
  }: Parameters<NotificationChannelSender['send']>[0]): Promise<void> {
    const to = toWhatsAppNumber(user.phone);
    if (!to) throw new Error('customer has no valid WhatsApp number');
    await this.sendTemplate({
      to,
      templateName: this.options.templateName,
      languageCode: this.options.languageCode,
      parameters: [subject, body],
      event,
    });
  }

  async webhookSecrets() {
    const creds = await this.credentials();
    return creds ? { appSecret: creds.appSecret, verifyToken: creds.verifyToken } : null;
  }

  async sendTemplate({
    to,
    templateName,
    languageCode,
    parameters,
    event,
  }: {
    to: string;
    templateName: string;
    languageCode: string;
    parameters: string[];
    event?: string;
  }): Promise<void> {
    const creds = await this.credentials();
    // Not configured yet: `notify` logs this and carries on; it never breaks the business operation.
    if (!creds) throw new Error('WhatsApp is not configured');
    const res = await this.http(
      `${this.options.apiBaseUrl}/${this.options.apiVersion}/${creds.phoneNumberId}/messages`,
      {
        method: 'POST',
        headers: {
          authorization: `Bearer ${creds.accessToken}`,
          'content-type': 'application/json',
        },
        body: JSON.stringify({
          messaging_product: 'whatsapp',
          to,
          type: 'template',
          template: {
            name: templateName,
            language: { code: languageCode },
            components: parameters.length
              ? [
                  {
                    type: 'body',
                    parameters: parameters.map((p) => ({ type: 'text', text: clean(p) })),
                  },
                ]
              : [],
          },
        }),
      },
    );
    if (!res.ok) {
      const detail = (await res.json().catch(() => ({}))) as {
        error?: { message?: string; code?: number };
      };
      logger.warn('whatsapp send rejected', {
        event,
        status: res.status,
        code: detail.error?.code,
      });
      throw new Error(`WhatsApp API ${res.status}: ${detail.error?.message ?? 'request failed'}`);
    }
  }
}

/** Template parameters may not contain newlines, tabs or 4+ consecutive spaces, and are capped in length. */
function clean(text: string): string {
  return text
    .replace(/[\r\n\t]+/g, ' ')
    .replace(/ {4,}/g, '   ')
    .trim()
    .slice(0, 1024);
}

/** LOCAL DEVELOPMENT / TESTS: captures messages instead of calling Meta. */
export class OutboxWhatsAppSender implements NotificationChannelSender, WhatsAppTemplateSender {
  readonly channel = 'WHATSAPP' as const;
  readonly templates: Array<{
    to: string;
    templateName: string;
    languageCode: string;
    parameters: string[];
  }> = [];
  /** Numbers to reject, to exercise failure handling. */
  readonly rejected = new Set<string>();
  secrets: { appSecret?: string; verifyToken?: string } | null = {
    appSecret: 'local-app-secret',
    verifyToken: 'local-verify-token',
  };
  async sendTemplate(p: {
    to: string;
    templateName: string;
    languageCode: string;
    parameters: string[];
  }) {
    if (this.rejected.has(p.to)) throw new Error('WhatsApp API 400: recipient not on WhatsApp');
    this.templates.push(p);
  }
  async webhookSecrets() {
    return this.secrets;
  }
  readonly outbox: Array<{ to: string; subject: string; body: string }> = [];
  async send({ user, subject, body }: { user: UserProfile; subject: string; body: string }) {
    const to = toWhatsAppNumber(user.phone);
    if (!to) throw new Error('customer has no valid WhatsApp number');
    this.outbox.push({ to, subject, body });
    logger.debug('whatsapp captured by local outbox', { subject });
  }
}

/**
 * Credentials come from WHATSAPP_ACCESS_TOKEN / WHATSAPP_PHONE_NUMBER_ID (local testing) or the
 * `whatsapp` entry of the Secrets Manager secret named by WHATSAPP_SECRET_ARN, cached for five
 * minutes so token rotation needs no redeploy.
 */
export function whatsappCredentialLoader(
  env: NodeJS.ProcessEnv = process.env,
): (() => Promise<WhatsAppCredentials | null>) | undefined {
  if (env.WHATSAPP_ACCESS_TOKEN || env.WHATSAPP_PHONE_NUMBER_ID) {
    const fromEnv = {
      accessToken: env.WHATSAPP_ACCESS_TOKEN ?? '',
      phoneNumberId: env.WHATSAPP_PHONE_NUMBER_ID ?? '',
      appSecret: env.WHATSAPP_APP_SECRET || undefined,
      verifyToken: env.WHATSAPP_VERIFY_TOKEN || undefined,
    };
    return async () => (isConfigured(fromEnv) ? fromEnv : null);
  }
  const secretArn = env.WHATSAPP_SECRET_ARN;
  if (!secretArn) return undefined;
  let cached: { at: number; value: WhatsAppCredentials | null } | undefined;
  return async () => {
    if (cached && Date.now() - cached.at < (cached.value ? 5 * 60_000 : 30_000))
      return cached.value;
    try {
      const { SecretsManagerClient, GetSecretValueCommand } =
        await import('@aws-sdk/client-secrets-manager');
      const res = await new SecretsManagerClient({}).send(
        new GetSecretValueCommand({ SecretId: secretArn }),
      );
      const parsed = JSON.parse(res.SecretString ?? '{}') as {
        whatsapp?: Partial<WhatsAppCredentials>;
      };
      cached = { at: Date.now(), value: isConfigured(parsed.whatsapp) ? parsed.whatsapp : null };
    } catch (err) {
      logger.error('could not load WhatsApp secret', { err });
      cached = { at: Date.now(), value: null };
    }
    return cached.value;
  };
}

/** The real sender when a credential source exists, the local outbox when running locally, otherwise none. */
export function buildWhatsApp(
  env: NodeJS.ProcessEnv = process.env,
  isLocal = false,
): (NotificationChannelSender & WhatsAppTemplateSender) | undefined {
  const loader = whatsappCredentialLoader(env);
  if (loader) {
    return new WhatsAppCloudSender(loader, {
      ...DEFAULT_WHATSAPP_OPTIONS,
      templateName: env.WHATSAPP_TEMPLATE_NAME || DEFAULT_WHATSAPP_OPTIONS.templateName,
      languageCode: env.WHATSAPP_TEMPLATE_LANGUAGE || DEFAULT_WHATSAPP_OPTIONS.languageCode,
    });
  }
  return isLocal ? new OutboxWhatsAppSender() : undefined;
}
