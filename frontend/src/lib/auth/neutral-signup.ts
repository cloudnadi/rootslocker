import { t } from '@/i18n';
import type { AuthClient, SignUpParams } from './types';

/**
 * Sign-up that never tells the visitor whether an email already has an account (BUG-014, BUG-012).
 *
 * Since BUG-012 the API's sign-up never says so either (Cognito's SignUp is switched off): a taken email gets the same
 * "enter the code we sent" screen, and its owner gets a "you already have an account" email instead of a code. These
 * wrappers stay for the local-dev client, which still throws UsernameExistsException, and keep a wrong code, a used
 * one and an expired one reading the same.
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
  if (codeOf(err) === 'InvalidPasswordException') return t('auth.passwordHint');
  if (['CodeMismatchException', 'ExpiredCodeException', 'NotAuthorizedException', 'UserNotFoundException', 'InvalidParameterException'].includes(codeOf(err))) return t('auth.codeInvalid');
  if (/code/i.test((err as Coded)?.message ?? '')) return t('auth.codeInvalid');
  return t('common.errorGeneric');
}
