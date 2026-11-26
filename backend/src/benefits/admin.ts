import { z } from 'zod';
import {
  DEFAULT_OFFER_LINE_CODES,
  EMPTY_OFFER_USAGE,
  OFFER_CODE_PATTERN,
  OFFER_LINE_CODES,
  OFFER_ORDER_TYPES,
  OFFER_STATUSES,
  normalizeOfferCode,
  type Offer,
} from '@rootslocker/shared';
import { badRequest } from '../lib/errors';
import { newId } from '../lib/ids';
import { countryCode, parse, requiredText, text } from '../lib/validation';
import { audit } from '../services/audit';
import type { AdminActor, Deps } from '../services/context';

const paise = z.number().int().positive().max(1e10);

/**
 * A date from the admin form. A plain date (YYYY-MM-DD) is a day in India: an offer starts at 00:00 IST on its start
 * date and ends at 23:59:59 IST on its end date. A full timestamp is kept as given.
 */
const offerDate = (edge: 'start' | 'end') =>
  z
    .string()
    .trim()
    .refine((v) => /^\d{4}-\d{2}-\d{2}$/.test(v) || !Number.isNaN(Date.parse(v)), 'Expected a date')
    .transform((v) => (/^\d{4}-\d{2}-\d{2}$/.test(v) ? new Date(`${v}T${edge === 'start' ? '00:00:00.000' : '23:59:59.999'}+05:30`) : new Date(v)).toISOString());

const optional = <T extends z.ZodTypeAny>(schema: T) => z.preprocess((v) => (v === '' || v === null ? undefined : v), schema.optional());

export const offerInput = z.object({
  name: requiredText(80),
  description: optional(text(200)),
  code: optional(z.string().transform(normalizeOfferCode).pipe(z.string().regex(OFFER_CODE_PATTERN, 'A code has 4 to 20 letters, digits or hyphens'))),
  automatic: z.boolean().default(false),
  status: z.enum(OFFER_STATUSES).default('ACTIVE'),
  benefit: z.discriminatedUnion('type', [
    z.object({ type: z.literal('PERCENT'), percent: z.number().int().min(1).max(100), maxDiscountInr: optional(paise) }),
    z.object({ type: z.literal('FIXED'), amountInr: paise }),
  ]),
  eligibleLineCodes: z.array(z.enum(OFFER_LINE_CODES)).min(1, 'Choose at least one charge').default([...DEFAULT_OFFER_LINE_CODES]),
  orderTypes: z.array(z.enum(OFFER_ORDER_TYPES)).default([]),
  destinations: z.array(countryCode).max(60).default([]),
  minOrderInr: optional(paise),
  startsAt: optional(offerDate('start')),
  endsAt: optional(offerDate('end')),
  totalLimit: optional(z.number().int().min(1).max(1_000_000)),
  perCustomerLimit: z.number().int().min(1).max(1000).default(1),
  firstOrderOnly: z.boolean().default(false),
  budgetInr: optional(paise),
  owner: optional(text(80)),
});

export const offerUpdateInput = offerInput.extend({ expectedVersion: z.number().int().min(1) });

type OfferFields = z.infer<typeof offerInput>;

function checkRules(o: OfferFields) {
  if (!o.code && !o.automatic) throw badRequest('Give the offer a code, or make it apply automatically.');
  if (o.startsAt && o.endsAt && o.endsAt <= o.startsAt) throw badRequest('The end date must be after the start date.');
}

/** Fields an admin sets; usage counters and history are never taken from the form. */
const editable = (o: OfferFields) => ({
  name: o.name,
  description: o.description,
  code: o.code,
  automatic: o.automatic,
  status: o.status,
  benefit: o.benefit,
  eligibleLineCodes: [...new Set(o.eligibleLineCodes)],
  orderTypes: [...new Set(o.orderTypes)],
  destinations: [...new Set(o.destinations)],
  minOrderInr: o.minOrderInr,
  startsAt: o.startsAt,
  endsAt: o.endsAt,
  totalLimit: o.totalLimit,
  perCustomerLimit: o.perCustomerLimit,
  firstOrderOnly: o.firstOrderOnly,
  budgetInr: o.budgetInr,
  owner: o.owner,
});

export async function listOffers(deps: Deps) {
  return { items: await deps.repos.offers.listEvery() };
}

export async function getOffer(deps: Deps, id: string) {
  const [offer, auditTrail] = await Promise.all([deps.repos.offers.getOrThrow(id, 'Offer'), deps.repos.audit.forEntity('OFFER', id)]);
  return { offer, auditTrail };
}

export async function createOffer(deps: Deps, input: unknown, actor: AdminActor) {
  const data = parse(offerInput, input);
  checkRules(data);
  const now = deps.clock.now().toISOString();
  const offer: Offer = { id: newId(), ...editable(data), usage: { ...EMPTY_OFFER_USAGE }, createdBy: actor.id, createdAt: now, updatedAt: now, version: 1 };
  await deps.repos.offers.createWithCode(offer);
  await audit(deps, actor, 'offer.created', { type: 'OFFER', id: offer.id }, undefined, editable(data));
  return offer;
}

export async function updateOffer(deps: Deps, id: string, input: unknown, actor: AdminActor) {
  const { expectedVersion, ...data } = parse(offerUpdateInput, input);
  checkRules(data);
  const prev = await deps.repos.offers.getOrThrow(id, 'Offer');
  if (prev.version !== expectedVersion) throw badRequest('This offer was changed by someone else. Reload it and try again.');
  const saved = await deps.repos.offers.saveWithCode(prev, { ...prev, ...editable(data) }, deps.clock.now().toISOString());
  await audit(deps, actor, 'offer.updated', { type: 'OFFER', id }, prev, saved);
  return saved;
}
