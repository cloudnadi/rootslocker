import { z } from 'zod';
import { isNotShippable, SHIP_STATUSES, type ShipStatus, type ShoppingListItem } from '@rootslocker/shared';
import { ClassifierUnavailableError } from '../integrations/hs-classifier';
import type { ShipCheckJob } from '../integrations/job-queue';
import { AppError, badRequest } from '../lib/errors';
import { newId } from '../lib/ids';
import { countryCode, httpUrl, parse, partialUpdate, requiredText, text } from '../lib/validation';
import { audit } from './audit';
import type { Actor, AdminActor, Deps } from './context';
import { getActiveProfile } from './profile';
import { createShoppingRequest } from './shopping';
import {
  classifyText,
  countryOptions,
  customerDestination,
  evaluate,
  loadShipData,
  logSearch,
  productTextFor,
  publicNotices,
  rateLimit,
  type RateSubject,
} from './ship-check';

/**
 * The customer's shopping list. Each item is checked in the background ("Checking…" until the
 * worker finishes) against the customer's saved destination. Results are stored with the rule
 * ids and versions used; rule edits mark affected items stale and queue a re-check.
 */
const MAX_ITEMS = 50;

export const listItemInput = z.object({
  productName: requiredText(200),
  productUrl: httpUrl.optional().or(z.literal('').transform(() => undefined)),
  quantity: z.number().int().min(1).max(1000).default(1),
  notes: text(500).optional(),
});

export const listItemUpdate = partialUpdate(listItemInput).extend({
  /** A category id from our list, or null to go back to the suggested one. */
  categoryOverride: z.string().trim().max(60).nullable().optional(),
});

const jobsFor = (items: ShoppingListItem[]): ShipCheckJob[] => items.map((i) => ({ type: 'CHECK_LIST_ITEM', itemId: i.id }));

/** "8 items: 5 allowed, 1 with limits, 1 to review, 1 not allowed". */
export function listSummary(items: ShoppingListItem[]) {
  const s = { total: items.length, allowed: 0, limited: 0, review: 0, notAllowed: 0, checking: 0 };
  for (const i of items) {
    if (i.checkState === 'PENDING') s.checking++;
    const status = i.check?.result.status;
    if (i.checkState !== 'DONE' || !status) { if (i.checkState !== 'PENDING') s.review++; continue; }
    if (status === 'allowed') s.allowed++;
    else if (status === 'limited') s.limited++;
    else if (isNotShippable(status)) s.notAllowed++;
    else s.review++;
  }
  return s;
}

export async function getShoppingList(deps: Deps, userId: string) {
  const [dest, items, ship, config] = await Promise.all([
    customerDestination(deps, userId), deps.repos.shoppingList.listAllByOwner(userId), loadShipData(deps), deps.repos.config.get(),
  ]);
  return {
    destination: dest.destination ?? null,
    suggestedDestination: dest.suggested ?? null,
    countries: countryOptions(ship),
    categories: ship.categories.map(({ id, name }) => ({ id, name })).sort((a, b) => a.name.localeCompare(b.name)),
    notices: dest.destination ? publicNotices(ship, dest.destination) : [],
    whatsappNumber: config.shipCheck.whatsappNumber,
    items,
    summary: listSummary(items),
  };
}

export async function addListItem(deps: Deps, userId: string, input: unknown, who: RateSubject[]) {
  const data = parse(listItemInput, input);
  await getActiveProfile(deps, userId);
  const existing = await deps.repos.shoppingList.listAllByOwner(userId);
  if (existing.length >= MAX_ITEMS) throw badRequest(`Your list can hold up to ${MAX_ITEMS} items`);
  await rateLimit(deps, who);
  const now = deps.clock.now().toISOString();
  const item: ShoppingListItem = { id: newId(), userId, ...data, checkState: 'PENDING', stale: false, createdAt: now, updatedAt: now, version: 1 };
  await deps.repos.shoppingList.create(item);
  await deps.jobs.send(jobsFor([item]));
  return item;
}

export async function updateListItem(deps: Deps, userId: string, id: string, input: unknown) {
  const data = parse(listItemUpdate, input);
  const item = await deps.repos.shoppingList.getOwned(id, userId, 'Item');
  if (data.categoryOverride) {
    const { categories } = await loadShipData(deps);
    if (!categories.some((c) => c.id === data.categoryOverride)) throw badRequest('Unknown category');
  }
  const next: ShoppingListItem = {
    ...item,
    ...(data.productName !== undefined ? { productName: data.productName } : {}),
    ...(data.productUrl !== undefined ? { productUrl: data.productUrl } : {}),
    ...(data.quantity !== undefined ? { quantity: data.quantity } : {}),
    ...(data.notes !== undefined ? { notes: data.notes } : {}),
    ...(data.categoryOverride !== undefined ? { categoryOverride: data.categoryOverride ?? undefined } : {}),
  };
  const recheck = ['productName', 'productUrl', 'quantity', 'categoryOverride'].some((k) => (next as never)[k] !== (item as never)[k]);
  const saved = await deps.repos.shoppingList.save(recheck ? { ...next, checkState: 'PENDING' } : next, deps.clock.now().toISOString());
  if (recheck) await deps.jobs.send(jobsFor([saved]));
  return saved;
}

