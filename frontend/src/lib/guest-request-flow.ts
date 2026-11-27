import type { AuthClient } from './auth/types';
import { getCountry } from '@rootslocker/shared';
import { buildRequestBody, type DraftImage, type RequestDraft } from './guest-request';
import type { BlobStore } from './draft-blobs';
import { signUpNeutral } from './auth/neutral-signup';

/** The pieces the flow talks to, injected so the flow can be tested without a browser or a server. */
export interface FlowDeps {
  auth: Pick<AuthClient, 'signUp' | 'confirmSignUp' | 'signIn' | 'resendCode'>;
  /** POST/GET to the customer API (the signed-in session is used). */
  api: <T>(path: string, opts?: { body?: unknown }) => Promise<T>;
  /** PUT a file to a pre-signed upload. */
  upload: (presigned: { url: string; method: 'PUT'; headers: Record<string, string> }, file: Blob) => Promise<void>;
  blobs: BlobStore;
}

export interface AccountDetails {
  fullName: string;
  email: string;
  country: string;
  currency: string;
  password: string;
}

/**
 * Step 1 of submitting as a visitor: create the account. Cognito (or the local stand-in) then e-mails a verification code.
 * A taken email goes on to the same code step, so the page never reveals an existing account (BUG-014).
 */
export async function startGuestAccount(deps: { auth: Pick<AuthClient, 'signUp' | 'resendCode'> }, a: AccountDetails) {
  await signUpNeutral(deps.auth, { email: a.email.trim(), password: a.password, fullName: a.fullName.trim(), country: a.country, currency: a.currency });
}

/** Uploads every image of the draft (read back from the browser store) and returns draft-image id → uploaded key. */
export async function uploadDraftImages(deps: Pick<FlowDeps, 'api' | 'upload' | 'blobs'>, draft: RequestDraft): Promise<Record<string, string>> {
  const keys: Record<string, string> = {};
  const all: DraftImage[] = draft.items.flatMap((i) => i.images);
  for (const img of all) {
    const blob = await deps.blobs.get(img.id);
    if (!blob) continue; // the file is gone from this browser: the request goes without it
    const presigned = await deps.api<{ key: string; url: string; method: 'PUT'; headers: Record<string, string> }>('/me/uploads/reference-image', { body: { contentType: img.type, contentLength: blob.size } });
    await deps.upload(presigned, blob);
    // The server looks at the real bytes: a file that is not what it claims is deleted and the request stops with that message.
    await deps.api('/me/uploads/verify', { body: { key: presigned.key } });
    keys[img.id] = presigned.key;
  }
  return keys;
}

/** Creates the request for the signed-in customer: images first, then the request that points at them. */
export async function submitRequest(deps: Pick<FlowDeps, 'api' | 'upload' | 'blobs'>, draft: RequestDraft, acknowledgeShipCheck?: boolean) {
  const keys = await uploadDraftImages(deps, draft);
  return deps.api<{ id: string; requestNumber: string }>('/me/shopping-requests', { body: buildRequestBody(draft, keys, acknowledgeShipCheck, (c) => getCountry(c)?.name ?? c) });
}

export type VerifyOutcome = { status: 'SIGNED_IN' } | { status: 'NEEDS_SIGN_IN' };

/**
 * Step 2: the visitor typed the code from the e-mail. Confirm the account, sign in, and create the customer profile
 * (which also creates their locker). Someone who left and came back types their password again on the code screen.
 */
export async function verifyGuestAccount(deps: { auth: Pick<AuthClient, 'confirmSignUp' | 'signIn'>; api: FlowDeps['api'] }, p: { email: string; code: string; password: string; fullName: string; country: string; currency: string }): Promise<VerifyOutcome> {
  // The account is created now, with this password (BUG-012: nothing exists in Cognito before the code is checked).
  await deps.auth.confirmSignUp({ email: p.email.trim(), password: p.password, fullName: p.fullName.trim(), country: p.country, currency: p.currency }, p.code.trim());
  // If signing in still fails, the person signs in themselves.
  const result = await deps.auth.signIn(p.email.trim(), p.password).catch(() => undefined);
  if (result?.status !== 'SIGNED_IN') return { status: 'NEEDS_SIGN_IN' };
  await ensureCustomerProfile(deps.api, p);
  return { status: 'SIGNED_IN' };
}

/** Idempotent: the sign-up trigger may already have created the profile. */
export const ensureCustomerProfile = (api: FlowDeps['api'], p: { fullName: string; country: string; currency: string }) =>
  api('/auth/profile', { body: { fullName: p.fullName, country: p.country, preferredCurrency: p.currency, preferredLanguage: 'en' } });
