import { useEffect, useMemo, useState } from 'react';
import {
  Banknote,
  BookOpen,
  Download,
  Phone,
  Search,
  Trash2,
  UserPlus,
  X,
} from 'lucide-react';
import { formatDateTimeVN, formatVND, normalizeVi } from '../../shared/format.ts';
import type { Customer, DebtPaymentInput, DebtTransaction } from '../../shared/types.ts';
import { api } from '../api.ts';

interface DebtPageProps {
  customers: Customer[];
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
    <div className="space-y-4">
      {/* KPI Strip */}
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
        <div className="pos-card rounded-2xl border-l-4 border-l-rose-500 p-5">
          <div className="text-xs font-bold uppercase text-slate-500">Tổng tiền khách đang nợ</div>
          <div className="mt-1 text-3xl font-extrabold text-rose-700 tabular-nums">
            {formatVND(totalDebtAll)}
          </div>
        </div>
        <div className="pos-card rounded-2xl border-l-4 border-l-blue-600 p-5">
          <div className="text-xs font-bold uppercase text-slate-500">Số khách còn dư nợ</div>
          <div className="mt-1 text-3xl font-extrabold text-slate-900 tabular-nums">
            {debtorsCount} <span className="text-base font-semibold text-slate-500">/ {customers.length} khách</span>
          </div>
        </div>
        <div className="pos-card flex flex-wrap items-center justify-end gap-2 rounded-2xl p-5">
          <button
            type="button"
            onClick={() => {
              void api.downloadExport('customers').catch((err) => {
                onToast?.(err instanceof Error ? err.message : 'Không thể xuất sổ nợ CSV.');
              });
            }}
            className="flex items-center gap-1.5 rounded-xl border border-slate-300 bg-white px-3.5 py-2.5 text-sm font-bold text-slate-700 hover:bg-slate-100 transition"
          >
            <Download className="h-4 w-4" />
            Xuất Sổ nợ CSV
          </button>
          <button
            onClick={() => setShowAddCustomer(true)}
            className="flex items-center gap-1.5 rounded-xl bg-blue-600 px-4 py-2.5 text-sm font-extrabold text-white shadow-xs hover:bg-blue-700 transition"
          >
            <UserPlus className="h-4 w-4" />
            Thêm khách hàng
          </button>
        </div>
      </div>

      {/* Main Split: Customer List + Transaction History */}
      <div className="grid grid-cols-1 gap-4 lg:grid-cols-12">
        <div className="space-y-3 lg:col-span-7">
          <div className="relative">
            <Search className="pointer-events-none absolute left-4 top-1/2 h-5 w-5 -translate-y-1/2 text-slate-400" />
            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Tìm tên khách hàng hoặc số điện thoại..."
              className="w-full rounded-xl border border-slate-300 bg-white py-3 pl-11 pr-4 text-sm font-semibold shadow-2xs transition focus:border-blue-600 focus:outline-none focus:ring-2 focus:ring-blue-600/15"
            />
          </div>

          <div className="space-y-2.5">
            {filteredCustomers.map((c) => {
              const isSelected = c.id === selectedCustomerId;
              return (
                <div
                  key={c.id}
                  onClick={() => setSelectedCustomerId(c.id)}
                  className={`cursor-pointer rounded-2xl border-2 bg-white p-4 shadow-2xs transition ${
                    isSelected ? 'border-blue-600 bg-blue-50/30' : 'border-slate-200 hover:border-slate-300'
                  }`}
                >
                  <div className="flex flex-wrap items-center justify-between gap-3">
                    <div>
                      <div className="text-base font-extrabold text-slate-900">{c.name}</div>
                      <div className="mt-0.5 flex items-center gap-3 text-xs font-semibold text-slate-500">
                        {c.phone && (
                          <span className="flex items-center gap-1">
                            <Phone className="h-3.5 w-3.5" />
                            {c.phone}
                          </span>
                        )}
                        {c.address && <span>{c.address}</span>}
                      </div>
                    </div>

                    <div className="flex items-center gap-3">
                      <div className="text-right">
                        <div className="text-[0.6875rem] font-bold uppercase text-slate-400">Dư nợ</div>
                        <div
                          className={`text-xl font-extrabold tabular-nums ${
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
                          className="flex items-center gap-1.5 rounded-xl bg-emerald-600 px-3.5 py-2.5 text-sm font-bold text-white hover:bg-emerald-700"
                        >
                          <Banknote className="h-4 w-4" />
                          Thu nợ
                        </button>
                      )}
                      <button
                        type="button"
                        title="Xóa khách hàng"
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
                          }
                        }}
                        className="rounded-xl border border-rose-200 bg-rose-50 p-2.5 text-rose-600 hover:bg-rose-100"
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

        {/* Right: Transaction History */}
        <div className="pos-card rounded-2xl p-5 lg:col-span-5">
          {selectedCustomer ? (
            <>
              <div className="mb-4 border-b border-slate-200 pb-3">
                <div className="flex items-center justify-between">
                  <h3 className="text-lg font-extrabold text-slate-900">
                    Lịch sử giao dịch: {selectedCustomer.name}
                  </h3>
                  <BookOpen className="h-5 w-5 text-slate-400" />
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
                <div className="space-y-2.5 max-h-[500px] overflow-y-auto pr-1">
                  {transactions.map((t) => (
                    <div
                      key={t.id}
                      className="flex items-center justify-between rounded-xl border border-slate-200 bg-slate-50 p-3"
                    >
                      <div>
                        <div className="text-sm font-bold text-slate-900">
                          {t.type === 'credit_sale'
                            ? 'Ghi nợ mua hàng'
                            : t.type === 'payment'
                              ? 'Thu tiền nợ'
                              : 'Hoàn nợ (Hủy đơn)'}
                        </div>
                        <div className="text-xs text-slate-500">
                          {formatDateTimeVN(t.created_at)} • {t.note}
                        </div>
                      </div>
                      <div className="text-right">
                        <div
                          className={`text-sm font-extrabold tabular-nums ${
                            t.type === 'credit_sale' ? 'text-rose-700' : 'text-emerald-700'
                          }`}
                        >
                          {t.type === 'credit_sale' ? '+' : '-'}
                          {formatVND(t.amount)}
                        </div>
                        <div className="text-[0.6875rem] font-semibold text-slate-500 tabular-nums">
                          Còn nợ: {formatVND(t.balance_after)}
                        </div>
                      </div>
                    </div>
                  ))}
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
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 backdrop-blur-[2px] p-4">
      <div className="w-full max-w-md rounded-2xl border border-slate-200 bg-white p-6 shadow-2xl">
        <div className="mb-4 flex items-start justify-between">
          <div>
            <h3 className="text-lg font-bold text-slate-900">Thu tiền nợ</h3>
            <p className="text-sm font-semibold text-slate-600">
              {customer.name} • Nợ hiện tại:{' '}
              <span className="font-extrabold text-rose-700">{formatVND(customer.total_debt)}</span>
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

          <div className="flex justify-between rounded-xl bg-slate-100 px-4 py-3 text-sm font-bold">
            <span>Nợ còn lại sau khi thu:</span>
            <span className="text-rose-700 tabular-nums">{formatVND(remaining)}</span>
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
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 backdrop-blur-[2px] p-4">
      <div className="w-full max-w-md rounded-2xl border border-slate-200 bg-white p-6 shadow-2xl">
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
