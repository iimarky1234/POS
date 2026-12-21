import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';

let activeDb: DatabaseSync | null = null;
let currentDbPath: string | null = null;
const txDepthMap = new WeakMap<DatabaseSync, number>();

const SCHEMA_SQL = `
CREATE TABLE IF NOT EXISTS _meta (
  key TEXT PRIMARY KEY,
  value TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS products (
  id TEXT PRIMARY KEY,
  sku TEXT NOT NULL,
  barcode TEXT NOT NULL,
  name TEXT NOT NULL,
  category TEXT NOT NULL,
  base_unit TEXT NOT NULL,
  cost_price REAL NOT NULL,
  sell_price REAL NOT NULL,
  current_stock REAL NOT NULL,
  min_stock REAL NOT NULL,
  nearest_expiry_date TEXT NOT NULL,
  is_quick_access INTEGER NOT NULL DEFAULT 0,
  allow_decimal INTEGER NOT NULL DEFAULT 0,
  image_url TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS product_units (
  id TEXT PRIMARY KEY,
  product_id TEXT NOT NULL REFERENCES products(id) ON DELETE CASCADE,
  unit_name TEXT NOT NULL,
  conversion_rate REAL NOT NULL,
  sell_price REAL NOT NULL,
  barcode TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_product_units_product_id ON product_units(product_id);

CREATE TABLE IF NOT EXISTS batches (
  id TEXT PRIMARY KEY,
  product_id TEXT NOT NULL REFERENCES products(id) ON DELETE CASCADE,
  batch_code TEXT NOT NULL,
  expiry_date TEXT NOT NULL,
  initial_qty REAL NOT NULL,
  remaining_qty REAL NOT NULL,
  cost_price REAL NOT NULL,
  supplier TEXT NOT NULL,
  received_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_batches_product_id ON batches(product_id);

CREATE TABLE IF NOT EXISTS stock_logs (
  id TEXT PRIMARY KEY,
  product_id TEXT NOT NULL,
  product_name TEXT NOT NULL,
  type TEXT NOT NULL,
  qty_delta REAL NOT NULL,
  unit_cost REAL NOT NULL,
  batch_code TEXT NOT NULL,
  expiry_date TEXT NOT NULL,
  supplier TEXT NOT NULL,
  reason TEXT NOT NULL,
  ref_id TEXT NOT NULL,
  created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_stock_logs_created_at ON stock_logs(created_at);

CREATE TABLE IF NOT EXISTS customers (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  phone TEXT NOT NULL,
  address TEXT NOT NULL,
  total_debt REAL NOT NULL,
  note TEXT NOT NULL,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS debt_transactions (
  id TEXT PRIMARY KEY,
  customer_id TEXT NOT NULL,
  customer_name TEXT NOT NULL,
  type TEXT NOT NULL,
  amount REAL NOT NULL,
  balance_after REAL NOT NULL,
  order_id TEXT NOT NULL,
  payment_method TEXT NOT NULL,
  note TEXT NOT NULL,
  created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_debt_transactions_customer_id ON debt_transactions(customer_id);

CREATE TABLE IF NOT EXISTS orders (
  id TEXT PRIMARY KEY,
  order_code TEXT NOT NULL,
  created_at TEXT NOT NULL,
  customer_id TEXT NOT NULL,
  customer_name TEXT NOT NULL,
  subtotal REAL NOT NULL,
  discount_type TEXT NOT NULL,
  discount_value REAL NOT NULL,
  discount_amount REAL NOT NULL,
  total REAL NOT NULL,
  payment_method TEXT NOT NULL,
  paid_amount REAL NOT NULL,
  change_amount REAL NOT NULL,
  debt_amount REAL NOT NULL,
  total_cost REAL NOT NULL,
  profit REAL NOT NULL,
  status TEXT NOT NULL,
  voided_at TEXT NOT NULL,
  void_reason TEXT NOT NULL,
  note TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_orders_created_at ON orders(created_at);

CREATE TABLE IF NOT EXISTS order_items (
  id TEXT PRIMARY KEY,
  order_id TEXT NOT NULL REFERENCES orders(id) ON DELETE CASCADE,
  order_code TEXT NOT NULL,
  product_id TEXT NOT NULL,
  product_name TEXT NOT NULL,
  unit_name TEXT NOT NULL,
  conversion_rate REAL NOT NULL,
  quantity REAL NOT NULL,
  base_quantity REAL NOT NULL,
  unit_price REAL NOT NULL,
  unit_cost REAL NOT NULL,
  line_total REAL NOT NULL,
  line_profit REAL NOT NULL,
  batch_allocations_json TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_order_items_order_id ON order_items(order_id);

CREATE TABLE IF NOT EXISTS settings (
  key TEXT PRIMARY KEY,
  value TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS map_blocks (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  code TEXT NOT NULL,
  type TEXT NOT NULL,
  x INTEGER NOT NULL,
  y INTEGER NOT NULL,
  w INTEGER NOT NULL,
  h INTEGER NOT NULL,
  tiers INTEGER NOT NULL DEFAULT 3,
  color TEXT NOT NULL DEFAULT 'blue',
  note TEXT NOT NULL DEFAULT '',
  image_url TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS product_placements (
  id TEXT PRIMARY KEY,
  product_id TEXT NOT NULL REFERENCES products(id) ON DELETE CASCADE,
  block_id TEXT NOT NULL REFERENCES map_blocks(id) ON DELETE CASCADE,
  tier INTEGER NOT NULL DEFAULT 1,
  slot_note TEXT NOT NULL DEFAULT '',
  sort_order INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  UNIQUE(product_id, block_id, tier)
);
CREATE INDEX IF NOT EXISTS idx_product_placements_block_id ON product_placements(block_id);
CREATE INDEX IF NOT EXISTS idx_product_placements_product_id ON product_placements(product_id);

CREATE TABLE IF NOT EXISTS api_keys (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  prefix TEXT NOT NULL,
  token_hash TEXT NOT NULL UNIQUE,
  scope TEXT NOT NULL DEFAULT 'read',
  created_at TEXT NOT NULL,
  last_used_at TEXT NOT NULL DEFAULT ''
);
`;

