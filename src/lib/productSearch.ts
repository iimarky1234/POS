import { useEffect, useState } from 'react';
import { daysUntilExpiry, getTodayVN } from '../../shared/format.ts';
import {
  buildProductSearchFields,
  filterAndSortByProductSearch,
  matchesProductSearch,
  prepareProductSearchQuery,
  type ProductSearchFields,
} from '../../shared/productSearch.ts';
import type { ProductWithDetails } from '../../shared/types.ts';

export interface IndexedProduct {
  product: ProductWithDetails;
  searchFields: ProductSearchFields;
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
  return products.map((product) => {
    const searchFields = buildProductSearchFields(product);
    return {
      product,
      searchFields,
      normName: searchFields.normName,
      normSku: searchFields.normSku,
      barcodeLower: searchFields.barcodeLower,
      unitBarcodesLower: searchFields.unitBarcodesLower,
      expDays: daysUntilExpiry(product.nearest_expiry_date, todayVN),
    };
  });
}

export function matchesIndexedProduct(
  entry: IndexedProduct,
  normQuery: string,
  rawQueryTrimmed: string
): boolean {
  return matchesProductSearch(
    entry.searchFields,
    prepareProductSearchQuery(rawQueryTrimmed || normQuery)
  );
}

export function filterAndSortIndexedProducts(
  entries: IndexedProduct[],
  rawQuery: string
): IndexedProduct[] {
  return filterAndSortByProductSearch(
    entries,
    (entry) => entry.searchFields,
    rawQuery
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
