import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  getBarcodeAutoSubmitDelayMs,
  hasValidGs1CheckDigit,
  isValidRetailBarcode,
} from '../../shared/barcode.ts';
import {
  computeAdjustedPrice,
  computeMarkupSellPrice,
  parseBulkPasteText,
} from '../../shared/bulkProducts.ts';
import {
  formatDateTimeVN,
  formatVND,
  isValidQtyDraft,
  normalizeVi,
  parsePositiveQtyDraft,
} from '../../shared/format.ts';
import { buildVietQRPayload, crc16CcittFalse } from '../../shared/vietqr.ts';
import {
  cleanSearchTitle,
  extractGeminiInteractionText,
  extractVndPrice,
  mapExternalProduct,
  mapGoogleSearchResults,
  mapUpcItemDbProduct,
  parseAiBarcodeJson,
} from '../barcodeLookup.ts';
import { parseCsv, stringifyCsv, UTF8_BOM, writeCsvAtomic } from '../csv.ts';
import { getDb } from '../db.ts';
import {
  HEADERS,
  authenticateApiKey,
  bulkCreateProducts,
  bulkDeleteProducts,
  bulkUpdateProducts,
  closeDb,
  createApiKey,
  createMapBlock,
  createOrder,
  createProduct,
  createProductPlacement,
  deleteCustomer,
  deleteMapBlock,
  deleteMapBlockImage,
  deleteProduct,
  deleteProductImage,
  ensureInitialized,
  exportCsvResource,
  getAgentStoreSummary,
  getCustomerDebtTransactions,
  getCustomers,
  getDashboardSummary,
  getOrdersWithItems,
  getProductByIdWithLocations,
  getProductsWithDetails,
  getSettings,
  getStockLogs,
  getStoreMap,
  getUploadsDir,
  importProductsCsv,
  listApiKeys,
  recordDebtPayment,
  resetDemoData,
  revokeApiKey,
  saveMapBlockImage,
  saveProductImage,
  searchProducts,
  seedSampleStoreMap,
  stockInProduct,
  updateMapBlock,
  updateSettings,
  updateStoreMapConfig,
  voidOrder,
} from '../store.ts';

const TINY_PNG_BASE64 =
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==';
const TINY_PNG_DATA_URL = `data:image/png;base64,${TINY_PNG_BASE64}`;

describe('Shared formatting, Vietnamese search & VietQR', () => {
  it('formats VND with dot thousand separator and no decimals', () => {
    expect(formatVND(25000)).toBe('25.000 ₫');
    expect(formatVND(0)).toBe('0 ₫');
    expect(formatVND(-120000)).toBe('-120.000 ₫');
  });

  it('formats Date/Time in DD/MM/YYYY HH:mm (UTC+7)', () => {
    expect(formatDateTimeVN('2026-12-06T01:30:00Z')).toBe('06/12/2026 08:30');
  });

  it('performs accent-insensitive Vietnamese search including đ/Đ', () => {
    expect(normalizeVi('Mì tôm Hảo Hảo Tôm Chua Cay')).toContain(normalizeVi('mi tom'));
    expect(normalizeVi('Đá viên tinh khiết')).toContain(normalizeVi('da vien'));
    expect(normalizeVi('Đường cát trắng')).toBe('duong cat trang');
  });

  it('builds valid EMVCo VietQR payload with CRC-16 checksum', () => {
    const payload = buildVietQRPayload({
      bankBin: '970422',
      accountNumber: '0909888666',
      amount: 55000,
      description: 'HD261206-001',
    });
    expect(payload.startsWith('000201')).toBe(true);
    expect(payload).toContain('970422');
    expect(payload).toContain('0909888666');
    expect(payload).toContain('540555000');
    const bodyWithoutCrc = payload.slice(0, -4);
    const crc = payload.slice(-4);
    expect(crc16CcittFalse(bodyWithoutCrc)).toBe(crc);
  });

  it('round-trips CSV with UTF-8 BOM, commas, quotes, and Vietnamese text', () => {
    const headers = ['id', 'name', 'note'];
    const rows = [
      { id: '1', name: 'Mì "Hảo Hảo", gói', note: 'Hàng mới về' },
    ];
    const csv = stringifyCsv(headers, rows);
    expect(csv.startsWith(UTF8_BOM)).toBe(true);
    const parsed = parseCsv(csv);
    expect(parsed).toEqual(rows);
  });
});

