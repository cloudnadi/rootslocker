import { z } from 'zod';
import { customerContactsCsv, getCountry, type UserProfile } from '@rootslocker/shared';
import { IdentityExistsError, NotAwaitingFirstSignInError } from '../integrations/customer-identity';
import { AppError, badRequest, conflict } from '../lib/errors';
import { LOCKER_ID_PATTERN, newId } from '../lib/ids';
import { logger } from '../lib/logger';
import { countryCode, currency, optionalPhone, parse, phone, requiredText } from '../lib/validation';
import { audit } from './audit';
import { createAddress, deleteAddress, ensureProfile, profileInput, updateAddress } from './profile';
import type { AdminActor, Deps } from './context';
import { customerAccessEmail, type CustomerAccessReason } from './emails';

/**
 * Customer search. Exact lookups by e-mail / locker ID use keys; free-text search filters
 * the most recent customers. When the customer base grows, move this to OpenSearch.
 */
/**
 * Older accounts (before the phone was required) may have no phone on the profile yet; staff then see the billing
 * address's number, which is always set. Only for display: nothing is saved here.
 */
async function withContactPhone<T extends { items: UserProfile[] }>(deps: Deps, page: T): Promise<T> {
  const items = await Promise.all(page.items.map(async (u) => {
    if (u.phone?.trim()) return u;
    const billing = (await deps.repos.addresses.listAllByOwner(u.userId)).filter((a) => a.type === 'BILLING').sort((a, b) => Number(b.isDefault) - Number(a.isDefault))[0];
    return billing?.phone ? { ...u, phone: billing.phone, phoneFromBilling: true } : u;
  }));
  return { ...page, items };
}

export async function searchCustomers(deps: Deps, q: { q?: string; limit?: number; cursor?: string }) {
  return withContactPhone(deps, await findCustomers(deps, q));
}

async function findCustomers(deps: Deps, q: { q?: string; limit?: number; cursor?: string }): Promise<{ items: UserProfile[]; cursor?: string }> {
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

/**
 * Every customer's contact details as one CSV file (columns in shared/customer-contacts.ts). Deactivated accounts are
 * left out: those customers have closed their account and should not be contacted. Audited, because it is personal data in bulk.
 */
export async function exportCustomerContacts(deps: Deps, actor: AdminActor) {
  const customers: UserProfile[] = [];
  let cursor: string | undefined;
  do {
    const page = await deps.repos.users.listAll({ limit: 200, cursor });
    const { items } = await withContactPhone(deps, { items: page.items.filter((u) => u.status !== 'DEACTIVATED') });
    customers.push(...items);
    cursor = page.nextCursor;
  } while (cursor);
  await audit(deps, actor, 'customer.contacts_exported', { type: 'CUSTOMER_EXPORT', id: newId() }, undefined, { count: customers.length });
  return { count: customers.length, csv: customerContactsCsv(customers) };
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
  // Deactivation has its own reactivation, which also switches sign-in back on (services/account-deactivation.ts).
  if (profile.status === 'DEACTIVATED') throw badRequest('This account is deactivated. Use "Reactivate account" instead.');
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
  whatsappNumber: optionalPhone.optional(),
  country: countryCode.optional(),
  preferredCurrency: currency.optional(),
  reason: requiredText(500),
});

const EDITABLE = ['fullName', 'phone', 'whatsappNumber', 'country', 'preferredCurrency'] as const;

/**
 * Staff correct a customer's details. Unlike the customer's own form this may change a name that is locked by a
 * pending or verified ID (customers are told to contact support for that), so a reason is required and audited.
 * Works on suspended accounts too.
 */
export async function adminUpdateCustomerProfile(deps: Deps, userId: string, input: unknown, actor: AdminActor) {
  const { reason, ...edits } = parse(profileEditInput, input);
  if (edits.country && !getCountry(edits.country)) throw badRequest('Unsupported country');
  const profile = await deps.repos.users.getOrThrow(userId, 'Customer');
  // An empty WhatsApp number clears the saved one.
  const data = { ...edits, whatsappNumber: edits.whatsappNumber || undefined };
  const changed = EDITABLE.filter((k) => edits[k] !== undefined && data[k] !== profile[k]);
  if (!changed.length) return profile;
  const saved = await deps.repos.users.save({ ...profile, ...Object.fromEntries(changed.map((k) => [k, data[k]])) });
  const before = Object.fromEntries(changed.map((k) => [k, profile[k]]));
  const after = Object.fromEntries(changed.map((k) => [k, saved[k]]));
  await audit(deps, actor, 'customer.profile.updated_by_staff', { type: 'USER', id: userId, userId }, before, { ...after, reason });
  return saved;
}

/** Every staff change to a customer's addresses needs a reason, which goes into the audit log. */
function withReason(input: unknown) {
  const { reason } = parse(z.object({ reason: requiredText(500) }), input);
  const { reason: _omit, ...rest } = (input ?? {}) as Record<string, unknown>;
  return { reason, rest };
}

const addressSnapshot = (a: { type: string; name: string; line1: string; line2?: string; city: string; region?: string; postalCode: string; country: string; phone: string; isDefault: boolean }) =>
  ({ type: a.type, name: a.name, line1: a.line1, line2: a.line2, city: a.city, region: a.region, postalCode: a.postalCode, country: a.country, phone: a.phone, isDefault: a.isDefault });

/**
 * Staff add, correct or remove a customer's address with the same rules as the customer's own form (one billing
 * address, served countries, postal-code format, phone with country code). Works on suspended accounts too.
 */
