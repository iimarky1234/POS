import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  getBarcodeAutoSubmitDelayMs,
  hasValidGs1CheckDigit,
  isValidRetailBarcode,
} from '../../shared/barcode.ts';
import {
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
import type { Order } from '../../shared/types.ts';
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
import { renderOrderPdf } from '../cupsPrint.ts';
import {
  HEADERS,
  bulkCreateProducts,
  bulkDeleteProducts,
  bulkUpdateProducts,
  createOrder,
  deleteCustomer,
  ensureInitialized,
  getCustomerDebtTransactions,
  getCustomers,
  getProductsWithDetails,
  getSettings,
  importProductsCsv,
  recordDebtPayment,
  resetDemoData,
  stockInProduct,
  updateSettings,
  voidOrder,
} from '../store.ts';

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

describe('CSV Store: Multi-unit FEFO, Negative Stock, Debt & Void', () => {
  let tmpDir: string;

  beforeEach(async () => {
    tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'taphoa-pos-test-'));
    process.env.POS_DATA_DIR = tmpDir;
    await resetDemoData();
  });

  afterEach(async () => {
    delete process.env.POS_DATA_DIR;
    await fs.rm(tmpDir, { recursive: true, force: true });
  });

  it('writes UTF-8 BOM CSV files on disk', async () => {
    const raw = await fs.readFile(path.join(tmpDir, 'products.csv'), 'utf8');
    expect(raw.startsWith(UTF8_BOM)).toBe(true);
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

  it('persists cups_printer_name and direct_cups_print in settings.csv', async () => {
    const updated = await updateSettings({
      cups_printer_name: 'Xprinter_POS-58',
      direct_cups_print: true,
    });
    expect(updated.cups_printer_name).toBe('Xprinter_POS-58');
    expect(updated.direct_cups_print).toBe(true);

    const reloaded = await getSettings();
    expect(reloaded.cups_printer_name).toBe('Xprinter_POS-58');
    expect(reloaded.direct_cups_print).toBe(true);

    const rawSettings = await fs.readFile(path.join(tmpDir, 'settings.csv'), 'utf8');
    expect(rawSettings).toContain('cups_printer_name,Xprinter_POS-58');
    expect(rawSettings).toContain('direct_cups_print,true');
  });

  it('renders tight-fit K58 PDFs with dynamic height and VietQR support', async () => {
    const settings = await getSettings();
    const makeOrder = (itemCount: number, paymentMethod: Order['payment_method']): Order => ({
      id: `ord_pdf_${itemCount}_${paymentMethod}`,
      order_code: `HD-PDF-${itemCount}`,
      created_at: '2026-12-06T03:00:00Z',
      customer_id: '',
      customer_name: 'Chị Hương (Quận 5)',
      subtotal: itemCount * 25000,
      discount_type: 'amount',
      discount_value: 0,
      discount_amount: 0,
      total: itemCount * 25000,
      payment_method: paymentMethod,
      paid_amount: itemCount * 25000,
      change_amount: 0,
      debt_amount: 0,
      total_cost: itemCount * 20000,
      profit: itemCount * 5000,
      status: 'completed',
      voided_at: '',
      void_reason: '',
      note: '',
      items: Array.from({ length: itemCount }, (_, idx) => ({
        id: `oi_${idx}`,
        order_id: `ord_pdf_${itemCount}_${paymentMethod}`,
        order_code: `HD-PDF-${itemCount}`,
        product_id: `prod_${idx}`,
        product_name: `Sản phẩm tiếng Việt có dấu số ${idx + 1} (Đóng gói)`,
        unit_name: 'Gói',
        conversion_rate: 1,
        quantity: 2,
        base_quantity: 2,
        unit_price: 12500,
        unit_cost: 10000,
        line_total: 25000,
        line_profit: 5000,
        batch_allocations: [],
      })),
    });

    const pdf1Path = path.join(tmpDir, 'receipt-1.pdf');
    const pdf5Path = path.join(tmpDir, 'receipt-5.pdf');
    const pdfQrPath = path.join(tmpDir, 'receipt-qr.pdf');

    const res1 = await renderOrderPdf(makeOrder(1, 'cash'), settings, pdf1Path);
    const res5 = await renderOrderPdf(makeOrder(5, 'cash'), settings, pdf5Path);
    const resQr = await renderOrderPdf(makeOrder(1, 'transfer'), settings, pdfQrPath);

    const [buf1, buf5, bufQr] = await Promise.all([
      fs.readFile(pdf1Path),
      fs.readFile(pdf5Path),
      fs.readFile(pdfQrPath),
    ]);

    expect(buf1.subarray(0, 5).toString('ascii')).toBe('%PDF-');
    expect(buf5.subarray(0, 5).toString('ascii')).toBe('%PDF-');
    expect(bufQr.subarray(0, 5).toString('ascii')).toBe('%PDF-');

    expect(res1.heightMm).toBeGreaterThan(20);
    expect(res5.heightMm).toBeGreaterThan(res1.heightMm);
    expect(resQr.heightMm).toBeGreaterThan(res1.heightMm);
    expect(bufQr.length).toBeGreaterThan(buf1.length);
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

  it('validates cart quantity drafts safely without zeroing items and persists ui_scale', async () => {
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

    const initial = await getSettings();
    expect(initial.ui_scale).toBe('medium');

    await updateSettings({ ui_scale: 'large' });
    expect((await getSettings()).ui_scale).toBe('large');

    await updateSettings({ ui_scale: 'small' });
    expect((await getSettings()).ui_scale).toBe('small');

    await updateSettings({ ui_scale: 'invalid' as never });
    expect((await getSettings()).ui_scale).toBe('small');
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
});

describe('CSV Store: Safe ensureInitialized', () => {
  let tmpDir: string;

  beforeEach(async () => {
    tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'taphoa-pos-init-test-'));
    process.env.POS_DATA_DIR = tmpDir;
  });

  afterEach(async () => {
    delete process.env.POS_DATA_DIR;
    await fs.rm(tmpDir, { recursive: true, force: true });
  });

  async function expectAllTablesExist(dir: string): Promise<void> {
    for (const table of Object.keys(HEADERS)) {
      await expect(fs.access(path.join(dir, `${table}.csv`))).resolves.toBeUndefined();
    }
  }

  it('seeds all 9 CSV files when the data directory is empty', async () => {
    await ensureInitialized();

    await expectAllTablesExist(tmpDir);
    expect((await getProductsWithDetails()).length).toBeGreaterThan(0);
    expect((await getCustomers()).length).toBeGreaterThan(0);
  });

  it('preserves existing customers and settings and creates empty tables when products.csv is missing', async () => {
    await writeCsvAtomic(path.join(tmpDir, 'customers.csv'), HEADERS.customers, [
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
    await writeCsvAtomic(path.join(tmpDir, 'settings.csv'), HEADERS.settings, [
      { key: 'store_name', value: 'Tạp Hóa Riêng Tư' },
    ]);

    await ensureInitialized();

    const customers = await getCustomers();
    expect(customers).toHaveLength(1);
    expect(customers[0].id).toBe('cust_custom_1');
    expect(customers[0].name).toBe('Chị Lan Custom');
    expect(customers[0].total_debt).toBe(15000);

    expect((await getSettings()).store_name).toBe('Tạp Hóa Riêng Tư');
    await expectAllTablesExist(tmpDir);
    expect(await getProductsWithDetails()).toEqual([]);
  });

  it('preserves existing products.csv and populates default settings and remaining CSVs when partial', async () => {
    await writeCsvAtomic(path.join(tmpDir, 'products.csv'), HEADERS.products, [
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

    await ensureInitialized();

    const products = await getProductsWithDetails();
    expect(products).toHaveLength(1);
    expect(products[0].id).toBe('prod_custom_1');
    expect(products[0].name).toBe('Sản Phẩm Riêng');
    expect(products[0].current_stock).toBe(12);

    expect((await getSettings()).store_name.length).toBeGreaterThan(0);
    await expectAllTablesExist(tmpDir);
  });

  it('handles concurrent startup ensureInitialized calls on an empty directory cleanly', async () => {
    await Promise.all([ensureInitialized(), ensureInitialized()]);

    await expectAllTablesExist(tmpDir);
    const products = await getProductsWithDetails();
    expect(products.length).toBeGreaterThan(0);
  });
});
