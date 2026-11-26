import type { Offer } from '@rootslocker/shared';
import { conflict } from '../lib/errors';
import { EntityRepository, stripKeys } from '../data/repository';
import type { Store, WriteOp } from '../data/store';

/**
 * Storage owned by the benefits module. Nothing outside backend/src/benefits reads or writes these items.
 *
 *   PK = OFFER#<id>        SK = META                   the offer, with its usage counters (optimistic version)
 *   PK = OFFER#<id>        SK = CLAIM#<userId>#<slot>  one per use by a customer, so per-customer limits hold under races
 *   PK = OFFERCODE#<CODE>  SK = LOOKUP                 finds an offer by code and keeps codes unique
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
