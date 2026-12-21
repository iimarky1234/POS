import { useEffect, useState } from 'react';
import {
  Bar,
  BarChart,
  CartesianGrid,
  Legend,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import {
  AlertTriangle,
  BookOpen,
  Download,
  TrendingUp,
  Wallet,
} from 'lucide-react';
import { formatQty, formatVND } from '../../shared/format.ts';
import type { DashboardSummary } from '../../shared/types.ts';
import { api } from '../api.ts';

interface DashboardPageProps {
  syncTick?: number;
  onJumpInventory: (filter: 'expiring' | 'low') => void;
  onJumpDebt: () => void;
  onToast?: (msg: string) => void;
}

export function DashboardPage({ syncTick = 0, onJumpInventory, onJumpDebt, onToast }: DashboardPageProps) {
  const [days, setDays] = useState<7 | 30>(7);
  const [summary, setSummary] = useState<DashboardSummary | null>(null);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    setLoading(true);
    api
      .getDashboard(days)
      .then(setSummary)
      .catch((err) => {
        onToast?.(err instanceof Error ? err.message : 'Không thể tải báo cáo.');
      })
      .finally(() => setLoading(false));
  }, [days, syncTick, onToast]);

  const handleExport = async (resource: string) => {
    try {
      await api.downloadExport(resource);
    } catch (err) {
      onToast?.(err instanceof Error ? err.message : 'Không thể xuất file CSV.');
    }
  };

  if (loading && !summary) {
    return (
      <div className="rounded-2xl border border-slate-200 bg-white p-12 text-center text-sm text-slate-500">
        Đang tải báo cáo...
      </div>
    );
  }

  if (!summary) return null;

  return (
    <div className="space-y-4 sm:space-y-5">
      {/* 4 Daily KPI Cards */}
      <div className="grid grid-cols-2 gap-2.5 sm:gap-4 lg:grid-cols-4">
        <div className="pos-card min-w-0 rounded-2xl border-l-4 border-l-blue-600 p-3 sm:p-5">
          <div className="flex items-start justify-between gap-1.5 text-[0.6875rem] font-bold uppercase leading-tight text-slate-500 sm:items-center sm:text-xs">
            <span className="min-w-0">Doanh thu hôm nay</span>
            <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-blue-50 text-blue-600 sm:h-10 sm:w-10">
              <Wallet className="h-4 w-4 sm:h-5 sm:w-5" />
            </div>
          </div>
          <div className="mt-1.5 text-lg font-extrabold tracking-tight text-blue-700 tabular-nums whitespace-nowrap sm:mt-2 sm:text-2xl sm:tracking-normal">
            {formatVND(summary.today_revenue)}
          </div>
          <div className="mt-1 text-[0.6875rem] font-semibold text-slate-500 sm:text-xs">
            {summary.today_orders} đơn đã bán hôm nay
          </div>
        </div>

        <div className="pos-card min-w-0 rounded-2xl border-l-4 border-l-emerald-600 p-3 sm:p-5">
          <div className="flex items-start justify-between gap-1.5 text-[0.6875rem] font-bold uppercase leading-tight text-slate-500 sm:items-center sm:text-xs">
            <span className="min-w-0">Lợi nhuận ước tính</span>
            <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-emerald-50 text-emerald-600 sm:h-10 sm:w-10">
              <TrendingUp className="h-4 w-4 sm:h-5 sm:w-5" />
            </div>
          </div>
          <div className="mt-1.5 text-lg font-extrabold tracking-tight text-emerald-700 tabular-nums whitespace-nowrap sm:mt-2 sm:text-2xl sm:tracking-normal">
            {formatVND(summary.today_profit)}
          </div>
          <div className="mt-1 text-[0.6875rem] font-semibold text-slate-500 sm:text-xs">
            Theo giá vốn lô FEFO
          </div>
        </div>

        <div
          onClick={onJumpDebt}
          className="pos-card min-w-0 cursor-pointer rounded-2xl border-l-4 border-l-rose-500 p-3 transition hover:border-rose-300 sm:p-5"
        >
          <div className="flex items-start justify-between gap-1.5 text-[0.6875rem] font-bold uppercase leading-tight text-slate-500 sm:items-center sm:text-xs">
            <span className="min-w-0">Khách đang nợ</span>
            <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-rose-50 text-rose-600 sm:h-10 sm:w-10">
              <BookOpen className="h-4 w-4 sm:h-5 sm:w-5" />
            </div>
          </div>
          <div className="mt-1.5 text-lg font-extrabold tracking-tight text-rose-700 tabular-nums whitespace-nowrap sm:mt-2 sm:text-2xl sm:tracking-normal">
            {formatVND(summary.total_debt)}
          </div>
          <div className="mt-1 text-[0.6875rem] font-semibold text-slate-500 sm:text-xs">
            {summary.debt_customers_count} khách có nợ → Sổ nợ
          </div>
        </div>

        <div className="pos-card min-w-0 rounded-2xl border-l-4 border-l-amber-500 p-3 sm:p-5">
          <div className="flex items-start justify-between gap-1.5 text-[0.6875rem] font-bold uppercase leading-tight text-slate-500 sm:items-center sm:text-xs">
            <span className="min-w-0">Cảnh báo kho hàng</span>
            <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-amber-50 text-amber-600 sm:h-10 sm:w-10">
              <AlertTriangle className="h-4 w-4 sm:h-5 sm:w-5" />
            </div>
          </div>
          <div className="mt-2 flex flex-wrap gap-1.5 sm:mt-2.5 sm:gap-2">
            <button
              onClick={() => onJumpInventory('expiring')}
              className="rounded-lg bg-rose-100 px-2 py-1 text-[0.6875rem] font-extrabold text-rose-800 transition hover:bg-rose-200 whitespace-nowrap sm:rounded-xl sm:px-3 sm:py-1.5 sm:text-xs"
            >
              {summary.expiring_soon_count} sắp hết hạn
            </button>
            <button
              onClick={() => onJumpInventory('low')}
              className="rounded-lg bg-amber-100 px-2 py-1 text-[0.6875rem] font-extrabold text-amber-900 transition hover:bg-amber-200 whitespace-nowrap sm:rounded-xl sm:px-3 sm:py-1.5 sm:text-xs"
            >
              {summary.low_stock_count} sắp hết kho
            </button>
          </div>
        </div>
      </div>

      {/* Chart + Export */}
      <div className="grid grid-cols-1 gap-4 lg:grid-cols-12">
        <div className="pos-card min-w-0 rounded-2xl p-3.5 sm:p-5 lg:col-span-8">
          <div className="mb-3 flex flex-wrap items-center justify-between gap-2 sm:mb-4">
            <h3 className="text-sm font-extrabold text-slate-900 sm:text-base">
              Biểu đồ Doanh thu &amp; Lợi nhuận ({days} ngày qua)
            </h3>
            <div className="flex items-center gap-1 rounded-xl border border-slate-200 bg-slate-100/80 p-0.5 sm:gap-1.5">
              <button
                onClick={() => setDays(7)}
                className={`rounded-lg px-2.5 py-1 text-xs font-bold transition whitespace-nowrap sm:px-3 sm:py-1.5 ${
                  days === 7 ? 'bg-blue-600 text-white shadow-xs' : 'text-slate-700 hover:bg-white'
                }`}
              >
                7 ngày
              </button>
              <button
                onClick={() => setDays(30)}
                className={`rounded-lg px-2.5 py-1 text-xs font-bold transition whitespace-nowrap sm:px-3 sm:py-1.5 ${
                  days === 30 ? 'bg-blue-600 text-white shadow-xs' : 'text-slate-700 hover:bg-white'
                }`}
              >
                30 ngày
              </button>
            </div>
          </div>

          <div className="h-60 w-full min-w-0 sm:h-72">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={summary.chart}>
                <CartesianGrid strokeDasharray="3 3" stroke="#e2e8f0" vertical={false} />
                <XAxis dataKey="label" tick={{ fontSize: 12 }} />
                <YAxis
                  width={42}
                  tick={{ fontSize: 11 }}
                  tickFormatter={(v) => `${Math.round(Number(v) / 1000)}k`}
                />
                <Tooltip
                  formatter={(value: number) => formatVND(value)}
                  labelFormatter={(label) => `Ngày ${label}`}
                />
                <Legend />
                <Bar dataKey="revenue" name="Doanh thu" fill="#2563eb" radius={[6, 6, 0, 0]} />
                <Bar dataKey="profit" name="Lợi nhuận" fill="#059669" radius={[6, 6, 0, 0]} />
              </BarChart>
            </ResponsiveContainer>
          </div>
        </div>

        {/* Top Selling Products */}
        <div className="pos-card min-w-0 rounded-2xl p-3.5 sm:p-5 lg:col-span-4">
          <h3 className="mb-3 text-sm font-extrabold text-slate-900 sm:text-base">
            Mặt hàng bán chạy nhất
          </h3>
          <div className="space-y-2">
            {summary.top_products.map((item, idx) => (
              <div
                key={item.product_id}
                className="flex min-w-0 items-center justify-between gap-2 rounded-xl border border-slate-100 bg-slate-50/70 px-3 py-2.5"
              >
                <div className="flex min-w-0 flex-1 items-center gap-2.5">
                  <span className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-blue-100 text-xs font-extrabold text-blue-800">
                    {idx + 1}
                  </span>
                  <div className="min-w-0 flex-1">
                    <div className="text-sm font-bold text-slate-900 line-clamp-1">
                      {item.product_name}
                    </div>
                    <div className="text-xs text-slate-500 whitespace-nowrap">
                      Đã bán: {formatQty(item.total_qty)} {item.base_unit}
                    </div>
                  </div>
                </div>
                <div className="shrink-0 whitespace-nowrap text-right text-sm font-extrabold text-blue-700 tabular-nums">
                  {formatVND(item.total_revenue)}
                </div>
              </div>
            ))}
          </div>
        </div>
      </div>

      {/* Excel CSV Export Strip */}
      <div className="pos-card min-w-0 rounded-2xl p-3.5 sm:p-5">
        <h3 className="mb-3 text-xs font-bold uppercase text-slate-600 sm:text-sm">
          Xuất dữ liệu ra file CSV (Mở trực tiếp bằng Microsoft Excel)
        </h3>
        <div className="grid grid-cols-2 gap-2 sm:flex sm:flex-wrap sm:gap-2.5">
          <button
            type="button"
            onClick={() => void handleExport('sales_report')}
            className="flex items-center justify-center gap-1.5 rounded-xl bg-blue-600 px-3 py-2 text-xs font-extrabold text-white shadow-xs transition hover:bg-blue-700 sm:gap-2 sm:px-4 sm:py-2.5 sm:text-sm"
          >
            <Download className="h-3.5 w-3.5 shrink-0 sm:h-4 sm:w-4" />
            <span className="truncate">Doanh thu 30 ngày</span>
          </button>
          <button
            type="button"
            onClick={() => void handleExport('products')}
            className="flex items-center justify-center gap-1.5 rounded-xl border border-slate-300 bg-white px-3 py-2 text-xs font-bold text-slate-800 hover:bg-slate-100 sm:gap-2 sm:px-4 sm:py-2.5 sm:text-sm"
          >
            <Download className="h-3.5 w-3.5 shrink-0 sm:h-4 sm:w-4" />
            <span className="truncate">Kho hàng</span>
          </button>
          <button
            type="button"
            onClick={() => void handleExport('orders')}
            className="flex items-center justify-center gap-1.5 rounded-xl border border-slate-300 bg-white px-3 py-2 text-xs font-bold text-slate-800 hover:bg-slate-100 sm:gap-2 sm:px-4 sm:py-2.5 sm:text-sm"
          >
            <Download className="h-3.5 w-3.5 shrink-0 sm:h-4 sm:w-4" />
            <span className="truncate">Đơn hàng</span>
          </button>
          <button
            type="button"
            onClick={() => void handleExport('customers')}
            className="flex items-center justify-center gap-1.5 rounded-xl border border-slate-300 bg-white px-3 py-2 text-xs font-bold text-slate-800 hover:bg-slate-100 sm:gap-2 sm:px-4 sm:py-2.5 sm:text-sm"
          >
            <Download className="h-3.5 w-3.5 shrink-0 sm:h-4 sm:w-4" />
            <span className="truncate">Sổ nợ</span>
          </button>
        </div>
      </div>
    </div>
  );
}
