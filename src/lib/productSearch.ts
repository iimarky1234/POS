import { useEffect, useState } from 'react';
import { daysUntilExpiry, getTodayVN, normalizeVi } from '../../shared/format.ts';
import type { ProductWithDetails } from '../../shared/types.ts';

export interface IndexedProduct {
  product: ProductWithDetails;
  normName: string;
  normSku: string;
  barcodeLower: string;
  unitBarcodesLower: string[];
  expDays: number | null;
}

export function buildProductSearchIndex(
  products: ProductWithDetails[]
): IndexedProduct[] {
  const todayVN = getTodayVN();
  return products.map((product) => ({
    product,
    normName: normalizeVi(product.name),
    normSku: normalizeVi(product.sku),
    barcodeLower: (product.barcode || '').toLowerCase(),
    unitBarcodesLower: product.units
      .map((u) => (u.barcode || '').toLowerCase())
      .filter(Boolean),
    expDays: daysUntilExpiry(product.nearest_expiry_date, todayVN),
  }));
}

export function matchesIndexedProduct(
  entry: IndexedProduct,
  normQuery: string,
  rawQueryTrimmed: string
): boolean {
  if (!normQuery) return true;
  const rawLower = rawQueryTrimmed.toLowerCase();
  return (
    entry.normName.includes(normQuery) ||
    entry.normSku.includes(normQuery) ||
    entry.barcodeLower.includes(rawLower) ||
    entry.unitBarcodesLower.some((b) => b.includes(rawLower))
  );
}

export function useMediaQuery(query: string): boolean {
  const getMatch = (q: string): boolean => {
    if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') {
      return true;
    }
    return window.matchMedia(q).matches;
  };

  const [matches, setMatches] = useState<boolean>(() => getMatch(query));

  useEffect(() => {
    if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') {
      return;
    }
    const mql = window.matchMedia(query);
    setMatches(mql.matches);
    const handler = (event: MediaQueryListEvent) => setMatches(event.matches);
    if (typeof mql.addEventListener === 'function') {
      mql.addEventListener('change', handler);
      return () => mql.removeEventListener('change', handler);
    }
    mql.addListener(handler);
    return () => mql.removeListener(handler);
  }, [query]);

  return matches;
}
