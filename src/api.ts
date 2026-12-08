import type {
  AiProvider,
  BarcodeLookupResult,
  BulkCreateProductsResult,
  CreateOrderInput,
  CsvImportResult,
  Customer,
  DashboardSummary,
  DebtPaymentInput,
  DebtTransaction,
  Order,
  ProductWithDetails,
  StockAdjustmentInput,
  StockInInput,
  StockLog,
  StoreSettings,
  UpsertProductInput,
} from '../shared/types.ts';

async function request<T>(url: string, options?: RequestInit): Promise<T> {
  const res = await fetch(url, {
    headers: { 'Content-Type': 'application/json', ...(options?.headers || {}) },
    ...options,
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new Error(data?.error || `Lỗi kết nối (${res.status})`);
  }
  return data as T;
}

export interface BootstrapResponse {
  products: ProductWithDetails[];
  customers: Customer[];
  orders: Order[];
  settings: StoreSettings;
  data_dir?: string;
}

export const api = {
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
  bulkUpdateProducts: (
    ids: string[],
    patch: { category?: string; is_quick_access?: boolean }
  ) =>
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

  // CUPS Thermal Printing
  listPrinters: () =>
    request<{ printers: Array<{ name: string; status: string; isDefault: boolean }> }>(
      '/api/printers'
    ),
  printOrderCups: (orderId: string, printerName?: string) =>
    request<{ ok: boolean; printer: string; jobId: string; heightMm: number }>(
      `/api/orders/${orderId}/print-cups`,
      {
        method: 'POST',
        body: JSON.stringify(printerName ? { printer_name: printerName } : {}),
      }
    ),
  printSampleCups: (printerName?: string) =>
    request<{ ok: boolean; printer: string; jobId: string; heightMm: number }>(
      '/api/print-cups/sample',
      {
        method: 'POST',
        body: JSON.stringify(printerName ? { printer_name: printerName } : {}),
      }
    ),

  exportUrl: (resource: string) => `/api/export/${resource}`,
};
