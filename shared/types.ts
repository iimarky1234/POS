export type PaymentMethod = 'cash' | 'transfer' | 'debt' | 'mixed';
export type DiscountType = 'amount' | 'percent';
export type OrderStatus = 'completed' | 'voided';
export type StockLogType = 'stock_in' | 'sale' | 'adjustment' | 'void_sale';
export type DebtTransactionType = 'credit_sale' | 'payment' | 'void_reversal';

export interface Product {
  id: string;
  sku: string;
  barcode: string;
  name: string;
  category: string;
  base_unit: string;
  cost_price: number;
  sell_price: number;
  current_stock: number;
  min_stock: number;
  nearest_expiry_date: string;
  is_quick_access: boolean;
  allow_decimal: boolean;
  image_url: string;
  created_at: string;
  updated_at: string;
}

export interface ProductUnit {
  id: string;
  product_id: string;
  unit_name: string;
  conversion_rate: number;
  sell_price: number;
  barcode: string;
}

export interface Batch {
  id: string;
  product_id: string;
  batch_code: string;
  expiry_date: string;
  initial_qty: number;
  remaining_qty: number;
  cost_price: number;
  supplier: string;
  received_at: string;
}

export interface ProductWithDetails extends Product {
  units: ProductUnit[];
  batches: Batch[];
}

export interface StockLog {
  id: string;
  product_id: string;
  product_name: string;
  type: StockLogType;
  qty_delta: number;
  unit_cost: number;
  batch_code: string;
  expiry_date: string;
  supplier: string;
  reason: string;
  ref_id: string;
  created_at: string;
}

export interface Customer {
  id: string;
  name: string;
  phone: string;
  address: string;
  total_debt: number;
  note: string;
  created_at: string;
  updated_at: string;
}

export interface DebtTransaction {
  id: string;
  customer_id: string;
  customer_name: string;
  type: DebtTransactionType;
  amount: number;
  balance_after: number;
  order_id: string;
  payment_method: string;
  note: string;
  created_at: string;
}

export interface BatchAllocation {
  batch_id: string;
  batch_code: string;
  qty: number;
  cost_price: number;
}

export interface OrderItem {
  id: string;
  order_id: string;
  order_code: string;
  product_id: string;
  product_name: string;
  unit_name: string;
  conversion_rate: number;
  quantity: number;
  base_quantity: number;
  unit_price: number;
  unit_cost: number;
  line_total: number;
  line_profit: number;
  batch_allocations: BatchAllocation[];
}

export interface Order {
  id: string;
  order_code: string;
  created_at: string;
  customer_id: string;
  customer_name: string;
  subtotal: number;
  discount_type: DiscountType;
  discount_value: number;
  discount_amount: number;
  total: number;
  payment_method: PaymentMethod;
  paid_amount: number;
  change_amount: number;
  debt_amount: number;
  total_cost: number;
  profit: number;
  status: OrderStatus;
  voided_at: string;
  void_reason: string;
  note: string;
  items?: OrderItem[];
}

export type SearchProvider = 'auto' | 'ai' | 'serper' | 'google_cse' | 'openfacts';
export type AiProvider = 'gemini' | 'openai_compatible';
export type UiScale = 'small' | 'medium' | 'large';

export interface StoreSettings {
  store_name: string;
  store_address: string;
  store_phone: string;
  receipt_footer: string;
  auto_print_k58: boolean;
  bank_bin: string;
  bank_account_no: string;
  bank_account_name: string;
  search_provider: SearchProvider;
  serper_api_key: string;
  google_cse_api_key: string;
  google_cse_cx: string;
  ai_provider: AiProvider;
  ai_api_key: string;
  ai_model: string;
  ai_base_url: string;
  custom_categories: string[];
  default_category: string;
}

export type SyncResource = 'products' | 'customers' | 'orders' | 'settings' | 'map' | 'all';

export interface ServerSyncEvent {
  type: SyncResource;
  ts: string;
  client_id?: string;
}

export interface HealthResponse {
  ok: boolean;
  version: string;
  auth_required: boolean;
  time: string;
}

export interface DashboardSummary {
  today_revenue: number;
  today_profit: number;
  today_orders: number;
  total_debt: number;
  debt_customers_count: number;
  expiring_soon_count: number;
  low_stock_count: number;
  chart: Array<{
    date: string;
    label: string;
    revenue: number;
    profit: number;
    orders: number;
  }>;
  top_products: Array<{
    product_id: string;
    product_name: string;
    base_unit: string;
    total_qty: number;
    total_revenue: number;
    total_profit: number;
  }>;
}

export interface CreateOrderItemInput {
  product_id: string;
  product_name?: string;
  unit_name: string;
  quantity: number;
  unit_price?: number;
  line_total?: number;
  unit_cost?: number;
  is_temporary?: boolean;
}

export interface CreateOrderInput {
  customer_id?: string;
  items: CreateOrderItemInput[];
  discount_type?: DiscountType;
  discount_value?: number;
  payment_method: PaymentMethod;
  paid_amount: number;
  note?: string;
}

export interface StockInInput {
  unit_name?: string;
  quantity: number;
  unit_cost: number;
  batch_code?: string;
  expiry_date?: string;
  supplier?: string;
  note?: string;
}

export interface StockAdjustmentInput {
  new_stock: number;
  reason: string;
  expiry_date?: string;
}

