import {
  AuthenticationDetails,
  CognitoUser,
  CognitoUserAttribute,
  CognitoUserPool,
  type CognitoUserSession,
} from 'amazon-cognito-identity-js';
import type { AuthClient, Realm, Session, SignInResult, SignUpParams } from './types';

const REVOKE_TIMEOUT_MS = 4000;

/**
 * Amazon Cognito (SRP) client. Customers and administrators use SEPARATE user pools;
 * the admin pool enforces MFA (TOTP). Tokens are refreshed automatically by the SDK.
 */
export class CognitoAuthClient implements AuthClient {
  private pool: CognitoUserPool;
  private pendingUser?: CognitoUser;

  constructor(
    private readonly realm: Realm,
    poolId: string,
    clientId: string,
  ) {
    this.pool = new CognitoUserPool({ UserPoolId: poolId, ClientId: clientId });
  }

  private user(email: string) {
    return new CognitoUser({ Username: email.trim().toLowerCase(), Pool: this.pool });
  }

  private toSession(s: CognitoUserSession): Session {
    const id = s.getIdToken();
    const p = id.decodePayload();
    return {
      realm: this.realm,
      sub: p.sub,
      email: p.email,
      name: p.name,
      groups: (p['cognito:groups'] as string[] | undefined) ?? [],
      idToken: id.getJwtToken(),
      accessToken: s.getAccessToken().getJwtToken(),
      expiresAt: id.getExpiration() * 1000,
    };
  }

  signUp(p: SignUpParams) {
    const attrs = [
      new CognitoUserAttribute({ Name: 'email', Value: p.email.trim().toLowerCase() }),
      new CognitoUserAttribute({ Name: 'name', Value: p.fullName }),
      new CognitoUserAttribute({ Name: 'custom:country', Value: p.country }),
      new CognitoUserAttribute({ Name: 'custom:currency', Value: p.currency }),
    ];
    return new Promise<void>((ok, fail) =>
      this.pool.signUp(p.email.trim().toLowerCase(), p.password, attrs, [], (err) => (err ? fail(err) : ok())),
    );
  }

  confirmSignUp(email: string, code: string) {
    return new Promise<void>((ok, fail) => this.user(email).confirmRegistration(code, true, (err) => (err ? fail(err) : ok())));
  }

  resendCode(email: string) {
    return new Promise<void>((ok, fail) => this.user(email).resendConfirmationCode((err) => (err ? fail(err) : ok())));
  }

  private callbacks(user: CognitoUser, ok: (r: SignInResult) => void, fail: (e: unknown) => void) {
    return {
      onSuccess: (s: CognitoUserSession) => ok({ status: 'SIGNED_IN', session: this.toSession(s) }),
      onFailure: (err: { code?: string }) => (err?.code === 'UserNotConfirmedException' ? ok({ status: 'NOT_CONFIRMED' }) : fail(err)),
      totpRequired: () => { this.pendingUser = user; ok({ status: 'MFA_REQUIRED', kind: 'TOTP' }); },
      mfaRequired: () => { this.pendingUser = user; ok({ status: 'MFA_REQUIRED', kind: 'SMS' }); },
      newPasswordRequired: () => { this.pendingUser = user; ok({ status: 'NEW_PASSWORD_REQUIRED' }); },
      // MFA is required but no authenticator is enrolled yet (e.g. a newly invited admin).
      mfaSetup: () => {
        this.pendingUser = user;
        user.associateSoftwareToken({
          associateSecretCode: (secret: string) => ok({ status: 'MFA_SETUP', secret, otpauthUri: this.otpauthUri(user, secret) }),
          onFailure: fail,
        });
      },
      selectMFAType: () => user.sendMFASelectionAnswer('SOFTWARE_TOKEN_MFA', this.callbacks(user, ok, fail)),
    };
  }

  signIn(email: string, password: string) {
    const user = this.user(email);
    return new Promise<SignInResult>((ok, fail) =>
      user.authenticateUser(new AuthenticationDetails({ Username: email.trim().toLowerCase(), Password: password }), this.callbacks(user, ok, fail)),
    );
  }

  submitMfa(code: string) {
    const user = this.pendingUser;
    if (!user) return Promise.reject(new Error('No sign-in in progress'));
    return new Promise<SignInResult>((ok, fail) => user.sendMFACode(code, this.callbacks(user, ok, fail), 'SOFTWARE_TOKEN_MFA'));
  }

  private otpauthUri(user: CognitoUser, secret: string) {
    const issuer = this.realm === 'admin' ? 'RootsLocker Admin' : 'RootsLocker';
    const label = encodeURIComponent(`${issuer}:${user.getUsername()}`);
    return `otpauth://totp/${label}?secret=${secret}&issuer=${encodeURIComponent(issuer)}`;
  }

  verifyMfaSetup(code: string) {
    const user = this.pendingUser;
    if (!user) return Promise.reject(new Error('No sign-in in progress'));
    return new Promise<SignInResult>((ok, fail) =>
      user.verifySoftwareToken(code.trim(), this.realm === 'admin' ? 'RootsLocker Admin' : 'RootsLocker', {
        // While answering the MFA_SETUP challenge the SDK completes sign-in and returns the session.
        onSuccess: (s: CognitoUserSession) => ok({ status: 'SIGNED_IN', session: this.toSession(s) }),
        onFailure: fail,
      }),
    );
  }

  completeNewPassword(password: string) {
    const user = this.pendingUser;
    if (!user) return Promise.reject(new Error('No sign-in in progress'));
    return new Promise<SignInResult>((ok, fail) => user.completeNewPasswordChallenge(password, {}, this.callbacks(user, ok, fail)));
  }

  forgotPassword(email: string) {
    return new Promise<void>((ok, fail) => this.user(email).forgotPassword({ onSuccess: () => ok(), onFailure: fail, inputVerificationCode: () => ok() }));
  }

  confirmForgotPassword(email: string, code: string, newPassword: string) {
    return new Promise<void>((ok, fail) => this.user(email).confirmPassword(code, newPassword, { onSuccess: () => ok(), onFailure: fail }));
  }

  currentSession() {
    const user = this.pool.getCurrentUser();
    if (!user) return Promise.resolve(null);
    return new Promise<Session | null>((ok) =>
      user.getSession((err: Error | null, s: CognitoUserSession | null) => ok(err || !s?.isValid() ? null : this.toSession(s))),
    );
  }

  /**
   * Revokes the refresh token at Cognito (RevokeToken) so it can no longer mint tokens, then clears
   * the cached tokens. Revocation is best-effort: if it fails (offline, Cognito error) the browser
   * is still signed out locally.
   */
  async signOut() {
    const user = this.pool.getCurrentUser();
    if (!user) return;
    // Capped so a slow or offline network cannot leave the person stuck on "Sign out".
    await Promise.race([
      new Promise<void>((done) => user.signOut(() => done())),
      new Promise<void>((done) => setTimeout(done, REVOKE_TIMEOUT_MS)),
    ]);
    // The SDK skips its local cleanup when the session lookup fails; always clear it.
    user.signOut();
  }
}
