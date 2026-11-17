import { afterEach, describe, expect, it, vi } from 'vitest';

vi.mock('../auth/client', () => ({
  authClient: () => ({ currentSession: async () => ({ idToken: 'ID.TOKEN', accessToken: 'ACCESS.TOKEN' }) }),
}));

import { api } from '../api';

afterEach(() => vi.unstubAllGlobals());

describe('api() Authorization header (BUG-001)', () => {
  it('sends the access token (revocable), not the ID token', async () => {
    const fetchMock = vi.fn(async (_url: string, _init: { headers: Record<string, string> }) => new Response('{}', { status: 200 }));
    vi.stubGlobal('fetch', fetchMock);
    await api('/me');
    const init = fetchMock.mock.calls[0]![1];
    expect(init.headers.authorization).toBe('Bearer ACCESS.TOKEN');
  });
});