export async function adminCreateAddress(deps: Deps, userId: string, input: unknown, actor: AdminActor) {
  const { reason, rest } = withReason(input);
  await deps.repos.users.getOrThrow(userId, 'Customer');
  const saved = await createAddress(deps, userId, rest);
  await audit(deps, actor, 'customer.address.added_by_staff', { type: 'ADDRESS', id: saved.id, userId }, undefined, { ...addressSnapshot(saved), reason });
  return saved;
}

export async function adminUpdateAddress(deps: Deps, userId: string, addressId: string, input: unknown, actor: AdminActor) {
  const { reason, rest } = withReason(input);
  const before = await deps.repos.addresses.getOwned(addressId, userId, 'Address');
  const saved = await updateAddress(deps, userId, addressId, rest);
  await audit(deps, actor, 'customer.address.updated_by_staff', { type: 'ADDRESS', id: addressId, userId }, addressSnapshot(before), { ...addressSnapshot(saved), reason });
  return saved;
}

export async function adminDeleteAddress(deps: Deps, userId: string, addressId: string, input: unknown, actor: AdminActor) {
  const { reason } = withReason(input);
  const before = await deps.repos.addresses.getOwned(addressId, userId, 'Address');
  await deleteAddress(deps, userId, addressId);
  await audit(deps, actor, 'customer.address.deleted_by_staff', { type: 'ADDRESS', id: addressId, userId }, addressSnapshot(before), { reason });
  return { ok: true };
}

// ---------------------------------------------------------------------------
// Staff registering a customer account
// ---------------------------------------------------------------------------

const registerInput = z.object({
  email: z.string().trim().toLowerCase().email('Enter a valid email address').max(254),
  fullName: z.unknown(),
  // Required, as on the customer's own registration form.
  phone: z.unknown(),
  country: z.unknown(),
  preferredCurrency: z.unknown(),
  preferredLanguage: z.unknown().optional(),
});

/**
 * Emails the sign-in details. A failure is logged (never the password) and reported to staff, who can use "Send new
 * temporary password" once the problem is fixed; the account itself has already been created and stays.
 */
async function emailCustomerAccess(deps: Deps, profile: UserProfile, temporaryPassword: string, reason: CustomerAccessReason) {
  try {
    await deps.email.send(customerAccessEmail({ appUrl: deps.settings.appUrl, to: profile.email, name: profile.fullName, lockerId: profile.lockerId, temporaryPassword, reason }));
  } catch (err) {
    logger.error('customer sign-in email failed', { err, userId: profile.userId, reason });
    throw new AppError(502, 'EMAIL_FAILED', 'The account was created, but the email with the sign-in details could not be sent. Open the customer and use "Send new temporary password" in a few minutes.');
  }
}

/**
 * Staff register a customer who contacted us another way (phone, WhatsApp, in person). The account gets a random
 * temporary password that only the customer receives, by email; staff never see it. At their first sign-in the
 * customer must choose their own password (Cognito FORCE_CHANGE_PASSWORD). The profile and locker are created
 * straight away, so staff can add addresses and requests for the customer before they sign in.
 */
export async function adminRegisterCustomer(deps: Deps, input: unknown, actor: AdminActor) {
  const data = parse(registerInput, input);
  const profile = parse(profileInput.extend({ phone }), {
    fullName: data.fullName, phone: data.phone, country: data.country, preferredCurrency: data.preferredCurrency, preferredLanguage: data.preferredLanguage ?? 'en',
  });
  if (!getCountry(profile.country)) throw badRequest('Unsupported country');
  const taken = () => conflict('A customer account with this email already exists. Search for it under Customers.');
  if (await deps.repos.users.findByEmail(data.email)) throw taken();

  let created: { sub: string; temporaryPassword: string };
  try {
    created = await deps.identity.createWithTemporaryPassword({ email: data.email, fullName: profile.fullName, country: profile.country, currency: profile.preferredCurrency });
  } catch (err) {
    if (err instanceof IdentityExistsError) throw taken();
    throw err;
  }

  let saved: UserProfile;
  try {
    saved = await ensureProfile(deps, { userId: created.sub, email: data.email }, profile, actor, {
      registeredByStaff: { at: deps.clock.now().toISOString(), staffId: actor.id, ...(actor.email ? { staffEmail: actor.email } : {}) },
    });
  } catch (err) {
    // Without a profile the account would be half made; undo it so staff can simply try again.
    if (!(await deps.repos.users.get(created.sub))) await deps.identity.remove(data.email).catch((e) => logger.error('undoing customer account failed', { err: e }));
    throw err;
  }
  await emailCustomerAccess(deps, saved, created.temporaryPassword, 'REGISTERED');
  return saved;
}

/**
 * Emails a new temporary password to a customer who has not signed in yet (the first one expired or the email was
 * lost). Once they have chosen their own password this is refused: they use "Forgot password" themselves.
 */
export async function adminSendCustomerTemporaryPassword(deps: Deps, userId: string, actor: AdminActor) {
  const profile = await deps.repos.users.getOrThrow(userId, 'Customer');
  if (profile.status !== 'ACTIVE') throw badRequest('Reactivate the account first.');
  let temporaryPassword: string;
  try {
    ({ temporaryPassword } = await deps.identity.reissueTemporaryPassword(profile.email));
  } catch (err) {
    if (err instanceof NotAwaitingFirstSignInError) {
      throw badRequest('This customer has already signed in and chosen a password. They can reset it with "Forgot password" on the sign-in page.');
    }
    throw err;
  }
  await audit(deps, actor, 'customer.temporary_password_sent', { type: 'USER', id: userId, userId });
  await emailCustomerAccess(deps, profile, temporaryPassword, 'RESENT');
  return { ok: true };
}
