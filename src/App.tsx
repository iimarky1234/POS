import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  BarChart3,
  BookOpen,
  Package,
  PanelLeftClose,
  PanelLeftOpen,
  Receipt,
  RefreshCw,
  Settings,
  ShoppingBag,
} from 'lucide-react';
import { daysUntilExpiry, formatVND } from '../shared/format.ts';
import type {
  Customer,
  Order,
  ProductWithDetails,
  StoreSettings,
  UiScale,
} from '../shared/types.ts';
import { api } from './api.ts';
import { ReceiptK58 } from './components/ReceiptK58.tsx';
import { ReceiptModal } from './components/ReceiptModal.tsx';
import { SettingsModal } from './components/SettingsModal.tsx';
import { DashboardPage } from './pages/DashboardPage.tsx';
import { DebtPage } from './pages/DebtPage.tsx';
import { InventoryPage } from './pages/InventoryPage.tsx';
import { OrdersPage } from './pages/OrdersPage.tsx';
import { PosPage } from './pages/PosPage.tsx';

type NavTab = 'pos' | 'inventory' | 'debt' | 'orders' | 'dashboard';

const UI_SCALE_STORAGE_KEY = 'pos_ui_scale';
const SIDEBAR_STORAGE_KEY = 'pos_sidebar_collapsed';

