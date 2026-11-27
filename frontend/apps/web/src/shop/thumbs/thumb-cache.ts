import { THUMB_STYLE } from "./thumb-key";

/**
 * Thumbnail cache: object URLs in memory, Blobs in IndexedDB. Without IndexedDB (or when it
 * fails) only the memory layer is used; nothing here throws.
 */
const DB_NAME = "monarch-thumbs";
const STORE = "thumbs";

const urls = new Map<string, string>();
let dbPromise: Promise<IDBDatabase | undefined> | undefined;

function openDb(): Promise<IDBDatabase | undefined> {
  dbPromise ??= new Promise((resolve) => {
    try {
      if (typeof indexedDB === "undefined") return resolve(undefined);
      const req = indexedDB.open(DB_NAME, 1);
      req.onupgradeneeded = () => req.result.createObjectStore(STORE);
      req.onsuccess = () => {
        const db = req.result;
        db.onversionchange = () => db.close();
        pruneOldStyles(db);
        resolve(db);
      };
      req.onerror = () => resolve(undefined);
      req.onblocked = () => resolve(undefined);
    } catch {
      resolve(undefined);
    }
  });
  return dbPromise;
}

/** Best effort: removes images rendered in an older style; never blocks or throws. */
function pruneOldStyles(db: IDBDatabase) {
  try {
    const current = `v${THUMB_STYLE}:`;
    const store = db.transaction(STORE, "readwrite").objectStore(STORE);
    const cursor = store.openKeyCursor();
    cursor.onsuccess = () => {
      const c = cursor.result;
      if (!c) return;
      const key = String(c.key);
      if (/^v\d+:/.test(key) && !key.startsWith(current)) store.delete(c.key);
      c.continue();
    };
  } catch {
    // Old images simply stay until the next visit.
  }
}

function readBlob(db: IDBDatabase, key: string): Promise<Blob | undefined> {
  return new Promise((resolve) => {
    try {
      const req = db.transaction(STORE, "readonly").objectStore(STORE).get(key);
      req.onsuccess = () => resolve(req.result instanceof Blob ? req.result : undefined);
      req.onerror = () => resolve(undefined);
    } catch {
      resolve(undefined);
    }
  });
}

function writeBlob(db: IDBDatabase, key: string, blob: Blob): Promise<void> {
  return new Promise((resolve) => {
    try {
      const tx = db.transaction(STORE, "readwrite");
      tx.objectStore(STORE).put(blob, key);
      tx.oncomplete = () => resolve();
      tx.onerror = () => resolve();
      tx.onabort = () => resolve();
    } catch {
      resolve();
    }
  });
}

export async function getThumb(key: string): Promise<string | undefined> {
  const mem = urls.get(key);
  if (mem) return mem;
  const db = await openDb();
  if (!db) return undefined;
  const blob = await readBlob(db, key);
  if (!blob) return undefined;
  // A concurrent put may have filled the map while IndexedDB answered.
  const existing = urls.get(key);
  if (existing) return existing;
  const url = URL.createObjectURL(blob);
  urls.set(key, url);
  return url;
}

export async function putThumb(key: string, blob: Blob): Promise<string> {
  const old = urls.get(key);
  if (old) URL.revokeObjectURL(old);
  const url = URL.createObjectURL(blob);
  urls.set(key, url);
  const db = await openDb();
  if (db) await writeBlob(db, key, blob);
  return url;
}

/** For tests: forgets the memory layer and the open database handle. */
export function resetThumbCache(): void {
  for (const u of urls.values()) URL.revokeObjectURL(u);
  urls.clear();
  dbPromise = undefined;
}
