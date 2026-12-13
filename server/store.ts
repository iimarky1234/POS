import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import {
  addDaysToDateStr,
  daysUntilExpiry,
  formatDateVN,
  getIsoDateVN,
  getTodayVN,
  normalizeVi,
  roundQty,
  roundVND,
} from '../shared/format.ts';
import type {
  Batch,
  BatchAllocation,
  BulkCreateProductsResult,
  CreateOrderInput,
  CsvImportResult,
  Customer,
  DashboardSummary,
  DebtPaymentInput,
  DebtTransaction,
  Order,
  OrderItem,
  Product,
  ProductUnit,
  ProductWithDetails,
  StockAdjustmentInput,
  StockInInput,
  StockLog,
  StoreSettings,
  UpsertProductInput,
} from '../shared/types.ts';
import { parseCsv, readCsvFile, stringifyCsv, withWriteLock, writeCsvAtomic } from './csv.ts';
import { buildSeedData } from './seed.ts';

export const HEADERS = {
  products: [
    'id',
    'sku',
    'barcode',
    'name',
    'category',
    'base_unit',
    'cost_price',
    'sell_price',
    'current_stock',
    'min_stock',
    'nearest_expiry_date',
    'is_quick_access',
    'allow_decimal',
    'created_at',
    'updated_at',
  ],
  product_units: [
    'id',
    'product_id',
    'unit_name',
    'conversion_rate',
    'sell_price',
    'barcode',
  ],
  batches: [
    'id',
    'product_id',
    'batch_code',
    'expiry_date',
    'initial_qty',
    'remaining_qty',
    'cost_price',
    'supplier',
    'received_at',
  ],
  stock_logs: [
    'id',
    'product_id',
    'product_name',
    'type',
    'qty_delta',
    'unit_cost',
    'batch_code',
    'expiry_date',
    'supplier',
    'reason',
    'ref_id',
    'created_at',
  ],
  customers: [
    'id',
    'name',
    'phone',
    'address',
    'total_debt',
    'note',
    'created_at',
    'updated_at',
  ],
  debt_transactions: [
    'id',
    'customer_id',
    'customer_name',
    'type',
    'amount',
    'balance_after',
    'order_id',
    'payment_method',
    'note',
    'created_at',
  ],
  orders: [
    'id',
    'order_code',
    'created_at',
    'customer_id',
    'customer_name',
    'subtotal',
    'discount_type',
    'discount_value',
    'discount_amount',
    'total',
    'payment_method',
    'paid_amount',
    'change_amount',
    'debt_amount',
    'total_cost',
    'profit',
    'status',
    'voided_at',
    'void_reason',
    'note',
  ],
  order_items: [
    'id',
    'order_id',
    'order_code',
    'product_id',
    'product_name',
    'unit_name',
    'conversion_rate',
    'quantity',
    'base_quantity',
    'unit_price',
    'unit_cost',
    'line_total',
    'line_profit',
    'batch_allocations_json',
  ],
  settings: ['key', 'value'],
};

function newId(prefix: string): string {
  return `${prefix}_${crypto.randomUUID().slice(0, 8)}`;
}

export function getDataDir(): string {
  return process.env.POS_DATA_DIR || path.resolve(process.cwd(), 'data');
}

function fileFor(name: keyof typeof HEADERS): string {
  return path.join(getDataDir(), `${name}.csv`);
}

function toBool(v: string): boolean {
  return v === 'true' || v === '1';
}

function toNum(v: string, fallback = 0): number {
  const n = Number(v);
  return Number.isFinite(n) ? n : fallback;
}

function parseProducts(rows: Record<string, string>[]): Product[] {
  return rows.map((r) => ({
    id: r.id,
    sku: r.sku,
    barcode: r.barcode,
    name: r.name,
    category: r.category,
    base_unit: r.base_unit,
    cost_price: toNum(r.cost_price),
    sell_price: toNum(r.sell_price),
    current_stock: roundQty(toNum(r.current_stock)),
    min_stock: toNum(r.min_stock),
    nearest_expiry_date: r.nearest_expiry_date || '',
    is_quick_access: toBool(r.is_quick_access),
    allow_decimal: toBool(r.allow_decimal),
    created_at: r.created_at,
    updated_at: r.updated_at,
  }));
}

function parseUnits(rows: Record<string, string>[]): ProductUnit[] {
  return rows.map((r) => ({
    id: r.id,
    product_id: r.product_id,
    unit_name: r.unit_name,
    conversion_rate: toNum(r.conversion_rate, 1),
    sell_price: toNum(r.sell_price),
    barcode: r.barcode || '',
  }));
}

function parseBatches(rows: Record<string, string>[]): Batch[] {
  return rows.map((r) => ({
    id: r.id,
    product_id: r.product_id,
    batch_code: r.batch_code,
    expiry_date: r.expiry_date || '',
    initial_qty: roundQty(toNum(r.initial_qty)),
    remaining_qty: roundQty(toNum(r.remaining_qty)),
    cost_price: toNum(r.cost_price),
    supplier: r.supplier || '',
    received_at: r.received_at,
  }));
}

function parseStockLogs(rows: Record<string, string>[]): StockLog[] {
  return rows.map((r) => ({
    id: r.id,
    product_id: r.product_id,
    product_name: r.product_name,
    type: r.type as StockLog['type'],
    qty_delta: roundQty(toNum(r.qty_delta)),
    unit_cost: toNum(r.unit_cost),
    batch_code: r.batch_code || '',
    expiry_date: r.expiry_date || '',
    supplier: r.supplier || '',
    reason: r.reason || '',
    ref_id: r.ref_id || '',
    created_at: r.created_at,
  }));
}

function parseCustomers(rows: Record<string, string>[]): Customer[] {
  return rows.map((r) => ({
    id: r.id,
    name: r.name,
    phone: r.phone || '',
    address: r.address || '',
    total_debt: roundVND(toNum(r.total_debt)),
    note: r.note || '',
    created_at: r.created_at,
    updated_at: r.updated_at,
  }));
}

function parseDebtTransactions(rows: Record<string, string>[]): DebtTransaction[] {
  return rows.map((r) => ({
    id: r.id,
    customer_id: r.customer_id,
    customer_name: r.customer_name,
    type: r.type as DebtTransaction['type'],
    amount: roundVND(toNum(r.amount)),
    balance_after: roundVND(toNum(r.balance_after)),
    order_id: r.order_id || '',
    payment_method: r.payment_method || '',
    note: r.note || '',
    created_at: r.created_at,
  }));
}

function parseOrders(rows: Record<string, string>[]): Order[] {
  return rows.map((r) => ({
    id: r.id,
    order_code: r.order_code,
    created_at: r.created_at,
    customer_id: r.customer_id || '',
    customer_name: r.customer_name || 'Khách lẻ',
    subtotal: roundVND(toNum(r.subtotal)),
    discount_type: (r.discount_type as Order['discount_type']) || 'amount',
    discount_value: toNum(r.discount_value),
    discount_amount: roundVND(toNum(r.discount_amount)),
    total: roundVND(toNum(r.total)),
    payment_method: (r.payment_method as Order['payment_method']) || 'cash',
    paid_amount: roundVND(toNum(r.paid_amount)),
    change_amount: roundVND(toNum(r.change_amount)),
    debt_amount: roundVND(toNum(r.debt_amount)),
    total_cost: roundVND(toNum(r.total_cost)),
    profit: roundVND(toNum(r.profit)),
    status: (r.status as Order['status']) || 'completed',
    voided_at: r.voided_at || '',
    void_reason: r.void_reason || '',
    note: r.note || '',
  }));
}

function parseOrderItems(rows: Record<string, string>[]): OrderItem[] {
  return rows.map((r) => {
    let batchAllocations: BatchAllocation[] = [];
    if (r.batch_allocations_json) {
      try {
        batchAllocations = JSON.parse(r.batch_allocations_json);
      } catch {
        batchAllocations = [];
      }
    }
    return {
      id: r.id,
      order_id: r.order_id,
      order_code: r.order_code,
      product_id: r.product_id,
      product_name: r.product_name,
      unit_name: r.unit_name,
      conversion_rate: toNum(r.conversion_rate, 1),
      quantity: roundQty(toNum(r.quantity)),
      base_quantity: roundQty(toNum(r.base_quantity)),
      unit_price: roundVND(toNum(r.unit_price)),
      unit_cost: roundVND(toNum(r.unit_cost)),
      line_total: roundVND(toNum(r.line_total)),
      line_profit: roundVND(toNum(r.line_profit)),
      batch_allocations: batchAllocations,
    };
  });
}

