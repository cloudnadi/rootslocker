import { z } from 'zod';
import { getCountry, isAddressCountry, type Address, type Locker, type UserProfile } from '@rootslocker/shared';
import { AppError, badRequest, forbidden } from '../lib/errors';
import { newId } from '../lib/ids';
import { countryCode, currency, parse, optionalPhone, partialUpdate, phone, requiredText, text } from '../lib/validation';
import { audit } from './audit';
import { accountDeactivatedError } from './account-deactivation';
import { SYSTEM_ACTOR, type Actor, type Deps } from './context';
import { notify } from './notifications';

export const profileInput = z.object({
  fullName: requiredText(120),
  phone: phone.optional(),
  country: countryCode,
  preferredCurrency: currency,
  preferredLanguage: z.enum(['en', 'ja', 'hi', 'ml']).default('en'),
});

/**
 * Idempotently creates the customer profile and allocates a locker. Called by the Cognito
 * post-confirmation trigger and by POST /auth/profile (whichever runs first wins).
 */
export async function ensureProfile(
  deps: Deps,
  identity: { userId: string; email: string },
  input: unknown,
  actor: Actor = SYSTEM_ACTOR,
  /** Staff registered the account: recorded on the profile, and the caller emails the welcome with the sign-in details. */
  opts: { registeredByStaff?: UserProfile['registeredByStaff'] } = {},
): Promise<UserProfile> {
  const existing = await deps.repos.users.get(identity.userId);
  if (existing) return existing;
  const data = parse(profileInput, input);
  if (!getCountry(data.country)) throw badRequest('Unsupported country');
  const now = deps.clock.now().toISOString();

  const lockerId = await deps.repos.lockers.nextLockerId();
  const config = await deps.repos.config.get();
  const profile: UserProfile = {
    id: identity.userId,
    userId: identity.userId,
    email: identity.email.toLowerCase(),
    fullName: data.fullName,
    phone: data.phone,
    country: data.country,
    preferredCurrency: data.preferredCurrency,
    preferredLanguage: data.preferredLanguage,
    lockerId,
    status: 'ACTIVE',
    // News and offers stay off until the customer ticks the box at sign-up or switches them on in their profile.
    notificationPreferences: { email: true, inApp: true, sms: false, whatsapp: false, marketing: false },
    onboardingCompleted: false,
    ...(opts.registeredByStaff ? { registeredByStaff: opts.registeredByStaff } : {}),
    createdAt: now,
    updatedAt: now,
    version: 1,
  };
  const locker: Locker = {
    id: lockerId,
    lockerId,
    userId: identity.userId,
    status: 'ACTIVE',
    warehouseId: config.warehouse.id,
    createdAt: now,
    updatedAt: now,
    version: 1,
  };
  await deps.repos.users.createWithEmail(profile);
  await deps.repos.lockers.create(locker);
  await audit(deps, actor, opts.registeredByStaff ? 'customer.registered_by_staff' : 'customer.registered', { type: 'USER', id: profile.id, userId: profile.id }, undefined, { lockerId });
  const skipEmail = Boolean(opts.registeredByStaff);
  await notify(deps, profile.id, 'ACCOUNT_CREATED', {}, '/account/', { skipEmail });
  await notify(deps, profile.id, 'LOCKER_ACTIVATED', { lockerId }, '/account/locker/', { skipEmail });
  return profile;
}

export async function getActiveProfile(deps: Deps, userId: string) {
  const profile = await deps.repos.users.get(userId);
  if (!profile) throw badRequest('Profile not found. Complete registration first.');
  if (profile.status === 'DEACTIVATED') throw accountDeactivatedError();
  if (profile.status !== 'ACTIVE') throw forbidden('This account is suspended. Please contact support.');
  return profile;
}

const updateInput = z.object({
  fullName: requiredText(120).optional(),
  phone: phone.optional(),
  whatsappNumber: optionalPhone.optional(),
  country: countryCode.optional(),
  preferredCurrency: currency.optional(),
  preferredLanguage: z.enum(['en', 'ja', 'hi', 'ml']).optional(),
  onboardingCompleted: z.boolean().optional(),
  notificationPreferences: z
    .object({ email: z.boolean(), inApp: z.boolean(), sms: z.boolean(), whatsapp: z.boolean(), marketing: z.boolean() })
    .partial()
    .optional(),
});

