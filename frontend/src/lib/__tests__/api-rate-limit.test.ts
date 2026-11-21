import { afterEach, describe, expect, it, vi } from 'vitest';
import { api, ApiError } from '../api';

afterEach(() => vi.unstubAllGlobals());

describe('api() throttling (BUG-002)', () => {
  it('turns a body-less 429 (WAF / API Gateway) into a friendly RATE_LIMITED error', async () => {
    vi.stubGlobal('fetch', async () => new Response('', { status: 429 }));
    const err = await api('/public/contact', { realm: 'public', body: {} }).catch((e) => e);
    expect(err).toBeInstanceOf(ApiError);
    expect(err).toMatchObject({ status: 429, code: 'RATE_LIMITED', message: 'Too many requests. Please wait a minute and try again.' });
  });

  it('keeps the server message when the API sends one', async () => {
    vi.stubGlobal('fetch', async () => new Response(JSON.stringify({ error: { code: 'RATE_LIMITED', message: 'Slow down.' } }), { status: 429 }));
    await expect(api('/public/contact', { realm: 'public', body: {} })).rejects.toMatchObject({ status: 429, message: 'Slow down.' });
  });
});
