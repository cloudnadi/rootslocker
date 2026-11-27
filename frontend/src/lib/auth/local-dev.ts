/**
 * ============================================================================
 *  LOCAL DEVELOPMENT AUTH — SIMULATED, ONLY ACTIVE WHEN NEXT_PUBLIC_AUTH_MODE=local-dev
 * ============================================================================
 * Mirrors the Cognito flows (sign-up → verify → sign-in) without AWS so the product can
 * be developed and E2E-tested locally. Tokens are UNSIGNED and are accepted only by the
 * local API server (STAGE=local|test). A banner is shown on every page in this mode.
 */
import type { AuthClient, Realm, Session, SignInResult, SignUpParams } from './types';

const VERIFY_CODE = '123456';

function b64url(s: string) {
  return btoa(unescape(encodeURIComponent(s))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

async function subFor(email: string) {
  const data = new TextEncoder().encode(email.toLowerCase());
  const hash = await crypto.subtle.digest('SHA-256', data);
  return 'local-' + Array.from(new Uint8Array(hash).slice(0, 8)).map((b) => b.toString(16).padStart(2, '0')).join('');
}

export function makeLocalSession(realm: Realm, claims: { sub: string; email: string; name?: string; groups?: string[] }): Session {
  const payload = { sub: claims.sub, email: claims.email, name: claims.name, token_use: 'id', 'cognito:groups': claims.groups ?? [] };
  return {
    realm,
    sub: claims.sub,
    email: claims.email,
    name: claims.name,
    groups: claims.groups ?? [],
    idToken: 'local-dev.' + b64url(JSON.stringify(payload)),
    accessToken: 'local-dev.' + b64url(JSON.stringify(payload)),
    expiresAt: Date.now() + 8 * 3600_000,
  };
}

export class LocalDevAuthClient implements AuthClient {
  constructor(private readonly realm: Realm) {}
  private key = () => `rl.localdev.${this.realm}`;
  private usersKey = 'rl.localdev.users';

  private users(): Record<string, SignUpParams & { confirmed: boolean }> {
    try {
      return JSON.parse(localStorage.getItem(this.usersKey) ?? '{}');
    } catch {
      return {};
    }
  }

  saveSession(s: Session) {
    sessionStorage.setItem(this.key(), JSON.stringify(s));
  }

  async signUp(p: SignUpParams) {
    const users = this.users();
    const email = p.email.toLowerCase();
    if (users[email]) throw Object.assign(new Error('An account with this email already exists'), { code: 'UsernameExistsException' });
    users[email] = { ...p, email, confirmed: false };
    localStorage.setItem(this.usersKey, JSON.stringify(users));
  }

  async confirmSignUp(p: SignUpParams, code: string) {
    if (code !== VERIFY_CODE) throw new Error('Invalid verification code (local mode: use 123456)');
    const users = this.users();
    const u = users[p.email.toLowerCase()];
    if (!u) throw new Error('Unknown account');
    u.confirmed = true;
    localStorage.setItem(this.usersKey, JSON.stringify(users));
  }

  async resendCode() {}

  async signIn(email: string, password: string): Promise<SignInResult> {
    const u = this.users()[email.toLowerCase()];
    if (!u || u.password !== password) throw new Error('Incorrect email or password');
    if (!u.confirmed) return { status: 'NOT_CONFIRMED' };
    const session = makeLocalSession(this.realm, { sub: await subFor(u.email), email: u.email, name: u.fullName });
    this.saveSession(session);
    return { status: 'SIGNED_IN', session };
  }

  async submitMfa(): Promise<SignInResult> {
    throw new Error('MFA is not simulated in local mode');
  }

  async completeNewPassword(): Promise<SignInResult> {
    throw new Error('Not supported in local mode');
  }

  async verifyMfaSetup(): Promise<SignInResult> {
    throw new Error('MFA is not simulated in local mode');
  }

  async forgotPassword() {}

  async confirmForgotPassword(email: string, code: string, newPassword: string) {
    if (code !== VERIFY_CODE) throw new Error('Invalid code (local mode: use 123456)');
    const users = this.users();
    const u = users[email.toLowerCase()];
    if (u) {
      u.password = newPassword;
      localStorage.setItem(this.usersKey, JSON.stringify(users));
    }
  }

  async currentSession() {
    try {
      const s = JSON.parse(sessionStorage.getItem(this.key()) ?? 'null') as Session | null;
      return s && s.expiresAt > Date.now() ? s : null;
    } catch {
      return null;
    }
  }

  async signOut() {
    sessionStorage.removeItem(this.key());
  }
}
