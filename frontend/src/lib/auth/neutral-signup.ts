import { t } from '@/i18n';
import type { AuthClient, SignUpParams } from './types';

/**
 * Sign-up that never tells the visitor whether an email already has an account (BUG-014).
 *
 * Cognito answers SignUp for a taken email with UsernameExistsException, and showing that ("User already exists") lets
 * anyone test which addresses are customers. So a taken email gets the same next step as a new one: the "enter the
 * code we sent" screen. If the earlier sign-up was never verified, a fresh code goes to that address, so its owner can
 * still finish; a verified owner gets nothing and can sign in or reset the password from the same screen.
 */

type Coded = { code?: string; name?: string; message?: string };
const codeOf = (err: unknown) => (err as Coded)?.code ?? (err as Coded)?.name ?? '';

export const isEmailTaken = (err: unknown) => codeOf(err) === 'UsernameExistsException' || /already exists/i.test((err as Coded)?.message ?? '');

/** Throttling is about the visitor, not the account, so it may be shown as it is. */
const isThrottled = (err: unknown) => ['LimitExceededException', 'TooManyRequestsException', 'TooManyFailedAttemptsException'].includes(codeOf(err));

export async function signUpNeutral(auth: Pick<AuthClient, 'signUp' | 'resendCode'>, p: SignUpParams): Promise<void> {
  try {
    await auth.signUp(p);
  } catch (err) {
    if (!isEmailTaken(err)) throw err;
    // Same outcome as a new address. Errors are ignored: a verified account has no code to resend.
    await auth.resendCode(p.email.trim().toLowerCase()).catch(() => undefined);
  }
}

/** "Resend code": a verified account answers "User is already confirmed", which must not show. */
export async function resendCodeNeutral(auth: Pick<AuthClient, 'resendCode'>, email: string): Promise<void> {
  try {
    await auth.resendCode(email);
  } catch (err) {
    if (isThrottled(err)) throw err;
  }
}

/**
 * The message for a failed code. A wrong code, an expired one and "User cannot be confirmed. Current status is
 * CONFIRMED" (a code typed for an account that already exists) all read the same.
 */
export function codeErrorMessage(err: unknown): string {
  if (isThrottled(err)) return (err as Coded).message || t('common.errorGeneric');
  if (['CodeMismatchException', 'ExpiredCodeException', 'NotAuthorizedException', 'UserNotFoundException', 'InvalidParameterException'].includes(codeOf(err))) return t('auth.codeInvalid');
  if (/code/i.test((err as Coded)?.message ?? '')) return t('auth.codeInvalid');
  return t('common.errorGeneric');
}