function serializeOrderItems(items: OrderItem[]): Record<string, unknown>[] {
  return items.map((item) => ({
    ...item,
    batch_allocations_json: JSON.stringify(item.batch_allocations || []),
  }));
}

function parseSettings(rows: Record<string, string>[]): StoreSettings {
  const map: Record<string, string> = {};
  for (const r of rows) {
    map[r.key] = r.value;
  }
  const provider = map.search_provider;
  const search_provider: StoreSettings['search_provider'] =
    provider === 'ai' ||
    provider === 'serper' ||
    provider === 'google_cse' ||
    provider === 'openfacts'
      ? provider
      : 'auto';

  const ai_provider: StoreSettings['ai_provider'] =
    map.ai_provider === 'openai_compatible' ? 'openai_compatible' : 'gemini';

  const rawScale = map.ui_scale;
  const ui_scale: StoreSettings['ui_scale'] =
    rawScale === 'small' || rawScale === 'large' ? rawScale : 'medium';

  return {
    store_name: map.store_name || 'Tạp Hóa Minh Anh',
    store_address: map.store_address || '128 Nguyễn Trãi, P.3, Q.5, TP.HCM',
    store_phone: map.store_phone || '0909 888 666',
    receipt_footer: map.receipt_footer || 'Cảm ơn quý khách! Hẹn gặp lại!',
    auto_print_k58: map.auto_print_k58 === 'true',
    cups_printer_name: map.cups_printer_name || '',
    direct_cups_print: map.direct_cups_print === 'true',
    bank_bin: map.bank_bin || '970422',
    bank_account_no: map.bank_account_no || '0909888666',
    bank_account_name: map.bank_account_name || 'NGUYEN MINH ANH',
    search_provider,
    serper_api_key: map.serper_api_key || '',
    google_cse_api_key: map.google_cse_api_key || '',
    google_cse_cx: map.google_cse_cx || '',
    ai_provider,
    ai_api_key: map.ai_api_key || '',
    ai_model: map.ai_model || '',
    ai_base_url: map.ai_base_url || '',
    ui_scale,
  };
}

function serializeSettings(settings: StoreSettings): Record<string, unknown>[] {
  return Object.entries(settings).map(([key, value]) => ({
    key,
    value: String(value),
  }));
}

function syncProductSummary(product: Product, batches: Batch[]): void {
  const prodBatches = batches.filter(
    (b) => b.product_id === product.id && b.remaining_qty > 0
  );
  const dated = prodBatches
    .map((b) => b.expiry_date)
    .filter((d) => Boolean(d))
    .sort();
  product.nearest_expiry_date = dated.length > 0 ? dated[0] : '';
  product.current_stock = roundQty(product.current_stock);
}

function sortBatchesFefo(batches: Batch[]): Batch[] {
  return [...batches].sort((a, b) => {
    if (a.expiry_date && b.expiry_date) {
      const cmp = a.expiry_date.localeCompare(b.expiry_date);
      if (cmp !== 0) return cmp;
    } else if (a.expiry_date && !b.expiry_date) {
      return -1;
    } else if (!a.expiry_date && b.expiry_date) {
      return 1;
    }
    return a.received_at.localeCompare(b.received_at);
  });
}

type TableName = keyof typeof HEADERS;
const TABLE_NAMES = Object.keys(HEADERS) as TableName[];

async function fileExists(filePath: string): Promise<boolean> {
  try {
    await fs.access(filePath);
    return true;
  } catch (err: unknown) {
    if ((err as NodeJS.ErrnoException)?.code === 'ENOENT') {
      return false;
    }
    throw err;
  }
}

async function writeSeedDataUnlocked(): Promise<void> {
  const seed = buildSeedData();
  await writeCsvAtomic(fileFor('products'), HEADERS.products, seed.products as unknown as Record<string, unknown>[]);
  await writeCsvAtomic(fileFor('product_units'), HEADERS.product_units, seed.units as unknown as Record<string, unknown>[]);
  await writeCsvAtomic(fileFor('batches'), HEADERS.batches, seed.batches as unknown as Record<string, unknown>[]);
  await writeCsvAtomic(fileFor('stock_logs'), HEADERS.stock_logs, seed.stockLogs as unknown as Record<string, unknown>[]);
  await writeCsvAtomic(fileFor('customers'), HEADERS.customers, seed.customers as unknown as Record<string, unknown>[]);
  await writeCsvAtomic(fileFor('debt_transactions'), HEADERS.debt_transactions, seed.debtTransactions as unknown as Record<string, unknown>[]);
  await writeCsvAtomic(fileFor('orders'), HEADERS.orders, seed.orders as unknown as Record<string, unknown>[]);
  await writeCsvAtomic(fileFor('order_items'), HEADERS.order_items, serializeOrderItems(seed.orderItems));
  await writeCsvAtomic(fileFor('settings'), HEADERS.settings, serializeSettings(seed.settings));
}

export async function ensureInitialized(): Promise<void> {
  const initialExists = await Promise.all(
    TABLE_NAMES.map((table) => fileExists(fileFor(table)))
  );
  if (initialExists.every(Boolean)) {
    return;
  }

  return withWriteLock(async () => {
    const exists = await Promise.all(
      TABLE_NAMES.map((table) => fileExists(fileFor(table)))
    );
    const missing = TABLE_NAMES.filter((_, i) => !exists[i]);
    if (missing.length === 0) {
      return;
    }
    if (missing.length === TABLE_NAMES.length) {
      await writeSeedDataUnlocked();
      return;
    }
    for (const table of missing) {
      if (table === 'settings') {
        await writeCsvAtomic(
          fileFor('settings'),
          HEADERS.settings,
          serializeSettings(parseSettings([]))
        );
      } else {
        await writeCsvAtomic(fileFor(table), HEADERS[table], []);
      }
    }
  });
}

export async function resetDemoData(): Promise<void> {
  return withWriteLock(() => writeSeedDataUnlocked());
}

export async function getProductsWithDetails(): Promise<ProductWithDetails[]> {
  await ensureInitialized();
  const [prodRows, unitRows, batchRows] = await Promise.all([
    readCsvFile(fileFor('products')),
    readCsvFile(fileFor('product_units')),
    readCsvFile(fileFor('batches')),
  ]);
  const products = parseProducts(prodRows);
  const units = parseUnits(unitRows);
  const batches = parseBatches(batchRows);

  return products.map((p) => ({
    ...p,
    units: units.filter((u) => u.product_id === p.id),
    batches: sortBatchesFefo(batches.filter((b) => b.product_id === p.id && b.remaining_qty > 0)),
  }));
}

export async function getCustomers(): Promise<Customer[]> {
  await ensureInitialized();
  const rows = await readCsvFile(fileFor('customers'));
  return parseCustomers(rows);
}

export async function getOrdersWithItems(): Promise<Order[]> {
  await ensureInitialized();
  const [orderRows, itemRows] = await Promise.all([
    readCsvFile(fileFor('orders')),
    readCsvFile(fileFor('order_items')),
  ]);
  const orders = parseOrders(orderRows);
  const items = parseOrderItems(itemRows);
  return orders
    .map((o) => ({
      ...o,
      items: items.filter((i) => i.order_id === o.id),
    }))
    .sort((a, b) => b.created_at.localeCompare(a.created_at));
}

export async function getSettings(): Promise<StoreSettings> {
  await ensureInitialized();
  const rows = await readCsvFile(fileFor('settings'));
  return parseSettings(rows);
}

export async function updateSettings(partial: Partial<StoreSettings>): Promise<StoreSettings> {
  await ensureInitialized();
  return withWriteLock(async () => {
    const current = parseSettings(await readCsvFile(fileFor('settings')));
    const nextUiScale: StoreSettings['ui_scale'] =
      partial.ui_scale !== undefined
        ? partial.ui_scale === 'small' ||
          partial.ui_scale === 'medium' ||
          partial.ui_scale === 'large'
          ? partial.ui_scale
          : current.ui_scale || 'medium'
        : current.ui_scale;
    const next: StoreSettings = { ...current, ...partial, ui_scale: nextUiScale };
    await writeCsvAtomic(fileFor('settings'), HEADERS.settings, serializeSettings(next));
    return next;
  });
}

export async function getStockLogs(): Promise<StockLog[]> {
  await ensureInitialized();
  const rows = await readCsvFile(fileFor('stock_logs'));
  return parseStockLogs(rows).sort((a, b) => b.created_at.localeCompare(a.created_at));
}

