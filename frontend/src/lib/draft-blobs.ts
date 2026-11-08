/**
 * Where a draft's image files wait until the request is submitted. localStorage cannot hold files, so the browser's
 * IndexedDB is used; `memoryBlobStore` is the same interface for tests and for browsers where IndexedDB is blocked
 * (the images then last for this page view only).
 */
export interface BlobStore {
  put(id: string, blob: Blob): Promise<void>;
  get(id: string): Promise<Blob | undefined>;
  delete(id: string): Promise<void>;
  clear(): Promise<void>;
}

export function memoryBlobStore(): BlobStore & { size(): number } {
  const m = new Map<string, Blob>();
  return {
    async put(id, blob) { m.set(id, blob); },
    async get(id) { return m.get(id); },
    async delete(id) { m.delete(id); },
    async clear() { m.clear(); },
    size: () => m.size,
  };
}

const DB = 'rootslocker-drafts';
const STORE = 'request-images';

function open(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB, 1);
    req.onupgradeneeded = () => req.result.createObjectStore(STORE);
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

async function run<T>(mode: IDBTransactionMode, f: (s: IDBObjectStore) => IDBRequest<T>): Promise<T> {
  const db = await open();
  try {
    return await new Promise<T>((resolve, reject) => {
      const req = f(db.transaction(STORE, mode).objectStore(STORE));
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error);
    });
  } finally {
    db.close();
  }
}

/** IndexedDB-backed store; falls back to memory when IndexedDB is unavailable (private mode, blocked storage). */
export function browserBlobStore(): BlobStore {
  const fallback = memoryBlobStore();
  const ok = typeof indexedDB !== 'undefined';
  const guard = async <T>(f: () => Promise<T>, g: () => Promise<T>) => {
    if (!ok) return g();
    try {
      return await f();
    } catch {
      return g();
    }
  };
  return {
    put: (id, blob) => guard(() => run('readwrite', (s) => s.put(blob, id)).then(() => undefined), () => fallback.put(id, blob)),
    get: (id) => guard(() => run<Blob | undefined>('readonly', (s) => s.get(id) as IDBRequest<Blob | undefined>), () => fallback.get(id)),
    delete: (id) => guard(() => run('readwrite', (s) => s.delete(id)).then(() => undefined), () => fallback.delete(id)),
    clear: () => guard(() => run('readwrite', (s) => s.clear()).then(() => undefined), () => fallback.clear()),
  };
}
