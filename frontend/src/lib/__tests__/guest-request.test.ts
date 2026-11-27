import type { SignUpParams } from '../auth/types';
import { describe, expect, it } from 'vitest';
import { memoryBlobStore } from '../draft-blobs';
import { DRAFT_KEY, PENDING_KEY, buildRequestBody, clearDraft, emptyDraft, hasContent, imageError, loadDraft, loadPending, newItem, parseDraft, saveDraft, savePending, validateDraft, type KeyValueStore, type RequestDraft } from '../guest-request';
import { startGuestAccount, submitRequest, uploadDraftImages, verifyGuestAccount, type AccountDetails } from '../guest-request-flow';

/** An in-memory stand-in for localStorage. */
function memoryStorage(initial: Record<string, string> = {}): KeyValueStore & { data: Map<string, string> } {
  const data = new Map(Object.entries(initial));
  return { data, getItem: (k) => data.get(k) ?? null, setItem: (k, v) => void data.set(k, v), removeItem: (k) => void data.delete(k) };
}

const filled = (): RequestDraft => {
  const d = emptyDraft(new Date('2026-11-10T09:00:00Z'));
  Object.assign(d.items[0]!, { productName: 'Kanjivaram saree', productUrl: 'https://shop.example.com/saree', quantity: '2', budget: '12000', color: 'Mustard', images: [{ id: 'img-1', name: 'saree.jpg', type: 'image/jpeg', size: 5000 }] });
  d.items.push({ ...newItem(), productName: 'Filter coffee powder', preferredStore: 'Local shop' });
  d.customerNotes = 'Gift for my mother';
  return d;
};

describe('draft persistence', () => {
  it('saves what was typed and loads it back unchanged, so nothing is lost if the visitor leaves', () => {
    const store = memoryStorage();
    expect(saveDraft(store, filled(), new Date('2026-11-10T09:05:00Z'))).toBe(true);
    const back = loadDraft(store)!;
    expect(back.items).toHaveLength(2);
    expect(back.items[0]).toMatchObject({ productName: 'Kanjivaram saree', quantity: '2', budget: '12000', color: 'Mustard', images: [{ id: 'img-1', name: 'saree.jpg', type: 'image/jpeg', size: 5000 }] });
    expect(back.items[1]).toMatchObject({ productName: 'Filter coffee powder', preferredStore: 'Local shop' });
    expect(back.customerNotes).toBe('Gift for my mother');
    expect(back.updatedAt).toBe('2026-11-10T09:05:00.000Z');
  });

  it('survives a reload: a second page view reads the same draft from the same storage', () => {
    const store = memoryStorage();
    saveDraft(store, filled());
    const next = memoryStorage(Object.fromEntries(store.data)); // a new page view, same browser storage
    expect(loadDraft(next)?.items[0]?.productName).toBe('Kanjivaram saree');
  });

  it('does not keep an untouched blank form, and removes the stored copy when the visitor clears everything', () => {
    const store = memoryStorage();
    expect(hasContent(emptyDraft())).toBe(false);
    saveDraft(store, emptyDraft());
    expect(store.data.has(DRAFT_KEY)).toBe(false);
    saveDraft(store, filled());
    expect(store.data.has(DRAFT_KEY)).toBe(true);
    saveDraft(store, emptyDraft());
    expect(store.data.has(DRAFT_KEY)).toBe(false);
  });

  it('is cleared, together with the pending sign-up, once the request is submitted', () => {
    const store = memoryStorage();
    saveDraft(store, filled());
    savePending(store, { email: 'a@example.com', fullName: 'A', country: 'JP', currency: 'JPY' });
    clearDraft(store);
    expect(loadDraft(store)).toBeUndefined();
    expect(loadPending(store)).toBeUndefined();
    expect(store.data.size).toBe(0);
  });

  it('ignores a damaged, foreign or empty stored draft instead of breaking the page', () => {
    for (const raw of [null, '', 'not json', '{}', '{"version":2,"items":[{}]}', '{"version":1,"items":[]}', '{"version":1,"items":"x"}', '[]']) expect(parseDraft(raw), String(raw)).toBeUndefined();
    const odd = parseDraft(JSON.stringify({ version: 1, items: [{ productName: 5, quantity: null, images: [{ id: 1 }, { id: 'ok', name: 'a.png', type: 'image/png', size: 3 }] }], customerNotes: 7 }))!;
    expect(odd.items[0]).toMatchObject({ productName: '', quantity: '1' });
    expect(odd.items[0]!.images).toEqual([{ id: 'ok', name: 'a.png', type: 'image/png', size: 3 }]);
    expect(odd.customerNotes).toBe('');
  });

  it('caps stored text and counts the way the form does', () => {
    const big = parseDraft(JSON.stringify({ version: 1, items: Array.from({ length: 30 }, () => ({ productName: 'x'.repeat(500), images: Array.from({ length: 9 }, (_, n) => ({ id: `i${n}`, name: 'a', type: 'image/png', size: 1 })) })) }))!;
    expect(big.items).toHaveLength(20);
    expect(big.items[0]!.productName).toHaveLength(200);
    expect(big.items[0]!.images).toHaveLength(5);
  });

  it('reports a full or blocked storage instead of throwing', () => {
    const blocked: KeyValueStore = { getItem: () => { throw new Error('blocked'); }, setItem: () => { throw new Error('quota'); }, removeItem: () => { throw new Error('blocked'); } };
    expect(saveDraft(blocked, filled())).toBe(false);
    expect(loadDraft(blocked)).toBeUndefined();
    expect(() => clearDraft(blocked)).not.toThrow();
  });

  it('remembers who signed up but never their password', () => {
    const store = memoryStorage();
    savePending(store, { email: 'a@example.com', fullName: 'Aiko', country: 'JP', currency: 'JPY' });
    expect(loadPending(store)).toEqual({ email: 'a@example.com', fullName: 'Aiko', country: 'JP', currency: 'JPY' });
    expect(store.data.get(PENDING_KEY)).not.toMatch(/password/i);
    expect(loadPending(memoryStorage({ [PENDING_KEY]: '{"email":1}' }))).toBeUndefined();
  });
});