export async function deleteListItem(deps: Deps, userId: string, id: string) {
  await deps.repos.shoppingList.getOwned(id, userId, 'Item');
  await deps.repos.shoppingList.delete(id);
}

/** "Check all items" (also used after the destination changes). Requested items are left as they were. */
export async function checkAllItems(deps: Deps, userId: string) {
  const items = (await deps.repos.shoppingList.listAllByOwner(userId)).filter((i) => !i.requestedIn);
  const now = deps.clock.now().toISOString();
  const saved = await Promise.all(items.map((i) => deps.repos.shoppingList.save({ ...i, checkState: 'PENDING' }, now)));
  await deps.jobs.send(jobsFor(saved));
  return { queued: saved.length };
}

/** Saves the customer's destination (asked once, changeable on the list) and re-checks every item. */
export async function setDestination(deps: Deps, userId: string, input: unknown) {
  const { country } = parse(z.object({ country: countryCode }), input);
  const ship = await loadShipData(deps);
  if (!countryOptions(ship).some((c) => c.code === country)) throw badRequest('We don’t check this destination yet');
  const profile = await getActiveProfile(deps, userId);
  if (profile.destinationCountry !== country) {
    await deps.repos.users.save({ ...profile, destinationCountry: country }, deps.clock.now().toISOString());
    await checkAllItems(deps, userId);
  }
  return { destination: country };
}

/** Background job: classify (cached) and evaluate one list item for its owner's destination. */
export async function processListItemCheck(deps: Deps, itemId: string) {
  const item = await deps.repos.shoppingList.get(itemId);
  if (!item) return;
  const { destination } = await customerDestination(deps, item.userId);
  const ship = await loadShipData(deps);
  const save = async (patch: Partial<ShoppingListItem>) => {
    try {
      await deps.repos.shoppingList.save({ ...item, ...patch }, deps.clock.now().toISOString());
    } catch (err) {
      // The customer changed the item meanwhile; the job queued by that change will check it.
      if ((err as Error).name !== 'VersionConflictError') throw err;
    }
  };
  if (!destination) return save({ checkState: 'DONE', stale: false, check: undefined });

  const p = await productTextFor(deps, [item.productName, item.productUrl].filter(Boolean).join(' '));
  try {
    const { classification, cached } = await classifyText(deps, p.productText || item.productName, destination, ship.categories);
    const result = evaluate(ship, {
      hsCode: classification.hsCode, classifierCategory: classification.category, categoryOverride: item.categoryOverride,
      confidence: classification.confidence, destination, quantity: item.quantity,
    });
    await logSearch(deps, { channel: 'SHOPPING_LIST', destination, source: p.page ? 'URL' : 'TEXT', storeDomain: p.page?.domain, productText: item.productName, outcome: 'RESULT', hsCode: classification.hsCode, category: result.categoryIds.join(','), confidence: classification.confidence, status: result.status, reviewReasons: result.reviewReasons, cached });
    await save({
      checkState: 'DONE', stale: false,
      check: {
        destination, hsCode: classification.hsCode, description: classification.description, confidence: classification.confidence,
        classifierCategory: classification.category, alternatives: classification.alternatives, result, checkedAt: deps.clock.now().toISOString(),
      },
    });
  } catch (err) {
    if (!(err instanceof ClassifierUnavailableError)) throw err;
    await logSearch(deps, { channel: 'SHOPPING_LIST', destination, source: 'TEXT', productText: item.productName, outcome: 'UNAVAILABLE' });
    await save({ checkState: 'UNAVAILABLE' });
  }
}

/** Runs one background job (SQS worker in AWS, in-process locally). */
export async function processShipCheckJob(deps: Deps, job: ShipCheckJob) {
  if (job.type === 'CHECK_LIST_ITEM') await processListItemCheck(deps, job.itemId);
}

/**
 * After a rule, category, destination or EU change: marks affected list items stale and queues a
 * re-check. An item is affected when its result used a changed rule, includes a changed category,
 * is for a changed destination, or (category edits) was matched by HS prefix.
 */
