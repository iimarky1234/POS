import type { BootstrapResponse } from '../api.ts';
import { normalizeServerUrl } from './connection.ts';

const DB_NAME = 'tap_hoa_pos_cache_v1';
const STORE_NAME = 'snapshots';
const DB_VERSION = 1;

interface BootstrapCacheRecord {
  serverUrl: string;
  savedAt: string;
  data: BootstrapResponse;
}

function normalizeCacheKey(serverUrl: string): string {
  return normalizeServerUrl(serverUrl) || '__same_origin__';
}

function openCacheDb(): Promise<IDBDatabase | null> {
  if (typeof indexedDB === 'undefined') {
    return Promise.resolve(null);
  }
  return new Promise((resolve) => {
    try {
      const request = indexedDB.open(DB_NAME, DB_VERSION);
      request.onupgradeneeded = () => {
        const db = request.result;
        if (!db.objectStoreNames.contains(STORE_NAME)) {
          db.createObjectStore(STORE_NAME, { keyPath: 'serverUrl' });
        }
      };
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => resolve(null);
      request.onblocked = () => resolve(null);
    } catch {
      resolve(null);
    }
  });
}

export async function readBootstrapCache(
  serverUrl: string
): Promise<BootstrapResponse | null> {
  try {
    const db = await openCacheDb();
    if (!db) return null;
    const key = normalizeCacheKey(serverUrl);
    return await new Promise<BootstrapResponse | null>((resolve) => {
      try {
        const tx = db.transaction(STORE_NAME, 'readonly');
        const store = tx.objectStore(STORE_NAME);
        const req = store.get(key);
        let result: BootstrapResponse | null = null;
        req.onsuccess = () => {
          const rec = req.result as BootstrapCacheRecord | undefined;
          result = rec?.data ?? null;
        };
        tx.oncomplete = () => {
          db.close();
          resolve(result);
        };
        tx.onerror = () => {
          db.close();
          resolve(null);
        };
        tx.onabort = () => {
          db.close();
          resolve(null);
        };
      } catch {
        db.close();
        resolve(null);
      }
    });
  } catch {
    return null;
  }
}

export async function writeBootstrapCache(
  serverUrl: string,
  data: BootstrapResponse
): Promise<void> {
  try {
    const db = await openCacheDb();
    if (!db) return;
    const record: BootstrapCacheRecord = {
      serverUrl: normalizeCacheKey(serverUrl),
      savedAt: new Date().toISOString(),
      data,
    };
    await new Promise<void>((resolve) => {
      try {
        const tx = db.transaction(STORE_NAME, 'readwrite');
        tx.objectStore(STORE_NAME).put(record);
        tx.oncomplete = () => {
          db.close();
          resolve();
        };
        tx.onerror = () => {
          db.close();
          resolve();
        };
        tx.onabort = () => {
          db.close();
          resolve();
        };
      } catch {
        db.close();
        resolve();
      }
    });
  } catch {
    // Degrade gracefully when IndexedDB is unavailable or quota-limited.
  }
}

export async function clearBootstrapCache(serverUrl?: string): Promise<void> {
  try {
    const db = await openCacheDb();
    if (!db) return;
    await new Promise<void>((resolve) => {
      try {
        const tx = db.transaction(STORE_NAME, 'readwrite');
        const store = tx.objectStore(STORE_NAME);
        if (serverUrl !== undefined) {
          store.delete(normalizeCacheKey(serverUrl));
        } else {
          store.clear();
        }
        tx.oncomplete = () => {
          db.close();
          resolve();
        };
        tx.onerror = () => {
          db.close();
          resolve();
        };
        tx.onabort = () => {
          db.close();
          resolve();
        };
      } catch {
        db.close();
        resolve();
      }
    });
  } catch {
    // Ignore cache clear failures in restricted contexts.
  }
}
