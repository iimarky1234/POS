import { DEFAULT_PRODUCT_CATEGORIES } from '../shared/bulkProducts.ts';
import type {
  AiProvider,
  BarcodeCandidate,
  BarcodeLookupResult,
  StoreSettings,
} from '../shared/types.ts';

export const DEFAULT_GEMINI_MODEL = 'gemini-4-hydrogen';
export const DEFAULT_OPENAI_MODEL = 'gpt-4o-mini';
export const DEFAULT_OPENAI_BASE_URL = 'https://api.openai.com/v1';

type OpenFactsSource =
  | 'openfoodfacts'
  | 'openbeautyfacts'
  | 'openproductsfacts'
  | 'openpetfoodfacts';

type LookupSource =
  | OpenFactsSource
  | 'upcitemdb'
  | 'serper'
  | 'google_cse'
  | 'ai_gemini'
  | 'ai_openai';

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

function extractFirstJsonObject(raw: string): Record<string, unknown> | null {
  const stripped = (raw || '')
    .replace(/```(?:json)?\s*/gi, '')
    .replace(/```/g, '')
    .trim();
  if (!stripped) return null;

  const start = stripped.indexOf('{');
  const end = stripped.lastIndexOf('}');
  if (start === -1 || end <= start) return null;

  try {
    const parsed = JSON.parse(stripped.slice(start, end + 1));
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed)
      ? (parsed as Record<string, unknown>)
      : null;
  } catch {
    return null;
  }
}

export function extractGeminiInteractionText(data: unknown): string {
  if (!data || typeof data !== 'object') return '';
  const record = data as Record<string, unknown>;
  const steps = Array.isArray(record.steps) ? record.steps : [];

  const textChunks: string[] = [];
  for (let i = steps.length - 1; i >= 0; i--) {
    const step = steps[i] as Record<string, unknown> | undefined;
    if (!step || step.type !== 'model_output') {
      if (textChunks.length > 0) break;
      continue;
    }
    const content = Array.isArray(step.content) ? step.content : [];
    const stepText = content
      .map((part) => {
        const p = part as Record<string, unknown> | undefined;
        return p && p.type === 'text' && typeof p.text === 'string' ? p.text : '';
      })
      .filter(Boolean)
      .join('\n');
    if (stepText) {
      textChunks.unshift(stepText);
    }
  }

  if (textChunks.length > 0) {
    return textChunks.join('\n').trim();
  }
  return typeof record.output_text === 'string' ? record.output_text.trim() : '';
}

function normalizeAiCategory(rawCategory: string, name: string, source: LookupSource): string {
  const clean = rawCategory.trim().toLowerCase();
  if (clean) {
    const exact = DEFAULT_PRODUCT_CATEGORIES.find((c) => c.toLowerCase() === clean);
    if (exact) return exact;
  }
  return inferCategory(`${name} ${rawCategory}`, [], source);
}

function parseAiPrice(rawPrice: unknown): number | undefined {
  if (typeof rawPrice === 'number' && Number.isFinite(rawPrice)) {
    const rounded = Math.round(rawPrice);
    return rounded >= 500 && rounded <= 50_000_000 ? rounded : undefined;
  }
  if (typeof rawPrice === 'string') {
    const clean = rawPrice.trim();
    if (!clean) return undefined;
    const withCurrency = extractVndPrice(clean);
    if (withCurrency !== undefined) return withCurrency;
    const digits = clean.replace(/[^\d]/g, '');
    if (digits) {
      const n = Number(digits);
      if (Number.isFinite(n) && n >= 500 && n <= 50_000_000) return Math.round(n);
    }
  }
  return undefined;
}

