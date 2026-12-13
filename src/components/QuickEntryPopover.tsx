import { useState } from 'react';
import { Banknote, Scale, X } from 'lucide-react';
import { formatQty, formatVND, roundQty, roundVND } from '../../shared/format.ts';
import type { ProductWithDetails } from '../../shared/types.ts';

interface QuickEntryPopoverProps {
  product: ProductWithDetails;
  onAdd: (qty: number, unitName: string, unitPrice: number) => void;
  onClose: () => void;
}

export function QuickEntryPopover({ product, onAdd, onClose }: QuickEntryPopoverProps) {
  const [mode, setMode] = useState<'qty' | 'amount'>('qty');
  const [qtyInput, setQtyInput] = useState('1');
  const [amountInput, setAmountInput] = useState('20000');

  const parsedQty = Math.max(0, Number(qtyInput.replace(',', '.')) || 0);
  const parsedAmount = Math.max(0, Number(amountInput.replace(/[^0-9]/g, '')) || 0);

  const computedQtyFromAmount =
    product.sell_price > 0 ? roundQty(parsedAmount / product.sell_price) : 0;

  const finalQty = mode === 'qty' ? roundQty(parsedQty) : computedQtyFromAmount;
  const finalTotal =
    mode === 'qty' ? roundVND(finalQty * product.sell_price) : parsedAmount;

  const handleConfirm = (e: React.FormEvent) => {
    e.preventDefault();
    if (finalQty <= 0) return;
    if (mode === 'amount' && finalQty > 0) {
      const effectiveUnitPrice = roundVND(parsedAmount / finalQty);
      onAdd(finalQty, product.base_unit, effectiveUnitPrice);
    } else {
      onAdd(finalQty, product.base_unit, product.sell_price);
    }
    onClose();
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 backdrop-blur-[2px] p-4">
      <div className="w-full max-w-md rounded-2xl border border-slate-200 bg-white p-5 shadow-2xl">
        <div className="mb-4 flex items-start justify-between">
          <div>
            <h3 className="text-lg font-bold text-slate-900">{product.name}</h3>
            <p className="text-sm font-bold text-blue-700">
              Giá chuẩn: {formatVND(product.sell_price)} / {product.base_unit}
            </p>
          </div>
          <button
            onClick={onClose}
            className="rounded-lg p-1.5 text-slate-400 hover:bg-slate-100 hover:text-slate-700"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

          <div className="mb-4 grid grid-cols-2 gap-2 rounded-xl bg-slate-100 p-1">
          <button
            type="button"
            onClick={() => setMode('qty')}
            className={`flex items-center justify-center gap-2 rounded-lg py-2.5 text-sm font-bold transition ${
              mode === 'qty'
                ? 'bg-white text-blue-700 shadow-sm'
                : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            <Scale className="h-4 w-4" />
            Nhập số lượng ({product.base_unit})
          </button>
          <button
            type="button"
            onClick={() => setMode('amount')}
            className={`flex items-center justify-center gap-2 rounded-lg py-2.5 text-sm font-bold transition ${
              mode === 'amount'
                ? 'bg-white text-blue-700 shadow-sm'
                : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            <Banknote className="h-4 w-4" />
            Bán theo tiền (₫)
          </button>
        </div>

        <form onSubmit={handleConfirm} className="space-y-4">
          {mode === 'qty' ? (
            <div>
              <label className="mb-1.5 block text-sm font-semibold text-slate-700">
                Số lượng ({product.base_unit})
              </label>
              <input
                type="number"
                step="any"
                min="0.01"
                autoFocus
                value={qtyInput}
                onChange={(e) => setQtyInput(e.target.value)}
                className="w-full rounded-xl border-2 border-slate-300 px-4 py-3 text-xl font-bold text-slate-900 focus:border-emerald-600 focus:outline-none"
              />
              <div className="mt-2.5 flex flex-wrap gap-2">
                {(product.allow_decimal ? [0.5, 1, 1.5, 2, 3, 5] : [1, 2, 3, 5, 10]).map(
                  (preset) => (
                    <button
                      key={preset}
                      type="button"
                      onClick={() => setQtyInput(String(preset))}
                      className="rounded-lg border border-slate-300 bg-slate-50 px-3 py-1.5 text-sm font-bold text-slate-700 hover:bg-emerald-50 hover:border-emerald-400"
                    >
                      {preset} {product.base_unit}
                    </button>
                  )
                )}
              </div>
            </div>
          ) : (
            <div>
              <label className="mb-1.5 block text-sm font-semibold text-slate-700">
                Số tiền khách muốn mua (₫)
              </label>
              <input
                type="number"
                step="1000"
                min="1000"
                autoFocus
                value={amountInput}
                onChange={(e) => setAmountInput(e.target.value)}
                className="w-full rounded-xl border-2 border-slate-300 px-4 py-3 text-xl font-bold text-slate-900 focus:border-emerald-600 focus:outline-none"
              />
              <div className="mt-2.5 flex flex-wrap gap-2">
                {[5000, 10000, 20000, 30000, 50000, 100000].map((amt) => (
                  <button
                    key={amt}
                    type="button"
                    onClick={() => setAmountInput(String(amt))}
                    className="rounded-lg border border-slate-300 bg-slate-50 px-3 py-1.5 text-sm font-bold text-slate-700 hover:bg-emerald-50 hover:border-emerald-400"
                  >
                    {formatVND(amt)}
                  </button>
                ))}
              </div>
            </div>
          )}

          <div className="flex items-center justify-between rounded-xl bg-emerald-50 px-4 py-3 border border-emerald-200">
            <div>
              <div className="text-xs font-medium text-emerald-800">Quy đổi vào giỏ:</div>
              <div className="text-base font-bold text-emerald-900">
                {formatQty(finalQty)} {product.base_unit}
              </div>
            </div>
            <div className="text-right">
              <div className="text-xs font-medium text-emerald-800">Thành tiền:</div>
              <div className="text-xl font-extrabold text-emerald-700">
                {formatVND(finalTotal)}
              </div>
            </div>
          </div>

          <div className="flex gap-2">
            <button
              type="button"
              onClick={onClose}
              className="rounded-xl border border-slate-300 px-4 py-3 text-sm font-bold text-slate-700 hover:bg-slate-100"
            >
              Hủy
            </button>
            <button
              type="submit"
              disabled={finalQty <= 0}
              className="flex-1 rounded-xl bg-blue-600 px-4 py-3 text-base font-extrabold text-white shadow-xs hover:bg-blue-700 disabled:opacity-50"
            >
              Thêm vào giỏ hàng
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
