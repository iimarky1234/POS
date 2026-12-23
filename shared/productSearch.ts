import { normalizeVi } from './format.ts';
import type { ProductWithDetails } from './types.ts';

export interface ProductSearchFields {
  normName: string;
  nameTokens: string[];
  normCategory: string;
  categoryTokens: string[];
  normSku: string;
  barcodeLower: string;
  unitBarcodesLower: string[];
}

export interface PreparedProductQuery {
  rawLower: string;
  normQuery: string;
  tokens: string[];
}

const SEPARATORS_RE = /[-_/\\()[\]{},;:*+×'"]+/g;
const NON_DECIMAL_DOT_RE = /(?<!\d)\.|\.(?!\d)/g;
const LETTER_DIGIT_BOUNDARY_RE = /(?<=[a-z])(?=\d)|(?<=\d)(?=[a-z])/;
const PURE_NUMBER_RE = /^\d+(?:\.\d+)?$/;
const PURE_ALPHA_RE = /^[a-z]+$/;

function normalizeAndSplitChunks(input: string): string[] {
  const norm = normalizeVi(input);
  if (!norm) return [];
  const cleaned = norm
    .replace(/[øφ]/g, ' phi ')
    .replace(SEPARATORS_RE, ' ')
    .replace(NON_DECIMAL_DOT_RE, ' ')
    .trim();
  if (!cleaned) return [];
  return cleaned.split(/\s+/).filter(Boolean);
}

function dedupeTokens(tokens: string[]): string[] {
  const seen = new Set<string>();
  const result: string[] = [];
  for (const tok of tokens) {
    if (tok && !seen.has(tok)) {
      seen.add(tok);
      result.push(tok);
    }
  }
  return result;
}

export function tokenizeSearchText(input: string): string[] {
  const chunks = normalizeAndSplitChunks(input);
  if (chunks.length === 0) return [];
  const tokens: string[] = [];
  for (const chunk of chunks) {
    tokens.push(chunk);
    const parts = chunk.split(LETTER_DIGIT_BOUNDARY_RE);
    if (parts.length > 1) {
      for (const part of parts) {
        if (part) tokens.push(part);
      }
    }
  }
  return dedupeTokens(tokens);
}

export function buildProductSearchFields(
  product: Pick<ProductWithDetails, 'name' | 'category' | 'sku' | 'barcode' | 'units'>
): ProductSearchFields {
  return {
    normName: normalizeVi(product.name),
    nameTokens: tokenizeSearchText(product.name),
    normCategory: normalizeVi(product.category),
    categoryTokens: tokenizeSearchText(product.category),
    normSku: normalizeVi(product.sku),
    barcodeLower: (product.barcode || '').trim().toLowerCase(),
    unitBarcodesLower: (product.units || [])
      .map((u) => (u.barcode || '').trim().toLowerCase())
      .filter(Boolean),
  };
}

export function prepareProductSearchQuery(rawQuery: string): PreparedProductQuery {
  const rawLower = rawQuery.trim().toLowerCase();
  const normQuery = normalizeVi(rawQuery);
  const chunks = normalizeAndSplitChunks(rawQuery);
  const tokens: string[] = [];
  for (const chunk of chunks) {
    const parts = chunk.split(LETTER_DIGIT_BOUNDARY_RE);
    for (const part of parts) {
      if (part) tokens.push(part);
    }
  }
  return {
    rawLower,
    normQuery,
    tokens: dedupeTokens(tokens),
  };
}

function damerauLevenshteinMax1(a: string, b: string): number {
  if (a === b) return 0;
  const lenA = a.length;
  const lenB = b.length;
  if (Math.abs(lenA - lenB) > 1) return 2;

  if (lenA === lenB) {
    let diff1 = -1;
    let diff2 = -1;
    for (let i = 0; i < lenA; i++) {
      if (a[i] !== b[i]) {
        if (diff1 === -1) diff1 = i;
        else if (diff2 === -1) diff2 = i;
        else return 2;
      }
    }
    if (diff2 === -1) return 1;
    if (diff2 === diff1 + 1 && a[diff1] === b[diff2] && a[diff2] === b[diff1]) {
      return 1;
    }
    return 2;
  }

  const shorter = lenA < lenB ? a : b;
  const longer = lenA < lenB ? b : a;
  let i = 0;
  let j = 0;
  let skipped = false;
  while (i < shorter.length && j < longer.length) {
    if (shorter[i] === longer[j]) {
      i++;
      j++;
    } else if (!skipped) {
      skipped = true;
      j++;
    } else {
      return 2;
    }
  }
  return 1;
}

export function scoreProductSearch(
  fields: ProductSearchFields,
  query: PreparedProductQuery
): number {
  if (!query.normQuery) return 1;

  const { rawLower, normQuery, tokens } = query;

  // Barcode / SKU fast path
  if (
    rawLower &&
    ((fields.barcodeLower && rawLower === fields.barcodeLower) ||
      fields.unitBarcodesLower.includes(rawLower))
  ) {
    return 1000;
  }
  if (fields.normSku && normQuery === fields.normSku) {
    return 950;
  }
  if (
    rawLower &&
    ((fields.barcodeLower && fields.barcodeLower.includes(rawLower)) ||
      fields.unitBarcodesLower.some((b) => b.includes(rawLower)))
  ) {
    return 800;
  }
  if (fields.normSku && fields.normSku.includes(normQuery)) {
    return 750;
  }

  if (tokens.length === 0) return 0;

  let score = 0;
  const matchedNameIndices: number[] = [];

  for (const qt of tokens) {
    if (PURE_NUMBER_RE.test(qt)) {
      const exactIdx = fields.nameTokens.indexOf(qt);
      if (exactIdx !== -1) {
        score += 120;
        matchedNameIndices.push(exactIdx);
        continue;
      }
      if (
        fields.categoryTokens.includes(qt) ||
        (fields.normSku && fields.normSku.includes(qt))
      ) {
        score += 60;
        continue;
      }
      return 0;
    }

    // Non-numeric token
    const exactIdx = fields.nameTokens.indexOf(qt);
    if (exactIdx !== -1) {
      score += 120;
      matchedNameIndices.push(exactIdx);
      continue;
    }

    const prefixIdx = fields.nameTokens.findIndex((tok) => tok.startsWith(qt));
    if (prefixIdx !== -1) {
      score += 90;
      matchedNameIndices.push(prefixIdx);
      continue;
    }

    if (qt.length >= 3) {
      const subIdx = fields.nameTokens.findIndex((tok) => tok.includes(qt));
      if (subIdx !== -1) {
        score += 60;
        matchedNameIndices.push(subIdx);
        continue;
      }
    }

    if (
      fields.categoryTokens.some((tok) => tok === qt || tok.startsWith(qt)) ||
      (fields.normSku && (fields.normSku === qt || fields.normSku.startsWith(qt)))
    ) {
      score += 50;
      continue;
    }

    if (qt.length >= 4 && PURE_ALPHA_RE.test(qt)) {
      const fuzzyIdx = fields.nameTokens.findIndex(
        (cand) =>
          cand.length >= 4 &&
          PURE_ALPHA_RE.test(cand) &&
          Math.abs(cand.length - qt.length) <= 1 &&
          damerauLevenshteinMax1(qt, cand) <= 1
      );
      if (fuzzyIdx !== -1) {
        score += 45;
        matchedNameIndices.push(fuzzyIdx);
        continue;
      }
    }

    // Diameter symbol equivalence: "49mm" matches "Ø49" / "φ49" (tokenized as "phi 49")
    if (qt === 'mm') {
      const hasMatchingPhiDiameter = fields.nameTokens.some(
        (tok, idx) =>
          tok === 'phi' &&
          idx + 1 < fields.nameTokens.length &&
          PURE_NUMBER_RE.test(fields.nameTokens[idx + 1]) &&
          tokens.includes(fields.nameTokens[idx + 1])
      );
      if (hasMatchingPhiDiameter) {
        score += 60;
        continue;
      }
    }

    return 0;
  }

  // Ranking bonuses when all tokens match
  if (fields.normName.includes(normQuery)) {
    score += 200;
    if (fields.normName.startsWith(normQuery)) {
      score += 60;
    }
  }

  if (matchedNameIndices.length >= 2) {
    let strictlyIncreasing = true;
    for (let i = 1; i < matchedNameIndices.length; i++) {
      if (matchedNameIndices[i] <= matchedNameIndices[i - 1]) {
        strictlyIncreasing = false;
        break;
      }
    }
    if (strictlyIncreasing) {
      score += 30;
    }
  }

  score += Math.max(0, 20 - fields.nameTokens.length);
  return score;
}

export function matchesProductSearch(
  fields: ProductSearchFields,
  query: PreparedProductQuery
): boolean {
  return scoreProductSearch(fields, query) > 0;
}

export function filterAndSortByProductSearch<T>(
  items: T[],
  getFields: (item: T) => ProductSearchFields,
  rawQuery: string
): T[] {
  if (!rawQuery.trim()) return items;
  const query = prepareProductSearchQuery(rawQuery);
  const scored: { item: T; score: number; index: number }[] = [];
  for (let i = 0; i < items.length; i++) {
    const item = items[i];
    const score = scoreProductSearch(getFields(item), query);
    if (score > 0) {
      scored.push({ item, score, index: i });
    }
  }
  scored.sort((a, b) => (b.score !== a.score ? b.score - a.score : a.index - b.index));
  return scored.map((entry) => entry.item);
}
