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
  onJumpInventory: (filter: 'expiring' | 'low') => void;
  onJumpDebt: () => void;
}

export function DashboardPage({ onJumpInventory, onJumpDebt }: DashboardPageProps) {
  const [days, setDays] = useState<7 | 30>(7);
  const [summary, setSummary] = useState<DashboardSummary | null>(null);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    setLoading(true);
    api
      .getDashboard(days)
      .then(setSummary)
      .finally(() => setLoading(false));
  }, [days]);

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
        <div className="rounded-2xl border border-emerald-200 bg-white p-5 shadow-sm">
          <div className="flex items-center justify-between text-xs font-bold uppercase text-slate-500">
            <span>Doanh thu hôm nay</span>
            <Wallet className="h-5 w-5 text-emerald-600" />
          </div>
          <div className="mt-2 text-3xl font-extrabold text-emerald-700 tabular-nums">
            {formatVND(summary.today_revenue)}
          </div>
          <div className="mt-1 text-xs font-semibold text-slate-500">
            {summary.today_orders} đơn hàng đã bán hôm nay
          </div>
        </div>

        <div className="rounded-2xl border border-blue-200 bg-white p-5 shadow-sm">
          <div className="flex items-center justify-between text-xs font-bold uppercase text-slate-500">
            <span>Lợi nhuận ước tính</span>
            <TrendingUp className="h-5 w-5 text-blue-600" />
          </div>
          <div className="mt-2 text-3xl font-extrabold text-blue-700 tabular-nums">
            {formatVND(summary.today_profit)}
          </div>
          <div className="mt-1 text-xs font-semibold text-slate-500">
            Tính theo giá vốn lô FEFO
          </div>
        </div>

        <div
          onClick={onJumpDebt}
          className="cursor-pointer rounded-2xl border border-rose-200 bg-white p-5 shadow-sm transition hover:border-rose-400"
        >
          <div className="flex items-center justify-between text-xs font-bold uppercase text-slate-500">
            <span>Tổng tiền khách đang nợ</span>
            <BookOpen className="h-5 w-5 text-rose-600" />
          </div>
          <div className="mt-2 text-3xl font-extrabold text-rose-700 tabular-nums">
            {formatVND(summary.total_debt)}
          </div>
          <div className="mt-1 text-xs font-semibold text-slate-500">
            {summary.debt_customers_count} khách đang có dư nợ → Xem sổ nợ
          </div>
        </div>

        <div className="rounded-2xl border border-amber-200 bg-white p-5 shadow-sm">
          <div className="flex items-center justify-between text-xs font-bold uppercase text-slate-500">
            <span>Cảnh báo kho hàng</span>
            <AlertTriangle className="h-5 w-5 text-amber-600" />
          </div>
          <div className="mt-2.5 flex flex-wrap gap-2">
            <button
              onClick={() => onJumpInventory('expiring')}
              className="rounded-xl bg-rose-100 px-3 py-1.5 text-sm font-extrabold text-rose-800 hover:bg-rose-200"
            >
              {summary.expiring_soon_count} sắp hết hạn
            </button>
            <button
              onClick={() => onJumpInventory('low')}
              className="rounded-xl bg-amber-100 px-3 py-1.5 text-sm font-extrabold text-amber-900 hover:bg-amber-200"
            >
              {summary.low_stock_count} sắp hết kho
            </button>
          </div>
        </div>
      </div>

      {/* Chart + Export */}
      <div className="grid grid-cols-1 gap-4 lg:grid-cols-12">
        <div className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm lg:col-span-8">
          <div className="mb-4 flex flex-wrap items-center justify-between gap-2">
            <h3 className="text-base font-extrabold text-slate-900">
              Biểu đồ Doanh thu &amp; Lợi nhuận ({days} ngày qua)
            </h3>
            <div className="flex items-center gap-2">
              <button
                onClick={() => setDays(7)}
                className={`rounded-xl px-3 py-1.5 text-xs font-bold ${
                  days === 7 ? 'bg-slate-900 text-white' : 'bg-slate-100 text-slate-700'
                }`}
              >
                7 ngày
              </button>
              <button
                onClick={() => setDays(30)}
                className={`rounded-xl px-3 py-1.5 text-xs font-bold ${
                  days === 30 ? 'bg-slate-900 text-white' : 'bg-slate-100 text-slate-700'
                }`}
              >
                30 ngày
              </button>
            </div>
          </div>

          <div className="h-72 w-full">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={summary.chart}>
                <CartesianGrid strokeDasharray="3 3" stroke="#e2e8f0" />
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
                <Bar dataKey="revenue" name="Doanh thu" fill="#059669" radius={[6, 6, 0, 0]} />
                <Bar dataKey="profit" name="Lợi nhuận" fill="#2563eb" radius={[6, 6, 0, 0]} />
              </BarChart>
            </ResponsiveContainer>
          </div>
        </div>

        {/* Top Selling Products */}
        <div className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm lg:col-span-4">
          <h3 className="mb-3 text-base font-extrabold text-slate-900">
            Mặt hàng bán chạy nhất
          </h3>
          <div className="space-y-2.5">
            {summary.top_products.map((item, idx) => (
              <div
                key={item.product_id}
                className="flex items-center justify-between rounded-xl bg-slate-50 px-3 py-2.5"
              >
                <div className="flex items-center gap-2.5">
                  <span className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-emerald-100 text-xs font-extrabold text-emerald-800">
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
                <div className="text-right text-sm font-extrabold text-emerald-700 tabular-nums">
                  {formatVND(item.total_revenue)}
                </div>
              </div>
            ))}
          </div>
        </div>
      </div>

      {/* Excel CSV Export Strip */}
      <div className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm">
        <h3 className="mb-3 text-sm font-bold uppercase text-slate-600">
          Xuất dữ liệu ra file CSV (Mở trực tiếp bằng Microsoft Excel)
        </h3>
        <div className="flex flex-wrap gap-2.5">
          <a
            href={api.exportUrl('sales_report')}
            className="flex items-center gap-2 rounded-xl bg-emerald-600 px-4 py-2.5 text-sm font-bold text-white hover:bg-emerald-700"
          >
            <Download className="h-4 w-4" />
            Báo cáo doanh thu 30 ngày
          </a>
          <a
            href={api.exportUrl('products')}
            className="flex items-center gap-2 rounded-xl border border-slate-300 bg-white px-4 py-2.5 text-sm font-bold text-slate-800 hover:bg-slate-100"
          >
            <Download className="h-4 w-4" />
            Danh sách Kho hàng
          </a>
          <a
            href={api.exportUrl('orders')}
            className="flex items-center gap-2 rounded-xl border border-slate-300 bg-white px-4 py-2.5 text-sm font-bold text-slate-800 hover:bg-slate-100"
          >
            <Download className="h-4 w-4" />
            Lịch sử Đơn hàng
          </a>
          <a
            href={api.exportUrl('customers')}
            className="flex items-center gap-2 rounded-xl border border-slate-300 bg-white px-4 py-2.5 text-sm font-bold text-slate-800 hover:bg-slate-100"
          >
            <Download className="h-4 w-4" />
            Sổ nợ Khách hàng
          </a>
        </div>
      </div>
    </div>
  );
}
