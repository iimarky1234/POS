import { execFile } from 'node:child_process';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import QRCode from 'qrcode';
import { formatDateTimeVN } from '../shared/format.ts';
import type { Order, StoreSettings } from '../shared/types.ts';
import { buildVietQRPayload } from '../shared/vietqr.ts';

const execFileAsync = promisify(execFile);

function getRenderScriptPath(): string {
  if (process.env.POS_RENDER_SCRIPT_PATH) {
    return process.env.POS_RENDER_SCRIPT_PATH;
  }
  const currentDir =
    typeof __dirname !== 'undefined'
      ? __dirname
      : path.dirname(fileURLToPath(import.meta.url));
  return path.resolve(currentDir, 'render_k58.py');
}

export interface CupsPrinterInfo {
  name: string;
  status: string;
  isDefault: boolean;
}

function parseLpstatOutput(stdout: string): CupsPrinterInfo[] {
  const lines = stdout.split(/\r?\n/);
  let defaultPrinter = '';
  const printers: CupsPrinterInfo[] = [];

  for (const rawLine of lines) {
    const line = rawLine.trim();
    if (!line) continue;

    const defaultMatch = line.match(/^system default destination:\s*(.+)$/i);
    if (defaultMatch) {
      defaultPrinter = defaultMatch[1].trim();
      continue;
    }

    const printerMatch = line.match(/^printer\s+(\S+)\s+(.+)$/i);
    if (printerMatch) {
      printers.push({
        name: printerMatch[1],
        status: printerMatch[2].trim(),
        isDefault: false,
      });
    }
  }

  return printers.map((p) => ({
    ...p,
    isDefault: Boolean(defaultPrinter && p.name === defaultPrinter),
  }));
}

export async function listCupsPrinters(): Promise<CupsPrinterInfo[]> {
  try {
    const { stdout } = await execFileAsync('lpstat', ['-p', '-d'], { timeout: 5000 });
    return parseLpstatOutput(stdout);
  } catch (err) {
    const stdout =
      err && typeof err === 'object' && 'stdout' in err && typeof err.stdout === 'string'
        ? err.stdout
        : '';
    if (stdout) {
      return parseLpstatOutput(stdout);
    }
    return [];
  }
}

export async function renderOrderPdf(
  order: Order,
  settings: StoreSettings,
  outPdfPath: string
): Promise<{ heightPt: number; heightMm: number }> {
  const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'pos-k58-render-'));
  const payloadPath = path.join(tmpDir, 'payload.json');
  let qrPngPath: string | undefined;

  try {
    await fs.mkdir(path.dirname(outPdfPath), { recursive: true });

    if (order.payment_method === 'transfer' && order.total > 0) {
      qrPngPath = path.join(tmpDir, 'vietqr.png');
      const qrPayload = buildVietQRPayload({
        bankBin: settings.bank_bin,
        accountNumber: settings.bank_account_no,
        amount: order.total,
        description: order.order_code,
      });
      await QRCode.toFile(qrPngPath, qrPayload, {
        width: 240,
        margin: 1,
        color: { dark: '#000000', light: '#FFFFFF' },
      });
    }

    const payload = {
      store_name: settings.store_name,
      store_address: settings.store_address,
      store_phone: settings.store_phone,
      receipt_footer: settings.receipt_footer,
      order_code: order.order_code,
      created_at_str: formatDateTimeVN(order.created_at),
      customer_name: order.customer_name || 'Khách lẻ',
      status: order.status,
      is_voided: order.status === 'voided',
      items: (order.items || []).map((item) => ({
        product_name: item.product_name,
        quantity: item.quantity,
        unit_name: item.unit_name,
        unit_price: item.unit_price,
        line_total: item.line_total,
      })),
      subtotal: order.subtotal,
      discount_amount: order.discount_amount,
      total: order.total,
      payment_method: order.payment_method,
      paid_amount: order.paid_amount,
      change_amount: order.change_amount,
      debt_amount: order.debt_amount,
      qr_png_path: qrPngPath || null,
    };

    await fs.writeFile(payloadPath, JSON.stringify(payload), 'utf8');

    const { stdout } = await execFileAsync(
      'python3',
      [getRenderScriptPath(), payloadPath, outPdfPath],
      { timeout: 15000 }
    );
    const parsed = JSON.parse(stdout.trim()) as {
      width_pt: number;
      height_pt: number;
      height_mm: number;
    };

    return {
      heightPt: Number(parsed.height_pt),
      heightMm: Number(parsed.height_mm),
    };
  } finally {
    await fs.rm(tmpDir, { recursive: true, force: true });
  }
}

