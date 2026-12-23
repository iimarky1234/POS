import { Fragment, useDeferredValue, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  ArrowDownToLine,
  Barcode,
  Camera,
  ChevronDown,
  ChevronUp,
  ClipboardCheck,
  CloudUpload,
  Copy,
  Download,
  Edit3,
  ExternalLink,
  History,
  Image as ImageIcon,
  ListPlus,
  Loader2,
  MapPin,
  PackagePlus,
  Percent,
  Plus,
  Search,
  Star,
  Tag,
  Trash2,
  Upload,
  X,
} from 'lucide-react';
import { getBarcodeAutoSubmitDelayMs, isValidRetailBarcode } from '../../shared/barcode.ts';
import {
  DEFAULT_PRODUCT_CATEGORIES,
  computeAdjustedPrice,
  normalizeCategoryList,
} from '../../shared/bulkProducts.ts';
import {
  formatDateTimeVN,
  formatDateVN,
  formatQty,
  formatVND,
  normalizeVi,
} from '../../shared/format.ts';
import type {
  BarcodeCandidate,
  BulkPriceAdjustment,
  BulkPriceRounding,
  BulkPriceTarget,
  BulkUpdateProductsPatch,
  ProductWithDetails,
  StockAdjustmentInput,
  StockInInput,
  StockLog,
  UpsertProductInput,
} from '../../shared/types.ts';
import { api, resolveAssetUrl } from '../api.ts';
import { BulkAddProductsView } from '../components/BulkAddProductsView.tsx';
import { CameraCaptureModal, canUseLiveCamera } from '../components/CameraCaptureModal.tsx';
import { CategoryFilterBar } from '../components/CategoryFilterBar.tsx';
import { ImageLightboxModal } from '../components/ImageLightboxModal.tsx';
import { ImportProductsModal } from '../components/ImportProductsModal.tsx';
import { VndInput } from '../components/VndInput.tsx';
import { compressImageFileToDataUrl } from '../lib/imageUpload.ts';
import type { PendingProductItem } from '../lib/offlineQueue.ts';
import {
  buildProductSearchIndex,
  matchesIndexedProduct,
  useMediaQuery,
} from '../lib/productSearch.ts';
import type { ProductLocationInfo } from './StoreMapPage.tsx';

const INITIAL_VISIBLE_PRODUCTS = 48;
const LOAD_MORE_STEP = 48;

interface InventoryPageProps {
  products: ProductWithDetails[];
  categories: string[];
  customCategories: string[];
  defaultCategory: string;
  productLocations?: Record<string, ProductLocationInfo[]>;
  onFindOnMap?: (productId: string) => void;
  onProductUpdated?: (updated: ProductWithDetails) => void;
  onAddCategory: (name: string) => Promise<string>;
  onDeleteCategory: (name: string) => Promise<void>;
  onSetDefaultCategory: (name: string) => Promise<void>;
  initialFilter?: 'all' | 'expiring' | 'low';
  pendingProducts?: PendingProductItem[];
  syncingPendingProducts?: boolean;
  onRetryPendingProducts?: () => void;
  onDiscardPendingProduct?: (id: string) => Promise<void>;
  onQueueOfflineProducts?: (items: UpsertProductInput[]) => Promise<void>;
  onCreateProduct: (
    input: UpsertProductInput,
    options?: { imageDataUrl?: string; replacePendingId?: string }
  ) => Promise<{ queued: boolean; product?: ProductWithDetails } | ProductWithDetails | void>;
  onUpdateProduct: (id: string, input: UpsertProductInput) => Promise<void>;
  onDeleteProduct: (id: string) => Promise<void>;
  onBulkDelete: (ids: string[]) => Promise<void>;
  onBulkUpdate: (ids: string[], patch: BulkUpdateProductsPatch) => Promise<void>;
  onStockIn: (id: string, input: StockInInput) => Promise<void>;
  onAdjustStock: (id: string, input: StockAdjustmentInput) => Promise<void>;
  onImported: () => Promise<void>;
  onToast?: (msg: string) => void;
}

