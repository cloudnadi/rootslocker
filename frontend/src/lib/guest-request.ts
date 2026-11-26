/**
 * The Personal Shopper request a visitor fills in before they have an account. The draft lives in the browser
 * (text in localStorage, image files in IndexedDB, see draft-blobs.ts) until the request is submitted, so nothing is
 * lost if they leave, reload or come back later.
 */
export const DRAFT_KEY = 'rl.guestRequest.v1';
export const PENDING_KEY = 'rl.guestRequest.pending.v1';
export const MAX_ITEMS = 20;
export const MAX_IMAGES_PER_ITEM = 5;
export const MAX_IMAGE_BYTES = 10 * 1024 * 1024;
/** Reference images: the same types the API accepts (JPEG, PNG, WebP, PDF). */
export const IMAGE_TYPES: Record<string, string> = { 'image/jpeg': 'jpg', 'image/png': 'png', 'image/webp': 'webp', 'application/pdf': 'pdf' };

export interface DraftImage {
  id: string;
  name: string;
  type: string;
  size: number;
}

export interface DraftItem {
  key: number;
  productName: string;
  productUrl: string;
  preferredStore: string;
  brand: string;
  quantity: string;
  budget: string;
  size: string;
  color: string;
  origin: string;
  notes: string;
  images: DraftImage[];
}

export interface RequestDraft {
  version: 1;
  items: DraftItem[];
  customerNotes: string;
  /** Optional: the date the customer needs the items by (YYYY-MM-DD). Sent to the team with the notes. */
  neededBy?: string;
  /** Optional: the country the items will be shipped to (ISO code). Sent to the team with the notes. */
  destinationCountry?: string;
  updatedAt: string;
}

/** The little the browser remembers about an account that was created but not yet verified (never the password). */
export interface PendingSignup {
  email: string;
  fullName: string;
  country: string;
  currency: string;
}

/** What the draft needs from `localStorage`; also lets tests use an in-memory store. */
export interface KeyValueStore {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
  removeItem(key: string): void;
}

let nextKey = 1;
export const newItem = (): DraftItem => ({ key: Date.now() * 100 + (nextKey++ % 100), productName: '', productUrl: '', preferredStore: '', brand: '', quantity: '1', budget: '', size: '', color: '', origin: '', notes: '', images: [] });

export const emptyDraft = (now = new Date()): RequestDraft => ({ version: 1, items: [newItem()], customerNotes: '', updatedAt: now.toISOString() });

const str = (v: unknown, max: number) => (typeof v === 'string' ? v.slice(0, max) : '');

/** Reads stored JSON defensively: anything that is not a usable draft becomes undefined (a damaged draft must never break the page). */
export function parseDraft(raw: string | null): RequestDraft | undefined {
  if (!raw) return undefined;
  try {
    const d = JSON.parse(raw) as Partial<RequestDraft>;
    if (d?.version !== 1 || !Array.isArray(d.items) || !d.items.length) return undefined;
    const items = d.items.slice(0, MAX_ITEMS).map((i, n): DraftItem => {
      const it = (i ?? {}) as Partial<DraftItem>;
      return {
        key: typeof it.key === 'number' ? it.key : Date.now() + n,
        productName: str(it.productName, 200),
        productUrl: str(it.productUrl, 2000),
        preferredStore: str(it.preferredStore, 120),
        brand: str(it.brand, 80),
        quantity: str(it.quantity, 6) || '1',
        budget: str(it.budget, 12),
        size: str(it.size, 40),
        color: str(it.color, 40),
        origin: str(it.origin, 120),
        notes: str(it.notes, 1000),
        images: (Array.isArray(it.images) ? it.images : [])
          .filter((x): x is DraftImage => !!x && typeof x.id === 'string' && typeof x.name === 'string' && typeof x.type === 'string' && typeof x.size === 'number')
          .slice(0, MAX_IMAGES_PER_ITEM)
          .map((x) => ({ id: x.id.slice(0, 80), name: x.name.slice(0, 200), type: x.type, size: x.size })),
      };
    });
    const neededBy = /^\d{4}-\d{2}-\d{2}$/.test(str(d.neededBy, 10)) ? str(d.neededBy, 10) : '';
    const destinationCountry = /^[A-Z]{2}$/.test(str(d.destinationCountry, 2)) ? str(d.destinationCountry, 2) : '';
    return { version: 1, items, customerNotes: str(d.customerNotes, 2000), neededBy, destinationCountry, updatedAt: typeof d.updatedAt === 'string' ? d.updatedAt : new Date(0).toISOString() };
  } catch {
    return undefined;
  }
}

/** True when the visitor has typed or attached anything: an untouched blank form is not worth keeping. */
export function hasContent(d: RequestDraft): boolean {
  return !!d.customerNotes.trim() || !!d.neededBy || !!d.destinationCountry || d.items.some((i) => i.images.length || [i.productName, i.productUrl, i.preferredStore, i.brand, i.budget, i.size, i.color, i.origin, i.notes].some((v) => v.trim()) || i.quantity !== '1') || d.items.length > 1;
}

export function loadDraft(store: KeyValueStore): RequestDraft | undefined {
  try {
    return parseDraft(store.getItem(DRAFT_KEY));
  } catch {
    return undefined;
  }
}

