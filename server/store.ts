import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import type { DatabaseSync } from 'node:sqlite';
import {
  computeAdjustedPrice,
  mergeProductCategories,
  normalizeCategoryList,
} from '../shared/bulkProducts.ts';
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
  AgentStoreSummary,
  ApiKeyRecord,
  ApiKeyScope,
  Batch,
  BatchAllocation,
  BulkCreateProductsResult,
  BulkPriceRounding,
  BulkPriceTarget,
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
  MapBlock,
  MapBlockColor,
  MapBlockType,
  Order,
  OrderItem,
  Product,
  ProductLocationBrief,
  ProductPlacement,
  ProductSearchItem,
  ProductSearchResponse,
  ProductUnit,
  ProductWithDetails,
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
import { parseCsv, stringifyCsv } from './csv.ts';
import { closeDb, getDataDir, getDb, getDbPath, getUploadsDir, runInTransaction } from './db.ts';
import { buildSampleStoreMap, buildSeedData } from './seed.ts';

export { closeDb, getDataDir, getDbPath, getUploadsDir };

const SAFE_UPLOAD_FILENAME_RE = /^[a-zA-Z0-9._-]+$/;
const MAX_PRODUCT_IMAGE_BYTES = 2 * 1024 * 1024;
const PRODUCT_IMAGE_DATA_URL_RE = /^data:image\/(webp|jpeg|jpg|png);base64,([A-Za-z0-9+/=\r\n]+)$/;

const VALID_MAP_BLOCK_TYPES = new Set<MapBlockType>([
  'shelf',
  'fridge',
  'counter',
  'table',
  'storage',
  'wall',
  'entrance',
]);
const VALID_MAP_BLOCK_COLORS = new Set<MapBlockColor>([
  'blue',
  'emerald',
  'amber',
  'sky',
  'purple',
  'rose',
  'slate',
]);
const DEFAULT_MAP_COLS = 24;
const DEFAULT_MAP_ROWS = 16;
const MIN_MAP_COLS = 12;
const MAX_MAP_COLS = 40;
const MIN_MAP_ROWS = 10;
const MAX_MAP_ROWS = 30;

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
    'image_url',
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

type TableName = keyof typeof HEADERS;
const TABLE_NAMES = Object.keys(HEADERS) as TableName[];

function newId(prefix: string): string {
  return `${prefix}_${crypto.randomUUID().slice(0, 8)}`;
}

function toBool(v: unknown): boolean {
  return v === true || v === 1 || v === 'true' || v === '1';
}

function toNum(v: unknown, fallback = 0): number {
  const n = Number(v);
  return Number.isFinite(n) ? n : fallback;
}

function str(v: unknown, fallback = ''): string {
  return v === null || v === undefined ? fallback : String(v);
}

function parseProducts(rows: Record<string, unknown>[]): Product[] {
  return rows.map((r) => ({
    id: str(r.id),
    sku: str(r.sku),
    barcode: str(r.barcode),
    name: str(r.name),
    category: str(r.category),
    base_unit: str(r.base_unit),
    cost_price: toNum(r.cost_price),
    sell_price: toNum(r.sell_price),
    current_stock: roundQty(toNum(r.current_stock)),
    min_stock: toNum(r.min_stock),
    nearest_expiry_date: str(r.nearest_expiry_date),
    is_quick_access: toBool(r.is_quick_access),
    allow_decimal: toBool(r.allow_decimal),
    image_url: str(r.image_url),
    created_at: str(r.created_at),
    updated_at: str(r.updated_at),
  }));
}

function parseUnits(rows: Record<string, unknown>[]): ProductUnit[] {
  return rows.map((r) => ({
    id: str(r.id),
    product_id: str(r.product_id),
    unit_name: str(r.unit_name),
    conversion_rate: toNum(r.conversion_rate, 1),
    sell_price: toNum(r.sell_price),
    barcode: str(r.barcode),
  }));
}

function parseBatches(rows: Record<string, unknown>[]): Batch[] {
  return rows.map((r) => ({
    id: str(r.id),
    product_id: str(r.product_id),
    batch_code: str(r.batch_code),
    expiry_date: str(r.expiry_date),
    initial_qty: roundQty(toNum(r.initial_qty)),
    remaining_qty: roundQty(toNum(r.remaining_qty)),
    cost_price: toNum(r.cost_price),
    supplier: str(r.supplier),
    received_at: str(r.received_at),
  }));
}

function parseStockLogs(rows: Record<string, unknown>[]): StockLog[] {
  return rows.map((r) => ({
    id: str(r.id),
    product_id: str(r.product_id),
    product_name: str(r.product_name),
    type: str(r.type) as StockLog['type'],
    qty_delta: roundQty(toNum(r.qty_delta)),
    unit_cost: toNum(r.unit_cost),
    batch_code: str(r.batch_code),
    expiry_date: str(r.expiry_date),
    supplier: str(r.supplier),
    reason: str(r.reason),
    ref_id: str(r.ref_id),
    created_at: str(r.created_at),
  }));
}

function parseCustomers(rows: Record<string, unknown>[]): Customer[] {
  return rows.map((r) => ({
    id: str(r.id),
    name: str(r.name),
    phone: str(r.phone),
    address: str(r.address),
    total_debt: roundVND(toNum(r.total_debt)),
    note: str(r.note),
    created_at: str(r.created_at),
    updated_at: str(r.updated_at),
  }));
}

function parseDebtTransactions(rows: Record<string, unknown>[]): DebtTransaction[] {
  return rows.map((r) => ({
    id: str(r.id),
    customer_id: str(r.customer_id),
    customer_name: str(r.customer_name),
    type: str(r.type) as DebtTransaction['type'],
    amount: roundVND(toNum(r.amount)),
    balance_after: roundVND(toNum(r.balance_after)),
    order_id: str(r.order_id),
    payment_method: str(r.payment_method),
    note: str(r.note),
    created_at: str(r.created_at),
  }));
}

function parseOrders(rows: Record<string, unknown>[]): Order[] {
  return rows.map((r) => ({
    id: str(r.id),
    order_code: str(r.order_code),
    created_at: str(r.created_at),
    customer_id: str(r.customer_id),
    customer_name: str(r.customer_name) || 'Khách lẻ',
    subtotal: roundVND(toNum(r.subtotal)),
    discount_type: (str(r.discount_type) as Order['discount_type']) || 'amount',
    discount_value: toNum(r.discount_value),
    discount_amount: roundVND(toNum(r.discount_amount)),
    total: roundVND(toNum(r.total)),
    payment_method: (str(r.payment_method) as Order['payment_method']) || 'cash',
    paid_amount: roundVND(toNum(r.paid_amount)),
    change_amount: roundVND(toNum(r.change_amount)),
    debt_amount: roundVND(toNum(r.debt_amount)),
    total_cost: roundVND(toNum(r.total_cost)),
    profit: roundVND(toNum(r.profit)),
    status: (str(r.status) as Order['status']) || 'completed',
    voided_at: str(r.voided_at),
    void_reason: str(r.void_reason),
    note: str(r.note),
  }));
}