export async function markStale(deps: Deps, changed: { ruleIds?: string[]; categories?: string[]; destinations?: string[]; prefixMatched?: boolean; all?: boolean }) {
  const ruleIds = new Set(changed.ruleIds ?? []);
  const categories = new Set(changed.categories ?? []);
  const destinations = new Set(changed.destinations ?? []);
  const items = (await deps.repos.shoppingList.everything()).filter((i) => {
    const r = i.check?.result;
    if (changed.all) return true;
    if (!r) return false;
    return r.ruleRefs.some((ref) => ruleIds.has(ref.id))
      || r.categoryIds.some((c) => categories.has(c))
      || destinations.has(r.destination)
      || (!!changed.prefixMatched && (r.categoryBasis === 'HS_PREFIX' || r.categoryBasis === 'NONE'));
  });
  const now = deps.clock.now().toISOString();
  const saved: ShoppingListItem[] = [];
  for (const i of items) {
    try {
      saved.push(await deps.repos.shoppingList.save({ ...i, stale: true, checkState: 'PENDING' }, now));
    } catch (err) {
      if ((err as Error).name !== 'VersionConflictError') throw err;
    }
  }
  await deps.jobs.send(jobsFor(saved));
  return { stale: saved.length };
}

/**
 * Sends list items to the team as a shopping request (the existing flow). ❌ items need the
 * customer's confirmation; nothing is removed silently. ❓ items appear in the staff review queue.
 */
export async function requestListItems(deps: Deps, userId: string, input: unknown, actor: Actor) {
  const data = parse(z.object({ itemIds: z.array(z.string().max(64)).min(1).max(20), acknowledgeNotShippable: z.boolean().optional(), customerNotes: text(2000).optional() }), input);
  const items = await Promise.all([...new Set(data.itemIds)].map((id) => deps.repos.shoppingList.getOwned(id, userId, 'Item')));
  if (items.some((i) => i.requestedIn)) throw badRequest('Some items were already requested');
  const flagged = items.filter((i) => isNotShippable(i.check?.result.status));
  if (flagged.length && !data.acknowledgeNotShippable) {
    throw new AppError(409, 'SHIP_CHECK_CONFIRM', 'Our checker says some items cannot be shipped to your country. Please confirm you still want to send the request.',
      flagged.map((i) => ({ path: i.id, message: i.productName, status: i.check!.result.status })));
  }
  const request = await createShoppingRequest(deps, userId, {
    customerNotes: data.customerNotes,
    acknowledgeShipCheck: true,
    items: items.map((i) => ({
      productName: i.productName, productUrl: i.productUrl, quantity: i.quantity, notes: i.notes, referenceImageKeys: [],
      ...(i.check ? { shipCheck: { hsCode: i.check.hsCode, category: i.check.classifierCategory ?? 'other', categoryOverride: i.categoryOverride, confidence: i.check.confidence } } : {}),
    })),
  }, actor);
  const now = deps.clock.now().toISOString();
  for (const i of items) await deps.repos.shoppingList.save({ ...i, requestedIn: { requestId: request.id, requestNumber: request.requestNumber, at: now } }, now);
  return { request };
}

// ---------------------------------------------------------------------------------------------
// Admin: flagged items and the review queue
// ---------------------------------------------------------------------------------------------

export async function listFlaggedItems(deps: Deps, q: { status?: string; destination?: string; queue?: boolean }) {
  const status = q.status && (SHIP_STATUSES as readonly string[]).includes(q.status) ? (q.status as ShipStatus) : undefined;
  const items = (await deps.repos.shoppingList.everything()).filter((i) => {
    const s = i.check?.result.status;
    if (q.queue) return !!i.requestedIn && !i.staffReview && (s === 'needs_review' || i.checkState !== 'DONE');
    if (status ? s !== status : s === 'allowed' || !s) return false;
    return !q.destination || i.check?.result.destination === q.destination;
  });
  const users = new Map(await Promise.all([...new Set(items.map((i) => i.userId))].map(async (id) => [id, await deps.repos.users.get(id)] as const)));
  return items
    .sort((a, b) => (b.requestedIn?.at ?? b.updatedAt).localeCompare(a.requestedIn?.at ?? a.updatedAt))
    .map((i) => ({ ...i, customer: users.get(i.userId) ? { userId: i.userId, fullName: users.get(i.userId)!.fullName, email: users.get(i.userId)!.email } : undefined }));
}

export async function reviewListItem(deps: Deps, id: string, input: unknown, actor: AdminActor) {
  const data = parse(z.object({ result: z.enum(SHIP_STATUSES), note: text(500).optional() }), input);
  const item = await deps.repos.shoppingList.getOrThrow(id, 'Item');
  const saved = await deps.repos.shoppingList.save({ ...item, staffReview: { result: data.result, note: data.note, by: actor.email ?? actor.id, at: deps.clock.now().toISOString() } });
  await audit(deps, actor, 'shopping_list_item.reviewed', { type: 'SHOPPING_LIST_ITEM', id, userId: item.userId }, item, saved);
  return saved;
}
