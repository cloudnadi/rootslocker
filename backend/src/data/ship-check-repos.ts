import type { HsClassification, ShipCheckLogEntry, ShipRule } from '@rootslocker/shared';
import { EntityRepository, stripKeys } from './repository';
import type { Store } from './store';

const DAY_S = 86_400;
const epoch = (d: Date) => Math.floor(d.getTime() / 1000);

export class ShipRuleRepository extends EntityRepository<ShipRule> {
  constructor(store: Store) {
    super(store, { type: 'SHIP_RULE', prefix: 'SHIPRULE', status: (r) => r.ruleType });
  }

  /** Every rule. Read on each check — no cache — so admin edits apply immediately. */
  async all(): Promise<ShipRule[]> {
    const out: ShipRule[] = [];
    let cursor: string | undefined;
    do {
      const page = await this.listAll({ limit: 500, cursor });
      out.push(...page.items);
      cursor = page.nextCursor;
    } while (cursor);
    return out;
  }
}

/** Anonymous search log, kept for a year (DynamoDB TTL). */
export class ShipCheckLogRepository {
  constructor(private readonly store: Store) {}

  async add(e: ShipCheckLogEntry) {
    await this.store.put({
      ...(e as unknown as Record<string, unknown>),
      PK: `SHIPCHECKLOG#${e.id}`,
      SK: 'META',
      _type: 'SHIPCHECK_LOG',
      GSI3PK: 'TYPE#SHIPCHECK_LOG',
      GSI3SK: `${e.at}#${e.id}`,
      expiresAt: epoch(new Date(e.at)) + 365 * DAY_S,
    });
  }

  /** Newest first, from `from` (ISO) onwards, up to `max` entries. */
  async since(from: string, max = 5000): Promise<ShipCheckLogEntry[]> {
    const out: ShipCheckLogEntry[] = [];
    let cursor: string | undefined;
    do {
      const res = await this.store.query({ index: 'GSI3', pk: 'TYPE#SHIPCHECK_LOG', skBetween: [from, '9999'], descending: true, limit: 500, cursor });
      out.push(...res.items.map((i) => { const { expiresAt: _e, ...rest } = stripKeys<ShipCheckLogEntry & { expiresAt?: number }>(i); return rest; }));
      cursor = res.cursor;
    } while (cursor && out.length < max);
    return out.slice(0, max);
  }
}

export interface CachedClassification {
  classification: HsClassification;
  classifier: string;
}

/** Classifications by normalised product text, so repeat searches cost nothing. */
export class HsClassificationCache {
  constructor(private readonly store: Store) {}

  async get(key: string, now: Date): Promise<CachedClassification | undefined> {
    const item = await this.store.get(`HSCACHE#${key}`, 'CLASSIFICATION');
    if (!item || Number(item.expiresAt) <= epoch(now)) return undefined;
    return { classification: item.classification as HsClassification, classifier: String(item.classifier) };
  }

  async put(key: string, value: CachedClassification, now: Date, days = 30) {
    await this.store.put({ PK: `HSCACHE#${key}`, SK: 'CLASSIFICATION', _type: 'HS_CACHE', ...value, expiresAt: epoch(now) + days * DAY_S });
  }
}

/** Short-lived counters for rate limits and the daily classification cap. */
export class ShipCheckCounters {
  constructor(private readonly store: Store) {}

  /** Increments and returns the count for this key in the current window. */
  hit(key: string, windowSeconds: number, now: Date) {
    const window = Math.floor(epoch(now) / windowSeconds);
    return this.store.increment(`SHIPCHECK#${key}#${window}`, 'COUNTER', 'value', 1, (window + 1) * windowSeconds + DAY_S);
  }

  async peek(key: string, windowSeconds: number, now: Date) {
    const window = Math.floor(epoch(now) / windowSeconds);
    const item = await this.store.get(`SHIPCHECK#${key}#${window}`, 'COUNTER');
    return Number(item?.value ?? 0);
  }
}
