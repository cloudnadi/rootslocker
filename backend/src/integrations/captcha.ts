import { logger } from '../lib/logger';

/**
 * Bot check for the public forms (Cloudflare Turnstile). The rest of the app only uses `CaptchaVerifier`,
 * so another provider can replace it by adding a class and wiring it in `container.ts`.
 */
export interface CaptchaVerifier {
  /** False when no secret is configured: the check is skipped (local dev, or before keys exist). */
  readonly enabled: boolean;
  /** Resolves true for a valid, unused token. Rejects only when the provider could not be reached. */
  verify(token: string | undefined, ip?: string): Promise<boolean>;
}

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
  ) {}

  async verify(token: string | undefined, ip?: string) {
    // A missing/oversized token is a plain failure: no call to the provider.
    if (!token || token.length > 2048) return false;
    const secret = await this.secret();
    if (!secret) return true; // still the PLACEHOLDER secret: not configured yet, so not enforced
    const body = new URLSearchParams({ secret, response: token });
    if (ip) body.set('remoteip', ip);
    const res = await this.fetchImpl(SITEVERIFY_URL, { method: 'POST', body, signal: AbortSignal.timeout(5000) });
    if (!res.ok) throw new Error(`Turnstile siteverify failed: ${res.status}`);
    return ((await res.json()) as { success?: boolean }).success === true;
  }
}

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
