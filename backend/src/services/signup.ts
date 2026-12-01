import { createHmac, randomInt, timingSafeEqual } from 'node:crypto';
import { getCountry } from '@rootslocker/shared';
import { z } from 'zod';
import { IdentityExistsError, InvalidPasswordError } from '../integrations/customer-identity';
import { AppError, badRequest } from '../lib/errors';
import { logger } from '../lib/logger';
import { parse } from '../lib/validation';
import { limitByIp } from './abuse';
import type { Deps } from './context';
import { ensureProfile, profileInput } from './profile';
import { serverSecret } from '../lib/server-secret';

/**
 * Customer sign-up through our API (BUG-012). Cognito's own SignUp is switched off, because it answers "User already
 * exists" for a taken email and anyone can call it. Here no answer depends on whether the email has an account:
 *
 *  1. POST /public/sign-up {email} → always 202. A new email gets a 6-digit code; an email that already has an account
 *     gets a note to its owner instead ("you already have an account: sign in or reset your password").
 *  2. POST /public/sign-up/verify {email, code, password, name, country, currency} → with the right code the account
 *     is created (email verified, the person's own password) with its profile and locker. A wrong, expired or used
 *     code, and a code for an email that has an account, all get the same 400 CODE_INVALID.
 */

const CODE_TTL_S = 15 * 60;
const MAX_ATTEMPTS = 5;
/** Emails per address per 15 minutes; more are dropped silently, so the answer stays the same. */
const MAX_EMAILS = 3;
export const SIGNUP_IP_LIMIT = { max: 10, windowSeconds: 600 } as const;
export const VERIFY_IP_LIMIT = { max: 20, windowSeconds: 600 } as const;

const secret = serverSecret;
const keyed = (purpose: string, value: string) => createHmac('sha256', secret()).update(`${purpose}:${value}`).digest('hex');
const emailKey = (email: string) => keyed('signup-email', email).slice(0, 40);
const epoch = (d: Date) => Math.floor(d.getTime() / 1000);

const emailField = z.string().trim().toLowerCase().email('Enter a valid email address').max(254);
const startInput = z.object({ email: emailField });
const verifyInput = z.object({
  email: emailField,
  code: z.string().trim().regex(/^\d{6}$/, 'Enter the 6-digit code'),
  password: z.string().min(1).max(256),
  fullName: z.unknown(),
  phone: z.unknown().optional(),
  country: z.unknown(),
  currency: z.unknown(),
  preferredLanguage: z.unknown().optional(),
});

const codeInvalid = () => new AppError(400, 'CODE_INVALID', 'That code is not right or has expired. Check the email or ask for a new code.');

export async function startSignUp(deps: Deps, input: unknown, ip: string | undefined): Promise<{ sent: true }> {
  await limitByIp(deps, { scope: 'signup', ...SIGNUP_IP_LIMIT }, ip);
  const { email } = parse(startInput, input);
  const key = emailKey(email);
  const now = deps.clock.now();
  // The same for taken and new addresses, so it tells nothing; it only stops anyone flooding one inbox.
  if ((await deps.repos.shipCheckCounters.hit(`SIGNUP_EMAIL#${key}`, CODE_TTL_S, now)) > MAX_EMAILS) return { sent: true };

  const status = await deps.identity.status(email);
  const login = `${deps.settings.appUrl}/login/`;
  const reset = `${deps.settings.appUrl}/forgot-password/`;
  const code = String(randomInt(0, 1_000_000)).padStart(6, '0');
  // Written for both kinds of address so they take the same time; for a taken one it is a hash nothing can match.
  const codeHash = status === 'EXISTS' ? keyed('signup-none', `${email}:${randomInt(0, 2 ** 47)}`) : keyed('signup-code', `${email}:${code}`);
  await deps.repos.signUpCodes.put(key, { codeHash, attempts: 0, expiresAt: epoch(now) + CODE_TTL_S });
  try {
    if (status === 'EXISTS') {
      await deps.email.send({
        to: email,
        subject: 'Your RootsLocker account',
        text: [
          'Someone asked to create a RootsLocker account with this email address. You already have an account, so no new one was made.',
          '',
          `Sign in: ${login}`,
          `Forgot your password? Reset it: ${reset}`,
          '',
          'If this was not you, you can ignore this email. Your account has not changed.',
        ].join('\n'),
      });
    } else {
      await deps.email.send({
        to: email,
        subject: 'Your RootsLocker verification code',
        text: [
          `Your RootsLocker verification code is ${code}`,
          '',
          'Enter it on the sign-up page within 15 minutes to finish creating your account.',
          'If you did not ask to create a RootsLocker account, you can ignore this email.',
        ].join('\n'),
      });
    }
  } catch (err) {
    // Same answer either way; the person can ask for a new code.
    logger.error('sign-up email failed', { err, existing: status === 'EXISTS' });
  }
  return { sent: true };
}

export async function verifySignUp(deps: Deps, input: unknown, ip: string | undefined): Promise<{ created: true }> {
  await limitByIp(deps, { scope: 'signup-verify', ...VERIFY_IP_LIMIT }, ip);
  const data = parse(verifyInput, input);
  // Profile details are checked first, so a bad country never leaves a half-made account.
  const profile = parse(profileInput, {
    fullName: data.fullName, phone: data.phone || undefined, country: data.country, preferredCurrency: data.currency, preferredLanguage: data.preferredLanguage ?? 'en',
  });
  if (!getCountry(profile.country)) throw badRequest('Unsupported country');
  const key = emailKey(data.email);
  const now = deps.clock.now();
  const pending = await deps.repos.signUpCodes.get(key, now);
  if (!pending || pending.attempts >= MAX_ATTEMPTS) throw codeInvalid();
  const expected = Buffer.from(pending.codeHash, 'hex');
  const given = Buffer.from(keyed('signup-code', `${data.email}:${data.code}`), 'hex');
  if (expected.length !== given.length || !timingSafeEqual(expected, given)) {
    await deps.repos.signUpCodes.put(key, { ...pending, attempts: pending.attempts + 1 });
    throw codeInvalid();
  }

  let sub: string;
  try {
    ({ sub } = await deps.identity.create({ email: data.email, password: data.password, fullName: profile.fullName, country: profile.country, currency: profile.preferredCurrency }));
  } catch (err) {
    if (err instanceof IdentityExistsError) { await deps.repos.signUpCodes.delete(key); throw codeInvalid(); } // registered meanwhile
    if (err instanceof InvalidPasswordError) throw new AppError(400, 'PASSWORD_INVALID', 'Use at least 12 characters with upper- and lower-case letters, a number and a symbol.');
    throw err;
  }
  await deps.repos.signUpCodes.delete(key);
  try {
    await ensureProfile(deps, { userId: sub, email: data.email }, profile);
  } catch (err) {
    // The account exists; the website creates the profile on first sign-in (POST /auth/profile) if this failed.
    logger.error('sign-up profile creation failed', { err });
  }
  return { created: true };
}
