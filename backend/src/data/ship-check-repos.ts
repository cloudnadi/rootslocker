import type { HsClassification, ShipCategory, ShipCheckLogEntry, ShipDestination, ShipNotice, ShipRule, ShipSource, ShoppingListItem } from '@rootslocker/shared';
import { EntityRepository, stripKeys } from './repository';
import type { Store } from './store';

const DAY_S = 86_400;
const epoch = (d: Date) => Math.floor(d.getTime() / 1000);

/** Rules (one per rule type + country + category; the id encodes that key, e.g. "import.JP.spices"). */
export class ShipRuleRepository extends EntityRepository<ShipRule> {
  constructor(store: Store) {
    super(store, { type: 'SHIPCHECK_RULE', prefix: 'SCRULE', status: (r) => r.ruleType });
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

/** Small keyed records (categories, destinations, sources, notices) stored one item each. */
export class ShipCheckCollection<T extends object> {
  constructor(
    private readonly store: Store,
    private readonly type: string,
    private readonly keyOf: (t: T) => string,
  ) {}

  private pk = (key: string) => `SHIPCHECK#${this.type}#${key}`;

  async all(): Promise<T[]> {
    const out: T[] = [];
    let cursor: string | undefined;
    do {
      const res = await this.store.query({ index: 'GSI3', pk: `TYPE#SHIPCHECK_${this.type}`, limit: 500, cursor });
      out.push(...res.items.map((i) => stripKeys<T>(i)));
      cursor = res.cursor;
    } while (cursor);
    return out;
  }

  async get(key: string): Promise<T | undefined> {
    const item = await this.store.get(this.pk(key), 'META');
    return item ? stripKeys<T>(item) : undefined;
  }

  async put(value: T) {
    const key = this.keyOf(value);
    await this.store.put({ ...(value as Record<string, unknown>), PK: this.pk(key), SK: 'META', _type: `SHIPCHECK_${this.type}`, GSI3PK: `TYPE#SHIPCHECK_${this.type}`, GSI3SK: key });
  }

  async delete(key: string) {
    await this.store.delete(this.pk(key), 'META');
  }
}

/** Settings stored with the rules: the EU member states that inherit "EU" rules. */
export class ShipCheckMetaRepository {
  constructor(private readonly store: Store) {}

  async getEuMembers(): Promise<string[] | undefined> {
    const item = await this.store.get('SHIPCHECK#META', 'EU_MEMBERS');
    return item ? (item.members as string[]) : undefined;
  }

  async setEuMembers(members: string[]) {
    await this.store.put({ PK: 'SHIPCHECK#META', SK: 'EU_MEMBERS', _type: 'SHIPCHECK_META', members });
  }
}

/** The customer's shopping list (one record per product). */
export class ShoppingListRepository extends EntityRepository<ShoppingListItem> {
  constructor(store: Store) {
    super(store, { type: 'SHOPPING_LIST_ITEM', prefix: 'SLITEM', owner: (i) => i.userId, status: (i) => i.check?.result.status ?? i.checkState });
  }

  /** Every list item across customers (admin views and stale re-checks). */
  async everything(): Promise<ShoppingListItem[]> {
    const out: ShoppingListItem[] = [];
    let cursor: string | undefined;
    do {
      const page = await this.listAll({ limit: 500, cursor });
      out.push(...page.items);
      cursor = page.nextCursor;
    } while (cursor);
    return out;
  }
}

/** Rules from the first (Japan-only) checker, kept only so they can be backed up and retired. */
export class LegacyShipRuleRepository {
  constructor(private readonly store: Store) {}

  async all(): Promise<Array<Record<string, unknown> & { id: string }>> {
    const out: Array<Record<string, unknown> & { id: string }> = [];
    let cursor: string | undefined;
    do {
      const res = await this.store.query({ index: 'GSI3', pk: 'TYPE#SHIP_RULE', limit: 500, cursor });
      out.push(...res.items.map((i) => stripKeys<Record<string, unknown> & { id: string }>(i)));
      cursor = res.cursor;
    } while (cursor);
    return out;
  }

  async delete(id: string) {
    await this.store.delete(`SHIPRULE#${id}`, 'META');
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
}

/** A pending sign-up's emailed code (BUG-012): only a keyed hash of the email and of the code, gone after 15 minutes. */
export interface SignUpCode {
  codeHash: string;
  attempts: number;
  expiresAt: number;
}

export class SignUpCodes {
  constructor(private readonly store: Store) {}

  async get(emailKey: string, now: Date): Promise<SignUpCode | undefined> {
    const item = await this.store.get(`SIGNUP#${emailKey}`, 'CODE');
    if (!item || Number(item.expiresAt) <= epoch(now)) return undefined;
    return { codeHash: String(item.codeHash), attempts: Number(item.attempts ?? 0), expiresAt: Number(item.expiresAt) };
  }

  async put(emailKey: string, value: SignUpCode) {
    await this.store.put({ PK: `SIGNUP#${emailKey}`, SK: 'CODE', _type: 'SIGNUP_CODE', ...value });
  }

  async delete(emailKey: string) {
    await this.store.delete(`SIGNUP#${emailKey}`, 'CODE');
  }
}

export interface ShipCheckRepos {
  shipRules: ShipRuleRepository;
  shipCategories: ShipCheckCollection<ShipCategory>;
  shipDestinations: ShipCheckCollection<ShipDestination>;
  shipSources: ShipCheckCollection<ShipSource>;
  shipNotices: ShipCheckCollection<ShipNotice>;
  shipMeta: ShipCheckMetaRepository;
  shoppingList: ShoppingListRepository;
  legacyShipRules: LegacyShipRuleRepository;
  shipCheckLog: ShipCheckLogRepository;
  hsCache: HsClassificationCache;
  shipCheckCounters: ShipCheckCounters;
  signUpCodes: SignUpCodes;
}

export function createShipCheckRepos(store: Store): ShipCheckRepos {
  return {
    shipRules: new ShipRuleRepository(store),
    shipCategories: new ShipCheckCollection<ShipCategory>(store, 'CATEGORY', (c) => c.id),
    shipDestinations: new ShipCheckCollection<ShipDestination>(store, 'DESTINATION', (d) => d.code),
    shipSources: new ShipCheckCollection<ShipSource>(store, 'SOURCE', (s) => s.key),
    shipNotices: new ShipCheckCollection<ShipNotice>(store, 'NOTICE', (n) => n.id),
    shipMeta: new ShipCheckMetaRepository(store),
    shoppingList: new ShoppingListRepository(store),
    legacyShipRules: new LegacyShipRuleRepository(store),
    shipCheckLog: new ShipCheckLogRepository(store),
    hsCache: new HsClassificationCache(store),
    shipCheckCounters: new ShipCheckCounters(store),
    signUpCodes: new SignUpCodes(store),
  };
}
