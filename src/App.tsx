import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  BarChart3,
  BookOpen,
  CloudUpload,
  Loader2,
  Map as MapIcon,
  Package,
  PanelLeftClose,
  PanelLeftOpen,
  Receipt,
  RefreshCw,
  Server,
  Settings,
  ShoppingBag,
} from 'lucide-react';
import { mergeProductCategories } from '../shared/bulkProducts.ts';
import { daysUntilExpiry, formatVND } from '../shared/format.ts';
import type {
  BulkUpdateProductsPatch,
  Customer,
  Order,
  ProductWithDetails,
  ServerSyncEvent,
  StoreMapData,
  StoreSettings,
  SyncResource,
  UiScale,
  UpsertProductInput,
} from '../shared/types.ts';
import { api, isNetworkError, setUnauthorizedHandler } from './api.ts';
import { ReceiptK58 } from './components/ReceiptK58.tsx';
import { ReceiptModal } from './components/ReceiptModal.tsx';
import { ServerConnectScreen } from './components/ServerConnectScreen.tsx';
import { SettingsModal } from './components/SettingsModal.tsx';
import {
  getActiveServerUrl,
  getClientId,
  getTokenForServer,
} from './lib/connection.ts';
import {
  clearBootstrapCache,
  readBootstrapCache,
  writeBootstrapCache,
} from './lib/localCache.ts';
import {
  enqueuePendingProduct,
  flushPendingProductQueue,
  listPendingProducts,
  removePendingProduct,
  updatePendingProduct,
  type PendingProductItem,
} from './lib/offlineQueue.ts';
import { DashboardPage } from './pages/DashboardPage.tsx';
import { DebtPage } from './pages/DebtPage.tsx';
import { InventoryPage } from './pages/InventoryPage.tsx';
import { OrdersPage } from './pages/OrdersPage.tsx';
import { PosPage } from './pages/PosPage.tsx';
import { StoreMapPage, type ProductLocationInfo } from './pages/StoreMapPage.tsx';

type NavTab = 'pos' | 'inventory' | 'map' | 'debt' | 'orders' | 'dashboard';
type ConnectionStatus = 'connected' | 'reconnecting' | 'disconnected';
export type CreateProductOutcome =
  | { queued: false; product: ProductWithDetails }
  | { queued: true; item: PendingProductItem };

const UI_SCALE_STORAGE_KEY = 'pos_ui_scale';
const SIDEBAR_STORAGE_KEY = 'pos_sidebar_collapsed';

const PAGE_TITLES: Record<NavTab, string> = {
  pos: 'Bán hàng tại quầy',
  inventory: 'Quản lý Kho hàng',
  map: 'Sơ đồ cửa hàng & Kệ hàng',
  debt: 'Sổ nợ khách quen',
  orders: 'Lịch sử Đơn hàng',
  dashboard: 'Báo cáo & Thống kê',
};

const DEFAULT_STORE_MAP: StoreMapData = {
  config: { cols: 24, rows: 16 },
  blocks: [],
  placements: [],
};

const DEFAULT_SETTINGS: StoreSettings = {
  store_name: 'Tạp Hóa Minh Anh',
  store_address: '',
  store_phone: '',
  receipt_footer: 'Cảm ơn quý khách!',
  auto_print_k58: false,
  bank_bin: '970422',
  bank_account_no: '',
  bank_account_name: '',
  search_provider: 'auto',
  serper_api_key: '',
  google_cse_api_key: '',
  google_cse_cx: '',
  ai_provider: 'gemini',
  ai_api_key: '',
  ai_model: '',
  ai_base_url: '',
  custom_categories: [],
  default_category: '',
};

const CONNECTION_STATUS_UI: Record<
  ConnectionStatus,
  { label: string; dotClass: string; pillClass: string }
> = {
  connected: {
    label: 'Trực tuyến',
    dotClass: 'bg-emerald-500',
    pillClass: 'border-emerald-200 bg-emerald-50 text-emerald-800 hover:bg-emerald-100',
  },
  reconnecting: {
    label: 'Đang kết nối lại...',
    dotClass: 'bg-amber-500 animate-pulse',
    pillClass: 'border-amber-200 bg-amber-50 text-amber-800 hover:bg-amber-100',
  },
  disconnected: {
    label: 'Mất kết nối',
    dotClass: 'bg-rose-500',
    pillClass: 'border-rose-200 bg-rose-50 text-rose-800 hover:bg-rose-100',
  },
};

function getInitialSidebarCollapsed(): boolean {
  try {
    return localStorage.getItem(SIDEBAR_STORAGE_KEY) === '1';
  } catch {
    return false;
  }
}

function getInitialUiScale(): UiScale {
  try {
    const saved = localStorage.getItem(UI_SCALE_STORAGE_KEY);
    if (saved === 'small' || saved === 'medium' || saved === 'large') {
      return saved;
    }
  } catch {
    // Ignore storage errors
  }
  return 'medium';
}

