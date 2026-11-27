import type { BaseEntity, PaginatedResult } from '@rootslocker/shared';
import { notFound } from '../lib/errors';
import type { Store, StoreItem } from './store';

/**
 * Uniform single-table key design (see docs/database.md):
 *
 *   PK  = <PREFIX>#<id>              SK  = META                  → get by id
 *   GSI1PK = OWNER#<userId>          GSI1SK = <TYPE>#<createdAt>#<id>  → customer's records
 *   GSI2PK = <TYPE>#STATUS#<status>  GSI2SK = <createdAt>#<id>       → admin work queues
 *   GSI3PK = TYPE#<TYPE>             GSI3SK = <createdAt>#<id>       → admin lists / date ranges
 */
export interface EntityDefinition<T extends BaseEntity> {
  type: string;
  prefix: string;
  owner?: (e: T) => string | undefined;
  status?: (e: T) => string | undefined;
}

const KEY_ATTRS = ['PK', 'SK', 'GSI1PK', 'GSI1SK', 'GSI2PK', 'GSI2SK', 'GSI3PK', 'GSI3SK', '_type'];

export function stripKeys<T>(item: StoreItem): T {
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(item)) if (!KEY_ATTRS.includes(k)) out[k] = v;
  return out as T;
}

export interface ListOptions {
  limit?: number;
  cursor?: string;
  descending?: boolean;
  /** ISO date range on createdAt (GSI3 / status lists). */
  from?: string;
  to?: string;
}

export class EntityRepository<T extends BaseEntity> {
  constructor(
    protected readonly store: Store,
    protected readonly def: EntityDefinition<T>,
  ) {}

  pk(id: string) {
    return `${this.def.prefix}#${id}`;
  }

  toItem(e: T): StoreItem {
    const { type } = this.def;
    const owner = this.def.owner?.(e);
    const status = this.def.status?.(e);
    const sortable = `${e.createdAt}#${e.id}`;
    return {
      ...(e as unknown as Record<string, unknown>),
      PK: this.pk(e.id),
      SK: 'META',
      _type: type,
      ...(owner ? { GSI1PK: `OWNER#${owner}`, GSI1SK: `${type}#${sortable}` } : {}),
      ...(status ? { GSI2PK: `${type}#STATUS#${status}`, GSI2SK: sortable } : {}),
      GSI3PK: `TYPE#${type}`,
      GSI3SK: sortable,
    };
  }

  async get(id: string): Promise<T | undefined> {
    const item = await this.store.get(this.pk(id), 'META');
    return item ? stripKeys<T>(item) : undefined;
  }

  async getOrThrow(id: string, what = this.def.type): Promise<T> {
    const e = await this.get(id);
    if (!e) throw notFound(what);
    return e;
  }

  /** Customer-scoped fetch: returns 404 (not 403) when the record belongs to someone else. */
  async getOwned(id: string, userId: string, what = this.def.type): Promise<T> {
    const e = await this.get(id);
    if (!e || this.def.owner?.(e) !== userId) throw notFound(what);
    return e;
  }

  async delete(id: string) {
    await this.store.delete(this.pk(id), 'META');
  }

  async create(e: T): Promise<T> {
    await this.store.put(this.toItem(e), { mustNotExist: true });
    return e;
  }

  /** Optimistic-locked save. Returns the persisted entity with bumped version. */
  async save(e: T, now = new Date().toISOString()): Promise<T> {
    const next = { ...e, version: e.version + 1, updatedAt: now };
    await this.store.put(this.toItem(next), { expectedVersion: e.version });
    return next;
  }

  /** Builds a transactional put op (for multi-entity atomic updates). */
  saveOp(e: T, now = new Date().toISOString()) {
    const next = { ...e, version: e.version + 1, updatedAt: now };
    return { entity: next, op: { type: 'put' as const, item: this.toItem(next), expectedVersion: e.version } };
  }

  createOp(e: T) {
    return { type: 'put' as const, item: this.toItem(e), mustNotExist: true };
  }

  private range(o: ListOptions): [string, string] | undefined {
    if (!o.from && !o.to) return undefined;
    return [o.from ?? '0000', `${o.to ?? '9999'}￿`];
  }

