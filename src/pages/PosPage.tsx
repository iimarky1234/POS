import { useDeferredValue, useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import {
  AlertTriangle,
  Barcode,
  BookmarkPlus,
  Check,
  MapPin,
  Minus,
  PackagePlus,
  Pencil,
  Plus,
  RotateCcw,
  Scale,
  Search,
  ShoppingCart,
  Trash2,
  X,
} from 'lucide-react';
import { getBarcodeAutoSubmitDelayMs, isValidRetailBarcode } from '../../shared/barcode.ts';
import { normalizeCategoryList } from '../../shared/bulkProducts.ts';
import {
  formatQty,
  formatVND,
  isValidQtyDraft,
  normalizeVi,
  parsePositiveQtyDraft,
  roundQty,
  roundVND,
} from '../../shared/format.ts';
import type {
  CreateOrderInput,
  Customer,
  DiscountType,
  Order,
  ProductWithDetails,
  StoreSettings,
  UiScale,
  UpsertProductInput,
} from '../../shared/types.ts';
import { resolveAssetUrl } from '../api.ts';
import { CategoryFilterBar } from '../components/CategoryFilterBar.tsx';
import { CheckoutModal } from '../components/CheckoutModal.tsx';
import { ImageLightboxModal } from '../components/ImageLightboxModal.tsx';
import { QuickEntryPopover } from '../components/QuickEntryPopover.tsx';
import { VndInput } from '../components/VndInput.tsx';
import {
  buildProductSearchIndex,
  matchesIndexedProduct,
  useMediaQuery,
} from '../lib/productSearch.ts';
import type { ProductLocationInfo } from './StoreMapPage.tsx';

export interface CartItem {
  key: string;
  product_id: string;
  product_name: string;
  unit_name: string;
  conversion_rate: number;
  quantity: number;
  unit_price: number;
  original_unit_price?: number;
  custom_line_total?: number;
  unit_cost?: number;
  allow_decimal: boolean;
  is_temporary?: boolean;
}

function getCartItemLineTotal(item: CartItem): number {
  return item.custom_line_total !== undefined
    ? roundVND(item.custom_line_total)
    : roundVND(item.quantity * item.unit_price);
}

export interface HeldCart {
  id: string;
  label: string;
  items: CartItem[];
  discountType: DiscountType;
  discountValue: number;
}

interface PosPageProps {
  products: ProductWithDetails[];
  customers: Customer[];
  settings: StoreSettings;
  uiScale: UiScale;
  categories: string[];
  productLocations?: Record<string, ProductLocationInfo[]>;
  desktopSearchSlot?: HTMLDivElement | null;
  onFindOnMap?: (productId: string) => void;
  onCreateProduct: (
    input: UpsertProductInput
  ) => Promise<{ queued: boolean; product?: ProductWithDetails } | ProductWithDetails>;
  onCreateCustomer: (input: { name: string; phone?: string }) => Promise<Customer>;
  onCompleteOrder: (params: CreateOrderInput) => Promise<Order>;
  onToast: (msg: string) => void;
}

const CART_STORAGE_KEY = 'pos_held_carts_v1';
const INITIAL_VISIBLE_PRODUCTS = 48;
const LOAD_MORE_STEP = 48;

const INITIAL_CARTS: HeldCart[] = [
  { id: 'tab_1', label: 'Đơn 1', items: [], discountType: 'amount', discountValue: 0 },
];

function loadSavedCartState(): { carts: HeldCart[]; activeCartId: string } {
  try {
    const raw = localStorage.getItem(CART_STORAGE_KEY);
    if (!raw) return { carts: INITIAL_CARTS, activeCartId: 'tab_1' };
    const parsed = JSON.parse(raw) as {
      carts?: unknown;
      activeCartId?: unknown;
    };
    if (!Array.isArray(parsed.carts) || parsed.carts.length === 0) {
      return { carts: INITIAL_CARTS, activeCartId: 'tab_1' };
    }
    const validCarts: HeldCart[] = parsed.carts
      .filter((c): c is Record<string, unknown> => Boolean(c && typeof c === 'object'))
      .map((c, idx) => ({
        id: typeof c.id === 'string' && c.id ? c.id : `tab_${idx + 1}`,
        label: typeof c.label === 'string' && c.label ? c.label : `Đơn ${idx + 1}`,
        items: Array.isArray(c.items)
          ? c.items
              .filter(
                (item): item is CartItem =>
                  Boolean(item && typeof item === 'object' && typeof (item as CartItem).product_id === 'string')
              )
              .map((item) => {
                if (
                  typeof item.custom_line_total === 'number' &&
                  Number.isFinite(item.custom_line_total) &&
                  item.custom_line_total >= 0
                ) {
                  return { ...item, custom_line_total: roundVND(item.custom_line_total) };
                }
                if (item.custom_line_total !== undefined) {
                  const { custom_line_total: _, ...rest } = item;
                  return rest;
                }
                return item;
              })
          : [],
        discountType: c.discountType === 'percent' ? 'percent' : 'amount',
        discountValue:
          typeof c.discountValue === 'number' && Number.isFinite(c.discountValue)
            ? Math.max(0, c.discountValue)
            : 0,
      }));
    if (validCarts.length === 0) {
      return { carts: INITIAL_CARTS, activeCartId: 'tab_1' };
    }
    const savedActiveId = typeof parsed.activeCartId === 'string' ? parsed.activeCartId : '';
    const activeCartId = validCarts.some((c) => c.id === savedActiveId)
      ? savedActiveId
      : validCarts[0].id;
    return { carts: validCarts, activeCartId };
  } catch {
    return { carts: INITIAL_CARTS, activeCartId: 'tab_1' };
  }
}

export function PosPage({
  products,
  customers,
  settings,
  uiScale,
  categories: propCategories,
  productLocations,
  desktopSearchSlot,
  onFindOnMap,
  onCreateProduct,
  onCreateCustomer,
  onCompleteOrder,
  onToast,
}: PosPageProps) {
  const initialCartState = useMemo(() => loadSavedCartState(), []);
  const [search, setSearch] = useState('');
  const deferredSearch = useDeferredValue(search);
  const [categoryFilter, setCategoryFilter] = useState<string>('ALL');
  const [visibleCount, setVisibleCount] = useState(INITIAL_VISIBLE_PRODUCTS);
  const [carts, setCarts] = useState<HeldCart[]>(initialCartState.carts);
  const [activeCartId, setActiveCartId] = useState<string>(initialCartState.activeCartId);
  const [quickProduct, setQuickProduct] = useState<ProductWithDetails | null>(null);
  const [showCheckout, setShowCheckout] = useState(false);
  const [mobileCartOpen, setMobileCartOpen] = useState(false);
  const [lightbox, setLightbox] = useState<{
    url: string;
    title: string;
    subtitle?: string;
  } | null>(null);
  const [editingPriceKey, setEditingPriceKey] = useState<string | null>(null);
  const [editingPriceDraft, setEditingPriceDraft] = useState<number>(0);
  const [editingTotalKey, setEditingTotalKey] = useState<string | null>(null);
  const [editingTotalDraft, setEditingTotalDraft] = useState<number>(0);
  const [tempModalState, setTempModalState] = useState<{
    open: boolean;
    promotingItem: CartItem | null;
  }>({ open: false, promotingItem: null });

  const isDesktopGrid = useMediaQuery('(min-width: 1024px)');
  const searchInputRef = useRef<HTMLInputElement>(null);
  const autoScanTimerRef = useRef<number | null>(null);
  const gridContainerRef = useRef<HTMLDivElement>(null);
  const loadMoreRef = useRef<HTMLDivElement>(null);
  const cartListRef = useRef<HTMLDivElement>(null);
  const cartItemRefs = useRef<Record<string, HTMLDivElement | null>>({});
  const highlightSeqRef = useRef(0);
  const [lastAddedItem, setLastAddedItem] = useState<{ key: string; seq: number } | null>(null);
  const [highlightedKey, setHighlightedKey] = useState<string | null>(null);

  useEffect(() => {
    try {
      localStorage.setItem(
        CART_STORAGE_KEY,
        JSON.stringify({ carts, activeCartId })
      );
    } catch {
      // Ignore storage quota / privacy errors
    }
  }, [carts, activeCartId]);

  const activeCart = useMemo(
    () => carts.find((c) => c.id === activeCartId) || carts[0],
    [carts, activeCartId]
  );

  const activeCartItemsRef = useRef(activeCart.items);
  activeCartItemsRef.current = activeCart.items;

  const markItemAdded = (key: string) => {
    highlightSeqRef.current += 1;
    setLastAddedItem({ key, seq: highlightSeqRef.current });
    setHighlightedKey(key);
  };

  useEffect(() => {
    if (!lastAddedItem) return;
    const rafId = window.requestAnimationFrame(() => {
      const el = cartItemRefs.current[lastAddedItem.key];
      if (el) {
        el.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
      }
      const items = activeCartItemsRef.current;
      const lastItem = items[items.length - 1];
      if (lastItem && lastItem.key === lastAddedItem.key && cartListRef.current) {
        cartListRef.current.scrollTo({
          top: cartListRef.current.scrollHeight,
          behavior: 'smooth',
        });
      }
    });
    const timeoutId = window.setTimeout(() => {
      setHighlightedKey((prev) => (prev === lastAddedItem.key ? null : prev));
    }, 1200);
    return () => {
      window.cancelAnimationFrame(rafId);
      window.clearTimeout(timeoutId);
    };
  }, [lastAddedItem]);

  const updateActiveCart = (updater: (cart: HeldCart) => HeldCart) => {
    setCarts((prev) => prev.map((c) => (c.id === activeCart.id ? updater(c) : c)));
  };

  // Auto-focus barcode/search input on mount and F2 / F9 shortcuts
  useEffect(() => {
    searchInputRef.current?.focus();
    const handleKeyDown = (e: KeyboardEvent) => {
      if (tempModalState.open) return;
      if (e.key === 'F2') {
        e.preventDefault();
        searchInputRef.current?.focus();
        searchInputRef.current?.select();
      } else if (e.key === 'F9') {
        e.preventDefault();
        if (activeCart.items.length > 0 && !showCheckout) {
          setShowCheckout(true);
        }
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [activeCart.items.length, showCheckout, tempModalState.open]);

  const categoryOptionsWithCounts = useMemo(() => {
    const counts = new Map<string, number>();
    for (const p of products) {
      if (p.category) {
        counts.set(p.category, (counts.get(p.category) || 0) + 1);
      }
    }
    const allCats = normalizeCategoryList([
      ...propCategories,
      ...products.map((p) => p.category),
    ]);
    return allCats.map((name) => ({ name, count: counts.get(name) || 0 }));
  }, [propCategories, products]);

  const quickCount = useMemo(
    () => products.filter((p) => p.is_quick_access).length,
    [products]
  );

  useEffect(() => {
    if (
      categoryFilter !== 'ALL' &&
      categoryFilter !== 'QUICK' &&
      !categoryOptionsWithCounts.some((c) => c.name === categoryFilter)
    ) {
      setCategoryFilter('ALL');
    }
  }, [categoryFilter, categoryOptionsWithCounts]);

  const productIndex = useMemo(() => buildProductSearchIndex(products), [products]);

  const filteredEntries = useMemo(() => {
    const rawTrimmed = deferredSearch.trim();
    const normQuery = normalizeVi(rawTrimmed);
    return productIndex.filter((entry) => {
      const p = entry.product;
      if (categoryFilter === 'QUICK' && !p.is_quick_access) return false;
      if (
        categoryFilter !== 'ALL' &&
        categoryFilter !== 'QUICK' &&
        p.category !== categoryFilter
      ) {
        return false;
      }
      return matchesIndexedProduct(entry, normQuery, rawTrimmed);
    });
  }, [productIndex, deferredSearch, categoryFilter]);

  useEffect(() => {
    setVisibleCount(INITIAL_VISIBLE_PRODUCTS);
  }, [deferredSearch, categoryFilter]);

  const visibleEntries = useMemo(
    () => filteredEntries.slice(0, visibleCount),
    [filteredEntries, visibleCount]
  );

  const remainingProductsCount = Math.max(0, filteredEntries.length - visibleCount);

  useEffect(() => {
    if (remainingProductsCount <= 0) return;
    const sentinel = loadMoreRef.current;
    if (!sentinel || typeof IntersectionObserver === 'undefined') return;
    const observer = new IntersectionObserver(
      (entries) => {
        if (entries.some((entry) => entry.isIntersecting)) {
          setVisibleCount((prev) =>
            Math.min(prev + LOAD_MORE_STEP, filteredEntries.length)
          );
        }
      },
      {
        root: isDesktopGrid ? gridContainerRef.current : null,
        rootMargin: '300px',
      }
    );
    observer.observe(sentinel);
    return () => observer.disconnect();
  }, [remainingProductsCount, isDesktopGrid, filteredEntries.length]);

  const addToCart = (
    product: ProductWithDetails,
    unitName: string = product.base_unit,
    qtyToAdd: number = 1,
    customPrice?: number
  ) => {
    let conversionRate = 1;
    let defaultPrice = product.sell_price;
    if (unitName !== product.base_unit) {
      const matched = product.units.find((u) => u.unit_name === unitName);
      if (matched) {
        conversionRate = matched.conversion_rate;
        defaultPrice = matched.sell_price;
      }
    }
    const finalPrice = roundVND(customPrice ?? defaultPrice);
    const existing = activeCart.items.find(
      (i) =>
        i.product_id === product.id &&
        i.unit_name === unitName &&
        i.unit_price === finalPrice &&
        i.custom_line_total === undefined
    );
    const targetKey =
      existing?.key ??
      `${product.id}__${unitName}__${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;

    updateActiveCart((cart) => {
      const existingInCart = cart.items.find(
        (i) =>
          i.product_id === product.id &&
          i.unit_name === unitName &&
          i.unit_price === finalPrice &&
          i.custom_line_total === undefined
      );
      if (existingInCart) {
        return {
          ...cart,
          items: cart.items.map((i) =>
            i.key === existingInCart.key
              ? { ...i, quantity: roundQty(i.quantity + qtyToAdd) }
              : i
          ),
        };
      }
      return {
        ...cart,
        items: [
          ...cart.items,
          {
            key: targetKey,
            product_id: product.id,
            product_name: product.name,
            unit_name: unitName,
            conversion_rate: conversionRate,
            quantity: roundQty(qtyToAdd),
            unit_price: finalPrice,
            original_unit_price: defaultPrice,
            allow_decimal: product.allow_decimal,
          },
        ],
      };
    });
    markItemAdded(targetKey);
  };

  const tryAddExactBarcode = (raw: string): boolean => {
    for (const p of products) {
      if (p.barcode && p.barcode === raw) {
        addToCart(p, p.base_unit, 1);
        onToast(`Đã thêm: ${p.name} (${p.base_unit})`);
        setSearch('');
        return true;
      }
      const matchedUnit = p.units.find((u) => u.barcode && u.barcode === raw);
      if (matchedUnit) {
        addToCart(p, matchedUnit.unit_name, 1);
        onToast(`Đã thêm: ${p.name} (${matchedUnit.unit_name})`);
        setSearch('');
        return true;
      }
    }
    return false;
  };

  const tryAddExactBarcodeRef = useRef(tryAddExactBarcode);
  tryAddExactBarcodeRef.current = tryAddExactBarcode;

  useEffect(() => {
    if (autoScanTimerRef.current !== null) {
      window.clearTimeout(autoScanTimerRef.current);
      autoScanTimerRef.current = null;
    }
    if (showCheckout || quickProduct || tempModalState.open) return;

    const raw = search.trim();
    if (raw.length < 6 || !/^\d+$/.test(raw)) return;

    const allBarcodes: string[] = [];
    for (const p of products) {
      if (p.barcode) allBarcodes.push(p.barcode);
      for (const u of p.units) {
        if (u.barcode) allBarcodes.push(u.barcode);
      }
    }

    const hasExactMatch = allBarcodes.includes(raw);
    const hasLongerPrefixMatch = allBarcodes.some(
      (b) => b.length > raw.length && b.startsWith(raw)
    );
    if (!hasExactMatch || hasLongerPrefixMatch) return;

    const delay = isValidRetailBarcode(raw) ? getBarcodeAutoSubmitDelayMs(raw) : 250;
    autoScanTimerRef.current = window.setTimeout(() => {
      autoScanTimerRef.current = null;
      tryAddExactBarcodeRef.current(raw);
    }, delay);

    return () => {
      if (autoScanTimerRef.current !== null) {
        window.clearTimeout(autoScanTimerRef.current);
        autoScanTimerRef.current = null;
      }
    };
  }, [search, products, showCheckout, quickProduct, tempModalState.open]);

  const handleSearchKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.key !== 'Enter') return;
    if (autoScanTimerRef.current !== null) {
      window.clearTimeout(autoScanTimerRef.current);
      autoScanTimerRef.current = null;
    }
    const raw = search.trim();
    if (!raw) return;

    // 1. Exact barcode match on base product or conversion unit
    if (tryAddExactBarcode(raw)) {
      e.preventDefault();
      return;
    }

    // 2. Match directly against live search index so barcode scanners never read stale deferred results
    const normQuery = normalizeVi(raw);
    const liveMatches = productIndex.filter((entry) => {
      const p = entry.product;
      if (categoryFilter === 'QUICK' && !p.is_quick_access) return false;
      if (
        categoryFilter !== 'ALL' &&
        categoryFilter !== 'QUICK' &&
        p.category !== categoryFilter
      ) {
        return false;
      }
      return matchesIndexedProduct(entry, normQuery, raw);
    });
    if (liveMatches.length === 1) {
      e.preventDefault();
      const only = liveMatches[0].product;
      addToCart(only, only.base_unit, 1);
      onToast(`Đã thêm: ${only.name}`);
      setSearch('');
    }
  };

  const changeItemUnit = (itemKey: string, newUnitName: string) => {
    const item = activeCart.items.find((i) => i.key === itemKey);
    if (!item) return;
    const product = products.find((p) => p.id === item.product_id);
    if (!product) return;

    let rate = 1;
    let price = product.sell_price;
    if (newUnitName !== product.base_unit) {
      const u = product.units.find((x) => x.unit_name === newUnitName);
      if (u) {
        rate = u.conversion_rate;
        price = u.sell_price;
      }
    }

    if (editingPriceKey === itemKey) {
      setEditingPriceKey(null);
    }
    if (editingTotalKey === itemKey) {
      setEditingTotalKey(null);
    }

    updateActiveCart((cart) => ({
      ...cart,
      items: cart.items.map((i) =>
        i.key === itemKey
          ? {
              ...i,
              unit_name: newUnitName,
              conversion_rate: rate,
              unit_price: price,
              original_unit_price: price,
              custom_line_total: undefined,
            }
          : i
      ),
    }));
  };

  const updateItemPrice = (itemKey: string, nextPrice: number) => {
    const safePrice = roundVND(Math.max(0, nextPrice));
    if (editingTotalKey === itemKey) {
      setEditingTotalKey(null);
    }
    updateActiveCart((cart) => ({
      ...cart,
      items: cart.items.map((i) =>
        i.key === itemKey
          ? { ...i, unit_price: safePrice, custom_line_total: undefined }
          : i
      ),
    }));
  };

  const updateItemLineTotal = (itemKey: string, nextTotal: number | undefined) => {
    updateActiveCart((cart) => ({
      ...cart,
      items: cart.items.map((i) => {
        if (i.key !== itemKey) return i;
        if (nextTotal === undefined) {
          return { ...i, custom_line_total: undefined };
        }
        const safeTotal = roundVND(Math.max(0, nextTotal));
        const computed = roundVND(i.quantity * i.unit_price);
        return {
          ...i,
          custom_line_total: safeTotal === computed ? undefined : safeTotal,
        };
      }),
    }));
  };

  const updateItemQty = (itemKey: string, nextQty: number) => {
    if (nextQty <= 0) {
      if (editingPriceKey === itemKey) {
        setEditingPriceKey(null);
      }
      if (editingTotalKey === itemKey) {
        setEditingTotalKey(null);
      }
      updateActiveCart((cart) => ({
        ...cart,
        items: cart.items.filter((i) => i.key !== itemKey),
      }));
      return;
    }
    const roundedNext = roundQty(nextQty);
    const currentItem = activeCart.items.find((i) => i.key === itemKey);
    if (currentItem && currentItem.quantity === roundedNext) {
      return;
    }
    if (editingTotalKey === itemKey) {
      setEditingTotalKey(null);
    }
    updateActiveCart((cart) => ({
      ...cart,
      items: cart.items.map((i) =>
        i.key === itemKey
          ? { ...i, quantity: roundedNext, custom_line_total: undefined }
          : i
      ),
    }));
  };

  const addHeldCart = () => {
    const nextNum = carts.length + 1;
    const newId = `tab_${Date.now()}`;
    setCarts((prev) => [
      ...prev,
      { id: newId, label: `Đơn ${nextNum}`, items: [], discountType: 'amount', discountValue: 0 },
    ]);
    setActiveCartId(newId);
  };

  const removeHeldCart = (id: string) => {
    if (carts.length === 1) {
      setCarts([
        { id: 'tab_1', label: 'Đơn 1', items: [], discountType: 'amount', discountValue: 0 },
      ]);
      setActiveCartId('tab_1');
      return;
    }
    const next = carts.filter((c) => c.id !== id);
    setCarts(next);
    if (activeCartId === id) {
      setActiveCartId(next[0].id);
    }
  };

  const subtotal = useMemo(
    () =>
      activeCart.items.reduce(
        (sum, item) => sum + getCartItemLineTotal(item),
        0
      ),
    [activeCart.items]
  );

  const discountAmount = useMemo(() => {
    const val = Math.max(0, activeCart.discountValue || 0);
    const raw =
      activeCart.discountType === 'percent'
        ? roundVND((subtotal * Math.min(100, val)) / 100)
        : roundVND(val);
    return Math.min(subtotal, raw);
  }, [subtotal, activeCart.discountType, activeCart.discountValue]);

  const total = Math.max(0, subtotal - discountAmount);
  const totalItemsCount = activeCart.items.length;

  // Track base quantity requested in cart per product for oversell warning badge
  const cartBaseQtyByProduct = useMemo(() => {
    const map = new Map<string, number>();
    for (const item of activeCart.items) {
      if (item.is_temporary || !item.product_id) continue;
      map.set(
        item.product_id,
        roundQty((map.get(item.product_id) || 0) + item.quantity * item.conversion_rate)
      );
    }
    return map;
  }, [activeCart.items]);

  const productGridClass =
    uiScale === 'large'
      ? 'grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-1 lg:gap-2.5'
      : uiScale === 'small'
        ? 'grid grid-cols-2 gap-2.5 sm:grid-cols-3 lg:grid-cols-1 lg:gap-2'
        : 'grid grid-cols-2 gap-2.5 sm:gap-3 sm:grid-cols-3 lg:grid-cols-1 lg:gap-2.5';

  const renderSearchBar = (inHeader: boolean) => (
    <div className={inHeader ? 'relative w-full' : 'relative'}>
      <Search className="pointer-events-none absolute left-3.5 sm:left-4 top-1/2 h-5 w-5 -translate-y-1/2 text-slate-400" />
      <input
        ref={searchInputRef}
        type="text"
        value={search}
        onChange={(e) => setSearch(e.target.value)}
        onKeyDown={handleSearchKeyDown}
        placeholder="Quét mã vạch hoặc tìm tên hàng... [F2]"
        className={`w-full rounded-xl border border-slate-300 bg-white ${
          inHeader ? 'py-2' : 'py-2.5 sm:py-3'
        } pl-10 sm:pl-12 ${
          search ? 'pr-20 sm:pr-36' : 'pr-14 sm:pr-36'
        } text-sm sm:text-base font-semibold text-slate-900 shadow-xs transition focus:border-blue-600 focus:outline-none focus:ring-2 focus:ring-blue-600/15`}
      />
      <div className="absolute right-2 sm:right-2.5 top-1/2 flex -translate-y-1/2 items-center gap-1 sm:gap-1.5">
        {search && (
          <button
            type="button"
            onClick={() => {
              setSearch('');
              searchInputRef.current?.focus();
            }}
            title="Xóa tìm kiếm"
            className="rounded-lg p-1 text-slate-400 hover:bg-slate-100 hover:text-slate-700"
          >
            <X className="h-4 w-4" />
          </button>
        )}
        <div
          title="Tự động thêm vào giỏ khi quét hoặc gõ đúng mã vạch"
          className="flex items-center gap-1.5 rounded-lg border border-blue-100 bg-blue-50 px-2 py-1 sm:px-2.5 text-xs font-bold text-blue-700"
        >
          <Barcode className="h-4 w-4 text-blue-600" />
          <span className="hidden sm:inline">Tự động quét</span>
        </div>
      </div>
    </div>
  );

  const renderCartContent = (showHeader: boolean) => {
    const isActiveRefContainer = (isDesktopGrid && showHeader) || (!isDesktopGrid && !showHeader);
    return (
    <>
      {showHeader && (
        <div className="flex items-center justify-between gap-2 border-b border-slate-200 bg-white px-4 py-3">
          <div className="flex items-center gap-2.5 min-w-0">
            <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-blue-50 text-blue-600">
              <ShoppingCart className="h-4.5 w-4.5" />
            </div>
            <h2 className="text-lg font-extrabold text-slate-900">Giỏ hàng</h2>
            <span className="rounded-full bg-blue-50 px-2.5 py-0.5 text-xs font-extrabold text-blue-700 border border-blue-100">
              {totalItemsCount} món
            </span>
          </div>

          <div className="flex shrink-0 items-center gap-1.5">
            <button
              type="button"
              onClick={() => setTempModalState({ open: true, promotingItem: null })}
              className="inline-flex items-center gap-1 rounded-lg border border-violet-200 bg-violet-50 px-2.5 py-1.5 text-xs font-extrabold text-violet-700 hover:bg-violet-100 transition"
            >
              <PackagePlus className="h-3.5 w-3.5" />
              + SP tạm
            </button>
            {activeCart.items.length > 0 && (
              <button
                type="button"
                onClick={() => {
                  if (window.confirm(`Xóa toàn bộ ${activeCart.items.length} món trong "${activeCart.label}"?`)) {
                    setEditingPriceKey(null);
                    setEditingTotalKey(null);
                    updateActiveCart((c) => ({ ...c, items: [], discountValue: 0 }));
                  }
                }}
                className="flex items-center gap-1 rounded-lg border border-slate-200 px-2.5 py-1.5 text-xs font-bold text-slate-600 hover:border-rose-200 hover:bg-rose-50 hover:text-rose-700 transition"
              >
                <Trash2 className="h-3.5 w-3.5" />
                Xóa giỏ
              </button>
            )}
          </div>
        </div>
      )}

      <div className="no-scrollbar flex items-center gap-2 border-b border-slate-200 bg-slate-50/90 px-3 sm:px-4 py-2 sm:py-2.5 overflow-x-auto">
        {carts.map((c) => {
          const isActive = c.id === activeCart.id;
          return (
            <div
              key={c.id}
              onClick={() => setActiveCartId(c.id)}
              className={`flex shrink-0 cursor-pointer items-center gap-2 rounded-xl px-3.5 py-1.5 text-sm font-bold transition ${
                isActive
                  ? 'bg-blue-600 text-white shadow-xs'
                  : 'bg-white text-slate-700 border border-slate-200 hover:border-slate-300 hover:bg-slate-50'
              }`}
            >
              <span>
                {c.label} {c.items.length > 0 ? `(${c.items.length})` : ''}
              </span>
              {carts.length > 1 && (
                <button
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation();
                    removeHeldCart(c.id);
                  }}
                  className={`rounded-full px-1 text-sm ${
                    isActive ? 'hover:bg-blue-700' : 'hover:bg-slate-200'
                  }`}
                >
                  ×
                </button>
              )}
            </div>
          );
        })}
        <button
          type="button"
          onClick={addHeldCart}
          className="shrink-0 rounded-xl border border-dashed border-slate-300 bg-white/70 px-3 py-1.5 text-xs font-bold text-slate-600 hover:border-blue-400 hover:bg-white hover:text-blue-700 transition"
        >
          + Đơn chờ
        </button>
      </div>

      <div
        ref={isActiveRefContainer ? cartListRef : undefined}
        className="pos-scroll flex-1 overflow-y-auto p-3 sm:p-3.5 space-y-2.5 bg-slate-50/40"
      >
        {activeCart.items.length === 0 ? (
          <div className="flex h-56 flex-col items-center justify-center gap-2 text-slate-400">
            <div className="mb-1 flex h-12 w-12 items-center justify-center rounded-2xl bg-slate-100 text-slate-400">
              <ShoppingCart className="h-6 w-6" />
            </div>
            <p className="text-sm font-bold text-slate-600">Giỏ hàng đang trống</p>
            <button
              type="button"
              onClick={() => setTempModalState({ open: true, promotingItem: null })}
              className="inline-flex items-center gap-1.5 rounded-xl border border-violet-200 bg-violet-50 px-3.5 py-2 text-xs font-extrabold text-violet-700 hover:bg-violet-100 transition"
            >
              <PackagePlus className="h-4 w-4" />
              + Thêm sản phẩm tạm
            </button>
            <p className="text-xs text-slate-400">Quét mã vạch hoặc chạm vào sản phẩm để thêm</p>
          </div>
        ) : (
          activeCart.items.map((item) => {
            const isTemp = Boolean(item.is_temporary);
            const product = isTemp ? undefined : products.find((p) => p.id === item.product_id);
            const totalRequestedBase = isTemp ? 0 : cartBaseQtyByProduct.get(item.product_id) || 0;
            const isOverStock = isTemp ? false : product ? totalRequestedBase > product.current_stock : false;
            const unitOptions = product
              ? [
                  { unit_name: product.base_unit, sell_price: product.sell_price },
                  ...product.units.map((u) => ({
                    unit_name: u.unit_name,
                    sell_price: u.sell_price,
                  })),
                ]
              : [{ unit_name: item.unit_name, sell_price: item.unit_price }];
            const matchedUnitOption = unitOptions.find((u) => u.unit_name === item.unit_name);
            const defaultPrice =
              item.original_unit_price ?? matchedUnitOption?.sell_price ?? item.unit_price;
            const isCustomPrice = item.unit_price !== defaultPrice;
            const isEditingPrice = editingPriceKey === item.key;
            const commitPriceEdit = () => {
              updateItemPrice(item.key, editingPriceDraft);
              setEditingPriceKey(null);
            };
            const computedLineTotal = roundVND(item.quantity * item.unit_price);
            const lineTotal = getCartItemLineTotal(item);
            const hasCustomLineTotal =
              item.custom_line_total !== undefined && lineTotal !== computedLineTotal;
            const isEditingTotal = editingTotalKey === item.key;
            const commitTotalEdit = () => {
              updateItemLineTotal(item.key, editingTotalDraft);
              setEditingTotalKey(null);
            };

            return (
              <div
                key={item.key}
                ref={
                  isActiveRefContainer
                    ? (el) => {
                        if (el) cartItemRefs.current[item.key] = el;
                        else delete cartItemRefs.current[item.key];
                      }
                    : undefined
                }
                className={`rounded-xl border p-3 sm:p-3.5 shadow-2xs transition ${
                  highlightedKey === item.key
                    ? 'border-blue-400 ring-2 ring-blue-500/35 bg-blue-50/40'
                    : 'border-slate-200 bg-white hover:border-slate-300'
                }`}
              >
                <div className="flex items-start justify-between gap-2">
                  <div className="flex-1 min-w-0">
                    <div className="flex flex-wrap items-center gap-1.5">
                      <span className="text-base font-bold text-slate-900">{item.product_name}</span>
                      {isTemp && (
                        <span className="shrink-0 rounded-md border border-violet-200 bg-violet-100 px-1.5 py-0.5 text-[11px] font-extrabold text-violet-800">
                          SP tạm
                        </span>
                      )}
                    </div>
                    {isOverStock && product && (
                      <div className="mt-0.5 inline-flex items-center gap-1 rounded-md bg-orange-50 px-2 py-0.5 text-xs font-bold text-orange-700 border border-orange-200">
                        <AlertTriangle className="h-3.5 w-3.5" />
                        Vượt tồn kho ({formatQty(product.current_stock)} {product.base_unit}) — Bán âm kho
                      </div>
                    )}
                  </div>
                  <div className="flex shrink-0 items-center gap-1">
                    {isTemp && (
                      <button
                        type="button"
                        onClick={() => setTempModalState({ open: true, promotingItem: item })}
                        title="Lưu sản phẩm tạm vào Kho hàng"
                        className="inline-flex items-center gap-1 rounded-lg border border-violet-200 bg-violet-50 px-2 py-1 text-xs font-extrabold text-violet-700 hover:bg-violet-100 transition"
                      >
                        <BookmarkPlus className="h-3.5 w-3.5" />
                        Lưu kho
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={() => updateItemQty(item.key, 0)}
                      title="Xóa khỏi giỏ"
                      className="rounded-lg p-1.5 text-slate-400 hover:bg-rose-50 hover:text-rose-600 transition"
                    >
                      <Trash2 className="h-4.5 w-4.5" />
                    </button>
                  </div>
                </div>

                <div className="mt-2 flex flex-wrap items-center gap-1.5">
                  {isEditingPrice ? (
                    <>
                      <VndInput
                        autoFocus
                        value={editingPriceDraft}
                        onChange={setEditingPriceDraft}
                        onKeyDown={(e) => {
                          if (e.key === 'Enter') {
                            e.preventDefault();
                            commitPriceEdit();
                          } else if (e.key === 'Escape') {
                            e.preventDefault();
                            setEditingPriceKey(null);
                          }
                        }}
                        wrapperClassName="w-36"
                        className="rounded-lg border border-blue-500 bg-white px-2.5 py-1.5 text-sm font-extrabold text-slate-900 focus:outline-none focus:ring-2 focus:ring-blue-500/20"
                      />
                      <button
                        type="button"
                        onClick={commitPriceEdit}
                        className="inline-flex items-center gap-1 rounded-lg bg-blue-600 px-2.5 py-1.5 text-xs font-extrabold text-white hover:bg-blue-700 transition"
                      >
                        <Check className="h-3.5 w-3.5" />
                        Lưu
                      </button>
                      <button
                        type="button"
                        onClick={() => setEditingPriceKey(null)}
                        className="inline-flex items-center gap-1 rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs font-bold text-slate-600 hover:bg-slate-100 transition"
                      >
                        <X className="h-3.5 w-3.5" />
                        Hủy
                      </button>
                      {editingPriceDraft !== defaultPrice && (
                        <button
                          type="button"
                          onClick={() => {
                            updateItemPrice(item.key, defaultPrice);
                            setEditingPriceKey(null);
                          }}
                          className="inline-flex items-center gap-1 rounded-lg border border-amber-200 bg-amber-50 px-2 py-1.5 text-xs font-bold text-amber-800 hover:bg-amber-100 transition"
                        >
                          <RotateCcw className="h-3 w-3" />
                          Giá gốc
                        </button>
                      )}
                    </>
                  ) : isCustomPrice ? (
                    <>
                      <button
                        type="button"
                        onClick={() => {
                          setEditingTotalKey(null);
                          setEditingPriceKey(item.key);
                          setEditingPriceDraft(item.unit_price);
                        }}
                        title="Sửa giá tạm thời cho đơn này"
                        className="inline-flex flex-wrap items-center gap-1.5 rounded-lg border border-amber-300 bg-amber-50 px-2.5 py-1 text-xs font-bold text-amber-900 hover:bg-amber-100 transition"
                      >
                        <span className="tabular-nums">Giá tạm: {formatVND(item.unit_price)}</span>
                        <span className="line-through opacity-70 tabular-nums">
                          {formatVND(defaultPrice)}
                        </span>
                        <Pencil className="h-3 w-3 shrink-0" />
                      </button>
                      <button
                        type="button"
                        onClick={() => updateItemPrice(item.key, defaultPrice)}
                        title="Khôi phục giá gốc"
                        aria-label="Khôi phục giá gốc"
                        className="inline-flex items-center justify-center rounded-lg border border-amber-200 bg-white p-1.5 text-amber-700 hover:bg-amber-50 transition"
                      >
                        <RotateCcw className="h-3.5 w-3.5" />
                      </button>
                    </>
                  ) : (
                    <button
                      type="button"
                      onClick={() => {
                        setEditingTotalKey(null);
                        setEditingPriceKey(item.key);
                        setEditingPriceDraft(item.unit_price);
                      }}
                      title="Sửa giá tạm thời cho đơn này"
                      className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-slate-50 px-2.5 py-1 text-xs font-bold text-slate-700 hover:border-blue-300 hover:bg-blue-50 hover:text-blue-700 transition"
                    >
                      <span className="tabular-nums">Đơn giá: {formatVND(item.unit_price)}</span>
                      <Pencil className="h-3 w-3 shrink-0" />
                    </button>
                  )}
                </div>

                <div className="mt-2.5 flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-1.5">
                    {isTemp ? (
                      <span className="rounded-lg border border-slate-200 bg-slate-50 px-2.5 py-1.5 text-sm font-bold text-slate-700">
                        {item.unit_name}
                      </span>
                    ) : (
                      <select
                        value={item.unit_name}
                        onChange={(e) => changeItemUnit(item.key, e.target.value)}
                        className="rounded-lg border border-slate-300 bg-slate-50 px-2.5 py-1.5 text-sm font-bold text-slate-800 focus:border-blue-600 focus:bg-white focus:outline-none"
                      >
                        {unitOptions.map((u) => (
                          <option key={u.unit_name} value={u.unit_name}>
                            {u.unit_name} ({formatVND(u.sell_price)})
                          </option>
                        ))}
                      </select>
                    )}
                  </div>

                  <div className="flex items-center gap-1.5">
                    <button
                      type="button"
                      onClick={() => updateItemQty(item.key, item.quantity - 1)}
                      className="flex h-10 w-10 items-center justify-center rounded-lg border border-slate-300 bg-white text-slate-700 hover:bg-slate-100 active:bg-slate-200 transition"
                    >
                      <Minus className="h-4 w-4" />
                    </button>
                    <CartQtyInput
                      quantity={item.quantity}
                      allowDecimal={item.allow_decimal}
                      onCommit={(nextQty) => updateItemQty(item.key, nextQty)}
                    />
                    <button
                      type="button"
                      onClick={() => updateItemQty(item.key, item.quantity + 1)}
                      className="flex h-10 w-10 items-center justify-center rounded-lg border border-slate-300 bg-white text-slate-700 hover:bg-slate-100 active:bg-slate-200 transition"
                    >
                      <Plus className="h-4 w-4" />
                    </button>
                  </div>

                  <div className="ml-auto flex min-w-0 flex-wrap items-center justify-end gap-1.5">
                    {isEditingTotal ? (
                      <>
                        <VndInput
                          autoFocus
                          value={editingTotalDraft}
                          onChange={setEditingTotalDraft}
                          onKeyDown={(e) => {
                            if (e.key === 'Enter') {
                              e.preventDefault();
                              commitTotalEdit();
                            } else if (e.key === 'Escape') {
                              e.preventDefault();
                              setEditingTotalKey(null);
                            }
                          }}
                          wrapperClassName="w-32"
                          className="rounded-lg border border-blue-500 bg-white px-2.5 py-1.5 text-sm font-extrabold text-slate-900 focus:outline-none focus:ring-2 focus:ring-blue-500/20"
                        />
                        <button
                          type="button"
                          onClick={commitTotalEdit}
                          className="inline-flex items-center gap-1 rounded-lg bg-blue-600 px-2.5 py-1.5 text-xs font-extrabold text-white hover:bg-blue-700 transition"
                        >
                          <Check className="h-3.5 w-3.5" />
                          Lưu
                        </button>
                        <button
                          type="button"
                          onClick={() => setEditingTotalKey(null)}
                          className="inline-flex items-center gap-1 rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs font-bold text-slate-600 hover:bg-slate-100 transition"
                        >
                          <X className="h-3.5 w-3.5" />
                          Hủy
                        </button>
                        {editingTotalDraft !== computedLineTotal && (
                          <button
                            type="button"
                            onClick={() => {
                              updateItemLineTotal(item.key, undefined);
                              setEditingTotalKey(null);
                            }}
                            className="inline-flex items-center gap-1 rounded-lg border border-amber-200 bg-amber-50 px-2 py-1.5 text-xs font-bold text-amber-800 hover:bg-amber-100 transition"
                          >
                            <RotateCcw className="h-3 w-3" />
                            Gốc
                          </button>
                        )}
                      </>
                    ) : hasCustomLineTotal ? (
                      <>
                        <button
                          type="button"
                          onClick={() => {
                            setEditingPriceKey(null);
                            setEditingTotalKey(item.key);
                            setEditingTotalDraft(lineTotal);
                          }}
                          title="Bấm để sửa thành tiền sản phẩm này"
                          className="inline-flex flex-wrap items-center justify-end gap-1.5 rounded-lg border border-amber-300 bg-amber-50 px-2.5 py-1 text-right text-sm font-extrabold text-amber-900 hover:bg-amber-100 transition"
                        >
                          <span className="whitespace-nowrap tabular-nums">{formatVND(lineTotal)}</span>
                          <span className="whitespace-nowrap text-xs font-bold line-through opacity-70 tabular-nums">
                            {formatVND(computedLineTotal)}
                          </span>
                          <Pencil className="h-3.5 w-3.5 shrink-0" />
                        </button>
                        <button
                          type="button"
                          onClick={() => updateItemLineTotal(item.key, undefined)}
                          title="Khôi phục thành tiền gốc"
                          aria-label="Khôi phục thành tiền gốc"
                          className="inline-flex items-center justify-center rounded-lg border border-amber-200 bg-white p-1.5 text-amber-700 hover:bg-amber-50 transition"
                        >
                          <RotateCcw className="h-3.5 w-3.5" />
                        </button>
                      </>
                    ) : (
                      <button
                        type="button"
                        onClick={() => {
                          setEditingPriceKey(null);
                          setEditingTotalKey(item.key);
                          setEditingTotalDraft(lineTotal);
                        }}
                        title="Bấm để sửa thành tiền sản phẩm này"
                        className="group inline-flex min-w-[5.5rem] items-center justify-end gap-1 rounded-lg px-1.5 py-1 text-right text-base font-extrabold text-blue-700 hover:bg-blue-50 transition"
                      >
                        <span className="whitespace-nowrap tabular-nums">{formatVND(lineTotal)}</span>
                        <Pencil className="h-3.5 w-3.5 shrink-0 opacity-60 transition group-hover:opacity-100" />
                      </button>
                    )}
                  </div>
                </div>
              </div>
            );
          })
        )}
      </div>

      <div className="border-t border-slate-200 bg-white p-3.5 pb-[calc(0.875rem+env(safe-area-inset-bottom))] lg:p-4 space-y-2.5 shadow-[0_-4px_12px_rgba(15,23,42,0.03)]">
        {discountAmount > 0 && (
          <div className="flex items-center justify-between text-xs font-semibold text-slate-500">
            <span>Tạm tính:</span>
            <span className="whitespace-nowrap tabular-nums">{formatVND(subtotal)}</span>
          </div>
        )}

        <div className="flex items-center justify-between gap-2 text-sm">
          <span className="font-semibold text-slate-600">Giảm giá:</span>
          <div className="flex items-center gap-1.5">
            <div className="flex rounded-lg border border-slate-300 bg-slate-50 p-0.5 text-xs font-bold">
              <button
                type="button"
                onClick={() =>
                  updateActiveCart((c) => ({ ...c, discountType: 'amount', discountValue: 0 }))
                }
                className={`rounded-md px-2 py-1 transition ${
                  activeCart.discountType === 'amount'
                    ? 'bg-blue-600 text-white'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                ₫
              </button>
              <button
                type="button"
                onClick={() =>
                  updateActiveCart((c) => ({ ...c, discountType: 'percent', discountValue: 0 }))
                }
                className={`rounded-md px-2 py-1 transition ${
                  activeCart.discountType === 'percent'
                    ? 'bg-blue-600 text-white'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                %
              </button>
            </div>
            <input
              type="number"
              min="0"
              step={activeCart.discountType === 'amount' ? '1000' : '1'}
              value={activeCart.discountValue || ''}
              placeholder="0"
              onChange={(e) =>
                updateActiveCart((c) => ({
                  ...c,
                  discountValue: Math.max(0, Number(e.target.value) || 0),
                }))
              }
              className="w-24 rounded-lg border border-slate-300 bg-white px-2.5 py-1 text-right text-sm font-bold tabular-nums focus:border-blue-600 focus:outline-none"
            />
          </div>
        </div>

        <div className="flex items-baseline justify-between border-t border-slate-100 pt-2">
          <span className="text-lg font-bold text-slate-700">Tổng cộng:</span>
          <span className="whitespace-nowrap text-2xl sm:text-3xl font-extrabold text-emerald-700 tabular-nums">
            {formatVND(total)}
          </span>
        </div>

        <button
          type="button"
          disabled={activeCart.items.length === 0}
          onClick={() => {
            setMobileCartOpen(false);
            setShowCheckout(true);
          }}
          className="w-full rounded-xl bg-emerald-600 py-3.5 text-lg sm:text-xl font-extrabold text-white shadow-md transition hover:bg-emerald-700 active:scale-[0.99] disabled:cursor-not-allowed disabled:bg-slate-300 disabled:shadow-none"
        >
          THANH TOÁN (F9)
        </button>
      </div>
    </>
    );
  };

  return (
    <div className="grid grid-cols-1 gap-3 sm:gap-4 lg:grid-cols-12 lg:h-[calc(100vh-4.75rem)]">
      {isDesktopGrid && desktopSearchSlot
        ? createPortal(renderSearchBar(true), desktopSearchSlot)
        : null}

      {/* Left: Search + Categories + Product Grid */}
      <div className="flex min-w-0 flex-col gap-2.5 sm:gap-3 lg:col-span-4 xl:col-span-4 lg:overflow-hidden">
        {/* Barcode / Search Input */}
        {(!isDesktopGrid || !desktopSearchSlot) && renderSearchBar(false)}

        {/* Category Picker */}
        <CategoryFilterBar
          value={categoryFilter}
          onChange={setCategoryFilter}
          options={categoryOptionsWithCounts}
          totalCount={products.length}
          quickCount={quickCount}
          align="left"
        />

        {/* Product Grid */}
        <div ref={gridContainerRef} className="pos-scroll flex-1 overflow-y-auto pr-1">
          {filteredEntries.length === 0 ? (
            <div className="flex h-56 flex-col items-center justify-center rounded-2xl border-2 border-dashed border-slate-300 bg-white text-slate-500">
              <p className="text-base font-bold">Không tìm thấy sản phẩm phù hợp</p>
              <p className="text-sm">Thử gõ từ khóa khác hoặc bấm Xóa tìm kiếm</p>
            </div>
          ) : (
            <>
              <div className={productGridClass}>
                {visibleEntries.map(({ product: p, expDays }) => {
                  const isExpiring = expDays !== null && expDays <= 30;
                  const isLow = p.current_stock <= p.min_stock;
                  const isNegative = p.current_stock <= 0;
                  const imgSrc = resolveAssetUrl(p.image_url);
                  const locs = productLocations?.[p.id] || [];
                  const primaryLoc = locs[0];

                return (
                  <div
                    key={p.id}
                    onClick={() => addToCart(p, p.base_unit, 1)}
                    role="button"
                    tabIndex={0}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter' || e.key === ' ') {
                        e.preventDefault();
                        addToCart(p, p.base_unit, 1);
                      }
                    }}
                    className={`group flex min-h-[8.5rem] lg:min-h-0 min-w-0 cursor-pointer flex-col justify-between rounded-xl border border-l-4 bg-white p-3 sm:p-3.5 lg:p-3 shadow-xs transition hover:border-blue-400 hover:shadow-md active:scale-[0.98] ${
                      isExpiring
                        ? 'border-slate-200 border-l-rose-500'
                        : isNegative
                          ? 'border-slate-200 border-l-orange-500'
                          : isLow
                            ? 'border-slate-200 border-l-amber-400'
                            : 'border-slate-200 border-l-blue-500'
                    }`}
                  >
                    <div className="flex items-start gap-2.5">
                      {imgSrc && (
                        <img
                          src={imgSrc}
                          alt={p.name}
                          loading="lazy"
                          title="Bấm để xem ảnh lớn"
                          onClick={(e) => {
                            e.stopPropagation();
                            setLightbox({
                              url: imgSrc,
                              title: p.name,
                              subtitle: `${formatVND(p.sell_price)} / ${p.base_unit}`,
                            });
                          }}
                          className={`shrink-0 cursor-zoom-in rounded-lg border border-slate-200 object-cover transition hover:ring-2 hover:ring-blue-400 ${
                            uiScale === 'large' ? 'h-14 w-14' : 'h-12 w-12'
                          }`}
                        />
                      )}
                      <div className="min-w-0 flex-1">
                        <div className="flex items-start justify-between gap-1.5">
                          <span className="line-clamp-2 text-sm font-bold text-slate-900 group-hover:text-blue-700">
                            {p.name}
                          </span>
                        </div>
                        <div className="mt-1.5 flex flex-wrap gap-1">
                          <span
                            className={`rounded-md px-1.5 py-0.5 text-[0.6875rem] font-bold ${
                              isNegative
                                ? 'bg-orange-100 text-orange-800'
                                : isLow
                                  ? 'bg-amber-100 text-amber-800'
                                  : 'bg-slate-100 text-slate-700'
                            }`}
                          >
                            Tồn: {formatQty(p.current_stock)} {p.base_unit}
                          </span>
                          {isExpiring && expDays !== null && (
                            <span className="rounded-md bg-rose-100 px-1.5 py-0.5 text-[0.6875rem] font-bold text-rose-700">
                              {expDays <= 0 ? 'Hết hạn!' : `HSD ${expDays}n`}
                            </span>
                          )}
                          {primaryLoc && (
                            <button
                              type="button"
                              onClick={(e) => {
                                e.stopPropagation();
                                onFindOnMap?.(p.id);
                              }}
                              title="Tìm trên sơ đồ cửa hàng"
                              className="inline-flex items-center gap-0.5 rounded-md border border-blue-200 bg-blue-50 px-1.5 py-0.5 text-[0.6875rem] font-extrabold text-blue-700 transition hover:bg-blue-100"
                            >
                              <MapPin className="h-2.5 w-2.5" />
                              {primaryLoc.blockCode} • T{primaryLoc.tier}
                              {locs.length > 1 ? ` +${locs.length - 1}` : ''}
                            </button>
                          )}
                        </div>
                      </div>
                    </div>

                    <div className="mt-2.5 flex items-end justify-between gap-1">
                      <div className="min-w-0">
                        <div className="whitespace-nowrap text-base font-extrabold text-blue-700 tabular-nums">
                          {formatVND(p.sell_price)}
                        </div>
                        <div className="text-[0.6875rem] font-medium text-slate-500">
                          / {p.base_unit}
                          {p.units.length > 0 && ` (+${p.units.length} ĐV)`}
                        </div>
                      </div>

                      {p.is_quick_access && (
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            setQuickProduct(p);
                          }}
                          title="Nhập số lẻ hoặc bán theo tiền"
                          className="flex min-h-[44px] sm:min-h-0 shrink-0 items-center gap-1 rounded-lg border border-amber-200 bg-amber-50 px-2 py-1.5 text-xs font-bold text-amber-900 hover:bg-amber-100"
                        >
                          <Scale className="h-3.5 w-3.5" />
                          Lẻ/Tiền
                        </button>
                      )}
                    </div>
                  </div>
                );
              })}
              </div>

              {remainingProductsCount > 0 && (
                <div ref={loadMoreRef} className="mt-3 flex justify-center pb-2">
                  <button
                    type="button"
                    onClick={() =>
                      setVisibleCount((prev) =>
                        Math.min(prev + LOAD_MORE_STEP, filteredEntries.length)
                      )
                    }
                    className="rounded-xl border border-slate-300 bg-white px-4 py-2 text-xs font-extrabold text-slate-700 shadow-2xs transition hover:border-blue-400 hover:bg-blue-50 hover:text-blue-700"
                  >
                    Hiển thị thêm (còn {remainingProductsCount} SP)
                  </button>
                </div>
              )}
            </>
          )}
        </div>
      </div>

      {/* Desktop Right Column: Held Orders + Active Cart + Checkout */}
      <div className="pos-card hidden lg:flex min-h-[520px] flex-col rounded-2xl lg:col-span-8 xl:col-span-8 lg:overflow-hidden">
        {renderCartContent(true)}
      </div>

      {/* Mobile Sticky Floating Bottom Cart Bar */}
      <div className="lg:hidden fixed inset-x-2.5 bottom-[calc(58px+env(safe-area-inset-bottom))] z-30">
        {activeCart.items.length > 0 ? (
          <button
            type="button"
            onClick={() => setMobileCartOpen(true)}
            className="flex w-full items-center justify-between gap-2 rounded-2xl border border-slate-800 bg-slate-900 px-3 py-2.5 text-left text-white shadow-xl active:scale-[0.99] transition"
          >
            <div className="flex min-w-0 items-center gap-2.5">
              <div className="relative flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-blue-600 text-white">
                <ShoppingCart className="h-4 w-4" />
                <span className="absolute -right-1.5 -top-1.5 flex h-5 min-w-[1.25rem] items-center justify-center rounded-full bg-amber-400 px-1 text-[10px] font-extrabold text-slate-950 tabular-nums">
                  {totalItemsCount}
                </span>
              </div>
              <div className="min-w-0">
                <div className="truncate text-[11px] font-semibold text-slate-300">
                  {activeCart.label} • {totalItemsCount} món
                </div>
                <div className="whitespace-nowrap text-base font-extrabold leading-tight text-white tabular-nums">
                  {formatVND(total)}
                </div>
              </div>
            </div>
            <span className="shrink-0 whitespace-nowrap rounded-xl bg-emerald-500 px-3.5 py-2 text-xs font-extrabold text-white shadow-xs">
              Xem giỏ / Thanh toán
            </span>
          </button>
        ) : (
          <div className="flex w-full items-center justify-between gap-2 rounded-2xl border border-slate-200 bg-white/95 px-3 py-2 backdrop-blur-md shadow-lg">
            <div className="flex min-w-0 items-center gap-2 text-slate-600">
              <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-slate-100 text-slate-500">
                <ShoppingCart className="h-4 w-4" />
              </div>
              <div className="min-w-0">
                <div className="truncate text-xs font-bold text-slate-700">
                  {activeCart.label} • Chưa có món
                </div>
                <div className="truncate text-[10px] font-medium text-slate-400">
                  Chạm SP để thêm
                </div>
              </div>
            </div>
            <div className="flex shrink-0 items-center gap-1.5">
              <button
                type="button"
                onClick={() => setTempModalState({ open: true, promotingItem: null })}
                className="inline-flex shrink-0 items-center gap-1 whitespace-nowrap rounded-xl border border-violet-200 bg-violet-50 px-2.5 py-1.5 text-xs font-extrabold text-violet-700 hover:bg-violet-100 active:scale-[0.98] transition"
              >
                <PackagePlus className="h-3.5 w-3.5" />
                + SP tạm
              </button>
              <button
                type="button"
                onClick={() => setMobileCartOpen(true)}
                className="shrink-0 whitespace-nowrap rounded-xl border border-slate-200 bg-slate-100 px-3 py-1.5 text-xs font-extrabold text-slate-700 hover:bg-slate-200 active:scale-[0.98] transition"
              >
                Mở giỏ{carts.length > 1 ? ` (${carts.length})` : ''}
              </button>
            </div>
          </div>
        )}
      </div>

      {/* Mobile Cart Full-Sheet Drawer */}
      {mobileCartOpen && (
        <div className="lg:hidden fixed inset-0 z-50 flex flex-col bg-slate-50">
          <div className="flex shrink-0 items-center justify-between gap-2 border-b border-slate-200 bg-white px-3 py-2.5 pt-[calc(0.625rem+env(safe-area-inset-top))]">
            <div className="flex min-w-0 items-center gap-2">
              <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-blue-50 text-blue-600">
                <ShoppingCart className="h-4 w-4" />
              </div>
              <h2 className="truncate text-base font-extrabold text-slate-900">
                Giỏ hàng
              </h2>
              <span className="shrink-0 rounded-full border border-blue-100 bg-blue-50 px-2 py-0.5 text-[11px] font-extrabold text-blue-700">
                {totalItemsCount} món
              </span>
            </div>
            <div className="flex shrink-0 items-center gap-1.5">
              <button
                type="button"
                onClick={() => setTempModalState({ open: true, promotingItem: null })}
                className="inline-flex shrink-0 items-center gap-1 whitespace-nowrap rounded-lg border border-violet-200 bg-violet-50 px-2.5 py-2 text-xs font-extrabold text-violet-700 hover:bg-violet-100 transition"
              >
                <PackagePlus className="h-3.5 w-3.5" />
                + SP tạm
              </button>
              {activeCart.items.length > 0 && (
                <button
                  type="button"
                  onClick={() => {
                    if (window.confirm(`Xóa toàn bộ ${activeCart.items.length} món trong "${activeCart.label}"?`)) {
                      setEditingPriceKey(null);
                      setEditingTotalKey(null);
                      updateActiveCart((c) => ({ ...c, items: [], discountValue: 0 }));
                    }
                  }}
                  aria-label="Xóa giỏ"
                  title="Xóa giỏ"
                  className="flex h-9 w-9 items-center justify-center rounded-lg border border-slate-200 text-slate-500 hover:border-rose-200 hover:bg-rose-50 hover:text-rose-700"
                >
                  <Trash2 className="h-4 w-4" />
                </button>
              )}
              <button
                type="button"
                onClick={() => setMobileCartOpen(false)}
                className="flex shrink-0 items-center gap-1 whitespace-nowrap rounded-lg bg-blue-600 px-3 py-2 text-xs font-extrabold text-white shadow-xs active:bg-blue-700"
              >
                <Plus className="h-3.5 w-3.5" />
                Chọn thêm
              </button>
            </div>
          </div>
          <div className="flex min-h-0 flex-1 flex-col overflow-hidden">
            {renderCartContent(false)}
          </div>
        </div>
      )}

      {quickProduct && (
        <QuickEntryPopover
          product={quickProduct}
          onAdd={(qty, unitName, unitPrice) => {
            addToCart(quickProduct, unitName, qty, unitPrice);
            onToast(`Đã thêm ${formatQty(qty)} ${unitName} ${quickProduct.name}`);
          }}
          onClose={() => setQuickProduct(null)}
        />
      )}

      {tempModalState.open && (
        <TempProductModal
          categories={propCategories}
          defaultCategory={
            settings.default_category && propCategories.includes(settings.default_category)
              ? settings.default_category
              : undefined
          }
          promotingItem={tempModalState.promotingItem}
          onClose={() => setTempModalState({ open: false, promotingItem: null })}
          onSubmitTemp={({ name, unitName, quantity, unitPrice, unitCost }) => {
            if (tempModalState.promotingItem) {
              const targetKey = tempModalState.promotingItem.key;
              updateActiveCart((cart) => ({
                ...cart,
                items: cart.items.map((i) =>
                  i.key === targetKey
                    ? {
                        ...i,
                        product_name: name,
                        unit_name: unitName,
                        quantity,
                        unit_price: unitPrice,
                        original_unit_price: unitPrice,
                        unit_cost: unitCost,
                      }
                    : i
                ),
              }));
              onToast(`Đã cập nhật sản phẩm tạm: ${name}`);
            } else {
              const key = `temp__${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
              updateActiveCart((cart) => ({
                ...cart,
                items: [
                  ...cart.items,
                  {
                    key,
                    product_id: '',
                    product_name: name,
                    unit_name: unitName,
                    conversion_rate: 1,
                    quantity,
                    unit_price: unitPrice,
                    original_unit_price: unitPrice,
                    unit_cost: unitCost,
                    allow_decimal: true,
                    is_temporary: true,
                  },
                ],
              }));
              markItemAdded(key);
              onToast(`Đã thêm sản phẩm tạm: ${name}`);
            }
            setTempModalState({ open: false, promotingItem: null });
          }}
          onSubmitInventory={async ({
            name,
            unitName,
            quantity,
            unitPrice,
            unitCost,
            category,
            initialStock,
            barcode,
          }) => {
            const result = await onCreateProduct({
              name,
              category,
              base_unit: unitName,
              cost_price: unitCost,
              sell_price: unitPrice,
              current_stock: initialStock,
              min_stock: 0,
              barcode,
              is_quick_access: false,
              allow_decimal: quantity % 1 !== 0,
              units: [],
            });
            if ('queued' in result && result.queued) {
              if (tempModalState.promotingItem) {
                const targetKey = tempModalState.promotingItem.key;
                updateActiveCart((cart) => ({
                  ...cart,
                  items: cart.items.map((i) =>
                    i.key === targetKey
                      ? {
                          ...i,
                          product_name: name,
                          unit_name: unitName,
                          quantity,
                          unit_price: unitPrice,
                          original_unit_price: unitPrice,
                          unit_cost: unitCost,
                        }
                      : i
                  ),
                }));
              } else {
                const key = `temp__${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
                updateActiveCart((cart) => ({
                  ...cart,
                  items: [
                    ...cart.items,
                    {
                      key,
                      product_id: '',
                      product_name: name,
                      unit_name: unitName,
                      conversion_rate: 1,
                      quantity,
                      unit_price: unitPrice,
                      original_unit_price: unitPrice,
                      unit_cost: unitCost,
                      allow_decimal: quantity % 1 !== 0,
                      is_temporary: true,
                    },
                  ],
                }));
                markItemAdded(key);
              }
              setTempModalState({ open: false, promotingItem: null });
              return;
            }
            const created = 'queued' in result ? result.product : result;
            if (!created) {
              setTempModalState({ open: false, promotingItem: null });
              return;
            }
            if (tempModalState.promotingItem) {
              const targetKey = tempModalState.promotingItem.key;
              updateActiveCart((cart) => ({
                ...cart,
                items: cart.items.map((i) =>
                  i.key === targetKey
                    ? {
                        ...i,
                        product_id: created.id,
                        product_name: created.name,
                        unit_name: created.base_unit,
                        conversion_rate: 1,
                        quantity,
                        unit_price: created.sell_price,
                        original_unit_price: created.sell_price,
                        allow_decimal: created.allow_decimal,
                        is_temporary: false,
                        unit_cost: undefined,
                      }
                    : i
                ),
              }));
            } else {
              addToCart(created, created.base_unit, quantity);
            }
            setTempModalState({ open: false, promotingItem: null });
          }}
        />
      )}

      {showCheckout && (
        <CheckoutModal
          subtotal={subtotal}
          discountAmount={discountAmount}
          total={total}
          customers={customers}
          settings={settings}
          onCreateCustomer={onCreateCustomer}
          onConfirm={async (params) => {
            await onCompleteOrder({
              items: activeCart.items.map((i) => ({
                product_id: i.is_temporary ? '' : i.product_id,
                unit_name: i.unit_name,
                quantity: i.quantity,
                unit_price: i.unit_price,
                ...(i.custom_line_total !== undefined
                  ? { line_total: roundVND(i.custom_line_total) }
                  : {}),
                ...(i.is_temporary
                  ? {
                      product_name: i.product_name,
                      unit_cost: i.unit_cost,
                      is_temporary: true,
                    }
                  : {}),
              })),
              discount_type: activeCart.discountType,
              discount_value: activeCart.discountValue,
              ...params,
            });
            setEditingPriceKey(null);
            setEditingTotalKey(null);
            updateActiveCart((c) => ({
              ...c,
              items: [],
              discountValue: 0,
            }));
            setShowCheckout(false);
            setMobileCartOpen(false);
            searchInputRef.current?.focus();
          }}
          onClose={() => setShowCheckout(false)}
        />
      )}

      {lightbox && (
        <ImageLightboxModal
          imageUrl={lightbox.url}
          title={lightbox.title}
          subtitle={lightbox.subtitle}
          onClose={() => setLightbox(null)}
        />
      )}
    </div>
  );
}

const TEMP_UNIT_CHIPS = ['Cái', 'Gói', 'Chai', 'Hộp', 'Kg', 'Mét', 'Cuộn'];

function TempProductModal({
  categories,
  defaultCategory,
  promotingItem,
  onClose,
  onSubmitTemp,
  onSubmitInventory,
}: {
  categories: string[];
  defaultCategory?: string;
  promotingItem: CartItem | null;
  onClose: () => void;
  onSubmitTemp: (data: {
    name: string;
    unitName: string;
    quantity: number;
    unitPrice: number;
    unitCost: number;
  }) => void;
  onSubmitInventory: (data: {
    name: string;
    unitName: string;
    quantity: number;
    unitPrice: number;
    unitCost: number;
    category: string;
    initialStock: number;
    barcode: string;
  }) => Promise<void>;
}) {
  const categoryOptions = categories.length > 0 ? categories : ['Khác'];
  const [name, setName] = useState(promotingItem?.product_name || '');
  const [unitPrice, setUnitPrice] = useState(promotingItem?.unit_price || 0);
  const [qtyDraft, setQtyDraft] = useState(formatQty(promotingItem?.quantity || 1));
  const [unitName, setUnitName] = useState(promotingItem?.unit_name || 'Cái');
  const [unitCost, setUnitCost] = useState(promotingItem?.unit_cost || 0);
  const [saveToInventory, setSaveToInventory] = useState(Boolean(promotingItem));
  const [category, setCategory] = useState(defaultCategory || categoryOptions[0] || 'Khác');
  const [initialStockDraft, setInitialStockDraft] = useState('0');
  const [barcode, setBarcode] = useState('');
  const [error, setError] = useState('');
  const [submitting, setSubmitting] = useState(false);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !submitting) {
        e.preventDefault();
        onClose();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [onClose, submitting]);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const trimmedName = name.trim();
    if (!trimmedName) {
      setError('Vui lòng nhập tên sản phẩm.');
      return;
    }
    const parsedQty = parsePositiveQtyDraft(qtyDraft, true);
    if (parsedQty === null || parsedQty <= 0) {
      setError('Số lượng phải lớn hơn 0.');
      return;
    }
    const safePrice = roundVND(unitPrice);
    if (!Number.isFinite(safePrice) || safePrice < 0) {
      setError('Giá bán không hợp lệ.');
      return;
    }
    const safeCost = roundVND(Math.max(0, unitCost));
    const safeUnit = unitName.trim() || 'Cái';

    setError('');

    if (!saveToInventory) {
      onSubmitTemp({
        name: trimmedName,
        unitName: safeUnit,
        quantity: roundQty(parsedQty),
        unitPrice: safePrice,
        unitCost: safeCost,
      });
      return;
    }

    const parsedStock = Number(initialStockDraft);
    const safeInitialStock = Number.isFinite(parsedStock) && parsedStock >= 0 ? roundQty(parsedStock) : 0;

    setSubmitting(true);
    try {
      await onSubmitInventory({
        name: trimmedName,
        unitName: safeUnit,
        quantity: roundQty(parsedQty),
        unitPrice: safePrice,
        unitCost: safeCost,
        category: category || 'Khác',
        initialStock: safeInitialStock,
        barcode: barcode.trim(),
      });
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Không thể lưu sản phẩm vào kho.');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-slate-900/50 backdrop-blur-[1px] sm:p-4"
      onClick={() => {
        if (!submitting) onClose();
      }}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="temp-product-modal-title"
        onClick={(e) => e.stopPropagation()}
        className="flex max-h-[92vh] w-full flex-col overflow-hidden rounded-t-2xl sm:rounded-2xl sm:max-w-md bg-white shadow-2xl"
      >
        <div className="flex items-center justify-between border-b border-slate-200 px-4 py-3.5 sm:px-5">
          <div className="flex items-center gap-2.5 min-w-0">
            <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-violet-100 text-violet-700">
              {promotingItem ? (
                <BookmarkPlus className="h-5 w-5" />
              ) : (
                <PackagePlus className="h-5 w-5" />
              )}
            </div>
            <h3
              id="temp-product-modal-title"
              className="truncate text-base sm:text-lg font-extrabold text-slate-900"
            >
              {promotingItem ? 'Lưu sản phẩm tạm vào Kho hàng' : 'Thêm sản phẩm tạm'}
            </h3>
          </div>
          <button
            type="button"
            disabled={submitting}
            onClick={onClose}
            aria-label="Đóng"
            className="rounded-lg p-1.5 text-slate-400 hover:bg-slate-100 hover:text-slate-700 transition"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        <form onSubmit={handleSubmit} className="flex min-h-0 flex-1 flex-col">
          <div className="pos-scroll flex-1 space-y-3.5 overflow-y-auto px-4 py-4 sm:px-5">
            {error && (
              <div className="flex items-center gap-2 rounded-xl border border-rose-200 bg-rose-50 px-3 py-2 text-xs font-bold text-rose-700">
                <AlertTriangle className="h-4 w-4 shrink-0" />
                <span>{error}</span>
              </div>
            )}

            <div>
              <label className="mb-1 block text-xs font-extrabold text-slate-700">
                Tên sản phẩm <span className="text-rose-500">*</span>
              </label>
              <input
                type="text"
                autoFocus
                required
                value={name}
                onChange={(e) => setName(e.target.value)}
                placeholder="VD: Ống nhựa cắt lẻ, Dịch vụ giao hàng..."
                className="w-full rounded-xl border border-slate-300 bg-white px-3 py-2.5 text-sm font-bold text-slate-900 focus:border-violet-600 focus:outline-none focus:ring-2 focus:ring-violet-500/20"
              />
            </div>

            <div>
              <label className="mb-1 block text-xs font-extrabold text-slate-700">
                Giá bán <span className="text-rose-500">*</span>
              </label>
              <VndInput
                value={unitPrice}
                onChange={setUnitPrice}
                className="w-full rounded-xl border border-slate-300 bg-white px-3 py-2.5 text-sm font-extrabold text-slate-900 focus:border-violet-600 focus:outline-none focus:ring-2 focus:ring-violet-500/20"
              />
            </div>

            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="mb-1 block text-xs font-extrabold text-slate-700">
                  Số lượng
                </label>
                <input
                  type="text"
                  inputMode="decimal"
                  value={qtyDraft}
                  onChange={(e) => {
                    const next = e.target.value;
                    if (!isValidQtyDraft(next, true)) return;
                    setQtyDraft(next);
                  }}
                  placeholder="1"
                  className="w-full rounded-xl border border-slate-300 bg-white px-3 py-2.5 text-sm font-extrabold text-slate-900 tabular-nums focus:border-violet-600 focus:outline-none focus:ring-2 focus:ring-violet-500/20"
                />
              </div>
              <div>
                <label className="mb-1 block text-xs font-extrabold text-slate-700">
                  Đơn vị
                </label>
                <input
                  type="text"
                  value={unitName}
                  onChange={(e) => setUnitName(e.target.value)}
                  placeholder="Cái"
                  className="w-full rounded-xl border border-slate-300 bg-white px-3 py-2.5 text-sm font-bold text-slate-900 focus:border-violet-600 focus:outline-none focus:ring-2 focus:ring-violet-500/20"
                />
              </div>
            </div>

            <div className="flex flex-wrap gap-1.5">
              {TEMP_UNIT_CHIPS.map((chip) => {
                const active = unitName.trim().toLowerCase() === chip.toLowerCase();
                return (
                  <button
                    key={chip}
                    type="button"
                    onClick={() => setUnitName(chip)}
                    className={`rounded-lg px-2.5 py-1 text-xs font-bold transition ${
                      active
                        ? 'bg-violet-600 text-white'
                        : 'border border-slate-200 bg-slate-50 text-slate-700 hover:border-violet-300 hover:bg-violet-50 hover:text-violet-700'
                    }`}
                  >
                    {chip}
                  </button>
                );
              })}
            </div>

            <div>
              <label className="mb-1 block text-xs font-extrabold text-slate-700">
                Giá vốn (tùy chọn)
              </label>
              <VndInput
                value={unitCost}
                onChange={setUnitCost}
                className="w-full rounded-xl border border-slate-300 bg-white px-3 py-2.5 text-sm font-bold text-slate-900 focus:border-violet-600 focus:outline-none focus:ring-2 focus:ring-violet-500/20"
              />
            </div>

            <div className="rounded-xl border border-violet-200 bg-violet-50/60 p-3 space-y-3">
              <label className="flex cursor-pointer items-center gap-2.5 text-sm font-extrabold text-violet-900">
                <input
                  type="checkbox"
                  checked={saveToInventory}
                  onChange={(e) => setSaveToInventory(e.target.checked)}
                  className="h-4.5 w-4.5 rounded border-violet-300 text-violet-600 focus:ring-violet-500"
                />
                <span>Lưu sản phẩm này vào Kho hàng</span>
              </label>

              {saveToInventory && (
                <div className="space-y-3 border-t border-violet-200/70 pt-3">
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    <div>
                      <label className="mb-1 block text-xs font-bold text-slate-700">
                        Danh mục
                      </label>
                      <select
                        value={category}
                        onChange={(e) => setCategory(e.target.value)}
                        className="w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-sm font-bold text-slate-800 focus:border-violet-600 focus:outline-none"
                      >
                        {categoryOptions.map((cat) => (
                          <option key={cat} value={cat}>
                            {cat}
                          </option>
                        ))}
                      </select>
                    </div>
                    <div>
                      <label className="mb-1 block text-xs font-bold text-slate-700">
                        Tồn kho ban đầu
                      </label>
                      <input
                        type="number"
                        min="0"
                        step="any"
                        value={initialStockDraft}
                        onChange={(e) => setInitialStockDraft(e.target.value)}
                        className="w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-sm font-bold text-slate-900 tabular-nums focus:border-violet-600 focus:outline-none"
                      />
                    </div>
                  </div>
                  <div>
                    <label className="mb-1 block text-xs font-bold text-slate-700">
                      Mã vạch (tùy chọn)
                    </label>
                    <input
                      type="text"
                      value={barcode}
                      onChange={(e) => setBarcode(e.target.value)}
                      placeholder="Quét hoặc nhập mã vạch..."
                      className="w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-sm font-semibold text-slate-900 focus:border-violet-600 focus:outline-none"
                    />
                  </div>
                </div>
              )}
            </div>
          </div>

          <div className="flex items-center justify-end gap-2 border-t border-slate-200 bg-slate-50 px-4 py-3 pb-[calc(0.75rem+env(safe-area-inset-bottom))] sm:px-5 sm:pb-3">
            <button
              type="button"
              disabled={submitting}
              onClick={onClose}
              className="rounded-xl border border-slate-300 bg-white px-4 py-2.5 text-sm font-bold text-slate-700 hover:bg-slate-100 transition"
            >
              Hủy
            </button>
            <button
              type="submit"
              disabled={submitting}
              className="inline-flex items-center gap-1.5 rounded-xl bg-violet-600 px-4 py-2.5 text-sm font-extrabold text-white shadow-sm hover:bg-violet-700 disabled:bg-slate-300 transition"
            >
              {submitting
                ? 'Đang lưu...'
                : saveToInventory
                  ? 'Lưu vào kho & Thêm'
                  : promotingItem
                    ? 'Cập nhật SP tạm'
                    : 'Thêm vào giỏ'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}

function CartQtyInput({
  quantity,
  allowDecimal,
  onCommit,
}: {
  quantity: number;
  allowDecimal: boolean;
  onCommit: (nextQty: number) => void;
}) {
  const [draft, setDraft] = useState(() => formatQty(quantity));
  const [focused, setFocused] = useState(false);

  useEffect(() => {
    if (!focused) {
      setDraft(formatQty(quantity));
    }
  }, [quantity, focused]);

  const commitOrRevert = (raw: string) => {
    const parsed = parsePositiveQtyDraft(raw, allowDecimal);
    if (parsed !== null) {
      onCommit(parsed);
      setDraft(formatQty(parsed));
    } else {
      setDraft(formatQty(quantity));
    }
  };

  return (
    <input
      type="text"
      inputMode={allowDecimal ? 'decimal' : 'numeric'}
      aria-label="Số lượng"
      value={draft}
      onFocus={(e) => {
        setFocused(true);
        e.currentTarget.select();
      }}
      onChange={(e) => {
        const next = e.target.value;
        if (!isValidQtyDraft(next, allowDecimal)) return;
        setDraft(next);
        const parsed = parsePositiveQtyDraft(next, allowDecimal);
        if (parsed !== null) {
          onCommit(parsed);
        }
      }}
      onBlur={() => {
        setFocused(false);
        commitOrRevert(draft);
      }}
      onKeyDown={(e) => {
        if (e.key === 'Enter') {
          e.preventDefault();
          e.currentTarget.blur();
        } else if (e.key === 'Escape') {
          e.preventDefault();
          setDraft(formatQty(quantity));
          e.currentTarget.blur();
        } else if (e.key === 'ArrowUp' || e.key === 'ArrowDown') {
          e.preventDefault();
          const step = allowDecimal ? 0.1 : 1;
          const min = allowDecimal ? 0.1 : 1;
          const base = parsePositiveQtyDraft(draft, allowDecimal) ?? quantity;
          const nextVal = roundQty(
            Math.max(min, base + (e.key === 'ArrowUp' ? step : -step))
          );
          onCommit(nextVal);
          setDraft(formatQty(nextVal));
        }
      }}
      className="h-10 w-20 rounded-lg border border-slate-300 bg-white px-2 text-center text-base font-extrabold text-slate-900 tabular-nums focus:border-blue-600 focus:outline-none focus:ring-2 focus:ring-blue-600/15"
    />
  );
}