describe('SQLite Store: Multi-unit FEFO, Negative Stock, Debt & Void', () => {
  let tmpDir: string;

  beforeEach(async () => {
    tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'taphoa-pos-test-'));
    process.env.POS_DATA_DIR = tmpDir;
    closeDb();
    await resetDemoData();
  });

  afterEach(async () => {
    closeDb();
    delete process.env.POS_DATA_DIR;
    await fs.rm(tmpDir, { recursive: true, force: true });
  });

  it('creates pos.db in POS_DATA_DIR instead of CSV files on seed', async () => {
    await expect(fs.access(path.join(tmpDir, 'pos.db'))).resolves.toBeUndefined();
    await expect(fs.access(path.join(tmpDir, 'products.csv'))).rejects.toThrow();
  });

  it('exports UTF-8 BOM CSV from SQLite via exportCsvResource', async () => {
    const exported = await exportCsvResource('products');
    expect(exported.filename).toMatch(/^products_\d{4}-\d{2}-\d{2}\.csv$/);
    expect(exported.content.startsWith(UTF8_BOM)).toBe(true);

    const parsed = parseCsv(exported.content);
    const products = await getProductsWithDetails();
    expect(parsed.length).toBe(products.length);
    expect(parsed.some((row) => row.id === 'prod_01')).toBe(true);
  });

  it('deducts multi-unit sale in FEFO order and updates nearest expiry', async () => {
    // prod_01 (Mì Hảo Hảo) starts with 85 Gói: batch_01a (25, sooner expiry) + batch_01b (60, later expiry)
    // Selling 1 Thùng 30 deducts all 25 from batch_01a and 5 from batch_01b -> 55 remaining
    const order = await createOrder({
      items: [{ product_id: 'prod_01', unit_name: 'Thùng 30', quantity: 1 }],
      payment_method: 'cash',
      paid_amount: 150000,
    });
    expect(order.total).toBe(125000);
    expect(order.change_amount).toBe(25000);

    const products = await getProductsWithDetails();
    const haoHao = products.find((p) => p.id === 'prod_01')!;
    expect(haoHao.current_stock).toBe(55);
    expect(haoHao.batches.length).toBe(1);
    expect(haoHao.batches[0].batch_code).toBe('HH-LO2');
    expect(haoHao.nearest_expiry_date).toBe(haoHao.batches[0].expiry_date);
  });

  it('allows negative stock on checkout and reconciles on subsequent stock-in', async () => {
    // prod_05 (Lavie) has 14 Chai; sell 1 Thùng 24 -> -10 Chai
    await createOrder({
      items: [{ product_id: 'prod_05', unit_name: 'Thùng 24', quantity: 1 }],
      payment_method: 'cash',
      paid_amount: 105000,
    });
    let products = await getProductsWithDetails();
    let lavie = products.find((p) => p.id === 'prod_05')!;
    expect(lavie.current_stock).toBe(-10);

    // Stock in 1 Thùng 24 (+24 Chai) -> 14 Chai remaining (10 covered deficit, 14 in new batch)
    await stockInProduct('prod_05', {
      unit_name: 'Thùng 24',
      quantity: 1,
      unit_cost: 91200,
      expiry_date: '2027-06-01',
      supplier: 'Lavie NPP',
    });

    products = await getProductsWithDetails();
    lavie = products.find((p) => p.id === 'prod_05')!;
    expect(lavie.current_stock).toBe(14);
    expect(lavie.batches[0].remaining_qty).toBe(14);
  });

  it('handles partial debt sale, debt payment, and void order reversal', async () => {
    // cust_03 (Chị Lan) starts at 0 debt
    const order = await createOrder({
      customer_id: 'cust_03',
      items: [{ product_id: 'prod_02', unit_name: 'Lốc 6', quantity: 2 }], // 2 * 57,000 = 114,000
      payment_method: 'debt',
      paid_amount: 50000,
    });
    expect(order.debt_amount).toBe(64000);

    let customers = await getCustomers();
    let lan = customers.find((c) => c.id === 'cust_03')!;
    expect(lan.total_debt).toBe(64000);

    // Partial payment of 24,000 -> 40,000 remaining
    await recordDebtPayment('cust_03', { amount: 24000, payment_method: 'cash' });
    customers = await getCustomers();
    lan = customers.find((c) => c.id === 'cust_03')!;
    expect(lan.total_debt).toBe(40000);

    // Void the order -> restores 12 Lon Coca-Cola (64 -> 76? Wait: initial was 64, sold 12 -> 52, void -> 64)
    await voidOrder(order.id, 'Khách hủy đơn');
    const products = await getProductsWithDetails();
    const coca = products.find((p) => p.id === 'prod_02')!;
    expect(coca.current_stock).toBe(64);

    customers = await getCustomers();
    lan = customers.find((c) => c.id === 'cust_03')!;
    expect(lan.total_debt).toBe(0);
  });

  it('supports temporary cart items without creating catalog products or stock logs, voids cleanly, and splits dashboard top_products', async () => {
    const beforeProducts = await getProductsWithDetails();
    const prod01Before = beforeProducts.find((p) => p.id === 'prod_01')!;
    const beforeLogs = await getStockLogs();

    const order = await createOrder({
      items: [
        {
          product_id: '',
          product_name: 'Ống nhựa cắt lẻ',
          unit_name: 'Mét',
          quantity: 2.5,
          unit_price: 20000,
          unit_cost: 12000,
          is_temporary: true,
        },
        {
          product_id: 'prod_01',
          unit_name: 'Gói',
          quantity: 2,
        },
      ],
      payment_method: 'cash',
      paid_amount: 100000,
    });

    const tempLine = order.items!.find((i) => i.product_name === 'Ống nhựa cắt lẻ')!;
    const catalogLine = order.items!.find((i) => i.product_id === 'prod_01')!;
    expect(tempLine).toMatchObject({
      product_id: '',
      product_name: 'Ống nhựa cắt lẻ',
      unit_name: 'Mét',
      conversion_rate: 1,
      quantity: 2.5,
      base_quantity: 2.5,
      unit_price: 20000,
      unit_cost: 12000,
      line_total: 50000,
      line_profit: 20000,
      batch_allocations: [],
    });
    expect(order.total).toBe(50000 + catalogLine.line_total);
    expect(order.profit).toBe(20000 + catalogLine.line_profit);

    const afterProducts = await getProductsWithDetails();
    expect(afterProducts.length).toBe(beforeProducts.length);
    const prod01After = afterProducts.find((p) => p.id === 'prod_01')!;
    expect(prod01After.current_stock).toBe(prod01Before.current_stock - 2);

    const afterLogs = await getStockLogs();
    const newLogs = afterLogs.slice(0, afterLogs.length - beforeLogs.length);
    const orderLogs = afterLogs.filter((l) => l.ref_id === order.id);
    expect(newLogs.length).toBe(1);
    expect(orderLogs.length).toBe(1);
    expect(orderLogs[0].product_id).toBe('prod_01');
    expect(afterLogs.some((l) => l.product_name === 'Ống nhựa cắt lẻ')).toBe(false);

    // Two distinct high-revenue temporary items to verify dashboard top_products splits them (not merged under '')
    await createOrder({
      items: [
        {
          product_id: '',
          product_name: 'Dây điện cắt lẻ',
          unit_name: 'Mét',
          quantity: 10,
          unit_price: 50000,
          unit_cost: 30000,
          is_temporary: true,
        },
        {
          product_id: '',
          product_name: 'Ống sắt phi 27',
          unit_name: 'Mét',
          quantity: 5,
          unit_price: 80000,
          unit_cost: 60000,
          is_temporary: true,
        },
      ],
      payment_method: 'cash',
      paid_amount: 900000,
    });

    const summary = await getDashboardSummary(7);
    const topWire = summary.top_products.find((t) => t.product_name === 'Dây điện cắt lẻ');
    const topSteel = summary.top_products.find((t) => t.product_name === 'Ống sắt phi 27');
    expect(topWire).toBeDefined();
    expect(topSteel).toBeDefined();
    expect(topWire?.total_revenue).toBe(500000);
    expect(topWire?.total_profit).toBe(200000);
    expect(topSteel?.total_revenue).toBe(400000);
    expect(topSteel?.total_profit).toBe(100000);

    // Voiding the mixed order restores prod_01 stock and leaves product count unchanged
    await voidOrder(order.id, 'Khách đổi ý');
    const afterVoidProducts = await getProductsWithDetails();
    expect(afterVoidProducts.length).toBe(beforeProducts.length);
    expect(afterVoidProducts.find((p) => p.id === 'prod_01')!.current_stock).toBe(
      prod01Before.current_stock
    );

    // Missing product_name throws
    await expect(
      createOrder({
        items: [
          {
            product_id: '',
            product_name: '   ',
            unit_name: 'Cái',
            quantity: 1,
            unit_price: 10000,
            is_temporary: true,
          },
        ],
        payment_method: 'cash',
        paid_amount: 10000,
      })
    ).rejects.toThrow('Thiếu tên sản phẩm tạm.');
  });

  it('uses overridden temporary unit_price per order without changing catalog sell_price, allows 0, and rejects negative', async () => {
    const beforeProducts = await getProductsWithDetails();
    const prodBefore = beforeProducts.find((p) => p.id === 'prod_01')!;
    const catalogSellPrice = prodBefore.sell_price;

    const overriddenOrder = await createOrder({
      items: [
        {
          product_id: 'prod_01',
          unit_name: 'Gói',
          quantity: 2,
          unit_price: 6000,
        },
      ],
      payment_method: 'cash',
      paid_amount: 12000,
    });
    expect(overriddenOrder.items?.[0].unit_price).toBe(6000);
    expect(overriddenOrder.items?.[0].line_total).toBe(12000);
    expect(overriddenOrder.total).toBe(12000);
    expect(overriddenOrder.profit).toBe(12000 - overriddenOrder.total_cost);

    const afterProducts = await getProductsWithDetails();
    const prodAfter = afterProducts.find((p) => p.id === 'prod_01')!;
    expect(prodAfter.sell_price).toBe(catalogSellPrice);

    const freebieOrder = await createOrder({
      items: [
        {
          product_id: 'prod_01',
          unit_name: 'Gói',
          quantity: 1,
          unit_price: 0,
        },
      ],
      payment_method: 'cash',
      paid_amount: 0,
    });
    expect(freebieOrder.items?.[0].unit_price).toBe(0);
    expect(freebieOrder.items?.[0].line_total).toBe(0);
    expect(freebieOrder.total).toBe(0);
    expect(freebieOrder.profit).toBe(-freebieOrder.total_cost);

    await expect(
      createOrder({
        items: [
          {
            product_id: 'prod_01',
            unit_name: 'Gói',
            quantity: 1,
            unit_price: -1000,
          },
        ],
        payment_method: 'cash',
        paid_amount: 0,
      })
    ).rejects.toThrow('Đơn giá không hợp lệ');
  });

  it('uses custom line_total for regular products and updates subtotal, total, and profit', async () => {
    const order = await createOrder({
      items: [
        {
          product_id: 'prod_01',
          unit_name: 'Gói',
          quantity: 3,
          unit_price: 10000,
          line_total: 25000,
        },
      ],
      payment_method: 'cash',
      paid_amount: 25000,
    });

    expect(order.subtotal).toBe(25000);
    expect(order.total).toBe(25000);
    expect(order.items?.[0].line_total).toBe(25000);
    expect(order.profit).toBe(Math.round(25000 - order.total_cost));
  });

  it('uses custom line_total for temporary products and rejects invalid negative line_total', async () => {
    const order = await createOrder({
      items: [
        {
          product_id: '',
          product_name: 'Bó rau tổng hợp',
          unit_name: 'Bó',
          quantity: 3,
          unit_price: 10000,
          unit_cost: 5000,
          line_total: 25000,
          is_temporary: true,
        },
      ],
      payment_method: 'cash',
      paid_amount: 25000,
    });

    expect(order.subtotal).toBe(25000);
    expect(order.total).toBe(25000);
    expect(order.items?.[0].line_total).toBe(25000);
    expect(order.profit).toBe(10000);

    await expect(
      createOrder({
        items: [
          {
            product_id: '',
            product_name: 'Bó rau tổng hợp',
            unit_name: 'Bó',
            quantity: 1,
            unit_price: 10000,
            line_total: -5000,
            is_temporary: true,
          },
        ],
        payment_method: 'cash',
        paid_amount: 0,
      })
    ).rejects.toThrow('Thành tiền không hợp lệ cho Bó rau tổng hợp.');

    await expect(
      createOrder({
        items: [
          {
            product_id: 'prod_01',
            unit_name: 'Gói',
            quantity: 1,
            unit_price: 10000,
            line_total: -1000,
          },
        ],
        payment_method: 'cash',
        paid_amount: 0,
      })
    ).rejects.toThrow('Thành tiền không hợp lệ');
  });

  it('maps Open Food Facts & Open Beauty Facts products to Vietnamese POS categories and units', () => {
    const drink = mapExternalProduct(
      '8935049500544',
      {
        product_name: 'Coca-Cola Original',
        brands: 'Coca-Cola',
        quantity: '320ml',
        categories_tags: ['en:beverages', 'en:sodas'],
        packaging_tags: ['en:can'],
      },
      'openfoodfacts'
    );
    expect(drink.found).toBe(true);
    expect(drink.category).toBe('Đồ uống');
    expect(drink.base_unit).toBe('Lon');
    expect(drink.name).toContain('320ml');

    const noodle = mapExternalProduct(
      '8934563138165',
      {
        product_name_vi: 'Mì Hảo Hảo Tôm Chua Cay',
        brands: 'Acecook',
        quantity: '75g',
        categories_tags: ['en:instant-noodles'],
      },
      'openfoodfacts'
    );
    expect(noodle.found).toBe(true);
    expect(noodle.category).toBe('Mì gói');
    expect(noodle.base_unit).toBe('Gói');

    const soap = mapExternalProduct(
      '8934868142119',
      {
        product_name: 'Sunlight Lemon Dishwash',
        brands: 'Sunlight',
        quantity: '750g',
        packaging_tags: ['en:bottle'],
      },
      'openbeautyfacts'
    );
    expect(soap.found).toBe(true);
    expect(soap.category).toBe('Hóa mỹ phẩm');
    expect(soap.base_unit).toBe('Chai');

    const tissue = mapExternalProduct(
      '8936000000001',
      {
        product_name: 'Giấy vệ sinh Pulppy 10 cuộn',
        brands: 'Pulppy',
        categories_tags: ['en:toilet-paper'],
      },
      'openproductsfacts'
    );
    expect(tissue.found).toBe(true);
    expect(tissue.source).toBe('openproductsfacts');
    expect(tissue.category).toBe('Hóa mỹ phẩm');

    const battery = mapUpcItemDbProduct('4902704123456', {
      title: 'Pin tiểu AA Alkaline (2 viên)',
      brand: 'Panasonic',
      size: '2 viên',
      category: 'Electronics > Batteries',
    });
    expect(battery.found).toBe(true);
    expect(battery.source).toBe('upcitemdb');
    expect(battery.category).toBe('Khác');
    expect(battery.base_unit).toBe('Cái');
  });

  it('imports Vietnamese CSV products with batches, skip_existing, and upsert modes', async () => {
    const csv = [
      '\uFEFFMã vạch,Mã SKU,Tên sản phẩm,Danh mục,Đơn vị,Giá vốn,Giá bán,Tồn kho,Tồn tối thiểu,Hạn sử dụng',
      '8934588062117,SP101,Nước tăng lực Sting Dâu 330ml,Đồ uống,Lon,8.500,12.000,24,10,30/06/2027',
      '8934563138165,SP001,Mì tôm Hảo Hảo Tôm Chua Cay (Giá mới),Mì gói,Gói,3.600,5.000,0,20,',
    ].join('\r\n');

    // First import with skip_existing -> creates Sting, skips Hảo Hảo (existing barcode)
    const skipRes = await importProductsCsv(csv, 'skip_existing');
    expect(skipRes.created).toBe(1);
    expect(skipRes.skipped).toBe(1);
    expect(skipRes.updated).toBe(0);
    expect(skipRes.errors).toEqual([]);

    let products = await getProductsWithDetails();
    const sting = products.find((p) => p.barcode === '8934588062117')!;
    expect(sting.name).toBe('Nước tăng lực Sting Dâu 330ml');
    expect(sting.cost_price).toBe(8500);
    expect(sting.sell_price).toBe(12000);
    expect(sting.current_stock).toBe(24);
    expect(sting.nearest_expiry_date).toBe('2027-06-30');
    expect(sting.batches.length).toBe(1);

    // Second import with upsert -> updates both rows
    const upsertRes = await importProductsCsv(csv, 'upsert');
    expect(upsertRes.created).toBe(0);
    expect(upsertRes.updated).toBe(2);
    expect(upsertRes.errors).toEqual([]);

    products = await getProductsWithDetails();
    const haoHao = products.find((p) => p.barcode === '8934563138165')!;
    expect(haoHao.name).toBe('Mì tôm Hảo Hảo Tôm Chua Cay (Giá mới)');
    expect(haoHao.sell_price).toBe(5000);
  });

  it('bulk updates and bulk deletes selected products along with units and batches', async () => {
    const upd = await bulkUpdateProducts(['prod_01', 'prod_02'], {
      category: 'Khác',
      is_quick_access: true,
    });
    expect(upd.updated).toBe(2);

    let products = await getProductsWithDetails();
    const p1 = products.find((p) => p.id === 'prod_01')!;
    const p2 = products.find((p) => p.id === 'prod_02')!;
    expect(p1.category).toBe('Khác');
    expect(p1.is_quick_access).toBe(true);
    expect(p2.category).toBe('Khác');
    expect(p2.is_quick_access).toBe(true);

    const del = await bulkDeleteProducts(['prod_01', 'prod_02']);
    expect(del.deleted).toBe(2);

    products = await getProductsWithDetails();
    expect(products.some((p) => p.id === 'prod_01')).toBe(false);
    expect(products.some((p) => p.id === 'prod_02')).toBe(false);
  });

  it('computes adjusted prices across rounding steps, signs, and zero/negative edge cases', () => {
    expect(computeAdjustedPrice(12000, 10, 500)).toBe(13000);
    expect(computeAdjustedPrice(12500, 10, 500)).toBe(14000);
    expect(computeAdjustedPrice(12345, 10, 1000)).toBe(14000);
    expect(computeAdjustedPrice(12345, 10, 100)).toBe(13600);
    expect(computeAdjustedPrice(12345, 10, 1)).toBe(13580);
    expect(computeAdjustedPrice(10000, -15, 500)).toBe(8500);
    expect(computeAdjustedPrice(200, -80, 500)).toBe(500);
    expect(computeAdjustedPrice(0, 10, 500)).toBe(0);
    expect(computeAdjustedPrice(-1000, 10, 500)).toBe(0);
    expect(computeAdjustedPrice(10000, -100, 500)).toBe(0);
    expect(computeAdjustedPrice(10000, Number.NaN, 500)).toBe(0);
  });

  it('bulk adjusts prices by percentage across sell_price, cost_price, both, sell_from_cost, and units', async () => {
    const before = await getProductsWithDetails();
    const p1Before = before.find((p) => p.id === 'prod_01')!;
    const p2Before = before.find((p) => p.id === 'prod_02')!;
    expect(p1Before.units.length).toBeGreaterThan(0);

    // 1. +10% on sell_price with rounding 500 and include_units: true
    const sellAdj = await bulkUpdateProducts(['prod_01'], {
      price_adjustment: {
        target: 'sell_price',
        percent: 10,
        rounding: 500,
        include_units: true,
      },
    });
    expect(sellAdj.updated).toBe(1);

    let after = await getProductsWithDetails();
    let p1After = after.find((p) => p.id === 'prod_01')!;
    expect(p1After.sell_price).toBe(computeAdjustedPrice(p1Before.sell_price, 10, 500));
    expect(p1After.cost_price).toBe(p1Before.cost_price);
    for (const uBefore of p1Before.units) {
      const uAfter = p1After.units.find((u) => u.id === uBefore.id)!;
      expect(uAfter.sell_price).toBe(computeAdjustedPrice(uBefore.sell_price, 10, 500));
    }

    // 2. -10% on sell_price with include_units: false keeps unit sell_price untouched
    const p1SellBeforeNeg = p1After.sell_price;
    const p1UnitsBeforeNeg = p1After.units.map((u) => ({ id: u.id, sell_price: u.sell_price }));
    await bulkUpdateProducts(['prod_01'], {
      price_adjustment: {
        target: 'sell_price',
        percent: -10,
        rounding: 500,
        include_units: false,
      },
    });
    after = await getProductsWithDetails();
    p1After = after.find((p) => p.id === 'prod_01')!;
    expect(p1After.sell_price).toBe(computeAdjustedPrice(p1SellBeforeNeg, -10, 500));
    for (const uBefore of p1UnitsBeforeNeg) {
      const uAfter = p1After.units.find((u) => u.id === uBefore.id)!;
      expect(uAfter.sell_price).toBe(uBefore.sell_price);
    }

    // 3. 'both' scales both cost_price and sell_price
    await bulkUpdateProducts(['prod_02'], {
      price_adjustment: {
        target: 'both',
        percent: 20,
        rounding: 500,
        include_units: true,
      },
    });
    after = await getProductsWithDetails();
    const p2After = after.find((p) => p.id === 'prod_02')!;
    expect(p2After.cost_price).toBe(computeAdjustedPrice(p2Before.cost_price, 20, 500));
    expect(p2After.sell_price).toBe(computeAdjustedPrice(p2Before.sell_price, 20, 500));
    for (const uBefore of p2Before.units) {
      const uAfter = p2After.units.find((u) => u.id === uBefore.id)!;
      expect(uAfter.sell_price).toBe(computeAdjustedPrice(uBefore.sell_price, 20, 500));
    }

    // 4. 'sell_from_cost' updates base & unit sell_price from cost_price and preserves zero-cost product
    const zeroCost = await createProduct({
      name: 'Hàng chưa có giá vốn',
      category: 'Khác',
      base_unit: 'Gói',
      cost_price: 0,
      sell_price: 15000,
      current_stock: 10,
      min_stock: 2,
      is_quick_access: false,
      allow_decimal: false,
      units: [{ unit_name: 'Lốc 5', conversion_rate: 5, sell_price: 70000 }],
    });

    await bulkUpdateProducts(['prod_01', zeroCost.id], {
      price_adjustment: {
        target: 'sell_from_cost',
        percent: 25,
        rounding: 500,
        include_units: true,
      },
    });

    after = await getProductsWithDetails();
    p1After = after.find((p) => p.id === 'prod_01')!;
    const zeroCostAfter = after.find((p) => p.id === zeroCost.id)!;

    expect(p1After.sell_price).toBe(computeAdjustedPrice(p1After.cost_price, 25, 500));
    for (const uAfter of p1After.units) {
      expect(uAfter.sell_price).toBe(
        computeAdjustedPrice(p1After.cost_price * uAfter.conversion_rate, 25, 500)
      );
    }
    expect(zeroCostAfter.sell_price).toBe(15000);
    expect(zeroCostAfter.units[0].sell_price).toBe(70000);

    // 5. Invalid percentages throw errors
    await expect(
      bulkUpdateProducts(['prod_01'], {
        price_adjustment: { target: 'sell_price', percent: -100, rounding: 500 },
      })
    ).rejects.toThrow();
    await expect(
      bulkUpdateProducts(['prod_01'], {
        price_adjustment: { target: 'sell_price', percent: Number.NaN, rounding: 500 },
      })
    ).rejects.toThrow();
    await expect(
      bulkUpdateProducts(['prod_01'], {
        price_adjustment: { target: 'sell_from_cost', percent: -5, rounding: 500 },
      })
    ).rejects.toThrow();
  });

  it('deletes a customer and clears their debt transactions from CSV', async () => {
    const beforeTxns = await getCustomerDebtTransactions('cust_01');
    expect(beforeTxns.length).toBeGreaterThan(0);

    await deleteCustomer('cust_01');

    const customers = await getCustomers();
    expect(customers.some((c) => c.id === 'cust_01')).toBe(false);

    const afterTxns = await getCustomerDebtTransactions('cust_01');
    expect(afterTxns.length).toBe(0);
  });

  it('cleans Google Search barcode titles, extracts VND prices, and persists search settings', async () => {
    expect(extractVndPrice('Giá bán 12.500đ tại Bách Hóa Xanh')).toBe(12500);
    expect(extractVndPrice('8934563138165 - Giá tham khảo 4.500 ₫')).toBe(4500);
    expect(extractVndPrice('Mã vạch 8934563138165 không có giá')).toBeUndefined();

    expect(
      cleanSearchTitle(
        '8934563138165 - Mì Hảo Hảo Tôm Chua Cay gói 75g - Bách Hóa Xanh',
        '8934563138165'
      )
    ).toBe('Mì Hảo Hảo Tôm Chua Cay gói 75g');

    const mapped = mapGoogleSearchResults(
      '8934588062117',
      [
        {
          title: 'Nước tăng lực Sting hương dâu lon 330ml - WinMart',
          snippet: 'Mua Nước tăng lực Sting hương dâu lon 330ml giá chỉ 11.500đ giao nhanh.',
          url: 'https://winmart.vn/sting',
        },
        {
          title: 'Thùng 24 lon Sting Dâu 330ml | Shopee Việt Nam',
          snippet: 'Giá ưu đãi 235.000 ₫',
          url: 'https://shopee.vn/sting',
        },
      ],
      'serper'
    );

    expect(mapped.found).toBe(true);
    expect(mapped.source).toBe('serper');
    expect(mapped.name).toBe('Nước tăng lực Sting hương dâu lon 330ml');
    expect(mapped.category).toBe('Đồ uống');
    expect(mapped.base_unit).toBe('Lon');
    expect(mapped.suggested_price).toBe(11500);
    expect(mapped.candidates?.length).toBe(2);

    const updated = await updateSettings({
      search_provider: 'serper',
      serper_api_key: 'test-serper-key',
      google_cse_api_key: 'test-cse-key',
      google_cse_cx: 'test-cx',
    });
    expect(updated.search_provider).toBe('serper');
    const reloaded = await getSettings();
    expect(reloaded.serper_api_key).toBe('test-serper-key');
    expect(reloaded.google_cse_cx).toBe('test-cx');
  });

  it('validates cart quantity drafts safely without zeroing items', () => {
    expect(isValidQtyDraft('', false)).toBe(true);
    expect(isValidQtyDraft('12', false)).toBe(true);
    expect(isValidQtyDraft('1.5', false)).toBe(false);
    expect(isValidQtyDraft('abc', true)).toBe(false);
    expect(isValidQtyDraft('0.', true)).toBe(true);
    expect(isValidQtyDraft('0,5', true)).toBe(true);

    expect(parsePositiveQtyDraft('', false)).toBeNull();
    expect(parsePositiveQtyDraft('0', false)).toBeNull();
    expect(parsePositiveQtyDraft('0.', true)).toBeNull();
    expect(parsePositiveQtyDraft('0,5', true)).toBe(0.5);
    expect(parsePositiveQtyDraft('12', false)).toBe(12);
  });

  it('parses bulk paste rows, computes markup prices, and strictly rejects duplicate barcodes on bulkCreateProducts', async () => {
    expect(computeMarkupSellPrice(10000, 20)).toBe(12000);
    expect(computeMarkupSellPrice(7300, 20)).toBe(9000);

    const pasted = parseBulkPasteText(
      [
        'Mã vạch\tTên sản phẩm\tDanh mục\tĐơn vị\tGiá vốn\tGiá bán\tTồn đầu\tHSD',
        '8939999000011\tBánh quy Cosy\tBánh kẹo\tHộp\t20.000 đ\t\t12\t25/12/2027',
        'Kẹo bạc hà\t5000\t7000\t10',
      ].join('\n'),
      {
        category: 'Khác',
        base_unit: 'Gói',
        min_stock: 5,
        margin_percent: 25,
      }
    );

    expect(pasted).toHaveLength(2);
    expect(pasted[0]).toMatchObject({
      barcode: '8939999000011',
      name: 'Bánh quy Cosy',
      category: 'Bánh kẹo',
      base_unit: 'Hộp',
      cost_price: 20000,
      sell_price: 25000,
      current_stock: 12,
      nearest_expiry_date: '2027-12-25',
    });
    expect(pasted[1]).toMatchObject({
      barcode: '',
      name: 'Kẹo bạc hà',
      cost_price: 5000,
      sell_price: 7000,
      current_stock: 10,
    });

    const bulkRes = await bulkCreateProducts([
      {
        barcode: '8939999000022',
        name: 'Sản phẩm mới 1',
        category: 'Bánh kẹo',
        base_unit: 'Gói',
        cost_price: 10000,
        sell_price: 13000,
        current_stock: 15,
        min_stock: 5,
        is_quick_access: false,
        allow_decimal: false,
        units: [],
      },
      {
        barcode: '8934563138165',
        name: 'Trùng mã sẵn có',
        category: 'Mì gói',
        base_unit: 'Gói',
        cost_price: 3000,
        sell_price: 4500,
        current_stock: 5,
        min_stock: 5,
        is_quick_access: false,
        allow_decimal: false,
        units: [],
      },
      {
        barcode: '8939999000022',
        name: 'Trùng mã trong cùng batch',
        category: 'Bánh kẹo',
        base_unit: 'Gói',
        cost_price: 10000,
        sell_price: 13000,
        current_stock: 5,
        min_stock: 5,
        is_quick_access: false,
        allow_decimal: false,
        units: [],
      },
    ]);

    expect(bulkRes.created).toHaveLength(1);
    expect(bulkRes.created[0].name).toBe('Sản phẩm mới 1');
    expect(bulkRes.created[0].current_stock).toBe(15);
    expect(bulkRes.errors).toHaveLength(2);
    expect(bulkRes.errors[0].reason).toContain('Trùng mã vạch');
    expect(bulkRes.errors[1].reason).toContain('Trùng mã vạch');

    const all = await getProductsWithDetails();
    expect(all.some((p) => p.barcode === '8939999000022')).toBe(true);
    expect(all.some((p) => p.name === 'Trùng mã sẵn có')).toBe(false);
  });

  it('validates GS1 retail barcode check digits and auto-submit debounce delays', () => {
    // Valid EAN-13, EAN-8, UPC-A, GTIN-14
    expect(hasValidGs1CheckDigit('8934563138165')).toBe(true);
    expect(hasValidGs1CheckDigit('8935049500544')).toBe(true);
    expect(hasValidGs1CheckDigit('96385074')).toBe(true);
    expect(hasValidGs1CheckDigit('036000291452')).toBe(true);
    expect(hasValidGs1CheckDigit('10012345678902')).toBe(true);
    expect(isValidRetailBarcode('  8934563138165  ')).toBe(true);

    // Invalid check digits, wrong lengths, and non-digit strings
    expect(hasValidGs1CheckDigit('8934563138166')).toBe(false);
    expect(hasValidGs1CheckDigit('96385075')).toBe(false);
    expect(hasValidGs1CheckDigit('1234567')).toBe(false);
    expect(hasValidGs1CheckDigit('893456313816')).toBe(false);
    expect(isValidRetailBarcode('mi tom hao hao')).toBe(false);
    expect(isValidRetailBarcode('')).toBe(false);

    // Debounce timing per barcode length
    expect(getBarcodeAutoSubmitDelayMs('10012345678902')).toBe(120);
    expect(getBarcodeAutoSubmitDelayMs('8934563138165')).toBe(180);
    expect(getBarcodeAutoSubmitDelayMs('036000291452')).toBe(320);
    expect(getBarcodeAutoSubmitDelayMs('96385074')).toBe(320);
  });

  it('extracts Gemini interaction text, parses AI barcode JSON, and persists AI settings', async () => {
    const text = extractGeminiInteractionText({
      steps: [
        { type: 'thought', content: [{ type: 'thought', text: 'searching' }] },
        { type: 'tool_call', content: [] },
        {
          type: 'model_output',
          content: [
            {
              type: 'text',
              text: '```json\n{"found":true,"name":"8934563138165 - Mì Hảo Hảo Tôm Chua Cay 75g","brand":"Acecook","quantity":"75g","category":"Mì gói","base_unit":"Gói","suggested_price":"4.500 ₫"}\n```',
            },
          ],
        },
      ],
    });

    const parsed = parseAiBarcodeJson('8934563138165', text, 'ai_gemini');
    expect(parsed.found).toBe(true);
    expect(parsed.source).toBe('ai_gemini');
    expect(parsed.name).toBe('Mì Hảo Hảo Tôm Chua Cay 75g');
    expect(parsed.brand).toBe('Acecook');
    expect(parsed.category).toBe('Mì gói');
    expect(parsed.base_unit).toBe('Gói');
    expect(parsed.suggested_price).toBe(4500);

    const proseWrapped = parseAiBarcodeJson(
      '8935049500544',
      'Kết quả tìm được:\n{"found": true, "name": "Coca-Cola 320ml", "brand": "Coca-Cola", "quantity": "320ml", "category": "Đồ uống", "base_unit": "", "suggested_price": 10000}',
      'ai_openai'
    );
    expect(proseWrapped.found).toBe(true);
    expect(proseWrapped.source).toBe('ai_openai');
    expect(proseWrapped.base_unit).toBe('Lon');
    expect(proseWrapped.suggested_price).toBe(10000);

    const notFound = parseAiBarcodeJson(
      '0000000000000',
      '{"found": false, "name": ""}',
      'ai_gemini'
    );
    expect(notFound.found).toBe(false);

    const saved = await updateSettings({
      search_provider: 'ai',
      ai_provider: 'openai_compatible',
      ai_api_key: 'sk-test-ai-key',
      ai_model: 'perplexity/sonar',
      ai_base_url: 'https://openrouter.ai/api/v1',
    });
    expect(saved.search_provider).toBe('ai');
    expect(saved.ai_provider).toBe('openai_compatible');

    const reloaded = await getSettings();
    expect(reloaded.ai_api_key).toBe('sk-test-ai-key');
    expect(reloaded.ai_model).toBe('perplexity/sonar');
    expect(reloaded.ai_base_url).toBe('https://openrouter.ai/api/v1');
  });

  it('persists normalized custom_categories and allows creating products with them', async () => {
    const saved = await updateSettings({
      custom_categories: ['  Đồ ăn vặt  ', 'Văn phòng phẩm', 'Đồ ăn vặt', ''],
    });
    expect(saved.custom_categories).toEqual(['Đồ ăn vặt', 'Văn phòng phẩm']);

    const reloaded = await getSettings();
    expect(reloaded.custom_categories).toEqual(['Đồ ăn vặt', 'Văn phòng phẩm']);

    const created = await createProduct({
      name: 'Bút bi Thiên Long',
      category: 'Văn phòng phẩm',
      base_unit: 'Cây',
      cost_price: 3000,
      sell_price: 5000,
      current_stock: 10,
      min_stock: 2,
      is_quick_access: false,
      allow_decimal: false,
      units: [],
    });
    expect(created.category).toBe('Văn phòng phẩm');
  });

  it('trims, persists, preserves, and clears default_category setting', async () => {
    const saved = await updateSettings({
      default_category: '  Văn phòng phẩm  ',
    });
    expect(saved.default_category).toBe('Văn phòng phẩm');

    const reloaded = await getSettings();
    expect(reloaded.default_category).toBe('Văn phòng phẩm');

    const unrelated = await updateSettings({
      store_name: 'Tạp Hóa Kiểm Thử',
    });
    expect(unrelated.default_category).toBe('Văn phòng phẩm');
    expect((await getSettings()).default_category).toBe('Văn phòng phẩm');

    const cleared = await updateSettings({
      default_category: '',
    });
    expect(cleared.default_category).toBe('');
    expect((await getSettings()).default_category).toBe('');
  });
});

