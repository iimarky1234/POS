export function roundQty(qty: number): number {
  return Math.round(qty * 1000) / 1000;
}

export function roundVND(amount: number): number {
  return Math.round(amount);
}

export function formatVND(amount: number): string {
  const rounded = Math.round(amount || 0);
  const abs = Math.abs(rounded);
  const formatted = abs.toString().replace(/\B(?=(\d{3})+(?!\d))/g, '.');
  return rounded < 0 ? `-${formatted} ₫` : `${formatted} ₫`;
}

export function formatQty(qty: number): string {
  const rounded = roundQty(qty || 0);
  if (Number.isInteger(rounded)) {
    return rounded.toString();
  }
  return rounded.toString();
}

export function isValidQtyDraft(raw: string, allowDecimal: boolean): boolean {
  return allowDecimal ? /^\d*[.,]?\d*$/.test(raw) : /^\d*$/.test(raw);
}

export function parsePositiveQtyDraft(raw: string, allowDecimal: boolean): number | null {
  const cleaned = raw.trim().replace(',', '.');
  if (!cleaned || cleaned === '.') return null;
  const num = Number(cleaned);
  if (!Number.isFinite(num) || num <= 0) return null;
  if (!allowDecimal) {
    return Math.max(1, Math.round(num));
  }
  const rounded = roundQty(num);
  return rounded > 0 ? rounded : null;
}

export function formatDateTimeVN(iso: string): string {
  if (!iso) return '';
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return iso;
  const parts = new Intl.DateTimeFormat('en-GB', {
    timeZone: 'Asia/Ho_Chi_Minh',
    day: '2-digit',
    month: '2-digit',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  }).formatToParts(date);

  const map: Record<string, string> = {};
  for (const p of parts) {
    map[p.type] = p.value;
  }
  const hour = map.hour === '24' ? '00' : map.hour;
  return `${map.day}/${map.month}/${map.year} ${hour}:${map.minute}`;
}

export function formatDateVN(dateStr: string): string {
  if (!dateStr) return '';
  if (/^\d{4}-\d{2}-\d{2}$/.test(dateStr)) {
    const [y, m, d] = dateStr.split('-');
    return `${d}/${m}/${y}`;
  }
  const date = new Date(dateStr);
  if (Number.isNaN(date.getTime())) return dateStr;
  const parts = new Intl.DateTimeFormat('en-GB', {
    timeZone: 'Asia/Ho_Chi_Minh',
    day: '2-digit',
    month: '2-digit',
    year: 'numeric',
  }).formatToParts(date);
  const map: Record<string, string> = {};
  for (const p of parts) {
    map[p.type] = p.value;
  }
  return `${map.day}/${map.month}/${map.year}`;
}

export function getTodayVN(date: Date = new Date()): string {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Ho_Chi_Minh',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).formatToParts(date);
  const map: Record<string, string> = {};
  for (const p of parts) {
    map[p.type] = p.value;
  }
  return `${map.year}-${map.month}-${map.day}`;
}

export function getIsoDateVN(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return '';
  return getTodayVN(date);
}

export function addDaysToDateStr(dateStr: string, days: number): string {
  const [y, m, d] = dateStr.split('-').map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d + days));
  return dt.toISOString().slice(0, 10);
}

export function daysUntilExpiry(expiryDate: string, todayVN: string = getTodayVN()): number | null {
  if (!expiryDate || !/^\d{4}-\d{2}-\d{2}$/.test(expiryDate)) return null;
  const [ey, em, ed] = expiryDate.split('-').map(Number);
  const [ty, tm, td] = todayVN.split('-').map(Number);
  const expMs = Date.UTC(ey, em - 1, ed);
  const todayMs = Date.UTC(ty, tm - 1, td);
  return Math.round((expMs - todayMs) / (1000 * 60 * 60 * 24));
}

export function normalizeVi(input: string): string {
  if (!input) return '';
  return input
    .toLowerCase()
    .replace(/đ/g, 'd')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/\s+/g, ' ')
    .trim();
}