function parseOrderItems(rows: Record<string, unknown>[]): OrderItem[] {
  return rows.map((r) => {
    let batchAllocations: BatchAllocation[] = [];
    const rawJson = str(r.batch_allocations_json);
    if (rawJson) {
      try {
        batchAllocations = JSON.parse(rawJson);
      } catch {
        batchAllocations = [];
      }
    }
    return {
      id: str(r.id),
      order_id: str(r.order_id),
      order_code: str(r.order_code),
      product_id: str(r.product_id),
      product_name: str(r.product_name),
      unit_name: str(r.unit_name),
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

function parseSettings(rows: Array<{ key: string; value: string }>): StoreSettings {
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

  let custom_categories: string[] = [];
  if (map.custom_categories) {
    try {
      custom_categories = normalizeCategoryList(JSON.parse(map.custom_categories));
    } catch {
      custom_categories = [];
    }
  }

  return {
    store_name: map.store_name || 'Tạp Hóa Minh Anh',
    store_address: map.store_address || '128 Nguyễn Trãi, P.3, Q.5, TP.HCM',
    store_phone: map.store_phone || '0909 888 666',
    receipt_footer: map.receipt_footer || 'Cảm ơn quý khách! Hẹn gặp lại!',
    auto_print_k58: map.auto_print_k58 === 'true',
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
    custom_categories,
    default_category: String(map.default_category || '').trim(),
  };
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

function insertProducts(db: DatabaseSync, items: Product[]): void {
  if (items.length === 0) return;
  const stmt = db.prepare(`
    INSERT INTO products (
      id, sku, barcode, name, category, base_unit, cost_price, sell_price,
      current_stock, min_stock, nearest_expiry_date, is_quick_access, allow_decimal,
      image_url, created_at, updated_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `);
  for (const p of items) {
    stmt.run(
      p.id,
      p.sku,
      p.barcode,
      p.name,
      p.category,
      p.base_unit,
      p.cost_price,
      p.sell_price,
      p.current_stock,
      p.min_stock,
      p.nearest_expiry_date,
      p.is_quick_access ? 1 : 0,
      p.allow_decimal ? 1 : 0,
      p.image_url || '',
      p.created_at,
      p.updated_at
    );
  }
}

function insertUnits(db: DatabaseSync, items: ProductUnit[]): void {
  if (items.length === 0) return;
  const stmt = db.prepare(`
    INSERT INTO product_units (id, product_id, unit_name, conversion_rate, sell_price, barcode)
    VALUES (?, ?, ?, ?, ?, ?)
  `);
  for (const u of items) {
    stmt.run(u.id, u.product_id, u.unit_name, u.conversion_rate, u.sell_price, u.barcode);
  }
}

function insertBatches(db: DatabaseSync, items: Batch[]): void {
  if (items.length === 0) return;
  const stmt = db.prepare(`
    INSERT INTO batches (
      id, product_id, batch_code, expiry_date, initial_qty, remaining_qty,
      cost_price, supplier, received_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
  `);
  for (const b of items) {
    stmt.run(
      b.id,
      b.product_id,
      b.batch_code,
      b.expiry_date,
      b.initial_qty,
      b.remaining_qty,
      b.cost_price,
      b.supplier,
      b.received_at
    );
  }
}

function insertStockLogs(db: DatabaseSync, items: StockLog[]): void {
  if (items.length === 0) return;
  const stmt = db.prepare(`
    INSERT INTO stock_logs (
      id, product_id, product_name, type, qty_delta, unit_cost, batch_code,
      expiry_date, supplier, reason, ref_id, created_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `);
  for (const l of items) {
    stmt.run(
      l.id,
      l.product_id,
      l.product_name,
      l.type,
      l.qty_delta,
      l.unit_cost,
      l.batch_code,
      l.expiry_date,
      l.supplier,
      l.reason,
      l.ref_id,
      l.created_at
    );
  }
}

function insertCustomers(db: DatabaseSync, items: Customer[]): void {
  if (items.length === 0) return;
  const stmt = db.prepare(`
    INSERT INTO customers (id, name, phone, address, total_debt, note, created_at, updated_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?)
  `);
  for (const c of items) {
    stmt.run(c.id, c.name, c.phone, c.address, c.total_debt, c.note, c.created_at, c.updated_at);
  }
}

function insertDebtTransactions(db: DatabaseSync, items: DebtTransaction[]): void {
  if (items.length === 0) return;
  const stmt = db.prepare(`
    INSERT INTO debt_transactions (
      id, customer_id, customer_name, type, amount, balance_after,
      order_id, payment_method, note, created_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `);
  for (const t of items) {
    stmt.run(
      t.id,
      t.customer_id,
      t.customer_name,
      t.type,
      t.amount,
      t.balance_after,
      t.order_id,
      t.payment_method,
      t.note,
      t.created_at
    );
  }
}

function insertOrders(db: DatabaseSync, items: Order[]): void {
  if (items.length === 0) return;
  const stmt = db.prepare(`
    INSERT INTO orders (
      id, order_code, created_at, customer_id, customer_name, subtotal,
      discount_type, discount_value, discount_amount, total, payment_method,
      paid_amount, change_amount, debt_amount, total_cost, profit, status,
      voided_at, void_reason, note
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `);
  for (const o of items) {
    stmt.run(
      o.id,
      o.order_code,
      o.created_at,
      o.customer_id,
      o.customer_name,
      o.subtotal,
      o.discount_type,
      o.discount_value,
      o.discount_amount,
      o.total,
      o.payment_method,
      o.paid_amount,
      o.change_amount,
      o.debt_amount,
      o.total_cost,
      o.profit,
      o.status,
      o.voided_at,
      o.void_reason,
      o.note
    );
  }
}

function insertOrderItems(db: DatabaseSync, items: OrderItem[]): void {
  if (items.length === 0) return;
  const stmt = db.prepare(`
    INSERT INTO order_items (
      id, order_id, order_code, product_id, product_name, unit_name,
      conversion_rate, quantity, base_quantity, unit_price, unit_cost,
      line_total, line_profit, batch_allocations_json
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `);
  for (const item of items) {
    stmt.run(
      item.id,
      item.order_id,
      item.order_code,
      item.product_id,
      item.product_name,
      item.unit_name,
      item.conversion_rate,
      item.quantity,
      item.base_quantity,
      item.unit_price,
      item.unit_cost,
      item.line_total,
      item.line_profit,
      JSON.stringify(item.batch_allocations || [])
    );
  }
}

function saveSettingsRows(db: DatabaseSync, settings: StoreSettings): void {
  const stmt = db.prepare('INSERT OR REPLACE INTO settings (key, value) VALUES (?, ?)');
  for (const [key, value] of Object.entries(settings)) {
    const serialized =
      key === 'custom_categories'
        ? JSON.stringify(normalizeCategoryList(value))
        : String(value);
    stmt.run(key, serialized);
  }
}

function clampInt(value: unknown, min: number, max: number, fallback: number): number {
  const n = Number(value);
  if (!Number.isFinite(n)) return fallback;
  return Math.max(min, Math.min(max, Math.round(n)));
}

function readMapConfig(db: DatabaseSync): StoreMapConfig {
  const rows = db
    .prepare("SELECT key, value FROM settings WHERE key IN ('map_grid_cols', 'map_grid_rows')")
    .all() as Array<{ key: string; value: string }>;
  const map: Record<string, string> = {};
  for (const r of rows) {
    map[r.key] = r.value;
  }
  return {
    cols: clampInt(map.map_grid_cols, MIN_MAP_COLS, MAX_MAP_COLS, DEFAULT_MAP_COLS),
    rows: clampInt(map.map_grid_rows, MIN_MAP_ROWS, MAX_MAP_ROWS, DEFAULT_MAP_ROWS),
  };
}

function writeMapConfig(db: DatabaseSync, config: StoreMapConfig): void {
  const stmt = db.prepare('INSERT OR REPLACE INTO settings (key, value) VALUES (?, ?)');
  stmt.run('map_grid_cols', String(config.cols));
  stmt.run('map_grid_rows', String(config.rows));
}

function parseMapBlocks(rows: Record<string, unknown>[]): MapBlock[] {
  return rows.map((r) => {
    const rawType = str(r.type) as MapBlockType;
    const rawColor = str(r.color) as MapBlockColor;
    return {
      id: str(r.id),
      name: str(r.name),
      code: str(r.code),
      type: VALID_MAP_BLOCK_TYPES.has(rawType) ? rawType : 'shelf',
      x: Math.round(toNum(r.x, 0)),
      y: Math.round(toNum(r.y, 0)),
      w: Math.max(1, Math.round(toNum(r.w, 1))),
      h: Math.max(1, Math.round(toNum(r.h, 1))),
      tiers: clampInt(r.tiers, 0, 8, 3),
      color: VALID_MAP_BLOCK_COLORS.has(rawColor) ? rawColor : 'blue',
      note: str(r.note),
      image_url: str(r.image_url),
      created_at: str(r.created_at),
      updated_at: str(r.updated_at),
    };
  });
}

function parseProductPlacements(rows: Record<string, unknown>[]): ProductPlacement[] {
  return rows.map((r) => ({
    id: str(r.id),
    product_id: str(r.product_id),
    block_id: str(r.block_id),
    tier: Math.max(1, Math.round(toNum(r.tier, 1))),
    slot_note: str(r.slot_note),
    sort_order: Math.round(toNum(r.sort_order, 0)),
    created_at: str(r.created_at),
    updated_at: str(r.updated_at),
  }));
}

function insertMapBlocks(db: DatabaseSync, items: MapBlock[]): void {
  if (items.length === 0) return;
  const stmt = db.prepare(`
    INSERT INTO map_blocks (
      id, name, code, type, x, y, w, h, tiers, color, note, image_url, created_at, updated_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `);
  for (const b of items) {
    stmt.run(
      b.id,
      b.name,
      b.code,
      b.type,
      b.x,
      b.y,
      b.w,
      b.h,
      b.tiers,
      b.color,
      b.note,
      b.image_url || '',
      b.created_at,
      b.updated_at
    );
  }
}

function insertProductPlacements(db: DatabaseSync, items: ProductPlacement[]): void {
  if (items.length === 0) return;
  const stmt = db.prepare(`
    INSERT INTO product_placements (
      id, product_id, block_id, tier, slot_note, sort_order, created_at, updated_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)
  `);
  for (const p of items) {
    stmt.run(
      p.id,
      p.product_id,
      p.block_id,
      p.tier,
      p.slot_note,
      p.sort_order,
      p.created_at,
      p.updated_at
    );
  }
}

function tryUnlinkUpload(imageUrl: string): void {
  if (!imageUrl || !imageUrl.startsWith('/uploads/')) return;
  const filename = imageUrl.slice('/uploads/'.length);
  if (!SAFE_UPLOAD_FILENAME_RE.test(filename)) return;
  const uploadsDir = path.resolve(getUploadsDir());
  const fullPath = path.resolve(uploadsDir, filename);
  if (!fullPath.startsWith(uploadsDir + path.sep)) return;
  try {
    fs.unlinkSync(fullPath);
  } catch (err) {
    const code = (err as NodeJS.ErrnoException)?.code;
    if (code !== 'ENOENT') {
      // Best-effort cleanup only
    }
  }
}

function validateAndWriteUpload(prefix: string, entityId: string, dataUrl: string): string {
  const trimmed = String(dataUrl || '').trim();
  const match = trimmed.match(PRODUCT_IMAGE_DATA_URL_RE);
  if (!match) {
    throw new Error('Định dạng ảnh không hợp lệ. Chỉ hỗ trợ PNG, JPEG hoặc WebP.');
  }

  const declaredType = match[1];
  const base64Data = match[2].replace(/\s+/g, '');
  const buffer = Buffer.from(base64Data, 'base64');
  if (buffer.length === 0) {
    throw new Error('Dữ liệu ảnh trống.');
  }
  if (buffer.length > MAX_PRODUCT_IMAGE_BYTES) {
    throw new Error('Dung lượng ảnh vượt quá giới hạn 2 MB.');
  }

  let ext: 'webp' | 'jpg' | 'png';
  if (
    declaredType === 'webp' &&
    buffer.length >= 12 &&
    buffer.subarray(0, 4).toString('ascii') === 'RIFF' &&
    buffer.subarray(8, 12).toString('ascii') === 'WEBP'
  ) {
    ext = 'webp';
  } else if (
    (declaredType === 'jpeg' || declaredType === 'jpg') &&
    buffer.length >= 3 &&
    buffer[0] === 0xff &&
    buffer[1] === 0xd8 &&
    buffer[2] === 0xff
  ) {
    ext = 'jpg';
  } else if (
    declaredType === 'png' &&
    buffer.length >= 4 &&
    buffer[0] === 0x89 &&
    buffer[1] === 0x50 &&
    buffer[2] === 0x4e &&
    buffer[3] === 0x47
  ) {
    ext = 'png';
  } else {
    throw new Error('Nội dung tệp ảnh không khớp với định dạng khai báo.');
  }

  const uploadsDir = getUploadsDir();
  fs.mkdirSync(uploadsDir, { recursive: true });
  const safeId = entityId.replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 40) || 'item';
  const filename = `${prefix}_${safeId}_${crypto.randomUUID().slice(0, 8)}.${ext}`;
  const fullPath = path.join(uploadsDir, filename);
  fs.writeFileSync(fullPath, buffer);
  return `/uploads/${filename}`;
}

function clearAllDataTables(db: DatabaseSync): void {
  db.exec(`
    DELETE FROM product_placements;
    DELETE FROM map_blocks;
    DELETE FROM order_items;
    DELETE FROM orders;
    DELETE FROM debt_transactions;
    DELETE FROM customers;
    DELETE FROM stock_logs;
    DELETE FROM batches;
    DELETE FROM product_units;
    DELETE FROM products;
    DELETE FROM settings;
  `);
}

function writeSeedDataTx(db: DatabaseSync): void {
  const seed = buildSeedData();
  insertProducts(db, seed.products);
  insertUnits(db, seed.units);
  insertBatches(db, seed.batches);
  insertStockLogs(db, seed.stockLogs);
  insertCustomers(db, seed.customers);
  insertDebtTransactions(db, seed.debtTransactions);
  insertOrders(db, seed.orders);
  insertOrderItems(db, seed.orderItems);
  saveSettingsRows(db, seed.settings);
  writeMapConfig(db, seed.storeMap.config);
  insertMapBlocks(db, seed.storeMap.blocks);
  insertProductPlacements(db, seed.storeMap.placements);
  db.prepare("INSERT OR REPLACE INTO _meta (key, value) VALUES ('initialized', 'seeded')").run();
}

function readLegacyCsvSync(dataDir: string, table: TableName): Record<string, string>[] {
  const csvPath = path.join(dataDir, `${table}.csv`);
  if (!fs.existsSync(csvPath)) return [];
  return parseCsv(fs.readFileSync(csvPath, 'utf8'));
}

export async function ensureInitialized(): Promise<void> {
  const db = getDb();
  const initialized = db.prepare("SELECT value FROM _meta WHERE key = 'initialized'").get() as
    | { value: string }
    | undefined;
  if (initialized) return;

  runInTransaction(db, () => {
    const recheck = db.prepare("SELECT value FROM _meta WHERE key = 'initialized'").get() as
      | { value: string }
      | undefined;
    if (recheck) return;

    const dataDir = getDataDir();
    const hasLegacyCsv = TABLE_NAMES.some((table) =>
      fs.existsSync(path.join(dataDir, `${table}.csv`))
    );

    if (!hasLegacyCsv) {
      clearAllDataTables(db);
      writeSeedDataTx(db);
      return;
    }

    const products = parseProducts(readLegacyCsvSync(dataDir, 'products'));
    const productIds = new Set(products.map((p) => p.id));
    const units = parseUnits(readLegacyCsvSync(dataDir, 'product_units')).filter((u) =>
      productIds.has(u.product_id)
    );
    const batches = parseBatches(readLegacyCsvSync(dataDir, 'batches')).filter((b) =>
      productIds.has(b.product_id)
    );
    const stockLogs = parseStockLogs(readLegacyCsvSync(dataDir, 'stock_logs'));
    const customers = parseCustomers(readLegacyCsvSync(dataDir, 'customers'));
    const debtTransactions = parseDebtTransactions(
      readLegacyCsvSync(dataDir, 'debt_transactions')
    );
    const orders = parseOrders(readLegacyCsvSync(dataDir, 'orders'));
    const orderIds = new Set(orders.map((o) => o.id));
    const orderItems = parseOrderItems(readLegacyCsvSync(dataDir, 'order_items')).filter((i) =>
      orderIds.has(i.order_id)
    );
    const settingsRows = readLegacyCsvSync(dataDir, 'settings').map((r) => ({
      key: r.key ?? '',
      value: r.value ?? '',
    }));
    const settings = parseSettings(settingsRows);

    clearAllDataTables(db);
    insertProducts(db, products);
    insertUnits(db, units);
    insertBatches(db, batches);
    insertStockLogs(db, stockLogs);
    insertCustomers(db, customers);
    insertDebtTransactions(db, debtTransactions);
    insertOrders(db, orders);
    insertOrderItems(db, orderItems);
    saveSettingsRows(db, settings);

    db.prepare(
      "INSERT OR REPLACE INTO _meta (key, value) VALUES ('initialized', 'migrated_from_csv')"
    ).run();
  });
}

export async function resetDemoData(): Promise<void> {
  const db = getDb();
  const removedBlockImageUrls = runInTransaction(db, () => {
    const blockImages = (
      db.prepare("SELECT image_url FROM map_blocks WHERE image_url != ''").all() as Array<{
        image_url: string;
      }>
    ).map((r) => r.image_url);
    clearAllDataTables(db);
    writeSeedDataTx(db);
    return blockImages;
  });
  for (const url of removedBlockImageUrls) {
    tryUnlinkUpload(url);
  }
}

export async function getProductsWithDetails(): Promise<ProductWithDetails[]> {
  await ensureInitialized();
  const db = getDb();
  const products = parseProducts(
    db.prepare('SELECT * FROM products').all() as Record<string, unknown>[]
  );
  const units = parseUnits(
    db.prepare('SELECT * FROM product_units').all() as Record<string, unknown>[]
  );
  const batches = parseBatches(
    db.prepare('SELECT * FROM batches WHERE remaining_qty > 0').all() as Record<string, unknown>[]
  );

  const unitsByProduct = new Map<string, ProductUnit[]>();
  for (const u of units) {
    const list = unitsByProduct.get(u.product_id);
    if (list) list.push(u);
    else unitsByProduct.set(u.product_id, [u]);
  }

  const batchesByProduct = new Map<string, Batch[]>();
  for (const b of batches) {
    const list = batchesByProduct.get(b.product_id);
    if (list) list.push(b);
    else batchesByProduct.set(b.product_id, [b]);
  }

  return products.map((p) => ({
    ...p,
    units: unitsByProduct.get(p.id) || [],
    batches: sortBatchesFefo(batchesByProduct.get(p.id) || []),
  }));
}

export async function getCustomers(): Promise<Customer[]> {
  await ensureInitialized();
  const db = getDb();
  const rows = db.prepare('SELECT * FROM customers').all() as Record<string, unknown>[];
  return parseCustomers(rows);
}

export async function getOrdersWithItems(filters?: {
  status?: string;
  customer_id?: string;
  from?: string;
  to?: string;
  limit?: number;
}): Promise<Order[]> {
  await ensureInitialized();
  const db = getDb();
  let orders = parseOrders(
    db.prepare('SELECT * FROM orders').all() as Record<string, unknown>[]
  );
  if (filters) {
    const status = filters.status?.trim();
    if (status === 'completed' || status === 'voided') {
      orders = orders.filter((o) => o.status === status);
    }
    const customerId = filters.customer_id?.trim();
    if (customerId) {
      orders = orders.filter((o) => o.customer_id === customerId);
    }
    const from = filters.from?.trim();
    if (from) {
      orders = orders.filter((o) => getIsoDateVN(o.created_at) >= from);
    }
    const to = filters.to?.trim();
    if (to) {
      orders = orders.filter((o) => getIsoDateVN(o.created_at) <= to);
    }
  }
  orders.sort((a, b) => b.created_at.localeCompare(a.created_at));
  if (filters?.limit !== undefined && Number.isFinite(Number(filters.limit))) {
    const limit = Math.max(1, Math.min(500, Math.trunc(Number(filters.limit))));
    orders = orders.slice(0, limit);
  }

  const items = parseOrderItems(
    db.prepare('SELECT * FROM order_items').all() as Record<string, unknown>[]
  );

  const itemsByOrder = new Map<string, OrderItem[]>();
  for (const item of items) {
    const list = itemsByOrder.get(item.order_id);
    if (list) list.push(item);
    else itemsByOrder.set(item.order_id, [item]);
  }

  return orders.map((o) => ({
    ...o,
    items: itemsByOrder.get(o.id) || [],
  }));
}

export async function getSettings(): Promise<StoreSettings> {
  await ensureInitialized();
  const db = getDb();
  const rows = db.prepare('SELECT key, value FROM settings').all() as Array<{
    key: string;
    value: string;
  }>;
  return parseSettings(rows);
}

export async function updateSettings(partial: Partial<StoreSettings>): Promise<StoreSettings> {
  await ensureInitialized();
  const db = getDb();
  return runInTransaction(db, () => {
    const rows = db.prepare('SELECT key, value FROM settings').all() as Array<{
      key: string;
      value: string;
    }>;
    const current = parseSettings(rows);

    const search_provider: StoreSettings['search_provider'] =
      partial.search_provider === 'auto' ||
      partial.search_provider === 'ai' ||
      partial.search_provider === 'serper' ||
      partial.search_provider === 'google_cse' ||
      partial.search_provider === 'openfacts'
        ? partial.search_provider
        : current.search_provider;

    const ai_provider: StoreSettings['ai_provider'] =
      partial.ai_provider === 'gemini' || partial.ai_provider === 'openai_compatible'
        ? partial.ai_provider
        : current.ai_provider;

    const next: StoreSettings = {
      store_name:
        partial.store_name !== undefined ? String(partial.store_name) : current.store_name,
      store_address:
        partial.store_address !== undefined
          ? String(partial.store_address)
          : current.store_address,
      store_phone:
        partial.store_phone !== undefined ? String(partial.store_phone) : current.store_phone,
      receipt_footer:
        partial.receipt_footer !== undefined
          ? String(partial.receipt_footer)
          : current.receipt_footer,
      auto_print_k58:
        partial.auto_print_k58 !== undefined
          ? Boolean(partial.auto_print_k58)
          : current.auto_print_k58,
      bank_bin: partial.bank_bin !== undefined ? String(partial.bank_bin) : current.bank_bin,
      bank_account_no:
        partial.bank_account_no !== undefined
          ? String(partial.bank_account_no)
          : current.bank_account_no,
      bank_account_name:
        partial.bank_account_name !== undefined
          ? String(partial.bank_account_name)
          : current.bank_account_name,
      search_provider,
      serper_api_key:
        partial.serper_api_key !== undefined
          ? String(partial.serper_api_key)
          : current.serper_api_key,
      google_cse_api_key:
        partial.google_cse_api_key !== undefined
          ? String(partial.google_cse_api_key)
          : current.google_cse_api_key,
      google_cse_cx:
        partial.google_cse_cx !== undefined
          ? String(partial.google_cse_cx)
          : current.google_cse_cx,
      ai_provider,
      ai_api_key:
        partial.ai_api_key !== undefined ? String(partial.ai_api_key) : current.ai_api_key,
      ai_model: partial.ai_model !== undefined ? String(partial.ai_model) : current.ai_model,
      ai_base_url:
        partial.ai_base_url !== undefined ? String(partial.ai_base_url) : current.ai_base_url,
      custom_categories:
        partial.custom_categories !== undefined
          ? normalizeCategoryList(partial.custom_categories)
          : current.custom_categories,
      default_category:
        partial.default_category !== undefined
          ? String(partial.default_category || '').trim()
          : current.default_category,
    };

    saveSettingsRows(db, next);
    return next;
  });
}

export async function getStockLogs(): Promise<StockLog[]> {
  await ensureInitialized();
  const db = getDb();
  const rows = db.prepare('SELECT * FROM stock_logs').all() as Record<string, unknown>[];
  return parseStockLogs(rows).sort((a, b) => b.created_at.localeCompare(a.created_at));
}

export async function getCustomerDebtTransactions(customerId: string): Promise<DebtTransaction[]> {
  await ensureInitialized();
  const db = getDb();
  const rows = db
    .prepare('SELECT * FROM debt_transactions WHERE customer_id = ?')
    .all(customerId) as Record<string, unknown>[];
  return parseDebtTransactions(rows).sort((a, b) => b.created_at.localeCompare(a.created_at));
}

export async function createProduct(input: UpsertProductInput): Promise<ProductWithDetails> {
  await ensureInitialized();
  const db = getDb();
  return runInTransaction(db, () => {
    const countRow = db.prepare('SELECT COUNT(*) AS cnt FROM products').get() as { cnt: number };
    const now = new Date().toISOString();
    const productId = newId('prod');
    const sku = input.sku?.trim() || `SP${(countRow.cnt + 1).toString().padStart(3, '0')}`;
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
      image_url: input.image_url?.trim() || '',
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
    const newLogs: StockLog[] = [];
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
      newBatches.push(batch);
      newLogs.push({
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

    syncProductSummary(product, newBatches);
    insertProducts(db, [product]);
    insertUnits(db, newUnits);
    insertBatches(db, newBatches);
    insertStockLogs(db, newLogs);

    return { ...product, units: newUnits, batches: newBatches };
  });
}

export async function bulkCreateProducts(
  inputs: UpsertProductInput[]
): Promise<BulkCreateProductsResult> {
  await ensureInitialized();
  const db = getDb();
  return runInTransaction(db, () => {
    const existingProducts = parseProducts(
      db.prepare('SELECT * FROM products').all() as Record<string, unknown>[]
    );
    const existingUnits = parseUnits(
      db.prepare('SELECT * FROM product_units').all() as Record<string, unknown>[]
    );

    const existingBarcodeOwners = new Map<string, string>();
    for (const p of existingProducts) {
      if (p.barcode.trim()) existingBarcodeOwners.set(p.barcode.trim(), p.name);
    }
    const productNames = new Map(existingProducts.map((p) => [p.id, p.name]));
    for (const u of existingUnits) {
      if (u.barcode.trim()) {
        existingBarcodeOwners.set(u.barcode.trim(), productNames.get(u.product_id) || u.unit_name);
      }
    }

    const usedSkus = new Set(
      existingProducts.map((p) => p.sku.trim().toUpperCase()).filter(Boolean)
    );
    let skuCounter = existingProducts.length + 1;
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

    const toInsertProducts: Product[] = [];
    const toInsertUnits: ProductUnit[] = [];
    const toInsertBatches: Batch[] = [];
    const toInsertLogs: StockLog[] = [];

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
        image_url: input.image_url?.trim() || '',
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
        newBatches.push(batch);
        toInsertBatches.push(batch);
        toInsertLogs.push({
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

      syncProductSummary(product, newBatches);
      toInsertProducts.push(product);
      toInsertUnits.push(...newUnits);
      if (barcode) existingBarcodeOwners.set(barcode, product.name);
      for (const u of newUnits) {
        if (u.barcode) existingBarcodeOwners.set(u.barcode, product.name);
      }
      created.push({ ...product, units: newUnits, batches: newBatches });
    }

    if (created.length > 0) {
      insertProducts(db, toInsertProducts);
      insertUnits(db, toInsertUnits);
      insertBatches(db, toInsertBatches);
      insertStockLogs(db, toInsertLogs);
    }

    return { created, errors };
  });
}

export async function updateProduct(
  productId: string,
  input: UpsertProductInput
): Promise<ProductWithDetails> {
  await ensureInitialized();
  const db = getDb();
  return runInTransaction(db, () => {
    const row = db
      .prepare('SELECT * FROM products WHERE id = ?')
      .get(productId) as Record<string, unknown> | undefined;
    if (!row) {
      throw new Error('Không tìm thấy sản phẩm.');
    }

    const product = parseProducts([row])[0];
    const prodBatches = parseBatches(
      db
        .prepare('SELECT * FROM batches WHERE product_id = ?')
        .all(productId) as Record<string, unknown>[]
    );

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
    if (input.image_url !== undefined) {
      product.image_url = input.image_url.trim();
    }
    product.updated_at = new Date().toISOString();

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

    syncProductSummary(product, prodBatches);

    db.prepare(`
      UPDATE products
      SET sku = ?, barcode = ?, name = ?, category = ?, base_unit = ?,
          cost_price = ?, sell_price = ?, min_stock = ?, nearest_expiry_date = ?,
          is_quick_access = ?, allow_decimal = ?, image_url = ?, updated_at = ?
      WHERE id = ?
    `).run(
      product.sku,
      product.barcode,
      product.name,
      product.category,
      product.base_unit,
      product.cost_price,
      product.sell_price,
      product.min_stock,
      product.nearest_expiry_date,
      product.is_quick_access ? 1 : 0,
      product.allow_decimal ? 1 : 0,
      product.image_url,
      product.updated_at,
      productId
    );

    db.prepare('DELETE FROM product_units WHERE product_id = ?').run(productId);
    insertUnits(db, updatedUnits);

    return {
      ...product,
      units: updatedUnits,
      batches: sortBatchesFefo(prodBatches.filter((b) => b.remaining_qty > 0)),
    };
  });
}

export async function deleteProduct(productId: string): Promise<void> {
  await ensureInitialized();
  const db = getDb();
  const prevImageUrl = runInTransaction(db, () => {
    const existing = db
      .prepare('SELECT image_url FROM products WHERE id = ?')
      .get(productId) as { image_url: string } | undefined;
    if (!existing) {
      throw new Error('Không tìm thấy sản phẩm.');
    }
    db.prepare('DELETE FROM products WHERE id = ?').run(productId);
    return existing.image_url;
  });
  tryUnlinkUpload(prevImageUrl);
}

export async function bulkDeleteProducts(productIds: string[]): Promise<{ deleted: number }> {
  await ensureInitialized();
  const db = getDb();
  const { deleted, imageUrls } = runInTransaction(db, () => {
    const uniqueIds = Array.from(new Set(productIds.filter(Boolean)));
    if (uniqueIds.length === 0) {
      throw new Error('Chưa chọn sản phẩm nào để xóa.');
    }
    const placeholders = uniqueIds.map(() => '?').join(', ');
    const rows = db
      .prepare(`SELECT image_url FROM products WHERE id IN (${placeholders})`)
      .all(...uniqueIds) as Array<{ image_url: string }>;
    const res = db.prepare(`DELETE FROM products WHERE id IN (${placeholders})`).run(...uniqueIds);
    const deletedCount = Number(res.changes);
    if (deletedCount === 0) {
      throw new Error('Không tìm thấy sản phẩm nào khớp để xóa.');
    }
    return { deleted: deletedCount, imageUrls: rows.map((r) => r.image_url) };
  });
  for (const url of imageUrls) {
    tryUnlinkUpload(url);
  }
  return { deleted };
}

export async function saveProductImage(
  productId: string,
  dataUrl: string
): Promise<ProductWithDetails> {
  await ensureInitialized();
  const db = getDb();

  const existingRow = db
    .prepare('SELECT id, image_url FROM products WHERE id = ?')
    .get(productId) as { id: string; image_url: string } | undefined;
  if (!existingRow) {
    throw new Error('Không tìm thấy sản phẩm.');
  }

  const nextImageUrl = validateAndWriteUpload('prod', productId, dataUrl);

  let prevImageUrl = '';
  let updated: ProductWithDetails;
  try {
    const result = runInTransaction(db, () => {
      const row = db
        .prepare('SELECT * FROM products WHERE id = ?')
        .get(productId) as Record<string, unknown> | undefined;
      if (!row) {
        throw new Error('Không tìm thấy sản phẩm.');
      }
      const product = parseProducts([row])[0];
      const oldUrl = product.image_url;
      product.image_url = nextImageUrl;
      product.updated_at = new Date().toISOString();

      db.prepare('UPDATE products SET image_url = ?, updated_at = ? WHERE id = ?').run(
        product.image_url,
        product.updated_at,
        productId
      );

      const units = parseUnits(
        db
          .prepare('SELECT * FROM product_units WHERE product_id = ?')
          .all(productId) as Record<string, unknown>[]
      );
      const batches = sortBatchesFefo(
        parseBatches(
          db
            .prepare('SELECT * FROM batches WHERE product_id = ? AND remaining_qty > 0')
            .all(productId) as Record<string, unknown>[]
        )
      );

      return { prevUrl: oldUrl, product: { ...product, units, batches } };
    });
    prevImageUrl = result.prevUrl;
    updated = result.product;
  } catch (err) {
    tryUnlinkUpload(nextImageUrl);
    throw err;
  }

  if (prevImageUrl && prevImageUrl !== nextImageUrl) {
    tryUnlinkUpload(prevImageUrl);
  }
  return updated;
}

export async function deleteProductImage(productId: string): Promise<ProductWithDetails> {
  await ensureInitialized();
  const db = getDb();
  const { prevUrl, product } = runInTransaction(db, () => {
    const row = db
      .prepare('SELECT * FROM products WHERE id = ?')
      .get(productId) as Record<string, unknown> | undefined;
    if (!row) {
      throw new Error('Không tìm thấy sản phẩm.');
    }
    const parsed = parseProducts([row])[0];
    const oldUrl = parsed.image_url;
    parsed.image_url = '';
    parsed.updated_at = new Date().toISOString();

    db.prepare('UPDATE products SET image_url = ?, updated_at = ? WHERE id = ?').run(
      '',
      parsed.updated_at,
      productId
    );

    const units = parseUnits(
      db
        .prepare('SELECT * FROM product_units WHERE product_id = ?')
        .all(productId) as Record<string, unknown>[]
    );
    const batches = sortBatchesFefo(
      parseBatches(
        db
          .prepare('SELECT * FROM batches WHERE product_id = ? AND remaining_qty > 0')
          .all(productId) as Record<string, unknown>[]
      )
    );

    return { prevUrl: oldUrl, product: { ...parsed, units, batches } };
  });

  if (prevUrl) {
    tryUnlinkUpload(prevUrl);
  }
  return product;
}

const VALID_BULK_PRICE_TARGETS = new Set<BulkPriceTarget>([
  'sell_price',
  'cost_price',
  'both',
  'sell_from_cost',
]);
const VALID_BULK_PRICE_ROUNDINGS = new Set<BulkPriceRounding>([1, 100, 500, 1000]);

export async function bulkUpdateProducts(
  productIds: string[],
  patch: BulkUpdateProductsPatch
): Promise<{ updated: number }> {
  await ensureInitialized();
  const db = getDb();
  return runInTransaction(db, () => {
    const uniqueIds = Array.from(new Set(productIds.filter(Boolean)));
    if (uniqueIds.length === 0) {
      throw new Error('Chưa chọn sản phẩm nào để cập nhật.');
    }

    let adjConfig: {
      target: BulkPriceTarget;
      percent: number;
      rounding: BulkPriceRounding;
      includeUnits: boolean;
    } | null = null;

    if (patch.price_adjustment !== undefined) {
      const adj = patch.price_adjustment;
      if (!adj || typeof adj !== 'object') {
        throw new Error('Thông tin điều chỉnh giá không hợp lệ.');
      }
      if (!VALID_BULK_PRICE_TARGETS.has(adj.target)) {
        throw new Error('Loại giá cần điều chỉnh không hợp lệ.');
      }
      if (typeof adj.percent !== 'number' || !Number.isFinite(adj.percent)) {
        throw new Error('Phần trăm điều chỉnh giá không hợp lệ.');
      }
      if (adj.target === 'sell_from_cost') {
        if (adj.percent < 0 || adj.percent > 1000) {
          throw new Error('Tỷ lệ lợi nhuận % phải nằm trong khoảng từ 0% đến 1000%.');
        }
      } else if (adj.percent < -99 || adj.percent > 1000) {
        throw new Error('Phần trăm điều chỉnh giá phải nằm trong khoảng từ -99% đến 1000%.');
      }
      const rounding: BulkPriceRounding = adj.rounding === undefined ? 500 : adj.rounding;
      if (!VALID_BULK_PRICE_ROUNDINGS.has(rounding)) {
        throw new Error('Mức làm tròn giá không hợp lệ. Chỉ hỗ trợ 1, 100, 500 hoặc 1.000 ₫.');
      }
      adjConfig = {
        target: adj.target,
        percent: adj.percent,
        rounding,
        includeUnits: adj.include_units !== false,
      };
    }

    const placeholders = uniqueIds.map(() => '?').join(', ');
    const existingRows = db
      .prepare(`SELECT * FROM products WHERE id IN (${placeholders})`)
      .all(...uniqueIds) as Record<string, unknown>[];

    if (existingRows.length === 0) {
      throw new Error('Không tìm thấy sản phẩm nào khớp để cập nhật.');
    }

    const products = parseProducts(existingRows);
    const productById = new Map<string, Product>();
    const now = new Date().toISOString();
    const stmt = db.prepare(
      'UPDATE products SET category = ?, is_quick_access = ?, cost_price = ?, sell_price = ?, updated_at = ? WHERE id = ?'
    );

    let updated = 0;
    for (const p of products) {
      if (typeof patch.category === 'string' && patch.category.trim()) {
        p.category = patch.category.trim();
      }
      if (typeof patch.is_quick_access === 'boolean') {
        p.is_quick_access = patch.is_quick_access;
      }
      if (adjConfig) {
        const { target, percent, rounding } = adjConfig;
        if (target === 'sell_price') {
          if (p.sell_price > 0) {
            p.sell_price = computeAdjustedPrice(p.sell_price, percent, rounding);
          }
        } else if (target === 'cost_price') {
          if (p.cost_price > 0) {
            p.cost_price = computeAdjustedPrice(p.cost_price, percent, rounding);
          }
        } else if (target === 'both') {
          if (p.cost_price > 0) {
            p.cost_price = computeAdjustedPrice(p.cost_price, percent, rounding);
          }
          if (p.sell_price > 0) {
            p.sell_price = computeAdjustedPrice(p.sell_price, percent, rounding);
          }
        } else if (target === 'sell_from_cost') {
          if (p.cost_price > 0) {
            p.sell_price = computeAdjustedPrice(p.cost_price, percent, rounding);
          }
        }
      }
      p.updated_at = now;
      stmt.run(p.category, p.is_quick_access ? 1 : 0, p.cost_price, p.sell_price, p.updated_at, p.id);
      productById.set(p.id, p);
      updated++;
    }

    if (adjConfig && adjConfig.includeUnits && adjConfig.target !== 'cost_price') {
      const matchedIds = Array.from(productById.keys());
      const unitPlaceholders = matchedIds.map(() => '?').join(', ');
      const unitRows = db
        .prepare(`SELECT * FROM product_units WHERE product_id IN (${unitPlaceholders})`)
        .all(...matchedIds) as Record<string, unknown>[];
      const units = parseUnits(unitRows);
      const updateUnitStmt = db.prepare('UPDATE product_units SET sell_price = ? WHERE id = ?');
      const { target, percent, rounding } = adjConfig;

      for (const u of units) {
        const p = productById.get(u.product_id);
        if (!p) continue;
        if (target === 'sell_price' || target === 'both') {
          if (u.sell_price > 0) {
            const nextPrice = computeAdjustedPrice(u.sell_price, percent, rounding);
            updateUnitStmt.run(nextPrice, u.id);
          }
        } else if (target === 'sell_from_cost') {
          if (p.cost_price > 0) {
            const nextPrice = computeAdjustedPrice(
              p.cost_price * u.conversion_rate,
              percent,
              rounding
            );
            updateUnitStmt.run(nextPrice, u.id);
          }
        }
      }
    }

    return { updated };
  });
}

export async function stockInProduct(
  productId: string,
  input: StockInInput
): Promise<ProductWithDetails> {
  await ensureInitialized();
  const db = getDb();
  return runInTransaction(db, () => {
    if (input.quantity <= 0) {
      throw new Error('Số lượng nhập phải lớn hơn 0.');
    }

    const row = db
      .prepare('SELECT * FROM products WHERE id = ?')
      .get(productId) as Record<string, unknown> | undefined;
    if (!row) throw new Error('Không tìm thấy sản phẩm.');
    const product = parseProducts([row])[0];

    const prodUnits = parseUnits(
      db
        .prepare('SELECT * FROM product_units WHERE product_id = ?')
        .all(productId) as Record<string, unknown>[]
    );
    const prodBatches = parseBatches(
      db
        .prepare('SELECT * FROM batches WHERE product_id = ?')
        .all(productId) as Record<string, unknown>[]
    );

    let conversionRate = 1;
    if (input.unit_name && input.unit_name !== product.base_unit) {
      const matched = prodUnits.find((u) => u.unit_name === input.unit_name);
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
      `LO-${getTodayVN().replace(/-/g, '')}-${(prodBatches.length + 1)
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
    prodBatches.push(newBatch);
    syncProductSummary(product, prodBatches);

    const log: StockLog = {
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
    };

    db.prepare(`
      UPDATE products
      SET cost_price = ?, current_stock = ?, nearest_expiry_date = ?, updated_at = ?
      WHERE id = ?
    `).run(
      product.cost_price,
      product.current_stock,
      product.nearest_expiry_date,
      product.updated_at,
      productId
    );
    insertBatches(db, [newBatch]);
    insertStockLogs(db, [log]);

    return {
      ...product,
      units: prodUnits,
      batches: sortBatchesFefo(prodBatches.filter((b) => b.remaining_qty > 0)),
    };
  });
}

export async function adjustProductStock(
  productId: string,
  input: StockAdjustmentInput
): Promise<ProductWithDetails> {
  await ensureInitialized();
  const db = getDb();
  return runInTransaction(db, () => {
    const row = db
      .prepare('SELECT * FROM products WHERE id = ?')
      .get(productId) as Record<string, unknown> | undefined;
    if (!row) throw new Error('Không tìm thấy sản phẩm.');
    const product = parseProducts([row])[0];

    const prodUnits = parseUnits(
      db
        .prepare('SELECT * FROM product_units WHERE product_id = ?')
        .all(productId) as Record<string, unknown>[]
    );
    const prodBatches = parseBatches(
      db
        .prepare('SELECT * FROM batches WHERE product_id = ?')
        .all(productId) as Record<string, unknown>[]
    );

    const targetStock = roundQty(input.new_stock);
    const delta = roundQty(targetStock - product.current_stock);
    if (delta === 0) {
      return {
        ...product,
        units: prodUnits,
        batches: sortBatchesFefo(prodBatches.filter((b) => b.remaining_qty > 0)),
      };
    }

    const now = new Date().toISOString();

    if (delta < 0) {
      let toDeduct = Math.abs(delta);
      const activeBatches = sortBatchesFefo(prodBatches.filter((b) => b.remaining_qty > 0));
      const updateBatchStmt = db.prepare('UPDATE batches SET remaining_qty = ? WHERE id = ?');
      for (const b of activeBatches) {
        if (toDeduct <= 0) break;
        const take = roundQty(Math.min(b.remaining_qty, toDeduct));
        b.remaining_qty = roundQty(b.remaining_qty - take);
        toDeduct = roundQty(toDeduct - take);
        updateBatchStmt.run(b.remaining_qty, b.id);
      }
    } else {
      const deficit = product.current_stock < 0 ? Math.abs(product.current_stock) : 0;
      const addToBatch = roundQty(Math.max(0, delta - deficit));
      if (addToBatch > 0) {
        const newBatch: Batch = {
          id: newId('batch'),
          product_id: productId,
          batch_code: `KK-${getTodayVN().replace(/-/g, '')}`,
          expiry_date: input.expiry_date || product.nearest_expiry_date || '',
          initial_qty: addToBatch,
          remaining_qty: addToBatch,
          cost_price: product.cost_price,
          supplier: 'Kiểm kho',
          received_at: now,
        };
        prodBatches.push(newBatch);
        insertBatches(db, [newBatch]);
      }
    }

    product.current_stock = targetStock;
    product.updated_at = now;
    syncProductSummary(product, prodBatches);

    db.prepare(
      'UPDATE products SET current_stock = ?, nearest_expiry_date = ?, updated_at = ? WHERE id = ?'
    ).run(product.current_stock, product.nearest_expiry_date, product.updated_at, productId);

    insertStockLogs(db, [
      {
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
      },
    ]);

    return {
      ...product,
      units: prodUnits,
      batches: sortBatchesFefo(prodBatches.filter((b) => b.remaining_qty > 0)),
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
  const db = getDb();
  return runInTransaction(db, () => {
    if (!input.name.trim()) throw new Error('Vui lòng nhập tên khách hàng.');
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
    insertCustomers(db, [customer]);
    return customer;
  });
}

export async function updateCustomer(
  customerId: string,
  input: { name: string; phone?: string; address?: string; note?: string }
): Promise<Customer> {
  await ensureInitialized();
  const db = getDb();
  return runInTransaction(db, () => {
    const row = db
      .prepare('SELECT * FROM customers WHERE id = ?')
      .get(customerId) as Record<string, unknown> | undefined;
    if (!row) throw new Error('Không tìm thấy khách hàng.');

    const customer = parseCustomers([row])[0];
    customer.name = input.name.trim() || customer.name;
    customer.phone = input.phone?.trim() || '';
    customer.address = input.address?.trim() || '';
    customer.note = input.note?.trim() || '';
    customer.updated_at = new Date().toISOString();

    db.prepare(
      'UPDATE customers SET name = ?, phone = ?, address = ?, note = ?, updated_at = ? WHERE id = ?'
    ).run(
      customer.name,
      customer.phone,
      customer.address,
      customer.note,
      customer.updated_at,
      customerId
    );
    return customer;
  });
}

export async function deleteCustomer(customerId: string): Promise<void> {
  await ensureInitialized();
  const db = getDb();
  runInTransaction(db, () => {
    const res = db.prepare('DELETE FROM customers WHERE id = ?').run(customerId);
    if (res.changes === 0) {
      throw new Error('Không tìm thấy khách hàng.');
    }
    db.prepare('DELETE FROM debt_transactions WHERE customer_id = ?').run(customerId);
  });
}

export async function recordDebtPayment(
  customerId: string,
  input: DebtPaymentInput
): Promise<{ customer: Customer; transaction: DebtTransaction }> {
  await ensureInitialized();
  const db = getDb();
  return runInTransaction(db, () => {
    const amount = roundVND(input.amount);
    if (amount <= 0) throw new Error('Số tiền thu nợ phải lớn hơn 0.');

    const row = db
      .prepare('SELECT * FROM customers WHERE id = ?')
      .get(customerId) as Record<string, unknown> | undefined;
    if (!row) throw new Error('Không tìm thấy khách hàng.');

    const customer = parseCustomers([row])[0];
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

    db.prepare('UPDATE customers SET total_debt = ?, updated_at = ? WHERE id = ?').run(
      customer.total_debt,
      customer.updated_at,
      customer.id
    );
    insertDebtTransactions(db, [txn]);

    return { customer, transaction: txn };
  });
}

export async function createOrder(input: CreateOrderInput): Promise<Order> {
  await ensureInitialized();
  const db = getDb();
  return runInTransaction(db, () => {
    if (!input.items || input.items.length === 0) {
      throw new Error('Giỏ hàng đang trống.');
    }

    const products = parseProducts(
      db.prepare('SELECT * FROM products').all() as Record<string, unknown>[]
    );
    const units = parseUnits(
      db.prepare('SELECT * FROM product_units').all() as Record<string, unknown>[]
    );
    const batches = parseBatches(
      db.prepare('SELECT * FROM batches').all() as Record<string, unknown>[]
    );
    const orderDates = db.prepare('SELECT created_at FROM orders').all() as Array<{
      created_at: string;
    }>;

    const now = new Date().toISOString();
    const todayVN = getTodayVN();
    const todayCompact = todayVN.replace(/-/g, '').slice(2);
    const todayOrdersCount = orderDates.filter((o) => getIsoDateVN(o.created_at) === todayVN).length;
    const orderCode = `HD${todayCompact}-${(todayOrdersCount + 1).toString().padStart(3, '0')}`;
    const orderId = newId('ord');

    let customer: Customer | undefined;
    if (input.customer_id) {
      const custRow = db
        .prepare('SELECT * FROM customers WHERE id = ?')
        .get(input.customer_id) as Record<string, unknown> | undefined;
      if (!custRow) throw new Error('Không tìm thấy khách hàng.');
      customer = parseCustomers([custRow])[0];
    }

    let subtotal = 0;
    let totalCost = 0;
    const createdItems: OrderItem[] = [];
    const newLogs: StockLog[] = [];
    const touchedProducts = new Set<Product>();
    const touchedBatches = new Set<Batch>();

    for (const itemIn of input.items) {
      const isTemp = Boolean(itemIn.is_temporary) || !String(itemIn.product_id || '').trim();
      if (isTemp) {
        const tempName = String(itemIn.product_name || '').trim();
        if (!tempName) throw new Error('Thiếu tên sản phẩm tạm.');
        const qty = roundQty(itemIn.quantity);
        if (qty <= 0) throw new Error(`Số lượng không hợp lệ cho ${tempName}.`);
        const unitPrice = roundVND(itemIn.unit_price ?? 0);
        if (!Number.isFinite(unitPrice) || unitPrice < 0) {
          throw new Error(`Đơn giá không hợp lệ cho ${tempName}.`);
        }
        const unitCost = roundVND(Math.max(0, Number(itemIn.unit_cost) || 0));
        const unitName = String(itemIn.unit_name || '').trim() || 'Cái';
        let lineTotal = roundVND(qty * unitPrice);
        if (itemIn.line_total !== undefined && itemIn.line_total !== null) {
          const customLineTotal = roundVND(Number(itemIn.line_total));
          if (!Number.isFinite(customLineTotal) || customLineTotal < 0) {
            throw new Error(`Thành tiền không hợp lệ cho ${tempName}.`);
          }
          lineTotal = customLineTotal;
        }
        const roundedItemCost = roundVND(qty * unitCost);
        const lineProfit = roundVND(lineTotal - roundedItemCost);

        subtotal += lineTotal;
        totalCost += roundedItemCost;

        createdItems.push({
          id: newId('item'),
          order_id: orderId,
          order_code: orderCode,
          product_id: '',
          product_name: tempName,
          unit_name: unitName,
          conversion_rate: 1,
          quantity: qty,
          base_quantity: qty,
          unit_price: unitPrice,
          unit_cost: unitCost,
          line_total: lineTotal,
          line_profit: lineProfit,
          batch_allocations: [],
        });
        continue;
      }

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
      if (!Number.isFinite(unitPrice) || unitPrice < 0) {
        throw new Error(`Đơn giá không hợp lệ cho ${product.name}.`);
      }
      const baseQuantity = roundQty(qty * conversionRate);
      let lineTotal = roundVND(qty * unitPrice);
      if (itemIn.line_total !== undefined && itemIn.line_total !== null) {
        const customLineTotal = roundVND(Number(itemIn.line_total));
        if (!Number.isFinite(customLineTotal) || customLineTotal < 0) {
          throw new Error(`Thành tiền không hợp lệ cho ${product.name}.`);
        }
        lineTotal = customLineTotal;
      }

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
        touchedBatches.add(batch);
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
      touchedProducts.add(product);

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

      newLogs.push({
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

    const newDebtTxns: DebtTransaction[] = [];
    if (debtAmount > 0 && customer) {
      customer.total_debt = roundVND(customer.total_debt + debtAmount);
      customer.updated_at = now;
      newDebtTxns.push({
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

    const updateProductStmt = db.prepare(
      'UPDATE products SET current_stock = ?, nearest_expiry_date = ?, updated_at = ? WHERE id = ?'
    );
    for (const p of touchedProducts) {
      updateProductStmt.run(p.current_stock, p.nearest_expiry_date, p.updated_at, p.id);
    }

    const updateBatchStmt = db.prepare('UPDATE batches SET remaining_qty = ? WHERE id = ?');
    for (const b of touchedBatches) {
      updateBatchStmt.run(b.remaining_qty, b.id);
    }

    if (debtAmount > 0 && customer) {
      db.prepare('UPDATE customers SET total_debt = ?, updated_at = ? WHERE id = ?').run(
        customer.total_debt,
        customer.updated_at,
        customer.id
      );
      insertDebtTransactions(db, newDebtTxns);
    }

    insertOrders(db, [order]);
    insertOrderItems(db, createdItems);
    insertStockLogs(db, newLogs);

    return { ...order, items: createdItems };
  });
}

export async function voidOrder(orderId: string, reason: string): Promise<Order> {
  await ensureInitialized();
  const db = getDb();
  return runInTransaction(db, () => {
    const orderRow = db
      .prepare('SELECT * FROM orders WHERE id = ?')
      .get(orderId) as Record<string, unknown> | undefined;
    if (!orderRow) throw new Error('Không tìm thấy đơn hàng.');
    const order = parseOrders([orderRow])[0];
    if (order.status === 'voided') throw new Error('Đơn hàng này đã được hủy trước đó.');

    const items = parseOrderItems(
      db
        .prepare('SELECT * FROM order_items WHERE order_id = ?')
        .all(order.id) as Record<string, unknown>[]
    );
    const products = parseProducts(
      db.prepare('SELECT * FROM products').all() as Record<string, unknown>[]
    );
    const batches = parseBatches(
      db.prepare('SELECT * FROM batches').all() as Record<string, unknown>[]
    );

    const now = new Date().toISOString();
    order.status = 'voided';
    order.voided_at = now;
    order.void_reason = reason?.trim() || 'Hủy đơn hàng';

    const touchedProducts = new Set<Product>();
    const touchedBatches = new Set<Batch>();
    const newLogs: StockLog[] = [];

    for (const item of items) {
      const product = products.find((p) => p.id === item.product_id);
      if (!product) continue;

      for (const alloc of item.batch_allocations || []) {
        const batch = batches.find((b) => b.id === alloc.batch_id);
        if (batch) {
          batch.remaining_qty = roundQty(batch.remaining_qty + alloc.qty);
          touchedBatches.add(batch);
        }
      }

      product.current_stock = roundQty(product.current_stock + item.base_quantity);
      product.updated_at = now;
      syncProductSummary(product, batches);
      touchedProducts.add(product);

      newLogs.push({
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

    db.prepare('UPDATE orders SET status = ?, voided_at = ?, void_reason = ? WHERE id = ?').run(
      order.status,
      order.voided_at,
      order.void_reason,
      order.id
    );

    const updateProductStmt = db.prepare(
      'UPDATE products SET current_stock = ?, nearest_expiry_date = ?, updated_at = ? WHERE id = ?'
    );
    for (const p of touchedProducts) {
      updateProductStmt.run(p.current_stock, p.nearest_expiry_date, p.updated_at, p.id);
    }

    const updateBatchStmt = db.prepare('UPDATE batches SET remaining_qty = ? WHERE id = ?');
    for (const b of touchedBatches) {
      updateBatchStmt.run(b.remaining_qty, b.id);
    }

    insertStockLogs(db, newLogs);

    if (order.debt_amount > 0 && order.customer_id) {
      const custRow = db
        .prepare('SELECT * FROM customers WHERE id = ?')
        .get(order.customer_id) as Record<string, unknown> | undefined;
      if (custRow) {
        const customer = parseCustomers([custRow])[0];
        const reversed = Math.min(customer.total_debt, order.debt_amount);
        customer.total_debt = roundVND(customer.total_debt - reversed);
        customer.updated_at = now;
        db.prepare('UPDATE customers SET total_debt = ?, updated_at = ? WHERE id = ?').run(
          customer.total_debt,
          customer.updated_at,
          customer.id
        );
        insertDebtTransactions(db, [
          {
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
          },
        ]);
      }
    }

    return { ...order, items };
  });
}

export async function getDashboardSummary(days: number = 7): Promise<DashboardSummary> {
  await ensureInitialized();
  const db = getDb();
  const products = parseProducts(
    db.prepare('SELECT * FROM products').all() as Record<string, unknown>[]
  );
  const customers = parseCustomers(
    db.prepare('SELECT * FROM customers').all() as Record<string, unknown>[]
  );
  const orders = parseOrders(
    db.prepare('SELECT * FROM orders').all() as Record<string, unknown>[]
  );
  const orderItems = parseOrderItems(
    db.prepare('SELECT * FROM order_items').all() as Record<string, unknown>[]
  );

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

  const low_stock_count = products.filter((p) => p.current_stock <= p.min_stock).length;

  const chartDays = days === 30 ? 30 : 7;
  const chart: DashboardSummary['chart'] = [];
  for (let i = chartDays - 1; i >= 0; i--) {
    const dateStr = addDaysToDateStr(today, -i);
    const dayOrders = completedOrders.filter((o) => getIsoDateVN(o.created_at) === dateStr);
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
    const topKey = item.product_id || `temp:${normalizeVi(item.product_name)}:${item.unit_name}`;
    const existing = topMap.get(topKey) || {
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
    topMap.set(topKey, existing);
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
  const db = getDb();
  return runInTransaction(db, () => {
    const parsedRows = parseCsv(csvContent);
    if (parsedRows.length === 0) {
      throw new Error('File CSV không có dữ liệu sản phẩm.');
    }

    const products = parseProducts(
      db.prepare('SELECT * FROM products').all() as Record<string, unknown>[]
    );
    const batches = parseBatches(
      db.prepare('SELECT * FROM batches').all() as Record<string, unknown>[]
    );

    let created = 0;
    let updated = 0;
    let skipped = 0;
    const errors: Array<{ row: number; reason: string }> = [];
    const now = new Date().toISOString();
    const todayCompact = getTodayVN().replace(/-/g, '');

    const updatedProducts: Product[] = [];
    const newProducts: Product[] = [];
    const newBatches: Batch[] = [];
    const newLogs: StockLog[] = [];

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
      const currentStock = parseQtyImport(
        pickCol(rawRow, ['current_stock', 'ton kho', 'so luong']),
        0
      );
      const minStock = parseQtyImport(
        pickCol(rawRow, ['min_stock', 'ton toi thieu', 'canh bao ton']),
        5
      );
      const expiryDate = parseDateImport(
        pickCol(rawRow, ['nearest_expiry_date', 'han su dung', 'hsd'])
      );
      const isQuickAccess = parseBoolImport(pickCol(rawRow, ['is_quick_access', 'ban nhanh']));
      const allowDecimal = parseBoolImport(
        pickCol(rawRow, ['allow_decimal', 'ban so le', 'cho phep le'])
      );
      const imageUrl = pickCol(rawRow, ['image_url', 'anh', 'hinh anh']);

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
        if (imageUrl) {
          existing.image_url = imageUrl;
        }
        if (expiryDate && !existing.nearest_expiry_date) {
          existing.nearest_expiry_date = expiryDate;
        }
        existing.updated_at = now;
        updatedProducts.push(existing);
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
        image_url: imageUrl,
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
        newBatches.push(batch);
        newLogs.push({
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
      newProducts.push(product);
      created++;
    });

    if (updatedProducts.length > 0) {
      const updateStmt = db.prepare(`
        UPDATE products
        SET name = ?, barcode = ?, category = ?, base_unit = ?, cost_price = ?,
            sell_price = ?, min_stock = ?, is_quick_access = ?, allow_decimal = ?,
            image_url = ?, nearest_expiry_date = ?, updated_at = ?
        WHERE id = ?
      `);
      for (const p of updatedProducts) {
        updateStmt.run(
          p.name,
          p.barcode,
          p.category,
          p.base_unit,
          p.cost_price,
          p.sell_price,
          p.min_stock,
          p.is_quick_access ? 1 : 0,
          p.allow_decimal ? 1 : 0,
          p.image_url || '',
          p.nearest_expiry_date,
          p.updated_at,
          p.id
        );
      }
    }

    insertProducts(db, newProducts);
    insertBatches(db, newBatches);
    insertStockLogs(db, newLogs);

    return { created, updated, skipped, errors };
  });
}

export async function exportCsvResource(
  resource: string
): Promise<{ filename: string; content: string }> {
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
  const db = getDb();
  const rawRows = db.prepare(`SELECT * FROM ${key}`).all() as Record<string, unknown>[];
  const rows =
    key === 'products'
      ? (parseProducts(rawRows) as unknown as Record<string, unknown>[])
      : rawRows;

  return {
    filename: `${key}_${getTodayVN()}.csv`,
    content: stringifyCsv(HEADERS[key], rows),
  };
}

function generateBlockCode(name: string): string {
  const normalized = normalizeVi(name)
    .toUpperCase()
    .replace(/[^A-Z0-9\s]+/g, ' ')
    .trim();
  if (!normalized) return 'BLK';
  const words = normalized.split(/\s+/).filter(Boolean);
  if (words.length >= 2) {
    return words
      .map((w) => w[0])
      .join('')
      .slice(0, 4);
  }
  return words[0].slice(0, 4);
}

function blocksOverlap(
  a: { x: number; y: number; w: number; h: number },
  b: { x: number; y: number; w: number; h: number }
): boolean {
  return a.x < b.x + b.w && a.x + a.w > b.x && a.y < b.y + b.h && a.y + a.h > b.y;
}

function findOpenBlockPosition(
  existing: MapBlock[],
  w: number,
  h: number,
  config: StoreMapConfig
): { x: number; y: number } {
  const maxX = Math.max(0, config.cols - w);
  const maxY = Math.max(0, config.rows - h);
  for (let y = 0; y <= maxY; y++) {
    for (let x = 0; x <= maxX; x++) {
      const candidate = { x, y, w, h };
      if (!existing.some((b) => blocksOverlap(candidate, b))) {
        return { x, y };
      }
    }
  }
  return { x: 0, y: 0 };
}

function readStoreMapSync(db: DatabaseSync): StoreMapData {
  const config = readMapConfig(db);
  const blocks = parseMapBlocks(
    db.prepare('SELECT * FROM map_blocks ORDER BY y ASC, x ASC, name ASC').all() as Record<
      string,
      unknown
    >[]
  );
  const placements = parseProductPlacements(
    db
      .prepare('SELECT * FROM product_placements ORDER BY tier ASC, sort_order ASC, created_at ASC')
      .all() as Record<string, unknown>[]
  );
  return { config, blocks, placements };
}

export async function getStoreMap(): Promise<StoreMapData> {
  await ensureInitialized();
  return readStoreMapSync(getDb());
}

export async function updateStoreMapConfig(
  input: Partial<StoreMapConfig>
): Promise<StoreMapConfig> {
  await ensureInitialized();
  const db = getDb();
  return runInTransaction(db, () => {
    const current = readMapConfig(db);
    const next: StoreMapConfig = {
      cols:
        input.cols !== undefined
          ? clampInt(input.cols, MIN_MAP_COLS, MAX_MAP_COLS, current.cols)
          : current.cols,
      rows:
        input.rows !== undefined
          ? clampInt(input.rows, MIN_MAP_ROWS, MAX_MAP_ROWS, current.rows)
          : current.rows,
    };
    writeMapConfig(db, next);
    return next;
  });
}

export async function createMapBlock(input: CreateMapBlockInput): Promise<MapBlock> {
  await ensureInitialized();
  const db = getDb();
  return runInTransaction(db, () => {
    const name = String(input.name || '').trim();
    if (!name) {
      throw new Error('Vui lòng nhập tên khu vực/kệ hàng.');
    }
    if (!VALID_MAP_BLOCK_TYPES.has(input.type)) {
      throw new Error('Loại khu vực không hợp lệ.');
    }
    const color: MapBlockColor =
      input.color === undefined
        ? 'blue'
        : VALID_MAP_BLOCK_COLORS.has(input.color)
          ? input.color
          : (() => {
              throw new Error('Màu sắc khu vực không hợp lệ.');
            })();

    const config = readMapConfig(db);
    const w = clampInt(input.w, 1, config.cols, 4);
    const h = clampInt(input.h, 1, config.rows, 2);
    const defaultTiers = input.type === 'wall' || input.type === 'entrance' ? 0 : 3;
    const tiers = clampInt(input.tiers, 0, 8, defaultTiers);

    let x: number;
    let y: number;
    if (
      input.x !== undefined &&
      input.y !== undefined &&
      Number.isFinite(Number(input.x)) &&
      Number.isFinite(Number(input.y))
    ) {
      x = clampInt(input.x, 0, Math.max(0, config.cols - w), 0);
      y = clampInt(input.y, 0, Math.max(0, config.rows - h), 0);
    } else {
      const existing = parseMapBlocks(
        db.prepare('SELECT * FROM map_blocks').all() as Record<string, unknown>[]
      );
      const pos = findOpenBlockPosition(existing, w, h, config);
      x = input.x !== undefined ? clampInt(input.x, 0, Math.max(0, config.cols - w), pos.x) : pos.x;
      y = input.y !== undefined ? clampInt(input.y, 0, Math.max(0, config.rows - h), pos.y) : pos.y;
    }

    const code = String(input.code || '').trim() || generateBlockCode(name);
    const now = new Date().toISOString();
    const block: MapBlock = {
      id: newId('blk'),
      name,
      code,
      type: input.type,
      x,
      y,
      w,
      h,
      tiers,
      color,
      note: String(input.note || '').trim(),
      image_url: input.image_url?.trim() || '',
      created_at: now,
      updated_at: now,
    };

    insertMapBlocks(db, [block]);
    return block;
  });
}

export async function updateMapBlock(
  id: string,
  input: UpdateMapBlockInput
): Promise<MapBlock> {
  await ensureInitialized();
  const db = getDb();
  return runInTransaction(db, () => {
    const row = db
      .prepare('SELECT * FROM map_blocks WHERE id = ?')
      .get(id) as Record<string, unknown> | undefined;
    if (!row) {
      throw new Error('Không tìm thấy khu vực/kệ hàng.');
    }

    const current = parseMapBlocks([row])[0];
    const config = readMapConfig(db);

    const name = input.name !== undefined ? String(input.name).trim() : current.name;
    if (!name) {
      throw new Error('Tên khu vực/kệ hàng không được để trống.');
    }

    const type: MapBlockType =
      input.type !== undefined
        ? VALID_MAP_BLOCK_TYPES.has(input.type)
          ? input.type
          : (() => {
              throw new Error('Loại khu vực không hợp lệ.');
            })()
        : current.type;

    const color: MapBlockColor =
      input.color !== undefined
        ? VALID_MAP_BLOCK_COLORS.has(input.color)
          ? input.color
          : (() => {
              throw new Error('Màu sắc khu vực không hợp lệ.');
            })()
        : current.color;

    const w = input.w !== undefined ? clampInt(input.w, 1, config.cols, current.w) : clampInt(current.w, 1, config.cols, 1);
    const h = input.h !== undefined ? clampInt(input.h, 1, config.rows, current.h) : clampInt(current.h, 1, config.rows, 1);
    const x =
      input.x !== undefined
        ? clampInt(input.x, 0, Math.max(0, config.cols - w), current.x)
        : clampInt(current.x, 0, Math.max(0, config.cols - w), 0);
    const y =
      input.y !== undefined
        ? clampInt(input.y, 0, Math.max(0, config.rows - h), current.y)
        : clampInt(current.y, 0, Math.max(0, config.rows - h), 0);
    const tiers = input.tiers !== undefined ? clampInt(input.tiers, 0, 8, current.tiers) : current.tiers;
    const code = input.code !== undefined ? String(input.code).trim() || current.code : current.code;
    const note = input.note !== undefined ? String(input.note).trim() : current.note;
    const image_url = input.image_url !== undefined ? input.image_url.trim() : current.image_url;
    const now = new Date().toISOString();

    if (tiers < current.tiers) {
      if (tiers === 0) {
        db.prepare('DELETE FROM product_placements WHERE block_id = ?').run(id);
      } else {
        const targetExistingRows = db
          .prepare('SELECT product_id FROM product_placements WHERE block_id = ? AND tier = ?')
          .all(id, tiers) as Array<{ product_id: string }>;
        const occupiedProductIds = new Set(targetExistingRows.map((r) => r.product_id));

        const overflowRows = db
          .prepare(
            'SELECT id, product_id FROM product_placements WHERE block_id = ? AND tier > ? ORDER BY tier ASC, sort_order ASC, created_at ASC'
          )
          .all(id, tiers) as Array<{ id: string; product_id: string }>;

        const deleteOverflowStmt = db.prepare('DELETE FROM product_placements WHERE id = ?');
        const moveOverflowStmt = db.prepare(
          'UPDATE product_placements SET tier = ?, updated_at = ? WHERE id = ?'
        );

        for (const overflow of overflowRows) {
          if (occupiedProductIds.has(overflow.product_id)) {
            deleteOverflowStmt.run(overflow.id);
          } else {
            moveOverflowStmt.run(tiers, now, overflow.id);
            occupiedProductIds.add(overflow.product_id);
          }
        }
      }
    }

    const updated: MapBlock = {
      ...current,
      name,
      code,
      type,
      x,
      y,
      w,
      h,
      tiers,
      color,
      note,
      image_url,
      updated_at: now,
    };

    db.prepare(`
      UPDATE map_blocks
      SET name = ?, code = ?, type = ?, x = ?, y = ?, w = ?, h = ?,
          tiers = ?, color = ?, note = ?, image_url = ?, updated_at = ?
      WHERE id = ?
    `).run(
      updated.name,
      updated.code,
      updated.type,
      updated.x,
      updated.y,
      updated.w,
      updated.h,
      updated.tiers,
      updated.color,
      updated.note,
      updated.image_url,
      updated.updated_at,
      id
    );

    return updated;
  });
}

export async function saveMapBlockImage(
  blockId: string,
  dataUrl: string
): Promise<MapBlock> {
  await ensureInitialized();
  const db = getDb();

  const existingRow = db
    .prepare('SELECT id, image_url FROM map_blocks WHERE id = ?')
    .get(blockId) as { id: string; image_url: string } | undefined;
  if (!existingRow) {
    throw new Error('Không tìm thấy khối trên sơ đồ.');
  }

  const nextImageUrl = validateAndWriteUpload('block', blockId, dataUrl);

  let prevImageUrl = '';
  let updated: MapBlock;
  try {
    const result = runInTransaction(db, () => {
      const row = db
        .prepare('SELECT * FROM map_blocks WHERE id = ?')
        .get(blockId) as Record<string, unknown> | undefined;
      if (!row) {
        throw new Error('Không tìm thấy khối trên sơ đồ.');
      }
      const block = parseMapBlocks([row])[0];
      const oldUrl = block.image_url;
      block.image_url = nextImageUrl;
      block.updated_at = new Date().toISOString();

      db.prepare('UPDATE map_blocks SET image_url = ?, updated_at = ? WHERE id = ?').run(
        block.image_url,
        block.updated_at,
        blockId
      );

      return { prevUrl: oldUrl, block };
    });
    prevImageUrl = result.prevUrl;
    updated = result.block;
  } catch (err) {
    tryUnlinkUpload(nextImageUrl);
    throw err;
  }

  if (prevImageUrl && prevImageUrl !== nextImageUrl) {
    tryUnlinkUpload(prevImageUrl);
  }
  return updated;
}

export async function deleteMapBlockImage(blockId: string): Promise<MapBlock> {
  await ensureInitialized();
  const db = getDb();
  const { prevUrl, block } = runInTransaction(db, () => {
    const row = db
      .prepare('SELECT * FROM map_blocks WHERE id = ?')
      .get(blockId) as Record<string, unknown> | undefined;
    if (!row) {
      throw new Error('Không tìm thấy khối trên sơ đồ.');
    }
    const parsed = parseMapBlocks([row])[0];
    const oldUrl = parsed.image_url;
    parsed.image_url = '';
    parsed.updated_at = new Date().toISOString();

    db.prepare('UPDATE map_blocks SET image_url = ?, updated_at = ? WHERE id = ?').run(
      '',
      parsed.updated_at,
      blockId
    );

    return { prevUrl: oldUrl, block: parsed };
  });

  if (prevUrl) {
    tryUnlinkUpload(prevUrl);
  }
  return block;
}

export async function deleteMapBlock(id: string): Promise<void> {
  await ensureInitialized();
  const db = getDb();
  const prevImageUrl = runInTransaction(db, () => {
    const existing = db
      .prepare('SELECT image_url FROM map_blocks WHERE id = ?')
      .get(id) as { image_url: string } | undefined;
    if (!existing) {
      throw new Error('Không tìm thấy khu vực/kệ hàng.');
    }
    db.prepare('DELETE FROM map_blocks WHERE id = ?').run(id);
    return existing.image_url;
  });
  tryUnlinkUpload(prevImageUrl);
}

export async function createProductPlacement(
  input: CreatePlacementInput
): Promise<ProductPlacement> {
  await ensureInitialized();
  const db = getDb();
  return runInTransaction(db, () => {
    const productId = String(input.product_id || '').trim();
    const blockId = String(input.block_id || '').trim();
    if (!productId || !blockId) {
      throw new Error('Thiếu thông tin sản phẩm hoặc khu vực.');
    }

    const productExists = db
      .prepare('SELECT id FROM products WHERE id = ?')
      .get(productId) as { id: string } | undefined;
    if (!productExists) {
      throw new Error('Không tìm thấy sản phẩm.');
    }

    const blockRow = db
      .prepare('SELECT * FROM map_blocks WHERE id = ?')
      .get(blockId) as Record<string, unknown> | undefined;
    if (!blockRow) {
      throw new Error('Không tìm thấy khu vực/kệ hàng.');
    }
    const block = parseMapBlocks([blockRow])[0];
    if (block.tiers < 1) {
      throw new Error('Khu vực này không có tầng kệ để xếp hàng.');
    }

    const rawTier = Number(input.tier);
    if (!Number.isFinite(rawTier)) {
      throw new Error('Tầng kệ không hợp lệ.');
    }
    const tier = Math.trunc(rawTier);
    if (tier < 1 || tier > block.tiers) {
      throw new Error(`Tầng kệ phải từ 1 đến ${block.tiers}.`);
    }

    const now = new Date().toISOString();
    const slotNote = input.slot_note !== undefined ? String(input.slot_note).trim() : undefined;

    const existingRow = db
      .prepare(
        'SELECT * FROM product_placements WHERE product_id = ? AND block_id = ? AND tier = ?'
      )
      .get(productId, blockId, tier) as Record<string, unknown> | undefined;

    if (existingRow) {
      const existing = parseProductPlacements([existingRow])[0];
      const nextNote = slotNote !== undefined ? slotNote : existing.slot_note;
      db.prepare('UPDATE product_placements SET slot_note = ?, updated_at = ? WHERE id = ?').run(
        nextNote,
        now,
        existing.id
      );
      return { ...existing, slot_note: nextNote, updated_at: now };
    }

    const maxOrderRow = db
      .prepare(
        'SELECT COALESCE(MAX(sort_order), -1) AS max_order FROM product_placements WHERE block_id = ? AND tier = ?'
      )
      .get(blockId, tier) as { max_order: number };

    const placement: ProductPlacement = {
      id: newId('plc'),
      product_id: productId,
      block_id: blockId,
      tier,
      slot_note: slotNote ?? '',
      sort_order: Number(maxOrderRow.max_order) + 1,
      created_at: now,
      updated_at: now,
    };

    insertProductPlacements(db, [placement]);
    return placement;
  });
}

export async function updateProductPlacement(
  id: string,
  input: UpdatePlacementInput
): Promise<ProductPlacement> {
  await ensureInitialized();
  const db = getDb();
  return runInTransaction(db, () => {
    const row = db
      .prepare('SELECT * FROM product_placements WHERE id = ?')
      .get(id) as Record<string, unknown> | undefined;
    if (!row) {
      throw new Error('Không tìm thấy vị trí xếp hàng.');
    }

    const current = parseProductPlacements([row])[0];
    const targetBlockId =
      input.block_id !== undefined ? String(input.block_id).trim() : current.block_id;

    const blockRow = db
      .prepare('SELECT * FROM map_blocks WHERE id = ?')
      .get(targetBlockId) as Record<string, unknown> | undefined;
    if (!blockRow) {
      throw new Error('Không tìm thấy khu vực/kệ hàng.');
    }
    const block = parseMapBlocks([blockRow])[0];
    if (block.tiers < 1) {
      throw new Error('Khu vực này không có tầng kệ để xếp hàng.');
    }

    let targetTier = current.tier;
    if (input.tier !== undefined) {
      const rawTier = Number(input.tier);
      if (!Number.isFinite(rawTier)) {
        throw new Error('Tầng kệ không hợp lệ.');
      }
      targetTier = Math.trunc(rawTier);
    }
    if (targetTier < 1 || targetTier > block.tiers) {
      throw new Error(`Tầng kệ phải từ 1 đến ${block.tiers}.`);
    }

    const conflict = db
      .prepare(
        'SELECT id FROM product_placements WHERE product_id = ? AND block_id = ? AND tier = ? AND id != ?'
      )
      .get(current.product_id, targetBlockId, targetTier, id) as { id: string } | undefined;
    if (conflict) {
      throw new Error('Sản phẩm đã được xếp ở tầng này của khu vực.');
    }

    const nextSlotNote =
      input.slot_note !== undefined ? String(input.slot_note).trim() : current.slot_note;
    const nextSortOrder =
      input.sort_order !== undefined && Number.isFinite(Number(input.sort_order))
        ? Math.round(Number(input.sort_order))
        : current.sort_order;
    const now = new Date().toISOString();

    const updated: ProductPlacement = {
      ...current,
      block_id: targetBlockId,
      tier: targetTier,
      slot_note: nextSlotNote,
      sort_order: nextSortOrder,
      updated_at: now,
    };

    db.prepare(`
      UPDATE product_placements
      SET block_id = ?, tier = ?, slot_note = ?, sort_order = ?, updated_at = ?
      WHERE id = ?
    `).run(
      updated.block_id,
      updated.tier,
      updated.slot_note,
      updated.sort_order,
      updated.updated_at,
      id
    );

    return updated;
  });
}

export async function deleteProductPlacement(id: string): Promise<void> {
  await ensureInitialized();
  const db = getDb();
  runInTransaction(db, () => {
    const res = db.prepare('DELETE FROM product_placements WHERE id = ?').run(id);
    if (res.changes === 0) {
      throw new Error('Không tìm thấy vị trí xếp hàng.');
    }
  });
}

export async function seedSampleStoreMap(force = false): Promise<StoreMapData> {
  await ensureInitialized();
  const db = getDb();
  const { map, removedImageUrls } = runInTransaction(db, () => {
    let oldImageUrls: string[] = [];
    if (!force) {
      const countRow = db.prepare('SELECT COUNT(*) AS cnt FROM map_blocks').get() as {
        cnt: number;
      };
      if (countRow.cnt > 0) {
        return { map: readStoreMapSync(db), removedImageUrls: oldImageUrls };
      }
    } else {
      oldImageUrls = (
        db.prepare("SELECT image_url FROM map_blocks WHERE image_url != ''").all() as Array<{
          image_url: string;
        }>
      ).map((r) => r.image_url);
      db.exec('DELETE FROM product_placements; DELETE FROM map_blocks;');
    }

    const productRows = db.prepare('SELECT id FROM products').all() as Array<{ id: string }>;
    const sample = buildSampleStoreMap(productRows.map((p) => p.id));
    writeMapConfig(db, sample.config);
    insertMapBlocks(db, sample.blocks);
    insertProductPlacements(db, sample.placements);
    return { map: readStoreMapSync(db), removedImageUrls: oldImageUrls };
  });
  for (const url of removedImageUrls) {
    tryUnlinkUpload(url);
  }
  return map;
}

function hashApiKeyToken(token: string): string {
  return crypto.createHash('sha256').update(token, 'utf8').digest('hex');
}

export async function createApiKey(input: {
  name: string;
  scope?: ApiKeyScope;
}): Promise<CreateApiKeyResult> {
  await ensureInitialized();
  const name = String(input?.name || '').trim();
  if (!name) {
    throw new Error('Vui lòng nhập tên API key.');
  }
  const rawScope = input?.scope ?? 'read';
  if (rawScope !== 'read' && rawScope !== 'read_write') {
    throw new Error('Quyền API key không hợp lệ. Chỉ hỗ trợ "read" hoặc "read_write".');
  }
  const scope: ApiKeyScope = rawScope;
  const token = `pos_sk_${crypto.randomBytes(24).toString('hex')}`;
  const prefix = token.slice(0, 14);
  const id = newId('key');
  const now = new Date().toISOString();
  const tokenHash = hashApiKeyToken(token);

  const db = getDb();
  db.prepare(
    `INSERT INTO api_keys (id, name, prefix, token_hash, scope, created_at, last_used_at)
     VALUES (?, ?, ?, ?, ?, ?, ?)`
  ).run(id, name, prefix, tokenHash, scope, now, '');

  return {
    key: { id, name, prefix, scope, created_at: now, last_used_at: '' },
    token,
  };
}

export async function listApiKeys(): Promise<ApiKeyRecord[]> {
  await ensureInitialized();
  const db = getDb();
  const rows = db
    .prepare(
      'SELECT id, name, prefix, scope, created_at, last_used_at FROM api_keys ORDER BY created_at DESC'
    )
    .all() as Record<string, unknown>[];
  return rows.map((r) => ({
    id: str(r.id),
    name: str(r.name),
    prefix: str(r.prefix),
    scope: str(r.scope) === 'read_write' ? 'read_write' : 'read',
    created_at: str(r.created_at),
    last_used_at: str(r.last_used_at),
  }));
}

export async function revokeApiKey(id: string): Promise<void> {
  await ensureInitialized();
  const db = getDb();
  const res = db.prepare('DELETE FROM api_keys WHERE id = ?').run(String(id || '').trim());
  if (Number(res.changes) === 0) {
    throw new Error('Không tìm thấy API key.');
  }
}

export async function authenticateApiKey(
  token: string
): Promise<{ id: string; scope: ApiKeyScope } | null> {
  if (!token || !token.startsWith('pos_sk_')) {
    return null;
  }
  await ensureInitialized();
  const db = getDb();
  const tokenHash = hashApiKeyToken(token);
  const row = db
    .prepare('SELECT id, scope, last_used_at FROM api_keys WHERE token_hash = ?')
    .get(tokenHash) as { id: string; scope: string; last_used_at: string } | undefined;
  if (!row) {
    return null;
  }
  const lastUsedMs = row.last_used_at ? Date.parse(row.last_used_at) : Number.NaN;
  if (!row.last_used_at || Number.isNaN(lastUsedMs) || Date.now() - lastUsedMs > 60_000) {
    db.prepare('UPDATE api_keys SET last_used_at = ? WHERE id = ?').run(
      new Date().toISOString(),
      row.id
    );
  }
  return {
    id: row.id,
    scope: row.scope === 'read_write' ? 'read_write' : 'read',
  };
}

function buildLocationsByProductId(db: DatabaseSync): Map<string, ProductLocationBrief[]> {
  const blocks = parseMapBlocks(
    db.prepare('SELECT * FROM map_blocks').all() as Record<string, unknown>[]
  );
  const blockMap = new Map(blocks.map((b) => [b.id, b]));
  const placements = parseProductPlacements(
    db
      .prepare('SELECT * FROM product_placements ORDER BY tier ASC, sort_order ASC, created_at ASC')
      .all() as Record<string, unknown>[]
  );
  const result = new Map<string, ProductLocationBrief[]>();
  for (const plc of placements) {
    const block = blockMap.get(plc.block_id);
    if (!block) continue;
    const brief: ProductLocationBrief = {
      block_id: block.id,
      block_code: block.code,
      block_name: block.name,
      tier: plc.tier,
      slot_note: plc.slot_note,
    };
    const list = result.get(plc.product_id);
    if (list) list.push(brief);
    else result.set(plc.product_id, [brief]);
  }
  return result;
}

export async function searchProducts(params: {
  q?: string;
  category?: string;
  low_stock?: boolean;
  expiring_days?: number;
  limit?: number;
  offset?: number;
}): Promise<ProductSearchResponse> {
  const allProducts = await getProductsWithDetails();
  const db = getDb();
  const locationsByProduct = buildLocationsByProductId(db);
  const today = getTodayVN();

  const rawQ = String(params.q || '').trim();
  const normQ = rawQ ? normalizeVi(rawQ) : '';
  const categoryFilter = String(params.category || '').trim().toLowerCase();
  const hasExpiringFilter =
    params.expiring_days !== undefined && Number.isFinite(Number(params.expiring_days));
  const expiringDays = hasExpiringFilter ? Number(params.expiring_days) : 0;

  let matched = allProducts;

  if (normQ) {
    const normTokens = normQ.split(/\s+/).filter(Boolean);
    matched = matched.filter((p) => {
      const fields = [
        normalizeVi(p.name),
        normalizeVi(p.sku),
        p.barcode ? normalizeVi(p.barcode) : '',
        ...p.units.map((u) => (u.barcode ? normalizeVi(u.barcode) : '')),
      ];
      return normTokens.every((tok) => fields.some((field) => field.includes(tok)));
    });
  }

  if (categoryFilter) {
    matched = matched.filter((p) => p.category.trim().toLowerCase() === categoryFilter);
  }

  if (params.low_stock) {
    matched = matched.filter((p) => p.current_stock <= p.min_stock);
  }

  if (hasExpiringFilter) {
    matched = matched.filter((p) => {
      const d = daysUntilExpiry(p.nearest_expiry_date, today);
      return d !== null && d <= expiringDays;
    });
  }

  const rawLimit = Number(params.limit);
  const limit = Number.isFinite(rawLimit)
    ? Math.max(1, Math.min(100, Math.trunc(rawLimit)))
    : 20;
  const rawOffset = Number(params.offset);
  const offset = Number.isFinite(rawOffset) ? Math.max(0, Math.trunc(rawOffset)) : 0;

  const total = matched.length;
  const items: ProductSearchItem[] = matched.slice(offset, offset + limit).map((p) => ({
    ...p,
    locations: locationsByProduct.get(p.id) || [],
  }));

  return { total, limit, offset, items };
}

export async function getProductByIdWithLocations(id: string): Promise<ProductSearchItem | null> {
  const allProducts = await getProductsWithDetails();
  const product = allProducts.find((p) => p.id === id);
  if (!product) {
    return null;
  }
  const locationsByProduct = buildLocationsByProductId(getDb());
  return {
    ...product,
    locations: locationsByProduct.get(product.id) || [],
  };
}

export async function getAgentStoreSummary(): Promise<AgentStoreSummary> {
  const [dashboard, settings, products, customers, storeMap] = await Promise.all([
    getDashboardSummary(7),
    getSettings(),
    getProductsWithDetails(),
    getCustomers(),
    getStoreMap(),
  ]);
  const today = getTodayVN();
  const categories = mergeProductCategories(settings.custom_categories, products);

  const blockCodeById = new Map(storeMap.blocks.map((b) => [b.id, b.code]));
  const locationStringsByProduct = new Map<string, string[]>();
  const placedProductIds = new Set<string>();
  for (const plc of storeMap.placements) {
    placedProductIds.add(plc.product_id);
    const code = blockCodeById.get(plc.block_id);
    if (!code) continue;
    const label = `${code} • T${plc.tier}`;
    const list = locationStringsByProduct.get(plc.product_id);
    if (list) list.push(label);
    else locationStringsByProduct.set(plc.product_id, [label]);
  }

  const top_debtors = customers
    .filter((c) => c.total_debt > 0)
    .sort((a, b) => b.total_debt - a.total_debt)
    .slice(0, 10)
    .map((c) => ({
      id: c.id,
      name: c.name,
      phone: c.phone,
      total_debt: c.total_debt,
    }));

  const low_stock_items = products
    .filter((p) => p.current_stock <= p.min_stock)
    .sort((a, b) => a.current_stock - a.min_stock - (b.current_stock - b.min_stock))
    .slice(0, 15)
    .map((p) => ({
      id: p.id,
      sku: p.sku,
      name: p.name,
      current_stock: p.current_stock,
      min_stock: p.min_stock,
      base_unit: p.base_unit,
      sell_price: p.sell_price,
      locations: locationStringsByProduct.get(p.id) || [],
    }));

  const expiring_items = products
    .map((p) => ({
      product: p,
      days_left: daysUntilExpiry(p.nearest_expiry_date, today),
    }))
    .filter((entry): entry is { product: ProductWithDetails; days_left: number } => {
      return entry.days_left !== null && entry.days_left <= 30;
    })
    .sort((a, b) => a.days_left - b.days_left)
    .slice(0, 15)
    .map(({ product: p, days_left }) => ({
      id: p.id,
      sku: p.sku,
      name: p.name,
      nearest_expiry_date: p.nearest_expiry_date,
      days_left,
      current_stock: p.current_stock,
      base_unit: p.base_unit,
    }));

  return {
    store_name: settings.store_name,
    date: today,
    today_revenue: dashboard.today_revenue,
    today_profit: dashboard.today_profit,
    today_orders: dashboard.today_orders,
    total_products: products.length,
    categories,
    total_debt: dashboard.total_debt,
    debt_customers_count: dashboard.debt_customers_count,
    top_debtors,
    low_stock_count: dashboard.low_stock_count,
    low_stock_items,
    expiring_soon_count: dashboard.expiring_soon_count,
    expiring_items,
    map_blocks_count: storeMap.blocks.length,
    placed_products_count: placedProductIds.size,
  };
}
