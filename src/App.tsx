import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  BarChart3,
  BookOpen,
  Package,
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

  return (
    <>
      <div className="app-shell min-h-screen bg-slate-100 text-slate-900">
        {/* Top Navigation */}
        <header className="sticky top-0 z-30 border-b border-slate-200 bg-white shadow-sm">
          <div className="mx-auto flex max-w-[1600px] flex-wrap items-center justify-between gap-2 px-4 py-2.5">
            <div className="flex items-center gap-2.5">
              <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-emerald-600 text-white shadow-sm">
                <ShoppingBag className="h-6 w-6" />
              </div>
              <div>
                <div className="text-base font-extrabold leading-tight text-slate-900">
                  {settings.store_name}
                </div>
                <div className="text-[0.6875rem] font-semibold text-emerald-700">
                  POS &amp; Kho Tạp Hóa (CSV Excel)
                </div>
              </div>
            </div>

            <nav className="flex flex-wrap items-center gap-1.5">
              <button
                onClick={() => setActiveTab('pos')}
                className={`flex items-center gap-2 rounded-xl px-4 py-2.5 text-sm font-extrabold transition ${
                  activeTab === 'pos'
                    ? 'bg-emerald-600 text-white shadow'
                    : 'text-slate-700 hover:bg-slate-100'
                }`}
              >
                <ShoppingBag className="h-4 w-4" />
                Bán hàng
              </button>

              <button
                onClick={() => {
                  setInventoryFilter('all');
                  setActiveTab('inventory');
                }}
                className={`flex items-center gap-2 rounded-xl px-4 py-2.5 text-sm font-extrabold transition ${
                  activeTab === 'inventory'
                    ? 'bg-emerald-600 text-white shadow'
                    : 'text-slate-700 hover:bg-slate-100'
                }`}
              >
                <Package className="h-4 w-4" />
                Kho hàng
                {alertCount > 0 && (
                  <span
                    className={`rounded-full px-1.5 py-0.5 text-[0.6875rem] font-extrabold ${
                      activeTab === 'inventory'
                        ? 'bg-white text-emerald-700'
                        : 'bg-rose-100 text-rose-700'
                    }`}
                  >
                    {alertCount}
                  </span>
                )}
              </button>

              <button
                onClick={() => setActiveTab('debt')}
                className={`flex items-center gap-2 rounded-xl px-4 py-2.5 text-sm font-extrabold transition ${
                  activeTab === 'debt'
                    ? 'bg-emerald-600 text-white shadow'
                    : 'text-slate-700 hover:bg-slate-100'
                }`}
              >
                <BookOpen className="h-4 w-4" />
                Sổ nợ
                {totalDebt > 0 && (
                  <span
                    className={`rounded-full px-2 py-0.5 text-[0.6875rem] font-extrabold tabular-nums ${
                      activeTab === 'debt'
                        ? 'bg-white text-emerald-700'
                        : 'bg-amber-100 text-amber-900'
                    }`}
                  >
                    {formatVND(totalDebt)}
                  </span>
                )}
              </button>

              <button
                onClick={() => setActiveTab('orders')}
                className={`flex items-center gap-2 rounded-xl px-4 py-2.5 text-sm font-extrabold transition ${
                  activeTab === 'orders'
                    ? 'bg-emerald-600 text-white shadow'
                    : 'text-slate-700 hover:bg-slate-100'
                }`}
              >
                <Receipt className="h-4 w-4" />
                Đơn hàng
              </button>

              <button
                onClick={() => setActiveTab('dashboard')}
                className={`flex items-center gap-2 rounded-xl px-4 py-2.5 text-sm font-extrabold transition ${
                  activeTab === 'dashboard'
                    ? 'bg-emerald-600 text-white shadow'
                    : 'text-slate-700 hover:bg-slate-100'
                }`}
              >
                <BarChart3 className="h-4 w-4" />
                Báo cáo
              </button>
            </nav>

            <div className="flex items-center gap-1.5">
              <div
                role="group"
                aria-label="Cỡ hiển thị giao diện"
                title="Đổi kích thước chữ & nút bấm"
                className="flex items-center rounded-xl border border-slate-200 bg-slate-50 p-0.5"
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
                    className={`rounded-lg px-2.5 py-1.5 text-xs font-extrabold transition ${
                      settings.ui_scale === opt.value
                        ? 'bg-emerald-600 text-white shadow-sm'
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
                className="rounded-xl border border-slate-200 p-2.5 text-slate-600 hover:bg-slate-100"
              >
                <RefreshCw className={`h-4 w-4 ${loading ? 'animate-spin' : ''}`} />
              </button>
              <button
                onClick={() => setShowSettings(true)}
                className="flex items-center gap-1.5 rounded-xl border border-slate-200 px-3 py-2 text-sm font-bold text-slate-700 hover:bg-slate-100"
              >
                <Settings className="h-4 w-4" />
                Cài đặt
              </button>
            </div>
          </div>
        </header>

        {/* Main Content */}
        <main className="mx-auto max-w-[1600px] p-4">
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

        {/* Toast */}
        {toast && (
          <div className="fixed bottom-5 left-1/2 z-50 -translate-x-1/2 rounded-2xl bg-slate-900 px-5 py-3 text-sm font-bold text-white shadow-xl">
            {toast}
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