export function parseAiBarcodeJson(
  barcode: string,
  rawText: string,
  source: 'ai_gemini' | 'ai_openai'
): BarcodeLookupResult {
  const parsed = extractFirstJsonObject(rawText);
  if (!parsed || parsed.found === false) {
    return EMPTY_RESULT(barcode);
  }

  const rawName = toStr(parsed.name);
  const cleanedName = cleanSearchTitle(rawName, barcode) || rawName;
  if (!cleanedName) {
    return EMPTY_RESULT(barcode);
  }

  const brand = toStr(parsed.brand);
  const quantity = toStr(parsed.quantity);
  const category = normalizeAiCategory(toStr(parsed.category), cleanedName, source);
  const base_unit = toStr(parsed.base_unit) || inferBaseUnit(cleanedName, quantity, [], category);
  const suggested_price = parseAiPrice(parsed.suggested_price);

  return {
    found: true,
    barcode,
    name: cleanedName,
    brand,
    quantity,
    category,
    base_unit,
    suggested_price,
    source,
  };
}

const AI_SYSTEM_INSTRUCTION =
  'Bạn là trợ lý tra cứu sản phẩm tạp hóa Việt Nam. Trả lời duy nhất 1 đối tượng JSON hợp lệ, không viết thêm giải thích hay markdown.';

function buildBarcodeLookupPrompt(barcode: string): string {
  return [
    `Hãy tìm thông tin sản phẩm bán lẻ cho mã vạch: ${barcode}`,
    `Ưu tiên tên sản phẩm tiếng Việt đầy đủ (kèm dung tích/khối lượng nếu có) và giá bán lẻ tham khảo (VND) tại Việt Nam.`,
    `Chỉ trả về duy nhất JSON theo cấu trúc:`,
    `{"found": true/false, "name": "Tên sản phẩm tiếng Việt", "brand": "Thương hiệu", "quantity": "VD: 75g hoặc 330ml", "category": "1 trong các mục: ${DEFAULT_PRODUCT_CATEGORIES.join(', ')}", "base_unit": "VD: Gói, Lon, Chai, Hộp, Cái, Kg", "suggested_price": 4500}`,
    `Nếu không chắc chắn hoặc không tìm thấy sản phẩm cho mã vạch này, trả về {"found": false, "name": "", "brand": "", "quantity": "", "category": "Khác", "base_unit": "Cái", "suggested_price": null}.`,
  ].join('\n');
}

async function fetchFromGeminiAi(
  barcode: string,
  apiKey: string,
  model: string
): Promise<{ result: BarcodeLookupResult; error?: string }> {
  const cleanKey = apiKey.trim();
  if (!cleanKey) {
    return { result: EMPTY_RESULT(barcode), error: 'Chưa nhập Gemini API Key.' };
  }

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 15000);
  try {
    const res = await fetch('https://generativelanguage.googleapis.com/v1/interactions', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-goog-api-key': cleanKey,
      },
      body: JSON.stringify({
        model: model.trim() || DEFAULT_GEMINI_MODEL,
        store: false,
        tools: [{ type: 'google_search' }],
        system_instruction: AI_SYSTEM_INSTRUCTION,
        input: buildBarcodeLookupPrompt(barcode),
      }),
      signal: controller.signal,
    });

    const data = (await res.json().catch(() => ({}))) as Record<string, unknown>;
    if (!res.ok) {
      const apiErr = (data?.error as Record<string, unknown> | undefined)?.message;
      return {
        result: EMPTY_RESULT(barcode),
        error: typeof apiErr === 'string' && apiErr ? apiErr : `Gemini API lỗi HTTP ${res.status}`,
      };
    }

    const text = extractGeminiInteractionText(data);
    const parsed = parseAiBarcodeJson(barcode, text, 'ai_gemini');
    if (!parsed.found) {
      return {
        result: parsed,
        error: text ? 'AI không tìm thấy thông tin sản phẩm cho mã vạch này.' : 'AI không trả về nội dung.',
      };
    }
    return { result: parsed };
  } catch (err) {
    return {
      result: EMPTY_RESULT(barcode),
      error: err instanceof Error ? err.message : 'Lỗi kết nối Gemini API.',
    };
  } finally {
    clearTimeout(timer);
  }
}

