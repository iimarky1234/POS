import { useMemo, useState } from 'react';
import { Ban, Download, Printer, Search } from 'lucide-react';
import { formatDateTimeVN, formatQty, formatVND, normalizeVi } from '../../shared/format.ts';
import type { Order } from '../../shared/types.ts';
import { api } from '../api.ts';

interface OrdersPageProps {
  orders: Order[];
  onReprint: (order: Order) => void;
  onVoidOrder: (orderId: string, reason: string) => Promise<void>;
  onToast?: (msg: string) => void;
}

export function OrdersPage({ orders, onReprint, onVoidOrder, onToast }: OrdersPageProps) {
  const [search, setSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState<'all' | 'completed' | 'voided'>('all');
  const [selectedOrderId, setSelectedOrderId] = useState<string>(orders[0]?.id || '');

  const filtered = useMemo(() => {
    const q = normalizeVi(search);
    return orders.filter((o) => {
      if (statusFilter !== 'all' && o.status !== statusFilter) return false;
      if (!q) return true;
      return (
        normalizeVi(o.order_code).includes(q) || normalizeVi(o.customer_name).includes(q)
      );
    });
  }, [orders, statusFilter, search]);

  const selectedOrder = useMemo(
    () => orders.find((o) => o.id === selectedOrderId) || filtered[0] || null,
    [orders, selectedOrderId, filtered]
  );

  const handleVoid = async (order: Order) => {
    const reason = window.prompt(
      `Nhập lý do hủy đơn ${order.order_code} (Tồn kho và công nợ sẽ được hoàn lại tự động):`,
      'Khách đổi trả / nhập nhầm'
    );
    if (reason === null) return;
    await onVoidOrder(order.id, reason);
  };

  return (
    <div className="space-y-4">
      <div className="pos-card flex flex-wrap items-center justify-between gap-3 rounded-2xl p-4">
        <div className="flex flex-wrap items-center gap-2">
          <button
            onClick={() => setStatusFilter('all')}
            className={`rounded-xl px-4 py-2 text-sm font-bold transition ${
              statusFilter === 'all' ? 'bg-blue-600 text-white shadow-xs' : 'bg-slate-100 text-slate-700 hover:bg-slate-200'
            }`}
          >
            Tất cả ({orders.length})
          </button>
          <button
            onClick={() => setStatusFilter('completed')}
            className={`rounded-xl px-4 py-2 text-sm font-bold transition ${
              statusFilter === 'completed'
                ? 'bg-emerald-600 text-white shadow-xs'
                : 'bg-slate-100 text-slate-700 hover:bg-slate-200'
            }`}
          >
            Hoàn tất
          </button>
          <button
            onClick={() => setStatusFilter('voided')}
            className={`rounded-xl px-4 py-2 text-sm font-bold transition ${
              statusFilter === 'voided' ? 'bg-rose-600 text-white shadow-xs' : 'bg-slate-100 text-slate-700 hover:bg-slate-200'
            }`}
          >
            Đã hủy
          </button>
        </div>

        <button
          type="button"
          onClick={() => {
            void api.downloadExport('orders').catch((err) => {
              onToast?.(err instanceof Error ? err.message : 'Không thể xuất đơn hàng CSV.');
            });
          }}
          className="flex items-center gap-1.5 rounded-xl border border-slate-300 bg-white px-3.5 py-2 text-sm font-bold text-slate-700 hover:bg-slate-100 transition"
        >
          <Download className="h-4 w-4" />
          Xuất Đơn hàng CSV
        </button>
      </div>

      <div className="grid grid-cols-1 gap-4 lg:grid-cols-12">
        <div className="space-y-3 lg:col-span-7">
          <div className="relative">
            <Search className="pointer-events-none absolute left-4 top-1/2 h-5 w-5 -translate-y-1/2 text-slate-400" />
            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Tìm mã hóa đơn hoặc tên khách hàng..."
              className="w-full rounded-xl border border-slate-300 bg-white py-3 pl-11 pr-4 text-sm font-semibold shadow-2xs transition focus:border-blue-600 focus:outline-none focus:ring-2 focus:ring-blue-600/15"
            />
          </div>

          <div className="pos-scroll space-y-2 max-h-[600px] overflow-y-auto pr-1">
            {filtered.map((o) => {
              const isSelected = selectedOrder?.id === o.id;
              return (
                <div
                  key={o.id}
                  onClick={() => setSelectedOrderId(o.id)}
                  className={`cursor-pointer rounded-2xl border-2 bg-white p-4 shadow-2xs transition ${
                    isSelected ? 'border-blue-600 bg-blue-50/30' : 'border-slate-200 hover:border-slate-300'
                  }`}
                >
                  <div className="flex items-center justify-between gap-2">
                    <div>
                      <div className="flex items-center gap-2">
                        <span className="font-extrabold text-slate-900">{o.order_code}</span>
                        <span
                          className={`rounded-md px-2 py-0.5 text-[0.6875rem] font-bold ${
                            o.status === 'voided'
                              ? 'bg-rose-100 text-rose-700'
                              : o.payment_method === 'debt'
                                ? 'bg-amber-100 text-amber-800'
                                : o.payment_method === 'transfer'
                                  ? 'bg-blue-100 text-blue-800'
                                  : 'bg-emerald-100 text-emerald-800'
                          }`}
                        >
                          {o.status === 'voided'
                            ? 'Đã hủy'
                            : o.payment_method === 'debt'
                              ? 'Ghi nợ'
                              : o.payment_method === 'transfer'
                                ? 'Chuyển khoản'
                                : 'Tiền mặt'}
                        </span>
                      </div>
                      <div className="mt-1 text-xs text-slate-500">
                        {formatDateTimeVN(o.created_at)} • {o.customer_name}
                      </div>
                    </div>

                    <div className="text-right">
                      <div
                        className={`text-lg font-extrabold tabular-nums ${
                          o.status === 'voided'
                            ? 'text-slate-400 line-through'
                            : 'text-emerald-700'
                        }`}
                      >
                        {formatVND(o.total)}
                      </div>
                      {o.debt_amount > 0 && o.status === 'completed' && (
                        <div className="text-xs font-bold text-rose-600 tabular-nums">
                          Nợ: {formatVND(o.debt_amount)}
                        </div>
                      )}
                    </div>
                  </div>
                </div>
              );
            })}
          </div>
        </div>

        <div className="pos-card rounded-2xl p-5 lg:col-span-5">
          {selectedOrder ? (
            <div className="space-y-4">
              <div className="flex items-start justify-between border-b border-slate-200 pb-3">
                <div>
                  <h3 className="text-lg font-extrabold text-slate-900">
                    Chi tiết {selectedOrder.order_code}
                  </h3>
                  <p className="text-xs text-slate-500">
                    {formatDateTimeVN(selectedOrder.created_at)} • {selectedOrder.customer_name}
                  </p>
                </div>
                <div className="flex gap-2">
                  <button
                    type="button"
                    onClick={() => onReprint(selectedOrder)}
                    className="flex items-center gap-1.5 rounded-xl bg-blue-600 px-3 py-2 text-xs font-extrabold text-white shadow-xs hover:bg-blue-700 transition"
                  >
                    <Printer className="h-4 w-4" />
                    In lại K58
                  </button>
                  {selectedOrder.status === 'completed' && (
                    <button
                      type="button"
                      onClick={() => handleVoid(selectedOrder)}
                      className="flex items-center gap-1.5 rounded-xl border border-rose-200 bg-rose-50 px-3 py-2 text-xs font-bold text-rose-700 hover:bg-rose-100"
                    >
                      <Ban className="h-4 w-4" />
                      Hủy đơn
                    </button>
                  )}
                </div>
              </div>

              {selectedOrder.status === 'voided' && (
                <div className="rounded-xl border border-rose-200 bg-rose-50 p-3 text-xs font-semibold text-rose-800">
                  Đơn đã hủy lúc {formatDateTimeVN(selectedOrder.voided_at)} — Lý do:{' '}
                  {selectedOrder.void_reason}
                </div>
              )}

              <div className="space-y-2">
                {(selectedOrder.items || []).map((item) => (
                  <div
                    key={item.id}
                    className="flex items-center justify-between rounded-xl bg-slate-50 px-3 py-2.5 text-sm"
                  >
                    <div>
                      <div className="font-bold text-slate-900">{item.product_name}</div>
                      <div className="text-xs text-slate-500">
                        {formatQty(item.quantity)} {item.unit_name} x {formatVND(item.unit_price)}
                      </div>
                    </div>
                    <div className="font-extrabold text-slate-900 tabular-nums">
                      {formatVND(item.line_total)}
                    </div>
                  </div>
                ))}
              </div>

              <div className="space-y-1.5 border-t border-slate-200 pt-3 text-sm">
                <div className="flex justify-between text-slate-600">
                  <span>Tạm tính:</span>
                  <span className="tabular-nums">{formatVND(selectedOrder.subtotal)}</span>
                </div>
                {selectedOrder.discount_amount > 0 && (
                  <div className="flex justify-between text-slate-600">
                    <span>Giảm giá:</span>
                    <span className="tabular-nums">-{formatVND(selectedOrder.discount_amount)}</span>
                  </div>
                )}
                <div className="flex justify-between text-base font-extrabold text-slate-900">
                  <span>Tổng cộng:</span>
                  <span className="text-emerald-700 tabular-nums">{formatVND(selectedOrder.total)}</span>
                </div>
                <div className="flex justify-between text-xs text-slate-500">
                  <span>Lợi nhuận ước tính:</span>
                  <span className="font-bold text-emerald-700 tabular-nums">
                    {formatVND(selectedOrder.profit)}
                  </span>
                </div>
              </div>
            </div>
          ) : (
            <div className="py-12 text-center text-sm text-slate-400">
              Chọn một đơn hàng để xem chi tiết.
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
