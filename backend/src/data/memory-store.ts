import { badRequest } from '../lib/errors';
import {
  indexKeys,
  VersionConflictError,
  type PutCondition,
  type QueryParams,
  type QueryResult,
  type Store,
  type StoreItem,
  type WriteOp,
} from './store';

/**
 * In-memory Store used for LOCAL DEVELOPMENT and TESTS ONLY.
 * Mirrors DynamoDB semantics that the application relies on (conditions, sort order,
 * begins_with/between, pagination). Data is lost when the process exits.
 */
export class MemoryStore implements Store {
  private items = new Map<string, StoreItem>();
  private key = (pk: string, sk: string) => `${pk}\u0000${sk}`;
  private clone = <T>(v: T): T => structuredClone(v);

  async get(pk: string, sk: string) {
    const item = this.items.get(this.key(pk, sk));
    return item ? this.clone(item) : undefined;
  }

  private check(item: StoreItem, cond?: PutCondition) {
    const existing = this.items.get(this.key(item.PK, item.SK));
    if (cond?.mustNotExist && existing) throw new VersionConflictError();
    if (cond?.expectedVersion !== undefined && (existing?.version ?? 0) !== cond.expectedVersion) {
      throw new VersionConflictError();
    }
  }

  async put(item: StoreItem, cond?: PutCondition) {
    this.check(item, cond);
    this.items.set(this.key(item.PK, item.SK), this.clone(item));
  }

  async delete(pk: string, sk: string) {
    this.items.delete(this.key(pk, sk));
  }

  private filter(params: Omit<QueryParams, 'limit' | 'cursor'>) {
    const [pkAttr, skAttr] = indexKeys(params.index);
    const rows = [...this.items.values()].filter((i) => {
      if (i[pkAttr] !== params.pk) return false;
      const sk = i[skAttr];
      if (typeof sk !== 'string') return false;
      if (params.skPrefix && !sk.startsWith(params.skPrefix)) return false;
      if (params.skBetween && (sk < params.skBetween[0] || sk > params.skBetween[1])) return false;
      return true;
    });
    rows.sort((a, b) => {
      const x = String(a[skAttr]);
      const y = String(b[skAttr]);
      const c = x < y ? -1 : x > y ? 1 : a.PK < b.PK ? -1 : a.PK > b.PK ? 1 : 0;
      return params.descending ? -c : c;
    });
    return rows;
  }

  async query(params: QueryParams): Promise<QueryResult> {
    const rows = this.filter(params);
    let offset = 0;
    if (params.cursor) {
      offset = Number(Buffer.from(params.cursor, 'base64url').toString('utf8'));
      if (!Number.isInteger(offset) || offset < 0) throw badRequest('Invalid cursor');
    }
    const limit = params.limit ?? 1000;
    const page = rows.slice(offset, offset + limit);
    const next = offset + limit < rows.length ? Buffer.from(String(offset + limit)).toString('base64url') : undefined;
    return { items: page.map(this.clone), cursor: next };
  }

  async count(params: Omit<QueryParams, 'limit' | 'cursor'>) {
    return this.filter(params).length;
  }

  async increment(pk: string, sk: string, attribute: string, by = 1, expiresAt?: number) {
    const existing = this.items.get(this.key(pk, sk)) ?? { PK: pk, SK: sk, ...(expiresAt === undefined ? {} : { expiresAt }) };
    const value = Number(existing[attribute] ?? 0) + by;
    this.items.set(this.key(pk, sk), { ...existing, [attribute]: value });
    return value;
  }

  async transactWrite(ops: WriteOp[]) {
    for (const op of ops) if (op.type === 'put') this.check(op.item, op);
    for (const op of ops) {
      if (op.type === 'put') this.items.set(this.key(op.item.PK, op.item.SK), this.clone(op.item));
      else this.items.delete(this.key(op.pk, op.sk));
    }
  }

  /** Test helper. */
  size() {
    return this.items.size;
  }
}
