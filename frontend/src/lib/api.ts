'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { env } from './env';
import { authClient } from './auth/client';
import type { Realm } from './auth/types';

export class ApiError extends Error {
  constructor(
    public readonly status: number,
    public readonly code: string,
    message: string,
    public readonly details?: { path: string; message: string }[],
  ) {
    super(message);
  }
}

export interface ApiOptions {
  method?: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE';
  body?: unknown;
  realm?: Realm | 'public';
  signal?: AbortSignal;
}

/**
 * Calls the RootsLocker API with the realm's access token (revoked on sign-out). Tokens are sent as a Bearer header
 * (not cookies), so CSRF does not apply; CORS on API Gateway only allows our own origins.
 */
export async function api<T = unknown>(path: string, opts: ApiOptions = {}): Promise<T> {
  const realm = opts.realm ?? 'customer';
  const headers: Record<string, string> = { accept: 'application/json' };
  if (opts.body !== undefined) headers['content-type'] = 'application/json';
  if (realm !== 'public') {
    const session = await authClient(realm).currentSession();
    if (!session) throw new ApiError(401, 'UNAUTHORIZED', 'Please sign in again.');
    headers.authorization = `Bearer ${session.accessToken}`;
  }
  let res: Response;
  try {
    res = await fetch(`${env.apiUrl}${path}`, {
      method: opts.method ?? (opts.body !== undefined ? 'POST' : 'GET'),
      headers,
      body: opts.body !== undefined ? JSON.stringify(opts.body) : undefined,
      signal: opts.signal,
      credentials: 'omit',
    });
  } catch (err) {
    if ((err as Error).name === 'AbortError') throw err;
    throw new ApiError(0, 'NETWORK', 'Could not reach RootsLocker. Check your connection and try again.');
  }
  if (res.status === 204) return undefined as T;
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    const e = (data as { error?: { code?: string; message?: string; details?: never } }).error ?? {};
    // WAF/API Gateway throttling answers with no (or a minimal) body.
    const fallback = res.status === 429 ? 'Too many requests. Please wait a minute and try again.' : 'Something went wrong.';
    throw new ApiError(res.status, e.code ?? (res.status === 429 ? 'RATE_LIMITED' : 'ERROR'), e.message ?? fallback, e.details);
  }
  return data as T;
}

/**
 * Requests started ahead of the component that needs them (BUG-018: the dashboard used to wait for /me, then ask for
 * /me/dashboard). `useApi` takes a matching request that is at most 15 s old instead of starting a new one.
 */
const prefetched = new Map<string, { at: number; promise: Promise<unknown> }>();
const PREFETCH_TTL_MS = 15_000;

export function prefetchApi(path: string, realm: ApiOptions['realm'] = 'customer') {
  const key = `${realm}:${path}`;
  const hit = prefetched.get(key);
  if (hit && Date.now() - hit.at < PREFETCH_TTL_MS) return;
  const promise = api(path, { realm });
  promise.catch(() => undefined); // an unused prefetch must not raise an unhandled rejection
  prefetched.set(key, { at: Date.now(), promise });
}

function takePrefetched<T>(key: string): Promise<T> | undefined {
  const hit = prefetched.get(key);
  prefetched.delete(key);
  return hit && Date.now() - hit.at < PREFETCH_TTL_MS ? (hit.promise as Promise<T>) : undefined;
}

/** Cached answers kept for this browser tab (sessionStorage), shown at once while a fresh copy loads. */
const CACHE_PREFIX = 'rl.cache.';

function readCache<T>(key: string): T | undefined {
  try {
    const raw = sessionStorage.getItem(CACHE_PREFIX + key);
    return raw ? (JSON.parse(raw) as T) : undefined;
  } catch {
    return undefined;
  }
}

function writeCache(key: string, value: unknown) {
  try {
    sessionStorage.setItem(CACHE_PREFIX + key, JSON.stringify(value));
  } catch {
    /* storage full or blocked: the page still works without the cache */
  }
}

/** Forgets every cached answer (sign-out). */
export function clearApiCache() {
  try {
    for (const k of Object.keys(sessionStorage)) if (k.startsWith(CACHE_PREFIX)) sessionStorage.removeItem(k);
  } catch {
    /* nothing to clear */
  }
  prefetched.clear();
}

/**
 * Minimal data-fetching hook with reload. Keeps components free of fetch boilerplate.
 * `cacheKey` shows the last answer for this tab immediately and refreshes it in the background.
 */
export function useApi<T>(path: string | null, realm: ApiOptions['realm'] = 'customer', opts: { cacheKey?: string } = {}) {
  const [data, setData] = useState<T | undefined>();
  const [error, setError] = useState<ApiError | undefined>();
  const [loading, setLoading] = useState(!!path);
  const counter = useRef(0);
  const { cacheKey } = opts;

  const load = useCallback(async () => {
    if (!path) return;
    const id = ++counter.current;
    const cached = cacheKey ? readCache<T>(cacheKey) : undefined;
    if (cached !== undefined) {
      setData(cached);
      setLoading(false);
    } else {
      setLoading(true);
    }
    try {
      const result = await (takePrefetched<T>(`${realm}:${path}`) ?? api<T>(path, { realm }));
      if (id === counter.current) {
        setData(result);
        setError(undefined);
        if (cacheKey) writeCache(cacheKey, result);
      }
    } catch (err) {
      if (id === counter.current) setError(err instanceof ApiError ? err : new ApiError(0, 'ERROR', String(err)));
    } finally {
      if (id === counter.current) setLoading(false);
    }
  }, [path, realm, cacheKey]);

  useEffect(() => {
    void load();
  }, [load]);

  return { data, error, loading, reload: load, setData };
}

/** Uploads a file to a pre-signed URL returned by the API. */
export async function uploadToPresignedUrl(upload: { url: string; method: 'PUT'; headers: Record<string, string> }, file: Blob) {
  const res = await fetch(upload.url, { method: upload.method, headers: upload.headers, body: file });
  if (!res.ok) throw new ApiError(res.status, 'UPLOAD_FAILED', 'Upload failed. Please try again.');
}
