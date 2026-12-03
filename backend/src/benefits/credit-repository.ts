import type { CreditLot, RewardAccount, RewardLedgerEntry } from '@rootslocker/shared';
import { stripKeys } from '../data/repository';
import type { Store, StoreItem, WriteOp } from '../data/store';

/**
 * Storage for RootsLocker Credit, owned by the benefits module. Nothing outside backend/src/benefits reads or writes it.
 *
 *   PK = REWARDS#<userId>  SK = ACCOUNT                   cached totals (optimistic version)
 *   PK = REWARDS#<userId>  SK = LOT#<lotId>               one grant of credit, with what is left (optimistic version)
 *   PK = REWARDS#<userId>  SK = LEDGER#<createdAt>#<id>   immutable movements, newest last
 *
 * An AVAILABLE lot with credit left is also on GSI3 (GSI3PK = CREDITEXPIRY, GSI3SK = <expiresAt>#<userId>#<lotId>):
 * the expiry job and the outstanding-credit report read it in expiry order. Ledger entries are on GSI3 too
 * (CREDITLEDGER / <createdAt>) for the monthly reports, and accounts (REWARDACCOUNTS / <userId>) for the nightly check.
 */
export const EMPTY_ACCOUNT = (userId: string, now: string): RewardAccount => ({
  userId, availableInr: 0, pendingInr: 0, reservedInr: 0, lifetimeEarnedInr: 0, createdAt: now, updatedAt: now, version: 0,
});

const pk = (userId: string) => `REWARDS#${userId}`;

export class CreditRepository {
  constructor(private readonly store: Store) {}

  async account(userId: string, now: string): Promise<RewardAccount> {
    const item = await this.store.get(pk(userId), 'ACCOUNT');
    return item ? stripKeys<RewardAccount>(item) : EMPTY_ACCOUNT(userId, now);
  }

  /** Saves the account: a new one must not exist yet, an existing one must still have the version that was read. */
  accountOp(a: RewardAccount, now: string): { account: RewardAccount; op: WriteOp } {
    const next = { ...a, updatedAt: now, version: a.version + 1 };
    const item: StoreItem = { ...(next as unknown as Record<string, unknown>), PK: pk(a.userId), SK: 'ACCOUNT', GSI3PK: 'REWARDACCOUNTS', GSI3SK: a.userId, _type: 'REWARD_ACCOUNT' };
    return { account: next, op: a.version === 0 ? { type: 'put', item, mustNotExist: true } : { type: 'put', item, expectedVersion: a.version } };
  }

  async lots(userId: string): Promise<CreditLot[]> {
    const out: CreditLot[] = [];
    let cursor: string | undefined;
    do {
      const res = await this.store.query({ pk: pk(userId), skPrefix: 'LOT#', limit: 500, cursor });
      out.push(...res.items.map((i) => stripKeys<CreditLot>(i)));
      cursor = res.cursor;
    } while (cursor);
    return out;
  }

  async lot(userId: string, lotId: string): Promise<CreditLot | undefined> {
    const item = await this.store.get(pk(userId), `LOT#${lotId}`);
    return item ? stripKeys<CreditLot>(item) : undefined;
  }

  private lotItem(l: CreditLot): StoreItem {
    const onExpiryIndex = l.status === 'AVAILABLE' && l.remainingInr > 0 && l.expiresAt;
    return {
      ...(l as unknown as Record<string, unknown>),
      PK: pk(l.userId),
      SK: `LOT#${l.lotId}`,
      _type: 'CREDIT_LOT',
      ...(onExpiryIndex ? { GSI3PK: 'CREDITEXPIRY', GSI3SK: `${l.expiresAt}#${l.userId}#${l.lotId}` } : {}),
    };
  }

  /** A new lot. Its id is unique per source (an order's earning is `earn-<orderId>`), so it is written once. */
  newLotOp(l: CreditLot): WriteOp {
    return { type: 'put', item: this.lotItem({ ...l, version: 1 }), mustNotExist: true };
  }

  lotOp(l: CreditLot): { lot: CreditLot; op: WriteOp } {
    const next = { ...l, version: l.version + 1 };
    return { lot: next, op: { type: 'put', item: this.lotItem(next), expectedVersion: l.version } };
  }

  ledgerOp(e: RewardLedgerEntry): WriteOp {
    return {
      type: 'put',
      item: { ...(e as unknown as Record<string, unknown>), PK: pk(e.userId), SK: `LEDGER#${e.createdAt}#${e.id}`, GSI3PK: 'CREDITLEDGER', GSI3SK: `${e.createdAt}#${e.id}`, _type: 'REWARD_LEDGER' },
      mustNotExist: true,
    };
  }

  /** A customer's ledger, newest first. */
  async ledger(userId: string, limit = 200, cursor?: string) {
    const res = await this.store.query({ pk: pk(userId), skPrefix: 'LEDGER#', limit, cursor, descending: true });
    return { items: res.items.map((i) => stripKeys<RewardLedgerEntry>(i)), nextCursor: res.cursor };
  }

  /** Every ledger entry between two instants (inclusive), oldest first: for reports. */
  async ledgerBetween(from: string, to: string): Promise<RewardLedgerEntry[]> {
    const out: RewardLedgerEntry[] = [];
    let cursor: string | undefined;
    do {
      const res = await this.store.query({ index: 'GSI3', pk: 'CREDITLEDGER', skBetween: [from, `${to}~`], limit: 500, cursor });
      out.push(...res.items.map((i) => stripKeys<RewardLedgerEntry>(i)));
      cursor = res.cursor;
    } while (cursor);
    return out;
  }

  /** AVAILABLE lots with credit left, soonest expiry first, expiring up to `until` (all of them when omitted). */
  async expiringLots(until?: string): Promise<CreditLot[]> {
    const out: CreditLot[] = [];
    let cursor: string | undefined;
    do {
      const res = await this.store.query({ index: 'GSI3', pk: 'CREDITEXPIRY', ...(until ? { skBetween: ['', `${until}~`] as [string, string] } : {}), limit: 500, cursor });
      out.push(...res.items.map((i) => stripKeys<CreditLot>(i)));
      cursor = res.cursor;
    } while (cursor);
    return out;
  }

  /** Every customer with a rewards account (for the nightly balance check). */
  async allAccounts(): Promise<RewardAccount[]> {
    const out: RewardAccount[] = [];
    let cursor: string | undefined;
    do {
      const res = await this.store.query({ index: 'GSI3', pk: 'REWARDACCOUNTS', limit: 500, cursor });
      out.push(...res.items.map((i) => stripKeys<RewardAccount>(i)));
      cursor = res.cursor;
    } while (cursor);
    return out;
  }

  transact(ops: WriteOp[]) {
    return this.store.transactWrite(ops);
  }
}
