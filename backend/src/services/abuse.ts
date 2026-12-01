import { createHash, createHmac } from 'node:crypto';
import type { CaptchaAction } from '../integrations/captcha';
import { AppError } from '../lib/errors';
import type { Deps } from './context';
import { serverSecret } from '../lib/server-secret';

/**
 * Abuse controls for the anonymous endpoints. AWS WAF (per-IP rate rules) and API Gateway route throttling are the
 * outer layers; these checks are the exact per-IP limits, the bot check and the honeypot, enforced in the Lambda.
 */

export interface IpLimit {
  /** Counter name, e.g. "contact". */
  scope: string;
  max: number;
  windowSeconds: number;
}

/** Public form limits: 5 submissions per IP per 5 minutes. */
export const FORM_LIMIT = { max: 5, windowSeconds: 300 } as const;

/** Counts this request against the caller's IP (stored only as a keyed hash) and throws 429 once over the limit. */
export async function limitByIp(deps: Deps, limit: IpLimit, ip: string | undefined) {
  const key = createHmac('sha256', serverSecret()).update(ip ?? 'unknown').digest('hex').slice(0, 32);
  const count = await deps.repos.shipCheckCounters.hit(`RATE#${limit.scope}#${key}`, limit.windowSeconds, deps.clock.now());
  if (count > limit.max) {
    throw new AppError(429, 'RATE_LIMITED', 'Too many requests from your network. Please wait a few minutes and try again.');
  }
}

/** Rejects a missing or invalid bot-check token for `action` (the form). A no-op while the bot check is not configured. */
export async function requireCaptcha(deps: Deps, body: unknown, ip: string | undefined, action: CaptchaAction) {
  if (!deps.captcha.enabled) return;
  const token = (body as { captchaToken?: unknown } | undefined)?.captchaToken;
  // A token is good for one submission. Cloudflare refuses a reused token too, but this does not depend on it: a token
  // seen in the last 10 minutes (the token's own lifetime is 5) is refused here, without calling Cloudflare (BUG-021).
  if (typeof token === 'string' && token.length > 0 && token.length <= 2048) {
    const seen = await deps.repos.shipCheckCounters.hit(`CAPTCHA#${createHash('sha256').update(token).digest('hex').slice(0, 40)}`, 600, deps.clock.now());
    if (seen > 1) throw new AppError(400, 'CAPTCHA_FAILED', 'Please complete the verification ("I am human") and try again.');
  }
  let ok: boolean;
  try {
    ok = await deps.captcha.verify(typeof token === 'string' ? token : undefined, ip, action);
  } catch {
    throw new AppError(503, 'CAPTCHA_UNAVAILABLE', 'We could not verify you are human right now. Please try again in a moment.');
  }
  if (!ok) throw new AppError(400, 'CAPTCHA_FAILED', 'Please complete the verification ("I am human") and try again.');
}

/** The hidden "website" field is for bots only: any value means a bot filled in the form. */
export function rejectHoneypot(body: unknown) {
  const v = (body as { website?: unknown } | undefined)?.website;
  if (v !== undefined && v !== null && v !== '') throw new AppError(400, 'INVALID_SUBMISSION', 'Invalid submission.');
}