export async function getCustomerDebtTransactions(customerId: string): Promise<DebtTransaction[]> {
  await ensureInitialized();
  const rows = await readCsvFile(fileFor('debt_transactions'));
  return parseDebtTransactions(rows)
    .filter((t) => t.customer_id === customerId)
    .sort((a, b) => b.created_at.localeCompare(a.created_at));
}

export async function createProduct(input: UpsertProductInput): Promise<ProductWithDetails> {
  await ensureInitialized();
  return withWriteLock(async () => {
    const products = parseProducts(await readCsvFile(fileFor('products')));
    const units = parseUnits(await readCsvFile(fileFor('product_units')));
    const batches = parseBatches(await readCsvFile(fileFor('batches')));
    const stockLogs = parseStockLogs(await readCsvFile(fileFor('stock_logs')));

    const now = new Date().toISOString();
    const productId = newId('prod');
    const sku = input.sku?.trim() || `SP${(products.length + 1).toString().padStart(3, '0')}`;
    const initStock = roundQty(input.current_stock ?? 0);

    const product: Product = {
      id: productId,
      sku,
      barcode: input.barcode?.trim() || '',
      name: input.name.trim(),
      category: input.category.trim() || 'Khác',
      base_unit: input.base_unit.trim() || 'Cái',
      cost_price: roundVND(input.cost_price),
      sell_price: roundVND(input.sell_price),
      current_stock: initStock,
      min_stock: roundQty(input.min_stock ?? 5),
      nearest_expiry_date: input.nearest_expiry_date || '',
      is_quick_access: Boolean(input.is_quick_access),
      allow_decimal: Boolean(input.allow_decimal),
      created_at: now,
      updated_at: now,
    };

    const newUnits: ProductUnit[] = (input.units || [])
      .filter((u) => u.unit_name.trim() && u.conversion_rate > 0)
      .map((u) => ({
        id: newId('unit'),
        product_id: productId,
        unit_name: u.unit_name.trim(),
        conversion_rate: roundQty(u.conversion_rate),
        sell_price: roundVND(u.sell_price),
        barcode: u.barcode?.trim() || '',
      }));

    const newBatches: Batch[] = [];
    if (initStock > 0) {
      const batchCode = `LO-${getTodayVN().replace(/-/g, '')}-01`;
      const batch: Batch = {
        id: newId('batch'),
        product_id: productId,
        batch_code: batchCode,
        expiry_date: input.nearest_expiry_date || '',
        initial_qty: initStock,
        remaining_qty: initStock,
        cost_price: product.cost_price,
        supplier: 'Khởi tạo ban đầu',
        received_at: now,
      };
      batches.push(batch);
      newBatches.push(batch);
      stockLogs.push({
        id: newId('log'),
        product_id: productId,
        product_name: product.name,
        type: 'stock_in',
        qty_delta: initStock,
        unit_cost: product.cost_price,
        batch_code: batchCode,
        expiry_date: batch.expiry_date,
        supplier: 'Khởi tạo ban đầu',
        reason: 'Tạo sản phẩm mới',
        ref_id: '',
        created_at: now,
      });
    }

    products.push(product);
    units.push(...newUnits);
    syncProductSummary(product, batches);

    await Promise.all([
      writeCsvAtomic(fileFor('products'), HEADERS.products, products as unknown as Record<string, unknown>[]),
      writeCsvAtomic(fileFor('product_units'), HEADERS.product_units, units as unknown as Record<string, unknown>[]),
      writeCsvAtomic(fileFor('batches'), HEADERS.batches, batches as unknown as Record<string, unknown>[]),
      writeCsvAtomic(fileFor('stock_logs'), HEADERS.stock_logs, stockLogs as unknown as Record<string, unknown>[]),
    ]);

    return { ...product, units: newUnits, batches: newBatches };
  });
}

export async function bulkCreateProducts(
  inputs: UpsertProductInput[]
): Promise<BulkCreateProductsResult> {
  await ensureInitialized();
  return withWriteLock(async () => {
    const products = parseProducts(await readCsvFile(fileFor('products')));
    const units = parseUnits(await readCsvFile(fileFor('product_units')));
    const batches = parseBatches(await readCsvFile(fileFor('batches')));
    const stockLogs = parseStockLogs(await readCsvFile(fileFor('stock_logs')));

    const existingBarcodeOwners = new Map<string, string>();
    for (const p of products) {
      if (p.barcode.trim()) existingBarcodeOwners.set(p.barcode.trim(), p.name);
    }
    const productNames = new Map(products.map((p) => [p.id, p.name]));
    for (const u of units) {
      if (u.barcode.trim()) {
        existingBarcodeOwners.set(u.barcode.trim(), productNames.get(u.product_id) || u.unit_name);
      }
    }

    const usedSkus = new Set(products.map((p) => p.sku.trim().toUpperCase()).filter(Boolean));
    let skuCounter = products.length + 1;
    const allocateSku = () => {
      let candidate = `SP${skuCounter.toString().padStart(3, '0')}`;
      while (usedSkus.has(candidate.toUpperCase())) {
        skuCounter++;
        candidate = `SP${skuCounter.toString().padStart(3, '0')}`;
      }
      usedSkus.add(candidate.toUpperCase());
      skuCounter++;
      return candidate;
    };

    const now = new Date().toISOString();
    const todayPrefix = getTodayVN().replace(/-/g, '');
    const created: ProductWithDetails[] = [];
    const errors: BulkCreateProductsResult['errors'] = [];

    for (let index = 0; index < inputs.length; index++) {
      const input = inputs[index];
      const name = String(input.name || '').trim();
      const baseUnit = String(input.base_unit || '').trim();
      const barcode = String(input.barcode || '').trim();
      const category = String(input.category || '').trim() || 'Khác';
      const sellPrice = roundVND(Number(input.sell_price) || 0);
      const costPrice = roundVND(Math.max(0, Number(input.cost_price) || 0));

      if (!name) {
        errors.push({ index, barcode, name, reason: 'Thiếu tên sản phẩm' });
        continue;
      }
      if (!baseUnit) {
        errors.push({ index, barcode, name, reason: 'Thiếu đơn vị cơ bản' });
        continue;
      }
      if (sellPrice <= 0) {
        errors.push({ index, barcode, name, reason: 'Giá bán phải lớn hơn 0' });
        continue;
      }
      if (barcode && existingBarcodeOwners.has(barcode)) {
        errors.push({
          index,
          barcode,
          name,
          reason: `Trùng mã vạch với "${existingBarcodeOwners.get(barcode)}"`,
        });
        continue;
      }

      const requestedSku = String(input.sku || '').trim();
      const sku =
        requestedSku && !usedSkus.has(requestedSku.toUpperCase())
          ? (usedSkus.add(requestedSku.toUpperCase()), requestedSku)
          : allocateSku();

      const productId = newId('prod');
      const initStock = roundQty(Number(input.current_stock) || 0);
      const product: Product = {
        id: productId,
        sku,
        barcode,
        name,
        category,
        base_unit: baseUnit,
        cost_price: costPrice,
        sell_price: sellPrice,
        current_stock: initStock,
        min_stock: roundQty(Math.max(0, Number(input.min_stock ?? 5))),
        nearest_expiry_date: input.nearest_expiry_date || '',
        is_quick_access: Boolean(input.is_quick_access),
        allow_decimal: Boolean(input.allow_decimal),
        created_at: now,
        updated_at: now,
      };

      const newUnits: ProductUnit[] = (input.units || [])
        .filter((u) => u.unit_name?.trim() && u.conversion_rate > 0)
        .map((u) => ({
          id: newId('unit'),
          product_id: productId,
          unit_name: u.unit_name.trim(),
          conversion_rate: roundQty(u.conversion_rate),
          sell_price: roundVND(u.sell_price),
          barcode: u.barcode?.trim() || '',
        }));

      const newBatches: Batch[] = [];
      if (initStock > 0) {
        const batchCode = `LO-${todayPrefix}-${(index + 1).toString().padStart(2, '0')}`;
        const batch: Batch = {
          id: newId('batch'),
          product_id: productId,
          batch_code: batchCode,
          expiry_date: product.nearest_expiry_date,
          initial_qty: initStock,
          remaining_qty: initStock,
          cost_price: product.cost_price,
          supplier: 'Khởi tạo ban đầu',
          received_at: now,
        };
        batches.push(batch);
        newBatches.push(batch);
        stockLogs.push({
          id: newId('log'),
          product_id: productId,
          product_name: product.name,
          type: 'stock_in',
          qty_delta: initStock,
          unit_cost: product.cost_price,
          batch_code: batchCode,
          expiry_date: batch.expiry_date,
          supplier: 'Khởi tạo ban đầu',
          reason: 'Tạo sản phẩm mới (nhập hàng loạt)',
          ref_id: '',
          created_at: now,
        });
      }

      products.push(product);
      units.push(...newUnits);
      syncProductSummary(product, batches);
      if (barcode) existingBarcodeOwners.set(barcode, product.name);
      for (const u of newUnits) {
        if (u.barcode) existingBarcodeOwners.set(u.barcode, product.name);
      }
      created.push({ ...product, units: newUnits, batches: newBatches });
    }

    if (created.length > 0) {
      await Promise.all([
        writeCsvAtomic(fileFor('products'), HEADERS.products, products as unknown as Record<string, unknown>[]),
        writeCsvAtomic(fileFor('product_units'), HEADERS.product_units, units as unknown as Record<string, unknown>[]),
        writeCsvAtomic(fileFor('batches'), HEADERS.batches, batches as unknown as Record<string, unknown>[]),
        writeCsvAtomic(fileFor('stock_logs'), HEADERS.stock_logs, stockLogs as unknown as Record<string, unknown>[]),
      ]);
    }

    return { created, errors };
  });
}

