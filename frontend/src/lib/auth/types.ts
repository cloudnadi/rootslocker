export type Realm = 'customer' | 'admin';

export interface Session {
  realm: Realm;
  sub: string;
  email: string;
  name?: string;
  groups: string[];
  idToken: string;
  /** Sent as the API Bearer token: unlike the ID token it is revoked by sign-out. */
  accessToken: string;
  expiresAt: number;
}

export type SignInResult =
  | { status: 'SIGNED_IN'; session: Session }
  | { status: 'MFA_REQUIRED'; kind: 'TOTP' | 'SMS' }
  | { status: 'NEW_PASSWORD_REQUIRED' }
  /** First sign-in where MFA is required: the person must add RootsLocker to an authenticator app. */
  | { status: 'MFA_SETUP'; secret: string; otpauthUri: string }
  | { status: 'NOT_CONFIRMED' };

export interface SignUpParams {
  email: string;
  password: string;
  fullName: string;
  country: string;
  currency: string;
  /** International format (+country code). The registration form asks for it; the guest request flow does not. */
  phone?: string;
}

/** Same contract for Cognito and the isolated local-dev implementation. */
export interface AuthClient {
  /** Starts sign-up: emails a code. Never reveals whether the email already has an account (BUG-012). */
  signUp(p: SignUpParams): Promise<void>;
  /** Finishes sign-up with the emailed code; the account is created then, with these details and password. */
  confirmSignUp(p: SignUpParams, code: string): Promise<void>;
  resendCode(email: string): Promise<void>;
  signIn(email: string, password: string): Promise<SignInResult>;
  submitMfa(code: string): Promise<SignInResult>;
  completeNewPassword(password: string): Promise<SignInResult>;
  /** Confirms authenticator enrolment with a code from the app and finishes signing in. */
  verifyMfaSetup(code: string): Promise<SignInResult>;
  forgotPassword(email: string): Promise<void>;
  confirmForgotPassword(email: string, code: string, newPassword: string): Promise<void>;
  currentSession(): Promise<Session | null>;
  signOut(): Promise<void>;
}
