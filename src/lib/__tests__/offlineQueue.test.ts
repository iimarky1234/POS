import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ProductWithDetails, UpsertProductInput } from '../../../shared/types.ts';
import { ApiHttpError, isNetworkError } from '../../api.ts';
import {
  clearPendingProducts,
  enqueuePendingProduct,
  flushPendingProductQueue,
  listPendingProducts,
} from '../offlineQueue.ts';

function makeLocalStorageStub(): Storage {
  const store = new Map<string, string>();
  return {
    get length() {
      return store.size;
    },
    clear: () => {
      store.clear();
    },
    getItem: (key: string) => (store.has(key) ? store.get(key)! : null),
    key: (index: number) => Array.from(store.keys())[index] ?? null,
    removeItem: (key: string) => {
      store.delete(key);
    },
    setItem: (key: string, value: string) => {
      store.set(key, String(value));
    },
  };
}

function makeProductInput(overrides: Partial<UpsertProductInput> = {}): UpsertProductInput {
  return {
    name: 'Sản phẩm test',
    category: 'Khác',
    base_unit: 'Cái',
    cost_price: 8000,
    sell_price: 10000,
    current_stock: 10,
    min_stock: 2,
    is_quick_access: false,
    allow_decimal: false,
    units: [],
    ...overrides,
  };
}

function makeCreatedProduct(id: string, input: UpsertProductInput): ProductWithDetails {
  const now = new Date().toISOString();
  return {
    id,
    sku: input.sku ?? id.toUpperCase(),
    barcode: input.barcode ?? '',
    name: input.name,
    category: input.category,
    base_unit: input.base_unit,
    cost_price: input.cost_price,
    sell_price: input.sell_price,
    current_stock: input.current_stock ?? 0,
    min_stock: input.min_stock,
    nearest_expiry_date: input.nearest_expiry_date ?? '',
    is_quick_access: input.is_quick_access,
    allow_decimal: input.allow_decimal,
    image_url: input.image_url ?? '',
    created_at: now,
    updated_at: now,
    units: [],
    batches: [],
  };
}

