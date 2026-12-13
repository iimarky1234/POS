import QRCode from 'qrcode';
import { useEffect, useState } from 'react';
import { Banknote, BookOpen, Check, QrCode, UserPlus, X } from 'lucide-react';
import { formatVND } from '../../shared/format.ts';
import type { Customer, PaymentMethod, StoreSettings } from '../../shared/types.ts';
import { VIETNAM_BANKS, buildVietQRPayload } from '../../shared/vietqr.ts';

interface CheckoutModalProps {
  subtotal: number;
  discountAmount: number;
  total: number;
  customers: Customer[];
  settings: StoreSettings;
  onCreateCustomer: (input: { name: string; phone?: string }) => Promise<Customer>;
  onConfirm: (params: {
    payment_method: PaymentMethod;
    paid_amount: number;
    customer_id?: string;
    note?: string;
  }) => Promise<void>;
  onClose: () => void;
}

const CASH_DENOMINATIONS = [10000, 20000, 50000, 100000, 200000, 500000];

export function CheckoutModal({
  subtotal,
  discountAmount,
  total,
  customers,
  settings,
  onCreateCustomer,
  onConfirm,
  onClose,
}: CheckoutModalProps) {
  const [method, setMethod] = useState<'cash' | 'transfer' | 'debt'>('cash');
  const [paidInput, setPaidInput] = useState<string>(String(total));
  const [partialDebtPaid, setPartialDebtPaid] = useState<string>('0');
  const [customerId, setCustomerId] = useState<string>('');
  const [note, setNote] = useState<string>('');
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState('');
  const [qrUrl, setQrUrl] = useState('');

  const [addingCustomer, setAddingCustomer] = useState(false);
  const [newCustName, setNewCustName] = useState('');
  const [newCustPhone, setNewCustPhone] = useState('');

  useEffect(() => {
    if (method !== 'transfer') return;
    const payload = buildVietQRPayload({
      bankBin: settings.bank_bin,
      accountNumber: settings.bank_account_no,
      amount: total,
      description: 'THANH TOAN TAP HOA',
    });
    QRCode.toDataURL(payload, { width: 260, margin: 1 })
      .then(setQrUrl)
      .catch(() => setQrUrl(''));
  }, [method, total, settings.bank_bin, settings.bank_account_no]);

  const paidNum = Math.max(0, Number(paidInput.replace(/[^0-9]/g, '')) || 0);
  const changeAmount = method === 'cash' ? Math.max(0, paidNum - total) : 0;

  const partialNum = Math.max(0, Number(partialDebtPaid.replace(/[^0-9]/g, '')) || 0);
  const debtToRecord = method === 'debt' ? Math.max(0, total - Math.min(partialNum, total)) : 0;
  const selectedCustomer = customers.find((c) => c.id === customerId);
  const bankInfo = VIETNAM_BANKS.find((b) => b.bin === settings.bank_bin);

  const handleQuickAddCustomer = async () => {
    if (!newCustName.trim()) return;
    try {
      const created = await onCreateCustomer({
        name: newCustName.trim(),
        phone: newCustPhone.trim(),
      });
      setCustomerId(created.id);
      setNewCustName('');
      setNewCustPhone('');
      setAddingCustomer(false);
      setError('');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Không thể thêm khách hàng.');
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');

    if (method === 'cash' && paidNum < total) {
      setError('Tiền khách đưa đang nhỏ hơn tổng đơn. Nếu muốn ghi nợ phần thiếu, hãy chọn tab "Ghi nợ".');
      return;
    }
    if (method === 'debt' && !customerId) {
      setError('Vui lòng chọn khách quen để ghi vào Sổ nợ.');
      return;
    }

    setSubmitting(true);
    try {
      await onConfirm({
        payment_method: method,
        paid_amount:
          method === 'cash' ? paidNum : method === 'transfer' ? total : Math.min(partialNum, total),
        customer_id: customerId || undefined,
        note: note.trim() || undefined,
      });
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Lỗi khi lưu đơn hàng.');
      setSubmitting(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 backdrop-blur-[2px] p-4">
      <div className="flex max-h-[94vh] w-full max-w-xl flex-col overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-2xl">
        <div className="flex items-center justify-between border-b border-slate-200 px-6 py-4">
          <div>
            <h2 className="text-xl font-bold text-slate-900">Thanh toán đơn hàng</h2>
            <div className="text-sm text-slate-500">
              {discountAmount > 0 && (
                <span className="mr-2 line-through">{formatVND(subtotal)}</span>
              )}
              Cần thu:{' '}
              <span className="text-lg font-extrabold text-emerald-700">{formatVND(total)}</span>
            </div>
          </div>
          <button
            onClick={onClose}
            className="rounded-lg p-1.5 text-slate-400 hover:bg-slate-100 hover:text-slate-700"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        <form onSubmit={handleSubmit} className="flex-1 overflow-y-auto p-6 space-y-5">
          {/* 3 Payment Method Tabs */}
          <div className="grid grid-cols-3 gap-2 rounded-xl bg-slate-100 p-1.5">
            <button
              type="button"
              onClick={() => {
                setMethod('cash');
                setError('');
              }}
              className={`flex items-center justify-center gap-2 rounded-lg py-3 text-sm font-bold transition ${
                method === 'cash'
                  ? 'bg-emerald-600 text-white shadow'
                  : 'text-slate-700 hover:bg-white'
              }`}
            >
              <Banknote className="h-5 w-5" />
              Tiền mặt
            </button>
            <button
              type="button"
              onClick={() => {
                setMethod('transfer');
                setError('');
              }}
              className={`flex items-center justify-center gap-2 rounded-lg py-3 text-sm font-bold transition ${
                method === 'transfer'
                  ? 'bg-blue-600 text-white shadow'
                  : 'text-slate-700 hover:bg-white'
              }`}
            >
              <QrCode className="h-5 w-5" />
              Chuyển khoản
            </button>
            <button
              type="button"
              onClick={() => {
                setMethod('debt');
                setError('');
              }}
              className={`flex items-center justify-center gap-2 rounded-lg py-3 text-sm font-bold transition ${
                method === 'debt'
                  ? 'bg-amber-600 text-white shadow'
                  : 'text-slate-700 hover:bg-white'
              }`}
            >
              <BookOpen className="h-5 w-5" />
              Ghi nợ
            </button>
          </div>

          {method === 'cash' && (
            <div className="space-y-4">
              <div>
                <label className="mb-1.5 block text-sm font-bold text-slate-700">
                  Tiền khách đưa
                </label>
                <div className="flex gap-2">
                  <input
                    type="number"
                    step="1000"
                    autoFocus
                    value={paidInput}
                    onChange={(e) => setPaidInput(e.target.value)}
                    className="flex-1 rounded-xl border-2 border-slate-300 px-4 py-3 text-2xl font-extrabold text-slate-900 tabular-nums focus:border-emerald-600 focus:outline-none"
                  />
                  <button
                    type="button"
                    onClick={() => setPaidInput(String(total))}
                    className="rounded-xl border-2 border-emerald-600 bg-emerald-50 px-4 py-2 text-sm font-bold text-emerald-700 hover:bg-emerald-100"
                  >
                    Đủ tiền
                  </button>
                </div>
              </div>

              <div className="grid grid-cols-3 gap-2">
                {CASH_DENOMINATIONS.map((denom) => (
                  <button
                    key={denom}
                    type="button"
                    onClick={() => setPaidInput(String(denom))}
                    className="rounded-xl border border-slate-300 bg-slate-50 py-2.5 text-base font-bold text-slate-800 hover:border-emerald-500 hover:bg-emerald-50"
                  >
                    {formatVND(denom)}
                  </button>
                ))}
              </div>

              <div className="flex items-center justify-between rounded-xl bg-emerald-50 border border-emerald-200 px-4 py-3.5">
                <span className="text-base font-bold text-emerald-900">Tiền thối lại khách:</span>
                <span className="text-2xl font-extrabold text-emerald-700 tabular-nums">
                  {formatVND(changeAmount)}
                </span>
              </div>
            </div>
          )}

          {method === 'transfer' && (
            <div className="flex flex-col items-center rounded-2xl border border-blue-200 bg-blue-50/50 p-5 text-center">
              {qrUrl ? (
                <img
                  src={qrUrl}
                  alt="VietQR Thanh Toán"
                  className="h-52 w-52 rounded-xl border border-slate-200 bg-white p-2 shadow-sm"
                />
              ) : null}
              <div className="mt-3 text-lg font-extrabold text-blue-800 tabular-nums">
                {formatVND(total)}
              </div>
              <div className="mt-1 text-sm font-semibold text-slate-700">
                {bankInfo ? bankInfo.shortName : 'Ngân hàng'} • STK:{' '}
                <span className="font-mono font-bold">{settings.bank_account_no || 'Chưa cấu hình'}</span>
              </div>
              <div className="text-xs font-medium text-slate-500">
                Chủ TK: {settings.bank_account_name}
              </div>
            </div>
          )}

          {method === 'debt' && (
            <div className="space-y-4">
              <div>
                <div className="mb-1.5 flex items-center justify-between">
                  <label className="text-sm font-bold text-slate-700">
                    Chọn khách hàng ghi nợ *
                  </label>
                  <button
                    type="button"
                    onClick={() => setAddingCustomer(!addingCustomer)}
                    className="flex items-center gap-1 text-xs font-bold text-emerald-700 hover:underline"
                  >
                    <UserPlus className="h-3.5 w-3.5" />
                    {addingCustomer ? 'Đóng' : '+ Thêm khách mới'}
                  </button>
                </div>

                {addingCustomer && (
                  <div className="mb-3 flex flex-wrap gap-2 rounded-xl border border-emerald-200 bg-emerald-50/60 p-3">
                    <input
                      type="text"
                      placeholder="Tên khách (VD: Chú Năm)"
                      value={newCustName}
                      onChange={(e) => setNewCustName(e.target.value)}
                      className="flex-1 min-w-[150px] rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm"
                    />
                    <input
                      type="text"
                      placeholder="Số điện thoại"
                      value={newCustPhone}
                      onChange={(e) => setNewCustPhone(e.target.value)}
                      className="w-36 rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm"
                    />
                    <button
                      type="button"
                      onClick={handleQuickAddCustomer}
                      className="rounded-lg bg-emerald-600 px-3 py-2 text-sm font-bold text-white hover:bg-emerald-700"
                    >
                      Lưu
                    </button>
                  </div>
                )}

                <select
                  value={customerId}
                  onChange={(e) => setCustomerId(e.target.value)}
                  className="w-full rounded-xl border-2 border-slate-300 px-3.5 py-3 text-base font-semibold focus:border-amber-600 focus:outline-none"
                >
                  <option value="">-- Chọn khách hàng trong Sổ nợ --</option>
                  {customers.map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.name} {c.phone ? `(${c.phone})` : ''} — Nợ cũ: {formatVND(c.total_debt)}
                    </option>
                  ))}
                </select>
              </div>

              <div>
                <label className="mb-1.5 block text-sm font-bold text-slate-700">
                  Khách trả trước một phần (nếu có)
                </label>
                <input
                  type="number"
                  step="1000"
                  min="0"
                  max={total}
                  value={partialDebtPaid}
                  onChange={(e) => setPartialDebtPaid(e.target.value)}
                  className="w-full rounded-xl border border-slate-300 px-4 py-2.5 text-lg font-bold text-slate-900 tabular-nums focus:border-amber-600 focus:outline-none"
                />
              </div>

              <div className="rounded-xl border border-amber-200 bg-amber-50 p-3.5 space-y-1">
                <div className="flex justify-between text-sm font-semibold text-amber-900">
                  <span>Ghi nợ thêm đơn này:</span>
                  <span className="font-extrabold text-rose-700 tabular-nums">
                    {formatVND(debtToRecord)}
                  </span>
                </div>
                {selectedCustomer && (
                  <div className="flex justify-between text-xs font-medium text-amber-800">
                    <span>Tổng nợ sau khi lưu ({selectedCustomer.name}):</span>
                    <span className="font-bold tabular-nums">
                      {formatVND(selectedCustomer.total_debt + debtToRecord)}
                    </span>
                  </div>
                )}
              </div>
            </div>
          )}

          {method !== 'debt' && (
            <div>
              <label className="mb-1 block text-xs font-semibold text-slate-600">
                Khách hàng (tùy chọn)
              </label>
              <select
                value={customerId}
                onChange={(e) => setCustomerId(e.target.value)}
                className="w-full rounded-xl border border-slate-300 px-3 py-2 text-sm"
              >
                <option value="">Khách lẻ</option>
                {customers.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.name} {c.phone ? `(${c.phone})` : ''}
                  </option>
                ))}
              </select>
            </div>
          )}

          <div>
            <label className="mb-1 block text-xs font-semibold text-slate-600">
              Ghi chú đơn hàng (tùy chọn)
            </label>
            <input
              type="text"
              value={note}
              onChange={(e) => setNote(e.target.value)}
              placeholder="VD: Giao qua nhà cô Ba..."
              className="w-full rounded-xl border border-slate-300 px-3 py-2 text-sm"
            />
          </div>

          {error && (
            <div className="rounded-xl border border-rose-300 bg-rose-50 px-4 py-2.5 text-sm font-semibold text-rose-700">
              {error}
            </div>
          )}

          <div className="flex gap-3 pt-2">
            <button
              type="button"
              onClick={onClose}
              className="rounded-xl border-2 border-slate-300 px-5 py-3.5 text-base font-bold text-slate-700 hover:bg-slate-100"
            >
              Quay lại
            </button>
            <button
              type="submit"
              disabled={submitting}
              className="flex flex-1 items-center justify-center gap-2 rounded-xl bg-emerald-600 px-5 py-3.5 text-lg font-extrabold text-white shadow-lg hover:bg-emerald-700 disabled:opacity-50"
            >
              <Check className="h-6 w-6" />
              {submitting ? 'Đang lưu...' : 'Hoàn tất & Lưu đơn'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