/** Saves the draft; an empty one removes the stored copy. Storage can be full or blocked (private mode), so failures are reported, not thrown. */
export function saveDraft(store: KeyValueStore, draft: RequestDraft, now = new Date()): boolean {
  try {
    if (!hasContent(draft)) store.removeItem(DRAFT_KEY);
    else store.setItem(DRAFT_KEY, JSON.stringify({ ...draft, updatedAt: now.toISOString() }));
    return true;
  } catch {
    return false;
  }
}

export function clearDraft(store: KeyValueStore) {
  try {
    store.removeItem(DRAFT_KEY);
    store.removeItem(PENDING_KEY);
  } catch {
    /* nothing to clear */
  }
}

export function loadPending(store: KeyValueStore): PendingSignup | undefined {
  try {
    const p = JSON.parse(store.getItem(PENDING_KEY) ?? 'null') as Partial<PendingSignup> | null;
    return p && typeof p.email === 'string' && typeof p.fullName === 'string' && typeof p.country === 'string' && typeof p.currency === 'string' ? { email: p.email, fullName: p.fullName, country: p.country, currency: p.currency } : undefined;
  } catch {
    return undefined;
  }
}

export function savePending(store: KeyValueStore, p: PendingSignup) {
  try {
    store.setItem(PENDING_KEY, JSON.stringify(p));
  } catch {
    /* the verification step still works for this page view */
  }
}

export const clearPending = (store: KeyValueStore) => {
  try {
    store.removeItem(PENDING_KEY);
  } catch {
    /* ignore */
  }
};

export type ItemField = 'productName' | 'productUrl' | 'quantity' | 'budget';
export type ItemErrorCode = 'required' | 'url' | 'quantity' | 'budget';
export type DraftErrors = Record<number, Partial<Record<ItemField, ItemErrorCode>>>;

const isHttpUrl = (v: string) => {
  try {
    const u = new URL(v.trim());
    return u.protocol === 'http:' || u.protocol === 'https:';
  } catch {
    return false;
  }
};

/** Problems with the items, by item key and field. An empty object means the request can be submitted. */
export function validateDraft(d: RequestDraft): DraftErrors {
  const out: DraftErrors = {};
  for (const i of d.items) {
    const e: Partial<Record<ItemField, ItemErrorCode>> = {};
    if (!i.productName.trim()) e.productName = 'required';
    if (i.productUrl.trim() && !isHttpUrl(i.productUrl)) e.productUrl = 'url';
    const q = Number(i.quantity);
    if (!Number.isInteger(q) || q < 1 || q > 100) e.quantity = 'quantity';
    if (i.budget.trim() && !(Number(i.budget) >= 0 && Number.isFinite(Number(i.budget)))) e.budget = 'budget';
    if (Object.keys(e).length) out[i.key] = e;
  }
  return out;
}

export type ImageErrorCode = 'type' | 'size' | 'empty' | 'count';

/** Checks a reference image before it is stored: JPEG, PNG, WebP or PDF, up to 10 MB, five per item. */
export function imageError(file: { type: string; size: number }, alreadyAttached: number): ImageErrorCode | undefined {
  if (alreadyAttached >= MAX_IMAGES_PER_ITEM) return 'count';
  if (!IMAGE_TYPES[file.type]) return 'type';
  if (file.size <= 0) return 'empty';
  if (file.size > MAX_IMAGE_BYTES) return 'size';
  return undefined;
}

/**
 * The message for a failed upload: the server's own words for a rejected file ("This file is not a valid JPEG, …"),
 * the field message rather than "Some fields are invalid" when the server lists one, and a plain retry message for a
 * network or storage failure.
 */
export function uploadErrorMessage(err: unknown, fallback: string): string {
  const e = err as { status?: number; message?: string; details?: { message?: string }[] } | undefined;
  if (e && typeof e.status === 'number') {
    const detail = e.details?.find((d) => d.message)?.message;
    if (e.status === 400 && detail) return detail;
    if (e.message) return e.message;
  }
  return fallback;
}

/** The request body for POST /me/shopping-requests. `imageKeys` maps each draft image id to the key it was uploaded under. */
/** The notes sent to the team: the "needed by" date and destination first (when given), then the customer's own notes. */
export function requestNotes(d: Pick<RequestDraft, 'customerNotes' | 'neededBy' | 'destinationCountry'>, countryName: (code: string) => string = (c) => c): string {
  const lines = [
    d.neededBy ? `Needed by: ${d.neededBy}` : '',
    d.destinationCountry ? `Will be shipped to: ${countryName(d.destinationCountry)}` : '',
    d.customerNotes.trim(),
  ].filter(Boolean);
  return lines.join('\n').slice(0, 2000);
}

export function buildRequestBody(d: RequestDraft, imageKeys: Record<string, string>, acknowledgeShipCheck?: boolean, countryName?: (code: string) => string) {
  const opt = (v: string) => v.trim() || undefined;
  return {
    customerNotes: opt(requestNotes(d, countryName)),
    acknowledgeShipCheck: acknowledgeShipCheck || undefined,
    items: d.items.map((i) => {
      const budget = Number(i.budget);
      return {
        productName: i.productName.trim(),
        productUrl: opt(i.productUrl),
        preferredStore: opt(i.preferredStore),
        quantity: Number(i.quantity) || 1,
        size: opt(i.size),
        color: opt(i.color),
        brand: opt(i.brand),
        maxBudget: budget > 0 ? { amount: Math.round(budget * 100), currency: 'INR' } : undefined,
        originRequirement: opt(i.origin),
        notes: opt(i.notes),
        referenceImageKeys: i.images.map((x) => imageKeys[x.id]).filter((k): k is string => !!k),
      };
    }),
  };
}
