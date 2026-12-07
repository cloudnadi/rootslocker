import { createDeps } from '../container';
import { MemoryStore } from '../data/memory-store';
import type { AdminActor, Deps } from '../services/context';
import { ensureProfile } from '../services/profile';
import { encodeLocalDevToken } from '../auth/local-dev';
import type { HttpEvent } from '../lib/http';
import { OutboxEmailSender } from '../integrations/email';
import { KeywordHsClassifier } from '../integrations/hs-classifier';
import { OfflineProductPageReader } from '../integrations/product-page';
import type { InlineJobQueue } from '../integrations/job-queue';

export function testDeps(now = '2026-09-01T09:00:00.000Z', overrides: Partial<Deps> = {}) {
  let current = new Date(now);
  const email = new OutboxEmailSender();
  const deps = createDeps({
    store: new MemoryStore(), email, clock: { now: () => new Date(current) },
    hsClassifier: new KeywordHsClassifier(), productPages: new OfflineProductPageReader(), ...overrides,
  });
  return {
    deps,
    email,
    advance: (days: number) => { current = new Date(current.getTime() + days * 86_400_000); },
  };
}

/** Waits for background "Can I ship this?" jobs queued so far (and any they queue). */
export const drain = (deps: Deps) => (deps.jobs as InlineJobQueue).drain();

export const ADMIN: AdminActor = { type: 'ADMIN', id: 'admin-1', email: 'admin@test' };

/** A customer with a billing address (needed to pay) unless `billing` is false. Added directly, so the address rules are tested on their own. */
export async function customer(deps: Deps, id: string, country = 'JP', currency = 'JPY', billing: boolean | { region?: string; country?: string } = true) {
  const profile = await ensureProfile(deps, { userId: id, email: `${id}@example.com` }, { fullName: `Customer ${id}`, country, preferredCurrency: currency });
  if (billing) {
    const b = typeof billing === 'object' ? billing : {};
    const now = deps.clock.now().toISOString();
    await deps.repos.addresses.create({ id: `bill-${id}`, userId: id, type: 'BILLING', name: `Customer ${id}`, line1: `${id} Billing Street`, city: 'Test City', region: b.region ?? '', postalCode: '000000', country: b.country ?? country, phone: '+00 0000000000', isDefault: true, createdAt: now, updatedAt: now, version: 1 });
  }
  return profile;
}

/** A shipping address added directly (a Shop order needs one before it can be placed). */
export async function addShippingAddress(deps: Deps, id: string, country = 'JP') {
  const now = deps.clock.now().toISOString();
  await deps.repos.addresses.create({ id: `ship-${id}`, userId: id, type: 'SHIPPING', name: `Customer ${id}`, line1: `${id} Shipping Street`, city: 'Test City', region: '', postalCode: '000000', country, phone: '+00 0000000000', isDefault: true, createdAt: now, updatedAt: now, version: 1 });
}

export function event(method: string, path: string, opts: { body?: unknown; claims?: Record<string, unknown>; query?: Record<string, string> } = {}): HttpEvent {
  return {
    rawPath: path,
    headers: {
      'content-type': 'application/json',
      ...(opts.claims ? { authorization: `Bearer ${encodeLocalDevToken({ token_use: 'id', ...opts.claims })}` } : {}),
    },
    queryStringParameters: opts.query,
    body: opts.body === undefined ? undefined : JSON.stringify(opts.body),
    requestContext: { requestId: 'test', http: { method, path, sourceIp: '127.0.0.1' } },
  };
}