describe('draft validation', () => {
  it('needs a product name, a sensible quantity, a real link and a numeric budget', () => {
    expect(validateDraft(filled())).toEqual({});
    const d = emptyDraft();
    Object.assign(d.items[0]!, { productName: ' ', productUrl: 'ftp://x', quantity: '0', budget: '-5' });
    expect(validateDraft(d)[d.items[0]!.key]).toEqual({ productName: 'required', productUrl: 'url', quantity: 'quantity', budget: 'budget' });
    Object.assign(d.items[0]!, { productName: 'x', productUrl: '', quantity: '101', budget: '' });
    expect(validateDraft(d)[d.items[0]!.key]).toEqual({ quantity: 'quantity' });
    Object.assign(d.items[0]!, { quantity: '1.5' });
    expect(validateDraft(d)[d.items[0]!.key]).toEqual({ quantity: 'quantity' });
  });
  it('checks image type, size and count', () => {
    const MB = 1024 * 1024;
    expect(imageError({ type: 'image/jpeg', size: 10 * MB }, 0)).toBeUndefined();
    expect(imageError({ type: 'application/pdf', size: 1 }, 4)).toBeUndefined();
    expect(imageError({ type: 'image/gif', size: 100 }, 0)).toBe('type');
    expect(imageError({ type: 'image/png', size: 0 }, 0)).toBe('empty');
    expect(imageError({ type: 'image/png', size: 10 * MB + 1 }, 0)).toBe('size');
    expect(imageError({ type: 'image/png', size: 100 }, 5)).toBe('count');
  });
});

describe('request body', () => {
  it('matches the API: trimmed text, budget in paise, uploaded image keys, blanks left out', () => {
    const body = buildRequestBody(filled(), { 'img-1': 'customers/u1/references/a.jpg' }, true);
    expect(body.customerNotes).toBe('Gift for my mother');
    expect(body.acknowledgeShipCheck).toBe(true);
    expect(body.items[0]).toEqual({ productName: 'Kanjivaram saree', productUrl: 'https://shop.example.com/saree', preferredStore: undefined, quantity: 2, size: undefined, color: 'Mustard', brand: undefined, maxBudget: { amount: 1_200_000, currency: 'INR' }, originRequirement: undefined, notes: undefined, referenceImageKeys: ['customers/u1/references/a.jpg'] });
    expect(body.items[1]).toMatchObject({ productName: 'Filter coffee powder', preferredStore: 'Local shop', maxBudget: undefined, referenceImageKeys: [] });
    expect(buildRequestBody(filled(), {}).acknowledgeShipCheck).toBeUndefined();
  });
  it('puts the "needed by" date and destination at the top of the notes', () => {
    const body = buildRequestBody({ ...filled(), neededBy: '2026-12-10', destinationCountry: 'JP' }, {}, false, (c) => (c === 'JP' ? 'Japan' : c));
    expect(body.customerNotes).toBe('Needed by: 2026-12-10\nWill be shipped to: Japan\nGift for my mother');
  });
});

