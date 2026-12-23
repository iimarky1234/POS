import type {
  AiProvider,
  ApiKeyRecord,
  ApiKeyScope,
  BarcodeLookupResult,
  BulkCreateProductsResult,
  BulkUpdateProductsPatch,
  CreateApiKeyResult,
  CreateMapBlockInput,
  CreateOrderInput,
  CreatePlacementInput,
  CsvImportResult,
  Customer,
  DashboardSummary,
  DebtPaymentInput,
  DebtTransaction,
  HealthResponse,
  MapBlock,
  Order,
  ProductPlacement,
  ProductWithDetails,
  ServerSyncEvent,
  StockAdjustmentInput,
  StockInInput,
  StockLog,
  StoreMapConfig,
  StoreMapData,
  StoreSettings,
  UpdateMapBlockInput,
  UpdatePlacementInput,
  UpsertProductInput,
} from '../shared/types.ts';
import {
  clearActiveToken,
  getActiveServerUrl,
  getClientId,
  getTokenForServer,
  normalizeServerUrl,
} from './lib/connection.ts';

let unauthorizedHandler: (() => void) | null = null;

export function setUnauthorizedHandler(fn: (() => void) | null): void {
  unauthorizedHandler = fn;
}

export function buildApiUrl(path: string, baseUrl?: string): string {
  const base = normalizeServerUrl(baseUrl ?? getActiveServerUrl());
  return base ? `${base}${path}` : path;
}

export function resolveServerDocsUrls(serverUrl: string): {
  baseUrl: string;
  docsUrl: string;
  openApiUrl: string;
  llmsUrl: string;
} {
  const baseUrl =
    normalizeServerUrl(serverUrl) ||
    (typeof window !== 'undefined' ? window.location.origin : '');
  return {
    baseUrl,
    docsUrl: baseUrl ? `${baseUrl}/api/docs` : '/api/docs',
    openApiUrl: baseUrl ? `${baseUrl}/api/openapi.json` : '/api/openapi.json',
    llmsUrl: baseUrl ? `${baseUrl}/api/llms.txt` : '/api/llms.txt',
  };
}

export function resolveAssetUrl(url: string | undefined | null): string {
  if (!url) return '';
  if (
    url.startsWith('http://') ||
    url.startsWith('https://') ||
    url.startsWith('data:')
  ) {
    return url;
  }
  const base = normalizeServerUrl(getActiveServerUrl());
  if (!base) return url;
  return `${base}${url.startsWith('/') ? '' : '/'}${url}`;
}

function getAuthHeaders(extra?: HeadersInit): Record<string, string> {
  const headers: Record<string, string> = {
    'X-Client-Id': getClientId(),
  };
  const token = getTokenForServer(getActiveServerUrl());
  if (token) {
    headers.Authorization = `Bearer ${token}`;
  }
  if (extra) {
    const normalized = new Headers(extra);
    normalized.forEach((value, key) => {
      headers[key] = value;
    });
  }
  return headers;
}

function triggerUnauthorized(): void {
  clearActiveToken();
  unauthorizedHandler?.();
}

export class ApiHttpError extends Error {
  readonly status: number;
  constructor(message: string, status: number) {
    super(message);
    this.name = 'ApiHttpError';
    this.status = status;
  }
}

export function isNetworkError(err: unknown): boolean {
  if (err instanceof ApiHttpError) return false;
  if (typeof navigator !== 'undefined' && navigator.onLine === false) return true;
  if (err instanceof TypeError) return true;
  if (
    err instanceof Error &&
    /failed to fetch|networkerror|load failed|network request failed/i.test(err.message)
  ) {
    return true;
  }
  return false;
}

async function request<T>(path: string, options?: RequestInit): Promise<T> {
  const headers = getAuthHeaders(options?.headers);
  if (!headers['Content-Type'] && !headers['content-type']) {
    headers['Content-Type'] = 'application/json';
  }

  const res = await fetch(buildApiUrl(path), {
    ...options,
    headers,
  });

  if (res.status === 401) {
    const data = await res.json().catch(() => ({}));
    triggerUnauthorized();
    throw new ApiHttpError(
      data?.error || 'Phiên đăng nhập đã hết hạn hoặc mã truy cập không đúng.',
      res.status
    );
  }

  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new ApiHttpError(data?.error || `Lỗi kết nối (${res.status})`, res.status);
  }
  return data as T;
}

