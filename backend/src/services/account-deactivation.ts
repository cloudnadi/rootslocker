/**
 * Deactivating a customer account, by the customer or by staff, and reactivating it (staff only).
 *
 * Deactivation is reversible and deletes nothing: the profile becomes DEACTIVATED, the locker CLOSED (the warehouse
 * refuses new parcels for it), and sign-in is switched off in Cognito with every session signed out. The customer API
 * refuses a deactivated account on every route, which also covers a token issued just before (and local runs, which
 * have no Cognito). Addresses, history, payments and RootsLocker Credit stay as they are and are there again on
 * reactivation.
 *
 * Open work (shipments under way, packages in the locker, unpaid or running orders, shopping requests, gift orders)
 * stops a customer deactivating their own account, so nothing is stranded on an account nobody can sign in to. Staff
 * may still deactivate, after acknowledging the same list; the open records stay as they are for staff to finish.
 */
import { openAccountItems, rewardsSettings, type OpenAccountItem, type UserProfile } from '@rootslocker/shared';
import { z } from 'zod';
import { AppError, badRequest, conflict } from '../lib/errors';
import { logger } from '../lib/logger';
import { parse, requiredText, text } from '../lib/validation';
import { audit } from './audit';
import type { Actor, AdminActor, Deps } from './context';
import { accountStatusEmail, type AccountStatusChange } from './emails';

export const accountDeactivatedError = () =>
  new AppError(403, 'ACCOUNT_DEACTIVATED', 'This account has been deactivated. Contact RootsLocker support if you would like to use it again.');

export async function openItemsOf(deps: Deps, userId: string): Promise<OpenAccountItem[]> {
  const [shipments, items, orders, requests, gifts] = await Promise.all([
    deps.repos.shipments.listAllByOwner(userId),
    deps.repos.items.listAllByOwner(userId),
    deps.repos.orders.listAllByOwner(userId),
    deps.repos.shoppingRequests.listAllByOwner(userId),
    deps.repos.giftOrders.listAllByOwner(userId),
  ]);
  return openAccountItems({ shipments, items, orders, requests, gifts });
}

/** RootsLocker Credit available on the account, while credit is switched on (shown so nobody is surprised it stays). */
async function creditOf(deps: Deps, userId: string): Promise<number | undefined> {
  if (!rewardsSettings(await deps.repos.config.get()).enabled) return undefined;
  const account = await deps.repos.credit.account(userId, deps.clock.now().toISOString());
  return account.availableInr > 0 ? account.availableInr : undefined;
}

/** What deactivating would leave open, for the confirmation screens. Changes nothing. */
export async function deactivationCheck(deps: Deps, userId: string) {
  const profile = await deps.repos.users.getOrThrow(userId, 'Customer');
  const [openItems, creditInr] = await Promise.all([openItemsOf(deps, userId), creditOf(deps, userId)]);
  return { status: profile.status, openItems, creditInr };
}

async function emailCustomer(deps: Deps, profile: UserProfile, change: AccountStatusChange) {
  try {
    await deps.email.send(accountStatusEmail({ appUrl: deps.settings.appUrl, to: profile.email, name: profile.fullName, lockerId: profile.lockerId, change }));
  } catch (err) {
    // The change itself is done; a lost email must not undo or block it.
    logger.error('account status email failed', { err, userId: profile.userId, change });
  }
}

async function setLockerStatus(deps: Deps, profile: UserProfile, status: 'ACTIVE' | 'CLOSED') {
  if (!profile.lockerId) return;
  const locker = await deps.repos.lockers.get(profile.lockerId);
  if (locker && locker.status !== status) await deps.repos.lockers.save({ ...locker, status });
}