describe('account and request creation', () => {
  const account: AccountDetails = { fullName: 'Aiko Tanaka', email: ' aiko@example.com ', country: 'JP', currency: 'JPY', password: 'Abcdefghij1!' };

  /** Records every call, in order, so the sequence can be checked. */
  function fakes(opts: { signInStatus?: 'SIGNED_IN' | 'MFA_REQUIRED'; signUpError?: Error; signInError?: Error; resendError?: Error; withBlob?: boolean } = {}) {
    const calls: string[] = [];
    const posted: { path: string; body: unknown }[] = [];
    const blobs = memoryBlobStore();
    if (opts.withBlob !== false) void blobs.put('img-1', new Blob(['pixels'], { type: 'image/jpeg' }));
    return {
      calls, posted, blobs,
      auth: {
        signUp: async (p: unknown) => { calls.push('signUp'); posted.push({ path: 'signUp', body: p }); if (opts.signUpError) throw opts.signUpError; },
        confirmSignUp: async (p: SignUpParams, code: string) => { calls.push(`confirm:${p.email}:${code}`); posted.push({ path: 'confirmSignUp', body: p }); },
        resendCode: async (email: string) => { calls.push(`resend:${email}`); if (opts.resendError) throw opts.resendError; },
        signIn: async () => { calls.push('signIn'); if (opts.signInError) throw opts.signInError; return opts.signInStatus === 'MFA_REQUIRED' ? ({ status: 'MFA_REQUIRED', kind: 'TOTP' } as const) : ({ status: 'SIGNED_IN', session: {} as never } as const); },
      },
      api: async <T,>(path: string, o?: { body?: unknown }) => {
        calls.push(path);
        posted.push({ path, body: o?.body });
        if (path === '/me/uploads/reference-image') return { key: 'customers/u1/references/up.jpg', url: 'https://upload.example/x', method: 'PUT', headers: { 'content-type': 'image/jpeg' } } as T;
        if (path === '/me/shopping-requests') return { id: 'req-1', requestNumber: 'SR-1' } as T;
        return {} as T;
      },
      upload: async () => { calls.push('upload'); },
    };
  }

  it('creates the account, verifies it, signs in, creates the profile, uploads the images and attaches the request, in that order', async () => {
    const f = fakes();
    await startGuestAccount(f, account);
    expect(f.posted[0]).toEqual({ path: 'signUp', body: { email: 'aiko@example.com', password: 'Abcdefghij1!', fullName: 'Aiko Tanaka', country: 'JP', currency: 'JPY' } });
    const outcome = await verifyGuestAccount(f, { email: account.email, code: '123456', password: account.password, fullName: account.fullName, country: 'JP', currency: 'JPY' });
    expect(outcome).toEqual({ status: 'SIGNED_IN' });
    const draft = filled();
    const res = await submitRequest(f, draft);
    expect(res).toEqual({ id: 'req-1', requestNumber: 'SR-1' });
    expect(f.calls).toEqual(['signUp', 'confirm:aiko@example.com:123456', 'signIn', '/auth/profile', '/me/uploads/reference-image', 'upload', '/me/uploads/verify', '/me/shopping-requests']);
    expect(f.posted.find((p) => p.path === '/auth/profile')!.body).toEqual({ fullName: 'Aiko Tanaka', country: 'JP', preferredCurrency: 'JPY', preferredLanguage: 'en' });
    expect(f.posted.find((p) => p.path === '/me/uploads/reference-image')!.body).toEqual({ contentType: 'image/jpeg', contentLength: 6 });
    const request = f.posted.find((p) => p.path === '/me/shopping-requests')!.body as { items: { productName: string; referenceImageKeys: string[] }[]; customerNotes: string };
    expect(request.items.map((i) => i.productName)).toEqual(['Kanjivaram saree', 'Filter coffee powder']);
    expect(request.items[0]!.referenceImageKeys).toEqual(['customers/u1/references/up.jpg']);
    expect(request.customerNotes).toBe('Gift for my mother');
  });

  it('BUG-003: stops with the server\'s message when an image is rejected, and never creates the request', async () => {
    const f = fakes();
    const api = f.api;
    const rejecting = {
      ...f,
      api: async <T,>(path: string, o?: { body?: unknown }) => {
        if (path === '/me/uploads/verify') throw Object.assign(new Error('This file is not a valid JPEG, PNG, WebP or PDF, so it was not accepted. Choose a different file.'), { status: 400, code: 'UPLOAD_REJECTED' });
        return api<T>(path, o);
      },
    };
    await expect(submitRequest(rejecting, filled())).rejects.toThrow('not a valid JPEG');
    expect(f.calls).not.toContain('/me/shopping-requests');
  });

  it('BUG-012: the account is created at the code step, with the password and details typed there', async () => {
    const f = fakes();
    await verifyGuestAccount(f, { email: ' aiko@example.com ', code: ' 123456 ', password: 'Abcdefghij1!', fullName: ' Aiko ', country: 'JP', currency: 'JPY' });
    expect(f.posted.find((p) => p.path === 'confirmSignUp')!.body).toEqual({ email: 'aiko@example.com', password: 'Abcdefghij1!', fullName: 'Aiko', country: 'JP', currency: 'JPY' });
    expect(f.calls.slice(0, 2)).toEqual(['confirm:aiko@example.com:123456', 'signIn']);
  });

  it('leaves the sign-in to the person when more than a password is needed (for example MFA)', async () => {
    const f = fakes({ signInStatus: 'MFA_REQUIRED' });
    const outcome = await verifyGuestAccount(f, { email: 'aiko@example.com', code: '123456', password: 'x', fullName: 'Aiko', country: 'JP', currency: 'JPY' });
    expect(outcome).toEqual({ status: 'NEEDS_SIGN_IN' });
    expect(f.calls).toEqual(['confirm:aiko@example.com:123456', 'signIn']);
  });

  it('BUG-014: an email that already has an account goes on to the code step like a new one, and a fresh code is requested', async () => {
    const taken = Object.assign(new Error('An account with this email already exists'), { code: 'UsernameExistsException' });
    const f = fakes({ signUpError: taken });
    await expect(startGuestAccount(f, account)).resolves.toBeUndefined();
    expect(f.calls).toEqual(['signUp', 'resend:aiko@example.com']);
    // A verified account has nothing to resend: that error is swallowed too.
    const g = fakes({ signUpError: taken, resendError: Object.assign(new Error('User is already confirmed.'), { code: 'InvalidParameterException' }) });
    await expect(startGuestAccount(g, account)).resolves.toBeUndefined();
  });

  it('stops with any other sign-up error and creates nothing else', async () => {
    const f = fakes({ signUpError: Object.assign(new Error('Password did not conform with policy'), { code: 'InvalidPasswordException' }) });
    await expect(startGuestAccount(f, account)).rejects.toThrow(/Password did not conform/);
    expect(f.calls).toEqual(['signUp']);
  });

  it('leaves the sign-in to the person when signing in fails after the account was created', async () => {
    const f = fakes({ signInError: Object.assign(new Error('Incorrect username or password.'), { code: 'NotAuthorizedException' }) });
    const outcome = await verifyGuestAccount(f, { email: 'aiko@example.com', code: '123456', password: 'other', fullName: 'Aiko', country: 'JP', currency: 'JPY' });
    expect(outcome).toEqual({ status: 'NEEDS_SIGN_IN' });
    expect(f.calls).toEqual(['confirm:aiko@example.com:123456', 'signIn']);
  });

  it('sends the request without an image whose file is no longer in the browser', async () => {
    const f = fakes({ withBlob: false });
    const keys = await uploadDraftImages(f, filled());
    expect(keys).toEqual({});
    expect(f.calls).toEqual([]);
    await submitRequest(f, filled());
    expect(f.calls).toEqual(['/me/shopping-requests']);
  });

  it('keeps the image files in the browser store until they are deleted', async () => {
    const blobs = memoryBlobStore();
    await blobs.put('a', new Blob(['1']));
    await blobs.put('b', new Blob(['22']));
    expect((await blobs.get('b'))?.size).toBe(2);
    await blobs.delete('a');
    expect(await blobs.get('a')).toBeUndefined();
    await blobs.clear();
    expect(blobs.size()).toBe(0);
  });
});

describe('BUG-017: upload error messages', () => {
  it('prefers the field message over "Some fields are invalid", keeps the server message otherwise, and falls back for network errors', async () => {
    const { uploadErrorMessage } = await import('../guest-request');
    expect(uploadErrorMessage({ status: 400, message: 'Some fields are invalid', details: [{ path: 'contentType', message: 'This file type is not supported. Use a JPEG, PNG, WebP or PDF file.' }] }, 'fallback')).toBe('This file type is not supported. Use a JPEG, PNG, WebP or PDF file.');
    expect(uploadErrorMessage({ status: 400, message: 'This file is not a valid JPEG, PNG, WebP or PDF, so it was not accepted.' }, 'fallback')).toBe('This file is not a valid JPEG, PNG, WebP or PDF, so it was not accepted.');
    expect(uploadErrorMessage(new TypeError('Failed to fetch'), 'fallback')).toBe('fallback');
  });
});