describe('offlineQueue', () => {
  beforeEach(() => {
    vi.stubGlobal('localStorage', makeLocalStorageStub());
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-12-01T00:00:00.000Z'));
  });

  afterEach(async () => {
    await clearPendingProducts();
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  it('enqueues and lists items chronologically scoped per serverUrl preserving imageDataUrl', async () => {
    const serverA = 'http://192.168.1.10:3001/';
    const serverANormalized = 'http://192.168.1.10:3001';
    const serverB = 'http://192.168.1.20:3001';

    const first = await enqueuePendingProduct(
      serverA,
      makeProductInput({ name: 'Bánh quy' }),
      'data:image/jpeg;base64,FIRST'
    );
    vi.advanceTimersByTime(1000);
    await enqueuePendingProduct(serverB, makeProductInput({ name: 'Sản phẩm server B' }));
    vi.advanceTimersByTime(1000);
    const second = await enqueuePendingProduct(
      serverANormalized,
      makeProductInput({ name: 'Sữa tươi' })
    );

    const listA = await listPendingProducts(serverANormalized);
    expect(listA.map((i) => i.id)).toEqual([first.id, second.id]);
    expect(listA[0].input.name).toBe('Bánh quy');
    expect(listA[0].imageDataUrl).toBe('data:image/jpeg;base64,FIRST');
    expect(listA[0].status).toBe('pending');
    expect(listA[1].input.name).toBe('Sữa tươi');
    expect(listA[1].imageDataUrl).toBeUndefined();

    const listB = await listPendingProducts(serverB);
    expect(listB).toHaveLength(1);
    expect(listB[0].input.name).toBe('Sản phẩm server B');
  });

  it('flushes products and photos sequentially and empties the queue', async () => {
    const serverUrl = 'http://localhost:3001';
    await enqueuePendingProduct(
      serverUrl,
      makeProductInput({ name: 'SP 1' }),
      'data:image/png;base64,IMG1'
    );
    vi.advanceTimersByTime(1000);
    await enqueuePendingProduct(
      serverUrl,
      makeProductInput({ name: 'SP 2' }),
      'data:image/png;base64,IMG2'
    );

    const callOrder: string[] = [];
    const result = await flushPendingProductQueue({
      serverUrl,
      createProduct: async (input) => {
        callOrder.push(`create:${input.name}`);
        return makeCreatedProduct(input.name === 'SP 1' ? 'p1' : 'p2', input);
      },
      uploadProductImage: async (productId, dataUrl) => {
        callOrder.push(`upload:${productId}:${dataUrl}`);
        return makeCreatedProduct(productId, makeProductInput({ name: productId }));
      },
      isOfflineError: isNetworkError,
    });

    expect(callOrder).toEqual([
      'create:SP 1',
      'upload:p1:data:image/png;base64,IMG1',
      'create:SP 2',
      'upload:p2:data:image/png;base64,IMG2',
    ]);
    expect(result.syncedCount).toBe(2);
    expect(result.failedCount).toBe(0);
    expect(result.imageWarningCount).toBe(0);
    expect(result.stoppedOffline).toBe(false);
    expect(result.remaining).toEqual([]);
    expect(await listPendingProducts(serverUrl)).toEqual([]);
  });

  it('reverts in-flight item to pending and stops immediately on network error', async () => {
    const serverUrl = 'http://localhost:3001';
    const item1 = await enqueuePendingProduct(serverUrl, makeProductInput({ name: 'SP 1' }));
    vi.advanceTimersByTime(1000);
    const item2 = await enqueuePendingProduct(serverUrl, makeProductInput({ name: 'SP 2' }));
    vi.advanceTimersByTime(1000);
    const item3 = await enqueuePendingProduct(serverUrl, makeProductInput({ name: 'SP 3' }));

    const attempted: string[] = [];
    const result = await flushPendingProductQueue({
      serverUrl,
      createProduct: async (input) => {
        attempted.push(input.name);
        if (input.name === 'SP 2') {
          throw new TypeError('Failed to fetch');
        }
        return makeCreatedProduct(`id_${input.name}`, input);
      },
      uploadProductImage: async (id) => makeCreatedProduct(id, makeProductInput()),
      isOfflineError: isNetworkError,
    });

    expect(attempted).toEqual(['SP 1', 'SP 2']);
    expect(result.syncedCount).toBe(1);
    expect(result.failedCount).toBe(0);
    expect(result.stoppedOffline).toBe(true);
    expect(result.remaining.map((i) => i.id)).toEqual([item2.id, item3.id]);
    expect(result.remaining[0].status).toBe('pending');
    expect(result.remaining[0].error).toBeUndefined();
    expect(result.remaining[1].status).toBe('pending');

    const persisted = await listPendingProducts(serverUrl);
    expect(persisted.map((i) => i.id)).toEqual([item2.id, item3.id]);
    expect(persisted.every((i) => i.status === 'pending')).toBe(true);
    expect(persisted.some((i) => i.id === item1.id)).toBe(false);
  });

  it('marks only the failing item as error on ApiHttpError and continues syncing remaining items', async () => {
    const serverUrl = 'http://localhost:3001';
    await enqueuePendingProduct(serverUrl, makeProductInput({ name: 'SP Trùng' }));
    vi.advanceTimersByTime(1000);
    await enqueuePendingProduct(serverUrl, makeProductInput({ name: 'SP Hợp lệ' }));

    const result = await flushPendingProductQueue({
      serverUrl,
      createProduct: async (input) => {
        if (input.name === 'SP Trùng') {
          throw new ApiHttpError('Trùng mã vạch', 400);
        }
        return makeCreatedProduct('p_ok', input);
      },
      uploadProductImage: async (id) => makeCreatedProduct(id, makeProductInput()),
      isOfflineError: isNetworkError,
    });

    expect(result.syncedCount).toBe(1);
    expect(result.failedCount).toBe(1);
    expect(result.stoppedOffline).toBe(false);
    expect(result.remaining).toHaveLength(1);
    expect(result.remaining[0].input.name).toBe('SP Trùng');
    expect(result.remaining[0].status).toBe('error');
    expect(result.remaining[0].error).toBe('Trùng mã vạch');

    const persisted = await listPendingProducts(serverUrl);
    expect(persisted).toHaveLength(1);
    expect(persisted[0].status).toBe('error');
    expect(persisted[0].error).toBe('Trùng mã vạch');
  });
});