async function deactivate(deps: Deps, profile: UserProfile, actor: Actor, by: 'CUSTOMER' | 'STAFF', reason: string | undefined, openItems: OpenAccountItem[]) {
  // Sign-in first: if Cognito cannot be reached nothing has changed and the request can simply be repeated.
  await deps.identity.disable(profile.email);
  const deactivation = {
    at: deps.clock.now().toISOString(),
    by,
    ...(by === 'STAFF' ? { staffId: actor.id, ...(actor.email ? { staffEmail: actor.email } : {}) } : {}),
    ...(reason ? { reason } : {}),
  };
  const saved = await deps.repos.users.save({ ...profile, status: 'DEACTIVATED', deactivation });
  await setLockerStatus(deps, profile, 'CLOSED');
  await audit(
    deps, actor, 'customer.deactivated', { type: 'USER', id: profile.userId, userId: profile.userId },
    { status: profile.status },
    { status: 'DEACTIVATED', by, reason, openItems: openItems.map((i) => `${i.kind} ${i.label} (${i.status})`) },
  );
  await emailCustomer(deps, saved, by === 'CUSTOMER' ? 'DEACTIVATED_BY_CUSTOMER' : 'DEACTIVATED_BY_STAFF');
  return saved;
}

const customerInput = z.object({
  /** The customer types DEACTIVATE to confirm. */
  confirm: z.literal('DEACTIVATE', { message: 'Type DEACTIVATE to confirm.' }),
  reason: text(500).optional(),
});

/** The customer deactivates their own account. Refused while anything is still open (see the file comment). */
export async function deactivateOwnAccount(deps: Deps, userId: string, input: unknown, actor: Actor) {
  const { reason } = parse(customerInput, input);
  const profile = await deps.repos.users.get(userId);
  if (!profile) throw badRequest('Profile not found. Complete registration first.');
  if (profile.status === 'SUSPENDED') throw badRequest('This account is suspended. Please contact support to close it.');
  if (profile.status !== 'ACTIVE') throw accountDeactivatedError();
  const openItems = await openItemsOf(deps, userId);
  if (openItems.length) {
    throw new AppError(409, 'ACCOUNT_HAS_OPEN_ITEMS', 'Your account still has shipments, packages or orders in progress. Finish or cancel them first, or contact support.');
  }
  await deactivate(deps, profile, actor, 'CUSTOMER', reason || undefined, openItems);
  return { ok: true };
}

const staffInput = z.object({
  reason: requiredText(500),
  /** Required when the account has open work: staff have seen the list and take care of it. */
  acknowledgeOpenItems: z.boolean().optional(),
});

/** Staff deactivate an account (ACTIVE or SUSPENDED), with a reason; open work must be acknowledged. */
export async function adminDeactivateCustomer(deps: Deps, userId: string, input: unknown, actor: AdminActor) {
  const { reason, acknowledgeOpenItems } = parse(staffInput, input);
  const profile = await deps.repos.users.getOrThrow(userId, 'Customer');
  if (profile.status === 'DEACTIVATED') throw conflict('This account is already deactivated.');
  const openItems = await openItemsOf(deps, userId);
  if (openItems.length && !acknowledgeOpenItems) {
    throw new AppError(409, 'ACCOUNT_HAS_OPEN_ITEMS', `This customer has ${openItems.length} open item(s). Review them and confirm to deactivate anyway.`);
  }
  return deactivate(deps, profile, actor, 'STAFF', reason, openItems);
}

/** Staff reactivate a deactivated account: sign-in back on with the customer's own password, locker open again. */
export async function adminReactivateCustomer(deps: Deps, userId: string, input: unknown, actor: AdminActor) {
  const { reason } = parse(z.object({ reason: requiredText(500) }), input);
  const profile = await deps.repos.users.getOrThrow(userId, 'Customer');
  if (profile.status !== 'DEACTIVATED') throw conflict('This account is not deactivated.');
  await deps.identity.enable(profile.email);
  const { deactivation, ...rest } = profile;
  const saved = await deps.repos.users.save({ ...rest, status: 'ACTIVE' });
  await setLockerStatus(deps, profile, 'ACTIVE');
  await audit(deps, actor, 'customer.account_reactivated', { type: 'USER', id: userId, userId }, { status: profile.status, deactivation }, { status: 'ACTIVE', reason });
  await emailCustomer(deps, saved, 'REACTIVATED');
  return saved;
}

/** Customer API guard: a deactivated account can do nothing, not even read. */
export async function assertNotDeactivated(deps: Deps, userId: string) {
  const profile = await deps.repos.users.get(userId);
  if (profile?.status === 'DEACTIVATED') throw accountDeactivatedError();
}
