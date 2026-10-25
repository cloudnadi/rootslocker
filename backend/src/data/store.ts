/**
 * Storage abstraction over the DynamoDB single table. Repositories are written once
 * against this interface; `DynamoStore` is used in AWS and `MemoryStore` for local
 * development and tests.
 */
export type IndexName = 'GSI1' | 'GSI2' | 'GSI3';

export interface StoreItem {
  PK: string;
  SK: string;
  GSI1PK?: string;
  GSI1SK?: string;
  GSI2PK?: string;
  GSI2SK?: string;
  GSI3PK?: string;
  GSI3SK?: string;
  [key: string]: unknown;
}

export interface QueryParams {
  index?: IndexName;
  pk: string;
  skPrefix?: string;
  /** Inclusive range on the sort key. */
  skBetween?: [string, string];
  limit?: number;
  cursor?: string;
  descending?: boolean;
}

export interface PutCondition {
  /** Fail if an item with the same PK/SK already exists. */
  mustNotExist?: boolean;
  /** Optimistic locking: fail unless the stored `version` equals this value. */
  expectedVersion?: number;
}

export type WriteOp =
  | ({ type: 'put'; item: StoreItem } & PutCondition)
  | { type: 'delete'; pk: string; sk: string };

export interface QueryResult {
  items: StoreItem[];
  cursor?: string;
}

export interface Store {
  get(pk: string, sk: string): Promise<StoreItem | undefined>;
  put(item: StoreItem, condition?: PutCondition): Promise<void>;
  delete(pk: string, sk: string): Promise<void>;
  query(params: QueryParams): Promise<QueryResult>;
  count(params: Omit<QueryParams, 'limit' | 'cursor'>): Promise<number>;
  /**
   * Atomically increments a numeric attribute and returns the new value. `expiresAt` (epoch
   * seconds) is set when the item is created, so DynamoDB TTL removes short-lived counters.
   */
  increment(pk: string, sk: string, attribute: string, by?: number, expiresAt?: number): Promise<number>;
  transactWrite(ops: WriteOp[]): Promise<void>;
}

export class VersionConflictError extends Error {
  constructor() {
    super('Conditional write failed');
    this.name = 'VersionConflictError';
  }
}

export const indexKeys = (index?: IndexName) =>
  index ? ([`${index}PK`, `${index}SK`] as const) : (['PK', 'SK'] as const);
