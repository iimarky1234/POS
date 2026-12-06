import type { BarcodeLookupResult } from '../shared/types.ts';

type OpenFactsSource =
  | 'openfoodfacts'
  | 'openbeautyfacts'
  | 'openproductsfacts'
  | 'openpetfoodfacts';

type LookupSource = OpenFactsSource | 'upcitemdb';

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

export async function lookupBarcode(barcode: string): Promise<BarcodeLookupResult> {
  const clean = (barcode || '').trim();
  if (!clean) return EMPTY_RESULT('');

  for (const provider of OPEN_FACTS_PROVIDERS) {
    const hit = await fetchFromHost(provider.host, clean, provider.source);
    if (hit) return hit;
  }

  const upcHit = await fetchFromUpcItemDb(clean);
  if (upcHit) return upcHit;

  return EMPTY_RESULT(clean);
}
