import type { BulkPriceRounding } from './types.ts';

export const DEFAULT_PRODUCT_CATEGORIES = [
  'Đồ uống',
  'Mì gói',
  'Sữa & Chế phẩm',
  'Gia vị & Dầu ăn',
  'Gạo & Thực phẩm tươi',
  'Bánh kẹo',
  'Hóa mỹ phẩm',
  'Khác',
];

export function normalizeCategoryList(items: unknown): string[] {
  if (!Array.isArray(items)) return [];
  const seen = new Set<string>();
  const out: string[] = [];
  for (const item of items) {
    if (typeof item !== 'string') continue;
    const trimmed = item.trim();
    if (!trimmed) continue;
    const key = trimmed.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(trimmed);
  }
  return out;
}

export function mergeProductCategories(
  customCategories: string[],
  products: Array<{ category?: string }>
): string[] {
  return normalizeCategoryList([
    ...DEFAULT_PRODUCT_CATEGORIES,
    ...customCategories,
    ...products.map((p) => p.category || ''),
  ]);
}

export interface ParsedPasteRow {
  barcode: string;
  name: string;
  category: string;
  base_unit: string;
  cost_price: number;
  sell_price: number;
  current_stock: number;
  min_stock: number;
  nearest_expiry_date: string;
}

/**
 * Computes suggested retail price from cost and markup %, rounded up to 500 VND.
 */
export function computeMarkupSellPrice(costPrice: number, marginPercent: number): number {
  if (!Number.isFinite(costPrice) || costPrice <= 0) return 0;
  if (!Number.isFinite(marginPercent) || marginPercent < 0) return 0;
  const raw = costPrice * (1 + marginPercent / 100);
  return Math.ceil(raw / 500) * 500;
}

/**
 * Adjusts a price by a percentage delta (positive or negative) and rounds to the nearest step.
 */
export function computeAdjustedPrice(
  basePrice: number,
  percent: number,
  rounding: BulkPriceRounding = 500
): number {
  if (!Number.isFinite(basePrice) || basePrice <= 0 || !Number.isFinite(percent)) {
    return 0;
  }
  const raw = basePrice * (1 + percent / 100);
  if (raw <= 0) return 0;
  if (rounding > 1) {
    const rounded = Math.round(raw / rounding) * rounding;
    return rounded > 0 ? rounded : rounding;
  }
  return Math.round(raw);
}

function parseVndNumber(raw: string): number {
  const digits = (raw || '').replace(/[^\d.-]/g, '').replace(/\.(?=\d{3}(?:\D|$))/g, '');
  if (!digits) return 0;
  const num = Number(digits);
  return Number.isFinite(num) && num >= 0 ? Math.round(num) : 0;
}

function normalizePasteDate(raw: string): string {
  const clean = (raw || '').trim();
  if (!clean) return '';
  if (/^\d{4}-\d{2}-\d{2}$/.test(clean)) return clean;
  const dmy = clean.match(/^(\d{1,2})[/-](\d{1,2})[/-](\d{4})$/);
  if (dmy) {
    const [, d, m, y] = dmy;
    return `${y}-${m.padStart(2, '0')}-${d.padStart(2, '0')}`;
  }
  return '';
}

function splitPasteCells(line: string): string[] {
  if (line.includes('\t')) {
    return line.split('\t').map((c) => c.trim());
  }
  const delimiter = line.includes(';') ? ';' : ',';
  const out: string[] = [];
  let cur = '';
  let inQuotes = false;
  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    if (inQuotes) {
      if (ch === '"' && line[i + 1] === '"') {
        cur += '"';
        i++;
      } else if (ch === '"') {
        inQuotes = false;
      } else {
        cur += ch;
      }
    } else if (ch === '"') {
      inQuotes = true;
    } else if (ch === delimiter) {
      out.push(cur.trim());
      cur = '';
    } else {
      cur += ch;
    }
  }
  out.push(cur.trim());
  return out;
}

/**
 * Parses pasted spreadsheet rows (tab-, semicolon-, or comma-separated) into draft product entries.
 */
export function parseBulkPasteText(
  text: string,
  defaults: {
    category: string;
    base_unit: string;
    min_stock: number;
    margin_percent?: number;
  }
): ParsedPasteRow[] {
  const lines = (text || '')
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean);
  if (lines.length === 0) return [];

  const rows: ParsedPasteRow[] = [];

  for (let idx = 0; idx < lines.length; idx++) {
    const cols = splitPasteCells(lines[idx]);
    if (cols.every((c) => !c)) continue;

    if (
      idx === 0 &&
      /^(mã vạch|ma vach|barcode|tên sản phẩm|ten san pham|tên hàng|ten hang|name|stt)$/i.test(
        cols[0] || ''
      )
    ) {
      continue;
    }

    const col0 = cols[0] || '';
    const isNumericBarcode = /^\d{6,}$/.test(col0);
    const isShortNoBarcode = !isNumericBarcode && cols.length <= 4 && col0 !== '';

    let barcode = '';
    let name = '';
    let category = defaults.category || DEFAULT_PRODUCT_CATEGORIES[0];
    let base_unit = defaults.base_unit || 'Cái';
    let cost_price = 0;
    let sell_price = 0;
    let current_stock = 0;
    let nearest_expiry_date = '';

    if (isShortNoBarcode) {
      name = col0;
      cost_price = parseVndNumber(cols[1] || '');
      sell_price = parseVndNumber(cols[2] || '');
      current_stock = Math.max(0, Number((cols[3] || '').replace(',', '.')) || 0);
    } else {
      barcode = col0;
      name = cols[1] || '';
      category = cols[2] || category;
      base_unit = cols[3] || base_unit;
      cost_price = parseVndNumber(cols[4] || '');
      sell_price = parseVndNumber(cols[5] || '');
      current_stock = Math.max(0, Number((cols[6] || '').replace(',', '.')) || 0);
      nearest_expiry_date = normalizePasteDate(cols[7] || '');
    }

    if (
      sell_price <= 0 &&
      cost_price > 0 &&
      defaults.margin_percent !== undefined &&
      defaults.margin_percent > 0
    ) {
      sell_price = computeMarkupSellPrice(cost_price, defaults.margin_percent);
    }

    rows.push({
      barcode,
      name,
      category,
      base_unit,
      cost_price,
      sell_price,
      current_stock,
      min_stock: Math.max(0, defaults.min_stock ?? 5),
      nearest_expiry_date,
    });
  }

  return rows;
}
