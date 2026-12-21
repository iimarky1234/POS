import { useMemo, useState } from 'react';
import { ArrowLeft, Ban, Download, Printer, Search, X } from 'lucide-react';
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
  const [mobileDetailOpen, setMobileDetailOpen] = useState(false);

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
    <div className="space-y-3 sm:space-y-4">
      <div className="pos-card flex flex-col gap-2 rounded-2xl p-2.5 sm:flex-row sm:flex-wrap sm:items-center sm:justify-between sm:gap-3 sm:p-4">
        <div className="no-scrollbar flex items-center gap-1.5 overflow-x-auto pb-0.5 sm:gap-2 sm:pb-0">
          <button
            onClick={() => setStatusFilter('all')}
            className={`shrink-0 whitespace-nowrap rounded-xl px-3 py-1.5 text-xs font-bold transition sm:px-4 sm:py-2 sm:text-sm ${
              statusFilter === 'all' ? 'bg-blue-600 text-white shadow-xs' : 'bg-slate-100 text-slate-700 hover:bg-slate-200'
            }`}
          >
            Tất cả ({orders.length})
          </button>
          <button
            onClick={() => setStatusFilter('completed')}
            className={`shrink-0 whitespace-nowrap rounded-xl px-3 py-1.5 text-xs font-bold transition sm:px-4 sm:py-2 sm:text-sm ${
              statusFilter === 'completed'
                ? 'bg-emerald-600 text-white shadow-xs'
                : 'bg-slate-100 text-slate-700 hover:bg-slate-200'
            }`}
          >
            Hoàn tất
          </button>
          <button
            onClick={() => setStatusFilter('voided')}
            className={`shrink-0 whitespace-nowrap rounded-xl px-3 py-1.5 text-xs font-bold transition sm:px-4 sm:py-2 sm:text-sm ${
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
          className="flex items-center justify-center gap-1.5 whitespace-nowrap rounded-xl border border-slate-300 bg-white px-3 py-1.5 text-xs font-bold text-slate-700 transition hover:bg-slate-100 sm:px-3.5 sm:py-2 sm:text-sm"
        >
          <Download className="h-3.5 w-3.5 shrink-0 sm:h-4 sm:w-4" />
          <span className="sm:hidden">Xuất CSV</span>
          <span className="hidden sm:inline">Xuất Đơn hàng CSV</span>
        </button>
      </div>

      <div className="grid grid-cols-1 gap-4 lg:grid-cols-12">
        <div className="space-y-2.5 sm:space-y-3 lg:col-span-7">
          <div className="relative">
            <Search className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400 sm:left-4 sm:h-5 sm:w-5" />
            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Tìm mã hóa đơn hoặc tên khách hàng..."
              className="w-full rounded-xl border border-slate-300 bg-white py-2.5 pl-10 pr-4 text-sm font-semibold shadow-2xs transition focus:border-blue-600 focus:outline-none focus:ring-2 focus:ring-blue-600/15 sm:py-3 sm:pl-11"
            />
          </div>

          <div className="pos-scroll space-y-2 lg:max-h-[600px] lg:overflow-y-auto lg:pr-1">
            {filtered.map((o) => {
              const isSelected = selectedOrder?.id === o.id;
              return (
                <div
                  key={o.id}
                  onClick={() => {
                    setSelectedOrderId(o.id);
                    setMobileDetailOpen(true);
                  }}
                  className={`cursor-pointer rounded-2xl border-2 bg-white p-3.5 shadow-2xs transition sm:p-4 ${
                    isSelected ? 'border-blue-600 bg-blue-50/30' : 'border-slate-200 hover:border-slate-300'
                  }`}
                >
                  <div className="flex items-center justify-between gap-2">
                    <div className="min-w-0 flex-1">
                      <div className="flex flex-wrap items-center gap-1.5 sm:gap-2">
                        <span className="truncate font-extrabold text-slate-900">{o.order_code}</span>
                        <span
                          className={`shrink-0 whitespace-nowrap rounded-md px-2 py-0.5 text-[0.6875rem] font-bold ${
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
                      <div className="mt-1 truncate text-xs text-slate-500">
                        {formatDateTimeVN(o.created_at)} • {o.customer_name}
                      </div>
                    </div>

                    <div className="shrink-0 text-right">
                      <div
                        className={`whitespace-nowrap text-base font-extrabold tabular-nums sm:text-lg ${
                          o.status === 'voided'
                            ? 'text-slate-400 line-through'
                            : 'text-emerald-700'
                        }`}
                      >
                        {formatVND(o.total)}
                      </div>
                      {o.debt_amount > 0 && o.status === 'completed' && (
                        <div className="whitespace-nowrap text-xs font-bold text-rose-600 tabular-nums">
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

        <div
          className={
            mobileDetailOpen && selectedOrder
              ? 'fixed inset-0 z-50 flex flex-col bg-slate-50 lg:static lg:z-auto lg:col-span-5 lg:block lg:bg-transparent'
              : 'hidden lg:col-span-5 lg:block'
          }
        >
          {mobileDetailOpen && selectedOrder && (
            <div className="sticky top-0 z-10 flex items-center justify-between gap-2 border-b border-slate-200 bg-white px-3 py-2.5 shadow-2xs lg:hidden">
              <button
                type="button"
                onClick={() => setMobileDetailOpen(false)}
                className="flex shrink-0 items-center gap-1 rounded-xl bg-slate-100 px-2.5 py-2 text-xs font-extrabold text-slate-700 active:bg-slate-200"
              >
                <ArrowLeft className="h-4 w-4" />
                Đơn hàng
              </button>
              <div className="min-w-0 flex-1 truncate text-center text-sm font-extrabold text-slate-900">
                {selectedOrder.order_code}
              </div>
              <button
                type="button"
                aria-label="Đóng chi tiết đơn hàng"
                onClick={() => setMobileDetailOpen(false)}
                className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl text-slate-500 hover:bg-slate-100"
              >
                <X className="h-5 w-5" />
              </button>
            </div>
          )}

          <div className="flex-1 overflow-y-auto p-3 lg:overflow-visible lg:p-0">
            <div className="pos-card rounded-2xl p-4 sm:p-5">
              {selectedOrder ? (
                <div className="space-y-4">
                  <div className="flex flex-wrap items-start justify-between gap-2.5 border-b border-slate-200 pb-3">
                    <div className="min-w-0">
                      <h3 className="text-base font-extrabold text-slate-900 sm:text-lg">
                        Chi tiết {selectedOrder.order_code}
                      </h3>
                      <p className="text-xs text-slate-500">
                        {formatDateTimeVN(selectedOrder.created_at)} • {selectedOrder.customer_name}
                      </p>
                    </div>
                    <div className="flex shrink-0 gap-2">
                      <button
                        type="button"
                        onClick={() => onReprint(selectedOrder)}
                        className="flex items-center gap-1.5 whitespace-nowrap rounded-xl bg-blue-600 px-3 py-2 text-xs font-extrabold text-white shadow-xs transition hover:bg-blue-700"
                      >
                        <Printer className="h-4 w-4" />
                        In lại K58
                      </button>
                      {selectedOrder.status === 'completed' && (
                        <button
                          type="button"
                          onClick={() => handleVoid(selectedOrder)}
                          className="flex items-center gap-1.5 whitespace-nowrap rounded-xl border border-rose-200 bg-rose-50 px-3 py-2 text-xs font-bold text-rose-700 hover:bg-rose-100"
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
                        className="flex items-center justify-between gap-2 rounded-xl bg-slate-50 px-3 py-2.5 text-sm"
                      >
                        <div className="min-w-0 flex-1">
                          <div className="font-bold text-slate-900">{item.product_name}</div>
                          <div className="text-xs text-slate-500">
                            {formatQty(item.quantity)} {item.unit_name} x{' '}
                            <span className="whitespace-nowrap">{formatVND(item.unit_price)}</span>
                          </div>
                        </div>
                        <div className="shrink-0 whitespace-nowrap font-extrabold text-slate-900 tabular-nums">
                          {formatVND(item.line_total)}
                        </div>
                      </div>
                    ))}
                  </div>

                  <div className="space-y-1.5 border-t border-slate-200 pt-3 text-sm">
                    <div className="flex justify-between gap-2 text-slate-600">
                      <span>Tạm tính:</span>
                      <span className="whitespace-nowrap tabular-nums">
                        {formatVND(selectedOrder.subtotal)}
                      </span>
                    </div>
                    {selectedOrder.discount_amount > 0 && (
                      <div className="flex justify-between gap-2 text-slate-600">
                        <span>Giảm giá:</span>
                        <span className="whitespace-nowrap tabular-nums">
                          -{formatVND(selectedOrder.discount_amount)}
                        </span>
                      </div>
                    )}
                    <div className="flex justify-between gap-2 text-base font-extrabold text-slate-900">
                      <span>Tổng cộng:</span>
                      <span className="whitespace-nowrap text-emerald-700 tabular-nums">
                        {formatVND(selectedOrder.total)}
                      </span>
                    </div>
                    {selectedOrder.debt_amount > 0 && selectedOrder.status === 'completed' && (
                      <div className="flex justify-between gap-2 text-xs font-bold text-rose-600">
                        <span>Ghi nợ:</span>
                        <span className="whitespace-nowrap tabular-nums">
                          {formatVND(selectedOrder.debt_amount)}
                        </span>
                      </div>
                    )}
                    <div className="flex justify-between gap-2 text-xs text-slate-500">
                      <span>Lợi nhuận ước tính:</span>
                      <span className="whitespace-nowrap font-bold text-emerald-700 tabular-nums">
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
      </div>
    </div>
  );
}
