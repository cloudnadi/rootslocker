import type { Offer, PersonalOfferCode } from '@rootslocker/shared';
import { conflict } from '../lib/errors';
import { EntityRepository, stripKeys } from '../data/repository';
import type { Store, StoreItem, WriteOp } from '../data/store';

/** A personal code from its LOOKUP item (without the storage keys or the `kind` marker). */
function asPersonalCode(item: StoreItem): PersonalOfferCode {
  const { kind: _kind, ...code } = stripKeys<PersonalOfferCode & { kind?: string }>(item);
  return code;
}

/**
 * Storage owned by the benefits module. Nothing outside backend/src/benefits reads or writes these items.
 *
 *   PK = OFFER#<id>        SK = META                   the offer, with its usage counters (optimistic version)
 *   PK = OFFER#<id>        SK = CLAIM#<userId>#<slot>  one per use by a customer, so per-customer limits hold under races
 *   PK = OFFERCODE#<CODE>  SK = LOOKUP                 finds an offer by code and keeps codes unique
 *
 * A single-use personal code is a LOOKUP item too (kind PERSONAL), with its own status and version, so reserving it
 * is a conditional write in the checkout transaction. GSI3PK = OFFERCODES#<offerId> lists an offer's personal codes.
 */
export interface OfferClaim {
  offerId: string;
  userId: string;
  slot: number;
  orderId: string;
  status: 'RESERVED' | 'REDEEMED';
  at: string;
}

export class OfferRepository extends EntityRepository<Offer> {
  constructor(store: Store) {
    super(store, { type: 'OFFER', prefix: 'OFFER', status: (o) => o.status });
  }

  private codeKey = (code: string) => ({ PK: `OFFERCODE#${code}`, SK: 'LOOKUP' });

  private codeLookupOp(code: string, offerId: string): WriteOp {
    return { type: 'put', item: { ...this.codeKey(code), offerId, _type: 'OFFER_CODE_LOOKUP' }, mustNotExist: true };
  }

  async findByCode(code: string): Promise<Offer | undefined> {
    const lookup = await this.store.get(this.codeKey(code).PK, 'LOOKUP');
    return lookup ? this.get(String(lookup.offerId)) : undefined;
  }

  /** The offer a code belongs to and, for a personal code, the code's own record. */
  async lookupCode(code: string): Promise<{ offer: Offer; personal?: PersonalOfferCode } | undefined> {
    const lookup = await this.store.get(this.codeKey(code).PK, 'LOOKUP');
    if (!lookup) return undefined;
    const offer = await this.get(String(lookup.offerId));
    if (!offer) return undefined;
    return lookup.kind === 'PERSONAL' ? { offer, personal: asPersonalCode(lookup) } : { offer };
  }

  async getPersonalCode(code: string): Promise<PersonalOfferCode | undefined> {
    const item = await this.store.get(this.codeKey(code).PK, 'LOOKUP');
    return item && item.kind === 'PERSONAL' ? asPersonalCode(item) : undefined;
  }

  private personalItem(c: PersonalOfferCode): StoreItem {
    return { ...(c as unknown as Record<string, unknown>), ...this.codeKey(c.code), kind: 'PERSONAL', GSI3PK: `OFFERCODES#${c.offerId}`, GSI3SK: `${c.createdAt}#${c.code}`, _type: 'OFFER_PERSONAL_CODE' };
  }

  /** Saves a new personal code. Fails (VersionConflictError) if the code already exists as any code. */
  createPersonalCode(c: PersonalOfferCode) {
    return this.store.put(this.personalItem(c), { mustNotExist: true });
  }

  /** A conditional write for a checkout or settle transaction: fails if the code changed since it was read. */
  personalCodeSaveOp(c: PersonalOfferCode): { code: PersonalOfferCode; op: WriteOp } {
    const next = { ...c, version: c.version + 1 };
    return { code: next, op: { type: 'put', item: this.personalItem(next), expectedVersion: c.version } };
  }

  /** Every personal code of an offer, oldest first. */
  async listPersonalCodes(offerId: string): Promise<PersonalOfferCode[]> {
    const out: PersonalOfferCode[] = [];
    let cursor: string | undefined;
    do {
      const res = await this.store.query({ index: 'GSI3', pk: `OFFERCODES#${offerId}`, limit: 500, cursor });
      out.push(...res.items.map(asPersonalCode));
      cursor = res.cursor;
    } while (cursor);
    return out;
  }

  /** Creates the offer and reserves its code in one write, so two offers can never share a code. */
  async createWithCode(o: Offer): Promise<Offer> {
    await this.writeOrConflict([this.createOp(o), ...(o.code ? [this.codeLookupOp(o.code, o.id)] : [])]);
    return o;
  }

  /** Saves the offer; when its code changes, the new code is reserved and the old one freed in the same write. */
  async saveWithCode(prev: Offer, next: Offer, now: string): Promise<Offer> {
    const { entity, op } = this.saveOp(next, now);
    const ops: WriteOp[] = [op];
    if (prev.code !== next.code) {
      if (next.code) ops.push(this.codeLookupOp(next.code, next.id));
      if (prev.code) ops.push({ type: 'delete', pk: this.codeKey(prev.code).PK, sk: 'LOOKUP' });
    }
    await this.writeOrConflict(ops);
    return entity;
  }

  /** An all-or-nothing write. A failed condition surfaces as VersionConflictError for the caller to retry. */
  transact(ops: WriteOp[]) {
    return this.store.transactWrite(ops);
  }

  private async writeOrConflict(ops: WriteOp[]) {
    try {
      await this.store.transactWrite(ops);
    } catch (err) {
      if ((err as Error).name === 'VersionConflictError') throw conflict('This code is already used by another offer, or the offer was changed by someone else. Reload and try again.');
      throw err;
    }
  }

  async claimsFor(offerId: string, userId: string): Promise<OfferClaim[]> {
    const res = await this.store.query({ pk: this.pk(offerId), skPrefix: `CLAIM#${userId}#`, limit: 1000 });
    return res.items.map((i) => stripKeys<OfferClaim>(i));
  }

  claimPutOp(c: OfferClaim, opts: { mustNotExist: boolean }): WriteOp {
    return {
      type: 'put',
      item: { ...(c as unknown as Record<string, unknown>), PK: this.pk(c.offerId), SK: `CLAIM#${c.userId}#${c.slot}`, _type: 'OFFER_CLAIM' },
      ...(opts.mustNotExist ? { mustNotExist: true } : {}),
    };
  }

  claimDeleteOp(c: Pick<OfferClaim, 'offerId' | 'userId' | 'slot'>): WriteOp {
    return { type: 'delete', pk: this.pk(c.offerId), sk: `CLAIM#${c.userId}#${c.slot}` };
  }

  /** Every offer, newest first (offers are few: a page of 500 is all of them). */
  async listEvery(): Promise<Offer[]> {
    return (await this.listAll({ limit: 500 })).items;
  }
}
