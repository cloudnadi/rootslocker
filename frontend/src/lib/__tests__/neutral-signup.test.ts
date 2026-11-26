import { describe, expect, it } from 'vitest';
import { codeErrorMessage, isEmailTaken, resendCodeNeutral, signUpNeutral } from '../auth/neutral-signup';
import { t } from '@/i18n';

const err = (code: string, message = code) => Object.assign(new Error(message), { code });
const params = { email: ' Aiko@Example.com ', password: 'Abcdefghij1!', fullName: 'Aiko', country: 'JP', currency: 'JPY' };

describe('BUG-014: sign-up never reveals an existing account', () => {
  it('treats a taken email like a new one and asks for a fresh code', async () => {
    const calls: string[] = [];
    const auth = { signUp: async () => { calls.push('signUp'); throw err('UsernameExistsException', 'User already exists'); }, resendCode: async (e: string) => { calls.push(`resend:${e}`); } };
    await expect(signUpNeutral(auth, params)).resolves.toBeUndefined();
    expect(calls).toEqual(['signUp', 'resend:aiko@example.com']);
  });

  it('passes other sign-up errors through', async () => {
    const auth = { signUp: async () => { throw err('InvalidPasswordException', 'Password did not conform with policy'); }, resendCode: async () => {} };
    await expect(signUpNeutral(auth, params)).rejects.toThrow('Password did not conform');
  });

  it('recognises the local stand-in\'s message as well as the Cognito code', () => {
    expect(isEmailTaken(err('UsernameExistsException'))).toBe(true);
    expect(isEmailTaken(new Error('An account with this email already exists'))).toBe(true);
    expect(isEmailTaken(err('InvalidPasswordException'))).toBe(false);
  });

  it('"Resend code" hides "already confirmed" but not throttling', async () => {
    await expect(resendCodeNeutral({ resendCode: async () => { throw err('InvalidParameterException', 'User is already confirmed.'); } }, 'a@b.c')).resolves.toBeUndefined();
    await expect(resendCodeNeutral({ resendCode: async () => { throw err('LimitExceededException', 'Attempt limit exceeded, please try after some time.'); } }, 'a@b.c')).rejects.toThrow('Attempt limit');
  });

  it('a wrong code and a code for an existing account read the same', () => {
    const same = t('auth.codeInvalid');
    expect(codeErrorMessage(err('CodeMismatchException', 'Invalid verification code provided, please try again.'))).toBe(same);
    expect(codeErrorMessage(err('NotAuthorizedException', 'User cannot be confirmed. Current status is CONFIRMED'))).toBe(same);
    expect(codeErrorMessage(err('ExpiredCodeException'))).toBe(same);
    expect(codeErrorMessage(err('LimitExceededException', 'Attempt limit exceeded, please try after some time.'))).toBe('Attempt limit exceeded, please try after some time.');
  });
});