export async function updateProduct(
  productId: string,
  input: UpsertProductInput
): Promise<ProductWithDetails> {
  await ensureInitialized();
  return withWriteLock(async () => {
    const products = parseProducts(await readCsvFile(fileFor('products')));
    const units = parseUnits(await readCsvFile(fileFor('product_units')));
    const batches = parseBatches(await readCsvFile(fileFor('batches')));

    const product = products.find((p) => p.id === productId);
    if (!product) {
      throw new Error('Không tìm thấy sản phẩm.');
    }

    product.sku = input.sku?.trim() || product.sku;
    product.barcode = input.barcode?.trim() || '';
    product.name = input.name.trim();
    product.category = input.category.trim() || product.category;
    product.base_unit = input.base_unit.trim() || product.base_unit;
    product.cost_price = roundVND(input.cost_price);
    product.sell_price = roundVND(input.sell_price);
    product.min_stock = roundQty(input.min_stock);
    product.is_quick_access = Boolean(input.is_quick_access);
    product.allow_decimal = Boolean(input.allow_decimal);
    product.updated_at = new Date().toISOString();

    const remainingUnits = units.filter((u) => u.product_id !== productId);
    const updatedUnits: ProductUnit[] = (input.units || [])
      .filter((u) => u.unit_name.trim() && u.conversion_rate > 0)
      .map((u) => ({
        id: u.id || newId('unit'),
        product_id: productId,
        unit_name: u.unit_name.trim(),
        conversion_rate: roundQty(u.conversion_rate),
        sell_price: roundVND(u.sell_price),
        barcode: u.barcode?.trim() || '',
      }));

    remainingUnits.push(...updatedUnits);
    syncProductSummary(product, batches);

    await Promise.all([
      writeCsvAtomic(fileFor('products'), HEADERS.products, products as unknown as Record<string, unknown>[]),
      writeCsvAtomic(fileFor('product_units'), HEADERS.product_units, remainingUnits as unknown as Record<string, unknown>[]),
    ]);

    return {
      ...product,
      units: updatedUnits,
      batches: sortBatchesFefo(batches.filter((b) => b.product_id === productId && b.remaining_qty > 0)),
    };
  });
}

export async function deleteProduct(productId: string): Promise<void> {
  await ensureInitialized();
  return withWriteLock(async () => {
    const products = parseProducts(await readCsvFile(fileFor('products')));
    const units = parseUnits(await readCsvFile(fileFor('product_units')));
    const batches = parseBatches(await readCsvFile(fileFor('batches')));

    const nextProducts = products.filter((p) => p.id !== productId);
    if (nextProducts.length === products.length) {
      throw new Error('Không tìm thấy sản phẩm.');
    }
    const nextUnits = units.filter((u) => u.product_id !== productId);
    const nextBatches = batches.filter((b) => b.product_id !== productId);

    await Promise.all([
      writeCsvAtomic(fileFor('products'), HEADERS.products, nextProducts as unknown as Record<string, unknown>[]),
      writeCsvAtomic(fileFor('product_units'), HEADERS.product_units, nextUnits as unknown as Record<string, unknown>[]),
      writeCsvAtomic(fileFor('batches'), HEADERS.batches, nextBatches as unknown as Record<string, unknown>[]),
    ]);
  });
}

export async function bulkDeleteProducts(productIds: string[]): Promise<{ deleted: number }> {
  await ensureInitialized();
  return withWriteLock(async () => {
    const idSet = new Set(productIds.filter(Boolean));
    if (idSet.size === 0) {
      throw new Error('Chưa chọn sản phẩm nào để xóa.');
    }
    const products = parseProducts(await readCsvFile(fileFor('products')));
    const units = parseUnits(await readCsvFile(fileFor('product_units')));
    const batches = parseBatches(await readCsvFile(fileFor('batches')));

    const nextProducts = products.filter((p) => !idSet.has(p.id));
    const deleted = products.length - nextProducts.length;
    if (deleted === 0) {
      throw new Error('Không tìm thấy sản phẩm nào khớp để xóa.');
    }

    const nextUnits = units.filter((u) => !idSet.has(u.product_id));
    const nextBatches = batches.filter((b) => !idSet.has(b.product_id));

    await Promise.all([
      writeCsvAtomic(fileFor('products'), HEADERS.products, nextProducts as unknown as Record<string, unknown>[]),
      writeCsvAtomic(fileFor('product_units'), HEADERS.product_units, nextUnits as unknown as Record<string, unknown>[]),
      writeCsvAtomic(fileFor('batches'), HEADERS.batches, nextBatches as unknown as Record<string, unknown>[]),
    ]);
    return { deleted };
  });
}

export async function bulkUpdateProducts(
  productIds: string[],
  patch: { category?: string; is_quick_access?: boolean }
): Promise<{ updated: number }> {
  await ensureInitialized();
  return withWriteLock(async () => {
    const idSet = new Set(productIds.filter(Boolean));
    if (idSet.size === 0) {
      throw new Error('Chưa chọn sản phẩm nào để cập nhật.');
    }
    const products = parseProducts(await readCsvFile(fileFor('products')));
    const now = new Date().toISOString();
    let updated = 0;

    for (const p of products) {
      if (!idSet.has(p.id)) continue;
      if (typeof patch.category === 'string' && patch.category.trim()) {
        p.category = patch.category.trim();
      }
      if (typeof patch.is_quick_access === 'boolean') {
        p.is_quick_access = patch.is_quick_access;
      }
      p.updated_at = now;
      updated++;
    }

    if (updated === 0) {
      throw new Error('Không tìm thấy sản phẩm nào khớp để cập nhật.');
    }

    await writeCsvAtomic(
      fileFor('products'),
      HEADERS.products,
      products as unknown as Record<string, unknown>[]
    );
    return { updated };
  });
}

