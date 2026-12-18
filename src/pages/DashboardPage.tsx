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
    <div className="space-y-5">
      {/* 4 Daily KPI Cards */}
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-4">
        <div className="pos-card rounded-2xl border-l-4 border-l-blue-600 p-5">
          <div className="flex items-center justify-between text-xs font-bold uppercase text-slate-500">
            <span>Doanh thu hôm nay</span>
            <div className="flex h-8 w-8 items-center justify-center rounded-lg bg-blue-50 text-blue-600">
              <Wallet className="h-4.5 w-4.5" />
            </div>
          </div>
          <div className="mt-2 text-3xl font-extrabold text-blue-700 tabular-nums">
            {formatVND(summary.today_revenue)}
          </div>
          <div className="mt-1 text-xs font-semibold text-slate-500">
            {summary.today_orders} đơn hàng đã bán hôm nay
          </div>
        </div>

        <div className="pos-card rounded-2xl border-l-4 border-l-emerald-600 p-5">
          <div className="flex items-center justify-between text-xs font-bold uppercase text-slate-500">
            <span>Lợi nhuận ước tính</span>
            <div className="flex h-8 w-8 items-center justify-center rounded-lg bg-emerald-50 text-emerald-600">
              <TrendingUp className="h-4.5 w-4.5" />
            </div>
          </div>
          <div className="mt-2 text-3xl font-extrabold text-emerald-700 tabular-nums">
            {formatVND(summary.today_profit)}
          </div>
          <div className="mt-1 text-xs font-semibold text-slate-500">
            Tính theo giá vốn lô FEFO
          </div>
        </div>

        <div
          onClick={onJumpDebt}
          className="pos-card cursor-pointer rounded-2xl border-l-4 border-l-rose-500 p-5 transition hover:border-rose-300"
        >
          <div className="flex items-center justify-between text-xs font-bold uppercase text-slate-500">
            <span>Tổng tiền khách đang nợ</span>
            <div className="flex h-8 w-8 items-center justify-center rounded-lg bg-rose-50 text-rose-600">
              <BookOpen className="h-4.5 w-4.5" />
            </div>
          </div>
          <div className="mt-2 text-3xl font-extrabold text-rose-700 tabular-nums">
            {formatVND(summary.total_debt)}
          </div>
          <div className="mt-1 text-xs font-semibold text-slate-500">
            {summary.debt_customers_count} khách đang có dư nợ → Xem sổ nợ
          </div>
        </div>

        <div className="pos-card rounded-2xl border-l-4 border-l-amber-500 p-5">
          <div className="flex items-center justify-between text-xs font-bold uppercase text-slate-500">
            <span>Cảnh báo kho hàng</span>
            <div className="flex h-8 w-8 items-center justify-center rounded-lg bg-amber-50 text-amber-600">
              <AlertTriangle className="h-4.5 w-4.5" />
            </div>
          </div>
          <div className="mt-2.5 flex flex-wrap gap-2">
            <button
              onClick={() => onJumpInventory('expiring')}
              className="rounded-xl bg-rose-100 px-3 py-1.5 text-xs font-extrabold text-rose-800 hover:bg-rose-200 transition"
            >
              {summary.expiring_soon_count} sắp hết hạn
            </button>
            <button
              onClick={() => onJumpInventory('low')}
              className="rounded-xl bg-amber-100 px-3 py-1.5 text-xs font-extrabold text-amber-900 hover:bg-amber-200 transition"
            >
              {summary.low_stock_count} sắp hết kho
            </button>
          </div>
        </div>
      </div>

      {/* Chart + Export */}
      <div className="grid grid-cols-1 gap-4 lg:grid-cols-12">
        <div className="pos-card rounded-2xl p-5 lg:col-span-8">
          <div className="mb-4 flex flex-wrap items-center justify-between gap-2">
            <h3 className="text-base font-extrabold text-slate-900">
              Biểu đồ Doanh thu &amp; Lợi nhuận ({days} ngày qua)
            </h3>
            <div className="flex items-center gap-1.5 rounded-xl border border-slate-200 bg-slate-100/80 p-0.5">
              <button
                onClick={() => setDays(7)}
                className={`rounded-lg px-3 py-1.5 text-xs font-bold transition ${
                  days === 7 ? 'bg-blue-600 text-white shadow-xs' : 'text-slate-700 hover:bg-white'
                }`}
              >
                7 ngày
              </button>
              <button
                onClick={() => setDays(30)}
                className={`rounded-lg px-3 py-1.5 text-xs font-bold transition ${
                  days === 30 ? 'bg-blue-600 text-white shadow-xs' : 'text-slate-700 hover:bg-white'
                }`}
              >
                30 ngày
              </button>
            </div>
          </div>

          <div className="h-72 w-full">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={summary.chart}>
                <CartesianGrid strokeDasharray="3 3" stroke="#e2e8f0" vertical={false} />
                <XAxis dataKey="label" tick={{ fontSize: 12 }} />
                <YAxis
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
        <div className="pos-card rounded-2xl p-5 lg:col-span-4">
          <h3 className="mb-3 text-base font-extrabold text-slate-900">
            Mặt hàng bán chạy nhất
          </h3>
          <div className="space-y-2.5">
            {summary.top_products.map((item, idx) => (
              <div
                key={item.product_id}
                className="flex items-center justify-between rounded-xl border border-slate-100 bg-slate-50/70 px-3 py-2.5"
              >
                <div className="flex items-center gap-2.5">
                  <span className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-blue-100 text-xs font-extrabold text-blue-800">
                    {idx + 1}
                  </span>
                  <div>
                    <div className="text-sm font-bold text-slate-900 line-clamp-1">
                      {item.product_name}
                    </div>
                    <div className="text-xs text-slate-500">
                      Đã bán: {formatQty(item.total_qty)} {item.base_unit}
                    </div>
                  </div>
                </div>
                <div className="text-right text-sm font-extrabold text-blue-700 tabular-nums">
                  {formatVND(item.total_revenue)}
                </div>
              </div>
            ))}
          </div>
        </div>
      </div>

      {/* Excel CSV Export Strip */}
      <div className="pos-card rounded-2xl p-5">
        <h3 className="mb-3 text-sm font-bold uppercase text-slate-600">
          Xuất dữ liệu ra file CSV (Mở trực tiếp bằng Microsoft Excel)
        </h3>
        <div className="flex flex-wrap gap-2.5">
          <button
            type="button"
            onClick={() => void handleExport('sales_report')}
            className="flex items-center gap-2 rounded-xl bg-blue-600 px-4 py-2.5 text-sm font-extrabold text-white shadow-xs hover:bg-blue-700 transition"
          >
            <Download className="h-4 w-4" />
            Báo cáo doanh thu 30 ngày
          </button>
          <button
            type="button"
            onClick={() => void handleExport('products')}
            className="flex items-center gap-2 rounded-xl border border-slate-300 bg-white px-4 py-2.5 text-sm font-bold text-slate-800 hover:bg-slate-100"
          >
            <Download className="h-4 w-4" />
            Danh sách Kho hàng
          </button>
          <button
            type="button"
            onClick={() => void handleExport('orders')}
            className="flex items-center gap-2 rounded-xl border border-slate-300 bg-white px-4 py-2.5 text-sm font-bold text-slate-800 hover:bg-slate-100"
          >
            <Download className="h-4 w-4" />
            Lịch sử Đơn hàng
          </button>
          <button
            type="button"
            onClick={() => void handleExport('customers')}
            className="flex items-center gap-2 rounded-xl border border-slate-300 bg-white px-4 py-2.5 text-sm font-bold text-slate-800 hover:bg-slate-100"
          >
            <Download className="h-4 w-4" />
            Sổ nợ Khách hàng
          </button>
        </div>
      </div>
    </div>
  );
}
