import { useEffect, useMemo, useState } from 'react';
import {
  ArrowLeft,
  Banknote,
  BookOpen,
  ChevronRight,
  Download,
  Phone,
  Receipt,
  Search,
  Trash2,
  UserPlus,
  X,
} from 'lucide-react';
import { formatDateTimeVN, formatVND, normalizeVi } from '../../shared/format.ts';
import type { Customer, DebtPaymentInput, DebtTransaction, Order } from '../../shared/types.ts';
import { api } from '../api.ts';
import { OrderDetailModal } from '../components/OrderDetailModal.tsx';

interface DebtPageProps {
  customers: Customer[];
  orders: Order[];
  onReprint?: (order: Order) => void;
  onVoidOrder?: (orderId: string, reason: string) => Promise<void>;
  onCreateCustomer: (input: {
    name: string;
    phone?: string;
    address?: string;
    note?: string;
  }) => Promise<Customer>;
  onPayDebt: (customerId: string, input: DebtPaymentInput) => Promise<void>;
  onDeleteCustomer: (customerId: string) => Promise<void>;
  onToast?: (msg: string) => void;
}

export function DebtPage({
  customers,
  orders,
  onReprint,
  onVoidOrder,
  onCreateCustomer,
  onPayDebt,
  onDeleteCustomer,
  onToast,
}: DebtPageProps) {
  const [search, setSearch] = useState('');
  const [selectedCustomerId, setSelectedCustomerId] = useState<string>(
    customers[0]?.id || ''
  );
  const [transactions, setTransactions] = useState<DebtTransaction[]>([]);
  const [loadingTxns, setLoadingTxns] = useState(false);

  const [payTarget, setPayTarget] = useState<Customer | null>(null);
  const [showAddCustomer, setShowAddCustomer] = useState(false);
  const [mobileDetailOpen, setMobileDetailOpen] = useState(false);
  const [viewingOrderId, setViewingOrderId] = useState<string | null>(null);

  const orderById = useMemo(
    () => new Map(orders.map((o) => [o.id, o])),
    [orders]
  );

  const orderByCode = useMemo(
    () => new Map(orders.map((o) => [o.order_code.toUpperCase(), o])),
    [orders]
  );

  const resolveLinkedOrder = (t: DebtTransaction): Order | null => {
    if (t.order_id) {
      const byId = orderById.get(t.order_id);
      if (byId) return byId;
    }
    const match = t.note?.match(/\b(HD[A-Z0-9-]+)\b/i);
    if (match) {
      return orderByCode.get(match[1].toUpperCase()) ?? null;
    }
    return null;
  };

  const viewingOrder = useMemo(
    () => (viewingOrderId ? orderById.get(viewingOrderId) ?? null : null),
    [viewingOrderId, orderById]
  );

  const selectedCustomer = useMemo(
    () => customers.find((c) => c.id === selectedCustomerId) || null,
    [customers, selectedCustomerId]
  );

  useEffect(() => {
    if (!selectedCustomerId) {
      setTransactions([]);
      return;
    }
    setLoadingTxns(true);
    api
      .getDebtTransactions(selectedCustomerId)
      .then(setTransactions)
      .finally(() => setLoadingTxns(false));
  }, [selectedCustomerId, customers]);

  const totalDebtAll = useMemo(
    () => customers.reduce((sum, c) => sum + c.total_debt, 0),
    [customers]
  );
  const debtorsCount = useMemo(
    () => customers.filter((c) => c.total_debt > 0).length,
    [customers]
  );

  const filteredCustomers = useMemo(() => {
    const q = normalizeVi(search);
    return customers
      .filter((c) => {
        if (!q) return true;
        return normalizeVi(c.name).includes(q) || c.phone.includes(search.trim());
      })
      .sort((a, b) => b.total_debt - a.total_debt);
  }, [customers, search]);

  return (
    <div className="space-y-3 sm:space-y-4">
      {/* KPI Strip + Actions */}
      <div className="grid grid-cols-1 gap-2 sm:gap-4 lg:grid-cols-3">
        <div className="grid grid-cols-2 gap-2 sm:gap-4 lg:col-span-2">
          <div className="pos-card min-w-0 rounded-2xl border-l-4 border-l-rose-500 p-3 sm:p-5">
            <div className="text-[0.6875rem] font-bold uppercase leading-tight text-slate-500 sm:text-xs">
              Tổng tiền khách đang nợ
            </div>
            <div className="mt-1 whitespace-nowrap text-lg font-extrabold tracking-tight text-rose-700 tabular-nums sm:text-2xl sm:tracking-normal">
              {formatVND(totalDebtAll)}
            </div>
          </div>
          <div className="pos-card min-w-0 rounded-2xl border-l-4 border-l-blue-600 p-3 sm:p-5">
            <div className="text-[0.6875rem] font-bold uppercase leading-tight text-slate-500 sm:text-xs">
              Số khách còn dư nợ
            </div>
            <div className="mt-1 whitespace-nowrap text-lg font-extrabold tracking-tight text-slate-900 tabular-nums sm:text-2xl sm:tracking-normal">
              {debtorsCount}{' '}
              <span className="text-xs font-semibold text-slate-500 sm:text-base">
                / {customers.length} khách
              </span>
            </div>
          </div>
        </div>

        <div className="flex items-center gap-2 sm:justify-end lg:flex-wrap lg:rounded-2xl lg:border lg:border-slate-200 lg:bg-white lg:p-5 lg:shadow-[0_1px_2px_0_rgb(15_23_42/0.04)]">
          <button
            type="button"
            onClick={() => {
              void api.downloadExport('customers').catch((err) => {
                onToast?.(err instanceof Error ? err.message : 'Không thể xuất sổ nợ CSV.');
              });
            }}
            className="flex flex-1 items-center justify-center gap-1.5 whitespace-nowrap rounded-xl border border-slate-300 bg-white px-3 py-2 text-xs font-bold text-slate-700 transition hover:bg-slate-100 sm:flex-none sm:px-3.5 sm:py-2.5 sm:text-sm"
          >
            <Download className="h-4 w-4 shrink-0" />
            Xuất Sổ nợ CSV
          </button>
          <button
            onClick={() => setShowAddCustomer(true)}
            className="flex flex-1 items-center justify-center gap-1.5 whitespace-nowrap rounded-xl bg-blue-600 px-3 py-2 text-xs font-extrabold text-white shadow-xs transition hover:bg-blue-700 sm:flex-none sm:px-4 sm:py-2.5 sm:text-sm"
          >
            <UserPlus className="h-4 w-4 shrink-0" />
            Thêm khách hàng
          </button>
        </div>
      </div>

      {/* Main Split: Customer List + Transaction History */}
      <div className="grid grid-cols-1 gap-4 lg:grid-cols-12">
        <div className="space-y-2.5 sm:space-y-3 lg:col-span-7">
          <div className="relative">
            <Search className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400 sm:left-4 sm:h-5 sm:w-5" />
            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Tìm tên khách hàng hoặc số điện thoại..."
              className="w-full rounded-xl border border-slate-300 bg-white py-2.5 pl-10 pr-4 text-sm font-semibold shadow-2xs transition focus:border-blue-600 focus:outline-none focus:ring-2 focus:ring-blue-600/15 sm:py-3 sm:pl-11"
            />
          </div>

          <div className="space-y-2 sm:space-y-2.5">
            {filteredCustomers.map((c) => {
              const isSelected = c.id === selectedCustomerId;
              return (
                <div
                  key={c.id}
                  onClick={() => {
                    setSelectedCustomerId(c.id);
                    setMobileDetailOpen(true);
                  }}
                  className={`cursor-pointer rounded-2xl border-2 bg-white p-3.5 shadow-2xs transition sm:p-4 ${
                    isSelected ? 'border-blue-600 bg-blue-50/30' : 'border-slate-200 hover:border-slate-300'
                  }`}
                >
                  <div className="flex flex-wrap items-center justify-between gap-2.5 sm:gap-3">
                    <div className="min-w-0 flex-1">
                      <div className="truncate text-sm font-extrabold text-slate-900 sm:text-base">
                        {c.name}
                      </div>
                      <div className="mt-0.5 flex flex-wrap items-center gap-x-3 gap-y-0.5 text-xs font-semibold text-slate-500">
                        {c.phone && (
                          <span className="flex items-center gap-1 whitespace-nowrap">
                            <Phone className="h-3.5 w-3.5 shrink-0" />
                            {c.phone}
                          </span>
                        )}
                        {c.address && <span className="truncate">{c.address}</span>}
                      </div>
                    </div>

                    <div className="flex shrink-0 items-center gap-2 sm:gap-3">
                      <div className="text-right">
                        <div className="text-[0.6875rem] font-bold uppercase text-slate-400">Dư nợ</div>
                        <div
                          className={`whitespace-nowrap text-lg font-extrabold tabular-nums sm:text-xl ${
                            c.total_debt > 0 ? 'text-rose-700' : 'text-emerald-700'
                          }`}
                        >
                          {formatVND(c.total_debt)}
                        </div>
                      </div>
                      {c.total_debt > 0 && (
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            setPayTarget(c);
                          }}
                          className="flex items-center gap-1 whitespace-nowrap rounded-xl bg-emerald-600 px-3 py-2 text-xs font-bold text-white hover:bg-emerald-700 sm:gap-1.5 sm:px-3.5 sm:py-2.5 sm:text-sm"
                        >
                          <Banknote className="h-4 w-4 shrink-0" />
                          Thu nợ
                        </button>
                      )}
                      <button
                        type="button"
                        title="Xóa khách hàng"
                        aria-label={`Xóa ${c.name}`}
                        onClick={async (e) => {
                          e.stopPropagation();
                          const msg =
                            c.total_debt > 0
                              ? `Khách hàng "${c.name}" đang còn nợ ${formatVND(c.total_debt)}. Bạn có chắc chắn muốn xóa khách hàng này và toàn bộ lịch sử nợ?`
                              : `Bạn có chắc muốn xóa khách hàng "${c.name}" khỏi sổ nợ?`;
                          if (!window.confirm(msg)) return;
                          await onDeleteCustomer(c.id);
                          if (selectedCustomerId === c.id) {
                            const next = customers.find((x) => x.id !== c.id);
                            setSelectedCustomerId(next?.id || '');
                            setMobileDetailOpen(false);
                          }
                        }}
                        className="rounded-xl border border-rose-200 bg-rose-50 p-2 text-rose-600 hover:bg-rose-100 sm:p-2.5"
                      >
                        <Trash2 className="h-4 w-4" />
                      </button>
                    </div>
                  </div>
                </div>
              );
            })}
          </div>
        </div>

        {/* Right: Transaction History / Mobile Customer Detail Sheet */}
        <div
          className={
            mobileDetailOpen && selectedCustomer
              ? 'fixed inset-0 z-50 flex flex-col overflow-y-auto bg-slate-50 lg:static lg:z-auto lg:col-span-5 lg:block lg:overflow-visible lg:bg-transparent'
              : 'hidden lg:col-span-5 lg:block'
          }
        >
          {mobileDetailOpen && selectedCustomer && (
            <div className="sticky top-0 z-10 flex items-center justify-between gap-2 border-b border-slate-200 bg-white px-3 pb-2.5 pt-[calc(0.625rem+env(safe-area-inset-top))] shadow-2xs lg:hidden">
              <button
                type="button"
                onClick={() => setMobileDetailOpen(false)}
                className="flex shrink-0 items-center gap-1 rounded-xl bg-slate-100 px-2.5 py-2 text-xs font-extrabold text-slate-700 active:bg-slate-200"
              >
                <ArrowLeft className="h-4 w-4" />
                Sổ nợ
              </button>
              <div className="min-w-0 flex-1 truncate text-center text-sm font-extrabold text-slate-900">
                {selectedCustomer.name}
              </div>
              <div className="flex shrink-0 items-center gap-1.5">
                {selectedCustomer.total_debt > 0 && (
                  <button
                    type="button"
                    onClick={() => setPayTarget(selectedCustomer)}
                    className="flex items-center gap-1 whitespace-nowrap rounded-xl bg-emerald-600 px-2.5 py-2 text-xs font-extrabold text-white active:bg-emerald-700"
                  >
                    <Banknote className="h-3.5 w-3.5" />
                    Thu nợ
                  </button>
                )}
                <button
                  type="button"
                  aria-label="Đóng chi tiết khách hàng"
                  onClick={() => setMobileDetailOpen(false)}
                  className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl text-slate-500 hover:bg-slate-100"
                >
                  <X className="h-5 w-5" />
                </button>
              </div>
            </div>
          )}

          <div className="flex-1 p-3 lg:p-0">
            <div className="pos-card rounded-2xl p-4 sm:p-5">
              {selectedCustomer ? (
                <>
                  <div className="mb-4 border-b border-slate-200 pb-3">
                    <div className="flex items-start justify-between gap-2">
                      <div className="min-w-0">
                        <h3 className="text-base font-extrabold text-slate-900 sm:text-lg">
                          Lịch sử giao dịch: {selectedCustomer.name}
                        </h3>
                        <div className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs font-semibold text-slate-500">
                          {selectedCustomer.phone && (
                            <span className="flex items-center gap-1 whitespace-nowrap">
                              <Phone className="h-3.5 w-3.5" />
                              {selectedCustomer.phone}
                            </span>
                          )}
                          <span className="whitespace-nowrap">
                            Dư nợ:{' '}
                            <span
                              className={`font-extrabold tabular-nums ${
                                selectedCustomer.total_debt > 0
                                  ? 'text-rose-700'
                                  : 'text-emerald-700'
                              }`}
                            >
                              {formatVND(selectedCustomer.total_debt)}
                            </span>
                          </span>
                        </div>
                      </div>
                      <BookOpen className="h-5 w-5 shrink-0 text-slate-400" />
                    </div>
                    {selectedCustomer.note && (
                      <p className="mt-1 text-xs text-slate-500">Ghi chú: {selectedCustomer.note}</p>
                    )}
                  </div>

                  {loadingTxns ? (
                    <div className="py-10 text-center text-sm text-slate-500">Đang tải...</div>
                  ) : transactions.length === 0 ? (
                    <div className="py-10 text-center text-sm text-slate-400">
                      Chưa có giao dịch ghi nợ / thu nợ nào.
                    </div>
                  ) : (
                    <div className="space-y-2.5 lg:max-h-[500px] lg:overflow-y-auto lg:pr-1">
                      {transactions.map((t) => {
                        const linkedOrder = resolveLinkedOrder(t);
                        const label =
                          t.type === 'credit_sale'
                            ? 'Ghi nợ mua hàng'
                            : t.type === 'payment'
                              ? 'Thu tiền nợ'
                              : 'Hoàn nợ (Hủy đơn)';

                        if (linkedOrder) {
                          return (
                            <button
                              key={t.id}
                              type="button"
                              onClick={() => setViewingOrderId(linkedOrder.id)}
                              className="group flex w-full items-center justify-between gap-2 rounded-xl border border-slate-200 bg-slate-50 p-3 text-left transition hover:border-blue-400 hover:bg-blue-50/40 active:bg-blue-50/70 focus:outline-none focus:ring-2 focus:ring-blue-500/30"
                            >
                              <div className="min-w-0 flex-1">
                                <div className="flex flex-wrap items-center gap-1.5 text-sm font-bold text-slate-900">
                                  <span>{label}</span>
                                  <span className="inline-flex items-center gap-1 rounded-md border border-blue-200 bg-blue-50 px-1.5 py-0.5 text-[0.6875rem] font-extrabold text-blue-700 group-hover:bg-blue-100">
                                    <Receipt className="h-3 w-3 shrink-0" />
                                    {linkedOrder.order_code}
                                  </span>
                                </div>
                                <div className="text-xs text-slate-500">
                                  {formatDateTimeVN(t.created_at)} • {t.note}
                                </div>
                              </div>
                              <div className="flex shrink-0 items-center gap-1.5">
                                <div className="text-right">
                                  <div
                                    className={`whitespace-nowrap text-sm font-extrabold tabular-nums ${
                                      t.type === 'credit_sale'
                                        ? 'text-rose-700'
                                        : 'text-emerald-700'
                                    }`}
                                  >
                                    {t.type === 'credit_sale' ? '+' : '-'}
                                    {formatVND(t.amount)}
                                  </div>
                                  <div className="whitespace-nowrap text-[0.6875rem] font-semibold text-slate-500 tabular-nums">
                                    Còn nợ: {formatVND(t.balance_after)}
                                  </div>
                                </div>
                                <ChevronRight className="h-4 w-4 shrink-0 text-slate-400 transition group-hover:translate-x-0.5 group-hover:text-blue-600" />
                              </div>
                            </button>
                          );
                        }

                        return (
                          <div
                            key={t.id}
                            className="flex items-center justify-between gap-2 rounded-xl border border-slate-200 bg-slate-50 p-3"
                          >
                            <div className="min-w-0 flex-1">
                              <div className="text-sm font-bold text-slate-900">{label}</div>
                              <div className="text-xs text-slate-500">
                                {formatDateTimeVN(t.created_at)} • {t.note}
                              </div>
                            </div>
                            <div className="shrink-0 text-right">
                              <div
                                className={`whitespace-nowrap text-sm font-extrabold tabular-nums ${
                                  t.type === 'credit_sale' ? 'text-rose-700' : 'text-emerald-700'
                                }`}
                              >
                                {t.type === 'credit_sale' ? '+' : '-'}
                                {formatVND(t.amount)}
                              </div>
                              <div className="whitespace-nowrap text-[0.6875rem] font-semibold text-slate-500 tabular-nums">
                                Còn nợ: {formatVND(t.balance_after)}
                              </div>
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  )}
                </>
              ) : (
                <div className="py-12 text-center text-sm text-slate-400">
                  Chọn một khách hàng bên trái để xem lịch sử nợ.
                </div>
              )}
            </div>
          </div>
        </div>
      </div>

      {payTarget && (
        <PayDebtModal
          customer={payTarget}
          onConfirm={async (input) => {
            await onPayDebt(payTarget.id, input);
            setPayTarget(null);
          }}
          onClose={() => setPayTarget(null)}
        />
      )}

      {showAddCustomer && (
        <AddCustomerModal
          onSave={async (input) => {
            const created = await onCreateCustomer(input);
            setSelectedCustomerId(created.id);
            setShowAddCustomer(false);
          }}
          onClose={() => setShowAddCustomer(false)}
        />
      )}

      {viewingOrder && (
        <OrderDetailModal
          order={viewingOrder}
          onReprint={onReprint}
          onVoidOrder={onVoidOrder}
          onClose={() => setViewingOrderId(null)}
        />
      )}
    </div>
  );
}

function PayDebtModal({
  customer,
  onConfirm,
  onClose,
}: {
  customer: Customer;
  onConfirm: (input: DebtPaymentInput) => Promise<void>;
  onClose: () => void;
}) {
  const [amount, setAmount] = useState(String(customer.total_debt));
  const [method, setMethod] = useState<'cash' | 'transfer'>('cash');
  const [note, setNote] = useState('');
  const [saving, setSaving] = useState(false);

  const parsedAmount = Math.max(0, Number(amount.replace(/[^0-9]/g, '')) || 0);
  const remaining = Math.max(0, customer.total_debt - parsedAmount);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (parsedAmount <= 0) return;
    setSaving(true);
    try {
      await onConfirm({
        amount: parsedAmount,
        payment_method: method,
        note: note || 'Thu nợ khách quen',
      });
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="fixed inset-0 z-[60] flex items-center justify-center bg-slate-900/50 backdrop-blur-[2px] p-3 sm:p-4">
      <div className="max-h-[92dvh] w-full max-w-md overflow-y-auto rounded-2xl border border-slate-200 bg-white p-4 shadow-2xl sm:p-6">
        <div className="mb-4 flex items-start justify-between">
          <div>
            <h3 className="text-lg font-bold text-slate-900">Thu tiền nợ</h3>
            <p className="text-sm font-semibold text-slate-600">
              {customer.name} • Nợ hiện tại:{' '}
              <span className="whitespace-nowrap font-extrabold text-rose-700">
                {formatVND(customer.total_debt)}
              </span>
            </p>
          </div>
          <button onClick={onClose} className="rounded-lg p-1 text-slate-400 hover:bg-slate-100">
            <X className="h-5 w-5" />
          </button>
        </div>

        <form onSubmit={handleSubmit} className="space-y-4">
          <div>
            <div className="mb-1 flex items-center justify-between">
              <label className="text-xs font-bold text-slate-600">Số tiền khách trả (₫) *</label>
              <button
                type="button"
                onClick={() => setAmount(String(customer.total_debt))}
                className="text-xs font-bold text-emerald-700 hover:underline"
              >
                Trả hết ({formatVND(customer.total_debt)})
              </button>
            </div>
            <input
              type="number"
              required
              min="1000"
              step="1000"
              autoFocus
              value={amount}
              onChange={(e) => setAmount(e.target.value)}
              className="w-full rounded-xl border-2 border-slate-300 px-4 py-3 text-2xl font-extrabold text-emerald-700 tabular-nums focus:border-emerald-600 focus:outline-none"
            />
          </div>

          <div className="grid grid-cols-2 gap-2">
            <button
              type="button"
              onClick={() => setMethod('cash')}
              className={`rounded-xl py-2.5 text-sm font-bold border ${
                method === 'cash'
                  ? 'border-emerald-600 bg-emerald-50 text-emerald-800'
                  : 'border-slate-300 text-slate-700'
              }`}
            >
              Tiền mặt
            </button>
            <button
              type="button"
              onClick={() => setMethod('transfer')}
              className={`rounded-xl py-2.5 text-sm font-bold border ${
                method === 'transfer'
                  ? 'border-blue-600 bg-blue-50 text-blue-800'
                  : 'border-slate-300 text-slate-700'
              }`}
            >
              Chuyển khoản
            </button>
          </div>

          <div>
            <label className="mb-1 block text-xs font-bold text-slate-600">Ghi chú</label>
            <input
              type="text"
              value={note}
              onChange={(e) => setNote(e.target.value)}
              placeholder="VD: Trả bớt tiền gạo..."
              className="w-full rounded-xl border border-slate-300 px-3 py-2 text-sm"
            />
          </div>

          <div className="flex justify-between gap-2 rounded-xl bg-slate-100 px-4 py-3 text-sm font-bold">
            <span>Nợ còn lại sau khi thu:</span>
            <span className="whitespace-nowrap text-rose-700 tabular-nums">{formatVND(remaining)}</span>
          </div>

          <div className="flex justify-end gap-2">
            <button
              type="button"
              onClick={onClose}
              className="rounded-xl border border-slate-300 px-4 py-2.5 text-sm font-bold text-slate-700"
            >
              Hủy
            </button>
            <button
              type="submit"
              disabled={saving || parsedAmount <= 0}
              className="rounded-xl bg-emerald-600 px-5 py-2.5 text-sm font-bold text-white hover:bg-emerald-700"
            >
              {saving ? 'Đang lưu...' : 'Xác nhận thu nợ'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}

function AddCustomerModal({
  onSave,
  onClose,
}: {
  onSave: (input: { name: string; phone?: string; address?: string; note?: string }) => Promise<void>;
  onClose: () => void;
}) {
  const [name, setName] = useState('');
  const [phone, setPhone] = useState('');
  const [address, setAddress] = useState('');
  const [note, setNote] = useState('');
  const [saving, setSaving] = useState(false);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    try {
      await onSave({ name, phone, address, note });
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="fixed inset-0 z-[60] flex items-center justify-center bg-slate-900/50 backdrop-blur-[2px] p-3 sm:p-4">
      <div className="max-h-[92dvh] w-full max-w-md overflow-y-auto rounded-2xl border border-slate-200 bg-white p-4 shadow-2xl sm:p-6">
        <div className="mb-4 flex items-center justify-between">
          <h3 className="text-lg font-bold text-slate-900">Thêm khách hàng mới</h3>
          <button onClick={onClose} className="rounded-lg p-1 text-slate-400 hover:bg-slate-100">
            <X className="h-5 w-5" />
          </button>
        </div>

        <form onSubmit={handleSubmit} className="space-y-3.5">
          <div>
            <label className="mb-1 block text-xs font-bold text-slate-600">Tên khách hàng *</label>
            <input
              type="text"
              required
              autoFocus
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder="VD: Cô Bảy (Chung cư B)"
              className="w-full rounded-xl border border-slate-300 px-3.5 py-2.5 text-sm font-semibold"
            />
          </div>
          <div>
            <label className="mb-1 block text-xs font-bold text-slate-600">Số điện thoại</label>
            <input
              type="text"
              value={phone}
              onChange={(e) => setPhone(e.target.value)}
              placeholder="090..."
              className="w-full rounded-xl border border-slate-300 px-3.5 py-2.5 text-sm"
            />
          </div>
          <div>
            <label className="mb-1 block text-xs font-bold text-slate-600">Địa chỉ</label>
            <input
              type="text"
              value={address}
              onChange={(e) => setAddress(e.target.value)}
              className="w-full rounded-xl border border-slate-300 px-3.5 py-2.5 text-sm"
            />
          </div>
          <div>
            <label className="mb-1 block text-xs font-bold text-slate-600">Ghi chú</label>
            <input
              type="text"
              value={note}
              onChange={(e) => setNote(e.target.value)}
              className="w-full rounded-xl border border-slate-300 px-3.5 py-2.5 text-sm"
            />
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
              className="rounded-xl bg-blue-600 px-5 py-2.5 text-sm font-extrabold text-white shadow-xs hover:bg-blue-700"
            >
              {saving ? 'Đang lưu...' : 'Lưu khách hàng'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
