import type { ProductWithDetails, UpsertProductInput } from '../../shared/types.ts';
import { normalizeServerUrl } from './connection.ts';

const DB_NAME = 'tap_hoa_pos_offline_queue_v1';
const STORE_NAME = 'pending_products';
const INDEX_BY_SERVER = 'by_server';
const DB_VERSION = 1;
const LS_FALLBACK_KEY = 'pos_offline_product_queue_v1';

export type PendingProductStatus = 'pending' | 'syncing' | 'error';

export interface PendingProductItem {
  id: string;
  serverUrl: string;
  createdAt: string;
  input: UpsertProductInput;
  imageDataUrl?: string;
  status: PendingProductStatus;
  error?: string;
}

export interface FlushPendingResult {
  syncedCount: number;
  failedCount: number;
  imageWarningCount: number;
  stoppedOffline: boolean;
  remaining: PendingProductItem[];
}

function normalizeQueueServerKey(serverUrl: string): string {
  return normalizeServerUrl(serverUrl) || '__same_origin__';
}

function generateId(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID();
  }
  return `pending_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 10)}`;
}

function sortByCreatedAt(items: PendingProductItem[]): PendingProductItem[] {
  return [...items].sort((a, b) => a.createdAt.localeCompare(b.createdAt));
}

function openQueueDb(): Promise<IDBDatabase | null> {
  if (typeof indexedDB === 'undefined') {
    return Promise.resolve(null);
  }
  return new Promise((resolve) => {
    try {
      const request = indexedDB.open(DB_NAME, DB_VERSION);
      request.onupgradeneeded = () => {
        const db = request.result;
        if (!db.objectStoreNames.contains(STORE_NAME)) {
          const store = db.createObjectStore(STORE_NAME, { keyPath: 'id' });
          store.createIndex(INDEX_BY_SERVER, 'serverUrl', { unique: false });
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

function readLocalFallback(): PendingProductItem[] {
  if (typeof localStorage === 'undefined') return [];
  try {
    const raw = localStorage.getItem(LS_FALLBACK_KEY);
    if (!raw) return [];
    const parsed: unknown = JSON.parse(raw);
    return Array.isArray(parsed) ? (parsed as PendingProductItem[]) : [];
  } catch {
    return [];
  }
}

function writeLocalFallback(items: PendingProductItem[]): void {
  if (typeof localStorage === 'undefined') return;
  try {
    localStorage.setItem(LS_FALLBACK_KEY, JSON.stringify(items));
  } catch {
    // Ignore storage quota or restricted context errors
  }
}

export async function listPendingProducts(serverUrl: string): Promise<PendingProductItem[]> {
  const key = normalizeQueueServerKey(serverUrl);
  const db = await openQueueDb();
  if (!db) {
    return sortByCreatedAt(
      readLocalFallback().filter((item) => normalizeQueueServerKey(item.serverUrl) === key)
    );
  }

  return await new Promise<PendingProductItem[]>((resolve) => {
    let resolved = false;
    const finish = (items: PendingProductItem[]) => {
      if (resolved) return;
      resolved = true;
      db.close();
      resolve(sortByCreatedAt(items));
    };

    try {
      const tx = db.transaction(STORE_NAME, 'readonly');
      const store = tx.objectStore(STORE_NAME);
      const req = store.indexNames.contains(INDEX_BY_SERVER)
        ? store.index(INDEX_BY_SERVER).getAll(key)
        : store.getAll();
      let result: PendingProductItem[] = [];
      req.onsuccess = () => {
        const rows = (req.result as PendingProductItem[] | undefined) ?? [];
        result = rows.filter((item) => normalizeQueueServerKey(item.serverUrl) === key);
      };
      tx.oncomplete = () => finish(result);
      tx.onerror = () =>
        finish(
          readLocalFallback().filter((item) => normalizeQueueServerKey(item.serverUrl) === key)
        );
      tx.onabort = () =>
        finish(
          readLocalFallback().filter((item) => normalizeQueueServerKey(item.serverUrl) === key)
        );
    } catch {
      finish(
        readLocalFallback().filter((item) => normalizeQueueServerKey(item.serverUrl) === key)
      );
    }
  });
}

async function putRecord(item: PendingProductItem): Promise<void> {
  const normalized: PendingProductItem = {
    ...item,
    serverUrl: normalizeQueueServerKey(item.serverUrl),
  };
  const db = await openQueueDb();
  if (!db) {
    const all = readLocalFallback();
    const idx = all.findIndex((existing) => existing.id === normalized.id);
    if (idx >= 0) {
      all[idx] = normalized;
    } else {
      all.push(normalized);
    }
    writeLocalFallback(all);
    return;
  }

  await new Promise<void>((resolve) => {
    let settled = false;
    const fallback = () => {
      const all = readLocalFallback();
      const idx = all.findIndex((existing) => existing.id === normalized.id);
      if (idx >= 0) all[idx] = normalized;
      else all.push(normalized);
      writeLocalFallback(all);
    };
    const finish = (useFallback = false) => {
      if (settled) return;
      settled = true;
      db.close();
      if (useFallback) fallback();
      resolve();
    };

    try {
      const tx = db.transaction(STORE_NAME, 'readwrite');
      tx.objectStore(STORE_NAME).put(normalized);
      tx.oncomplete = () => finish(false);
      tx.onerror = () => finish(true);
      tx.onabort = () => finish(true);
    } catch {
      finish(true);
    }
  });
}

export async function enqueuePendingProduct(
  serverUrl: string,
  input: UpsertProductInput,
  imageDataUrl?: string
): Promise<PendingProductItem> {
  const item: PendingProductItem = {
    id: generateId(),
    serverUrl: normalizeQueueServerKey(serverUrl),
    createdAt: new Date().toISOString(),
    input,
    ...(imageDataUrl ? { imageDataUrl } : {}),
    status: 'pending',
  };
  await putRecord(item);
  return item;
}

export async function updatePendingProduct(item: PendingProductItem): Promise<void> {
  await putRecord(item);
}

export async function removePendingProduct(id: string): Promise<void> {
  const db = await openQueueDb();
  if (!db) {
    writeLocalFallback(readLocalFallback().filter((item) => item.id !== id));
    return;
  }

  await new Promise<void>((resolve) => {
    let settled = false;
    const finish = (useFallback = false) => {
      if (settled) return;
      settled = true;
      db.close();
      if (useFallback) {
        writeLocalFallback(readLocalFallback().filter((item) => item.id !== id));
      }
      resolve();
    };

    try {
      const tx = db.transaction(STORE_NAME, 'readwrite');
      tx.objectStore(STORE_NAME).delete(id);
      tx.oncomplete = () => finish(false);
      tx.onerror = () => finish(true);
      tx.onabort = () => finish(true);
    } catch {
      finish(true);
    }
  });
}

export async function clearPendingProducts(serverUrl?: string): Promise<void> {
  const key = serverUrl !== undefined ? normalizeQueueServerKey(serverUrl) : undefined;
  const db = await openQueueDb();
  if (!db) {
    if (key === undefined) {
      writeLocalFallback([]);
    } else {
      writeLocalFallback(
        readLocalFallback().filter((item) => normalizeQueueServerKey(item.serverUrl) !== key)
      );
    }
    return;
  }

  await new Promise<void>((resolve) => {
    let settled = false;
    const finish = (useFallback = false) => {
      if (settled) return;
      settled = true;
      db.close();
      if (useFallback) {
        if (key === undefined) {
          writeLocalFallback([]);
        } else {
          writeLocalFallback(
            readLocalFallback().filter(
              (item) => normalizeQueueServerKey(item.serverUrl) !== key
            )
          );
        }
      }
      resolve();
    };

    try {
      const tx = db.transaction(STORE_NAME, 'readwrite');
      const store = tx.objectStore(STORE_NAME);
      if (key === undefined) {
        store.clear();
      } else if (store.indexNames.contains(INDEX_BY_SERVER)) {
        const cursorReq = store.index(INDEX_BY_SERVER).openCursor(IDBKeyRange.only(key));
        cursorReq.onsuccess = () => {
          const cursor = cursorReq.result;
          if (cursor) {
            cursor.delete();
            cursor.continue();
          }
        };
      } else {
        const cursorReq = store.openCursor();
        cursorReq.onsuccess = () => {
          const cursor = cursorReq.result;
          if (cursor) {
            const val = cursor.value as PendingProductItem;
            if (normalizeQueueServerKey(val.serverUrl) === key) {
              cursor.delete();
            }
            cursor.continue();
          }
        };
      }
      tx.oncomplete = () => finish(false);
      tx.onerror = () => finish(true);
      tx.onabort = () => finish(true);
    } catch {
      finish(true);
    }
  });
}

export async function flushPendingProductQueue(params: {
  serverUrl: string;
  includeErrors?: boolean;
  createProduct: (input: UpsertProductInput) => Promise<ProductWithDetails>;
  uploadProductImage: (productId: string, dataUrl: string) => Promise<ProductWithDetails>;
  isOfflineError: (err: unknown) => boolean;
  onQueueChanged?: (items: PendingProductItem[]) => void;
}): Promise<FlushPendingResult> {
  const {
    serverUrl,
    includeErrors = false,
    createProduct,
    uploadProductImage,
    isOfflineError,
    onQueueChanged,
  } = params;

  const initialItems = await listPendingProducts(serverUrl);
  let currentItems: PendingProductItem[] = initialItems.map((item) => ({ ...item }));

  // Recover any items stuck in 'syncing' from an interrupted session before processing.
  let recoveredStuck = false;
  for (let i = 0; i < currentItems.length; i += 1) {
    if (currentItems[i].status === 'syncing') {
      const recovered: PendingProductItem = {
        ...currentItems[i],
        status: 'pending',
        error: undefined,
      };
      currentItems[i] = recovered;
      await updatePendingProduct(recovered);
      recoveredStuck = true;
    }
  }
  if (recoveredStuck) {
    onQueueChanged?.([...currentItems]);
  }

  let syncedCount = 0;
  let failedCount = 0;
  let imageWarningCount = 0;
  let stoppedOffline = false;

  const snapshot = [...currentItems];
  for (const snapshotItem of snapshot) {
    const shouldProcess =
      snapshotItem.status === 'pending' ||
      (includeErrors && snapshotItem.status === 'error');
    if (!shouldProcess) continue;

    const syncingItem: PendingProductItem = {
      ...snapshotItem,
      status: 'syncing',
      error: undefined,
    };
    await updatePendingProduct(syncingItem);
    currentItems = currentItems.map((item) =>
      item.id === syncingItem.id ? syncingItem : item
    );
    onQueueChanged?.([...currentItems]);

    try {
      const created = await createProduct(snapshotItem.input);
      if (snapshotItem.imageDataUrl) {
        try {
          await uploadProductImage(created.id, snapshotItem.imageDataUrl);
        } catch {
          imageWarningCount += 1;
        }
      }
      await removePendingProduct(snapshotItem.id);
      currentItems = currentItems.filter((item) => item.id !== snapshotItem.id);
      syncedCount += 1;
      onQueueChanged?.([...currentItems]);
    } catch (err) {
      if (isOfflineError(err)) {
        const reverted: PendingProductItem = {
          ...snapshotItem,
          status: 'pending',
          error: undefined,
        };
        await updatePendingProduct(reverted);
        currentItems = currentItems.map((item) =>
          item.id === reverted.id ? reverted : item
        );
        onQueueChanged?.([...currentItems]);
        stoppedOffline = true;
        break;
      }
      const errored: PendingProductItem = {
        ...snapshotItem,
        status: 'error',
        error: err instanceof Error ? err.message : 'Lỗi đồng bộ sản phẩm.',
      };
      await updatePendingProduct(errored);
      currentItems = currentItems.map((item) =>
        item.id === errored.id ? errored : item
      );
      onQueueChanged?.([...currentItems]);
      failedCount += 1;
    }
  }

  return {
    syncedCount,
    failedCount,
    imageWarningCount,
    stoppedOffline,
    remaining: currentItems,
  };
}
