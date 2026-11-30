/** Tiny IndexedDB key-value store shared by popup, service worker and preview page. */
const DB = 'tabtobook';
const STORE = 'jobs';

function open(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB, 1);
    req.onupgradeneeded = () => req.result.createObjectStore(STORE);
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

async function tx<T>(mode: IDBTransactionMode, fn: (s: IDBObjectStore) => IDBRequest<T>): Promise<T> {
  const db = await open();
  return new Promise<T>((resolve, reject) => {
    const t = db.transaction(STORE, mode);
    const r = fn(t.objectStore(STORE));
    t.oncomplete = () => resolve(r.result);
    t.onerror = () => reject(t.error);
  });
}

export const putJob = (id: string, v: unknown) => tx('readwrite', (s) => s.put({ ...(v as object), createdAt: Date.now() }, id));
export const getJob = <T>(id: string) => tx<T>('readonly', (s) => s.get(id) as IDBRequest<T>);
export const deleteJob = (id: string) => tx('readwrite', (s) => s.delete(id));

/** Drop jobs older than a day so nothing lingers locally. */
export async function pruneJobs(maxAgeMs = 24 * 3600 * 1000): Promise<void> {
  const db = await open();
  await new Promise<void>((resolve) => {
    const t = db.transaction(STORE, 'readwrite');
    const s = t.objectStore(STORE);
    const req = s.openCursor();
    req.onsuccess = () => {
      const c = req.result;
      if (!c) return;
      const v = c.value as { createdAt?: number };
      if (!v.createdAt || Date.now() - v.createdAt > maxAgeMs) c.delete();
      c.continue();
    };
    t.oncomplete = () => resolve();
    t.onerror = () => resolve();
  });
}