function formatServerHostLabel(url: string): string {
  if (!url) return 'Chưa kết nối';
  try {
    return new URL(url).host;
  } catch {
    return url.replace(/^https?:\/\//i, '');
  }
}

export function App() {
  const initialActiveUrl = useMemo(() => getActiveServerUrl(), []);
  const initialHasAuth = useMemo(() => {
    const token = initialActiveUrl ? getTokenForServer(initialActiveUrl) : '';
    return Boolean(initialActiveUrl && token);
  }, [initialActiveUrl]);

  const [serverUrl, setServerUrl] = useState<string>(initialActiveUrl);
  const [connected, setConnected] = useState<boolean>(initialHasAuth);
  const [connectionStatus, setConnectionStatus] = useState<ConnectionStatus>(
    initialHasAuth ? 'reconnecting' : 'disconnected'
  );
  const [connectionEpoch, setConnectionEpoch] = useState(0);
  const [showServerModal, setShowServerModal] = useState(false);
  const [connectMessage, setConnectMessage] = useState('');

  const [activeTab, setActiveTab] = useState<NavTab>('pos');
  const [inventoryFilter, setInventoryFilter] = useState<'all' | 'expiring' | 'low'>('all');
  const [sidebarCollapsed, setSidebarCollapsed] = useState<boolean>(getInitialSidebarCollapsed);
  const [uiScale, setUiScale] = useState<UiScale>(getInitialUiScale);

  const [products, setProducts] = useState<ProductWithDetails[]>([]);
  const [customers, setCustomers] = useState<Customer[]>([]);
  const [orders, setOrders] = useState<Order[]>([]);
  const [settings, setSettings] = useState<StoreSettings>(DEFAULT_SETTINGS);
  const [storeMap, setStoreMap] = useState<StoreMapData>(DEFAULT_STORE_MAP);
  const [mapHighlightProductId, setMapHighlightProductId] = useState<string | null>(null);
  const [posHeaderSlot, setPosHeaderSlot] = useState<HTMLDivElement | null>(null);
  const [loading, setLoading] = useState(initialHasAuth);
  const [hasLoadedOnce, setHasLoadedOnce] = useState(false);
  const [syncTick, setSyncTick] = useState(0);
  const [toast, setToast] = useState<string>('');
  const [showSettings, setShowSettings] = useState(false);
  const [pendingProducts, setPendingProducts] = useState<PendingProductItem[]>([]);
  const [syncingPendingProducts, setSyncingPendingProducts] = useState(false);
  const flushingQueueRef = useRef(false);
  const prevConnectionStatusRef = useRef<ConnectionStatus>(connectionStatus);
  const hasFreshServerDataRef = useRef(false);

  const [printOrder, setPrintOrder] = useState<Order | null>(null);
  const [receiptModalState, setReceiptModalState] = useState<{
    order: Order;
    isNewSale: boolean;
  } | null>(null);

  const showToast = useCallback((msg: string) => {
    setToast(msg);
  }, []);

  useEffect(() => {
    if (!toast) return;
    const t = setTimeout(() => setToast(''), 3000);
    return () => clearTimeout(t);
  }, [toast]);

  const handleUnauthorized = useCallback(() => {
    hasFreshServerDataRef.current = false;
    void clearBootstrapCache(serverUrl);
    setConnected(false);
    setConnectionStatus('disconnected');
    setShowServerModal(false);
    setConnectMessage('Phiên đăng nhập đã hết hạn hoặc mã truy cập không đúng. Vui lòng đăng nhập lại.');
    showToast('Mã truy cập không hợp lệ hoặc đã hết hạn.');
  }, [serverUrl, showToast]);

  useEffect(() => {
    setUnauthorizedHandler(handleUnauthorized);
    return () => setUnauthorizedHandler(null);
  }, [handleUnauthorized]);

  const loadAll = useCallback(async () => {
    setLoading(true);
    try {
      const data = await api.bootstrap();
      hasFreshServerDataRef.current = true;
      setProducts(data.products);
      setCustomers(data.customers);
      setOrders(data.orders);
      setSettings(data.settings);
      setStoreMap(data.store_map ?? DEFAULT_STORE_MAP);
      setHasLoadedOnce(true);
      setSyncTick((t) => t + 1);
      void writeBootstrapCache(serverUrl, data);
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Lỗi tải dữ liệu.');
    } finally {
      setLoading(false);
    }
  }, [serverUrl, showToast]);

  const reloadResource = useCallback(async (resource: SyncResource) => {
    try {
      switch (resource) {
        case 'products': {
          const nextProducts = await api.listProducts();
          setProducts(nextProducts);
          setSyncTick((t) => t + 1);
          break;
        }
        case 'customers': {
          const nextCustomers = await api.listCustomers();
          setCustomers(nextCustomers);
          setSyncTick((t) => t + 1);
          break;
        }
        case 'orders': {
          const nextOrders = await api.listOrders();
          setOrders(nextOrders);
          setSyncTick((t) => t + 1);
          break;
        }
        case 'settings': {
          const nextSettings = await api.getSettings();
          setSettings(nextSettings);
          break;
        }
        case 'map': {
          const nextMap = await api.getStoreMap();
          setStoreMap(nextMap);
          break;
        }
        case 'all': {
          const data = await api.bootstrap();
          hasFreshServerDataRef.current = true;
          setProducts(data.products);
          setCustomers(data.customers);
          setOrders(data.orders);
          setSettings(data.settings);
          setStoreMap(data.store_map ?? DEFAULT_STORE_MAP);
          setHasLoadedOnce(true);
          setSyncTick((t) => t + 1);
          break;
        }
      }
    } catch {
      // Background SSE refresh errors are ignored; connection status reflects transport state
    }
  }, []);

  useEffect(() => {
    if (!connected) {
      hasFreshServerDataRef.current = false;
      return;
    }
    hasFreshServerDataRef.current = false;
    let cancelled = false;
    void readBootstrapCache(serverUrl).then((cached) => {
      if (cancelled || !cached || hasFreshServerDataRef.current) return;
      setProducts(cached.products);
      setCustomers(cached.customers);
      setOrders(cached.orders);
      setSettings(cached.settings);
      setStoreMap(cached.store_map ?? DEFAULT_STORE_MAP);
      setHasLoadedOnce(true);
    });
    void loadAll();
    return () => {
      cancelled = true;
    };
  }, [connected, serverUrl, connectionEpoch, loadAll]);

  useEffect(() => {
    if (!connected || !hasLoadedOnce || !hasFreshServerDataRef.current) return;
    const timer = window.setTimeout(() => {
      void writeBootstrapCache(serverUrl, {
        products,
        customers,
        orders,
        settings,
        store_map: storeMap,
      });
    }, 500);
    return () => window.clearTimeout(timer);
  }, [connected, hasLoadedOnce, serverUrl, products, customers, orders, settings, storeMap]);

  useEffect(() => {
    if (!connected) {
      setConnectionStatus('disconnected');
      return;
    }

    const clientId = getClientId();
    const unsubscribe = api.subscribeEvents({
      onStatus: setConnectionStatus,
      onUnauthorized: handleUnauthorized,
      onEvent: (event: ServerSyncEvent) => {
        if (event.client_id && event.client_id === clientId) return;
        void reloadResource(event.type);
      },
    });

    return unsubscribe;
  }, [connected, serverUrl, connectionEpoch, handleUnauthorized, reloadResource]);

  useEffect(() => {
    document.documentElement.dataset.uiScale = uiScale;
    try {
      localStorage.setItem(UI_SCALE_STORAGE_KEY, uiScale);
    } catch {
      // Ignore storage errors
    }
  }, [uiScale]);

  const handleChangeUiScale = useCallback((nextScale: UiScale) => {
    setUiScale(nextScale);
  }, []);

  const triggerPrintK58 = useCallback((order: Order) => {
    setPrintOrder(order);
    setTimeout(() => {
      window.print();
    }, 180);
  }, []);

  const handleReprintOrder = useCallback((order: Order) => {
    setPrintOrder(order);
    setReceiptModalState({ order, isNewSale: false });
  }, []);

  const handleVoidOrder = useCallback(
    async (orderId: string, reason: string) => {
      await api.voidOrder(orderId, reason);
      await loadAll();
      showToast('Đã hủy đơn và hoàn lại tồn kho / công nợ.');
    },
    [loadAll, showToast]
  );

  const alertCount = useMemo(
    () =>
      products.filter((p) => {
        const d = daysUntilExpiry(p.nearest_expiry_date);
        return (d !== null && d <= 30) || p.current_stock <= p.min_stock;
      }).length,
    [products]
  );

  const totalDebt = useMemo(
    () => customers.reduce((sum, c) => sum + c.total_debt, 0),
    [customers]
  );

  const handleFindOnMap = useCallback((productId: string) => {
    setMapHighlightProductId(productId);
    setActiveTab('map');
  }, []);

  const flushPendingProducts = useCallback(
    async (includeErrors = false) => {
      if (flushingQueueRef.current) return;
      if (typeof navigator !== 'undefined' && navigator.onLine === false) return;
      flushingQueueRef.current = true;
      setSyncingPendingProducts(true);
      try {
        const result = await flushPendingProductQueue({
          serverUrl,
          includeErrors,
          createProduct: (input) => api.createProduct(input),
          uploadProductImage: (productId, dataUrl) =>
            api.uploadProductImage(productId, dataUrl),
          isOfflineError: isNetworkError,
          onQueueChanged: (items) => setPendingProducts(items),
        });
        setPendingProducts(result.remaining);
        if (result.syncedCount > 0) {
          await reloadResource('products');
        }
        if (result.syncedCount > 0 && result.failedCount > 0) {
          showToast(
            `Đã đồng bộ ${result.syncedCount} sản phẩm; còn ${result.failedCount} sản phẩm lỗi — vui lòng kiểm tra trong Kho hàng.`
          );
        } else if (result.syncedCount > 0) {
          showToast(
            result.imageWarningCount > 0
              ? `Đã tự đồng bộ ${result.syncedCount} sản phẩm (${result.imageWarningCount} ảnh chưa tải được).`
              : `Đã tự đồng bộ ${result.syncedCount} sản phẩm lên máy chủ.`
          );
        } else if (result.failedCount > 0) {
          showToast(
            `Có ${result.failedCount} sản phẩm lỗi đồng bộ — vui lòng kiểm tra trong Kho hàng.`
          );
        }
      } finally {
        flushingQueueRef.current = false;
        setSyncingPendingProducts(false);
      }
    },
    [serverUrl, reloadResource, showToast]
  );

  useEffect(() => {
    if (!connected) {
      setPendingProducts([]);
      return;
    }
    let cancelled = false;
    void listPendingProducts(serverUrl).then((items) => {
      if (cancelled) return;
      setPendingProducts(items);
      const hasActionable = items.some(
        (item) => item.status === 'pending' || item.status === 'syncing'
      );
      if (hasActionable && (typeof navigator === 'undefined' || navigator.onLine !== false)) {
        void flushPendingProducts(false);
      }
    });
    return () => {
      cancelled = true;
    };
  }, [connected, serverUrl, flushPendingProducts]);

  useEffect(() => {
    const prev = prevConnectionStatusRef.current;
    prevConnectionStatusRef.current = connectionStatus;
    if (
      connected &&
      connectionStatus === 'connected' &&
      (prev === 'reconnecting' || prev === 'disconnected')
    ) {
      void flushPendingProducts(false);
      void loadAll();
    }
  }, [connected, connectionStatus, flushPendingProducts, loadAll]);

  useEffect(() => {
    if (!connected || typeof window === 'undefined') return;
    const handleOnline = () => {
      void flushPendingProducts(false);
    };
    window.addEventListener('online', handleOnline);
    return () => window.removeEventListener('online', handleOnline);
  }, [connected, flushPendingProducts]);

  const handleCreateProduct = useCallback(
    async (
      input: UpsertProductInput,
      options?: { imageDataUrl?: string; replacePendingId?: string }
    ): Promise<CreateProductOutcome> => {
      const online = typeof navigator === 'undefined' || navigator.onLine !== false;
      if (online) {
        try {
          const created = await api.createProduct(input);
          let imageWarning = '';
          if (options?.imageDataUrl) {
            try {
              await api.uploadProductImage(created.id, options.imageDataUrl);
            } catch (err) {
              imageWarning =
                err instanceof Error
                  ? ` nhưng chưa tải được ảnh: ${err.message}`
                  : ' nhưng chưa tải được ảnh.';
            }
          }
          if (options?.replacePendingId) {
            await removePendingProduct(options.replacePendingId);
            setPendingProducts(await listPendingProducts(serverUrl));
          }
          await reloadResource('products');
          showToast(
            imageWarning
              ? `Đã lưu sản phẩm "${created.name}"${imageWarning}`
              : `Đã lưu sản phẩm "${created.name}" vào kho.`
          );
          return { queued: false, product: created };
        } catch (err) {
          if (!isNetworkError(err)) {
            throw err;
          }
        }
      }

      let item: PendingProductItem;
      if (options?.replacePendingId) {
        const existing = pendingProducts.find((p) => p.id === options.replacePendingId);
        item = {
          id: options.replacePendingId,
          serverUrl,
          createdAt: existing?.createdAt ?? new Date().toISOString(),
          input,
          ...(options.imageDataUrl ? { imageDataUrl: options.imageDataUrl } : {}),
          status: 'pending',
          error: undefined,
        };
        await updatePendingProduct(item);
      } else {
        item = await enqueuePendingProduct(serverUrl, input, options?.imageDataUrl);
      }
      setPendingProducts(await listPendingProducts(serverUrl));
      showToast(
        `Đang ngoại tuyến — đã lưu tạm "${input.name}" vào hàng đợi, sẽ tự đồng bộ khi có mạng.`
      );
      return { queued: true, item };
    },
    [pendingProducts, reloadResource, serverUrl, showToast]
  );

  const handleQueueOfflineProducts = useCallback(
    async (items: UpsertProductInput[]) => {
      if (items.length === 0) return;
      for (const item of items) {
        await enqueuePendingProduct(serverUrl, item);
      }
      setPendingProducts(await listPendingProducts(serverUrl));
      showToast(
        `Đang ngoại tuyến — đã đưa ${items.length} sản phẩm vào hàng đợi tự đồng bộ.`
      );
    },
    [serverUrl, showToast]
  );

  const handleDiscardPendingProduct = useCallback(
    async (id: string) => {
      await removePendingProduct(id);
      setPendingProducts(await listPendingProducts(serverUrl));
    },
    [serverUrl]
  );

  const handleProductUpdated = useCallback((updated: ProductWithDetails) => {
    setProducts((prev) =>
      prev.map((item) => (item.id === updated.id ? updated : item))
    );
  }, []);

  const productLocations = useMemo(() => {
    const blockById = new Map(storeMap.blocks.map((b) => [b.id, b]));
    const result: Record<string, ProductLocationInfo[]> = {};
    for (const pl of storeMap.placements) {
      const block = blockById.get(pl.block_id);
      if (!block) continue;
      if (!result[pl.product_id]) result[pl.product_id] = [];
      result[pl.product_id].push({
        blockId: block.id,
        blockCode: block.code,
        blockName: block.name,
        tier: pl.tier,
        slotNote: pl.slot_note,
      });
    }
    for (const list of Object.values(result)) {
      list.sort((a, b) => a.blockCode.localeCompare(b.blockCode) || a.tier - b.tier);
    }
    return result;
  }, [storeMap.blocks, storeMap.placements]);

  const categories = useMemo(
    () => mergeProductCategories(settings.custom_categories, products),
    [settings.custom_categories, products]
  );

  const handleAddCategory = useCallback(
    async (rawName: string): Promise<string> => {
      const name = rawName.trim();
      if (!name) {
        throw new Error('Vui lòng nhập tên danh mục.');
      }
      const existing = categories.find((c) => c.toLowerCase() === name.toLowerCase());
      if (existing) {
        return existing;
      }
      const updated = await api.updateSettings({
        custom_categories: [...settings.custom_categories, name],
      });
      setSettings(updated);
      showToast(`Đã thêm danh mục "${name}".`);
      return name;
    },
    [categories, settings.custom_categories, showToast]
  );

  const handleDeleteCategory = useCallback(
    async (name: string): Promise<void> => {
      const next = settings.custom_categories.filter((c) => c !== name);
      const updated = await api.updateSettings(
        settings.default_category === name
          ? { custom_categories: next, default_category: '' }
          : { custom_categories: next }
      );
      setSettings(updated);
      showToast(`Đã xóa danh mục "${name}" khỏi danh sách tùy chỉnh.`);
    },
    [settings.custom_categories, settings.default_category, showToast]
  );

  const handleSetDefaultCategory = useCallback(
    async (name: string): Promise<void> => {
      const trimmed = name.trim();
      const updated = await api.updateSettings({ default_category: trimmed });
      setSettings(updated);
      showToast(
        trimmed
          ? `Đã đặt "${trimmed}" làm danh mục mặc định khi thêm sản phẩm.`
          : 'Đã đặt lại danh mục mặc định.'
      );
    },
    [showToast]
  );

  const toggleSidebar = useCallback(() => {
    setSidebarCollapsed((prev) => {
      const next = !prev;
      try {
        localStorage.setItem(SIDEBAR_STORAGE_KEY, next ? '1' : '0');
      } catch {
        // Ignore storage errors
      }
      return next;
    });
  }, []);

  const serverHostLabel = useMemo(() => formatServerHostLabel(serverUrl), [serverUrl]);
  const statusUi = CONNECTION_STATUS_UI[connectionStatus];

  if (!connected) {
    return (
      <>
        <ServerConnectScreen
          mode="screen"
          initialUrl={serverUrl}
          initialMessage={connectMessage}
          onConnected={(nextUrl) => {
            setServerUrl(nextUrl);
            setConnectMessage('');
            setHasLoadedOnce(false);
            setConnected(true);
            setConnectionStatus('reconnecting');
            setConnectionEpoch((e) => e + 1);
          }}
        />
        {toast && (
          <div className="fixed bottom-5 right-5 z-50 flex items-center gap-2.5 rounded-xl border border-slate-700 bg-slate-900 px-4 py-3 text-sm font-bold text-white shadow-2xl">
            <span className="h-2.5 w-2.5 shrink-0 rounded-full bg-emerald-400" />
            <span>{toast}</span>
          </div>
        )}
      </>
    );
  }

  return (
    <>
      <div
        className={`app-shell flex bg-[#f3f5f9] text-slate-900 ${
          activeTab === 'map' ? 'h-dvh overflow-hidden' : 'min-h-screen'
        }`}
      >
        {/* Desktop Collapsible Left Sidebar */}
        <aside
          className={`hidden lg:flex shrink-0 flex-col bg-slate-900 text-slate-200 border-r border-slate-800 transition-all duration-200 sticky top-0 h-screen ${
            sidebarCollapsed ? 'w-[4.5rem]' : 'w-60'
          }`}
        >
          {/* Brand Header */}
          <div
            className={`flex h-14 items-center border-b border-slate-800 px-3 ${
              sidebarCollapsed ? 'justify-center' : 'justify-between gap-2'
            }`}
          >
            <div className="flex items-center gap-2.5 min-w-0">
              <div className="flex h-9 w-9 shrink-0 items-center justify-center overflow-hidden rounded-xl bg-white shadow-sm">
                <img src="./icon.png" alt="Tạp Hóa POS" className="h-full w-full object-contain" />
              </div>
              {!sidebarCollapsed && (
                <div className="min-w-0">
                  <div className="truncate text-sm font-extrabold leading-tight text-white">
                    {settings.store_name}
                  </div>
                  <div className="truncate text-[0.6875rem] font-semibold text-slate-400">
                    {serverHostLabel}
                  </div>
                </div>
              )}
            </div>
            {!sidebarCollapsed && (
              <button
                type="button"
                onClick={toggleSidebar}
                title="Thu gọn thanh bên"
                className="rounded-lg p-1.5 text-slate-400 hover:bg-slate-800 hover:text-white transition"
              >
                <PanelLeftClose className="h-4 w-4" />
              </button>
            )}
          </div>

          {sidebarCollapsed && (
            <div className="flex justify-center border-b border-slate-800 py-2">
              <button
                type="button"
                onClick={toggleSidebar}
                title="Mở rộng thanh bên"
                className="rounded-lg p-1.5 text-slate-400 hover:bg-slate-800 hover:text-white transition"
              >
                <PanelLeftOpen className="h-4 w-4" />
              </button>
            </div>
          )}

          {/* Primary Nav */}
          <nav className="pos-scroll flex-1 overflow-y-auto px-2.5 py-3 space-y-1">
            {(
              [
                { id: 'pos', label: 'Bán hàng', icon: ShoppingBag },
                { id: 'inventory', label: 'Kho hàng', icon: Package },
                { id: 'map', label: 'Sơ đồ', icon: MapIcon },
                { id: 'debt', label: 'Sổ nợ', icon: BookOpen },
                { id: 'orders', label: 'Đơn hàng', icon: Receipt },
                { id: 'dashboard', label: 'Báo cáo', icon: BarChart3 },
              ] as const
            ).map((item) => {
              const Icon = item.icon;
              const isActive = activeTab === item.id;
              const handleSelect = () => {
                if (item.id === 'inventory') setInventoryFilter('all');
                setActiveTab(item.id);
              };

              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={handleSelect}
                  title={item.label}
                  className={`relative flex w-full items-center rounded-xl transition font-bold text-sm ${
                    sidebarCollapsed ? 'justify-center px-2 py-3' : 'justify-between px-3 py-2.5'
                  } ${
                    isActive
                      ? 'bg-blue-600 text-white shadow-sm'
                      : 'text-slate-300 hover:bg-slate-800 hover:text-white'
                  }`}
                >
                  <span className="flex items-center gap-2.5 min-w-0">
                    <Icon className="h-5 w-5 shrink-0" />
                    {!sidebarCollapsed && <span className="truncate">{item.label}</span>}
                  </span>

                  {item.id === 'inventory' && alertCount > 0 && (
                    sidebarCollapsed ? (
                      <span className="absolute right-2 top-2 h-2 w-2 rounded-full bg-rose-500 ring-2 ring-slate-900" />
                    ) : (
                      <span
                        className={`rounded-full px-2 py-0.5 text-[0.6875rem] font-extrabold ${
                          isActive
                            ? 'bg-white/20 text-white'
                            : 'bg-rose-500/20 text-rose-300'
                        }`}
                      >
                        {alertCount}
                      </span>
                    )
                  )}

                  {item.id === 'debt' && totalDebt > 0 && (
                    sidebarCollapsed ? (
                      <span className="absolute right-2 top-2 h-2 w-2 rounded-full bg-amber-400 ring-2 ring-slate-900" />
                    ) : (
                      <span
                        className={`rounded-full px-2 py-0.5 text-[0.6875rem] font-extrabold tabular-nums ${
                          isActive
                            ? 'bg-white/20 text-white'
                            : 'bg-amber-500/20 text-amber-300'
                        }`}
                      >
                        {formatVND(totalDebt)}
                      </span>
                    )
                  )}
                </button>
              );
            })}
          </nav>

          {/* Sidebar Utility Footer */}
          <div className="border-t border-slate-800 p-2.5">
            <button
              type="button"
              onClick={() => setShowSettings(true)}
              title="Cài đặt cửa hàng"
              className={`flex w-full items-center rounded-xl text-sm font-bold text-slate-300 hover:bg-slate-800 hover:text-white transition ${
                sidebarCollapsed ? 'justify-center px-2 py-2.5' : 'gap-2.5 px-3 py-2.5'
              }`}
            >
              <Settings className="h-5 w-5 shrink-0" />
              {!sidebarCollapsed && <span>Cài đặt</span>}
            </button>
          </div>
        </aside>

        {/* Right Workspace Column */}
        <div
          className={`flex min-w-0 flex-1 flex-col ${
            activeTab === 'map' ? 'h-full min-h-0 overflow-hidden' : ''
          }`}
        >
          {/* Slim Top Context Bar */}
          <header className="sticky top-0 z-30 border-b border-slate-200 bg-white/95 pt-[env(safe-area-inset-top)] backdrop-blur-sm">
            <div className="mx-auto flex h-12 max-w-[1680px] items-center justify-between gap-2 px-2.5 sm:px-4 lg:h-14">
              <div
                className={`flex items-center gap-2 sm:gap-3 min-w-0 ${
                  activeTab === 'pos' ? 'lg:hidden' : ''
                }`}
              >
                <div className="flex lg:hidden h-8 w-8 shrink-0 items-center justify-center overflow-hidden rounded-lg bg-white border border-slate-200 shadow-sm">
                  <img src="./icon.png" alt="Tạp Hóa POS" className="h-full w-full object-contain" />
                </div>
                <div className="min-w-0">
                  <h1 className="truncate text-sm sm:text-base font-extrabold leading-tight text-slate-900">
                    {PAGE_TITLES[activeTab]}
                  </h1>
                  <div className="hidden sm:block truncate text-[0.6875rem] font-semibold text-slate-500">
                    {settings.store_name} • Máy chủ: {serverHostLabel}
                  </div>
                </div>
              </div>

              {activeTab === 'pos' && (
                <div
                  ref={setPosHeaderSlot}
                  className="hidden lg:flex flex-1 min-w-0 max-w-2xl items-center"
                />
              )}

              <div className="flex shrink-0 items-center gap-1 sm:gap-1.5">
                <button
                  type="button"
                  onClick={() => setShowServerModal(true)}
                  title={`Trạng thái máy chủ: ${statusUi.label} — Bấm để đổi máy chủ`}
                  className={`flex items-center gap-1.5 rounded-xl border px-2 py-1.5 sm:px-2.5 text-xs font-extrabold transition ${statusUi.pillClass}`}
                >
                  <span className={`h-2 w-2 shrink-0 rounded-full ${statusUi.dotClass}`} />
                  <Server className="h-3.5 w-3.5 sm:hidden" />
                  <span className="hidden sm:inline">{statusUi.label}</span>
                </button>

                {pendingProducts.length > 0 && (() => {
                  const hasError = pendingProducts.some((p) => p.status === 'error');
                  return (
                    <button
                      type="button"
                      onClick={() => {
                        setActiveTab('inventory');
                        if (typeof navigator === 'undefined' || navigator.onLine !== false) {
                          void flushPendingProducts(true);
                        }
                      }}
                      title={
                        hasError
                          ? `Có ${pendingProducts.length} sản phẩm chờ đồng bộ (có lỗi) — Bấm để mở Kho hàng và thử lại`
                          : `${pendingProducts.length} sản phẩm chờ đồng bộ — Bấm để mở Kho hàng`
                      }
                      className={`flex items-center gap-1.5 rounded-xl border px-2 py-1.5 sm:px-2.5 text-xs font-extrabold transition ${
                        hasError
                          ? 'border-rose-200 bg-rose-50 text-rose-800 hover:bg-rose-100'
                          : 'border-amber-200 bg-amber-50 text-amber-800 hover:bg-amber-100'
                      }`}
                    >
                      {syncingPendingProducts ? (
                        <Loader2 className="h-3.5 w-3.5 shrink-0 animate-spin" />
                      ) : (
                        <CloudUpload className="h-3.5 w-3.5 shrink-0" />
                      )}
                      <span className="hidden sm:inline">
                        Chờ đồng bộ ({pendingProducts.length})
                      </span>
                      <span className="sm:hidden">({pendingProducts.length})</span>
                    </button>
                  );
                })()}

                <div
                  role="group"
                  aria-label="Cỡ hiển thị giao diện"
                  title="Đổi kích thước chữ & nút bấm"
                  className="hidden sm:flex items-center rounded-xl border border-slate-200 bg-slate-100/80 p-0.5"
                >
                  {(
                    [
                      { value: 'small', label: 'Nhỏ' },
                      { value: 'medium', label: 'Vừa' },
                      { value: 'large', label: 'Lớn' },
                    ] as const
                  ).map((opt) => (
                    <button
                      key={opt.value}
                      type="button"
                      onClick={() => handleChangeUiScale(opt.value)}
                      aria-pressed={uiScale === opt.value}
                      className={`rounded-lg px-2.5 py-1 text-xs font-extrabold transition ${
                        uiScale === opt.value
                          ? 'bg-blue-600 text-white shadow-sm'
                          : 'text-slate-600 hover:bg-white hover:text-slate-900'
                      }`}
                    >
                      {opt.label}
                    </button>
                  ))}
                </div>
                <button
                  onClick={() => void loadAll()}
                  title="Tải lại dữ liệu từ máy chủ"
                  className="rounded-xl border border-slate-200 bg-white p-1.5 sm:p-2 text-slate-600 hover:bg-slate-100 hover:text-slate-900 transition"
                >
                  <RefreshCw className={`h-4 w-4 ${loading ? 'animate-spin' : ''}`} />
                </button>
                <button
                  onClick={() => setShowSettings(true)}
                  title="Cài đặt cửa hàng"
                  className="flex items-center gap-1.5 rounded-xl border border-slate-200 bg-white p-1.5 sm:px-3 sm:py-1.5 text-sm font-bold text-slate-700 hover:bg-slate-100 hover:text-slate-900 transition"
                >
                  <Settings className="h-4 w-4" />
                  <span className="hidden sm:inline">Cài đặt</span>
                </button>
              </div>
            </div>
          </header>

          {/* Main Content */}
          <main
            className={
              activeTab === 'map'
                ? 'flex w-full flex-1 min-h-0 flex-col overflow-hidden p-1.5 pb-[62px] sm:p-2.5 sm:pb-[68px] lg:p-3 lg:pb-3'
                : activeTab === 'pos'
                  ? 'mx-auto w-full max-w-[1680px] flex-1 p-2.5 pb-36 sm:p-4 sm:pb-36 lg:p-4 lg:pb-4'
                  : 'mx-auto w-full max-w-[1680px] flex-1 p-2.5 pb-20 sm:p-4 sm:pb-24 lg:p-4 lg:pb-4'
            }
          >
            {!hasLoadedOnce && loading && products.length === 0 ? (
              <div className="rounded-2xl border border-slate-200 bg-white p-16 text-center text-base font-bold text-slate-500">
                Đang tải dữ liệu từ máy chủ...
              </div>
            ) : (
              <>
                {activeTab === 'pos' && (
                  <PosPage
                    products={products}
                    customers={customers}
                    settings={settings}
                    uiScale={uiScale}
                    categories={categories}
                    productLocations={productLocations}
                    desktopSearchSlot={posHeaderSlot}
                    onFindOnMap={handleFindOnMap}
                    onCreateProduct={(input) => handleCreateProduct(input)}
                    onCreateCustomer={async (input) => {
                      const created = await api.createCustomer(input);
                      setCustomers((prev) => [...prev, created]);
                      showToast(`Đã thêm khách hàng: ${created.name}`);
                      return created;
                    }}
                    onCompleteOrder={async (params) => {
                      const order = await api.createOrder(params);
                      await loadAll();
                      setPrintOrder(order);
                      setReceiptModalState({ order, isNewSale: true });
                      if (settings.auto_print_k58) {
                        triggerPrintK58(order);
                      }
                      showToast(`Đã lưu đơn ${order.order_code} (${formatVND(order.total)})`);
                      return order;
                    }}
                    onToast={showToast}
                  />
                )}

                {activeTab === 'inventory' && (
                  <InventoryPage
                    products={products}
                    categories={categories}
                    customCategories={settings.custom_categories}
                    defaultCategory={settings.default_category}
                    productLocations={productLocations}
                    onFindOnMap={handleFindOnMap}
                    onProductUpdated={handleProductUpdated}
                    onAddCategory={handleAddCategory}
                    onDeleteCategory={handleDeleteCategory}
                    onSetDefaultCategory={handleSetDefaultCategory}
                    initialFilter={inventoryFilter}
                    pendingProducts={pendingProducts}
                    syncingPendingProducts={syncingPendingProducts}
                    onRetryPendingProducts={() => {
                      void flushPendingProducts(true);
                    }}
                    onDiscardPendingProduct={handleDiscardPendingProduct}
                    onQueueOfflineProducts={handleQueueOfflineProducts}
                    onCreateProduct={handleCreateProduct}
                    onUpdateProduct={async (id, input) => {
                      await api.updateProduct(id, input);
                      await reloadResource('products');
                      showToast('Đã cập nhật sản phẩm.');
                    }}
                    onDeleteProduct={async (id) => {
                      await api.deleteProduct(id);
                      await reloadResource('products');
                      showToast('Đã xóa sản phẩm.');
                    }}
                    onBulkDelete={async (ids) => {
                      const res = await api.bulkDeleteProducts(ids);
                      await reloadResource('products');
                      showToast(`Đã xóa ${res.deleted} sản phẩm đã chọn.`);
                    }}
                    onBulkUpdate={async (ids: string[], patch: BulkUpdateProductsPatch) => {
                      const res = await api.bulkUpdateProducts(ids, patch);
                      await reloadResource('products');
                      if (patch.price_adjustment) {
                        showToast(`Đã cập nhật giá cho ${res.updated} sản phẩm đã chọn.`);
                      } else {
                        showToast(`Đã cập nhật ${res.updated} sản phẩm đã chọn.`);
                      }
                    }}
                    onStockIn={async (id, input) => {
                      await api.stockIn(id, input);
                      await reloadResource('products');
                      showToast('Đã nhập hàng và cập nhật giá vốn bình quân.');
                    }}
                    onAdjustStock={async (id, input) => {
                      await api.adjustStock(id, input);
                      await reloadResource('products');
                      showToast('Đã cập nhật kiểm kho.');
                    }}
                    onImported={async () => {
                      await reloadResource('products');
                      showToast('Đã nhập danh sách sản phẩm từ CSV.');
                    }}
                    onToast={showToast}
                  />
                )}

                {activeTab === 'map' && (
                  <StoreMapPage
                    storeMap={storeMap}
                    products={products}
                    highlightProductId={mapHighlightProductId}
                    onClearHighlight={() => setMapHighlightProductId(null)}
                    onMapUpdated={setStoreMap}
                    onProductUpdated={handleProductUpdated}
                    onToast={showToast}
                  />
                )}

                {activeTab === 'debt' && (
                  <DebtPage
                    customers={customers}
                    orders={orders}
                    onReprint={handleReprintOrder}
                    onVoidOrder={handleVoidOrder}
                    onCreateCustomer={async (input) => {
                      const created = await api.createCustomer(input);
                      setCustomers((prev) => [...prev, created]);
                      showToast(`Đã thêm khách hàng: ${created.name}`);
                      return created;
                    }}
                    onPayDebt={async (customerId, input) => {
                      await api.payDebt(customerId, input);
                      await loadAll();
                      showToast(`Đã ghi nhận thu nợ ${formatVND(input.amount)}`);
                    }}
                    onDeleteCustomer={async (customerId) => {
                      await api.deleteCustomer(customerId);
                      await loadAll();
                      showToast('Đã xóa khách hàng khỏi sổ nợ.');
                    }}
                    onToast={showToast}
                  />
                )}

                {activeTab === 'orders' && (
                  <OrdersPage
                    orders={orders}
                    onReprint={handleReprintOrder}
                    onVoidOrder={handleVoidOrder}
                    onToast={showToast}
                  />
                )}

                {activeTab === 'dashboard' && (
                  <DashboardPage
                    syncTick={syncTick}
                    onJumpInventory={(filter) => {
                      setInventoryFilter(filter);
                      setActiveTab('inventory');
                    }}
                    onJumpDebt={() => setActiveTab('debt')}
                    onToast={showToast}
                  />
                )}
              </>
            )}
          </main>
        </div>

        {/* Mobile Fixed Bottom Tab Bar */}
        <nav
          aria-label="Điều hướng chính"
          className="lg:hidden fixed inset-x-0 bottom-0 z-40 grid grid-cols-6 border-t border-slate-200 bg-white/95 backdrop-blur-md pb-[env(safe-area-inset-bottom)] shadow-[0_-2px_10px_rgba(15,23,42,0.06)]"
        >
          {(
            [
              { id: 'pos', label: 'Bán', icon: ShoppingBag },
              { id: 'inventory', label: 'Kho', icon: Package },
              { id: 'map', label: 'Sơ đồ', icon: MapIcon },
              { id: 'debt', label: 'Sổ nợ', icon: BookOpen },
              { id: 'orders', label: 'Đơn', icon: Receipt },
              { id: 'dashboard', label: 'Báo cáo', icon: BarChart3 },
            ] as const
          ).map((item) => {
            const Icon = item.icon;
            const isActive = activeTab === item.id;
            return (
              <button
                key={item.id}
                type="button"
                aria-current={isActive ? 'page' : undefined}
                onClick={() => {
                  if (item.id === 'inventory') setInventoryFilter('all');
                  setActiveTab(item.id);
                }}
                className={`relative flex min-h-[54px] flex-col items-center justify-center gap-0.5 px-1 py-1.5 text-[10px] leading-tight transition ${
                  isActive ? 'text-blue-600 font-extrabold' : 'text-slate-500 font-semibold'
                }`}
              >
                {isActive && (
                  <span className="absolute inset-x-2.5 top-0 h-0.5 rounded-b-full bg-blue-600" />
                )}
                <Icon className="h-5 w-5 shrink-0" />
                <span className="truncate max-w-full">{item.label}</span>
                {item.id === 'inventory' && alertCount > 0 && (
                  <span className="absolute right-[calc(50%-14px)] top-1.5 h-2 w-2 rounded-full bg-rose-500 ring-2 ring-white" />
                )}
              </button>
            );
          })}
        </nav>

        {/* Toast */}
        {toast && (
          <div className="fixed bottom-20 left-3 right-3 z-50 flex items-center gap-2.5 rounded-xl border border-slate-700 bg-slate-900 px-4 py-3 text-sm font-bold text-white shadow-2xl sm:left-auto sm:right-5 lg:bottom-5">
            <span className="h-2.5 w-2.5 shrink-0 rounded-full bg-emerald-400" />
            <span>{toast}</span>
          </div>
        )}

        {receiptModalState && (
          <ReceiptModal
            order={receiptModalState.order}
            settings={settings}
            isNewSale={receiptModalState.isNewSale}
            onPrint={() => triggerPrintK58(receiptModalState.order)}
            onClose={() => setReceiptModalState(null)}
          />
        )}

        {showSettings && (
          <SettingsModal
            settings={settings}
            uiScale={uiScale}
            onChangeUiScale={handleChangeUiScale}
            serverUrl={serverUrl}
            onOpenServerSwitch={() => setShowServerModal(true)}
            onSave={async (next) => {
              const updated = await api.updateSettings(next);
              setSettings(updated);
              showToast('Đã lưu cài đặt cửa hàng.');
            }}
            onResetDemo={async () => {
              const data = await api.resetDemo();
              hasFreshServerDataRef.current = true;
              setProducts(data.products);
              setCustomers(data.customers);
              setOrders(data.orders);
              setSettings(data.settings);
              setStoreMap(data.store_map ?? DEFAULT_STORE_MAP);
              setMapHighlightProductId(null);
              setSyncTick((t) => t + 1);
              showToast('Đã khôi phục dữ liệu mẫu.');
            }}
            onClose={() => setShowSettings(false)}
          />
        )}

        {showServerModal && (
          <ServerConnectScreen
            mode="modal"
            initialUrl={serverUrl}
            onConnected={(nextUrl) => {
              const changed = nextUrl !== serverUrl;
              hasFreshServerDataRef.current = false;
              setServerUrl(nextUrl);
              setShowServerModal(false);
              setConnectMessage('');
              if (changed) {
                setHasLoadedOnce(false);
              }
              setConnectionStatus('reconnecting');
              setConnectionEpoch((e) => e + 1);
              showToast(`Đã kết nối tới ${formatServerHostLabel(nextUrl)}`);
            }}
            onClose={() => setShowServerModal(false)}
          />
        )}
      </div>

      {/* Hidden K58 Thermal Print Root */}
      <div id="thermal-receipt-root">
        {printOrder ? <ReceiptK58 order={printOrder} settings={settings} /> : null}
      </div>
    </>
  );
}

export default App;