describe('SQLite Store: ensureInitialized & Legacy CSV Migration', () => {
  let tmpDir: string;

  beforeEach(async () => {
    tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'taphoa-pos-init-test-'));
    process.env.POS_DATA_DIR = tmpDir;
    closeDb();
  });

  afterEach(async () => {
    closeDb();
    delete process.env.POS_DATA_DIR;
    await fs.rm(tmpDir, { recursive: true, force: true });
  });

  it('seeds pos.db with demo data when the data directory is empty', async () => {
    await ensureInitialized();

    await expect(fs.access(path.join(tmpDir, 'pos.db'))).resolves.toBeUndefined();
    await expect(fs.access(path.join(tmpDir, 'products.csv'))).rejects.toThrow();
    expect((await getProductsWithDetails()).length).toBeGreaterThan(0);
    expect((await getCustomers()).length).toBeGreaterThan(0);
  });

  it('migrates legacy CSVs into pos.db once without touching CSV files or injecting demo data', async () => {
    const customersCsvPath = path.join(tmpDir, 'customers.csv');
    const settingsCsvPath = path.join(tmpDir, 'settings.csv');
    const productsCsvPath = path.join(tmpDir, 'products.csv');

    await writeCsvAtomic(customersCsvPath, HEADERS.customers, [
      {
        id: 'cust_custom_1',
        name: 'Chị Lan Custom',
        phone: '0912345678',
        address: '45 Lê Lợi',
        total_debt: '15000',
        note: 'Khách quen',
        created_at: '2026-12-01T00:00:00Z',
        updated_at: '2026-12-01T00:00:00Z',
      },
    ]);
    await writeCsvAtomic(settingsCsvPath, HEADERS.settings, [
      { key: 'store_name', value: 'Tạp Hóa Riêng Tư' },
    ]);
    await writeCsvAtomic(productsCsvPath, HEADERS.products, [
      {
        id: 'prod_custom_1',
        sku: 'CUSTOM01',
        barcode: '8934563138165',
        name: 'Sản Phẩm Riêng',
        category: 'Khác',
        base_unit: 'Gói',
        cost_price: '5000',
        sell_price: '7000',
        current_stock: '12',
        min_stock: '2',
        nearest_expiry_date: '',
        is_quick_access: 'false',
        allow_decimal: 'false',
        created_at: '2026-12-01T00:00:00Z',
        updated_at: '2026-12-01T00:00:00Z',
      },
    ]);

    const [beforeCustomers, beforeSettings, beforeProducts] = await Promise.all([
      fs.readFile(customersCsvPath, 'utf8'),
      fs.readFile(settingsCsvPath, 'utf8'),
      fs.readFile(productsCsvPath, 'utf8'),
    ]);

    await ensureInitialized();

    await expect(fs.access(path.join(tmpDir, 'pos.db'))).resolves.toBeUndefined();

    const customers = await getCustomers();
    expect(customers).toHaveLength(1);
    expect(customers[0].id).toBe('cust_custom_1');
    expect(customers[0].name).toBe('Chị Lan Custom');
    expect(customers[0].total_debt).toBe(15000);

    expect((await getSettings()).store_name).toBe('Tạp Hóa Riêng Tư');

    const products = await getProductsWithDetails();
    expect(products).toHaveLength(1);
    expect(products[0].id).toBe('prod_custom_1');
    expect(products[0].name).toBe('Sản Phẩm Riêng');
    expect(products[0].current_stock).toBe(12);

    const [afterCustomers, afterSettings, afterProducts] = await Promise.all([
      fs.readFile(customersCsvPath, 'utf8'),
      fs.readFile(settingsCsvPath, 'utf8'),
      fs.readFile(productsCsvPath, 'utf8'),
    ]);
    expect(afterCustomers).toBe(beforeCustomers);
    expect(afterSettings).toBe(beforeSettings);
    expect(afterProducts).toBe(beforeProducts);

    await updateSettings({ store_name: 'Tạp Hóa Đã Cập Nhật' });
    closeDb();
    await ensureInitialized();

    expect((await getSettings()).store_name).toBe('Tạp Hóa Đã Cập Nhật');
    expect(await getCustomers()).toHaveLength(1);
    expect(await getProductsWithDetails()).toHaveLength(1);
  });

  it('migrates partial legacy CSVs without injecting demo products when products.csv is absent', async () => {
    await writeCsvAtomic(path.join(tmpDir, 'customers.csv'), HEADERS.customers, [
      {
        id: 'cust_partial_1',
        name: 'Anh Hùng',
        phone: '0987654321',
        address: '12 Hai Bà Trưng',
        total_debt: '25000',
        note: '',
        created_at: '2026-12-01T00:00:00Z',
        updated_at: '2026-12-01T00:00:00Z',
      },
    ]);
    await writeCsvAtomic(path.join(tmpDir, 'settings.csv'), HEADERS.settings, [
      { key: 'store_name', value: 'Tạp Hóa Partial' },
    ]);

    await ensureInitialized();

    const customers = await getCustomers();
    expect(customers).toHaveLength(1);
    expect(customers[0].id).toBe('cust_partial_1');
    expect((await getSettings()).store_name).toBe('Tạp Hóa Partial');
    expect(await getProductsWithDetails()).toEqual([]);
  });

  it('handles concurrent startup ensureInitialized calls on an empty directory cleanly', async () => {
    await Promise.all([ensureInitialized(), ensureInitialized()]);

    await expect(fs.access(path.join(tmpDir, 'pos.db'))).resolves.toBeUndefined();
    const products = await getProductsWithDetails();
    expect(products.length).toBeGreaterThan(0);
  });

  it('migrates a legacy SQLite DB missing products.image_url while preserving existing rows', async () => {
    const legacyDbPath = path.join(tmpDir, 'legacy-pos.db');
    const savedDbPath = process.env.POS_DB_PATH;
    const legacyDb = new DatabaseSync(legacyDbPath);
    try {
      legacyDb.exec(`
        CREATE TABLE _meta (
          key TEXT PRIMARY KEY,
          value TEXT NOT NULL
        );
        INSERT INTO _meta (key, value) VALUES ('initialized', '1');

        CREATE TABLE products (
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
          created_at TEXT NOT NULL,
          updated_at TEXT NOT NULL
        );

        INSERT INTO products (
          id, sku, barcode, name, category, base_unit,
          cost_price, sell_price, current_stock, min_stock,
          nearest_expiry_date, is_quick_access, allow_decimal,
          created_at, updated_at
        ) VALUES (
          'prod_legacy_1', 'LEG01', '8934563138165', 'Sản phẩm cũ', 'Khác', 'Gói',
          5000, 8000, 15, 3, '', 0, 0,
          '2026-01-01T00:00:00Z', '2026-01-01T00:00:00Z'
        );
      `);
    } finally {
      legacyDb.close();
    }

    process.env.POS_DB_PATH = legacyDbPath;
    closeDb();
    try {
      const db = getDb();
      const cols = db.prepare('PRAGMA table_info(products)').all() as Array<{ name: string }>;
      expect(cols.some((c) => c.name === 'image_url')).toBe(true);

      const products = await getProductsWithDetails();
      expect(products).toHaveLength(1);
      expect(products[0]).toMatchObject({
        id: 'prod_legacy_1',
        sku: 'LEG01',
        name: 'Sản phẩm cũ',
        sell_price: 8000,
        current_stock: 15,
        image_url: '',
      });
    } finally {
      closeDb();
      if (savedDbPath === undefined) {
        delete process.env.POS_DB_PATH;
      } else {
        process.env.POS_DB_PATH = savedDbPath;
      }
    }
  });

  it('migrates a legacy SQLite DB missing map_blocks.image_url while preserving existing blocks', async () => {
    const legacyDbPath = path.join(tmpDir, 'legacy-map.db');
    const savedDbPath = process.env.POS_DB_PATH;
    const legacyDb = new DatabaseSync(legacyDbPath);
    try {
      legacyDb.exec(`
        CREATE TABLE _meta (
          key TEXT PRIMARY KEY,
          value TEXT NOT NULL
        );
        INSERT INTO _meta (key, value) VALUES ('initialized', '1');

        CREATE TABLE map_blocks (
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
          created_at TEXT NOT NULL,
          updated_at TEXT NOT NULL
        );

        INSERT INTO map_blocks (
          id, name, code, type, x, y, w, h, tiers, color, note, created_at, updated_at
        ) VALUES (
          'blk_legacy_1', 'Kệ cũ', 'KC1', 'shelf', 1, 2, 4, 2, 3, 'blue', 'Ghi chú cũ',
          '2026-01-01T00:00:00Z', '2026-01-01T00:00:00Z'
        );
      `);
    } finally {
      legacyDb.close();
    }

    process.env.POS_DB_PATH = legacyDbPath;
    closeDb();
    try {
      const db = getDb();
      const cols = db.prepare('PRAGMA table_info(map_blocks)').all() as Array<{ name: string }>;
      expect(cols.some((c) => c.name === 'image_url')).toBe(true);

      const storeMap = await getStoreMap();
      expect(storeMap.blocks).toHaveLength(1);
      expect(storeMap.blocks[0]).toMatchObject({
        id: 'blk_legacy_1',
        name: 'Kệ cũ',
        code: 'KC1',
        type: 'shelf',
        note: 'Ghi chú cũ',
        image_url: '',
      });
    } finally {
      closeDb();
      if (savedDbPath === undefined) {
        delete process.env.POS_DB_PATH;
      } else {
        process.env.POS_DB_PATH = savedDbPath;
      }
    }
  });
});

