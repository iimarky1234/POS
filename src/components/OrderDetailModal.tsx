import { useEffect, useState } from 'react';
import { Ban, Printer, X } from 'lucide-react';
import { formatDateTimeVN, formatQty, formatVND } from '../../shared/format.ts';
import type { Order } from '../../shared/types.ts';

interface OrderDetailModalProps {
  order: Order;
  onReprint?: (order: Order) => void;
  onVoidOrder?: (orderId: string, reason: string) => Promise<void>;
  onClose: () => void;
}

function getStatusBadge(order: Order): { label: string; className: string } {
  if (order.status === 'voided') {
    return { label: 'Đã hủy', className: 'bg-rose-100 text-rose-700' };
  }
  switch (order.payment_method) {
    case 'cash':
      return { label: 'Tiền mặt', className: 'bg-emerald-100 text-emerald-800' };
    case 'transfer':
      return { label: 'Chuyển khoản', className: 'bg-blue-100 text-blue-800' };
    case 'debt':
      return { label: 'Ghi nợ', className: 'bg-rose-100 text-rose-700' };
    case 'mixed':
      return { label: 'Hỗn hợp', className: 'bg-amber-100 text-amber-800' };
  }
}

export function OrderDetailModal({
  order,
  onReprint,
  onVoidOrder,
  onClose,
}: OrderDetailModalProps) {
  const [voiding, setVoiding] = useState(false);

  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        onClose();
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [onClose]);

  const badge = getStatusBadge(order);

  const handleVoid = async () => {
    if (!onVoidOrder || voiding) return;
    const reason = window.prompt(
      `Nhập lý do hủy đơn ${order.order_code} (Tồn kho và công nợ sẽ được hoàn lại tự động):`,
      'Khách đổi trả / nhập nhầm'
    );
    if (reason === null) return;
    setVoiding(true);
    try {
      await onVoidOrder(order.id, reason);
    } finally {
      setVoiding(false);
    }
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="order-detail-modal-title"
      onClick={(e) => {
        if (e.target === e.currentTarget) {
          onClose();
        }
      }}
      className="fixed inset-0 z-[60] flex items-center justify-center bg-slate-900/50 backdrop-blur-[2px] p-3 sm:p-4"
    >
      <div className="flex max-h-[90vh] w-full max-w-lg flex-col overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-2xl">
        {/* Header */}
        <div className="flex items-start justify-between gap-2 border-b border-slate-200 px-4 py-3.5 sm:px-5 sm:py-4">
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-2">
              <h2
                id="order-detail-modal-title"
                className="text-base font-extrabold text-slate-900 sm:text-lg"
              >
                Chi tiết {order.order_code}
              </h2>
              <span
                className={`shrink-0 whitespace-nowrap rounded-md px-2 py-0.5 text-[0.6875rem] font-bold ${badge.className}`}
              >
                {badge.label}
              </span>
            </div>
            <p className="mt-0.5 text-xs text-slate-500">
              {formatDateTimeVN(order.created_at)} • {order.customer_name}
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Đóng chi tiết đơn hàng"
            className="rounded-lg p-1.5 text-slate-400 hover:bg-slate-100 hover:text-slate-700"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        {/* Body */}
        <div className="flex-1 overflow-y-auto p-4 sm:p-5 space-y-4">
          {order.status === 'voided' && (
            <div className="rounded-xl border border-rose-200 bg-rose-50 p-3 text-xs font-semibold text-rose-800">
              Đơn đã hủy lúc {formatDateTimeVN(order.voided_at)} — Lý do: {order.void_reason}
            </div>
          )}

          {order.items && order.items.length > 0 ? (
            <div className="space-y-2">
              {order.items.map((item) => (
                <div
                  key={item.id}
                  className="flex items-center justify-between gap-2 rounded-xl bg-slate-50 px-3 py-2.5 text-sm"
                >
                  <div className="min-w-0 flex-1">
                    <div className="font-bold text-slate-900">{item.product_name}</div>
                    <div className="text-xs text-slate-500">
                      {formatQty(item.quantity)} {item.unit_name} ×{' '}
                      <span className="whitespace-nowrap">{formatVND(item.unit_price)}</span>
                    </div>
                  </div>
                  <div className="shrink-0 whitespace-nowrap font-extrabold text-slate-900 tabular-nums">
                    {formatVND(item.line_total)}
                  </div>
                </div>
              ))}
            </div>
          ) : (
            <div className="rounded-xl bg-slate-50 px-3 py-6 text-center text-sm text-slate-400">
              Không có chi tiết mặt hàng.
            </div>
          )}

          <div className="space-y-1.5 border-t border-slate-200 pt-3 text-sm">
            <div className="flex justify-between gap-2 text-slate-600">
              <span>Tạm tính:</span>
              <span className="whitespace-nowrap tabular-nums">{formatVND(order.subtotal)}</span>
            </div>
            {order.discount_amount > 0 && (
              <div className="flex justify-between gap-2 text-slate-600">
                <span>Giảm giá:</span>
                <span className="whitespace-nowrap tabular-nums">
                  -{formatVND(order.discount_amount)}
                </span>
              </div>
            )}
            <div className="flex justify-between gap-2 text-base font-extrabold text-slate-900">
              <span>Tổng cộng:</span>
              <span className="whitespace-nowrap text-emerald-700 tabular-nums">
                {formatVND(order.total)}
              </span>
            </div>
            {order.paid_amount > 0 && (
              <div className="flex justify-between gap-2 text-xs text-slate-600">
                <span>Khách đã trả:</span>
                <span className="whitespace-nowrap tabular-nums">
                  {formatVND(order.paid_amount)}
                </span>
              </div>
            )}
            {order.change_amount > 0 && (
              <div className="flex justify-between gap-2 text-xs text-slate-600">
                <span>Tiền thối lại:</span>
                <span className="whitespace-nowrap tabular-nums">
                  {formatVND(order.change_amount)}
                </span>
              </div>
            )}
            {order.debt_amount > 0 && order.status === 'completed' && (
              <div className="flex justify-between gap-2 text-xs font-bold text-rose-600">
                <span>Ghi nợ:</span>
                <span className="whitespace-nowrap tabular-nums">
                  {formatVND(order.debt_amount)}
                </span>
              </div>
            )}
            <div className="flex justify-between gap-2 text-xs text-slate-500">
              <span>Lợi nhuận ước tính:</span>
              <span className="whitespace-nowrap font-bold text-emerald-700 tabular-nums">
                {formatVND(order.profit)}
              </span>
            </div>
          </div>

          {order.note && (
            <div className="rounded-xl border border-slate-200 bg-slate-50 px-3 py-2 text-xs text-slate-600">
              Ghi chú: {order.note}
            </div>
          )}
        </div>

        {/* Footer */}
        <div className="flex flex-wrap items-center justify-end gap-2 border-t border-slate-200 bg-slate-50/70 px-4 py-3 sm:px-5">
          {onReprint && (
            <button
              type="button"
              onClick={() => onReprint(order)}
              className="flex items-center gap-1.5 whitespace-nowrap rounded-xl bg-blue-600 px-3 py-2 text-xs font-extrabold text-white shadow-xs transition hover:bg-blue-700"
            >
              <Printer className="h-4 w-4" />
              In lại K58
            </button>
          )}
          {onVoidOrder && order.status === 'completed' && (
            <button
              type="button"
              disabled={voiding}
              onClick={handleVoid}
              className="flex items-center gap-1.5 whitespace-nowrap rounded-xl border border-rose-200 bg-rose-50 px-3 py-2 text-xs font-bold text-rose-700 hover:bg-rose-100 disabled:opacity-60"
            >
              <Ban className="h-4 w-4" />
              {voiding ? 'Đang hủy...' : 'Hủy đơn'}
            </button>
          )}
          <button
            type="button"
            onClick={onClose}
            className="rounded-xl border border-slate-300 bg-white px-4 py-2 text-xs font-bold text-slate-700 hover:bg-slate-100"
          >
            Đóng
          </button>
        </div>
      </div>
    </div>
  );
}