  async listByOwner(userId: string, o: ListOptions = {}): Promise<PaginatedResult<T>> {
    const res = await this.store.query({
      index: 'GSI1',
      pk: `OWNER#${userId}`,
      skPrefix: `${this.def.type}#`,
      limit: o.limit,
      cursor: o.cursor,
      descending: o.descending ?? true,
    });
    return { items: res.items.map((i) => stripKeys<T>(i)), nextCursor: res.cursor };
  }

  async listAllByOwner(userId: string): Promise<T[]> {
    const out: T[] = [];
    let cursor: string | undefined;
    do {
      const page = await this.listByOwner(userId, { limit: 100, cursor });
      out.push(...page.items);
      cursor = page.nextCursor;
    } while (cursor);
    return out;
  }

  async listByStatus(status: string, o: ListOptions = {}): Promise<PaginatedResult<T>> {
    const res = await this.store.query({
      index: 'GSI2',
      pk: `${this.def.type}#STATUS#${status}`,
      skBetween: this.range(o),
      limit: o.limit,
      cursor: o.cursor,
      descending: o.descending ?? true,
    });
    return { items: res.items.map((i) => stripKeys<T>(i)), nextCursor: res.cursor };
  }

  async listAll(o: ListOptions = {}): Promise<PaginatedResult<T>> {
    const res = await this.store.query({
      index: 'GSI3',
      pk: `TYPE#${this.def.type}`,
      skBetween: this.range(o),
      limit: o.limit,
      cursor: o.cursor,
      descending: o.descending ?? true,
    });
    return { items: res.items.map((i) => stripKeys<T>(i)), nextCursor: res.cursor };
  }

  countByStatus(status: string, o: Pick<ListOptions, 'from' | 'to'> = {}) {
    return this.store.count({ index: 'GSI2', pk: `${this.def.type}#STATUS#${status}`, skBetween: this.range(o) });
  }

  countAll(o: Pick<ListOptions, 'from' | 'to'> = {}) {
    return this.store.count({ index: 'GSI3', pk: `TYPE#${this.def.type}`, skBetween: this.range(o) });
  }
}

/**
 * Child records stored under their parent's partition (tracking events, ticket messages,
 * customer notes). PK = <PARENT_PREFIX>#<parentId>, SK = <CHILD>#<timestamp>#<id>.
 */
export class ChildCollection<C extends { id: string }> {
  constructor(
    private readonly store: Store,
    private readonly parentPrefix: string,
    private readonly childType: string,
    private readonly timestampOf: (c: C) => string,
  ) {}

  op(parentId: string, child: C) {
    return {
      type: 'put' as const,
      item: {
        ...(child as unknown as Record<string, unknown>),
        PK: `${this.parentPrefix}#${parentId}`,
        SK: `${this.childType}#${this.timestampOf(child)}#${child.id}`,
        _type: this.childType,
      },
    };
  }

  async add(parentId: string, child: C) {
    const { item } = this.op(parentId, child);
    await this.store.put(item, { mustNotExist: true });
    return child;
  }

  /** Deletes every child of `parentId` (e.g. a ticket's messages before the ticket goes). Returns how many. */
  async deleteAll(parentId: string): Promise<number> {
    let n = 0;
    let cursor: string | undefined;
    do {
      const res = await this.store.query({ pk: `${this.parentPrefix}#${parentId}`, skPrefix: `${this.childType}#`, cursor, limit: 200 });
      for (const i of res.items) { await this.store.delete(String(i.PK), String(i.SK)); n++; }
      cursor = res.cursor;
    } while (cursor);
    return n;
  }

  async list(parentId: string, descending = false): Promise<C[]> {
    const out: C[] = [];
    let cursor: string | undefined;
    do {
      const res = await this.store.query({
        pk: `${this.parentPrefix}#${parentId}`,
        skPrefix: `${this.childType}#`,
        cursor,
        limit: 200,
        descending,
      });
      out.push(...res.items.map((i) => stripKeys<C>(i)));
      cursor = res.cursor;
    } while (cursor);
    return out;
  }
}