export function InventoryPage({
  products,
  categories,
  customCategories,
  defaultCategory,
  productLocations,
  onFindOnMap,
  onProductUpdated,
  onAddCategory,
  onDeleteCategory,
  onSetDefaultCategory,
  initialFilter = 'all',
  pendingProducts = [],
  syncingPendingProducts = false,
  onRetryPendingProducts,
  onDiscardPendingProduct,
  onQueueOfflineProducts,
  onCreateProduct,
  onUpdateProduct,
  onDeleteProduct,
  onBulkDelete,
  onBulkUpdate,
  onStockIn,
  onAdjustStock,
  onImported,
  onToast,
}: InventoryPageProps) {
  const isDesktop = useMediaQuery('(min-width: 768px)');
  const [tab, setTab] = useState<'all' | 'expiring' | 'low' | 'logs'>(initialFilter);
  const [selectedCategory, setSelectedCategory] = useState<string>('ALL');
  const [search, setSearch] = useState('');
  const deferredSearch = useDeferredValue(search);
  const [visibleCount, setVisibleCount] = useState(INITIAL_VISIBLE_PRODUCTS);
  const loadMoreRef = useRef<HTMLDivElement>(null);
  const [expandedId, setExpandedId] = useState<string | null>(null);
  const [stockLogs, setStockLogs] = useState<StockLog[]>([]);
  const [loadingLogs, setLoadingLogs] = useState(false);

  const [editingProduct, setEditingProduct] = useState<ProductWithDetails | 'new' | null>(null);
  const [editingPending, setEditingPending] = useState<PendingProductItem | null>(null);
  const [cloneSource, setCloneSource] = useState<ProductWithDetails | null>(null);
  const [showBulkAdd, setShowBulkAdd] = useState(false);
  const [stockInTarget, setStockInTarget] = useState<ProductWithDetails | null>(null);
  const [adjustTarget, setAdjustTarget] = useState<ProductWithDetails | null>(null);
  const [showImportModal, setShowImportModal] = useState(false);
  const [showCategoriesModal, setShowCategoriesModal] = useState(false);
  const [showBulkPriceModal, setShowBulkPriceModal] = useState(false);
  const [lightbox, setLightbox] = useState<{ url: string; title: string; subtitle?: string } | null>(null);
  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set());
  const [bulkCategory, setBulkCategory] = useState<string>(
    categories[0] || DEFAULT_PRODUCT_CATEGORIES[0]
  );
  const [bulkWorking, setBulkWorking] = useState(false);

  const effectiveBulkCategory = categories.includes(bulkCategory)
    ? bulkCategory
    : categories[0] || DEFAULT_PRODUCT_CATEGORIES[0];

  useEffect(() => {
    setSelectedIds((prev) => {
      const valid = new Set(products.map((p) => p.id));
      let changed = false;
      const next = new Set<string>();
      for (const id of prev) {
        if (valid.has(id)) next.add(id);
        else changed = true;
      }
      return changed ? next : prev;
    });
  }, [products]);

  useEffect(() => {
    setTab(initialFilter);
  }, [initialFilter]);

  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key !== 'F4' || e.ctrlKey || e.metaKey || e.altKey) return;
      if (
        showBulkAdd ||
        editingProduct ||
        editingPending ||
        stockInTarget ||
        adjustTarget ||
        showImportModal ||
        showCategoriesModal ||
        showBulkPriceModal ||
        document.querySelector('.fixed.inset-0.z-50')
      ) {
        return;
      }
      e.preventDefault();
      if (e.shiftKey) {
        setShowBulkAdd(true);
      } else {
        setCloneSource(null);
        setEditingPending(null);
        setEditingProduct('new');
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [
    showBulkAdd,
    editingProduct,
    editingPending,
    stockInTarget,
    adjustTarget,
    showImportModal,
    showCategoriesModal,
    showBulkPriceModal,
  ]);

  useEffect(() => {
    if (tab === 'logs') {
      setLoadingLogs(true);
      api
        .listStockLogs()
        .then(setStockLogs)
        .finally(() => setLoadingLogs(false));
    }
  }, [tab]);

  const productIndex = useMemo(() => buildProductSearchIndex(products), [products]);

  const expiringCount = useMemo(
    () =>
      productIndex.filter((entry) => entry.expDays !== null && entry.expDays <= 30)
        .length,
    [productIndex]
  );

  const lowStockCount = useMemo(
    () =>
      productIndex.filter(
        (entry) => entry.product.current_stock <= entry.product.min_stock
      ).length,
    [productIndex]
  );

  const tabEntries = useMemo(() => {
    return productIndex.filter((entry) => {
      if (tab === 'expiring') {
        return entry.expDays !== null && entry.expDays <= 30;
      }
      if (tab === 'low') {
        return entry.product.current_stock <= entry.product.min_stock;
      }
      return true;
    });
  }, [productIndex, tab]);

  const categoryOptionsWithCounts = useMemo(() => {
    const counts = new Map<string, number>();
    for (const entry of tabEntries) {
      const cat = entry.product.category;
      counts.set(cat, (counts.get(cat) || 0) + 1);
    }
    const allCats = normalizeCategoryList([
      ...categories,
      ...products.map((p) => p.category),
    ]);
    return allCats.map((name) => ({ name, count: counts.get(name) || 0 }));
  }, [categories, products, tabEntries]);

  useEffect(() => {
    if (
      selectedCategory !== 'ALL' &&
      !categoryOptionsWithCounts.some((c) => c.name === selectedCategory)
    ) {
      setSelectedCategory('ALL');
    }
  }, [selectedCategory, categoryOptionsWithCounts]);

  const filteredEntries = useMemo(() => {
    const rawTrimmed = deferredSearch.trim();
    const normQuery = normalizeVi(rawTrimmed);
    return tabEntries.filter((entry) => {
      if (selectedCategory !== 'ALL' && entry.product.category !== selectedCategory) {
        return false;
      }
      return matchesIndexedProduct(entry, normQuery, rawTrimmed);
    });
  }, [tabEntries, selectedCategory, deferredSearch]);

  const filteredProducts = useMemo(
    () => filteredEntries.map((entry) => entry.product),
    [filteredEntries]
  );

  useEffect(() => {
    setVisibleCount(INITIAL_VISIBLE_PRODUCTS);
  }, [deferredSearch, tab, selectedCategory]);

  const visibleEntries = useMemo(
    () => filteredEntries.slice(0, visibleCount),
    [filteredEntries, visibleCount]
  );

  const remainingProductsCount = Math.max(0, filteredEntries.length - visibleCount);

  useEffect(() => {
    if (tab === 'logs' || remainingProductsCount <= 0) return;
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
      { rootMargin: '300px' }
    );
    observer.observe(sentinel);
    return () => observer.disconnect();
  }, [tab, isDesktop, remainingProductsCount, filteredEntries.length]);

  const allFilteredSelected =
    filteredProducts.length > 0 && filteredProducts.every((p) => selectedIds.has(p.id));
  const someFilteredSelected = filteredProducts.some((p) => selectedIds.has(p.id));
  const toggleSelectAll = (checked: boolean) => {
    setSelectedIds((prev) => {
      const next = new Set(prev);
      for (const p of filteredProducts) {
        if (checked) next.add(p.id);
        else next.delete(p.id);
      }
      return next;
    });
  };
  const selectedProducts = useMemo(
    () => products.filter((p) => selectedIds.has(p.id)),
    [products, selectedIds]
  );

  const effectiveDefaultCategory =
    defaultCategory && categories.includes(defaultCategory)
      ? defaultCategory
      : categories[0] || DEFAULT_PRODUCT_CATEGORIES[0];

  if (showBulkAdd) {
    return (
      <BulkAddProductsView
        existingProducts={products}
        categories={categories}
        defaultCategory={effectiveDefaultCategory}
        onAddCategory={onAddCategory}
        onQueueOfflineProducts={onQueueOfflineProducts}
        onSaved={async (count) => {
          await onImported();
          onToast?.(`Đã thêm ${count} sản phẩm mới vào kho.`);
        }}
        onBack={() => setShowBulkAdd(false)}
      />
    );
  }

  return (
    <div className="space-y-4">
      {/* Summary / Quick Filter Strip */}
      <div className="grid grid-cols-2 gap-2 sm:gap-3 lg:grid-cols-4">
        <button
          type="button"
          onClick={() => setTab('all')}
          className={`pos-card min-w-0 rounded-xl border-l-4 p-2.5 text-left transition sm:p-4 ${
            tab === 'all'
              ? 'border-blue-500 border-l-blue-600 bg-blue-50/40'
              : 'border-slate-200 border-l-blue-500 hover:border-blue-300'
          }`}
        >
          <div className="text-[0.6875rem] font-bold uppercase leading-tight text-slate-500 sm:text-xs">
            Tổng mặt hàng
          </div>
          <div className="mt-1 text-xl font-extrabold text-slate-900 tabular-nums sm:text-2xl">
            {products.length}
          </div>
        </button>

        <button
          type="button"
          onClick={() => setTab('expiring')}
          className={`pos-card min-w-0 rounded-xl border-l-4 p-2.5 text-left transition sm:p-4 ${
            tab === 'expiring'
              ? 'border-rose-400 border-l-rose-600 bg-rose-50/50'
              : 'border-slate-200 border-l-rose-500 hover:border-rose-300'
          }`}
        >
          <div className="flex items-center justify-between gap-1 text-[0.6875rem] font-bold uppercase leading-tight text-rose-700 sm:text-xs">
            <span className="truncate">Sắp hết hạn ≤30n</span>
            <AlertTriangle className="h-3.5 w-3.5 shrink-0 text-rose-600 sm:h-4 sm:w-4" />
          </div>
          <div className="mt-1 text-xl font-extrabold text-rose-700 tabular-nums sm:text-2xl">
            {expiringCount}
          </div>
        </button>

        <button
          type="button"
          onClick={() => setTab('low')}
          className={`pos-card min-w-0 rounded-xl border-l-4 p-2.5 text-left transition sm:p-4 ${
            tab === 'low'
              ? 'border-amber-400 border-l-amber-600 bg-amber-50/50'
              : 'border-slate-200 border-l-amber-500 hover:border-amber-300'
          }`}
        >
          <div className="truncate text-[0.6875rem] font-bold uppercase leading-tight text-amber-800 sm:text-xs">
            Sắp hết / Âm kho
          </div>
          <div className="mt-1 text-xl font-extrabold text-amber-800 tabular-nums sm:text-2xl">
            {lowStockCount}
          </div>
        </button>

        <button
          type="button"
          onClick={() => setTab('logs')}
          className={`pos-card min-w-0 rounded-xl border-l-4 p-2.5 text-left transition sm:p-4 ${
            tab === 'logs'
              ? 'border-blue-500 border-l-slate-900 bg-slate-100'
              : 'border-slate-200 border-l-slate-400 hover:border-slate-300'
          }`}
        >
          <div className="flex items-center justify-between gap-1 text-[0.6875rem] font-bold uppercase leading-tight text-slate-600 sm:text-xs">
            <span className="truncate">Nhật ký kho</span>
            <History className="h-3.5 w-3.5 shrink-0 text-slate-500 sm:h-4 sm:w-4" />
          </div>
          <div className="mt-1 text-xs font-extrabold text-slate-800 sm:text-sm">
            Lịch sử nhập/xuất →
          </div>
        </button>
      </div>

      {/* Header & Actions */}
      <div className="pos-card flex flex-col gap-2.5 rounded-2xl p-2.5 sm:flex-row sm:flex-wrap sm:items-center sm:justify-between sm:gap-3 sm:p-3.5">
        <div className="no-scrollbar flex w-full items-center gap-1.5 overflow-x-auto pb-0.5 sm:w-auto sm:pb-0">
          <button
            onClick={() => setTab('all')}
            className={`shrink-0 whitespace-nowrap rounded-xl px-3 py-1.5 text-xs font-extrabold transition sm:px-3.5 sm:py-2 ${
              tab === 'all'
                ? 'bg-blue-600 text-white shadow-xs'
                : 'bg-slate-100 text-slate-700 hover:bg-slate-200'
            }`}
          >
            Tất cả ({products.length})
          </button>
          <button
            onClick={() => setTab('expiring')}
            className={`flex shrink-0 items-center gap-1 whitespace-nowrap rounded-xl px-3 py-1.5 text-xs font-extrabold transition sm:gap-1.5 sm:px-3.5 sm:py-2 ${
              tab === 'expiring'
                ? 'bg-rose-600 text-white shadow-xs'
                : 'border border-rose-200 bg-rose-50 text-rose-700 hover:bg-rose-100'
            }`}
          >
            <AlertTriangle className="h-3.5 w-3.5 shrink-0" />
            Sắp hết hạn ({expiringCount})
          </button>
          <button
            onClick={() => setTab('low')}
            className={`shrink-0 whitespace-nowrap rounded-xl px-3 py-1.5 text-xs font-extrabold transition sm:px-3.5 sm:py-2 ${
              tab === 'low'
                ? 'bg-amber-600 text-white shadow-xs'
                : 'border border-amber-200 bg-amber-50 text-amber-800 hover:bg-amber-100'
            }`}
          >
            Sắp hết / Âm ({lowStockCount})
          </button>
          <button
            onClick={() => setTab('logs')}
            className={`flex shrink-0 items-center gap-1 whitespace-nowrap rounded-xl px-3 py-1.5 text-xs font-extrabold transition sm:gap-1.5 sm:px-3.5 sm:py-2 ${
              tab === 'logs'
                ? 'bg-slate-900 text-white shadow-xs'
                : 'bg-slate-100 text-slate-700 hover:bg-slate-200'
            }`}
          >
            <History className="h-3.5 w-3.5 shrink-0" />
            Lịch sử kho
          </button>
        </div>

        <div className="flex w-full flex-col gap-1.5 sm:w-auto sm:flex-row sm:flex-wrap sm:items-center sm:gap-2">
          <div className="grid grid-cols-2 gap-1.5 sm:contents">
            <button
              onClick={() => {
                setCloneSource(null);
                setEditingProduct('new');
              }}
              title="Thêm sản phẩm mới (Phím tắt: F4)"
              className="flex items-center justify-center gap-1.5 whitespace-nowrap rounded-xl bg-blue-600 px-3 py-2 text-xs font-extrabold text-white shadow-xs transition hover:bg-blue-700 sm:order-5 sm:px-4"
            >
              <Plus className="h-4 w-4 shrink-0" />
              <span className="sm:hidden">Thêm SP</span>
              <span className="hidden sm:inline">Thêm sản phẩm (F4)</span>
            </button>
            <button
              type="button"
              onClick={() => setShowBulkAdd(true)}
              title="Bảng nhập nhanh nhiều sản phẩm (Phím tắt: Shift+F4)"
              className="flex items-center justify-center gap-1.5 whitespace-nowrap rounded-xl border border-blue-600 bg-blue-50/50 px-3 py-2 text-xs font-extrabold text-blue-700 transition hover:bg-blue-100 sm:order-4 sm:px-3.5"
            >
              <ListPlus className="h-4 w-4 shrink-0" />
              <span className="sm:hidden">Thêm nhiều</span>
              <span className="hidden sm:inline">Thêm nhiều SP (Shift+F4)</span>
            </button>
          </div>
          <div className="grid grid-cols-3 gap-1.5 sm:contents">
            <button
              type="button"
              onClick={() => setShowCategoriesModal(true)}
              className="flex items-center justify-center gap-1 whitespace-nowrap rounded-xl border border-slate-300 bg-white px-2 py-1.5 text-xs font-extrabold text-slate-700 transition hover:bg-slate-100 sm:order-1 sm:gap-1.5 sm:px-3.5 sm:py-2"
            >
              <Tag className="h-3.5 w-3.5 shrink-0 text-blue-600 sm:h-4 sm:w-4" />
              Danh mục
            </button>
            <button
              type="button"
              onClick={() => setShowImportModal(true)}
              className="flex items-center justify-center gap-1 whitespace-nowrap rounded-xl border border-slate-300 bg-white px-2 py-1.5 text-xs font-extrabold text-slate-700 transition hover:bg-slate-100 sm:order-2 sm:gap-1.5 sm:px-3.5 sm:py-2"
            >
              <Upload className="h-3.5 w-3.5 shrink-0 text-blue-600 sm:h-4 sm:w-4" />
              Nhập CSV
            </button>
            <button
              type="button"
              onClick={() => {
                void api.downloadExport('products').catch((err) => {
                  onToast?.(err instanceof Error ? err.message : 'Không thể xuất file CSV.');
                });
              }}
              className="flex items-center justify-center gap-1 whitespace-nowrap rounded-xl border border-slate-300 bg-white px-2 py-1.5 text-xs font-extrabold text-slate-700 transition hover:bg-slate-100 sm:order-3 sm:gap-1.5 sm:px-3.5 sm:py-2"
            >
              <Download className="h-3.5 w-3.5 shrink-0 sm:h-4 sm:w-4" />
              <span className="sm:hidden">Xuất CSV</span>
              <span className="hidden sm:inline">Xuất CSV (Excel)</span>
            </button>
          </div>
        </div>
      </div>

      {tab === 'logs' ? (
        <div className="overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-sm">
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-200 px-3.5 py-3 sm:px-5 sm:py-3.5">
            <h3 className="text-sm font-bold text-slate-900 sm:text-base">
              Nhật ký nhập / xuất / kiểm kho
            </h3>
            <button
              type="button"
              onClick={() => {
                void api.downloadExport('stock_logs').catch((err) => {
                  onToast?.(err instanceof Error ? err.message : 'Không thể xuất file CSV.');
                });
              }}
              className="flex shrink-0 items-center gap-1.5 whitespace-nowrap text-xs font-bold text-emerald-700 hover:underline"
            >
              <Download className="h-4 w-4" />
              Xuất file lịch sử CSV
            </button>
          </div>
          {loadingLogs ? (
            <div className="p-8 text-center text-sm text-slate-500">Đang tải lịch sử...</div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left text-sm">
                <thead className="bg-slate-50 text-xs font-bold uppercase text-slate-600">
                  <tr>
                    <th className="px-4 py-3">Thời gian</th>
                    <th className="px-4 py-3">Sản phẩm</th>
                    <th className="px-4 py-3">Loại</th>
                    <th className="px-4 py-3 text-right">Thay đổi</th>
                    <th className="px-4 py-3">Lô / HSD</th>
                    <th className="px-4 py-3">Ghi chú / Lý do</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {stockLogs.map((log) => (
                    <tr key={log.id} className="hover:bg-slate-50">
                      <td className="whitespace-nowrap px-4 py-3 text-xs text-slate-600">
                        {formatDateTimeVN(log.created_at)}
                      </td>
                      <td className="px-4 py-3 font-bold text-slate-900">{log.product_name}</td>
                      <td className="px-4 py-3">
                        <span
                          className={`rounded-md px-2 py-0.5 text-xs font-bold ${
                            log.type === 'stock_in'
                              ? 'bg-emerald-100 text-emerald-800'
                              : log.type === 'adjustment'
                                ? 'bg-amber-100 text-amber-800'
                                : log.type === 'void_sale'
                                  ? 'bg-blue-100 text-blue-800'
                                  : 'bg-slate-100 text-slate-700'
                          }`}
                        >
                          {log.type === 'stock_in'
                            ? 'Nhập hàng'
                            : log.type === 'adjustment'
                              ? 'Kiểm kho'
                              : log.type === 'void_sale'
                                ? 'Hoàn hủy đơn'
                                : 'Bán hàng'}
                        </span>
                      </td>
                      <td
                        className={`px-4 py-3 text-right font-extrabold tabular-nums ${
                          log.qty_delta >= 0 ? 'text-emerald-700' : 'text-rose-700'
                        }`}
                      >
                        {log.qty_delta >= 0 ? `+${formatQty(log.qty_delta)}` : formatQty(log.qty_delta)}
                      </td>
                      <td className="px-4 py-3 text-xs text-slate-600">
                        {log.batch_code || '-'}
                        {log.expiry_date ? ` (${formatDateVN(log.expiry_date)})` : ''}
                      </td>
                      <td className="px-4 py-3 text-xs text-slate-600">{log.reason}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      ) : (
        <>
          {pendingProducts.length > 0 && (() => {
            const hasError = pendingProducts.some((item) => item.status === 'error');
            return (
              <div
                className={`rounded-2xl border-2 p-3 sm:p-4 shadow-sm ${
                  hasError
                    ? 'border-rose-300 bg-rose-50/90'
                    : 'border-amber-300 bg-amber-50/90'
                }`}
              >
                <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
                  <div className="flex items-start gap-2.5 min-w-0">
                    <div
                      className={`mt-0.5 flex h-8 w-8 shrink-0 items-center justify-center rounded-xl ${
                        hasError
                          ? 'bg-rose-100 text-rose-700'
                          : 'bg-amber-100 text-amber-800'
                      }`}
                    >
                      {syncingPendingProducts ? (
                        <Loader2 className="h-4 w-4 animate-spin" />
                      ) : (
                        <CloudUpload className="h-4 w-4" />
                      )}
                    </div>
                    <div className="min-w-0">
                      <div
                        className={`text-sm font-extrabold ${
                          hasError ? 'text-rose-900' : 'text-amber-900'
                        }`}
                      >
                        Chờ đồng bộ lên máy chủ ({pendingProducts.length})
                      </div>
                      <p
                        className={`text-xs font-medium ${
                          hasError ? 'text-rose-800/80' : 'text-amber-800/80'
                        }`}
                      >
                        Sản phẩm tạo khi ngoại tuyến sẽ tự động đồng bộ ngay khi có mạng.
                      </p>
                    </div>
                  </div>
                  <button
                    type="button"
                    disabled={syncingPendingProducts}
                    onClick={() => onRetryPendingProducts?.()}
                    className={`flex shrink-0 items-center justify-center gap-1.5 rounded-xl px-3.5 py-2 text-xs font-extrabold text-white shadow-xs transition disabled:opacity-50 ${
                      hasError
                        ? 'bg-rose-600 hover:bg-rose-700'
                        : 'bg-amber-600 hover:bg-amber-700'
                    }`}
                  >
                    {syncingPendingProducts ? (
                      <Loader2 className="h-3.5 w-3.5 animate-spin" />
                    ) : (
                      <CloudUpload className="h-3.5 w-3.5" />
                    )}
                    {syncingPendingProducts ? 'Đang đồng bộ...' : 'Đồng bộ ngay'}
                  </button>
                </div>

                <div className="mt-3 divide-y divide-black/5 rounded-xl border border-black/10 bg-white/90">
                  {pendingProducts.map((item) => (
                    <div
                      key={item.id}
                      className="flex flex-col gap-2 p-2.5 sm:flex-row sm:items-center sm:justify-between sm:px-3"
                    >
                      <div className="flex min-w-0 items-center gap-2.5">
                        <div className="flex h-10 w-10 shrink-0 items-center justify-center overflow-hidden rounded-lg border border-slate-200 bg-slate-50">
                          {item.imageDataUrl ? (
                            <img
                              src={item.imageDataUrl}
                              alt={item.input.name}
                              className="h-full w-full object-cover"
                            />
                          ) : (
                            <ImageIcon className="h-4 w-4 text-slate-300" />
                          )}
                        </div>
                        <div className="min-w-0 flex-1">
                          <div className="flex flex-wrap items-center gap-1.5">
                            <span className="truncate text-sm font-extrabold text-slate-900">
                              {item.input.name}
                            </span>
                            {item.status === 'syncing' ? (
                              <span className="inline-flex items-center gap-1 rounded-md bg-blue-100 px-2 py-0.5 text-[0.6875rem] font-extrabold text-blue-800">
                                <Loader2 className="h-3 w-3 animate-spin" />
                                Đang đồng bộ...
                              </span>
                            ) : item.status === 'error' ? (
                              <span className="rounded-md bg-rose-100 px-2 py-0.5 text-[0.6875rem] font-extrabold text-rose-800">
                                Lỗi: {item.error || 'Không thể đồng bộ'}
                              </span>
                            ) : (
                              <span className="rounded-md bg-amber-100 px-2 py-0.5 text-[0.6875rem] font-extrabold text-amber-800">
                                Chờ mạng
                              </span>
                            )}
                          </div>
                          <div className="mt-0.5 flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs font-medium text-slate-600">
                            {item.input.barcode && (
                              <span className="font-mono text-[0.6875rem] text-slate-500">
                                {item.input.barcode}
                              </span>
                            )}
                            <span>{item.input.category}</span>
                            <span className="font-extrabold text-emerald-700 tabular-nums">
                              {formatVND(item.input.sell_price)} / {item.input.base_unit}
                            </span>
                          </div>
                        </div>
                      </div>

                      <div className="flex shrink-0 items-center justify-end gap-1.5">
                        <button
                          type="button"
                          disabled={syncingPendingProducts && item.status === 'syncing'}
                          onClick={() => {
                            setCloneSource(null);
                            setEditingPending(item);
                            setEditingProduct('new');
                          }}
                          className="inline-flex items-center gap-1 rounded-lg border border-blue-200 bg-blue-50 px-2.5 py-1.5 text-xs font-bold text-blue-700 transition hover:bg-blue-100 disabled:opacity-50"
                        >
                          <Edit3 className="h-3.5 w-3.5" />
                          Sửa &amp; thử lại
                        </button>
                        <button
                          type="button"
                          disabled={syncingPendingProducts && item.status === 'syncing'}
                          onClick={() => {
                            void onDiscardPendingProduct?.(item.id);
                          }}
                          className="inline-flex items-center gap-1 rounded-lg border border-rose-200 bg-white px-2.5 py-1.5 text-xs font-bold text-rose-700 transition hover:bg-rose-50 disabled:opacity-50"
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                          Xóa
                        </button>
                      </div>
                    </div>
                  ))}
                </div>
              </div>
            );
          })()}

          <div className="flex flex-col gap-2 sm:flex-row sm:items-center">
            <div className="relative flex-1 min-w-0">
              <Search className="pointer-events-none absolute left-4 top-1/2 h-5 w-5 -translate-y-1/2 text-slate-400" />
              <input
                type="text"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Tìm sản phẩm theo tên (không dấu), mã SKU hoặc mã vạch..."
                className="w-full rounded-xl border border-slate-300 bg-white py-2.5 pl-11 pr-4 text-sm font-semibold shadow-2xs transition focus:border-blue-600 focus:outline-none focus:ring-2 focus:ring-blue-600/15"
              />
            </div>

            <CategoryFilterBar
              value={selectedCategory}
              onChange={setSelectedCategory}
              options={categoryOptionsWithCounts}
              totalCount={tabEntries.length}
              align="right"
              className="sm:w-64 sm:shrink-0"
            />
          </div>

          {selectedIds.size > 0 && (
            <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border-2 border-blue-500 bg-blue-50 px-4 py-3 shadow-sm">
              <div className="flex items-center gap-3">
                <span className="rounded-xl bg-blue-600 px-3 py-1 text-sm font-extrabold text-white">
                  Đã chọn {selectedIds.size} sản phẩm
                </span>
                <button
                  type="button"
                  onClick={() => setSelectedIds(new Set())}
                  className="text-xs font-bold text-slate-600 underline hover:text-slate-900"
                >
                  Bỏ chọn tất cả
                </button>
              </div>

              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  disabled={bulkWorking}
                  onClick={() => setShowBulkPriceModal(true)}
                  className="flex items-center gap-1.5 rounded-xl bg-blue-600 px-3.5 py-2 text-xs font-extrabold text-white shadow-xs transition hover:bg-blue-700 disabled:opacity-50"
                >
                  <Percent className="h-3.5 w-3.5" />
                  Đổi giá theo %
                </button>

                <div className="flex items-center gap-1.5 rounded-xl border border-emerald-200 bg-white px-2.5 py-1.5">
                  <select
                    value={effectiveBulkCategory}
                    onChange={(e) => setBulkCategory(e.target.value)}
                    disabled={bulkWorking}
                    className="bg-transparent text-xs font-bold text-slate-800 focus:outline-none"
                  >
                    {categories.map((c) => (
                      <option key={c} value={c}>
                        {c}
                      </option>
                    ))}
                  </select>
                  <button
                    type="button"
                    disabled={bulkWorking}
                    onClick={async () => {
                      setBulkWorking(true);
                      try {
                        await onBulkUpdate(Array.from(selectedIds), {
                          category: effectiveBulkCategory,
                        });
                        setSelectedIds(new Set());
                      } finally {
                        setBulkWorking(false);
                      }
                    }}
                    className="rounded-lg bg-slate-900 px-2.5 py-1 text-xs font-bold text-white hover:bg-slate-800 disabled:opacity-50"
                  >
                    Đổi danh mục
                  </button>
                </div>

                <button
                  type="button"
                  disabled={bulkWorking}
                  onClick={async () => {
                    setBulkWorking(true);
                    try {
                      await onBulkUpdate(Array.from(selectedIds), { is_quick_access: true });
                      setSelectedIds(new Set());
                    } finally {
                      setBulkWorking(false);
                    }
                  }}
                  className="rounded-xl border border-amber-300 bg-amber-50 px-3 py-2 text-xs font-bold text-amber-900 hover:bg-amber-100 disabled:opacity-50"
                >
                  Bật bán nhanh
                </button>

                <button
                  type="button"
                  disabled={bulkWorking}
                  onClick={async () => {
                    setBulkWorking(true);
                    try {
                      await onBulkUpdate(Array.from(selectedIds), { is_quick_access: false });
                      setSelectedIds(new Set());
                    } finally {
                      setBulkWorking(false);
                    }
                  }}
                  className="rounded-xl border border-slate-300 bg-white px-3 py-2 text-xs font-bold text-slate-700 hover:bg-slate-100 disabled:opacity-50"
                >
                  Tắt bán nhanh
                </button>

                <button
                  type="button"
                  disabled={bulkWorking}
                  onClick={async () => {
                    if (
                      !window.confirm(
                        `Bạn có chắc muốn xóa ${selectedIds.size} sản phẩm đã chọn khỏi kho?`
                      )
                    ) {
                      return;
                    }
                    setBulkWorking(true);
                    try {
                      await onBulkDelete(Array.from(selectedIds));
                      setSelectedIds(new Set());
                    } finally {
                      setBulkWorking(false);
                    }
                  }}
                  className="flex items-center gap-1.5 rounded-xl bg-rose-600 px-3.5 py-2 text-xs font-bold text-white hover:bg-rose-700 disabled:opacity-50"
                >
                  <Trash2 className="h-3.5 w-3.5" />
                  Xóa đã chọn
                </button>
              </div>
            </div>
          )}

          <div className="pos-card overflow-hidden rounded-2xl">
            {/* Mobile Product Card List */}
            {!isDesktop && (
              <div className="space-y-2.5 p-2.5">
                {filteredProducts.length > 0 && (
                  <label className="flex cursor-pointer items-center justify-between gap-2 rounded-xl border border-slate-200 bg-slate-50 px-3 py-2 text-xs font-extrabold text-slate-700">
                    <span className="flex items-center gap-2">
                      <input
                        type="checkbox"
                        aria-label={`Chọn tất cả (${filteredProducts.length})`}
                        checked={allFilteredSelected}
                        ref={(el) => {
                          if (!el) return;
                          el.indeterminate = someFilteredSelected && !allFilteredSelected;
                        }}
                        onChange={(e) => toggleSelectAll(e.target.checked)}
                        className="h-4 w-4 cursor-pointer rounded accent-blue-600"
                      />
                      Chọn tất cả ({filteredProducts.length})
                    </span>
                    {selectedIds.size > 0 && (
                      <span className="rounded-md bg-blue-100 px-2 py-0.5 text-[0.6875rem] font-extrabold text-blue-700">
                        Đã chọn {selectedIds.size}
                      </span>
                    )}
                  </label>
                )}

                {filteredEntries.length === 0 ? (
                  <div className="rounded-xl border border-dashed border-slate-200 py-10 text-center text-sm text-slate-400">
                    Không tìm thấy sản phẩm phù hợp.
                  </div>
                ) : (
                  visibleEntries.map(({ product: p, expDays }) => {
                    const isExpiring = expDays !== null && expDays <= 30;
                    const isLow = p.current_stock <= p.min_stock;
                    const isExpanded = expandedId === p.id;
                    const isSelected = selectedIds.has(p.id);
                    const imgSrc = resolveAssetUrl(p.image_url);
                    const locs = productLocations?.[p.id] || [];

                  return (
                    <div
                      key={p.id}
                      className={`rounded-xl border p-2.5 transition ${
                        isSelected
                          ? 'border-blue-400 bg-blue-50/70'
                          : isExpiring
                            ? 'border-rose-200 bg-rose-50/50'
                            : isLow
                              ? 'border-amber-200 bg-amber-50/50'
                              : 'border-slate-200 bg-white'
                      }`}
                    >
                      {/* Top row */}
                      <div className="flex items-start gap-2">
                        <input
                          type="checkbox"
                          aria-label={`Chọn ${p.name}`}
                          checked={isSelected}
                          onChange={(e) => {
                            const checked = e.target.checked;
                            setSelectedIds((prev) => {
                              const next = new Set(prev);
                              if (checked) next.add(p.id);
                              else next.delete(p.id);
                              return next;
                            });
                          }}
                          className="mt-3 h-4 w-4 shrink-0 cursor-pointer rounded accent-blue-600"
                        />

                        {imgSrc ? (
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
                            className="h-11 w-11 shrink-0 cursor-zoom-in rounded-lg border border-slate-200 object-cover transition hover:ring-2 hover:ring-blue-400"
                          />
                        ) : (
                          <div className="flex h-11 w-11 shrink-0 items-center justify-center rounded-lg border border-slate-200 bg-slate-50 text-slate-300">
                            <ImageIcon className="h-5 w-5" />
                          </div>
                        )}

                        <div className="min-w-0 flex-1">
                          <div className="flex items-start justify-between gap-2">
                            <div className="min-w-0 flex-1 font-extrabold text-sm leading-snug text-slate-900 line-clamp-2">
                              {p.name}
                            </div>
                            <div className="shrink-0 whitespace-nowrap text-right">
                              <div className="text-sm font-extrabold text-blue-600 tabular-nums">
                                {formatVND(p.sell_price)}
                              </div>
                              <div className="text-[0.625rem] font-semibold text-slate-500">
                                /{p.base_unit}
                              </div>
                            </div>
                          </div>

                          <div className="mt-1 flex flex-wrap items-center gap-1">
                            <span className="text-[0.6875rem] font-semibold text-slate-500">
                              {p.sku}
                            </span>
                            <span className="rounded-md bg-slate-100 px-1.5 py-0.5 text-[0.625rem] font-bold text-slate-600">
                              {p.category}
                            </span>
                            {locs.map((loc, idx) => (
                              <button
                                key={`${loc.blockId}-${loc.tier}-${idx}`}
                                type="button"
                                onClick={() => onFindOnMap?.(p.id)}
                                title={`Xem trên sơ đồ: ${loc.blockName} • Tầng ${loc.tier}`}
                                className="inline-flex items-center gap-0.5 rounded-md border border-blue-200 bg-blue-50 px-1.5 py-0.5 text-[0.625rem] font-extrabold text-blue-700"
                              >
                                <MapPin className="h-2.5 w-2.5" />
                                {loc.blockCode} • T{loc.tier}
                              </button>
                            ))}
                          </div>
                        </div>
                      </div>

                      {/* Middle row: meta chips */}
                      <div className="mt-2 flex flex-wrap items-center gap-1.5">
                        <span className="rounded-md bg-slate-100 px-2 py-0.5 text-[0.6875rem] font-semibold text-slate-600 whitespace-nowrap tabular-nums">
                          Giá vốn: {formatVND(p.cost_price)}
                        </span>
                        <span
                          className={`rounded-md px-2 py-0.5 text-[0.6875rem] font-extrabold whitespace-nowrap tabular-nums ${
                            p.current_stock <= 0
                              ? 'bg-rose-100 text-rose-800'
                              : isLow
                                ? 'bg-amber-200 text-amber-900'
                                : 'bg-emerald-100 text-emerald-800'
                          }`}
                        >
                          Tồn: {formatQty(p.current_stock)} {p.base_unit}
                        </span>
                        {p.nearest_expiry_date && (
                          <span
                            className={`rounded-md px-2 py-0.5 text-[0.6875rem] font-bold whitespace-nowrap ${
                              isExpiring
                                ? 'bg-rose-200 text-rose-900'
                                : 'bg-slate-100 text-slate-600'
                            }`}
                          >
                            HSD: {formatDateVN(p.nearest_expiry_date)}
                            {expDays !== null && expDays <= 30 && (
                              <span className="ml-1">
                                ({expDays <= 0 ? 'hết hạn' : `còn ${expDays}n`})
                              </span>
                            )}
                          </span>
                        )}
                        {p.batches.length > 0 && (
                          <button
                            type="button"
                            onClick={() => setExpandedId(isExpanded ? null : p.id)}
                            className="inline-flex items-center gap-0.5 rounded-md border border-slate-200 bg-white px-2 py-0.5 text-[0.6875rem] font-bold text-slate-700"
                          >
                            {isExpanded ? (
                              <ChevronUp className="h-3 w-3" />
                            ) : (
                              <ChevronDown className="h-3 w-3" />
                            )}
                            {p.batches.length} lô
                          </button>
                        )}
                      </div>

                      {isExpanded && (
                        <div className="mt-2 space-y-1.5 rounded-lg border border-slate-200 bg-slate-50/80 p-2">
                          {p.units.length > 0 && (
                            <div className="space-y-1">
                              <div className="text-[0.625rem] font-bold uppercase text-slate-500">
                                Đơn vị quy đổi
                              </div>
                              {p.units.map((u) => (
                                <div
                                  key={u.id}
                                  className="flex items-center justify-between gap-2 rounded-md border border-slate-200 bg-white px-2 py-1 text-[0.6875rem]"
                                >
                                  <span className="font-bold text-slate-800">
                                    1 {u.unit_name} = {u.conversion_rate} {p.base_unit}
                                  </span>
                                  <span className="shrink-0 whitespace-nowrap font-extrabold text-emerald-700 tabular-nums">
                                    {formatVND(u.sell_price)}
                                  </span>
                                </div>
                              ))}
                            </div>
                          )}
                          <div className="space-y-1">
                            <div className="text-[0.625rem] font-bold uppercase text-slate-500">
                              Các lô còn tồn (FEFO)
                            </div>
                            {p.batches.map((b) => (
                              <div
                                key={b.id}
                                className="flex items-center justify-between gap-2 rounded-md border border-slate-200 bg-white px-2 py-1 text-[0.6875rem]"
                              >
                                <div className="min-w-0 truncate">
                                  <span className="font-bold text-slate-800">{b.batch_code}</span>
                                  <span className="ml-1.5 text-slate-500">
                                    {b.expiry_date ? formatDateVN(b.expiry_date) : 'Không HSD'}
                                  </span>
                                </div>
                                <span className="shrink-0 whitespace-nowrap font-bold text-slate-900 tabular-nums">
                                  Còn {formatQty(b.remaining_qty)} {p.base_unit}
                                </span>
                              </div>
                            ))}
                          </div>
                        </div>
                      )}

                      {/* Bottom row: actions */}
                      <div className="mt-2 flex items-center gap-1.5 border-t border-slate-100 pt-2">
                        <button
                          type="button"
                          onClick={() => setStockInTarget(p)}
                          className="flex min-h-9 flex-1 items-center justify-center gap-1 whitespace-nowrap rounded-lg bg-emerald-100 px-2 text-xs font-extrabold text-emerald-800 active:bg-emerald-200"
                        >
                          <ArrowDownToLine className="h-3.5 w-3.5 shrink-0" />
                          Nhập
                        </button>
                        <button
                          type="button"
                          onClick={() => setAdjustTarget(p)}
                          className="flex min-h-9 flex-1 items-center justify-center gap-1 whitespace-nowrap rounded-lg bg-amber-100 px-2 text-xs font-extrabold text-amber-900 active:bg-amber-200"
                        >
                          <ClipboardCheck className="h-3.5 w-3.5 shrink-0" />
                          Kiểm
                        </button>
                        {onFindOnMap && (
                          <button
                            type="button"
                            onClick={() => onFindOnMap(p.id)}
                            title="Sơ đồ"
                            aria-label={`Tìm ${p.name} trên sơ đồ`}
                            className="flex min-h-9 min-w-9 shrink-0 items-center justify-center rounded-lg bg-blue-50 text-blue-700 active:bg-blue-100"
                          >
                            <MapPin className="h-4 w-4" />
                          </button>
                        )}
                        <button
                          type="button"
                          onClick={() => {
                            setCloneSource(p);
                            setEditingProduct('new');
                          }}
                          title="Nhân bản"
                          aria-label={`Nhân bản ${p.name}`}
                          className="flex min-h-9 min-w-9 shrink-0 items-center justify-center rounded-lg bg-slate-100 text-slate-700 active:bg-blue-100"
                        >
                          <Copy className="h-4 w-4" />
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            setCloneSource(null);
                            setEditingProduct(p);
                          }}
                          title="Sửa"
                          aria-label={`Sửa ${p.name}`}
                          className="flex min-h-9 min-w-9 shrink-0 items-center justify-center rounded-lg bg-slate-100 text-slate-700 active:bg-slate-200"
                        >
                          <Edit3 className="h-4 w-4" />
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            if (window.confirm(`Xóa sản phẩm "${p.name}"?`)) {
                              onDeleteProduct(p.id);
                            }
                          }}
                          title="Xóa"
                          aria-label={`Xóa ${p.name}`}
                          className="flex min-h-9 min-w-9 shrink-0 items-center justify-center rounded-lg bg-slate-100 text-rose-600 active:bg-rose-100"
                        >
                          <Trash2 className="h-4 w-4" />
                        </button>
                      </div>
                    </div>
                  );
                })
                )}
              </div>
            )}

            {/* Desktop Table */}
            {isDesktop && (
              <div className="pos-scroll overflow-x-auto">
                <table className="w-full text-left text-sm">
                  <thead className="border-b border-slate-200 bg-slate-50 text-xs font-bold uppercase tracking-wider text-slate-500">
                    <tr>
                      <th className="w-10 px-4 py-3.5">
                        <input
                          type="checkbox"
                          aria-label="Chọn tất cả sản phẩm đang hiển thị"
                          checked={allFilteredSelected}
                          ref={(el) => {
                            if (!el) return;
                            el.indeterminate = someFilteredSelected && !allFilteredSelected;
                          }}
                          onChange={(e) => toggleSelectAll(e.target.checked)}
                          className="h-4 w-4 cursor-pointer rounded accent-blue-600"
                        />
                      </th>
                      <th className="px-4 py-3.5">Sản phẩm</th>
                      <th className="px-4 py-3.5">Danh mục</th>
                      <th className="px-4 py-3.5 text-right">Giá vốn</th>
                      <th className="px-4 py-3.5 text-right">Giá bán</th>
                      <th className="px-4 py-3.5 text-right">Tồn kho</th>
                      <th className="px-4 py-3.5">HSD gần nhất</th>
                      <th className="px-4 py-3.5 text-right">Thao tác</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {visibleEntries.map(({ product: p, expDays }) => {
                      const isExpiring = expDays !== null && expDays <= 30;
                      const isLow = p.current_stock <= p.min_stock;
                      const isExpanded = expandedId === p.id;
                      const isSelected = selectedIds.has(p.id);
                      const imgSrc = resolveAssetUrl(p.image_url);
                      const locs = productLocations?.[p.id] || [];

                    return (
                      <Fragment key={p.id}>
                        <tr
                          className={`transition ${
                            isSelected
                              ? 'bg-blue-50/70 hover:bg-blue-50'
                              : isExpiring
                                ? 'bg-rose-50/50 hover:bg-rose-50/80'
                                : isLow
                                  ? 'bg-amber-50/50 hover:bg-amber-50/80'
                                  : 'hover:bg-blue-50/30'
                          }`}
                        >
                          <td className="px-4 py-3">
                            <input
                              type="checkbox"
                              aria-label={`Chọn ${p.name}`}
                              checked={isSelected}
                              onChange={(e) => {
                                const checked = e.target.checked;
                                setSelectedIds((prev) => {
                                  const next = new Set(prev);
                                  if (checked) next.add(p.id);
                                  else next.delete(p.id);
                                  return next;
                                });
                              }}
                              className="h-4 w-4 cursor-pointer rounded accent-blue-600"
                            />
                          </td>
                          <td className="px-4 py-3">
                            <button
                              type="button"
                              onClick={() => setExpandedId(isExpanded ? null : p.id)}
                              className="flex items-start gap-2.5 text-left"
                            >
                              {isExpanded ? (
                                <ChevronUp className="mt-2.5 h-4 w-4 shrink-0 text-slate-400" />
                              ) : (
                                <ChevronDown className="mt-2.5 h-4 w-4 shrink-0 text-slate-400" />
                              )}
                              {imgSrc ? (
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
                                  className="h-10 w-10 shrink-0 cursor-zoom-in rounded-lg border border-slate-200 object-cover transition hover:ring-2 hover:ring-blue-400"
                                />
                              ) : (
                                <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-lg border border-slate-200 bg-slate-50 text-slate-300">
                                  <ImageIcon className="h-4 w-4" />
                                </div>
                              )}
                              <div className="min-w-0">
                                <div className="font-bold text-slate-900">{p.name}</div>
                                <div className="text-xs text-slate-500">
                                  {p.sku}
                                  {p.barcode ? ` • ${p.barcode}` : ' • Không mã vạch'}
                                  {p.units.length > 0 && ` • ${p.units.length} ĐV quy đổi`}
                                </div>
                                {locs.length > 0 && (
                                  <div className="mt-1 flex flex-wrap gap-1">
                                    {locs.map((loc, idx) => (
                                      <span
                                        key={`${loc.blockId}-${loc.tier}-${idx}`}
                                        role="button"
                                        tabIndex={0}
                                        onClick={(e) => {
                                          e.stopPropagation();
                                          onFindOnMap?.(p.id);
                                        }}
                                        onKeyDown={(e) => {
                                          if (e.key === 'Enter' || e.key === ' ') {
                                            e.stopPropagation();
                                            e.preventDefault();
                                            onFindOnMap?.(p.id);
                                          }
                                        }}
                                        title={`Xem trên sơ đồ: ${loc.blockName} • Tầng ${loc.tier}`}
                                        className="inline-flex items-center gap-0.5 rounded-md border border-blue-200 bg-blue-50 px-1.5 py-0.5 text-[0.6875rem] font-extrabold text-blue-700 hover:bg-blue-100"
                                      >
                                        <MapPin className="h-2.5 w-2.5" />
                                        {loc.blockCode} • T{loc.tier}
                                      </span>
                                    ))}
                                  </div>
                                )}
                              </div>
                            </button>
                          </td>
                          <td className="px-4 py-3 text-xs font-semibold text-slate-600">
                            {p.category}
                          </td>
                          <td className="px-4 py-3 text-right font-semibold text-slate-700 tabular-nums">
                            {formatVND(p.cost_price)}
                          </td>
                          <td className="px-4 py-3 text-right font-extrabold text-blue-700 tabular-nums">
                            {formatVND(p.sell_price)}
                            <span className="text-xs font-normal text-slate-500">/{p.base_unit}</span>
                          </td>
                          <td className="px-4 py-3 text-right">
                            <span
                              className={`inline-block rounded-lg px-2.5 py-1 text-xs font-extrabold tabular-nums ${
                                p.current_stock <= 0
                                  ? 'bg-orange-100 text-orange-800'
                                  : isLow
                                    ? 'bg-amber-200 text-amber-900'
                                    : 'bg-slate-100 text-slate-800'
                              }`}
                            >
                              {formatQty(p.current_stock)} {p.base_unit}
                            </span>
                          </td>
                          <td className="px-4 py-3">
                            {p.nearest_expiry_date ? (
                              <span
                                className={`inline-block rounded-lg px-2 py-1 text-xs font-bold ${
                                  isExpiring
                                    ? 'bg-rose-200 text-rose-900'
                                    : 'text-slate-700'
                                }`}
                              >
                                {formatDateVN(p.nearest_expiry_date)}
                                {expDays !== null && expDays <= 30 && (
                                  <span className="ml-1">
                                    ({expDays <= 0 ? 'Đã hết hạn' : `còn ${expDays} ngày`})
                                  </span>
                                )}
                              </span>
                            ) : (
                              <span className="text-xs text-slate-400">Không có HSD</span>
                            )}
                          </td>
                          <td className="px-4 py-3">
                            <div className="flex items-center justify-end gap-1.5">
                              <button
                                type="button"
                                onClick={() => setStockInTarget(p)}
                                className="flex items-center gap-1 rounded-lg bg-emerald-100 px-2.5 py-1.5 text-xs font-bold text-emerald-800 hover:bg-emerald-200"
                              >
                                <ArrowDownToLine className="h-3.5 w-3.5" />
                                Nhập
                              </button>
                              <button
                                type="button"
                                onClick={() => setAdjustTarget(p)}
                                className="flex items-center gap-1 rounded-lg bg-amber-100 px-2.5 py-1.5 text-xs font-bold text-amber-900 hover:bg-amber-200"
                              >
                                <ClipboardCheck className="h-3.5 w-3.5" />
                                Kiểm
                              </button>
                              {onFindOnMap && (
                                <button
                                  type="button"
                                  onClick={() => onFindOnMap(p.id)}
                                  className="rounded-lg bg-blue-50 p-1.5 text-blue-700 hover:bg-blue-100"
                                  title="Tìm trên sơ đồ"
                                >
                                  <MapPin className="h-4 w-4" />
                                </button>
                              )}
                              <button
                                type="button"
                                onClick={() => {
                                  setCloneSource(p);
                                  setEditingProduct('new');
                                }}
                                className="rounded-lg bg-slate-100 p-1.5 text-slate-700 hover:bg-blue-100 hover:text-blue-700"
                                title="Nhân bản sản phẩm"
                              >
                                <Copy className="h-4 w-4" />
                              </button>
                              <button
                                type="button"
                                onClick={() => {
                                  setCloneSource(null);
                                  setEditingProduct(p);
                                }}
                                className="rounded-lg bg-slate-100 p-1.5 text-slate-700 hover:bg-slate-200"
                                title="Sửa sản phẩm"
                              >
                                <Edit3 className="h-4 w-4" />
                              </button>
                              <button
                                type="button"
                                onClick={() => {
                                  if (window.confirm(`Xóa sản phẩm "${p.name}"?`)) {
                                    onDeleteProduct(p.id);
                                  }
                                }}
                                className="rounded-lg bg-slate-100 p-1.5 text-rose-600 hover:bg-rose-100"
                                title="Xóa"
                              >
                                <Trash2 className="h-4 w-4" />
                              </button>
                            </div>
                          </td>
                        </tr>

                        {isExpanded && (
                          <tr className="bg-slate-50/80">
                            <td colSpan={8} className="px-6 py-4">
                              <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
                                <div>
                                  <h4 className="mb-2 text-xs font-bold uppercase text-slate-600">
                                    Đơn vị quy đổi
                                  </h4>
                                  {p.units.length === 0 ? (
                                    <p className="text-xs text-slate-400">Chỉ bán theo đơn vị cơ bản ({p.base_unit})</p>
                                  ) : (
                                    <div className="space-y-1.5">
                                      {p.units.map((u) => (
                                        <div
                                          key={u.id}
                                          className="flex items-center justify-between rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs"
                                        >
                                          <span className="font-bold text-slate-800">
                                            1 {u.unit_name} = {u.conversion_rate} {p.base_unit}
                                          </span>
                                          <span className="font-extrabold text-emerald-700">
                                            {formatVND(u.sell_price)}
                                          </span>
                                        </div>
                                      ))}
                                    </div>
                                  )}
                                </div>

                                <div>
                                  <h4 className="mb-2 text-xs font-bold uppercase text-slate-600">
                                    Các lô hàng còn tồn (FEFO - Xuất hết hạn trước)
                                  </h4>
                                  {p.batches.length === 0 ? (
                                    <p className="text-xs text-slate-400">Không có lô còn tồn.</p>
                                  ) : (
                                    <div className="space-y-1.5">
                                      {p.batches.map((b) => (
                                        <div
                                          key={b.id}
                                          className="flex items-center justify-between rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs"
                                        >
                                          <div>
                                            <span className="font-bold text-slate-800">{b.batch_code}</span>
                                            <span className="ml-2 text-slate-500">
                                              HSD: {b.expiry_date ? formatDateVN(b.expiry_date) : 'Không'}
                                            </span>
                                          </div>
                                          <div className="font-bold text-slate-900">
                                            Còn {formatQty(b.remaining_qty)} {p.base_unit}
                                          </div>
                                        </div>
                                      ))}
                                    </div>
                                  )}
                                </div>
                              </div>
                            </td>
                          </tr>
                        )}
                      </Fragment>
                    );
                  })}
                  </tbody>
                </table>
              </div>
            )}

            {remainingProductsCount > 0 && (
              <div
                ref={loadMoreRef}
                className="flex justify-center border-t border-slate-100 bg-slate-50/60 px-4 py-3"
              >
                <button
                  type="button"
                  onClick={() =>
                    setVisibleCount((prev) =>
                      Math.min(prev + LOAD_MORE_STEP, filteredEntries.length)
                    )
                  }
                  className="rounded-xl border border-slate-300 bg-white px-4 py-2 text-xs font-extrabold text-slate-700 shadow-2xs transition hover:border-blue-400 hover:bg-blue-50 hover:text-blue-700"
                >
                  Hiển thị thêm (còn {remainingProductsCount} sản phẩm)
                </button>
              </div>
            )}
          </div>
        </>
      )}

      {(editingProduct || editingPending) && (
        <ProductFormModal
          product={editingProduct && editingProduct !== 'new' ? editingProduct : null}
          initialTemplate={editingProduct === 'new' && !editingPending ? cloneSource : null}
          pendingSource={editingPending}
          existingProducts={products}
          categories={categories}
          defaultCategory={effectiveDefaultCategory}
          savedDefaultCategory={defaultCategory}
          onAddCategory={onAddCategory}
          onSetDefaultCategory={onSetDefaultCategory}
          onProductUpdated={onProductUpdated}
          onToast={onToast}
          onSave={async (input, options) => {
            if (!editingProduct || editingProduct === 'new') {
              const result = await onCreateProduct(input, options);
              setEditingProduct(null);
              setEditingPending(null);
              setCloneSource(null);
              return result;
            }
            await onUpdateProduct(editingProduct.id, input);
            setEditingProduct(null);
            setEditingPending(null);
            setCloneSource(null);
            return undefined;
          }}
          onClose={() => {
            setEditingProduct(null);
            setEditingPending(null);
            setCloneSource(null);
          }}
        />
      )}

      {showCategoriesModal && (
        <ManageCategoriesModal
          categories={categories}
          customCategories={customCategories}
          defaultCategory={effectiveDefaultCategory}
          products={products}
          onAddCategory={onAddCategory}
          onDeleteCategory={onDeleteCategory}
          onSetDefaultCategory={onSetDefaultCategory}
          onClose={() => setShowCategoriesModal(false)}
        />
      )}

      {showImportModal && (
        <ImportProductsModal
          onImported={onImported}
          onClose={() => setShowImportModal(false)}
        />
      )}

      {stockInTarget && (
        <StockInModal
          product={stockInTarget}
          onConfirm={async (input) => {
            await onStockIn(stockInTarget.id, input);
            setStockInTarget(null);
          }}
          onClose={() => setStockInTarget(null)}
        />
      )}

      {adjustTarget && (
        <StockAdjustModal
          product={adjustTarget}
          onConfirm={async (input) => {
            await onAdjustStock(adjustTarget.id, input);
            setAdjustTarget(null);
          }}
          onClose={() => setAdjustTarget(null)}
        />
      )}

      {showBulkPriceModal && selectedProducts.length > 0 && (
        <BulkPriceModal
          products={selectedProducts}
          onApply={async (adjustment) => {
            setBulkWorking(true);
            try {
              await onBulkUpdate(Array.from(selectedIds), {
                price_adjustment: adjustment,
              });
              setSelectedIds(new Set());
              setShowBulkPriceModal(false);
            } finally {
              setBulkWorking(false);
            }
          }}
          onClose={() => setShowBulkPriceModal(false)}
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

const BULK_PRICE_TARGET_OPTIONS: Array<{ value: BulkPriceTarget; label: string }> = [
  { value: 'sell_price', label: 'Giá bán' },
  { value: 'cost_price', label: 'Giá vốn' },
  { value: 'both', label: 'Cả vốn & bán' },
  { value: 'sell_from_cost', label: 'Bán = Vốn + %' },
];

const BULK_PRICE_ROUNDING_OPTIONS: Array<{ value: BulkPriceRounding; label: string }> = [
  { value: 500, label: '500 ₫' },
  { value: 1000, label: '1.000 ₫' },
  { value: 100, label: '100 ₫' },
  { value: 1, label: '1 ₫' },
];

function BulkPriceModal({
  products,
  onApply,
  onClose,
}: {
  products: ProductWithDetails[];
  onApply: (adjustment: BulkPriceAdjustment) => Promise<void>;
  onClose: () => void;
}) {
  const [target, setTarget] = useState<BulkPriceTarget>('sell_price');
  const [percentInput, setPercentInput] = useState<string>('5');
  const [rounding, setRounding] = useState<BulkPriceRounding>(500);
  const [includeUnits, setIncludeUnits] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');

  const trimmedPercent = percentInput.trim().replace(',', '.');
  const parsedPercent = trimmedPercent === '' ? Number.NaN : Number(trimmedPercent);
  const minPercent = target === 'sell_from_cost' ? 0 : -99;
  const maxPercent = 1000;
  const isPercentValid =
    Number.isFinite(parsedPercent) &&
    parsedPercent >= minPercent &&
    parsedPercent <= maxPercent;

  const handleSelectTarget = (nextTarget: BulkPriceTarget) => {
    setTarget(nextTarget);
    setError('');
    const current = Number(percentInput.trim().replace(',', '.'));
    if (nextTarget === 'sell_from_cost') {
      if (!Number.isFinite(current) || current < 0 || percentInput.trim() === '5') {
        setPercentInput('10');
      }
    } else if (percentInput.trim() === '10' && target === 'sell_from_cost') {
      setPercentInput('5');
    }
  };

  const renderDeltaBadge = (oldPrice: number, newPrice: number, keepLabel = 'Giữ nguyên') => {
    const delta = newPrice - oldPrice;
    if (delta > 0) {
      return (
        <span className="shrink-0 whitespace-nowrap rounded-md bg-emerald-100 px-1.5 py-0.5 text-[0.6875rem] font-extrabold text-emerald-800 tabular-nums">
          +{formatVND(delta)}
        </span>
      );
    }
    if (delta < 0) {
      return (
        <span className="shrink-0 whitespace-nowrap rounded-md bg-rose-100 px-1.5 py-0.5 text-[0.6875rem] font-extrabold text-rose-800 tabular-nums">
          -{formatVND(Math.abs(delta))}
        </span>
      );
    }
    return (
      <span className="shrink-0 whitespace-nowrap rounded-md bg-slate-100 px-1.5 py-0.5 text-[0.6875rem] font-bold text-slate-600">
        {keepLabel}
      </span>
    );
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!isPercentValid) return;
    setError('');
    setSaving(true);
    try {
      await onApply({
        target,
        percent: parsedPercent,
        rounding,
        include_units: includeUnits,
      });
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Không thể cập nhật giá hàng loạt.');
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-end justify-center bg-slate-900/50 p-0 backdrop-blur-[2px] sm:items-center sm:p-4">
      <div className="flex max-h-[92dvh] w-full max-w-2xl flex-col overflow-hidden rounded-t-2xl border border-slate-200 bg-white shadow-2xl sm:max-h-[88vh] sm:rounded-2xl">
        {/* Compact Sticky Header */}
        <div className="flex shrink-0 items-center justify-between border-b border-slate-200 bg-white px-3.5 py-2.5 sm:px-6 sm:py-3.5">
          <div className="flex min-w-0 items-center gap-2.5">
            <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-xl bg-blue-50 text-blue-600 sm:h-9 sm:w-9">
              <Percent className="h-4 w-4 sm:h-5 sm:w-5" />
            </div>
            <div className="min-w-0">
              <h2 className="truncate text-sm font-extrabold text-slate-900 sm:text-lg">
                Đổi giá hàng loạt theo %
              </h2>
              <p className="truncate text-[0.6875rem] font-medium text-slate-500 sm:text-xs">
                Đang áp dụng cho {products.length} sản phẩm đã chọn
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Đóng"
            className="shrink-0 rounded-lg p-1.5 text-slate-400 hover:bg-slate-100"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        <form onSubmit={handleSubmit} className="flex min-h-0 flex-1 flex-col">
          {/* Single Scrolling Container for Controls + Preview */}
          <div className="pos-scroll flex-1 overflow-y-auto">
            {/* Controls */}
            <div className="space-y-3 border-b border-slate-200 bg-slate-50/70 px-3.5 py-3 sm:space-y-3.5 sm:px-6 sm:py-4">
              {/* Target Selector */}
              <div>
                <div className="mb-1.5 text-xs font-bold text-slate-600">Áp dụng cho</div>
                <div className="grid grid-cols-2 gap-1.5 sm:grid-cols-4">
                  {BULK_PRICE_TARGET_OPTIONS.map((opt) => (
                    <button
                      key={opt.value}
                      type="button"
                      onClick={() => handleSelectTarget(opt.value)}
                      className={`min-h-10 rounded-xl px-2.5 py-2 text-xs font-extrabold transition ${
                        target === opt.value
                          ? 'bg-blue-600 text-white shadow-xs'
                          : 'border border-slate-200 bg-white text-slate-700 hover:bg-slate-100'
                      }`}
                    >
                      {opt.label}
                    </button>
                  ))}
                </div>
              </div>

              {/* Percent + Rounding Row */}
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-12">
                <div className="sm:col-span-6">
                  <label className="mb-1 block text-xs font-bold text-slate-600">
                    {target === 'sell_from_cost' ? 'Tỷ lệ lợi nhuận (%)' : 'Mức thay đổi (%)'}
                  </label>
                  <div className="relative">
                    <input
                      type="text"
                      inputMode="decimal"
                      autoFocus
                      value={percentInput}
                      onChange={(e) => {
                        setPercentInput(e.target.value);
                        if (error) setError('');
                      }}
                      placeholder={target === 'sell_from_cost' ? 'VD: 10' : 'VD: 5 hoặc -10'}
                      className="w-full rounded-xl border border-slate-300 bg-white py-2.5 pl-3.5 pr-9 text-base font-extrabold text-slate-900 focus:border-blue-600 focus:outline-none focus:ring-2 focus:ring-blue-600/15 tabular-nums"
                    />
                    <span className="pointer-events-none absolute right-3.5 top-1/2 -translate-y-1/2 text-sm font-extrabold text-slate-400">
                      %
                    </span>
                  </div>
                  <p className="mt-1 text-[0.6875rem] font-medium text-slate-500">
                    {target === 'sell_from_cost'
                      ? 'Nhập tỷ lệ lợi nhuận % tính trên giá vốn (VD: 15)'
                      : 'Số dương để tăng (VD: 5), số âm để giảm (VD: -10)'}
                  </p>
                </div>

                <div className="sm:col-span-6">
                  <div className="mb-1 text-xs font-bold text-slate-600">Làm tròn đến</div>
                  <div className="grid grid-cols-4 gap-1.5">
                    {BULK_PRICE_ROUNDING_OPTIONS.map((opt) => (
                      <button
                        key={opt.value}
                        type="button"
                        onClick={() => setRounding(opt.value)}
                        className={`min-h-10 rounded-xl px-1 py-2 text-xs font-extrabold transition tabular-nums ${
                          rounding === opt.value
                            ? 'bg-slate-900 text-white shadow-xs'
                            : 'border border-slate-200 bg-white text-slate-700 hover:bg-slate-100'
                        }`}
                      >
                        {opt.label}
                      </button>
                    ))}
                  </div>
                </div>
              </div>

              {/* Include units checkbox */}
              {target !== 'cost_price' && (
                <label className="flex min-h-10 cursor-pointer items-center gap-2.5 rounded-xl border border-slate-200 bg-white px-3 py-2 text-xs font-bold text-slate-700 active:bg-slate-50">
                  <input
                    type="checkbox"
                    checked={includeUnits}
                    onChange={(e) => setIncludeUnits(e.target.checked)}
                    className="h-4 w-4 shrink-0 rounded accent-blue-600"
                  />
                  <span>Cập nhật luôn giá các đơn vị quy đổi (Thùng, Lốc, Cuộn...)</span>
                </label>
              )}

              {!isPercentValid && trimmedPercent !== '' && (
                <div className="rounded-lg border border-rose-200 bg-rose-50 px-3 py-2 text-xs font-semibold text-rose-700">
                  {target === 'sell_from_cost'
                    ? 'Vui lòng nhập tỷ lệ % hợp lệ từ 0% đến 1000%.'
                    : 'Vui lòng nhập % hợp lệ từ -99% đến 1000%.'}
                </div>
              )}

              {error && (
                <div className="rounded-lg border border-rose-200 bg-rose-50 px-3 py-2 text-xs font-semibold text-rose-700">
                  {error}
                </div>
              )}
            </div>

            {/* Live Preview */}
            <div className="px-3.5 py-3 sm:px-6">
              <div className="mb-2 flex items-center justify-between gap-2">
                <span className="text-xs font-bold uppercase tracking-wider text-slate-500">
                  Xem trước ({products.length})
                </span>
                {isPercentValid && (
                  <span className="shrink-0 text-[0.6875rem] font-bold text-slate-500">
                    Làm tròn {formatVND(rounding)}
                  </span>
                )}
              </div>

              <div className="space-y-2">
                {products.map((p) => {
                  const nextSell =
                    !isPercentValid
                      ? p.sell_price
                      : target === 'sell_price' || target === 'both'
                        ? p.sell_price > 0
                          ? computeAdjustedPrice(p.sell_price, parsedPercent, rounding)
                          : p.sell_price
                        : target === 'sell_from_cost'
                          ? p.cost_price > 0
                            ? computeAdjustedPrice(p.cost_price, parsedPercent, rounding)
                            : p.sell_price
                          : p.sell_price;

                  const nextCost =
                    !isPercentValid
                      ? p.cost_price
                      : target === 'cost_price' || target === 'both'
                        ? p.cost_price > 0
                          ? computeAdjustedPrice(p.cost_price, parsedPercent, rounding)
                          : p.cost_price
                        : p.cost_price;

                  const showUnitsPreview =
                    includeUnits && target !== 'cost_price' && p.units.length > 0;

                  return (
                    <div
                      key={p.id}
                      className="space-y-2 rounded-xl border border-slate-200 bg-white p-3"
                    >
                      <div className="min-w-0">
                        <div className="truncate text-sm font-bold text-slate-900">{p.name}</div>
                        <div className="text-[0.6875rem] font-semibold text-slate-500">
                          {p.sku} • /{p.base_unit}
                          {target === 'sell_from_cost' && (
                            <span className="ml-1.5">• Giá vốn: {formatVND(p.cost_price)}</span>
                          )}
                        </div>
                      </div>

                      {target !== 'both' ? (
                        <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg bg-slate-50 px-2.5 py-1.5 text-xs tabular-nums">
                          {target === 'cost_price' ? (
                            <>
                              <div className="flex min-w-0 flex-wrap items-center gap-1.5">
                                <span className="text-[0.6875rem] font-semibold text-slate-500">
                                  Vốn:
                                </span>
                                <span className="text-slate-500 line-through">
                                  {formatVND(p.cost_price)}
                                </span>
                                <span className="text-slate-400">→</span>
                                <span className="font-extrabold text-slate-900">
                                  {formatVND(nextCost)}
                                </span>
                              </div>
                              {renderDeltaBadge(p.cost_price, nextCost)}
                            </>
                          ) : (
                            <>
                              <div className="flex min-w-0 flex-wrap items-center gap-1.5">
                                <span className="text-[0.6875rem] font-semibold text-slate-500">
                                  Bán:
                                </span>
                                <span className="text-slate-500 line-through">
                                  {formatVND(p.sell_price)}
                                </span>
                                <span className="text-slate-400">→</span>
                                <span className="font-extrabold text-blue-700">
                                  {formatVND(nextSell)}
                                </span>
                              </div>
                              {renderDeltaBadge(
                                p.sell_price,
                                nextSell,
                                target === 'sell_from_cost' && p.cost_price <= 0
                                  ? 'Vốn 0'
                                  : 'Giữ nguyên'
                              )}
                            </>
                          )}
                        </div>
                      ) : (
                        <div className="space-y-1.5 rounded-lg bg-slate-50 px-2.5 py-1.5 text-xs tabular-nums">
                          <div className="flex flex-wrap items-center justify-between gap-1.5">
                            <div className="flex min-w-0 flex-wrap items-center gap-1.5">
                              <span className="text-[0.6875rem] font-semibold text-slate-500">
                                Bán:
                              </span>
                              <span className="text-slate-500 line-through">
                                {formatVND(p.sell_price)}
                              </span>
                              <span className="text-slate-400">→</span>
                              <span className="font-extrabold text-blue-700">
                                {formatVND(nextSell)}
                              </span>
                            </div>
                            {renderDeltaBadge(p.sell_price, nextSell)}
                          </div>
                          <div className="flex flex-wrap items-center justify-between gap-1.5">
                            <div className="flex min-w-0 flex-wrap items-center gap-1.5">
                              <span className="text-[0.6875rem] font-semibold text-slate-500">
                                Vốn:
                              </span>
                              <span className="text-slate-500 line-through">
                                {formatVND(p.cost_price)}
                              </span>
                              <span className="text-slate-400">→</span>
                              <span className="font-extrabold text-slate-900">
                                {formatVND(nextCost)}
                              </span>
                            </div>
                            {renderDeltaBadge(p.cost_price, nextCost)}
                          </div>
                        </div>
                      )}

                      {showUnitsPreview && (
                        <div className="space-y-1.5 border-l-2 border-blue-200 pl-2.5">
                          {p.units.map((u) => {
                            const nextUnitSell = !isPercentValid
                              ? u.sell_price
                              : target === 'sell_from_cost'
                                ? p.cost_price > 0
                                  ? computeAdjustedPrice(
                                      p.cost_price * u.conversion_rate,
                                      parsedPercent,
                                      rounding
                                    )
                                  : u.sell_price
                                : u.sell_price > 0
                                  ? computeAdjustedPrice(u.sell_price, parsedPercent, rounding)
                                  : u.sell_price;

                            return (
                              <div
                                key={u.id}
                                className="flex flex-col gap-0.5 text-[0.6875rem] tabular-nums sm:flex-row sm:items-center sm:justify-between"
                              >
                                <span className="font-semibold text-slate-600">
                                  {u.unit_name} ({u.conversion_rate} {p.base_unit})
                                </span>
                                <div className="flex flex-wrap items-center gap-1.5">
                                  <span className="text-slate-400 line-through">
                                    {formatVND(u.sell_price)}
                                  </span>
                                  <span className="text-slate-400">→</span>
                                  <span className="font-bold text-emerald-700">
                                    {formatVND(nextUnitSell)}
                                  </span>
                                  {renderDeltaBadge(u.sell_price, nextUnitSell)}
                                </div>
                              </div>
                            );
                          })}
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            </div>
          </div>

          {/* Sticky Bottom Footer */}
          <div className="flex shrink-0 items-center gap-2 border-t border-slate-200 bg-white px-3.5 py-3 sm:justify-end sm:px-6">
            <button
              type="button"
              onClick={onClose}
              className="rounded-xl border border-slate-300 px-4 py-2.5 text-xs font-extrabold text-slate-700 hover:bg-slate-50 sm:text-sm"
            >
              Hủy
            </button>
            <button
              type="submit"
              disabled={!isPercentValid || saving}
              className="flex flex-1 items-center justify-center gap-1.5 rounded-xl bg-blue-600 px-4 py-2.5 text-xs font-extrabold text-white shadow-xs transition hover:bg-blue-700 disabled:opacity-50 sm:flex-none sm:px-5 sm:text-sm"
            >
              {saving ? (
                <Loader2 className="h-4 w-4 animate-spin" />
              ) : (
                <Percent className="h-4 w-4" />
              )}
              {saving ? 'Đang cập nhật...' : `Áp dụng cho ${products.length} sản phẩm`}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}

function ManageCategoriesModal({
  categories,
  customCategories,
  defaultCategory,
  products,
  onAddCategory,
  onDeleteCategory,
  onSetDefaultCategory,
  onClose,
}: {
  categories: string[];
  customCategories: string[];
  defaultCategory: string;
  products: ProductWithDetails[];
  onAddCategory: (name: string) => Promise<string>;
  onDeleteCategory: (name: string) => Promise<void>;
  onSetDefaultCategory: (name: string) => Promise<void>;
  onClose: () => void;
}) {
  const [name, setName] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [deletingName, setDeletingName] = useState<string | null>(null);
  const [settingDefaultName, setSettingDefaultName] = useState<string | null>(null);
  const [error, setError] = useState('');

  const productCounts = useMemo(() => {
    const map = new Map<string, number>();
    for (const p of products) {
      map.set(p.category, (map.get(p.category) || 0) + 1);
    }
    return map;
  }, [products]);

  const handleAdd = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    setSubmitting(true);
    try {
      await onAddCategory(name);
      setName('');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Không thể thêm danh mục.');
    } finally {
      setSubmitting(false);
    }
  };

  const handleDelete = async (cat: string) => {
    setError('');
    setDeletingName(cat);
    try {
      await onDeleteCategory(cat);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Không thể xóa danh mục.');
    } finally {
      setDeletingName(null);
    }
  };

  const handleSetDefault = async (cat: string) => {
    setError('');
    setSettingDefaultName(cat);
    try {
      await onSetDefaultCategory(cat);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Không thể đặt danh mục mặc định.');
    } finally {
      setSettingDefaultName(null);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 backdrop-blur-[2px] p-3 sm:p-4">
      <div className="flex max-h-[92dvh] w-full max-w-lg flex-col overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-2xl">
        <div className="flex items-center justify-between border-b border-slate-200 px-4 py-3 sm:px-6 sm:py-4">
          <div className="flex items-center gap-2.5">
            <div className="flex h-9 w-9 items-center justify-center rounded-xl bg-blue-50 text-blue-600">
              <Tag className="h-5 w-5" />
            </div>
            <div>
              <h2 className="text-lg font-extrabold text-slate-900">Quản lý danh mục</h2>
              <p className="text-xs font-medium text-slate-500">
                Thêm hoặc xóa danh mục tùy chỉnh cho sản phẩm trong kho
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="rounded-lg p-1.5 text-slate-400 hover:bg-slate-100"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        <form onSubmit={handleAdd} className="space-y-2 border-b border-slate-200 bg-slate-50/70 p-3 sm:p-4">
          <div className="flex gap-2">
            <input
              type="text"
              autoFocus
              value={name}
              onChange={(e) => {
                setName(e.target.value);
                if (error) setError('');
              }}
              placeholder="VD: Đồ ăn vặt, Văn phòng phẩm, Đông lạnh..."
              className="flex-1 rounded-xl border border-slate-300 bg-white px-3.5 py-2 text-sm font-semibold focus:border-blue-600 focus:outline-none focus:ring-2 focus:ring-blue-600/15"
            />
            <button
              type="submit"
              disabled={submitting || !name.trim()}
              className="flex shrink-0 items-center gap-1.5 rounded-xl bg-blue-600 px-4 py-2 text-xs font-extrabold text-white shadow-xs hover:bg-blue-700 disabled:opacity-50"
            >
              {submitting ? <Loader2 className="h-4 w-4 animate-spin" /> : <Plus className="h-4 w-4" />}
              Thêm danh mục
            </button>
          </div>
          {error && (
            <div className="rounded-lg border border-rose-200 bg-rose-50 px-3 py-1.5 text-xs font-semibold text-rose-700">
              {error}
            </div>
          )}
        </form>

        <div className="pos-scroll flex-1 overflow-y-auto divide-y divide-slate-100 px-4 py-2">
          {categories.map((cat) => {
            const count = productCounts.get(cat) || 0;
            const isSystem = DEFAULT_PRODUCT_CATEGORIES.includes(cat);
            const isCustom = customCategories.includes(cat);
            const isDefaultForNew = cat === defaultCategory;
            return (
              <div key={cat} className="flex items-center justify-between gap-3 py-2.5 px-2">
                <div className="min-w-0">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="truncate text-sm font-bold text-slate-900">{cat}</span>
                    {isDefaultForNew && (
                      <span className="inline-flex items-center gap-1 rounded-md border border-amber-200 bg-amber-50 px-2 py-0.5 text-[0.6875rem] font-extrabold text-amber-800">
                        <Star className="h-3 w-3 fill-amber-500 text-amber-500" /> Mặc định
                      </span>
                    )}
                    {isSystem && (
                      <span className="rounded-md bg-slate-100 px-2 py-0.5 text-[0.6875rem] font-bold text-slate-600">
                        Hệ thống
                      </span>
                    )}
                    <span className="rounded-md bg-blue-50 px-2 py-0.5 text-[0.6875rem] font-bold text-blue-700 tabular-nums">
                      {count} SP
                    </span>
                  </div>
                  {isCustom && count > 0 && (
                    <div className="mt-0.5 text-[0.6875rem] text-slate-500">
                      Xóa sẽ chỉ bỏ khỏi danh sách chọn; sản phẩm đang dùng vẫn giữ nguyên tên danh mục.
                    </div>
                  )}
                </div>

                <div className="flex shrink-0 items-center gap-1.5">
                  {!isDefaultForNew && (
                    <button
                      type="button"
                      disabled={settingDefaultName === cat}
                      onClick={() => void handleSetDefault(cat)}
                      title={`Đặt "${cat}" làm danh mục mặc định khi thêm sản phẩm mới`}
                      className="inline-flex items-center gap-1 rounded-lg border border-slate-200 bg-white px-2 py-1 text-[0.6875rem] font-bold text-slate-600 hover:border-amber-300 hover:bg-amber-50 hover:text-amber-800 disabled:opacity-50"
                    >
                      {settingDefaultName === cat ? (
                        <Loader2 className="h-3 w-3 animate-spin" />
                      ) : (
                        <Star className="h-3 w-3" />
                      )}
                      Đặt mặc định
                    </button>
                  )}
                  {isCustom && (
                    <button
                      type="button"
                      disabled={deletingName === cat}
                      onClick={() => void handleDelete(cat)}
                      title={
                        count > 0
                          ? `Xóa "${cat}" khỏi danh sách tùy chỉnh (sản phẩm hiện có vẫn giữ nguyên tên danh mục)`
                          : `Xóa "${cat}" khỏi danh sách tùy chỉnh`
                      }
                      className="shrink-0 rounded-lg bg-slate-100 p-1.5 text-rose-600 hover:bg-rose-100 disabled:opacity-50"
                    >
                      {deletingName === cat ? (
                        <Loader2 className="h-4 w-4 animate-spin" />
                      ) : (
                        <Trash2 className="h-4 w-4" />
                      )}
                    </button>
                  )}
                </div>
              </div>
            );
          })}
        </div>

        <div className="flex justify-end border-t border-slate-200 px-4 py-3 sm:px-6">
          <button
            type="button"
            onClick={onClose}
            className="rounded-xl border border-slate-300 bg-white px-4 py-2 text-xs font-extrabold text-slate-700 hover:bg-slate-50"
          >
            Đóng
          </button>
        </div>
      </div>
    </div>
  );
}

function ProductFormModal({
  product,
  initialTemplate = null,
  pendingSource = null,
  existingProducts,
  categories,
  defaultCategory,
  savedDefaultCategory,
  onAddCategory,
  onSetDefaultCategory,
  onProductUpdated,
  onToast,
  onSave,
  onClose,
}: {
  product: ProductWithDetails | null;
  initialTemplate?: ProductWithDetails | null;
  pendingSource?: PendingProductItem | null;
  existingProducts: ProductWithDetails[];
  categories: string[];
  defaultCategory: string;
  savedDefaultCategory: string;
  onAddCategory: (name: string) => Promise<string>;
  onSetDefaultCategory: (name: string) => Promise<void>;
  onProductUpdated?: (updated: ProductWithDetails) => void;
  onToast?: (msg: string) => void;
  onSave: (
    input: UpsertProductInput,
    options?: { imageDataUrl?: string; replacePendingId?: string }
  ) => Promise<{ queued: boolean; product?: ProductWithDetails } | ProductWithDetails | void>;
  onClose: () => void;
}) {
  const template = product || initialTemplate;
  const pendingInput = !product ? pendingSource?.input ?? null : null;
  const [name, setName] = useState(
    product
      ? product.name
      : pendingInput
        ? pendingInput.name
        : initialTemplate
          ? `${initialTemplate.name} (Bản sao)`
          : ''
  );
  const [sku, setSku] = useState(product?.sku ?? pendingInput?.sku ?? '');
  const [barcode, setBarcode] = useState(product?.barcode ?? pendingInput?.barcode ?? '');
  const [category, setCategory] = useState(
    pendingInput?.category ||
      template?.category ||
      defaultCategory ||
      categories[0] ||
      DEFAULT_PRODUCT_CATEGORIES[0]
  );
  const [addingCategory, setAddingCategory] = useState(false);
  const [newCategoryName, setNewCategoryName] = useState('');
  const [savingCategory, setSavingCategory] = useState(false);
  const [settingDefaultCategory, setSettingDefaultCategory] = useState(false);
  const [categoryError, setCategoryError] = useState('');
  const [baseUnit, setBaseUnit] = useState(
    pendingInput?.base_unit || template?.base_unit || 'Cái'
  );
  const [costPrice, setCostPrice] = useState<number>(
    pendingInput?.cost_price ?? template?.cost_price ?? 0
  );
  const [sellPrice, setSellPrice] = useState<number>(
    pendingInput?.sell_price ?? template?.sell_price ?? 0
  );
  const [currentStock, setCurrentStock] = useState(
    String(product?.current_stock ?? pendingInput?.current_stock ?? 0)
  );
  const [minStock, setMinStock] = useState(
    String(pendingInput?.min_stock ?? template?.min_stock ?? 5)
  );
  const [expiryDate, setExpiryDate] = useState(
    product?.nearest_expiry_date ?? pendingInput?.nearest_expiry_date ?? ''
  );
  const [isQuickAccess, setIsQuickAccess] = useState(
    pendingInput?.is_quick_access ?? template?.is_quick_access ?? false
  );
  const [allowDecimal, setAllowDecimal] = useState(
    pendingInput?.allow_decimal ?? template?.allow_decimal ?? false
  );
  const [units, setUnits] = useState<
    Array<{ id?: string; unit_name: string; conversion_rate: number; sell_price: number; barcode: string }>
  >(
    pendingInput?.units?.map((u) => ({
      id: u.id,
      unit_name: u.unit_name,
      conversion_rate: u.conversion_rate,
      sell_price: u.sell_price,
      barcode: u.barcode ?? '',
    })) ||
      template?.units.map((u) => ({
        id: product ? u.id : undefined,
        unit_name: u.unit_name,
        conversion_rate: u.conversion_rate,
        sell_price: u.sell_price,
        barcode: product ? u.barcode : '',
      })) ||
      []
  );
  const [saving, setSaving] = useState(false);
  const [submitError, setSubmitError] = useState('');
  const [lookingUp, setLookingUp] = useState(false);
  const [lookupStatus, setLookupStatus] = useState<{ ok: boolean; text: string } | null>(null);
  const [lookupCandidates, setLookupCandidates] = useState<BarcodeCandidate[]>([]);
  const lastLookedUpRef = useRef<{ code: string; at: number } | null>(null);

  const [currentImageUrl, setCurrentImageUrl] = useState(product?.image_url || '');
  const [pendingImageDataUrl, setPendingImageDataUrl] = useState<string>(
    !product ? pendingSource?.imageDataUrl || '' : ''
  );
  const [imageWorking, setImageWorking] = useState(false);
  const [imageError, setImageError] = useState('');
  const [showCameraModal, setShowCameraModal] = useState(false);
  const [showImageLightbox, setShowImageLightbox] = useState(false);
  const imageInputRef = useRef<HTMLInputElement>(null);
  const cameraInputRef = useRef<HTMLInputElement>(null);

  const previewImageSrc = pendingImageDataUrl || resolveAssetUrl(currentImageUrl);

  const uploadOrStageDataUrl = async (dataUrl: string) => {
    setImageError('');
    setImageWorking(true);
    try {
      if (product) {
        const updated = await api.uploadProductImage(product.id, dataUrl);
        setCurrentImageUrl(updated.image_url);
        onProductUpdated?.(updated);
        onToast?.('Đã cập nhật ảnh sản phẩm.');
      } else {
        setPendingImageDataUrl(dataUrl);
      }
    } catch (err) {
      setImageError(err instanceof Error ? err.message : 'Không thể xử lý ảnh.');
    } finally {
      setImageWorking(false);
    }
  };

  const handleSelectImageFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    setImageError('');
    setImageWorking(true);
    try {
      const dataUrl = await compressImageFileToDataUrl(file);
      await uploadOrStageDataUrl(dataUrl);
    } catch (err) {
      setImageError(err instanceof Error ? err.message : 'Không thể xử lý ảnh.');
      setImageWorking(false);
    }
  };

  const handleDeleteImage = async () => {
    setImageError('');
    if (!product) {
      setPendingImageDataUrl('');
      return;
    }
    setImageWorking(true);
    try {
      const updated = await api.deleteProductImage(product.id);
      setCurrentImageUrl(updated.image_url);
      onProductUpdated?.(updated);
      onToast?.('Đã xóa ảnh sản phẩm.');
    } catch (err) {
      setImageError(err instanceof Error ? err.message : 'Không thể xóa ảnh sản phẩm.');
    } finally {
      setImageWorking(false);
    }
  };

  const categoryOptions = useMemo(
    () => normalizeCategoryList([...categories, category]),
    [categories, category]
  );

  const handleSaveNewCategory = async () => {
    setCategoryError('');
    setSavingCategory(true);
    try {
      const created = await onAddCategory(newCategoryName);
      setCategory(created);
      setNewCategoryName('');
      setAddingCategory(false);
    } catch (err) {
      setCategoryError(err instanceof Error ? err.message : 'Không thể thêm danh mục.');
    } finally {
      setSavingCategory(false);
    }
  };

  const handleSetDefaultForNew = async () => {
    const trimmed = category.trim();
    if (!trimmed) return;
    setCategoryError('');
    setSettingDefaultCategory(true);
    try {
      await onSetDefaultCategory(trimmed);
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Không thể đặt danh mục mặc định.';
      setCategoryError(msg);
      onToast?.(msg);
    } finally {
      setSettingDefaultCategory(false);
    }
  };

  const duplicateProduct = useMemo(() => {
    const clean = barcode.trim();
    if (!clean || product) return null;
    return existingProducts.find((p) => p.barcode === clean) || null;
  }, [barcode, product, existingProducts]);

  const priceQuery = name.trim() || barcode.trim();

  const SOURCE_LABELS: Record<string, string> = {
    ai_gemini: 'Gemini AI (Google Search)',
    ai_openai: 'AI API',
    serper: 'Google Search (Serper)',
    google_cse: 'Google Custom Search',
    openfoodfacts: 'Open Food Facts',
    openbeautyfacts: 'Open Beauty Facts',
    openproductsfacts: 'Open Products Facts',
    openpetfoodfacts: 'Open Pet Food Facts',
    upcitemdb: 'UPCitemdb',
  };

  const handleLookupBarcode = async (codeOverride?: string) => {
    const clean = (codeOverride ?? barcode).trim();
    if (!clean || lookingUp) return;
    lastLookedUpRef.current = { code: clean, at: Date.now() };
    setLookingUp(true);
    setLookupStatus(null);
    setLookupCandidates([]);
    try {
      const res = await api.lookupBarcode(clean);
      if (res.found) {
        const sourceLabel = SOURCE_LABELS[res.source] || 'Tra cứu trực tuyến';
        if (!name.trim() || window.confirm(`Điền tên từ ${sourceLabel}: "${res.name}"?`) || name.trim() === '') {
          setName(res.name);
        }
        setCategory(res.category);
        setBaseUnit(res.base_unit);
        if (res.suggested_price && res.suggested_price > 0 && sellPrice === 0) {
          setSellPrice(res.suggested_price);
        }
        setLookupCandidates(res.candidates || []);
        setLookupStatus({
          ok: true,
          text: res.suggested_price
            ? `Đã tìm thấy (${sourceLabel}) — gợi ý giá bán ${formatVND(res.suggested_price)}. Vui lòng kiểm tra lại.`
            : `Đã tìm thấy (${sourceLabel}) — vui lòng kiểm tra tên và nhập Giá vốn, Giá bán.`,
        });
      } else {
        setLookupStatus({
          ok: false,
          text: 'Không tìm thấy mã vạch — hãy nhập tên thủ công hoặc cấu hình AI API Key (Gemini/OpenAI) trong Cài đặt.',
        });
      }
    } catch {
      setLookupStatus({
        ok: false,
        text: 'Lỗi kết nối tra cứu mã vạch — hãy nhập tên thủ công.',
      });
    } finally {
      setLookingUp(false);
    }
  };

  const lookupHandlerRef = useRef(handleLookupBarcode);
  lookupHandlerRef.current = handleLookupBarcode;

  useEffect(() => {
    const clean = barcode.trim();
    if (!clean) return;
    if (product && clean === product.barcode.trim()) return;
    if (pendingSource && clean === (pendingSource.input.barcode || '').trim()) return;
    if (lookingUp || lastLookedUpRef.current?.code === clean) return;
    if (!isValidRetailBarcode(clean)) return;

    const timer = window.setTimeout(() => {
      void lookupHandlerRef.current(clean);
    }, getBarcodeAutoSubmitDelayMs(clean));

    return () => window.clearTimeout(timer);
  }, [barcode, product, pendingSource, lookingUp]);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setSubmitError('');
    setSaving(true);
    try {
      await onSave(
        {
          sku,
          barcode,
          name,
          category,
          base_unit: baseUnit,
          cost_price: costPrice,
          sell_price: sellPrice,
          current_stock: product ? undefined : Number(currentStock) || 0,
          min_stock: Number(minStock) || 0,
          nearest_expiry_date: expiryDate,
          is_quick_access: isQuickAccess,
          allow_decimal: allowDecimal,
          units,
        },
        !product
          ? {
              imageDataUrl: pendingImageDataUrl || undefined,
              replacePendingId: pendingSource?.id,
            }
          : undefined
      );
    } catch (err) {
      setSubmitError(
        err instanceof Error ? err.message : 'Không thể lưu sản phẩm. Vui lòng kiểm tra lại.'
      );
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 backdrop-blur-[2px] p-3 sm:p-4">
      <div className="flex max-h-[92dvh] w-full max-w-2xl flex-col overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-2xl">
        <div className="flex items-center justify-between border-b border-slate-200 px-4 py-3 sm:px-6 sm:py-4">
          <div className="flex items-center gap-2.5">
            <div className="flex h-9 w-9 items-center justify-center rounded-xl bg-blue-50 text-blue-600">
              <PackagePlus className="h-5 w-5" />
            </div>
            <h2 className="text-lg font-extrabold text-slate-900">
              {product
                ? 'Sửa thông tin sản phẩm'
                : pendingSource
                  ? 'Sửa sản phẩm chờ đồng bộ'
                  : 'Thêm sản phẩm mới'}
            </h2>
          </div>
          <button onClick={onClose} className="rounded-lg p-1.5 text-slate-400 hover:bg-slate-100">
            <X className="h-5 w-5" />
          </button>
        </div>

        <form onSubmit={handleSubmit} className="flex-1 space-y-3.5 overflow-y-auto p-3 sm:space-y-4 sm:p-5">
          {submitError && (
            <div className="flex items-center gap-2 rounded-xl border border-rose-200 bg-rose-50 px-3.5 py-2.5 text-xs font-bold text-rose-700">
              <AlertTriangle className="h-4 w-4 shrink-0" />
              <span>{submitError}</span>
            </div>
          )}
          {pendingSource?.error && !submitError && (
            <div className="flex items-center gap-2 rounded-xl border border-amber-200 bg-amber-50 px-3.5 py-2.5 text-xs font-bold text-amber-800">
              <AlertTriangle className="h-4 w-4 shrink-0" />
              <span>Lỗi đồng bộ trước đó: {pendingSource.error}</span>
            </div>
          )}
          <div className="flex flex-wrap items-center gap-4 rounded-xl border border-slate-200 bg-slate-50/70 p-3.5">
            <div className="flex h-20 w-20 shrink-0 items-center justify-center overflow-hidden rounded-xl border border-slate-200 bg-white">
              {previewImageSrc ? (
                <img
                  src={previewImageSrc}
                  alt={name || 'Ảnh sản phẩm'}
                  title="Bấm để xem ảnh lớn"
                  onClick={() => setShowImageLightbox(true)}
                  className="h-full w-full cursor-zoom-in object-cover transition hover:opacity-90"
                />
              ) : (
                <ImageIcon className="h-7 w-7 text-slate-300" />
              )}
            </div>
            <div className="min-w-0 flex-1 space-y-1.5">
              <div className="text-sm font-bold text-slate-800">Ảnh sản phẩm</div>
              <p className="text-xs text-slate-500">
                Tự động nén ảnh trước khi lưu. Hiển thị trên màn hình Bán hàng và Sơ đồ kệ.
              </p>
              <input
                ref={imageInputRef}
                type="file"
                accept="image/*"
                className="hidden"
                onChange={(e) => void handleSelectImageFile(e)}
              />
              <input
                ref={cameraInputRef}
                type="file"
                accept="image/*"
                capture="environment"
                className="hidden"
                onChange={(e) => void handleSelectImageFile(e)}
              />
              <div className="flex flex-wrap items-center gap-2 pt-0.5">
                <button
                  type="button"
                  disabled={imageWorking}
                  onClick={() => {
                    if (canUseLiveCamera()) {
                      setShowCameraModal(true);
                    } else {
                      cameraInputRef.current?.click();
                    }
                  }}
                  className="flex items-center gap-1.5 rounded-lg bg-blue-600 px-3 py-1.5 text-xs font-bold text-white transition hover:bg-blue-700 disabled:opacity-50"
                >
                  {imageWorking ? (
                    <Loader2 className="h-3.5 w-3.5 animate-spin" />
                  ) : (
                    <Camera className="h-3.5 w-3.5" />
                  )}
                  {imageWorking ? 'Đang xử lý...' : 'Chụp ảnh'}
                </button>
                <button
                  type="button"
                  disabled={imageWorking}
                  onClick={() => imageInputRef.current?.click()}
                  className="flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-bold text-slate-700 transition hover:bg-slate-100 disabled:opacity-50"
                >
                  <Upload className="h-3.5 w-3.5" />
                  Chọn ảnh
                </button>
                {previewImageSrc && (
                  <button
                    type="button"
                    disabled={imageWorking}
                    onClick={() => void handleDeleteImage()}
                    className="flex items-center gap-1 rounded-lg border border-rose-200 bg-white px-3 py-1.5 text-xs font-bold text-rose-600 hover:bg-rose-50 disabled:opacity-50"
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                    Xóa ảnh
                  </button>
                )}
              </div>
              {imageError && (
                <div className="text-xs font-semibold text-rose-600">{imageError}</div>
              )}
            </div>
          </div>

          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <div className="sm:col-span-2">
              <label className="mb-1 block text-xs font-bold text-slate-600">
                Mã vạch (Barcode) — Quét mã tự động tra khi đúng chuẩn (EAN-8/13, UPC-A, GTIN-14)
              </label>
              <div className="flex gap-2">
                <input
                  type="text"
                  autoFocus={!product}
                  value={barcode}
                  onChange={(e) => setBarcode(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') {
                      e.preventDefault();
                      const clean = barcode.trim();
                      const recent = lastLookedUpRef.current;
                      if (recent && recent.code === clean && Date.now() - recent.at < 800) {
                        return;
                      }
                      void handleLookupBarcode();
                    }
                  }}
                  placeholder="Quét mã vạch (VD: 8934563138165) hoặc để trống nếu bán lẻ"
                  className="min-w-0 flex-1 rounded-xl border border-slate-300 px-3 py-2 text-sm font-medium focus:border-emerald-600 focus:outline-none sm:px-3.5"
                />
                <button
                  type="button"
                  onClick={() => void handleLookupBarcode()}
                  disabled={!barcode.trim() || lookingUp}
                  className="flex shrink-0 items-center gap-1.5 whitespace-nowrap rounded-xl bg-slate-900 px-3 py-2 text-xs font-bold text-white hover:bg-slate-800 disabled:opacity-50 sm:px-3.5"
                >
                  {lookingUp ? (
                    <Loader2 className="h-4 w-4 animate-spin" />
                  ) : (
                    <Barcode className="h-4 w-4" />
                  )}
                  {lookingUp ? 'Đang tra...' : 'Tra mã'}
                </button>
              </div>
              {duplicateProduct && (
                <div className="mt-1.5 rounded-lg border border-amber-200 bg-amber-50 px-3 py-1.5 text-xs font-semibold text-amber-800">
                  Lưu ý: Mã vạch này đã có trong kho ({duplicateProduct.name}).
                </div>
              )}
              {lookupStatus && (
                <div
                  className={`mt-1.5 rounded-lg px-3 py-1.5 text-xs font-semibold ${
                    lookupStatus.ok
                      ? 'border border-emerald-200 bg-emerald-50 text-emerald-800'
                      : 'border border-slate-200 bg-slate-50 text-slate-600'
                  }`}
                >
                  {lookupStatus.text}
                </div>
              )}
              {lookupCandidates.length > 1 && (
                <div className="mt-2 rounded-xl border border-slate-200 bg-slate-50 p-2.5 space-y-1.5">
                  <div className="text-[0.6875rem] font-bold uppercase text-slate-500">
                    Chọn kết quả Google khác nếu tên trên chưa chuẩn:
                  </div>
                  {lookupCandidates.map((cand, i) => (
                    <button
                      key={i}
                      type="button"
                      onClick={() => {
                        setName(cand.title);
                        if (cand.price && cand.price > 0) {
                          setSellPrice(cand.price);
                        }
                      }}
                      className="flex w-full items-center justify-between gap-2 rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-left text-xs hover:border-emerald-400 hover:bg-emerald-50"
                    >
                      <span className="font-semibold text-slate-800 line-clamp-1">
                        {cand.title}
                      </span>
                      {cand.price ? (
                        <span className="shrink-0 font-extrabold text-emerald-700 tabular-nums">
                          {formatVND(cand.price)}
                        </span>
                      ) : null}
                    </button>
                  ))}
                </div>
              )}
            </div>

            <div className="sm:col-span-2">
              <label className="mb-1 block text-sm font-bold text-slate-700">Tên sản phẩm *</label>
              <input
                type="text"
                required
                value={name}
                onChange={(e) => setName(e.target.value)}
                placeholder="VD: Nước ngọt Sting Dâu 330ml"
                className="w-full rounded-xl border border-slate-300 px-3.5 py-2.5 text-sm font-semibold focus:border-emerald-600 focus:outline-none"
              />
              <div className="mt-2 flex flex-wrap items-center gap-2 text-xs">
                <span className="font-bold text-slate-600">Xem giá thị trường:</span>
                {priceQuery ? (
                  <>
                    <a
                      href={`https://www.bachhoaxanh.com/tim-kiem?key=${encodeURIComponent(priceQuery)}`}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="inline-flex items-center gap-1 rounded-lg border border-emerald-200 bg-emerald-50 px-2.5 py-1 font-bold text-emerald-800 hover:bg-emerald-100"
                    >
                      Bách Hóa Xanh
                      <ExternalLink className="h-3 w-3" />
                    </a>
                    <a
                      href={`https://winmart.vn/search/${encodeURIComponent(priceQuery)}`}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="inline-flex items-center gap-1 rounded-lg border border-rose-200 bg-rose-50 px-2.5 py-1 font-bold text-rose-800 hover:bg-rose-100"
                    >
                      WinMart
                      <ExternalLink className="h-3 w-3" />
                    </a>
                    <a
                      href={`https://cooponline.vn/?s=${encodeURIComponent(priceQuery)}&post_type=product`}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="inline-flex items-center gap-1 rounded-lg border border-sky-200 bg-sky-50 px-2.5 py-1 font-bold text-sky-800 hover:bg-sky-100"
                    >
                      Co.op Online
                      <ExternalLink className="h-3 w-3" />
                    </a>
                    <a
                      href={`https://shopee.vn/search?keyword=${encodeURIComponent(priceQuery)}`}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="inline-flex items-center gap-1 rounded-lg border border-orange-200 bg-orange-50 px-2.5 py-1 font-bold text-orange-800 hover:bg-orange-100"
                    >
                      Shopee
                      <ExternalLink className="h-3 w-3" />
                    </a>
                    <a
                      href={`https://www.google.com/search?q=${encodeURIComponent(`${priceQuery} giá`)}`}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="inline-flex items-center gap-1 rounded-lg border border-blue-200 bg-blue-50 px-2.5 py-1 font-bold text-blue-800 hover:bg-blue-100"
                    >
                      Google VN
                      <ExternalLink className="h-3 w-3" />
                    </a>
                  </>
                ) : (
                  <span className="text-slate-400">Nhập tên hoặc mã vạch để tra giá</span>
                )}
              </div>
            </div>

            <div>
              <label className="mb-1 block text-xs font-bold text-slate-600">Mã SKU</label>
              <input
                type="text"
                value={sku}
                onChange={(e) => setSku(e.target.value)}
                placeholder="Tự động nếu để trống"
                className="w-full rounded-xl border border-slate-300 px-3.5 py-2 text-sm"
              />
            </div>

            <div>
              <div className="mb-1 flex items-center justify-between gap-2">
                <label className="text-xs font-bold text-slate-600">Danh mục</label>
                {category === defaultCategory && Boolean(savedDefaultCategory) ? (
                  <span className="inline-flex items-center gap-1 rounded-md border border-amber-200 bg-amber-50 px-1.5 py-0.5 text-[0.6875rem] font-extrabold text-amber-800">
                    <Star className="h-3 w-3 fill-amber-500 text-amber-500" /> Mặc định
                  </span>
                ) : (
                  <button
                    type="button"
                    disabled={settingDefaultCategory || !category.trim()}
                    onClick={() => void handleSetDefaultForNew()}
                    className="inline-flex items-center gap-1 rounded-md px-1.5 py-0.5 text-[0.6875rem] font-bold text-slate-500 hover:bg-amber-50 hover:text-amber-800 disabled:opacity-50"
                  >
                    {settingDefaultCategory ? (
                      <Loader2 className="h-3 w-3 animate-spin" />
                    ) : (
                      <Star className="h-3 w-3" />
                    )}
                    Đặt làm mặc định
                  </button>
                )}
              </div>
              <div className="flex gap-1.5">
                <select
                  value={category}
                  onChange={(e) => setCategory(e.target.value)}
                  className="min-w-0 flex-1 rounded-xl border border-slate-300 px-3.5 py-2 text-sm"
                >
                  {categoryOptions.map((c) => (
                    <option key={c} value={c}>
                      {c}
                    </option>
                  ))}
                </select>
                <button
                  type="button"
                  onClick={() => {
                    setAddingCategory((v) => !v);
                    setCategoryError('');
                  }}
                  className="shrink-0 rounded-xl border border-blue-200 bg-blue-50 px-2.5 py-2 text-xs font-extrabold text-blue-700 hover:bg-blue-100"
                >
                  + Thêm
                </button>
              </div>
              {addingCategory && (
                <div className="mt-1.5 space-y-1">
                  <div className="flex gap-1.5">
                    <input
                      type="text"
                      autoFocus
                      value={newCategoryName}
                      onChange={(e) => {
                        setNewCategoryName(e.target.value);
                        if (categoryError) setCategoryError('');
                      }}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter') {
                          e.preventDefault();
                          e.stopPropagation();
                          void handleSaveNewCategory();
                        } else if (e.key === 'Escape') {
                          e.preventDefault();
                          e.stopPropagation();
                          setAddingCategory(false);
                          setNewCategoryName('');
                          setCategoryError('');
                        }
                      }}
                      placeholder="Tên danh mục mới..."
                      className="min-w-0 flex-1 rounded-lg border border-blue-300 bg-white px-2.5 py-1.5 text-xs font-semibold focus:border-blue-600 focus:outline-none"
                    />
                    <button
                      type="button"
                      disabled={savingCategory || !newCategoryName.trim()}
                      onClick={() => void handleSaveNewCategory()}
                      className="rounded-lg bg-blue-600 px-2.5 py-1.5 text-xs font-bold text-white hover:bg-blue-700 disabled:opacity-50"
                    >
                      {savingCategory ? '...' : 'Lưu'}
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setAddingCategory(false);
                        setNewCategoryName('');
                        setCategoryError('');
                      }}
                      className="rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs font-bold text-slate-600 hover:bg-slate-50"
                    >
                      Hủy
                    </button>
                  </div>
                  {categoryError && (
                    <div className="text-[0.6875rem] font-semibold text-rose-600">
                      {categoryError}
                    </div>
                  )}
                </div>
              )}
            </div>
            <div>
              <label className="mb-1 block text-xs font-bold text-slate-600">Đơn vị cơ bản *</label>
              <input
                type="text"
                required
                value={baseUnit}
                onChange={(e) => setBaseUnit(e.target.value)}
                placeholder="Lon, Gói, Chai, Kg..."
                className="w-full rounded-xl border border-slate-300 px-3.5 py-2 text-sm"
              />
            </div>

            <div>
              <label className="mb-1 block text-xs font-bold text-slate-600">Giá vốn</label>
              <VndInput
                required
                value={costPrice}
                onChange={setCostPrice}
                className="rounded-xl border border-slate-300 px-3.5 py-2 text-sm font-bold text-slate-900 focus:border-emerald-600 focus:outline-none"
              />
            </div>
            <div>
              <label className="mb-1 block text-xs font-bold text-slate-600">Giá bán lẻ *</label>
              <VndInput
                required
                value={sellPrice}
                onChange={setSellPrice}
                className="rounded-xl border border-slate-300 px-3.5 py-2 text-sm font-bold text-emerald-700 focus:border-emerald-600 focus:outline-none"
              />
            </div>

            {!product && (
              <>
                <div>
                  <label className="mb-1 block text-xs font-bold text-slate-600">Tồn kho ban đầu</label>
                  <input
                    type="number"
                    step="any"
                    value={currentStock}
                    onChange={(e) => setCurrentStock(e.target.value)}
                    className="w-full rounded-xl border border-slate-300 px-3.5 py-2 text-sm font-bold"
                  />
                </div>
                <div>
                  <label className="mb-1 block text-xs font-bold text-slate-600">Hạn sử dụng (lô đầu)</label>
                  <input
                    type="date"
                    value={expiryDate}
                    onChange={(e) => setExpiryDate(e.target.value)}
                    className="w-full rounded-xl border border-slate-300 px-3.5 py-2 text-sm"
                  />
                </div>
              </>
            )}

            <div>
              <label className="mb-1 block text-xs font-bold text-slate-600">Cảnh báo tồn tối thiểu</label>
              <input
                type="number"
                min="0"
                value={minStock}
                onChange={(e) => setMinStock(e.target.value)}
                className="w-full rounded-xl border border-slate-300 px-3.5 py-2 text-sm"
              />
            </div>
          </div>

          <div className="flex flex-wrap gap-4 rounded-xl bg-slate-50 p-3">
            <label className="flex cursor-pointer items-center gap-2 text-sm font-semibold text-slate-700">
              <input
                type="checkbox"
                checked={isQuickAccess}
                onChange={(e) => setIsQuickAccess(e.target.checked)}
                className="h-4 w-4 accent-emerald-600"
              />
              Hiện ở mục Bán nhanh (Hàng không mã vạch)
            </label>
            <label className="flex cursor-pointer items-center gap-2 text-sm font-semibold text-slate-700">
              <input
                type="checkbox"
                checked={allowDecimal}
                onChange={(e) => setAllowDecimal(e.target.checked)}
                className="h-4 w-4 accent-emerald-600"
              />
              Cho phép bán số lẻ (0.5 kg, 1.5 lít...)
            </label>
          </div>

          {/* Multi-unit Conversions */}
          <div className="rounded-xl border border-slate-200 p-4 space-y-3">
            <div className="flex items-center justify-between">
              <h4 className="text-sm font-bold text-slate-800">
                Đơn vị quy đổi (Lốc, Thùng, Bao...)
              </h4>
              <button
                type="button"
                onClick={() =>
                  setUnits((prev) => [
                    ...prev,
                    { unit_name: '', conversion_rate: 6, sell_price: 0, barcode: '' },
                  ])
                }
                className="flex items-center gap-1 rounded-lg bg-slate-900 px-2.5 py-1 text-xs font-bold text-white"
              >
                <Plus className="h-3.5 w-3.5" />
                Thêm đơn vị
              </button>
            </div>

            {units.map((u, idx) => (
              <div key={idx} className="grid grid-cols-12 gap-1.5 sm:gap-2 items-center">
                <input
                  type="text"
                  placeholder="Tên (Lốc 6)"
                  value={u.unit_name}
                  onChange={(e) =>
                    setUnits((prev) =>
                      prev.map((x, i) => (i === idx ? { ...x, unit_name: e.target.value } : x))
                    )
                  }
                  className="col-span-6 rounded-lg border border-slate-300 px-2.5 py-1.5 text-xs font-semibold sm:col-span-3"
                />
                <input
                  type="number"
                  min="1"
                  placeholder="Quy đổi"
                  value={u.conversion_rate}
                  onChange={(e) =>
                    setUnits((prev) =>
                      prev.map((x, i) =>
                        i === idx ? { ...x, conversion_rate: Number(e.target.value) || 1 } : x
                      )
                    )
                  }
                  className="col-span-6 rounded-lg border border-slate-300 px-2.5 py-1.5 text-xs font-bold sm:col-span-2"
                />
                <VndInput
                  placeholder="Giá bán"
                  value={u.sell_price}
                  onChange={(val) =>
                    setUnits((prev) =>
                      prev.map((x, i) => (i === idx ? { ...x, sell_price: val } : x))
                    )
                  }
                  wrapperClassName="col-span-5 sm:col-span-3"
                  className="rounded-lg border border-slate-300 px-2.5 py-1.5 text-xs font-bold text-emerald-700 focus:border-emerald-600 focus:outline-none"
                />
                <input
                  type="text"
                  placeholder="Mã vạch riêng"
                  value={u.barcode}
                  onChange={(e) =>
                    setUnits((prev) =>
                      prev.map((x, i) => (i === idx ? { ...x, barcode: e.target.value } : x))
                    )
                  }
                  className="col-span-6 rounded-lg border border-slate-300 px-2.5 py-1.5 text-xs sm:col-span-3"
                />
                <button
                  type="button"
                  onClick={() => setUnits((prev) => prev.filter((_, i) => i !== idx))}
                  className="col-span-1 flex justify-center text-rose-600 hover:text-rose-800"
                >
                  <Trash2 className="h-4 w-4" />
                </button>
              </div>
            ))}
          </div>

          <div className="flex justify-end gap-2 pt-2">
            <button
              type="button"
              onClick={onClose}
              className="rounded-xl border border-slate-300 px-4 py-2.5 text-sm font-bold text-slate-700 hover:bg-slate-50"
            >
              Hủy
            </button>
            <button
              type="submit"
              disabled={saving}
              className="flex items-center gap-2 rounded-xl bg-blue-600 px-5 py-2.5 text-sm font-extrabold text-white shadow-xs hover:bg-blue-700 disabled:opacity-50"
            >
              <PackagePlus className="h-4 w-4" />
              {saving ? 'Đang lưu...' : 'Lưu sản phẩm'}
            </button>
          </div>
        </form>
      </div>

      {showCameraModal && (
        <CameraCaptureModal
          title={name.trim() || 'Chụp ảnh sản phẩm'}
          onCaptured={(dataUrl) => {
            setShowCameraModal(false);
            void uploadOrStageDataUrl(dataUrl);
          }}
          onPickFromGallery={() => {
            setShowCameraModal(false);
            imageInputRef.current?.click();
          }}
          onClose={() => setShowCameraModal(false)}
        />
      )}

      {showImageLightbox && previewImageSrc && (
        <ImageLightboxModal
          imageUrl={previewImageSrc}
          title={name.trim() || 'Ảnh sản phẩm'}
          subtitle={sellPrice > 0 ? `${formatVND(sellPrice)} / ${baseUnit}` : undefined}
          onClose={() => setShowImageLightbox(false)}
        />
      )}
    </div>
  );
}

function StockInModal({
  product,
  onConfirm,
  onClose,
}: {
  product: ProductWithDetails;
  onConfirm: (input: StockInInput) => Promise<void>;
  onClose: () => void;
}) {
  const [unitName, setUnitName] = useState(product.base_unit);
  const [quantity, setQuantity] = useState('10');
  const [unitCost, setUnitCost] = useState<number>(product.cost_price);
  const [expiryDate, setExpiryDate] = useState('');
  const [supplier, setSupplier] = useState('');
  const [note, setNote] = useState('');
  const [saving, setSaving] = useState(false);

  const unitOptions = [
    { unit_name: product.base_unit, rate: 1 },
    ...product.units.map((u) => ({ unit_name: u.unit_name, rate: u.conversion_rate })),
  ];
  const selectedRate = unitOptions.find((u) => u.unit_name === unitName)?.rate || 1;

  const handleUnitChange = (nextUnit: string) => {
    const nextRate = unitOptions.find((u) => u.unit_name === nextUnit)?.rate || 1;
    setUnitName(nextUnit);
    setUnitCost(product.cost_price * nextRate);
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    try {
      await onConfirm({
        unit_name: unitName,
        quantity: Number(quantity) || 0,
        unit_cost: unitCost,
        expiry_date: expiryDate,
        supplier,
        note,
      });
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 backdrop-blur-[2px] p-3 sm:p-4">
      <div className="max-h-[92dvh] w-full max-w-md overflow-y-auto rounded-2xl border border-slate-200 bg-white p-3.5 shadow-2xl sm:p-5">
        <div className="mb-4 flex items-start justify-between">
          <div>
            <h3 className="text-lg font-bold text-slate-900">Nhập hàng vào kho</h3>
            <p className="text-sm font-semibold text-emerald-700">{product.name}</p>
          </div>
          <button onClick={onClose} className="rounded-lg p-1 text-slate-400 hover:bg-slate-100">
            <X className="h-5 w-5" />
          </button>
        </div>

        <form onSubmit={handleSubmit} className="space-y-3.5">
          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="mb-1 block text-xs font-bold text-slate-600">Đơn vị nhập</label>
              <select
                value={unitName}
                onChange={(e) => handleUnitChange(e.target.value)}
                className="w-full rounded-xl border border-slate-300 px-3 py-2 text-sm font-bold"
              >
                {unitOptions.map((u) => (
                  <option key={u.unit_name} value={u.unit_name}>
                    {u.unit_name} {u.rate > 1 ? `(${u.rate} ${product.base_unit})` : ''}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="mb-1 block text-xs font-bold text-slate-600">Số lượng nhập *</label>
              <input
                type="number"
                required
                step="any"
                min="0.01"
                value={quantity}
                onChange={(e) => setQuantity(e.target.value)}
                className="w-full rounded-xl border border-slate-300 px-3 py-2 text-sm font-bold"
              />
            </div>
          </div>

          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="mb-1 block text-xs font-bold text-slate-600">
                Giá nhập / {unitName}
              </label>
              <VndInput
                required
                value={unitCost}
                onChange={setUnitCost}
                className="rounded-xl border border-slate-300 px-3 py-2 text-sm font-bold text-slate-900 focus:border-emerald-600 focus:outline-none"
              />
            </div>
            <div>
              <label className="mb-1 block text-xs font-bold text-slate-600">Hạn sử dụng lô</label>
              <input
                type="date"
                value={expiryDate}
                onChange={(e) => setExpiryDate(e.target.value)}
                className="w-full rounded-xl border border-slate-300 px-3 py-2 text-sm"
              />
            </div>
          </div>

          <div>
            <label className="mb-1 block text-xs font-bold text-slate-600">Nhà cung cấp / Chợ sỉ</label>
            <input
              type="text"
              value={supplier}
              onChange={(e) => setSupplier(e.target.value)}
              placeholder="VD: NPP Acecook, Chợ Bình Tây..."
              className="w-full rounded-xl border border-slate-300 px-3 py-2 text-sm"
            />
          </div>

          <div className="rounded-xl bg-emerald-50 p-3 text-xs font-semibold text-emerald-900">
            Cộng thêm vào kho:{' '}
            <span className="font-extrabold">
              +{formatQty((Number(quantity) || 0) * selectedRate)} {product.base_unit}
            </span>{' '}
            (Tồn mới dự kiến:{' '}
            {formatQty(product.current_stock + (Number(quantity) || 0) * selectedRate)}{' '}
            {product.base_unit})
          </div>

          <div className="flex justify-end gap-2 pt-2">
            <button
              type="button"
              onClick={onClose}
              className="rounded-xl border border-slate-300 px-4 py-2.5 text-sm font-bold text-slate-700"
            >
              Hủy
            </button>
            <button
              type="submit"
              disabled={saving}
              className="rounded-xl bg-emerald-600 px-5 py-2.5 text-sm font-bold text-white hover:bg-emerald-700"
            >
              {saving ? 'Đang lưu...' : 'Xác nhận nhập kho'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}

function StockAdjustModal({
  product,
  onConfirm,
  onClose,
}: {
  product: ProductWithDetails;
  onConfirm: (input: StockAdjustmentInput) => Promise<void>;
  onClose: () => void;
}) {
  const [newStock, setNewStock] = useState(String(product.current_stock));
  const [reason, setReason] = useState('Hàng hỏng / vỡ');
  const [saving, setSaving] = useState(false);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    try {
      await onConfirm({
        new_stock: Number(newStock) || 0,
        reason,
      });
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 backdrop-blur-[2px] p-3 sm:p-4">
      <div className="max-h-[92dvh] w-full max-w-md overflow-y-auto rounded-2xl border border-slate-200 bg-white p-3.5 shadow-2xl sm:p-5">
        <div className="mb-4 flex items-start justify-between">
          <div>
            <h3 className="text-lg font-bold text-slate-900">Kiểm kho &amp; Điều chỉnh</h3>
            <p className="text-sm font-semibold text-slate-700">{product.name}</p>
          </div>
          <button onClick={onClose} className="rounded-lg p-1 text-slate-400 hover:bg-slate-100">
            <X className="h-5 w-5" />
          </button>
        </div>

        <form onSubmit={handleSubmit} className="space-y-4">
          <div className="rounded-xl bg-slate-100 p-3 text-sm">
            Tồn kho trên sổ hiện tại:{' '}
            <span className="font-extrabold">
              {formatQty(product.current_stock)} {product.base_unit}
            </span>
          </div>

          <div>
            <label className="mb-1 block text-xs font-bold text-slate-600">
              Số lượng thực tế còn lại ({product.base_unit}) *
            </label>
            <input
              type="number"
              required
              step="any"
              value={newStock}
              onChange={(e) => setNewStock(e.target.value)}
              className="w-full rounded-xl border-2 border-slate-300 px-3.5 py-2.5 text-lg font-extrabold focus:border-amber-600 focus:outline-none"
            />
          </div>

          <div>
            <label className="mb-1 block text-xs font-bold text-slate-600">Lý do điều chỉnh *</label>
            <select
              value={reason}
              onChange={(e) => setReason(e.target.value)}
              className="w-full rounded-xl border border-slate-300 px-3 py-2 text-sm font-semibold"
            >
              <option value="Hàng hỏng / vỡ">Hàng hỏng / vỡ</option>
              <option value="Hết hạn sử dụng">Hết hạn sử dụng</option>
              <option value="Thất thoát / hao hụt">Thất thoát / hao hụt</option>
              <option value="Kiểm kê thực tế định kỳ">Kiểm kê thực tế định kỳ</option>
            </select>
          </div>

          <div className="flex justify-end gap-2 pt-2">
            <button
              type="button"
              onClick={onClose}
              className="rounded-xl border border-slate-300 px-4 py-2.5 text-sm font-bold text-slate-700"
            >
              Hủy
            </button>
            <button
              type="submit"
              disabled={saving}
              className="rounded-xl bg-amber-600 px-5 py-2.5 text-sm font-bold text-white hover:bg-amber-700"
            >
              {saving ? 'Đang cập nhật...' : 'Lưu kiểm kho'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