export async function stockInProduct(
  productId: string,
  input: StockInInput
): Promise<ProductWithDetails> {
  await ensureInitialized();
  return withWriteLock(async () => {
    if (input.quantity <= 0) {
      throw new Error('Số lượng nhập phải lớn hơn 0.');
    }
    const products = parseProducts(await readCsvFile(fileFor('products')));
    const units = parseUnits(await readCsvFile(fileFor('product_units')));
    const batches = parseBatches(await readCsvFile(fileFor('batches')));
    const stockLogs = parseStockLogs(await readCsvFile(fileFor('stock_logs')));

    const product = products.find((p) => p.id === productId);
    if (!product) throw new Error('Không tìm thấy sản phẩm.');

    let conversionRate = 1;
    if (input.unit_name && input.unit_name !== product.base_unit) {
      const matched = units.find(
        (u) => u.product_id === productId && u.unit_name === input.unit_name
      );
      if (matched) conversionRate = matched.conversion_rate;
    }

    const addedBaseQty = roundQty(input.quantity * conversionRate);
    const baseUnitCost = roundVND(input.unit_cost / conversionRate);

    const oldStock = product.current_stock;
    const oldCost = product.cost_price;

    if (oldStock > 0) {
      product.cost_price = roundVND(
        (oldStock * oldCost + addedBaseQty * baseUnitCost) / (oldStock + addedBaseQty)
      );
    } else {
      product.cost_price = baseUnitCost;
    }

    const deficit = oldStock < 0 ? Math.abs(oldStock) : 0;
    const batchRemaining = roundQty(Math.max(0, addedBaseQty - deficit));
    product.current_stock = roundQty(oldStock + addedBaseQty);
    const now = new Date().toISOString();
    product.updated_at = now;

    const batchCode =
      input.batch_code?.trim() ||
      `LO-${getTodayVN().replace(/-/g, '')}-${(batches.filter((b) => b.product_id === productId).length + 1)
        .toString()
        .padStart(2, '0')}`;

    const newBatch: Batch = {
      id: newId('batch'),
      product_id: productId,
      batch_code: batchCode,
      expiry_date: input.expiry_date || '',
      initial_qty: addedBaseQty,
      remaining_qty: batchRemaining,
      cost_price: baseUnitCost,
      supplier: input.supplier?.trim() || '',
      received_at: now,
    };
    batches.push(newBatch);
    syncProductSummary(product, batches);

    stockLogs.push({
      id: newId('log'),
      product_id: productId,
      product_name: product.name,
      type: 'stock_in',
      qty_delta: addedBaseQty,
      unit_cost: baseUnitCost,
      batch_code: batchCode,
      expiry_date: newBatch.expiry_date,
      supplier: newBatch.supplier,
      reason: input.note?.trim() || 'Nhập hàng từ nhà cung cấp',
      ref_id: newBatch.id,
      created_at: now,
    });

    await Promise.all([
      writeCsvAtomic(fileFor('products'), HEADERS.products, products as unknown as Record<string, unknown>[]),
      writeCsvAtomic(fileFor('batches'), HEADERS.batches, batches as unknown as Record<string, unknown>[]),
      writeCsvAtomic(fileFor('stock_logs'), HEADERS.stock_logs, stockLogs as unknown as Record<string, unknown>[]),
    ]);

    return {
      ...product,
      units: units.filter((u) => u.product_id === productId),
      batches: sortBatchesFefo(batches.filter((b) => b.product_id === productId && b.remaining_qty > 0)),
    };
  });
}

export async function adjustProductStock(
  productId: string,
  input: StockAdjustmentInput
): Promise<ProductWithDetails> {
  await ensureInitialized();
  return withWriteLock(async () => {
    const products = parseProducts(await readCsvFile(fileFor('products')));
    const units = parseUnits(await readCsvFile(fileFor('product_units')));
    const batches = parseBatches(await readCsvFile(fileFor('batches')));
    const stockLogs = parseStockLogs(await readCsvFile(fileFor('stock_logs')));

    const product = products.find((p) => p.id === productId);
    if (!product) throw new Error('Không tìm thấy sản phẩm.');

    const targetStock = roundQty(input.new_stock);
    const delta = roundQty(targetStock - product.current_stock);
    if (delta === 0) {
      return {
        ...product,
        units: units.filter((u) => u.product_id === productId),
        batches: sortBatchesFefo(batches.filter((b) => b.product_id === productId && b.remaining_qty > 0)),
      };
    }

    const now = new Date().toISOString();

    if (delta < 0) {
      let toDeduct = Math.abs(delta);
      const prodBatches = sortBatchesFefo(
        batches.filter((b) => b.product_id === productId && b.remaining_qty > 0)
      );
      for (const b of prodBatches) {
        if (toDeduct <= 0) break;
        const take = roundQty(Math.min(b.remaining_qty, toDeduct));
        b.remaining_qty = roundQty(b.remaining_qty - take);
        toDeduct = roundQty(toDeduct - take);
      }
    } else {
      const deficit = product.current_stock < 0 ? Math.abs(product.current_stock) : 0;
      const addToBatch = roundQty(Math.max(0, delta - deficit));
      if (addToBatch > 0) {
        batches.push({
          id: newId('batch'),
          product_id: productId,
          batch_code: `KK-${getTodayVN().replace(/-/g, '')}`,
          expiry_date: input.expiry_date || product.nearest_expiry_date || '',
          initial_qty: addToBatch,
          remaining_qty: addToBatch,
          cost_price: product.cost_price,
          supplier: 'Kiểm kho',
          received_at: now,
        });
      }
    }

    product.current_stock = targetStock;
    product.updated_at = now;
    syncProductSummary(product, batches);

    stockLogs.push({
      id: newId('log'),
      product_id: productId,
      product_name: product.name,
      type: 'adjustment',
      qty_delta: delta,
      unit_cost: product.cost_price,
      batch_code: '',
      expiry_date: input.expiry_date || '',
      supplier: '',
      reason: input.reason?.trim() || 'Kiểm kho điều chỉnh',
      ref_id: '',
      created_at: now,
    });

    await Promise.all([
      writeCsvAtomic(fileFor('products'), HEADERS.products, products as unknown as Record<string, unknown>[]),
      writeCsvAtomic(fileFor('batches'), HEADERS.batches, batches as unknown as Record<string, unknown>[]),
      writeCsvAtomic(fileFor('stock_logs'), HEADERS.stock_logs, stockLogs as unknown as Record<string, unknown>[]),
    ]);

    return {
      ...product,
      units: units.filter((u) => u.product_id === productId),
      batches: sortBatchesFefo(batches.filter((b) => b.product_id === productId && b.remaining_qty > 0)),
    };
  });
}

export async function createCustomer(input: {
  name: string;
  phone?: string;
  address?: string;
  note?: string;
}): Promise<Customer> {
  await ensureInitialized();
  return withWriteLock(async () => {
    if (!input.name.trim()) throw new Error('Vui lòng nhập tên khách hàng.');
    const customers = parseCustomers(await readCsvFile(fileFor('customers')));
    const now = new Date().toISOString();
    const customer: Customer = {
      id: newId('cust'),
      name: input.name.trim(),
      phone: input.phone?.trim() || '',
      address: input.address?.trim() || '',
      total_debt: 0,
      note: input.note?.trim() || '',
      created_at: now,
      updated_at: now,
    };
    customers.push(customer);
    await writeCsvAtomic(
      fileFor('customers'),
      HEADERS.customers,
      customers as unknown as Record<string, unknown>[]
    );
    return customer;
  });
}

export async function updateCustomer(
  customerId: string,
  input: { name: string; phone?: string; address?: string; note?: string }
): Promise<Customer> {
  await ensureInitialized();
  return withWriteLock(async () => {
    const customers = parseCustomers(await readCsvFile(fileFor('customers')));
    const customer = customers.find((c) => c.id === customerId);
    if (!customer) throw new Error('Không tìm thấy khách hàng.');
    customer.name = input.name.trim() || customer.name;
    customer.phone = input.phone?.trim() || '';
    customer.address = input.address?.trim() || '';
    customer.note = input.note?.trim() || '';
    customer.updated_at = new Date().toISOString();
    await writeCsvAtomic(
      fileFor('customers'),
      HEADERS.customers,
      customers as unknown as Record<string, unknown>[]
    );
    return customer;
  });
}

export async function deleteCustomer(customerId: string): Promise<void> {
  await ensureInitialized();
  return withWriteLock(async () => {
    const customers = parseCustomers(await readCsvFile(fileFor('customers')));
    const txns = parseDebtTransactions(await readCsvFile(fileFor('debt_transactions')));

    const nextCustomers = customers.filter((c) => c.id !== customerId);
    if (nextCustomers.length === customers.length) {
      throw new Error('Không tìm thấy khách hàng.');
    }
    const nextTxns = txns.filter((t) => t.customer_id !== customerId);

    await Promise.all([
      writeCsvAtomic(
        fileFor('customers'),
        HEADERS.customers,
        nextCustomers as unknown as Record<string, unknown>[]
      ),
      writeCsvAtomic(
        fileFor('debt_transactions'),
        HEADERS.debt_transactions,
        nextTxns as unknown as Record<string, unknown>[]
      ),
    ]);
  });
}

