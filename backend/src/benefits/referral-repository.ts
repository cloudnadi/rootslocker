import type { Referral } from '@rootslocker/shared';
import { stripKeys } from '../data/repository';
import type { Store, StoreItem, WriteOp } from '../data/store';

/**
 * Storage for referrals, owned by the benefits module.
 *
 *   PK = REFERRAL#<userId>  SK = PROFILE    the customer's own code
 *   PK = REFCODE#<CODE>     SK = LOOKUP     finds the customer by code; keeps codes unique
 *   PK = REFERRAL#<userId>  SK = REFERRED   who referred this customer (at most one; optimistic version)
 *                                           GSI1PK = REFERRER#<referrerId> (a referrer's referrals),
 *                                           GSI3PK = REFERRALS / <createdAt>#<userId> (all, for staff)
 */
export interface ReferralProfile {
  userId: string;
  code: string;
  createdAt: string;
}

export class ReferralRepository {
  constructor(private readonly store: Store) {}

  async profile(userId: string): Promise<ReferralProfile | undefined> {
    const item = await this.store.get(`REFERRAL#${userId}`, 'PROFILE');
    return item ? stripKeys<ReferralProfile>(item) : undefined;
  }

  /** Saves a customer's code and its lookup together. Fails (VersionConflictError) if the code is taken. */
  createProfile(p: ReferralProfile) {
    return this.store.transactWrite([
      { type: 'put', item: { ...(p as unknown as Record<string, unknown>), PK: `REFERRAL#${p.userId}`, SK: 'PROFILE', _type: 'REFERRAL_PROFILE' }, mustNotExist: true },
      { type: 'put', item: { PK: `REFCODE#${p.code}`, SK: 'LOOKUP', userId: p.userId, _type: 'REFERRAL_CODE' }, mustNotExist: true },
    ]);
  }

  async userForCode(code: string): Promise<string | undefined> {
    const item = await this.store.get(`REFCODE#${code}`, 'LOOKUP');
    return item ? String(item.userId) : undefined;
  }

  async referralOf(referredId: string): Promise<Referral | undefined> {
    const item = await this.store.get(`REFERRAL#${referredId}`, 'REFERRED');
    return item ? stripKeys<Referral>(item) : undefined;
  }

  private item(r: Referral): StoreItem {
    return {
      ...(r as unknown as Record<string, unknown>),
      PK: `REFERRAL#${r.referredId}`,
      SK: 'REFERRED',
      GSI1PK: `REFERRER#${r.referrerId}`,
      GSI1SK: r.createdAt,
      GSI3PK: 'REFERRALS',
      GSI3SK: `${r.createdAt}#${r.referredId}`,
      _type: 'REFERRAL',
    };
  }

  /** A new referral: written once per referred customer. */
  createOp(r: Referral): WriteOp {
    return { type: 'put', item: this.item({ ...r, version: 1 }), mustNotExist: true };
  }

  /** Records a new referral. Fails (VersionConflictError) if the customer was already referred. */
  create(r: Referral) {
    return this.store.transactWrite([this.createOp(r)]);
  }

  saveOp(r: Referral, now: string): { referral: Referral; op: WriteOp } {
    const next = { ...r, updatedAt: now, version: r.version + 1 };
    return { referral: next, op: { type: 'put', item: this.item(next), expectedVersion: r.version } };
  }

  async save(r: Referral, now: string) {
    const { referral, op } = this.saveOp(r, now);
    await this.store.transactWrite([op]);
    return referral;
  }

  async byReferrer(referrerId: string): Promise<Referral[]> {
    return this.all({ index: 'GSI1', pk: `REFERRER#${referrerId}` });
  }

  /** Every referral, newest first. */
  async list(): Promise<Referral[]> {
    return (await this.all({ index: 'GSI3', pk: 'REFERRALS' })).reverse();
  }

  private async all(q: { index: 'GSI1' | 'GSI3'; pk: string }): Promise<Referral[]> {
    const out: Referral[] = [];
    let cursor: string | undefined;
    do {
      const res = await this.store.query({ ...q, limit: 500, cursor });
      out.push(...res.items.map((i) => stripKeys<Referral>(i)));
      cursor = res.cursor;
    } while (cursor);
    return out;
  }
}