export async function printOrderViaCups(
  order: Order,
  settings: StoreSettings,
  overridePrinter?: string
): Promise<{ printer: string; jobId: string; heightMm: number }> {
  let printer = (overridePrinter ?? '').trim() || settings.cups_printer_name.trim();
  if (!printer) {
    const printers = await listCupsPrinters();
    printer = printers.find((p) => p.isDefault)?.name || printers[0]?.name || '';
  }

  if (!printer) {
    throw new Error(
      'Chưa tìm thấy máy in CUPS nào. Vui lòng kiểm tra kết nối máy in hoặc cài đặt CUPS.'
    );
  }

  const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'pos-k58-cups-'));
  try {
    const pdfPath = path.join(tmpDir, `${order.order_code || 'receipt'}.pdf`);
    const { heightMm } = await renderOrderPdf(order, settings, pdfPath);

    const { stdout } = await execFileAsync(
      'lp',
      [
        '-d',
        printer,
        '-t',
        order.order_code,
        '-o',
        `media=Custom.48x${heightMm}mm`,
        '-o',
        'PageCutType=0NoCutPage',
        '-o',
        'DocCutType=0NoCutDoc',
        '-o',
        'FeedCutAfterJobEnd=0None',
        pdfPath,
      ],
      { timeout: 15000 }
    );

    const match = stdout.match(/request id is\s+([^\s(]+)/i);
    const jobId = match ? match[1] : stdout.trim() || 'submitted';
    return { printer, jobId, heightMm };
  } finally {
    await fs.rm(tmpDir, { recursive: true, force: true });
  }
}

export function buildSampleOrder(): Order {
  const now = new Date().toISOString();
  return {
    id: 'ord_sample_k58',
    order_code: 'HD-TEST-K58',
    created_at: now,
    customer_id: '',
    customer_name: 'Khách lẻ',
    subtotal: 215000,
    discount_type: 'amount',
    discount_value: 0,
    discount_amount: 5000,
    total: 210000,
    payment_method: 'cash',
    paid_amount: 250000,
    change_amount: 40000,
    debt_amount: 0,
    total_cost: 170000,
    profit: 40000,
    status: 'completed',
    voided_at: '',
    void_reason: '',
    note: 'In thử khổ K58 qua CUPS',
    items: [
      {
        id: 'oi_sample_1',
        order_id: 'ord_sample_k58',
        order_code: 'HD-TEST-K58',
        product_id: 'prod_01',
        product_name: 'Mì tôm Hảo Hảo Tôm Chua Cay',
        unit_name: 'Thùng 30',
        conversion_rate: 30,
        quantity: 1,
        base_quantity: 30,
        unit_price: 125000,
        unit_cost: 105000,
        line_total: 125000,
        line_profit: 20000,
        batch_allocations: [],
      },
      {
        id: 'oi_sample_2',
        order_id: 'ord_sample_k58',
        order_code: 'HD-TEST-K58',
        product_id: 'prod_02',
        product_name: 'Nước ngọt Coca-Cola 320ml',
        unit_name: 'Lon',
        conversion_rate: 1,
        quantity: 3,
        base_quantity: 3,
        unit_price: 10000,
        unit_cost: 8200,
        line_total: 30000,
        line_profit: 5400,
        batch_allocations: [],
      },
      {
        id: 'oi_sample_3',
        order_id: 'ord_sample_k58',
        order_code: 'HD-TEST-K58',
        product_id: 'prod_06',
        product_name: 'Cà phê G7 3in1 Hộp 18 gói',
        unit_name: 'Hộp',
        conversion_rate: 1,
        quantity: 1,
        base_quantity: 1,
        unit_price: 60000,
        unit_cost: 48000,
        line_total: 60000,
        line_profit: 12000,
        batch_allocations: [],
      },
    ],
  };
}