export interface DebtPaymentInput {
  amount: number;
  payment_method: 'cash' | 'transfer';
  note?: string;
}

export interface UpsertProductInput {
  sku?: string;
  barcode?: string;
  name: string;
  category: string;
  base_unit: string;
  cost_price: number;
  sell_price: number;
  current_stock?: number;
  min_stock: number;
  nearest_expiry_date?: string;
  is_quick_access: boolean;
  allow_decimal: boolean;
  image_url?: string;
  units: Array<{
    id?: string;
    unit_name: string;
    conversion_rate: number;
    sell_price: number;
    barcode?: string;
  }>;
}

export interface BarcodeCandidate {
  title: string;
  snippet: string;
  url: string;
  price?: number;
}

export interface BarcodeLookupResult {
  found: boolean;
  barcode: string;
  name: string;
  brand: string;
  quantity: string;
  category: string;
  base_unit: string;
  suggested_price?: number;
  candidates?: BarcodeCandidate[];
  source:
    | 'ai_gemini'
    | 'ai_openai'
    | 'serper'
    | 'google_cse'
    | 'openfoodfacts'
    | 'openbeautyfacts'
    | 'openproductsfacts'
    | 'openpetfoodfacts'
    | 'upcitemdb'
    | 'none';
}

export interface CsvImportResult {
  created: number;
  updated: number;
  skipped: number;
  errors: Array<{ row: number; reason: string }>;
}

export interface BulkCreateProductsResult {
  created: ProductWithDetails[];
  errors: Array<{ index: number; barcode: string; name: string; reason: string }>;
}

export type BulkPriceTarget = 'sell_price' | 'cost_price' | 'both' | 'sell_from_cost';
export type BulkPriceRounding = 1 | 100 | 500 | 1000;

export interface BulkPriceAdjustment {
  target: BulkPriceTarget;
  percent: number;
  rounding?: BulkPriceRounding;
  include_units?: boolean;
}

export interface BulkUpdateProductsPatch {
  category?: string;
  is_quick_access?: boolean;
  price_adjustment?: BulkPriceAdjustment;
}

export type MapBlockType = 'shelf' | 'fridge' | 'counter' | 'table' | 'storage' | 'wall' | 'entrance';
export type MapBlockColor = 'blue' | 'emerald' | 'amber' | 'sky' | 'purple' | 'rose' | 'slate';

export interface StoreMapConfig {
  cols: number;
  rows: number;
}

export interface MapBlock {
  id: string;
  name: string;
  code: string;
  type: MapBlockType;
  x: number;
  y: number;
  w: number;
  h: number;
  tiers: number;
  color: MapBlockColor;
  note: string;
  image_url: string;
  created_at: string;
  updated_at: string;
}

export interface ProductPlacement {
  id: string;
  product_id: string;
  block_id: string;
  tier: number;
  slot_note: string;
  sort_order: number;
  created_at: string;
  updated_at: string;
}

export interface StoreMapData {
  config: StoreMapConfig;
  blocks: MapBlock[];
  placements: ProductPlacement[];
}

export interface CreateMapBlockInput {
  name: string;
  code?: string;
  type: MapBlockType;
  x?: number;
  y?: number;
  w?: number;
  h?: number;
  tiers?: number;
  color?: MapBlockColor;
  note?: string;
  image_url?: string;
}

export interface UpdateMapBlockInput {
  name?: string;
  code?: string;
  type?: MapBlockType;
  x?: number;
  y?: number;
  w?: number;
  h?: number;
  tiers?: number;
  color?: MapBlockColor;
  note?: string;
  image_url?: string;
}

export interface CreatePlacementInput {
  product_id: string;
  block_id: string;
  tier: number;
  slot_note?: string;
}

export interface UpdatePlacementInput {
  block_id?: string;
  tier?: number;
  slot_note?: string;
  sort_order?: number;
}

export type ApiKeyScope = 'read' | 'read_write';
export type AuthScope = ApiKeyScope | 'admin';

export interface ApiKeyRecord {
  id: string;
  name: string;
  prefix: string;
  scope: ApiKeyScope;
  created_at: string;
  last_used_at: string;
}

export interface CreateApiKeyResult {
  key: ApiKeyRecord;
  token: string;
}

export interface ProductLocationBrief {
  block_id: string;
  block_code: string;
  block_name: string;
  tier: number;
  slot_note: string;
}

export interface ProductSearchItem extends ProductWithDetails {
  locations: ProductLocationBrief[];
}

export interface ProductSearchResponse {
  total: number;
  limit: number;
  offset: number;
  items: ProductSearchItem[];
}

export interface AgentStoreSummary {
  store_name: string;
  date: string;
  today_revenue: number;
  today_profit: number;
  today_orders: number;
  total_products: number;
  categories: string[];
  total_debt: number;
  debt_customers_count: number;
  top_debtors: Array<{ id: string; name: string; phone: string; total_debt: number }>;
  low_stock_count: number;
  low_stock_items: Array<{
    id: string;
    sku: string;
    name: string;
    current_stock: number;
    min_stock: number;
    base_unit: string;
    sell_price: number;
    locations: string[];
  }>;
  expiring_soon_count: number;
  expiring_items: Array<{
    id: string;
    sku: string;
    name: string;
    nearest_expiry_date: string;
    days_left: number;
    current_stock: number;
    base_unit: string;
  }>;
  map_blocks_count: number;
  placed_products_count: number;
}
