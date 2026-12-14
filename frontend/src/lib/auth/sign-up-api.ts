import { env } from '../env';
import type { SignUpParams } from './types';

/**
 * Customer sign-up through the RootsLocker API (BUG-012). Cognito's own SignUp is switched off because it answers
 * "User already exists" for a taken email; these endpoints never reveal that.
 *
 * Errors come back with the Cognito-style `code` the sign-up screens already handle (neutral-signup.ts), so a wrong
 * code, a throttle and a weak password read the same as before.
 */
export type PostJson = (path: string, body: unknown) => Promise<void>;

const COGNITO_CODE: Record<string, string> = {
  CODE_INVALID: 'CodeMismatchException',
  RATE_LIMITED: 'LimitExceededException',
  PASSWORD_INVALID: 'InvalidPasswordException',
};

export const postJson: PostJson = async (path, body) => {
  let res: Response;
  try {
    res = await fetch(`${env.apiUrl}${path}`, {
      method: 'POST',
      headers: { accept: 'application/json', 'content-type': 'application/json' },
      body: JSON.stringify(body),
      credentials: 'omit',
    });
  } catch {
    throw Object.assign(new Error('Could not reach RootsLocker. Check your connection and try again.'), { code: 'NetworkError' });
  }
  if (res.ok) return;
  const data = (await res.json().catch(() => ({}))) as { error?: { code?: string; message?: string } };
  const apiCode = data.error?.code ?? (res.status === 429 ? 'RATE_LIMITED' : 'ERROR');
  const message = data.error?.message ?? (res.status === 429 ? 'Too many requests. Please wait a minute and try again.' : 'Something went wrong.');
  throw Object.assign(new Error(message), { code: COGNITO_CODE[apiCode] ?? apiCode, status: res.status });
};

/** Sends a code to a new email (or a note to the owner of a taken one). The same answer either way. */
export const requestSignUpCode = (post: PostJson, email: string) => post('/public/sign-up', { email: email.trim().toLowerCase() });

/** With the right code, creates the account (verified email, this password) with its profile and locker. */
export const completeSignUp = (post: PostJson, p: SignUpParams, code: string) =>
  post('/public/sign-up/verify', {
    email: p.email.trim().toLowerCase(),
    code: code.trim(),
    password: p.password,
    fullName: p.fullName.trim(),
    country: p.country,
    currency: p.currency,
    ...(p.phone?.trim() ? { phone: p.phone.trim() } : {}),
  });