export async function recordDebtPayment(
  customerId: string,
  input: DebtPaymentInput
): Promise<{ customer: Customer; transaction: DebtTransaction }> {
  await ensureInitialized();
  return withWriteLock(async () => {
    const amount = roundVND(input.amount);
    if (amount <= 0) throw new Error('Số tiền thu nợ phải lớn hơn 0.');

    const customers = parseCustomers(await readCsvFile(fileFor('customers')));
    const txns = parseDebtTransactions(await readCsvFile(fileFor('debt_transactions')));

    const customer = customers.find((c) => c.id === customerId);
    if (!customer) throw new Error('Không tìm thấy khách hàng.');
    if (customer.total_debt <= 0) throw new Error('Khách hàng này hiện không có dư nợ.');

    const applied = Math.min(amount, customer.total_debt);
    const now = new Date().toISOString();
    customer.total_debt = roundVND(customer.total_debt - applied);
    customer.updated_at = now;

    const txn: DebtTransaction = {
      id: newId('debt'),
      customer_id: customer.id,
      customer_name: customer.name,
      type: 'payment',
      amount: applied,
      balance_after: customer.total_debt,
      order_id: '',
      payment_method: input.payment_method || 'cash',
      note: input.note?.trim() || 'Thu nợ khách hàng',
      created_at: now,
    };
    txns.push(txn);

    await Promise.all([
      writeCsvAtomic(fileFor('customers'), HEADERS.customers, customers as unknown as Record<string, unknown>[]),
      writeCsvAtomic(fileFor('debt_transactions'), HEADERS.debt_transactions, txns as unknown as Record<string, unknown>[]),
    ]);

    return { customer, transaction: txn };
  });
}

export async function createOrder(input: CreateOrderInput): Promise<Order> {
  await ensureInitialized();
  return withWriteLock(async () => {
    if (!input.items || input.items.length === 0) {
      throw new Error('Giỏ hàng đang trống.');
    }

    const products = parseProducts(await readCsvFile(fileFor('products')));
    const units = parseUnits(await readCsvFile(fileFor('product_units')));
    const batches = parseBatches(await readCsvFile(fileFor('batches')));
    const stockLogs = parseStockLogs(await readCsvFile(fileFor('stock_logs')));
    const customers = parseCustomers(await readCsvFile(fileFor('customers')));
    const debtTxns = parseDebtTransactions(await readCsvFile(fileFor('debt_transactions')));
    const orders = parseOrders(await readCsvFile(fileFor('orders')));
    const orderItems = parseOrderItems(await readCsvFile(fileFor('order_items')));

    const now = new Date().toISOString();
    const todayCompact = getTodayVN().replace(/-/g, '').slice(2);
    const todayOrdersCount = orders.filter(
      (o) => getIsoDateVN(o.created_at) === getTodayVN()
    ).length;
    const orderCode = `HD${todayCompact}-${(todayOrdersCount + 1).toString().padStart(3, '0')}`;
    const orderId = newId('ord');

    let customer: Customer | undefined;
    if (input.customer_id) {
      customer = customers.find((c) => c.id === input.customer_id);
      if (!customer) throw new Error('Không tìm thấy khách hàng.');
    }

    let subtotal = 0;
    let totalCost = 0;
    const createdItems: OrderItem[] = [];

    for (const itemIn of input.items) {
      const product = products.find((p) => p.id === itemIn.product_id);
      if (!product) throw new Error(`Không tìm thấy sản phẩm (${itemIn.product_id}).`);
      const qty = roundQty(itemIn.quantity);
      if (qty <= 0) throw new Error(`Số lượng không hợp lệ cho ${product.name}.`);

      let conversionRate = 1;
      let defaultUnitPrice = product.sell_price;
      const unitName = itemIn.unit_name || product.base_unit;

      if (unitName !== product.base_unit) {
        const matchedUnit = units.find(
          (u) => u.product_id === product.id && u.unit_name === unitName
        );
        if (!matchedUnit) {
          throw new Error(`Đơn vị "${unitName}" không tồn tại cho ${product.name}.`);
        }
        conversionRate = matchedUnit.conversion_rate;
        defaultUnitPrice = matchedUnit.sell_price;
      }

      const unitPrice = roundVND(itemIn.unit_price ?? defaultUnitPrice);
      const baseQuantity = roundQty(qty * conversionRate);
      const lineTotal = roundVND(qty * unitPrice);

      // FEFO batch deduction (allows negative stock if batches run out)
      let remainingToDeduct = baseQuantity;
      const allocations: BatchAllocation[] = [];
      let itemTotalCost = 0;

      const eligibleBatches = sortBatchesFefo(
        batches.filter((b) => b.product_id === product.id && b.remaining_qty > 0)
      );

      for (const batch of eligibleBatches) {
        if (remainingToDeduct <= 0) break;
        const take = roundQty(Math.min(batch.remaining_qty, remainingToDeduct));
        batch.remaining_qty = roundQty(batch.remaining_qty - take);
        remainingToDeduct = roundQty(remainingToDeduct - take);
        allocations.push({
          batch_id: batch.id,
          batch_code: batch.batch_code,
          qty: take,
          cost_price: batch.cost_price,
        });
        itemTotalCost += take * batch.cost_price;
      }

      if (remainingToDeduct > 0) {
        itemTotalCost += remainingToDeduct * product.cost_price;
      }

      product.current_stock = roundQty(product.current_stock - baseQuantity);
      product.updated_at = now;
      syncProductSummary(product, batches);

      const roundedItemCost = roundVND(itemTotalCost);
      const unitCost = baseQuantity > 0 ? roundVND(roundedItemCost / qty) : 0;
      const lineProfit = roundVND(lineTotal - roundedItemCost);

      subtotal += lineTotal;
      totalCost += roundedItemCost;

      createdItems.push({
        id: newId('item'),
        order_id: orderId,
        order_code: orderCode,
        product_id: product.id,
        product_name: product.name,
        unit_name: unitName,
        conversion_rate: conversionRate,
        quantity: qty,
        base_quantity: baseQuantity,
        unit_price: unitPrice,
        unit_cost: unitCost,
        line_total: lineTotal,
        line_profit: lineProfit,
        batch_allocations: allocations,
      });

      stockLogs.push({
        id: newId('log'),
        product_id: product.id,
        product_name: product.name,
        type: 'sale',
        qty_delta: -baseQuantity,
        unit_cost: product.cost_price,
        batch_code: allocations.map((a) => a.batch_code).join(', '),
        expiry_date: '',
        supplier: '',
        reason: `Bán đơn ${orderCode} (${qty} ${unitName})`,
        ref_id: orderId,
        created_at: now,
      });
    }

    const discountType = input.discount_type || 'amount';
    const discountValue = Math.max(0, input.discount_value || 0);
    let discountAmount =
      discountType === 'percent'
        ? roundVND((subtotal * Math.min(100, discountValue)) / 100)
        : roundVND(discountValue);
    discountAmount = Math.min(subtotal, Math.max(0, discountAmount));

    const total = roundVND(subtotal - discountAmount);
    const paidInput = Math.max(0, roundVND(input.paid_amount));

    let paidAmount = paidInput;
    let changeAmount = 0;
    let debtAmount = 0;

    if (input.payment_method === 'cash') {
      if (paidInput >= total) {
        changeAmount = roundVND(paidInput - total);
        paidAmount = paidInput;
      } else {
        debtAmount = roundVND(total - paidInput);
      }
    } else if (input.payment_method === 'transfer') {
      paidAmount = paidInput > 0 ? Math.min(paidInput, total) : total;
      debtAmount = roundVND(total - paidAmount);
    } else if (input.payment_method === 'debt' || input.payment_method === 'mixed') {
      paidAmount = Math.min(paidInput, total);
      debtAmount = roundVND(total - paidAmount);
    }

    if (debtAmount > 0 && !customer) {
      throw new Error('Vui lòng chọn khách hàng để ghi nợ.');
    }

    if (debtAmount > 0 && customer) {
      customer.total_debt = roundVND(customer.total_debt + debtAmount);
      customer.updated_at = now;
      debtTxns.push({
        id: newId('debt'),
        customer_id: customer.id,
        customer_name: customer.name,
        type: 'credit_sale',
        amount: debtAmount,
        balance_after: customer.total_debt,
        order_id: orderId,
        payment_method: input.payment_method,
        note: `Ghi nợ đơn ${orderCode}`,
        created_at: now,
      });
    }

    const profit = roundVND(total - totalCost);

    const order: Order = {
      id: orderId,
      order_code: orderCode,
      created_at: now,
      customer_id: customer?.id || '',
      customer_name: customer?.name || 'Khách lẻ',
      subtotal,
      discount_type: discountType,
      discount_value: discountValue,
      discount_amount: discountAmount,
      total,
      payment_method: input.payment_method,
      paid_amount: paidAmount,
      change_amount: changeAmount,
      debt_amount: debtAmount,
      total_cost: totalCost,
      profit,
      status: 'completed',
      voided_at: '',
      void_reason: '',
      note: input.note?.trim() || '',
    };

    orders.push(order);
    orderItems.push(...createdItems);

    await Promise.all([
      writeCsvAtomic(fileFor('products'), HEADERS.products, products as unknown as Record<string, unknown>[]),
      writeCsvAtomic(fileFor('batches'), HEADERS.batches, batches as unknown as Record<string, unknown>[]),
      writeCsvAtomic(fileFor('stock_logs'), HEADERS.stock_logs, stockLogs as unknown as Record<string, unknown>[]),
      writeCsvAtomic(fileFor('customers'), HEADERS.customers, customers as unknown as Record<string, unknown>[]),
      writeCsvAtomic(fileFor('debt_transactions'), HEADERS.debt_transactions, debtTxns as unknown as Record<string, unknown>[]),
      writeCsvAtomic(fileFor('orders'), HEADERS.orders, orders as unknown as Record<string, unknown>[]),
      writeCsvAtomic(fileFor('order_items'), HEADERS.order_items, serializeOrderItems(orderItems)),
    ]);

    return { ...order, items: createdItems };
  });
}