export async function updateProfile(deps: Deps, userId: string, input: unknown, actor: Actor) {
  const data = parse(updateInput, input);
  const profile = await getActiveProfile(deps, userId);
  if (data.country && !getCountry(data.country)) throw badRequest('Unsupported country');
  // The name was checked against a government ID; changing it would leave a "verified" badge on a different name.
  if (data.fullName && data.fullName !== profile.fullName && profile.identityVerification && !['REJECTED', 'EXPIRED'].includes(profile.identityVerification.status)) {
    throw badRequest('Your name is being checked against your ID, so it cannot be changed here. Contact support to change it.', { fullName: 'locked' });
  }
  const marketing = data.notificationPreferences?.marketing;
  const next: UserProfile = {
    ...profile,
    ...data,
    // Remembered, so an offer e-mail sent to every customer still leaves out those who said no. Leaving the box
    // unticked at sign-up or in the profile is a no as well, not only switching offers off.
    ...(marketing === true ? { marketingOptOutAt: undefined } : marketing === false && !profile.marketingOptOutAt ? { marketingOptOutAt: deps.clock.now().toISOString() } : {}),
    whatsappNumber: (data.whatsappNumber ?? profile.whatsappNumber) || undefined,
    // In-app notifications are always on: they're the audit trail customers rely on.
    notificationPreferences: { ...profile.notificationPreferences, ...data.notificationPreferences, inApp: true },
  };
  const saved = await deps.repos.users.save(next);
  await audit(deps, actor, 'customer.profile.updated', { type: 'USER', id: userId, userId }, profile, saved);
  return saved;
}

// ---------------------------------------------------------------------------
// Addresses
// ---------------------------------------------------------------------------

export const addressInput = z.object({
  type: z.enum(['SHIPPING', 'BILLING', 'SAVED']),
  label: text(60).optional(),
  name: requiredText(120),
  line1: requiredText(200),
  line2: text(200).optional(),
  city: requiredText(100),
  region: text(100).default(''),
  postalCode: requiredText(20),
  country: countryCode,
  phone,
  isDefault: z.boolean().default(false),
});

function validatePostal(country: string, postalCode: string) {
  const info = getCountry(country);
  if (!info) throw badRequest('Unsupported country');
  if (info.postalCodePattern && !new RegExp(info.postalCodePattern).test(postalCode)) {
    throw badRequest(`Invalid ${info.postalCodeLabel.toLowerCase()} for ${info.name}`);
  }
}

async function clearDefaults(deps: Deps, userId: string, type: Address['type'], exceptId: string) {
  const all = await deps.repos.addresses.listAllByOwner(userId);
  for (const a of all) {
    if (a.id !== exceptId && a.type === type && a.isDefault) await deps.repos.addresses.save({ ...a, isDefault: false });
  }
}

export async function listAddresses(deps: Deps, userId: string) {
  return (await deps.repos.addresses.listAllByOwner(userId)).sort((a, b) => Number(b.isDefault) - Number(a.isDefault));
}

/** Addresses are only for countries we serve (destinations + India). An older address keeps its country when edited. */
function requireAddressCountry(country: string) {
  if (!isAddressCountry(country)) throw badRequest('We do not ship to this country yet', { country: 'unsupported' });
}

/**
 * The customer's registered billing address: the one on every invoice. A customer has exactly one (BILLING); if an
 * older account has several, the default one, else the newest. RootsLocker's own address is never used for billing.
 */
export function billingAddressOf<T extends Pick<Address, 'type' | 'isDefault' | 'createdAt'>>(addresses: T[]): T | undefined {
  return [...addresses.filter((a) => a.type === 'BILLING')].sort((a, b) => Number(b.isDefault) - Number(a.isDefault) || b.createdAt.localeCompare(a.createdAt))[0];
}