async function fetchFromOpenAiCompatible(
  barcode: string,
  apiKey: string,
  model: string,
  baseUrl: string
): Promise<{ result: BarcodeLookupResult; error?: string }> {
  const cleanKey = apiKey.trim();
  if (!cleanKey) {
    return { result: EMPTY_RESULT(barcode), error: 'Chưa nhập AI API Key.' };
  }

  const trimmedBase = (baseUrl.trim() || DEFAULT_OPENAI_BASE_URL).replace(/\/+$/, '');
  const endpoint = trimmedBase.endsWith('/chat/completions')
    ? trimmedBase
    : `${trimmedBase}/chat/completions`;

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 15000);
  try {
    const res = await fetch(endpoint, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${cleanKey}`,
      },
      body: JSON.stringify({
        model: model.trim() || DEFAULT_OPENAI_MODEL,
        temperature: 0.1,
        messages: [
          { role: 'system', content: AI_SYSTEM_INSTRUCTION },
          { role: 'user', content: buildBarcodeLookupPrompt(barcode) },
        ],
      }),
      signal: controller.signal,
    });

    const data = (await res.json().catch(() => ({}))) as {
      error?: { message?: string };
      choices?: Array<{ message?: { content?: string } }>;
    };
    if (!res.ok) {
      const msg = data?.error?.message;
      return {
        result: EMPTY_RESULT(barcode),
        error: msg || `AI API lỗi HTTP ${res.status}`,
      };
    }

    const text = data?.choices?.[0]?.message?.content || '';
    const parsed = parseAiBarcodeJson(barcode, text, 'ai_openai');
    if (!parsed.found) {
      return {
        result: parsed,
        error: 'AI không tìm thấy thông tin sản phẩm cho mã vạch này.',
      };
    }
    return { result: parsed };
  } catch (err) {
    return {
      result: EMPTY_RESULT(barcode),
      error: err instanceof Error ? err.message : 'Lỗi kết nối AI API.',
    };
  } finally {
    clearTimeout(timer);
  }
}

export async function testAiBarcodeLookup(params: {
  barcode?: string;
  ai_provider?: AiProvider;
  ai_api_key?: string;
  ai_model?: string;
  ai_base_url?: string;
}): Promise<{ ok: boolean; result: BarcodeLookupResult; error?: string }> {
  const cleanBarcode = (params.barcode || '8934563138165').trim();
  const aiProvider: AiProvider =
    params.ai_provider === 'openai_compatible' ? 'openai_compatible' : 'gemini';
  const apiKey = params.ai_api_key || '';
  const model = params.ai_model || '';
  const baseUrl = params.ai_base_url || '';

  const outcome =
    aiProvider === 'openai_compatible'
      ? await fetchFromOpenAiCompatible(cleanBarcode, apiKey, model, baseUrl)
      : await fetchFromGeminiAi(cleanBarcode, apiKey, model);

  return {
    ok: outcome.result.found,
    result: outcome.result,
    error: outcome.error,
  };
}

export async function lookupBarcode(
  barcode: string,
  settings?: Partial<StoreSettings>
): Promise<BarcodeLookupResult> {
  const clean = (barcode || '').trim();
  if (!clean) return EMPTY_RESULT('');

  const provider = settings?.search_provider || 'auto';
  const aiProvider: AiProvider =
    settings?.ai_provider === 'openai_compatible' ? 'openai_compatible' : 'gemini';
  const aiKey = settings?.ai_api_key || '';
  const aiModel = settings?.ai_model || '';
  const aiBaseUrl = settings?.ai_base_url || '';
  const serperKey = settings?.serper_api_key || '';
  const googleKey = settings?.google_cse_api_key || '';
  const googleCx = settings?.google_cse_cx || '';

  if (provider === 'ai' || (provider === 'auto' && aiKey.trim())) {
    const aiOutcome =
      aiProvider === 'openai_compatible'
        ? await fetchFromOpenAiCompatible(clean, aiKey, aiModel, aiBaseUrl)
        : await fetchFromGeminiAi(clean, aiKey, aiModel);
    if (aiOutcome.result.found) return aiOutcome.result;
  }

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