export async function voidOrder(orderId: string, reason: string): Promise<Order> {
  await ensureInitialized();
  return withWriteLock(async () => {
    const orders = parseOrders(await readCsvFile(fileFor('orders')));
    const orderItems = parseOrderItems(await readCsvFile(fileFor('order_items')));
    const products = parseProducts(await readCsvFile(fileFor('products')));
    const batches = parseBatches(await readCsvFile(fileFor('batches')));
    const stockLogs = parseStockLogs(await readCsvFile(fileFor('stock_logs')));
    const customers = parseCustomers(await readCsvFile(fileFor('customers')));
    const debtTxns = parseDebtTransactions(await readCsvFile(fileFor('debt_transactions')));

    const order = orders.find((o) => o.id === orderId);
    if (!order) throw new Error('Không tìm thấy đơn hàng.');
    if (order.status === 'voided') throw new Error('Đơn hàng này đã được hủy trước đó.');

    const now = new Date().toISOString();
    order.status = 'voided';
    order.voided_at = now;
    order.void_reason = reason?.trim() || 'Hủy đơn hàng';

    const items = orderItems.filter((i) => i.order_id === order.id);

    for (const item of items) {
      const product = products.find((p) => p.id === item.product_id);
      if (!product) continue;

      for (const alloc of item.batch_allocations || []) {
        const batch = batches.find((b) => b.id === alloc.batch_id);
        if (batch) {
          batch.remaining_qty = roundQty(batch.remaining_qty + alloc.qty);
        }
      }

      product.current_stock = roundQty(product.current_stock + item.base_quantity);
      product.updated_at = now;
      syncProductSummary(product, batches);

      stockLogs.push({
        id: newId('log'),
        product_id: product.id,
        product_name: product.name,
        type: 'void_sale',
        qty_delta: item.base_quantity,
        unit_cost: product.cost_price,
        batch_code: (item.batch_allocations || []).map((a) => a.batch_code).join(', '),
        expiry_date: '',
        supplier: '',
        reason: `Hoàn kho hủy đơn ${order.order_code}: ${order.void_reason}`,
        ref_id: order.id,
        created_at: now,
      });
    }

    if (order.debt_amount > 0 && order.customer_id) {
      const customer = customers.find((c) => c.id === order.customer_id);
      if (customer) {
        const reversed = Math.min(customer.total_debt, order.debt_amount);
        customer.total_debt = roundVND(customer.total_debt - reversed);
        customer.updated_at = now;
        debtTxns.push({
          id: newId('debt'),
          customer_id: customer.id,
          customer_name: customer.name,
          type: 'void_reversal',
          amount: reversed,
          balance_after: customer.total_debt,
          order_id: order.id,
          payment_method: order.payment_method,
          note: `Hoàn nợ hủy đơn ${order.order_code}`,
          created_at: now,
        });
      }
    }

    await Promise.all([
      writeCsvAtomic(fileFor('orders'), HEADERS.orders, orders as unknown as Record<string, unknown>[]),
      writeCsvAtomic(fileFor('products'), HEADERS.products, products as unknown as Record<string, unknown>[]),
      writeCsvAtomic(fileFor('batches'), HEADERS.batches, batches as unknown as Record<string, unknown>[]),
      writeCsvAtomic(fileFor('stock_logs'), HEADERS.stock_logs, stockLogs as unknown as Record<string, unknown>[]),
      writeCsvAtomic(fileFor('customers'), HEADERS.customers, customers as unknown as Record<string, unknown>[]),
      writeCsvAtomic(fileFor('debt_transactions'), HEADERS.debt_transactions, debtTxns as unknown as Record<string, unknown>[]),
    ]);

    return { ...order, items };
  });
}

export async function getDashboardSummary(days: number = 7): Promise<DashboardSummary> {
  await ensureInitialized();
  const [products, customers, orders, orderItems] = await Promise.all([
    readCsvFile(fileFor('products')).then(parseProducts),
    readCsvFile(fileFor('customers')).then(parseCustomers),
    readCsvFile(fileFor('orders')).then(parseOrders),
    readCsvFile(fileFor('order_items')).then(parseOrderItems),
  ]);

  const today = getTodayVN();
  const completedOrders = orders.filter((o) => o.status === 'completed');
  const todayOrders = completedOrders.filter((o) => getIsoDateVN(o.created_at) === today);

  const today_revenue = todayOrders.reduce((sum, o) => sum + o.total, 0);
  const today_profit = todayOrders.reduce((sum, o) => sum + o.profit, 0);

  const total_debt = customers.reduce((sum, c) => sum + c.total_debt, 0);
  const debt_customers_count = customers.filter((c) => c.total_debt > 0).length;

  const expiring_soon_count = products.filter((p) => {
    const d = daysUntilExpiry(p.nearest_expiry_date, today);
    return d !== null && d <= 30;
  }).length;

  const low_stock_count = products.filter(
    (p) => p.current_stock <= p.min_stock
  ).length;

  const chartDays = days === 30 ? 30 : 7;
  const chart: DashboardSummary['chart'] = [];
  for (let i = chartDays - 1; i >= 0; i--) {
    const dateStr = addDaysToDateStr(today, -i);
    const dayOrders = completedOrders.filter(
      (o) => getIsoDateVN(o.created_at) === dateStr
    );
    chart.push({
      date: dateStr,
      label: formatDateVN(dateStr).slice(0, 5),
      revenue: dayOrders.reduce((s, o) => s + o.total, 0),
      profit: dayOrders.reduce((s, o) => s + o.profit, 0),
      orders: dayOrders.length,
    });
  }

  const completedOrderIds = new Set(completedOrders.map((o) => o.id));
  const productMap = new Map(products.map((p) => [p.id, p]));
  const topMap = new Map<
    string,
    {
      product_id: string;
      product_name: string;
      base_unit: string;
      total_qty: number;
      total_revenue: number;
      total_profit: number;
    }
  >();

  for (const item of orderItems) {
    if (!completedOrderIds.has(item.order_id)) continue;
    const existing = topMap.get(item.product_id) || {
      product_id: item.product_id,
      product_name: item.product_name,
      base_unit: productMap.get(item.product_id)?.base_unit || item.unit_name,
      total_qty: 0,
      total_revenue: 0,
      total_profit: 0,
    };
    existing.total_qty = roundQty(existing.total_qty + item.base_quantity);
    existing.total_revenue = roundVND(existing.total_revenue + item.line_total);
    existing.total_profit = roundVND(existing.total_profit + item.line_profit);
    topMap.set(item.product_id, existing);
  }

  const top_products = Array.from(topMap.values())
    .sort((a, b) => b.total_revenue - a.total_revenue)
    .slice(0, 8);

  return {
    today_revenue,
    today_profit,
    today_orders: todayOrders.length,
    total_debt,
    debt_customers_count,
    expiring_soon_count,
    low_stock_count,
    chart,
    top_products,
  };
}

function parseVndImport(raw: string): number {
  const cleaned = (raw || '')
    .replace(/₫|vnd|đ/gi, '')
    .replace(/\s+/g, '')
    .replace(/[.,]/g, '');
  if (!cleaned) return 0;
  const n = Number(cleaned);
  return Number.isFinite(n) && n >= 0 ? roundVND(n) : 0;
}

function parseQtyImport(raw: string, fallback = 0): number {
  const cleaned = (raw || '').trim().replace(',', '.');
  if (!cleaned) return fallback;
  const n = Number(cleaned);
  return Number.isFinite(n) ? roundQty(n) : fallback;
}

function parseBoolImport(raw: string): boolean {
  const v = normalizeVi(raw || '');
  return v === 'true' || v === '1' || v === 'co' || v === 'yes' || v === 'x';
}

