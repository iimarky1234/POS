import { useState } from 'react';
import { CheckCircle2, Loader2, Printer, X } from 'lucide-react';
import { formatVND } from '../../shared/format.ts';
import type { Order, StoreSettings } from '../../shared/types.ts';
import { ReceiptK58 } from './ReceiptK58.tsx';

interface ReceiptModalProps {
  order: Order;
  settings: StoreSettings;
  isNewSale?: boolean;
  onPrint: () => void;
  onPrintCups?: () => Promise<void>;
  onClose: () => void;
}

export function ReceiptModal({
  order,
  settings,
  isNewSale = false,
  onPrint,
  onPrintCups,
  onClose,
}: ReceiptModalProps) {
  const [printingCups, setPrintingCups] = useState(false);

  const handlePrintCupsClick = async () => {
    if (!onPrintCups || printingCups) return;
    setPrintingCups(true);
    try {
      await onPrintCups();
    } finally {
      setPrintingCups(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 backdrop-blur-[2px] p-4">
      <div className="flex max-h-[92vh] w-full max-w-md flex-col overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-2xl">
        <div className="flex items-center justify-between border-b border-slate-200 px-5 py-4">
          <div className="flex items-center gap-2.5">
            {isNewSale && <CheckCircle2 className="h-6 w-6 text-emerald-600" />}
            <div>
              <h2 className="text-lg font-bold text-slate-900">
                {isNewSale ? 'Thanh toán thành công!' : `Hóa đơn ${order.order_code}`}
              </h2>
              <p className="text-xs text-slate-500">
                Tổng cộng: <span className="font-bold text-emerald-700">{formatVND(order.total)}</span>
                {order.change_amount > 0 && ` • Thối lại: ${formatVND(order.change_amount)}`}
                {order.debt_amount > 0 && ` • Ghi nợ: ${formatVND(order.debt_amount)}`}
              </p>
            </div>
          </div>
          <button
            onClick={onClose}
            className="rounded-lg p-1.5 text-slate-400 hover:bg-slate-100 hover:text-slate-700"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        <div className="flex-1 overflow-y-auto bg-slate-100 p-5">
          <ReceiptK58 order={order} settings={settings} preview />
        </div>

        <div className="flex flex-wrap items-center gap-2.5 border-t border-slate-200 bg-white px-5 py-4">
          {onPrintCups && (
            <button
              onClick={handlePrintCupsClick}
              disabled={printingCups}
              className="flex flex-1 items-center justify-center gap-2 rounded-xl bg-emerald-600 px-3.5 py-3 text-sm font-bold text-white hover:bg-emerald-700 disabled:opacity-60"
            >
              {printingCups ? (
                <Loader2 className="h-4 w-4 animate-spin" />
              ) : (
                <Printer className="h-4 w-4" />
              )}
              {printingCups ? 'Đang in...' : 'In thẳng (CUPS)'}
            </button>
          )}
          <button
            onClick={onPrint}
            className="flex flex-1 items-center justify-center gap-2 rounded-xl bg-blue-600 px-3.5 py-3 text-sm font-bold text-white hover:bg-blue-700"
          >
            <Printer className="h-4 w-4" />
            In trình duyệt (K58)
          </button>
          <button
            onClick={onClose}
            className="rounded-xl border-2 border-slate-300 px-4 py-3 text-sm font-bold text-slate-700 hover:bg-slate-100"
          >
            {isNewSale ? 'Đơn mới' : 'Đóng'}
          </button>
        </div>
      </div>
    </div>
  );
}