const PAGE_TITLES: Record<NavTab, string> = {
  pos: 'Bán hàng tại quầy',
  inventory: 'Quản lý Kho hàng',
  debt: 'Sổ nợ khách quen',
  orders: 'Lịch sử Đơn hàng',
  dashboard: 'Báo cáo & Thống kê',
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

export function App() {
  const [activeTab, setActiveTab] = useState<NavTab>('pos');
  const [inventoryFilter, setInventoryFilter] = useState<'all' | 'expiring' | 'low'>('all');
  const [sidebarCollapsed, setSidebarCollapsed] = useState<boolean>(getInitialSidebarCollapsed);

  const [products, setProducts] = useState<ProductWithDetails[]>([]);
  const [customers, setCustomers] = useState<Customer[]>([]);
  const [orders, setOrders] = useState<Order[]>([]);
  const [settings, setSettings] = useState<StoreSettings>({
    store_name: 'Tạp Hóa Minh Anh',
    store_address: '',
    store_phone: '',
    receipt_footer: 'Cảm ơn quý khách!',
    auto_print_k58: false,
    cups_printer_name: '',
    direct_cups_print: false,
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
    ui_scale: getInitialUiScale(),
  });
  const [loading, setLoading] = useState(true);
  const [dataDir, setDataDir] = useState<string>('');
  const [toast, setToast] = useState<string>('');
  const [showSettings, setShowSettings] = useState(false);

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

  const loadAll = useCallback(async () => {
    setLoading(true);
    try {
      const data = await api.bootstrap();
      setProducts(data.products);
      setCustomers(data.customers);
      setOrders(data.orders);
      setSettings(data.settings);
      if (data.data_dir) setDataDir(data.data_dir);
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Lỗi tải dữ liệu.');
    } finally {
      setLoading(false);
    }
  }, [showToast]);

  useEffect(() => {
    loadAll();
  }, [loadAll]);

  useEffect(() => {
    document.documentElement.dataset.uiScale = settings.ui_scale;
    try {
      localStorage.setItem(UI_SCALE_STORAGE_KEY, settings.ui_scale);
    } catch {
      // Ignore storage errors
    }
  }, [settings.ui_scale]);

  const handleChangeUiScale = useCallback(
    async (nextScale: UiScale) => {
      setSettings((prev) => ({ ...prev, ui_scale: nextScale }));
      try {
        await api.updateSettings({ ui_scale: nextScale });
      } catch (err) {
        showToast(err instanceof Error ? err.message : 'Không thể lưu cỡ hiển thị.');
      }
    },
    [showToast]
  );

  const triggerPrintK58 = useCallback((order: Order) => {
    setPrintOrder(order);
    setTimeout(() => {
      window.print();
    }, 180);
  }, []);

  const handlePrintCups = useCallback(
    async (order: Order) => {
      try {
        const res = await api.printOrderCups(order.id);
        showToast(`Đã gửi in thẳng tới ${res.printer} (${res.jobId}, dài ${res.heightMm}mm)`);
      } catch (err) {
        showToast(err instanceof Error ? err.message : 'Lỗi in thẳng qua CUPS.');
      }
    },
    [showToast]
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

  return (
    <>
      <div className="app-shell flex min-h-screen bg-[#f3f5f9] text-slate-900">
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
              <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-blue-600 text-white shadow-sm">
                <ShoppingBag className="h-5 w-5" />
              </div>
              {!sidebarCollapsed && (
                <div className="min-w-0">
                  <div className="truncate text-sm font-extrabold leading-tight text-white">
                    {settings.store_name}
                  </div>
                  <div className="truncate text-[0.6875rem] font-semibold text-slate-400">
                    POS &amp; Kho CSV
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
        <div className="flex min-w-0 flex-1 flex-col">
          {/* Slim Top Context Bar */}
          <header className="sticky top-0 z-30 border-b border-slate-200 bg-white/95 backdrop-blur-sm">
            <div className="mx-auto flex max-w-[1680px] flex-wrap items-center justify-between gap-2 px-4 py-2 min-h-[3.5rem]">
              <div className="flex items-center gap-3 min-w-0">
                <div className="flex lg:hidden h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-blue-600 text-white">
                  <ShoppingBag className="h-4 w-4" />
                </div>
                <div className="min-w-0">
                  <h1 className="truncate text-base font-extrabold leading-tight text-slate-900">
                    {PAGE_TITLES[activeTab]}
                  </h1>
                  <div className="truncate text-[0.6875rem] font-semibold text-slate-500">
                    {settings.store_name} • Quản lý bán hàng &amp; kho CSV
                  </div>
                </div>
              </div>

              <div className="flex items-center gap-1.5">
                <div
                  role="group"
                  aria-label="Cỡ hiển thị giao diện"
                  title="Đổi kích thước chữ & nút bấm"
                  className="flex items-center rounded-xl border border-slate-200 bg-slate-100/80 p-0.5"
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
                      aria-pressed={settings.ui_scale === opt.value}
                      className={`rounded-lg px-2.5 py-1 text-xs font-extrabold transition ${
                        settings.ui_scale === opt.value
                          ? 'bg-blue-600 text-white shadow-sm'
                          : 'text-slate-600 hover:bg-white hover:text-slate-900'
                      }`}
                    >
                      {opt.label}
                    </button>
                  ))}
                </div>
                <button
                  onClick={loadAll}
                  title="Tải lại từ file CSV"
                  className="rounded-xl border border-slate-200 bg-white p-2 text-slate-600 hover:bg-slate-100 hover:text-slate-900 transition"
                >
                  <RefreshCw className={`h-4 w-4 ${loading ? 'animate-spin' : ''}`} />
                </button>
                <button
                  onClick={() => setShowSettings(true)}
                  className="flex items-center gap-1.5 rounded-xl border border-slate-200 bg-white px-3 py-1.5 text-sm font-bold text-slate-700 hover:bg-slate-100 hover:text-slate-900 transition"
                >
                  <Settings className="h-4 w-4" />
                  <span className="hidden sm:inline">Cài đặt</span>
                </button>
              </div>
            </div>

            {/* Compact Responsive Nav for < lg screens */}
            <nav className="flex lg:hidden items-center gap-1 overflow-x-auto border-t border-slate-100 bg-slate-50 px-3 py-1.5">
              {(
                [
                  { id: 'pos', label: 'Bán hàng', icon: ShoppingBag },
                  { id: 'inventory', label: 'Kho hàng', icon: Package },
                  { id: 'debt', label: 'Sổ nợ', icon: BookOpen },
                  { id: 'orders', label: 'Đơn hàng', icon: Receipt },
                  { id: 'dashboard', label: 'Báo cáo', icon: BarChart3 },
                ] as const
              ).map((item) => {
                const Icon = item.icon;
                const isActive = activeTab === item.id;
                return (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => {
                      if (item.id === 'inventory') setInventoryFilter('all');
                      setActiveTab(item.id);
                    }}
                    className={`flex shrink-0 items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-extrabold transition ${
                      isActive
                        ? 'bg-blue-600 text-white shadow-sm'
                        : 'text-slate-700 hover:bg-white'
                    }`}
                  >
                    <Icon className="h-3.5 w-3.5" />
                    {item.label}
                  </button>
                );
              })}
            </nav>
          </header>

          {/* Main Content */}
          <main className="mx-auto w-full max-w-[1680px] flex-1 p-4">
          {loading && products.length === 0 ? (
            <div className="rounded-2xl border border-slate-200 bg-white p-16 text-center text-base font-bold text-slate-500">
              Đang khởi tạo dữ liệu cửa hàng...
            </div>
          ) : (
            <>
              {activeTab === 'pos' && (
                <PosPage
                  products={products}
                  customers={customers}
                  settings={settings}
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
                      if (settings.direct_cups_print) {
                        handlePrintCups(order);
                      } else {
                        triggerPrintK58(order);
                      }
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
                  initialFilter={inventoryFilter}
                  onCreateProduct={async (input) => {
                    await api.createProduct(input);
                    await loadAll();
                    showToast('Đã thêm sản phẩm mới vào kho.');
                  }}
                  onUpdateProduct={async (id, input) => {
                    await api.updateProduct(id, input);
                    await loadAll();
                    showToast('Đã cập nhật sản phẩm.');
                  }}
                  onDeleteProduct={async (id) => {
                    await api.deleteProduct(id);
                    await loadAll();
                    showToast('Đã xóa sản phẩm.');
                  }}
                  onBulkDelete={async (ids) => {
                    const res = await api.bulkDeleteProducts(ids);
                    await loadAll();
                    showToast(`Đã xóa ${res.deleted} sản phẩm đã chọn.`);
                  }}
                  onBulkUpdate={async (ids, patch) => {
                    const res = await api.bulkUpdateProducts(ids, patch);
                    await loadAll();
                    showToast(`Đã cập nhật ${res.updated} sản phẩm đã chọn.`);
                  }}
                  onStockIn={async (id, input) => {
                    await api.stockIn(id, input);
                    await loadAll();
                    showToast('Đã nhập hàng và cập nhật giá vốn bình quân.');
                  }}
                  onAdjustStock={async (id, input) => {
                    await api.adjustStock(id, input);
                    await loadAll();
                    showToast('Đã cập nhật kiểm kho.');
                  }}
                  onImported={async () => {
                    await loadAll();
                    showToast('Đã nhập danh sách sản phẩm từ CSV.');
                  }}
                  onToast={showToast}
                />
              )}

              {activeTab === 'debt' && (
                <DebtPage
                  customers={customers}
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
                />
              )}

              {activeTab === 'orders' && (
                <OrdersPage
                  orders={orders}
                  onReprint={(order) => {
                    setPrintOrder(order);
                    setReceiptModalState({ order, isNewSale: false });
                  }}
                  onVoidOrder={async (orderId, reason) => {
                    await api.voidOrder(orderId, reason);
                    await loadAll();
                    showToast('Đã hủy đơn và hoàn lại tồn kho / công nợ.');
                  }}
                />
              )}

              {activeTab === 'dashboard' && (
                <DashboardPage
                  onJumpInventory={(filter) => {
                    setInventoryFilter(filter);
                    setActiveTab('inventory');
                  }}
                  onJumpDebt={() => setActiveTab('debt')}
                />
              )}
            </>
          )}
          </main>
        </div>

        {/* Toast */}
        {toast && (
          <div className="fixed bottom-5 right-5 z-50 flex items-center gap-2.5 rounded-xl border border-slate-700 bg-slate-900 px-4 py-3 text-sm font-bold text-white shadow-2xl">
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
            onPrintCups={() => handlePrintCups(receiptModalState.order)}
            onClose={() => setReceiptModalState(null)}
          />
        )}

        {showSettings && (
          <SettingsModal
            settings={settings}
            dataDir={dataDir}
            onSave={async (next) => {
              const updated = await api.updateSettings(next);
              setSettings(updated);
              showToast('Đã lưu cài đặt cửa hàng.');
            }}
            onResetDemo={async () => {
              const data = await api.resetDemo();
              setProducts(data.products);
              setCustomers(data.customers);
              setOrders(data.orders);
              setSettings(data.settings);
              if (data.data_dir) setDataDir(data.data_dir);
              showToast('Đã khôi phục dữ liệu mẫu.');
            }}
            onClose={() => setShowSettings(false)}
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