function parseDateImport(raw: string): string {
  const s = (raw || '').trim();
  if (!s) return '';
  if (/^\d{4}-\d{2}-\d{2}$/.test(s)) return s;
  const m = s.match(/^(\d{1,2})[/\-.](\d{1,2})[/\-.](\d{4})$/);
  if (m) {
    const [, dd, mm, yyyy] = m;
    return `${yyyy}-${mm.padStart(2, '0')}-${dd.padStart(2, '0')}`;
  }
  return '';
}

function pickCol(row: Record<string, string>, aliases: string[]): string {
  for (const [k, v] of Object.entries(row)) {
    if (aliases.includes(normalizeVi(k))) {
      return (v ?? '').trim();
    }
  }
  return '';
}

export async function importProductsCsv(
  csvContent: string,
  mode: 'upsert' | 'skip_existing' = 'upsert'
): Promise<CsvImportResult> {
  await ensureInitialized();
  return withWriteLock(async () => {
    const parsedRows = parseCsv(csvContent);
    if (parsedRows.length === 0) {
      throw new Error('File CSV không có dữ liệu sản phẩm.');
    }

    const products = parseProducts(await readCsvFile(fileFor('products')));
    const batches = parseBatches(await readCsvFile(fileFor('batches')));
    const stockLogs = parseStockLogs(await readCsvFile(fileFor('stock_logs')));

    let created = 0;
    let updated = 0;
    let skipped = 0;
    const errors: Array<{ row: number; reason: string }> = [];
    const now = new Date().toISOString();
    const todayCompact = getTodayVN().replace(/-/g, '');

    parsedRows.forEach((rawRow, idx) => {
      const rowNum = idx + 2;
      const name = pickCol(rawRow, ['name', 'ten san pham', 'ten hang', 'ten']);
      if (!name) {
        errors.push({ row: rowNum, reason: 'Thiếu tên sản phẩm.' });
        return;
      }

      const barcode = pickCol(rawRow, ['barcode', 'ma vach']);
      const skuRaw = pickCol(rawRow, ['sku', 'ma sku', 'ma hang']);
      const category = pickCol(rawRow, ['category', 'danh muc', 'nhom hang']) || 'Khác';
      const baseUnit = pickCol(rawRow, ['base_unit', 'don vi', 'don vi co ban', 'dvt']) || 'Cái';
      const costPrice = parseVndImport(pickCol(rawRow, ['cost_price', 'gia von', 'gia nhap']));
      const sellPrice = parseVndImport(pickCol(rawRow, ['sell_price', 'gia ban', 'gia le']));
      const currentStock = parseQtyImport(pickCol(rawRow, ['current_stock', 'ton kho', 'so luong']), 0);
      const minStock = parseQtyImport(pickCol(rawRow, ['min_stock', 'ton toi thieu', 'canh bao ton']), 5);
      const expiryDate = parseDateImport(pickCol(rawRow, ['nearest_expiry_date', 'han su dung', 'hsd']));
      const isQuickAccess = parseBoolImport(pickCol(rawRow, ['is_quick_access', 'ban nhanh']));
      const allowDecimal = parseBoolImport(pickCol(rawRow, ['allow_decimal', 'ban so le', 'cho phep le']));

      const existing = products.find(
        (p) =>
          (barcode && p.barcode && p.barcode === barcode) ||
          (skuRaw && p.sku && p.sku.toLowerCase() === skuRaw.toLowerCase())
      );

      if (existing) {
        if (mode === 'skip_existing') {
          skipped++;
          return;
        }
        existing.name = name;
        if (barcode) existing.barcode = barcode;
        existing.category = category;
        existing.base_unit = baseUnit;
        existing.cost_price = costPrice;
        existing.sell_price = sellPrice;
        existing.min_stock = minStock;
        existing.is_quick_access = isQuickAccess;
        existing.allow_decimal = allowDecimal;
        if (expiryDate && !existing.nearest_expiry_date) {
          existing.nearest_expiry_date = expiryDate;
        }
        existing.updated_at = now;
        updated++;
        return;
      }

      const productId = newId('prod');
      const sku = skuRaw || `SP${(products.length + 1).toString().padStart(3, '0')}`;
      const product: Product = {
        id: productId,
        sku,
        barcode,
        name,
        category,
        base_unit: baseUnit,
        cost_price: costPrice,
        sell_price: sellPrice,
        current_stock: currentStock,
        min_stock: minStock,
        nearest_expiry_date: expiryDate,
        is_quick_access: isQuickAccess,
        allow_decimal: allowDecimal,
        created_at: now,
        updated_at: now,
      };

      if (currentStock > 0) {
        const batchCode = `IMP-${todayCompact}-${(created + 1).toString().padStart(2, '0')}`;
        const batch: Batch = {
          id: newId('batch'),
          product_id: productId,
          batch_code: batchCode,
          expiry_date: expiryDate,
          initial_qty: currentStock,
          remaining_qty: currentStock,
          cost_price: costPrice,
          supplier: 'Nhập CSV',
          received_at: now,
        };
        batches.push(batch);
        stockLogs.push({
          id: newId('log'),
          product_id: productId,
          product_name: product.name,
          type: 'stock_in',
          qty_delta: currentStock,
          unit_cost: costPrice,
          batch_code: batchCode,
          expiry_date: expiryDate,
          supplier: 'Nhập CSV',
          reason: 'Nhập hàng loạt từ CSV',
          ref_id: batch.id,
          created_at: now,
        });
        syncProductSummary(product, batches);
      }

      products.push(product);
      created++;
    });

    await Promise.all([
      writeCsvAtomic(fileFor('products'), HEADERS.products, products as unknown as Record<string, unknown>[]),
      writeCsvAtomic(fileFor('batches'), HEADERS.batches, batches as unknown as Record<string, unknown>[]),
      writeCsvAtomic(fileFor('stock_logs'), HEADERS.stock_logs, stockLogs as unknown as Record<string, unknown>[]),
    ]);

    return { created, updated, skipped, errors };
  });
}

export async function exportCsvResource(resource: string): Promise<{ filename: string; content: string }> {
  await ensureInitialized();
  if (resource === 'products_template') {
    const headers = [
      'Mã vạch',
      'Mã SKU',
      'Tên sản phẩm',
      'Danh mục',
      'Đơn vị',
      'Giá vốn',
      'Giá bán',
      'Tồn kho',
      'Tồn tối thiểu',
      'Hạn sử dụng',
    ];
    const rows = [
      {
        'Mã vạch': '8934588062117',
        'Mã SKU': 'SP101',
        'Tên sản phẩm': 'Nước tăng lực Sting Dâu 330ml',
        'Danh mục': 'Đồ uống',
        'Đơn vị': 'Lon',
        'Giá vốn': 8500,
        'Giá bán': 12000,
        'Tồn kho': 24,
        'Tồn tối thiểu': 10,
        'Hạn sử dụng': '2027-06-30',
      },
      {
        'Mã vạch': '8934563228163',
        'Mã SKU': 'SP102',
        'Tên sản phẩm': 'Mì Omachi Xốt Bò Hầm 80g',
        'Danh mục': 'Mì gói',
        'Đơn vị': 'Gói',
        'Giá vốn': 6800,
        'Giá bán': 9000,
        'Tồn kho': 30,
        'Tồn tối thiểu': 10,
        'Hạn sử dụng': '15/08/2027',
      },
    ];
    return {
      filename: 'mau_nhap_san_pham.csv',
      content: stringifyCsv(headers, rows),
    };
  }

  if (resource === 'sales_report') {
    const summary = await getDashboardSummary(30);
    const headers = ['Ngay', 'So_don_hang', 'Doanh_thu_VND', 'Loi_nhuan_VND'];
    const rows = summary.chart.map((c) => ({
      Ngay: formatDateVN(c.date),
      So_don_hang: c.orders,
      Doanh_thu_VND: c.revenue,
      Loi_nhuan_VND: c.profit,
    }));
    return {
      filename: `bao_cao_doanh_thu_${getTodayVN()}.csv`,
      content: stringifyCsv(headers, rows),
    };
  }

  const allowed: Array<keyof typeof HEADERS> = [
    'products',
    'orders',
    'customers',
    'stock_logs',
    'debt_transactions',
  ];
  if (!allowed.includes(resource as keyof typeof HEADERS)) {
    throw new Error('Không hỗ trợ xuất loại dữ liệu này.');
  }
  const key = resource as keyof typeof HEADERS;
  const rows = await readCsvFile(fileFor(key));
  return {
    filename: `${key}_${getTodayVN()}.csv`,
    content: stringifyCsv(HEADERS[key], rows),
  };
}
