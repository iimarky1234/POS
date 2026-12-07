import type {
  BarcodeCandidate,
  BarcodeLookupResult,
  StoreSettings,
} from '../shared/types.ts';

type OpenFactsSource =
  | 'openfoodfacts'
  | 'openbeautyfacts'
  | 'openproductsfacts'
  | 'openpetfoodfacts';

type LookupSource = OpenFactsSource | 'upcitemdb' | 'serper' | 'google_cse';

export interface SearchResultInput {
  title: string;
  snippet: string;
  url: string;
  priceText?: string;
}

const EMPTY_RESULT = (barcode: string): BarcodeLookupResult => ({
  found: false,
  barcode,
  name: '',
  brand: '',
  quantity: '',
  category: 'Khác',
  base_unit: 'Cái',
  source: 'none',
});

function toStr(val: unknown): string {
  return typeof val === 'string' ? val.trim() : '';
}

function toTagList(val: unknown): string[] {
  if (!Array.isArray(val)) return [];
  return val.map((v) => String(v).toLowerCase());
}

function inferCategory(
  name: string,
  categoriesTags: string[],
  source: LookupSource
): string {
  if (source === 'openbeautyfacts') return 'Hóa mỹ phẩm';
  const hay = `${name.toLowerCase()} ${categoriesTags.join(' ')}`;

  if (/(\bnoodle|\binstant|\bramen|mi tom|\bmì\b|\bphở\b|\bbún\b|hủ tiếu|cháo gói)/.test(hay)) {
    return 'Mì gói';
  }
  if (/(\bdairy|\bmilk|\byogurt|\bsữa\b|sua tuoi|\byomost|\bmilo|\boat\b)/.test(hay)) {
    return 'Sữa & Chế phẩm';
  }
  if (/(\bbeverage|\bdrink|\bsoda|\bcola|\btea\b|\bcoffee|\bwater|\bbeer|\bjuice|\bnước\b|\bbia\b|cà phê|\btrà\b)/.test(hay)) {
    return 'Đồ uống';
  }
  if (/(\bsoap|\bshampoo|\bdetergent|\bcleanser|\btoothpaste|\bcosmetic|\btissue|\btoilet|\bpaper|\bdiaper|rửa chén|\bgiặt\b|xà phòng|dầu gội|kem đánh răng|giấy vệ sinh|\btã\b|\bbỉm\b)/.test(hay)) {
    return 'Hóa mỹ phẩm';
  }
  if (/(\bsauce|\boil\b|\bseasoning|\bcondiment|\bvinegar|\bsugar|\bsalt\b|nước mắm|dầu ăn|gia vị|bột ngọt|nước tương|tương ớt)/.test(hay)) {
    return 'Gia vị & Dầu ăn';
  }
  if (/(\brice\b|\begg|\bgạo\b|\btrứng\b|\bfresh|\bproduce)/.test(hay)) {
    return 'Gạo & Thực phẩm tươi';
  }
  if (/(\bsnack|\bbiscuit|\bcookie|\bcandy|\bchocolate|\bcracker|\bchip|\bbánh\b|\bkẹo\b)/.test(hay)) {
    return 'Bánh kẹo';
  }
  return 'Khác';
}

function inferBaseUnit(
  name: string,
  quantity: string,
  packagingTags: string[],
  category: string
): string {
  const hay = `${name.toLowerCase()} ${quantity.toLowerCase()} ${packagingTags.join(' ')}`;
  if (category === 'Mì gói') return 'Gói';
  if (/(can|lon|320\s*ml|330\s*ml)/.test(hay)) return 'Lon';
  if (/(bottle|chai|pet|lít|\bl\b|\bml\b)/.test(hay) && !/(hộp|box|carton)/.test(hay)) {
    return 'Chai';
  }
  if (/(box|carton|tetra|hộp)/.test(hay)) return 'Hộp';
  if (/(bag|pouch|sachet|pack|gói|bịch)/.test(hay)) return 'Gói';
  if (/(\bkg\b|gạo)/.test(hay)) return 'Kg';
  if (category === 'Sữa & Chế phẩm') return 'Hộp';
  if (category === 'Đồ uống') return 'Chai';
  if (category === 'Bánh kẹo') return 'Gói';
  return 'Cái';
}

function buildDisplayName(rawName: string, brand: string, quantity: string): string {
  let name = rawName || brand;
  if (brand && !name.toLowerCase().includes(brand.toLowerCase())) {
    name = `${brand} ${name}`.trim();
  }
  if (quantity && !name.toLowerCase().includes(quantity.toLowerCase())) {
    name = `${name} ${quantity}`.trim();
  }
  return name;
}

export function extractVndPrice(text: string): number | undefined {
  if (!text) return undefined;
  const regex = /(\d{1,3}(?:[.,]\d{3})+|\d{4,8})\s*(?:₫|vnđ|vnd|đ)(?![0-9\p{L}])/giu;
  let match: RegExpExecArray | null;
  while ((match = regex.exec(text)) !== null) {
    const digits = match[1].replace(/[.,]/g, '');
    const amount = Number(digits);
    if (Number.isFinite(amount) && amount >= 500 && amount <= 50_000_000) {
      return Math.round(amount);
    }
  }
  return undefined;
}

