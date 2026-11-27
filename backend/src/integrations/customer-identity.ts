import {
  AdminCreateUserCommand,
  AdminDeleteUserCommand,
  AdminGetUserCommand,
  AdminSetUserPasswordCommand,
  CognitoIdentityProviderClient,
  InvalidPasswordException,
  UsernameExistsException,
  UserNotFoundException,
} from '@aws-sdk/client-cognito-identity-provider';
import { randomUUID } from 'node:crypto';
import { AppError } from '../lib/errors';

/**
 * Customer sign-in accounts (the CUSTOMER user pool), as the sign-up service needs them (BUG-012).
 *
 * Self sign-up is switched off in Cognito: its SignUp answers "User already exists" for a taken email, which anyone
 * can call with the public client id. Accounts are created here instead, only after the email code was checked, and
 * the API's answers never depend on whether the email was taken.
 */
export type IdentityStatus =
  /** No account. */
  | 'NONE'
  /** Left over from the old Cognito sign-up: registered but never verified. Treated as free and replaced. */
  | 'UNCONFIRMED'
  /** A real account (verified, or created by staff). */
  | 'EXISTS';

export interface NewCustomerIdentity {
  email: string;
  password: string;
  fullName: string;
  country: string;
  currency: string;
}

export interface CustomerIdentity {
  status(email: string): Promise<IdentityStatus>;
  /**
   * Creates a confirmed account with a verified email and the person's own password, replacing an UNCONFIRMED leftover.
   * Throws IdentityExistsError if a real account has the email, InvalidPasswordError if the password breaks the policy.
   */
  create(input: NewCustomerIdentity): Promise<{ sub: string }>;
}

export class IdentityExistsError extends Error {}
export class InvalidPasswordError extends Error {}

/** Same rules as the customer pool (infrastructure/modules/cognito): 12+ characters, upper, lower, number, symbol. */
export const meetsPasswordPolicy = (p: string) =>
  p.length >= 12 && p.length <= 256 && /[a-z]/.test(p) && /[A-Z]/.test(p) && /\d/.test(p) && /[^A-Za-z0-9]/.test(p);

/** The pool id is the last part of the issuer URL (https://cognito-idp.<region>.amazonaws.com/<pool id>). */
export const poolIdFromIssuer = (issuer: string | undefined) => {
  const id = issuer?.split('/').filter(Boolean).pop();
  return id && /^[\w-]+_[A-Za-z0-9]+$/.test(id) ? id : undefined;
};

export class CognitoCustomerIdentity implements CustomerIdentity {
  constructor(
    private readonly poolId: string,
    private readonly client = new CognitoIdentityProviderClient({}),
  ) {}

  async status(email: string): Promise<IdentityStatus> {
    try {
      const u = await this.client.send(new AdminGetUserCommand({ UserPoolId: this.poolId, Username: email }));
      return u.UserStatus === 'UNCONFIRMED' ? 'UNCONFIRMED' : 'EXISTS';
    } catch (err) {
      if (err instanceof UserNotFoundException) return 'NONE';
      throw err;
    }
  }

  async create(input: NewCustomerIdentity): Promise<{ sub: string }> {
    if (!meetsPasswordPolicy(input.password)) throw new InvalidPasswordError('Password does not meet the policy');
    if ((await this.status(input.email)) === 'UNCONFIRMED') {
      await this.client.send(new AdminDeleteUserCommand({ UserPoolId: this.poolId, Username: input.email }));
    }
    let sub: string | undefined;
    try {
      const res = await this.client.send(new AdminCreateUserCommand({
        UserPoolId: this.poolId,
        Username: input.email,
        MessageAction: 'SUPPRESS', // the person chose their password; no temporary-password email
        UserAttributes: [
          { Name: 'email', Value: input.email },
          { Name: 'email_verified', Value: 'true' }, // the sign-up service checked the emailed code
          { Name: 'name', Value: input.fullName },
          { Name: 'custom:country', Value: input.country },
          { Name: 'custom:currency', Value: input.currency },
        ],
      }));
      sub = res.User?.Attributes?.find((a) => a.Name === 'sub')?.Value;
    } catch (err) {
      if (err instanceof UsernameExistsException) throw new IdentityExistsError('Email already registered');
      throw err;
    }
    if (!sub) throw new Error('Cognito returned no sub for the new account');
    try {
      await this.client.send(new AdminSetUserPasswordCommand({ UserPoolId: this.poolId, Username: input.email, Password: input.password, Permanent: true }));
    } catch (err) {
      // Never leave an account without the person's password (it would be stuck in FORCE_CHANGE_PASSWORD).
      await this.client.send(new AdminDeleteUserCommand({ UserPoolId: this.poolId, Username: input.email })).catch(() => undefined);
      if (err instanceof InvalidPasswordException) throw new InvalidPasswordError(err.message);
      throw err;
    }
    return { sub };
  }
}

/** Local runs and tests. */
export class MemoryCustomerIdentity implements CustomerIdentity {
  readonly accounts = new Map<string, { sub: string; status: Exclude<IdentityStatus, 'NONE'>; password: string } & Omit<NewCustomerIdentity, 'password' | 'email'>>();

  async status(email: string): Promise<IdentityStatus> {
    return this.accounts.get(email.toLowerCase())?.status ?? 'NONE';
  }

  async create(input: NewCustomerIdentity) {
    if (!meetsPasswordPolicy(input.password)) throw new InvalidPasswordError('Password does not meet the policy');
    const key = input.email.toLowerCase();
    if (this.accounts.get(key)?.status === 'EXISTS') throw new IdentityExistsError('Email already registered');
    const sub = randomUUID();
    this.accounts.set(key, { sub, status: 'EXISTS', password: input.password, fullName: input.fullName, country: input.country, currency: input.currency });
    return { sub };
  }
}

/** An API function without access to the customer pool. */
export class UnconfiguredCustomerIdentity implements CustomerIdentity {
  private fail(): never {
    throw new AppError(503, 'SIGNUP_UNAVAILABLE', 'Sign-up is not available right now. Please try again later.');
  }
  async status(): Promise<IdentityStatus> { return this.fail(); }
  async create(): Promise<{ sub: string }> { return this.fail(); }
}