describe('SQLite Store: Product Images & Store Map', () => {
  let tmpDir: string;

  beforeEach(async () => {
    tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'taphoa-pos-map-test-'));
    process.env.POS_DATA_DIR = tmpDir;
    delete process.env.POS_DB_PATH;
    closeDb();
    await resetDemoData();
  });

  afterEach(async () => {
    closeDb();
    delete process.env.POS_DATA_DIR;
    delete process.env.POS_DB_PATH;
    await fs.rm(tmpDir, { recursive: true, force: true });
  });

  it('uploads valid PNG images, rejects spoofed or unsupported MIME data, and cleans up files on delete', async () => {
    const saved = await saveProductImage('prod_01', TINY_PNG_DATA_URL);
    expect(saved.image_url.startsWith('/uploads/')).toBe(true);

    const filename = path.basename(saved.image_url);
    const filePath = path.join(getUploadsDir(), filename);
    const diskBytes = await fs.readFile(filePath);
    expect(diskBytes.equals(Buffer.from(TINY_PNG_BASE64, 'base64'))).toBe(true);

    await expect(
      saveProductImage('prod_01', 'data:image/png;base64,aGVsbG8=')
    ).rejects.toThrow();
    await expect(
      saveProductImage(
        'prod_01',
        `data:image/svg+xml;base64,${Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"/>').toString('base64')}`
      )
    ).rejects.toThrow();

    let prod01 = (await getProductsWithDetails()).find((p) => p.id === 'prod_01')!;
    expect(prod01.image_url).toBe(saved.image_url);
    await expect(fs.access(filePath)).resolves.toBeUndefined();

    const cleared = await deleteProductImage('prod_01');
    expect(cleared.image_url).toBe('');
    await expect(fs.access(filePath)).rejects.toThrow();

    const reuploaded = await saveProductImage('prod_02', TINY_PNG_DATA_URL);
    const reuploadedPath = path.join(getUploadsDir(), path.basename(reuploaded.image_url));
    await expect(fs.access(reuploadedPath)).resolves.toBeUndefined();

    await deleteProduct('prod_02');
    await expect(fs.access(reuploadedPath)).rejects.toThrow();
    prod01 = (await getProductsWithDetails()).find((p) => p.id === 'prod_02')!;
    expect(prod01).toBeUndefined();
  });

  it('uploads valid PNG images for map blocks, rejects spoofed or unsupported MIME data, and cleans up files on delete', async () => {
    const block = await createMapBlock({
      name: 'Kệ Ảnh Test',
      type: 'shelf',
      tiers: 2,
    });

    const saved = await saveMapBlockImage(block.id, TINY_PNG_DATA_URL);
    expect(saved.image_url.startsWith('/uploads/block_')).toBe(true);

    const filePath = path.join(getUploadsDir(), path.basename(saved.image_url));
    const diskBytes = await fs.readFile(filePath);
    expect(diskBytes.equals(Buffer.from(TINY_PNG_BASE64, 'base64'))).toBe(true);

    await expect(
      saveMapBlockImage(block.id, 'data:image/png;base64,aGVsbG8=')
    ).rejects.toThrow();
    await expect(
      saveMapBlockImage(
        block.id,
        `data:image/svg+xml;base64,${Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"/>').toString('base64')}`
      )
    ).rejects.toThrow();

    const afterInvalid = (await getStoreMap()).blocks.find((b) => b.id === block.id)!;
    expect(afterInvalid.image_url).toBe(saved.image_url);
    await expect(fs.access(filePath)).resolves.toBeUndefined();

    const cleared = await deleteMapBlockImage(block.id);
    expect(cleared.image_url).toBe('');
    await expect(fs.access(filePath)).rejects.toThrow();

    const reuploaded = await saveMapBlockImage(block.id, TINY_PNG_DATA_URL);
    const reuploadedPath = path.join(getUploadsDir(), path.basename(reuploaded.image_url));
    await expect(fs.access(reuploadedPath)).resolves.toBeUndefined();

    await deleteMapBlock(block.id);
    await expect(fs.access(reuploadedPath)).rejects.toThrow();
    expect((await getStoreMap()).blocks.some((b) => b.id === block.id)).toBe(false);
  });

  it('clamps store map config and preserves it across updateSettings', async () => {
    const clamped = await updateStoreMapConfig({ cols: 99, rows: 2 });
    expect(clamped).toEqual({ cols: 40, rows: 10 });

    await updateSettings({ store_name: 'Updated' });
    expect((await getSettings()).store_name).toBe('Updated');
    expect((await getStoreMap()).config).toEqual({ cols: 40, rows: 10 });
  });

  it('auto-generates block code and coordinates and clamps tiers to 0..8', async () => {
    const highTier = await createMapBlock({
      name: 'Kệ Bánh Kẹo',
      type: 'shelf',
      tiers: 20,
    });
    expect(highTier.code).toBeTruthy();
    expect(Number.isInteger(highTier.x) && highTier.x >= 0).toBe(true);
    expect(Number.isInteger(highTier.y) && highTier.y >= 0).toBe(true);
    expect(highTier.tiers).toBe(8);

    const lowTier = await createMapBlock({
      name: 'Tường Phụ',
      type: 'wall',
      tiers: -5,
    });
    expect(lowTier.code).toBeTruthy();
    expect(lowTier.tiers).toBe(0);
  });

  it('handles idempotent placement upserts and validates block tier bounds', async () => {
    const shelf = await createMapBlock({
      name: 'Kệ Test',
      type: 'shelf',
      tiers: 2,
    });
    const wall = await createMapBlock({
      name: 'Tường Test',
      type: 'wall',
      tiers: 0,
    });

    const first = await createProductPlacement({
      product_id: 'prod_01',
      block_id: shelf.id,
      tier: 1,
      slot_note: 'Đầu kệ',
    });
    const second = await createProductPlacement({
      product_id: 'prod_01',
      block_id: shelf.id,
      tier: 1,
      slot_note: 'Giữa kệ',
    });
    expect(second.id).toBe(first.id);
    expect(second.slot_note).toBe('Giữa kệ');

    const mapAfterUpsert = await getStoreMap();
    expect(
      mapAfterUpsert.placements.filter((p) => p.block_id === shelf.id && p.product_id === 'prod_01')
    ).toHaveLength(1);

    await expect(
      createProductPlacement({
        product_id: 'prod_01',
        block_id: shelf.id,
        tier: 3,
      })
    ).rejects.toThrow();

    await expect(
      createProductPlacement({
        product_id: 'prod_01',
        block_id: wall.id,
        tier: 1,
      })
    ).rejects.toThrow();
  });

  it('clamps overflow placements safely when shrinking tiers and deletes all when shrinking to 0', async () => {
    const block = await createMapBlock({
      name: 'Kệ Thu Gọn',
      type: 'shelf',
      tiers: 3,
    });

    await createProductPlacement({ product_id: 'prod_01', block_id: block.id, tier: 2 });
    await createProductPlacement({ product_id: 'prod_01', block_id: block.id, tier: 3 });
    await createProductPlacement({ product_id: 'prod_02', block_id: block.id, tier: 3 });

    const shrunkTo2 = await updateMapBlock(block.id, { tiers: 2 });
    expect(shrunkTo2.tiers).toBe(2);

    let placements = (await getStoreMap()).placements.filter((p) => p.block_id === block.id);
    expect(placements.filter((p) => p.product_id === 'prod_01')).toHaveLength(1);
    expect(placements.find((p) => p.product_id === 'prod_01')?.tier).toBe(2);
    expect(placements.find((p) => p.product_id === 'prod_02')?.tier).toBe(2);

    const shrunkTo0 = await updateMapBlock(block.id, { tiers: 0 });
    expect(shrunkTo0.tiers).toBe(0);
    placements = (await getStoreMap()).placements.filter((p) => p.block_id === block.id);
    expect(placements).toHaveLength(0);
  });

  it('cascades deletes from map blocks and products to product placements', async () => {
    const block = await createMapBlock({
      name: 'Kệ Cascade',
      type: 'shelf',
      tiers: 2,
    });
    await createProductPlacement({ product_id: 'prod_01', block_id: block.id, tier: 1 });
    await createProductPlacement({ product_id: 'prod_02', block_id: block.id, tier: 1 });

    await deleteProduct('prod_01');
    let placements = (await getStoreMap()).placements.filter((p) => p.block_id === block.id);
    expect(placements.map((p) => p.product_id)).toEqual(['prod_02']);

    await deleteMapBlock(block.id);
    placements = (await getStoreMap()).placements.filter((p) => p.block_id === block.id);
    expect(placements).toHaveLength(0);
  });

  it('preserves existing map on seedSampleStoreMap(false) and resets on seedSampleStoreMap(true)', async () => {
    const db = getDb();
    db.exec('DELETE FROM product_placements; DELETE FROM map_blocks;');

    const custom = await createMapBlock({
      name: 'Kệ Riêng',
      type: 'shelf',
      tiers: 2,
    });

    const preserved = await seedSampleStoreMap(false);
    expect(preserved.blocks.map((b) => b.id)).toEqual([custom.id]);

    const reset = await seedSampleStoreMap(true);
    expect(reset.blocks.length).toBeGreaterThan(1);
    expect(reset.blocks.some((b) => b.id === custom.id)).toBe(false);
  });
});