/** Payments (and so invoices) need the billing address: ask for it before anything is ordered. */
export async function requireBillingAddress(deps: Deps, userId: string) {
  if (!billingAddressOf(await deps.repos.addresses.listAllByOwner(userId))) {
    throw new AppError(400, 'BILLING_ADDRESS_REQUIRED', 'Please add your billing address in Profile & Addresses before paying. It is the address on your invoice.');
  }
}

/** A Shop order is shipped on from the locker to a shipping address, so that address is asked for before anything is bought. */
export async function requireShippingAddress(deps: Deps, userId: string) {
  if (!(await deps.repos.addresses.listAllByOwner(userId)).some((a) => a.type === 'SHIPPING')) {
    throw new AppError(400, 'SHIPPING_ADDRESS_REQUIRED', 'Please add a shipping address in Profile & Addresses before ordering. It is where we send your parcels from your locker (home country or abroad).');
  }
}

/**
 * Every customer has a phone number. Accounts made before it was required (and the guest request flow, which does not
 * ask for one) get the billing address's number, which is always set, the first time that address is saved.
 */
async function fillProfilePhone(deps: Deps, userId: string, address: Address) {
  if (address.type !== 'BILLING') return;
  const profile = await deps.repos.users.get(userId);
  if (profile && !profile.phone?.trim()) await deps.repos.users.save({ ...profile, phone: address.phone });
}

export async function createAddress(deps: Deps, userId: string, input: unknown) {
  const data = parse(addressInput, input);
  requireAddressCountry(data.country);
  validatePostal(data.country, data.postalCode);
  const existing = await deps.repos.addresses.listAllByOwner(userId);
  if (existing.length >= 20) throw badRequest('You can save up to 20 addresses');
  if (data.type === 'BILLING' && existing.some((a) => a.type === 'BILLING')) throw badRequest('You already have a billing address. Edit it instead of adding another.');
  const now = deps.clock.now().toISOString();
  // The first address of each kind is its default; there is only ever one billing address.
  const isDefault = data.type === 'BILLING' || data.isDefault || !existing.some((a) => a.type === data.type);
  const address: Address = { ...data, id: newId(), userId, isDefault, createdAt: now, updatedAt: now, version: 1 };
  await deps.repos.addresses.create(address);
  if (isDefault) await clearDefaults(deps, userId, address.type, address.id);
  await fillProfilePhone(deps, userId, address);
  return address;
}

export async function updateAddress(deps: Deps, userId: string, id: string, input: unknown) {
  const current = await deps.repos.addresses.getOwned(id, userId, 'Address');
  const data = parse(partialUpdate(addressInput), input);
  const next = { ...current, ...data };
  const others = await deps.repos.addresses.listAllByOwner(userId);
  if (next.type !== current.type && (current.type === 'BILLING' || (next.type === 'BILLING' && others.some((a) => a.type === 'BILLING')))) {
    throw badRequest('Your billing address stays your billing address. Edit its details, or add a separate shipping address.');
  }
  if (next.type === 'BILLING') next.isDefault = true;
  if (next.country !== current.country) requireAddressCountry(next.country);
  validatePostal(next.country, next.postalCode);
  const saved = await deps.repos.addresses.save(next);
  if (saved.isDefault) await clearDefaults(deps, userId, saved.type, saved.id);
  await fillProfilePhone(deps, userId, saved);
  return saved;
}

export async function deleteAddress(deps: Deps, userId: string, id: string) {
  const current = await deps.repos.addresses.getOwned(id, userId, 'Address');
  if (current.type === 'BILLING') throw badRequest('Your billing address is needed for your invoices. Edit it instead of deleting it.');
  await deps.repos.addresses.delete(current.id);
  // Deleting the default shipping address makes the next one the default.
  if (current.isDefault) {
    const next = (await deps.repos.addresses.listAllByOwner(userId)).filter((a) => a.type === current.type).sort((a, b) => a.createdAt.localeCompare(b.createdAt))[0];
    if (next) await deps.repos.addresses.save({ ...next, isDefault: true });
  }
}
