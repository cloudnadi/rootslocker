import { logger } from '../lib/logger';

/**
 * Bot check for the public forms (Cloudflare Turnstile). The rest of the app only uses `CaptchaVerifier`,
 * so another provider can replace it by adding a class and wiring it in `container.ts`.
 */
export interface CaptchaVerifier {
  /** False when no secret is configured: the check is skipped (local dev, or before keys exist). */
  readonly enabled: boolean;
  /**
   * Resolves true for a valid, unused token issued for `action` (the form it was rendered in) on one of our own
   * hostnames. Rejects only when the provider could not be reached.
   */
  verify(token: string | undefined, ip?: string, action?: CaptchaAction): Promise<boolean>;
}

/**
 * The forms that carry a Turnstile widget, as the widget's `action`. The frontend renders each widget with the same
 * name (frontend/src/lib/captcha.tsx), and siteverify must return it, so a token from one form cannot be spent on
 * another. 1–32 characters: letters, digits, "_" and "-".
 */
export const CAPTCHA_ACTIONS = ['contact', 'quote_request', 'ship_check'] as const;
export type CaptchaAction = (typeof CAPTCHA_ACTIONS)[number];

export class DisabledCaptcha implements CaptchaVerifier {
  readonly enabled = false;
  async verify() {
    return true;
  }
}

const SITEVERIFY_URL = 'https://challenges.cloudflare.com/turnstile/v0/siteverify';

export class TurnstileCaptcha implements CaptchaVerifier {
  readonly enabled = true;
  constructor(
    private readonly secret: () => Promise<string | null>,
    private readonly fetchImpl: typeof fetch = fetch,
    /** Hostnames a token may come from (turnstileAllowedHostnames). Empty = not checked (local tests only). */
    private readonly hostnames: readonly string[] = [],
    /**
     * Staging and production: a missing or PLACEHOLDER secret blocks the forms (503) instead of letting every token
     * through (BUG-021). Elsewhere it stays off, so local development works before keys exist.
     */
    private readonly failClosed = false,
  ) {}

  async verify(token: string | undefined, ip?: string, action?: CaptchaAction) {
    // A missing/oversized token is a plain failure: no call to the provider.
    if (!token || token.length > 2048) return false;
    const secret = await this.secret();
    if (!secret) {
      if (this.failClosed) {
        logger.error('Turnstile secret is not configured: public forms are blocked until it is stored (docs/turnstile.md)');
        throw new Error('Turnstile secret not configured');
      }
      return true; // local/dev before keys exist: not enforced
    }
    const body = new URLSearchParams({ secret, response: token });
    if (ip) body.set('remoteip', ip);
    const res = await this.fetchImpl(SITEVERIFY_URL, { method: 'POST', body, signal: AbortSignal.timeout(5000) });
    if (!res.ok) throw new Error(`Turnstile siteverify failed: ${res.status}`);
    const out = (await res.json()) as { success?: boolean; action?: string; hostname?: string; 'error-codes'?: string[] };
    if (out.success !== true) return false;
    // Fail closed: the token must be for this form and from one of our own sites.
    if (action && out.action !== action) {
      logger.warn('Turnstile token for another action', { expected: action, got: out.action });
      return false;
    }
    if (this.hostnames.length && !(out.hostname && this.hostnames.includes(out.hostname.toLowerCase()))) {
      logger.warn('Turnstile token from an unexpected hostname', { hostname: out.hostname });
      return false;
    }
    return true;
  }
}

const LOCAL_HOSTS = new Set(['localhost', '127.0.0.1']);

/**
 * Hostnames a Turnstile token may come from: TURNSTILE_ALLOWED_HOSTNAMES (comma-separated) if set, otherwise the
 * host of APP_URL (the site's own domain, set on every Lambda by Terraform). Production never accepts localhost.
 */
export function turnstileAllowedHostnames(env: NodeJS.ProcessEnv = process.env): string[] {
  const fromList = (env.TURNSTILE_ALLOWED_HOSTNAMES ?? '').split(',').map((h) => h.trim().toLowerCase()).filter(Boolean);
  let hosts = fromList;
  if (!hosts.length && env.APP_URL) {
    try {
      hosts = [new URL(env.APP_URL).hostname.toLowerCase()];
    } catch {
      hosts = [];
    }
  }
  return env.STAGE === 'production' ? hosts.filter((h) => !LOCAL_HOSTS.has(h)) : hosts;
}

/** Stages where an unconfigured bot check must block the forms rather than be skipped. */
export const captchaFailsClosed = (env: NodeJS.ProcessEnv = process.env) => ['staging', 'production'].includes(env.STAGE ?? '');

/** Secret from TURNSTILE_SECRET_KEY (local/tests) or the Secrets Manager secret `{ "secretKey": "…" }` (AWS). */
export function turnstileSecretLoader(env: NodeJS.ProcessEnv = process.env): (() => Promise<string | null>) | undefined {
  const usable = (k: unknown): k is string => typeof k === 'string' && k.length > 8 && !k.includes('PLACEHOLDER');
  if (env.TURNSTILE_SECRET_KEY) return async () => (usable(env.TURNSTILE_SECRET_KEY) ? env.TURNSTILE_SECRET_KEY : null);
  const secretArn = env.TURNSTILE_SECRET_ARN;
  if (!secretArn) return undefined;
  let cached: { at: number; value: string | null } | undefined;
  return async () => {
    if (cached && Date.now() - cached.at < (cached.value ? 5 * 60_000 : 30_000)) return cached.value;
    try {
      const { SecretsManagerClient, GetSecretValueCommand } = await import('@aws-sdk/client-secrets-manager');
      const res = await new SecretsManagerClient({}).send(new GetSecretValueCommand({ SecretId: secretArn }));
      const parsed = JSON.parse(res.SecretString ?? '{}') as { secretKey?: unknown };
      cached = { at: Date.now(), value: usable(parsed.secretKey) ? parsed.secretKey : null };
    } catch (err) {
      logger.error('could not load the Turnstile secret', { err });
      throw err; // fail closed: do not silently stop checking because Secrets Manager hiccuped
    }
    return cached.value;
  };
}