export function cleanSearchTitle(title: string, barcode: string): string {
  let cleaned = (title || '').trim();
  if (!cleaned) return '';

  if (barcode) {
    const escaped = barcode.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    cleaned = cleaned.replace(new RegExp(escaped, 'g'), ' ');
  }

  // Strip common Vietnamese e-commerce / supermarket site suffixes
  cleaned = cleaned.replace(
    /\s*[-|–—]\s*(Bách\s*Hóa\s*Xanh|WinMart|Co\.?op\s*Online|Co\.opmart|Shopee(\s*Việt\s*Nam)?|Lazada|Tiki|iCheck|Lotte\s*Mart|MM\s*Mega\s*Market|Big\s*C|GO!|Con\s*Cưng|Long\s*Châu|Pharmacity|KidsPlaza).*$/i,
    ''
  );
  // Strip trailing generic pipe/dash site name if short
  cleaned = cleaned.replace(/\s+\|\s+[^|]{2,30}$/, '');
  // Strip leading generic labels like "Mã vạch", "Giá bán", "Mua"
  cleaned = cleaned
    .replace(/^(mã\s*vạch|barcode|thông\s*tin\s*sản\s*phẩm|mua\s*ngay|giá\s*tốt)\s*[:\-–]?\s*/i, '')
    .replace(/\s{2,}/g, ' ')
    .replace(/^[\s\-–|:,]+|[\s\-–|:,]+$/g, '')
    .trim();

  return cleaned;
}

export function mapGoogleSearchResults(
  barcode: string,
  items: SearchResultInput[],
  source: 'serper' | 'google_cse'
): BarcodeLookupResult {
  const candidates: BarcodeCandidate[] = [];

  for (const item of items) {
    const cleanedTitle = cleanSearchTitle(item.title, barcode);
    if (!cleanedTitle || cleanedTitle.length < 3) continue;
    if (/^(tra\s*cứu\s*mã\s*vạch|barcode\s*lookup|search\s*results)/i.test(cleanedTitle)) {
      continue;
    }

    const price =
      extractVndPrice(item.priceText || '') ??
      extractVndPrice(item.title) ??
      extractVndPrice(item.snippet);

    candidates.push({
      title: cleanedTitle,
      snippet: (item.snippet || '').trim(),
      url: item.url || '',
      price,
    });

    if (candidates.length >= 3) break;
  }

  if (candidates.length === 0) {
    return EMPTY_RESULT(barcode);
  }

  const best = candidates[0];
  const suggested_price = candidates.find((c) => typeof c.price === 'number')?.price;
  const combinedForInference = `${best.title} ${best.snippet}`;
  const category = inferCategory(combinedForInference, [], source);
  const base_unit = inferBaseUnit(best.title, '', [], category);

  return {
    found: true,
    barcode,
    name: best.title,
    brand: '',
    quantity: '',
    category,
    base_unit,
    suggested_price,
    candidates,
    source,
  };
}

export function mapExternalProduct(
  barcode: string,
  raw: Record<string, unknown>,
  source: OpenFactsSource
): BarcodeLookupResult {
  const rawName = toStr(raw.product_name_vi) || toStr(raw.product_name);
  const brand = toStr(raw.brands).split(',')[0]?.trim() || '';
  const quantity = toStr(raw.quantity);
  const categoriesTags = toTagList(raw.categories_tags);
  const packagingTags = toTagList(raw.packaging_tags);

  if (!rawName && !brand) {
    return EMPTY_RESULT(barcode);
  }

  const name = buildDisplayName(rawName, brand, quantity);
  const category = inferCategory(name, categoriesTags, source);
  const base_unit = inferBaseUnit(name, quantity, packagingTags, category);

  return {
    found: true,
    barcode,
    name,
    brand,
    quantity,
    category,
    base_unit,
    source,
  };
}

export function mapUpcItemDbProduct(
  barcode: string,
  item: Record<string, unknown>
): BarcodeLookupResult {
  const rawTitle = toStr(item.title);
  const brand = toStr(item.brand);
  const quantity = toStr(item.size);
  const rawCategory = toStr(item.category);

  if (!rawTitle && !brand) {
    return EMPTY_RESULT(barcode);
  }

  const name = buildDisplayName(rawTitle, brand, quantity);
  const categoriesTags = rawCategory ? [rawCategory.toLowerCase()] : [];
  const category = inferCategory(name, categoriesTags, 'upcitemdb');
  const base_unit = inferBaseUnit(name, quantity, [], category);

  return {
    found: true,
    barcode,
    name,
    brand,
    quantity,
    category,
    base_unit,
    source: 'upcitemdb',
  };
}