describe('SQLite Store: Scoped API Keys, Search & Agent Summary', () => {
  let tmpDir: string;

  beforeEach(async () => {
    tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'taphoa-pos-agent-test-'));
    process.env.POS_DATA_DIR = tmpDir;
    delete process.env.POS_DB_PATH;
    closeDb();
    await resetDemoData();
  });

  afterEach(async () => {
    closeDb();
    delete process.env.POS_DATA_DIR;
    delete process.env.POS_DB_PATH;
    await fs.rm(tmpDir, { recursive: true, force: true });
  });

  it('creates, lists safely, authenticates, revokes API keys, and preserves them across resetDemoData', async () => {
    const createdRead = await createApiKey({ name: 'Bot đọc', scope: 'read' });
    const createdRw = await createApiKey({ name: 'Bot ghi', scope: 'read_write' });

    expect(createdRead.token.startsWith('pos_sk_')).toBe(true);
    expect(createdRead.key.prefix).toBe(createdRead.token.slice(0, 14));
    expect(createdRead.key.scope).toBe('read');
    expect(createdRead.key.last_used_at).toBe('');
    expect(createdRw.key.scope).toBe('read_write');

    const listed = await listApiKeys();
    expect(listed).toHaveLength(2);
    for (const row of listed) {
      expect('token_hash' in row).toBe(false);
      expect('token' in row).toBe(false);
      expect(row.prefix).not.toBe(createdRead.token);
      expect(row.prefix).not.toBe(createdRw.token);
    }

    const authRead = await authenticateApiKey(createdRead.token);
    expect(authRead).toEqual({ id: createdRead.key.id, scope: 'read' });
    expect(await authenticateApiKey('pos_sk_invalid')).toBeNull();
    expect(await authenticateApiKey('bad-prefix')).toBeNull();

    const afterAuthList = await listApiKeys();
    const usedRow = afterAuthList.find((k) => k.id === createdRead.key.id)!;
    expect(usedRow.last_used_at).toBeTruthy();

    await resetDemoData();
    const afterResetAuth = await authenticateApiKey(createdRead.token);
    expect(afterResetAuth).toEqual({ id: createdRead.key.id, scope: 'read' });

    await revokeApiKey(createdRead.key.id);
    expect(await authenticateApiKey(createdRead.token)).toBeNull();
    await expect(revokeApiKey(createdRead.key.id)).rejects.toThrow('Không tìm thấy API key.');
  });

  it('searches products accent-insensitively with low_stock, pagination, and map locations', async () => {
    const block = await createMapBlock({
      name: 'Kệ Mì Thử Nghiệm',
      code: 'KMT',
      type: 'shelf',
      tiers: 3,
    });
    await createProductPlacement({
      product_id: 'prod_01',
      block_id: block.id,
      tier: 2,
      slot_note: 'Góc trái',
    });

    const byName = await searchProducts({ q: 'mi hao hao', limit: 5, offset: 0 });
    expect(byName.total).toBeGreaterThanOrEqual(1);
    expect(byName.limit).toBe(5);
    expect(byName.offset).toBe(0);
    const haoHao = byName.items.find((p) => p.id === 'prod_01')!;
    expect(haoHao).toBeDefined();
    expect(
      haoHao.locations.some(
        (loc) => loc.block_code === 'KMT' && loc.tier === 2 && loc.slot_note === 'Góc trái'
      )
    ).toBe(true);

    const byId = await getProductByIdWithLocations('prod_01');
    expect(byId?.id).toBe('prod_01');
    expect(byId?.locations.some((loc) => loc.block_code === 'KMT' && loc.tier === 2)).toBe(true);
    expect(await getProductByIdWithLocations('missing_prod_id')).toBeNull();

    const lowStock = await searchProducts({ low_stock: true, limit: 100 });
    for (const item of lowStock.items) {
      expect(item.current_stock).toBeLessThanOrEqual(item.min_stock);
    }

    const page1 = await searchProducts({ limit: 2, offset: 0 });
    const page2 = await searchProducts({ limit: 2, offset: 2 });
    expect(page1.items).toHaveLength(2);
    expect(page2.items).toHaveLength(2);
    expect(page1.items[0].id).not.toBe(page2.items[0].id);

    const ordersLimited = await getOrdersWithItems({ limit: 2 });
    expect(ordersLimited.length).toBeLessThanOrEqual(2);
  });

  it('builds compact agent store summary with top debtors, formatted low-stock locations, and categories', async () => {
    const products = await getProductsWithDetails();
    const lowStockTarget = products.find((p) => p.current_stock <= p.min_stock) || products[0];
    const block = await createMapBlock({
      name: 'Kệ Tóm Tắt',
      code: 'KTT',
      type: 'shelf',
      tiers: 3,
    });
    await createProductPlacement({
      product_id: lowStockTarget.id,
      block_id: block.id,
      tier: 2,
    });

    const summary = await getAgentStoreSummary();
    expect(summary.store_name).toBeTruthy();
    expect(summary.date).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    expect(summary.total_products).toBe(products.length);
    expect(summary.categories.length).toBeGreaterThan(0);
    expect(summary.map_blocks_count).toBeGreaterThanOrEqual(1);
    expect(summary.placed_products_count).toBeGreaterThanOrEqual(1);

    if (summary.debt_customers_count > 0) {
      expect(summary.top_debtors.length).toBeGreaterThan(0);
      expect(summary.top_debtors[0].total_debt).toBeGreaterThan(0);
      if (summary.top_debtors.length > 1) {
        expect(summary.top_debtors[0].total_debt).toBeGreaterThanOrEqual(
          summary.top_debtors[1].total_debt
        );
      }
    }

    const lowItem = summary.low_stock_items.find((i) => i.id === lowStockTarget.id);
    if (lowStockTarget.current_stock <= lowStockTarget.min_stock) {
      expect(lowItem).toBeDefined();
      expect(lowItem?.locations).toContain('KTT • T2');
    }
  });

  it('finds products with forgiving multi-token ranked search', async () => {
    const pipe = await createProduct({
      name: 'Ống PVC nối 49mm dày',
      category: 'Điện nước',
      base_unit: 'Cái',
      cost_price: 10000,
      sell_price: 15000,
      current_stock: 20,
      min_stock: 5,
      is_quick_access: false,
      allow_decimal: false,
      units: [],
    });

    const result = await searchProducts({ q: 'Ong noi day 49' });
    expect(result.items.length).toBeGreaterThan(0);
    expect(result.items[0].id).toBe(pipe.id);
  });
});
