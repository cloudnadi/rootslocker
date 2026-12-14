import { z } from 'zod';
import { getCountry, type UserProfile } from '@rootslocker/shared';
import { badRequest } from '../lib/errors';
import { LOCKER_ID_PATTERN, newId } from '../lib/ids';
import { countryCode, currency, parse, phone, requiredText } from '../lib/validation';
import { audit } from './audit';
import type { AdminActor, Deps } from './context';

/**
 * Customer search. Exact lookups by e-mail / locker ID use keys; free-text search filters
 * the most recent customers. When the customer base grows, move this to OpenSearch.
 */
export async function searchCustomers(deps: Deps, q: { q?: string; limit?: number; cursor?: string }) {
  const term = q.q?.trim();
  if (term) {
    if (term.includes('@')) {
      const u = await deps.repos.users.findByEmail(term);
      return { items: u ? [u] : [] };
    }
    if (LOCKER_ID_PATTERN.test(term.toUpperCase())) {
      const locker = await deps.repos.lockers.get(term.toUpperCase());
      const u = locker && (await deps.repos.users.get(locker.userId));
      return { items: u ? [u] : [] };
    }
    const recent = await deps.repos.users.listAll({ limit: 500 });
    const t = term.toLowerCase();
    // Phone numbers are matched on digits only, so "+91 98765-43210" finds "9876543210" (at least 4 digits, to avoid noise).
    const digits = term.replace(/\D/g, '');
    const byPhone = (u: UserProfile) => digits.length >= 4 && (u.phone ?? '').replace(/\D/g, '').includes(digits);
    return { items: recent.items.filter((u) => u.fullName.toLowerCase().includes(t) || u.email.includes(t) || byPhone(u)).slice(0, 50) };
  }
  return deps.repos.users.listAll({ limit: q.limit ?? 25, cursor: q.cursor });
}

export async function getCustomer360(deps: Deps, userId: string) {
  const profile = await deps.repos.users.getOrThrow(userId, 'Customer');
  const [addresses, items, requests, quotations, orders, payments, shipments, tickets, notes, auditTrail] = await Promise.all([
    deps.repos.addresses.listAllByOwner(userId),
    deps.repos.items.listAllByOwner(userId),
    deps.repos.shoppingRequests.listAllByOwner(userId),
    deps.repos.quotations.listAllByOwner(userId),
    deps.repos.orders.listAllByOwner(userId),
    deps.repos.payments.listAllByOwner(userId),
    deps.repos.shipments.listAllByOwner(userId),
    deps.repos.tickets.listAllByOwner(userId),
    deps.repos.notes.list(userId),
    deps.repos.audit.forUser(userId),
  ]);
  const locker = profile.lockerId ? await deps.repos.lockers.get(profile.lockerId) : undefined;
  // Passwords are held only by Cognito and are never available to this API.
  return { profile, locker, addresses, items, requests, quotations, orders, payments, shipments, tickets, notes, audit: auditTrail };
}

export async function setCustomerStatus(deps: Deps, userId: string, status: UserProfile['status'], input: unknown, actor: AdminActor) {
  const { reason } = parse(z.object({ reason: requiredText(500) }), input);
  const profile = await deps.repos.users.getOrThrow(userId, 'Customer');
  const saved = await deps.repos.users.save({ ...profile, status });
  if (profile.lockerId) {
    const locker = await deps.repos.lockers.get(profile.lockerId);
    if (locker) await deps.repos.lockers.save({ ...locker, status: status === 'SUSPENDED' ? 'SUSPENDED' : 'ACTIVE' });
  }
  await audit(deps, actor, status === 'SUSPENDED' ? 'customer.suspended' : 'customer.reactivated', { type: 'USER', id: userId, userId }, { status: profile.status }, { status, reason });
  return saved;
}

export async function addCustomerNote(deps: Deps, userId: string, input: unknown, actor: AdminActor) {
  const { body } = parse(z.object({ body: requiredText(2000) }), input);
  await deps.repos.users.getOrThrow(userId, 'Customer');
  const note = { id: newId(), userId, authorId: actor.id, authorEmail: actor.email, body, createdAt: deps.clock.now().toISOString() };
  await deps.repos.notes.add(note);
  await audit(deps, actor, 'customer.note.added', { type: 'USER', id: userId, userId });
  return note;
}

const profileEditInput = z.object({
  fullName: requiredText(120).optional(),
  phone: phone.optional(),
  country: countryCode.optional(),
  preferredCurrency: currency.optional(),
  reason: requiredText(500),
});

const EDITABLE = ['fullName', 'phone', 'country', 'preferredCurrency'] as const;

/**
 * Staff correct a customer's details. Unlike the customer's own form this may change a name that is locked by a
 * pending or verified ID (customers are told to contact support for that), so a reason is required and audited.
 * Works on suspended accounts too.
 */
export async function adminUpdateCustomerProfile(deps: Deps, userId: string, input: unknown, actor: AdminActor) {
  const { reason, ...data } = parse(profileEditInput, input);
  if (data.country && !getCountry(data.country)) throw badRequest('Unsupported country');
  const profile = await deps.repos.users.getOrThrow(userId, 'Customer');
  const changed = EDITABLE.filter((k) => data[k] !== undefined && data[k] !== profile[k]);
  if (!changed.length) return profile;
  const saved = await deps.repos.users.save({ ...profile, ...Object.fromEntries(changed.map((k) => [k, data[k]])) });
  const before = Object.fromEntries(changed.map((k) => [k, profile[k]]));
  const after = Object.fromEntries(changed.map((k) => [k, saved[k]]));
  await audit(deps, actor, 'customer.profile.updated_by_staff', { type: 'USER', id: userId, userId }, before, { ...after, reason });
  return saved;
}