function extractFilenameFromDisposition(header: string | null, fallback: string): string {
  if (!header) return fallback;
  const utf8Match = header.match(/filename\*\s*=\s*UTF-8''([^;]+)/i);
  if (utf8Match?.[1]) {
    try {
      return decodeURIComponent(utf8Match[1].trim().replace(/^["']|["']$/g, ''));
    } catch {
      // Fall through to plain filename match
    }
  }
  const plainMatch = header.match(/filename\s*=\s*"?([^";]+)"?/i);
  if (plainMatch?.[1]) {
    return plainMatch[1].trim();
  }
  return fallback;
}

const SSE_BACKOFF_MS = [1000, 2000, 5000, 10000] as const;

export interface SubscribeEventsHandlers {
  onEvent: (e: ServerSyncEvent) => void;
  onStatus: (s: 'connected' | 'reconnecting' | 'disconnected') => void;
  onUnauthorized: () => void;
}

function parseSseFrame(frame: string): { event: string; data: string } | null {
  const lines = frame.split(/\r?\n/);
  let event = 'message';
  const dataLines: string[] = [];

  for (const line of lines) {
    if (!line || line.startsWith(':')) continue;
    if (line.startsWith('event:')) {
      event = line.slice(6).trim();
    } else if (line.startsWith('data:')) {
      const value = line.slice(5);
      dataLines.push(value.startsWith(' ') ? value.slice(1) : value);
    }
  }

  if (dataLines.length === 0 && event === 'message') {
    return null;
  }

  return { event, data: dataLines.join('\n') };
}

export interface BootstrapResponse {
  products: ProductWithDetails[];
  customers: Customer[];
  orders: Order[];
  settings: StoreSettings;
  store_map: StoreMapData;
  data_dir?: string;
}

export const api = {
  checkHealth: async (serverUrl: string): Promise<HealthResponse> => {
    const base = normalizeServerUrl(serverUrl);
    if (!base) {
      throw new Error('Vui lòng nhập địa chỉ máy chủ hợp lệ.');
    }

    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 5000);
    try {
      const res = await fetch(`${base}/api/health`, {
        method: 'GET',
        signal: controller.signal,
      });
      if (!res.ok) {
        throw new Error(`Máy chủ phản hồi lỗi (${res.status}).`);
      }
      let data: unknown;
      try {
        data = await res.json();
      } catch {
        throw new Error('Phản hồi từ máy chủ không phải dữ liệu JSON hợp lệ.');
      }
      if (!data || typeof data !== 'object' || typeof (data as HealthResponse).ok !== 'boolean') {
        throw new Error('Địa chỉ này không phải máy chủ Tạp Hóa POS.');
      }
      return data as HealthResponse;
    } catch (err) {
      if (err instanceof DOMException && err.name === 'AbortError') {
        throw new Error('Hết thời gian chờ kết nối tới máy chủ (5 giây).');
      }
      if (err instanceof TypeError) {
        throw new Error('Không thể kết nối tới máy chủ. Kiểm tra địa chỉ IP, cổng và mạng LAN.');
      }
      throw err instanceof Error ? err : new Error('Không thể kiểm tra kết nối máy chủ.');
    } finally {
      clearTimeout(timeout);
    }
  },

  verifyToken: async (serverUrl: string, token: string): Promise<{ ok: boolean }> => {
    const base = normalizeServerUrl(serverUrl);
    if (!base) {
      throw new Error('Vui lòng nhập địa chỉ máy chủ hợp lệ.');
    }
    const cleanToken = token.trim();
    if (!cleanToken) {
      throw new Error('Vui lòng nhập mã truy cập cửa hàng.');
    }

    let res: Response;
    try {
      res = await fetch(`${base}/api/auth/verify`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${cleanToken}`,
          'X-Client-Id': getClientId(),
        },
        body: JSON.stringify({ token: cleanToken }),
      });
    } catch {
      throw new Error('Không thể kết nối tới máy chủ để xác thực.');
    }

    const data = await res.json().catch(() => ({}));
    if (res.status === 401) {
      throw new Error('Mã truy cập không đúng.');
    }
    if (!res.ok) {
      throw new Error(data?.error || `Lỗi xác thực (${res.status}).`);
    }
    return { ok: true };
  },

  subscribeEvents: (handlers: SubscribeEventsHandlers): (() => void) => {
    let disposed = false;
    let attempt = 0;
    let activeController: AbortController | null = null;
    let reconnectTimer: ReturnType<typeof setTimeout> | null = null;

    const scheduleReconnect = () => {
      if (disposed) return;
      handlers.onStatus('reconnecting');
      const delay = SSE_BACKOFF_MS[Math.min(attempt, SSE_BACKOFF_MS.length - 1)];
      attempt += 1;
      reconnectTimer = setTimeout(() => {
        reconnectTimer = null;
        void connect();
      }, delay);
    };

    const connect = async () => {
      if (disposed) return;
      const token = getTokenForServer(getActiveServerUrl());
      if (!token) {
        clearActiveToken();
        handlers.onStatus('disconnected');
        handlers.onUnauthorized();
        return;
      }

      const controller = new AbortController();
      activeController = controller;

      try {
        const res = await fetch(buildApiUrl('/api/events'), {
          method: 'GET',
          headers: {
            Authorization: `Bearer ${token}`,
            Accept: 'text/event-stream',
            'X-Client-Id': getClientId(),
          },
          signal: controller.signal,
        });

        if (disposed || controller.signal.aborted) return;

        if (res.status === 401) {
          clearActiveToken();
          handlers.onStatus('disconnected');
          handlers.onUnauthorized();
          return;
        }

        if (!res.ok || !res.body) {
          scheduleReconnect();
          return;
        }

        attempt = 0;
        handlers.onStatus('connected');

        const reader = res.body.getReader();
        const decoder = new TextDecoder();
        let buffer = '';

        while (!disposed && !controller.signal.aborted) {
          const { done, value } = await reader.read();
          if (done) break;
          buffer += decoder.decode(value, { stream: true });

          const frames = buffer.split(/\r?\n\r?\n/);
          buffer = frames.pop() ?? '';

          for (const frame of frames) {
            const parsedFrame = parseSseFrame(frame);
            if (!parsedFrame) continue;
            if (parsedFrame.event === 'connected') {
              handlers.onStatus('connected');
            } else if (parsedFrame.event === 'sync' && parsedFrame.data) {
              handlers.onStatus('connected');
              try {
                const payload = JSON.parse(parsedFrame.data) as ServerSyncEvent;
                if (payload && typeof payload.type === 'string') {
                  handlers.onEvent(payload);
                }
              } catch {
                // Ignore malformed sync payload
              }
            }
          }
        }

        if (!disposed && !controller.signal.aborted) {
          scheduleReconnect();
        }
      } catch {
        if (!disposed && !controller.signal.aborted) {
          scheduleReconnect();
        }
      } finally {
        if (activeController === controller) {
          activeController = null;
        }
      }
    };

    const handleOnline = () => {
      if (disposed) return;
      if (reconnectTimer !== null) {
        clearTimeout(reconnectTimer);
        reconnectTimer = null;
      }
      attempt = 0;
      if (!activeController) {
        void connect();
      }
    };

    if (typeof window !== 'undefined') {
      window.addEventListener('online', handleOnline);
    }

    void connect();

    return () => {
      disposed = true;
      if (typeof window !== 'undefined') {
        window.removeEventListener('online', handleOnline);
      }
      if (reconnectTimer !== null) {
        clearTimeout(reconnectTimer);
        reconnectTimer = null;
      }
      if (activeController) {
        activeController.abort();
        activeController = null;
      }
    };
  },

  downloadExport: async (resource: string): Promise<void> => {
    const res = await fetch(buildApiUrl(`/api/export/${encodeURIComponent(resource)}`), {
      method: 'GET',
      headers: getAuthHeaders(),
    });

    if (res.status === 401) {
      triggerUnauthorized();
      throw new Error('Phiên đăng nhập đã hết hạn hoặc mã truy cập không đúng.');
    }

    if (!res.ok) {
      const data = await res.json().catch(() => ({}));
      throw new Error(data?.error || `Không thể xuất dữ liệu (${res.status}).`);
    }

    const filename = extractFilenameFromDisposition(
      res.headers.get('content-disposition'),
      `${resource}.csv`
    );
    const blob = await res.blob();
    const objectUrl = URL.createObjectURL(blob);
    const anchor = document.createElement('a');
    anchor.href = objectUrl;
    anchor.download = filename;
    document.body.appendChild(anchor);
    anchor.click();
    anchor.remove();
    setTimeout(() => URL.revokeObjectURL(objectUrl), 1000);
  },

  bootstrap: () => request<BootstrapResponse>('/api/bootstrap'),
  resetDemo: () => request<BootstrapResponse>('/api/data/reset', { method: 'POST' }),

  // Products & Inventory
  listProducts: () => request<ProductWithDetails[]>('/api/products'),
  createProduct: (input: UpsertProductInput) =>
    request<ProductWithDetails>('/api/products', {
      method: 'POST',
      body: JSON.stringify(input),
    }),
  bulkCreateProducts: (items: UpsertProductInput[]) =>
    request<BulkCreateProductsResult>('/api/products/bulk-create', {
      method: 'POST',
      body: JSON.stringify({ items }),
    }),
  updateProduct: (id: string, input: UpsertProductInput) =>
    request<ProductWithDetails>(`/api/products/${id}`, {
      method: 'PUT',
      body: JSON.stringify(input),
    }),
  deleteProduct: (id: string) =>
    request<{ ok: boolean }>(`/api/products/${id}`, { method: 'DELETE' }),
  bulkDeleteProducts: (ids: string[]) =>
    request<{ ok: boolean; deleted: number }>('/api/products/bulk-delete', {
      method: 'POST',
      body: JSON.stringify({ ids }),
    }),
  bulkUpdateProducts: (ids: string[], patch: BulkUpdateProductsPatch) =>
    request<{ ok: boolean; updated: number }>('/api/products/bulk-update', {
      method: 'POST',
      body: JSON.stringify({ ids, ...patch }),
    }),
  stockIn: (id: string, input: StockInInput) =>
    request<ProductWithDetails>(`/api/products/${id}/stock-in`, {
      method: 'POST',
      body: JSON.stringify(input),
    }),
  adjustStock: (id: string, input: StockAdjustmentInput) =>
    request<ProductWithDetails>(`/api/products/${id}/adjust`, {
      method: 'POST',
      body: JSON.stringify(input),
    }),
  uploadProductImage: (id: string, dataUrl: string) =>
    request<ProductWithDetails>(`/api/products/${id}/image`, {
      method: 'POST',
      body: JSON.stringify({ data_url: dataUrl }),
    }),
  deleteProductImage: (id: string) =>
    request<ProductWithDetails>(`/api/products/${id}/image`, {
      method: 'DELETE',
    }),
  getStoreMap: () => request<StoreMapData>('/api/map'),
  updateMapConfig: (input: Partial<StoreMapConfig>) =>
    request<StoreMapConfig>('/api/map/config', {
      method: 'PUT',
      body: JSON.stringify(input),
    }),
  createMapBlock: (input: CreateMapBlockInput) =>
    request<MapBlock>('/api/map/blocks', {
      method: 'POST',
      body: JSON.stringify(input),
    }),
  updateMapBlock: (id: string, input: UpdateMapBlockInput) =>
    request<MapBlock>(`/api/map/blocks/${id}`, {
      method: 'PUT',
      body: JSON.stringify(input),
    }),
  deleteMapBlock: (id: string) =>
    request<{ ok: boolean }>(`/api/map/blocks/${id}`, {
      method: 'DELETE',
    }),
  uploadMapBlockImage: (id: string, dataUrl: string) =>
    request<MapBlock>(`/api/map/blocks/${id}/image`, {
      method: 'POST',
      body: JSON.stringify({ data_url: dataUrl }),
    }),
  deleteMapBlockImage: (id: string) =>
    request<MapBlock>(`/api/map/blocks/${id}/image`, {
      method: 'DELETE',
    }),
  createPlacement: (input: CreatePlacementInput) =>
    request<ProductPlacement>('/api/map/placements', {
      method: 'POST',
      body: JSON.stringify(input),
    }),
  updatePlacement: (id: string, input: UpdatePlacementInput) =>
    request<ProductPlacement>(`/api/map/placements/${id}`, {
      method: 'PUT',
      body: JSON.stringify(input),
    }),
  deletePlacement: (id: string) =>
    request<{ ok: boolean }>(`/api/map/placements/${id}`, {
      method: 'DELETE',
    }),
  seedSampleMap: (force = false) =>
    request<StoreMapData>('/api/map/seed-sample', {
      method: 'POST',
      body: JSON.stringify({ force }),
    }),
  lookupBarcode: (barcode: string) =>
    request<BarcodeLookupResult>(`/api/barcode-lookup/${encodeURIComponent(barcode)}`),
  testAiBarcodeLookup: (params: {
    barcode?: string;
    ai_provider: AiProvider;
    ai_api_key: string;
    ai_model?: string;
    ai_base_url?: string;
  }) =>
    request<{ ok: boolean; result: BarcodeLookupResult; error?: string }>(
      '/api/barcode-lookup/test-ai',
      {
        method: 'POST',
        body: JSON.stringify(params),
      }
    ),
  importProductsCsv: (csv_content: string, mode: 'upsert' | 'skip_existing') =>
    request<CsvImportResult>('/api/products/import-csv', {
      method: 'POST',
      body: JSON.stringify({ csv_content, mode }),
    }),
  listStockLogs: () => request<StockLog[]>('/api/stock-logs'),

  // Customers & Debt
  listCustomers: () => request<Customer[]>('/api/customers'),
  createCustomer: (input: { name: string; phone?: string; address?: string; note?: string }) =>
    request<Customer>('/api/customers', {
      method: 'POST',
      body: JSON.stringify(input),
    }),
  updateCustomer: (
    id: string,
    input: { name: string; phone?: string; address?: string; note?: string }
  ) =>
    request<Customer>(`/api/customers/${id}`, {
      method: 'PUT',
      body: JSON.stringify(input),
    }),
  deleteCustomer: (id: string) =>
    request<{ ok: boolean }>(`/api/customers/${id}`, { method: 'DELETE' }),
  getDebtTransactions: (customerId: string) =>
    request<DebtTransaction[]>(`/api/customers/${customerId}/transactions`),
  payDebt: (customerId: string, input: DebtPaymentInput) =>
    request<{ customer: Customer; transaction: DebtTransaction }>(
      `/api/customers/${customerId}/pay-debt`,
      {
        method: 'POST',
        body: JSON.stringify(input),
      }
    ),

  // Orders
  listOrders: () => request<Order[]>('/api/orders'),
  createOrder: (input: CreateOrderInput) =>
    request<Order>('/api/orders', {
      method: 'POST',
      body: JSON.stringify(input),
    }),
  voidOrder: (orderId: string, reason: string) =>
    request<Order>(`/api/orders/${orderId}/void`, {
      method: 'POST',
      body: JSON.stringify({ reason }),
    }),

  // Reports & Settings
  getDashboard: (days: 7 | 30 = 7) =>
    request<DashboardSummary>(`/api/reports/dashboard?days=${days}`),
  getSettings: () => request<StoreSettings>('/api/settings'),
  updateSettings: (input: Partial<StoreSettings>) =>
    request<StoreSettings>('/api/settings', {
      method: 'PUT',
      body: JSON.stringify(input),
    }),

  // API Keys
  listApiKeys: () => request<ApiKeyRecord[]>('/api/keys'),
  createApiKey: (input: { name: string; scope: ApiKeyScope }) =>
    request<CreateApiKeyResult>('/api/keys', {
      method: 'POST',
      body: JSON.stringify(input),
    }),
  revokeApiKey: (id: string) =>
    request<{ ok: boolean }>(`/api/keys/${id}`, { method: 'DELETE' }),
};