async function fetchFromSerper(
  barcode: string,
  apiKey: string
): Promise<BarcodeLookupResult | null> {
  if (!apiKey.trim()) return null;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 6000);
  try {
    const res = await fetch('https://google.serper.dev/search', {
      method: 'POST',
      headers: {
        'X-API-KEY': apiKey.trim(),
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        q: barcode,
        gl: 'vn',
        hl: 'vi',
        num: 5,
      }),
      signal: controller.signal,
    });
    if (!res.ok) return null;
    const data = (await res.json()) as {
      organic?: Array<{
        title?: string;
        snippet?: string;
        link?: string;
        price?: string | number;
      }>;
    };
    const items: SearchResultInput[] = (data.organic || []).map((o) => ({
      title: o.title || '',
      snippet: o.snippet || '',
      url: o.link || '',
      priceText: o.price !== undefined ? String(o.price) : undefined,
    }));
    const mapped = mapGoogleSearchResults(barcode, items, 'serper');
    return mapped.found ? mapped : null;
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

async function fetchFromGoogleCse(
  barcode: string,
  apiKey: string,
  cx: string
): Promise<BarcodeLookupResult | null> {
  if (!apiKey.trim() || !cx.trim()) return null;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 6000);
  try {
    const params = new URLSearchParams({
      key: apiKey.trim(),
      cx: cx.trim(),
      q: barcode,
      gl: 'vn',
      hl: 'vi',
      num: '5',
    });
    const res = await fetch(
      `https://www.googleapis.com/customsearch/v1?${params.toString()}`,
      { signal: controller.signal }
    );
    if (!res.ok) return null;
    const data = (await res.json()) as {
      items?: Array<{
        title?: string;
        snippet?: string;
        link?: string;
      }>;
    };
    const items: SearchResultInput[] = (data.items || []).map((o) => ({
      title: o.title || '',
      snippet: o.snippet || '',
      url: o.link || '',
    }));
    const mapped = mapGoogleSearchResults(barcode, items, 'google_cse');
    return mapped.found ? mapped : null;
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

async function fetchFromHost(
  host: string,
  barcode: string,
  source: OpenFactsSource
): Promise<BarcodeLookupResult | null> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 4500);
  try {
    const url = `${host}/api/v2/product/${encodeURIComponent(barcode)}.json?fields=product_name,product_name_vi,brands,quantity,categories_tags,packaging_tags`;
    const res = await fetch(url, {
      headers: { 'User-Agent': 'TapHoaPOS/1.0' },
      signal: controller.signal,
    });
    if (!res.ok) return null;
    const data = (await res.json()) as {
      status?: number;
      product?: Record<string, unknown>;
    };
    if (data?.status !== 1 || !data.product) return null;
    const mapped = mapExternalProduct(barcode, data.product, source);
    return mapped.found ? mapped : null;
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

async function fetchFromUpcItemDb(barcode: string): Promise<BarcodeLookupResult | null> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 4500);
  try {
    const url = `https://api.upcitemdb.com/prod/trial/lookup?upc=${encodeURIComponent(barcode)}`;
    const res = await fetch(url, {
      headers: { 'User-Agent': 'TapHoaPOS/1.0' },
      signal: controller.signal,
    });
    if (!res.ok) return null;
    const data = (await res.json()) as {
      code?: string;
      items?: Array<Record<string, unknown>>;
    };
    const first = Array.isArray(data?.items) ? data.items[0] : undefined;
    if (!first) return null;
    const mapped = mapUpcItemDbProduct(barcode, first);
    return mapped.found ? mapped : null;
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

const OPEN_FACTS_PROVIDERS: Array<{ host: string; source: OpenFactsSource }> = [
  { host: 'https://world.openfoodfacts.org', source: 'openfoodfacts' },
  { host: 'https://world.openbeautyfacts.org', source: 'openbeautyfacts' },
  { host: 'https://world.openproductsfacts.org', source: 'openproductsfacts' },
  { host: 'https://world.openpetfoodfacts.org', source: 'openpetfoodfacts' },
];

export async function lookupBarcode(
  barcode: string,
  settings?: Partial<StoreSettings>
): Promise<BarcodeLookupResult> {
  const clean = (barcode || '').trim();
  if (!clean) return EMPTY_RESULT('');

  const provider = settings?.search_provider || 'auto';
  const serperKey = settings?.serper_api_key || '';
  const googleKey = settings?.google_cse_api_key || '';
  const googleCx = settings?.google_cse_cx || '';

  if (provider === 'serper' || (provider === 'auto' && serperKey)) {
    const serperHit = await fetchFromSerper(clean, serperKey);
    if (serperHit) return serperHit;
  }

  if (provider === 'google_cse' || (provider === 'auto' && googleKey && googleCx)) {
    const cseHit = await fetchFromGoogleCse(clean, googleKey, googleCx);
    if (cseHit) return cseHit;
  }

  for (const openProvider of OPEN_FACTS_PROVIDERS) {
    const hit = await fetchFromHost(openProvider.host, clean, openProvider.source);
    if (hit) return hit;
  }

  const upcHit = await fetchFromUpcItemDb(clean);
  if (upcHit) return upcHit;

  return EMPTY_RESULT(clean);
}