export function getDataDir(): string {
  return process.env.POS_DATA_DIR || path.resolve(process.cwd(), 'data');
}

export function getDbPath(): string {
  return process.env.POS_DB_PATH || path.join(getDataDir(), 'pos.db');
}

export function getUploadsDir(): string {
  return path.join(getDataDir(), 'uploads');
}

/**
 * Closes the cached SQLite connection if open.
 */
export function closeDb(): void {
  if (!activeDb) {
    currentDbPath = null;
    return;
  }
  try {
    activeDb.close();
  } finally {
    activeDb = null;
    currentDbPath = null;
  }
}

/**
 * Opens or returns the active SQLite connection for `getDbPath()`, ensuring schema exists.
 */
export function getDb(): DatabaseSync {
  const dbPath = getDbPath();
  if (activeDb && currentDbPath === dbPath) {
    return activeDb;
  }
  if (activeDb && currentDbPath !== dbPath) {
    closeDb();
  }

  fs.mkdirSync(path.dirname(dbPath), { recursive: true });
  const db = new DatabaseSync(dbPath);
  try {
    db.exec('PRAGMA journal_mode = WAL; PRAGMA foreign_keys = ON; PRAGMA busy_timeout = 5000;');
    db.exec(SCHEMA_SQL);
    const productCols = db.prepare('PRAGMA table_info(products)').all() as Array<{ name: string }>;
    if (!productCols.some((c) => c.name === 'image_url')) {
      db.exec("ALTER TABLE products ADD COLUMN image_url TEXT NOT NULL DEFAULT ''");
    }
    const mapBlockCols = db.prepare('PRAGMA table_info(map_blocks)').all() as Array<{ name: string }>;
    if (!mapBlockCols.some((c) => c.name === 'image_url')) {
      db.exec("ALTER TABLE map_blocks ADD COLUMN image_url TEXT NOT NULL DEFAULT ''");
    }
  } catch (err) {
    try {
      db.close();
    } catch {
      // Ignore close error while propagating open/DDL failure
    }
    throw err;
  }

  activeDb = db;
  currentDbPath = dbPath;
  return db;
}

/**
 * Executes `fn` inside a SQLite transaction, using savepoints for nested calls.
 */
export function runInTransaction<T>(db: DatabaseSync, fn: () => T): T {
  const depth = txDepthMap.get(db) ?? 0;
  const savepoint = `sp_${depth}`;

  if (depth === 0) {
    db.exec('BEGIN IMMEDIATE');
  } else {
    db.exec(`SAVEPOINT ${savepoint}`);
  }
  txDepthMap.set(db, depth + 1);

  try {
    const result = fn();
    if (depth === 0) {
      db.exec('COMMIT');
    } else {
      db.exec(`RELEASE SAVEPOINT ${savepoint}`);
    }
    return result;
  } catch (err) {
    try {
      if (depth === 0) {
        db.exec('ROLLBACK');
      } else {
        db.exec(`ROLLBACK TO SAVEPOINT ${savepoint}`);
        db.exec(`RELEASE SAVEPOINT ${savepoint}`);
      }
    } catch {
      // Ignore rollback failure when original error is propagating
    }
    throw err;
  } finally {
    if (depth === 0) {
      txDepthMap.delete(db);
    } else {
      txDepthMap.set(db, depth);
    }
  }
}
