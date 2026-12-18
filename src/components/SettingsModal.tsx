import QRCode from 'qrcode';
import { useEffect, useState } from 'react';
import { Loader2, RotateCcw, Save, Server, Sparkles, X } from 'lucide-react';
import type { StoreSettings, UiScale } from '../../shared/types.ts';
import { VIETNAM_BANKS, buildVietQRPayload } from '../../shared/vietqr.ts';
import { api } from '../api.ts';

interface SettingsModalProps {
  settings: StoreSettings;
  uiScale: UiScale;
  onChangeUiScale: (next: UiScale) => void;
  serverUrl: string;
  onOpenServerSwitch: () => void;
  onSave: (next: Partial<StoreSettings>) => Promise<void>;
  onResetDemo: () => Promise<void>;
  onClose: () => void;
}

export function SettingsModal({
  settings,
  uiScale,
  onChangeUiScale,
  serverUrl,
  onOpenServerSwitch,
  onSave,
  onResetDemo,
  onClose,
}: SettingsModalProps) {
  const [form, setForm] = useState<StoreSettings>(settings);
  const [localUiScale, setLocalUiScale] = useState<UiScale>(uiScale);
  const [saving, setSaving] = useState(false);
  const [resetting, setResetting] = useState(false);
  const [qrPreview, setQrPreview] = useState('');
  const [testingAi, setTestingAi] = useState(false);
  const [aiFeedback, setAiFeedback] = useState<{ ok: boolean; message: string } | null>(null);

  useEffect(() => {
    const payload = buildVietQRPayload({
      bankBin: form.bank_bin,
      accountNumber: form.bank_account_no,
      amount: 50000,
      description: 'TEST QR',
    });
    QRCode.toDataURL(payload, { width: 160, margin: 1 })
      .then(setQrPreview)
      .catch(() => setQrPreview(''));
  }, [form.bank_bin, form.bank_account_no]);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    try {
      onChangeUiScale(localUiScale);
      await onSave(form);
      onClose();
    } finally {
      setSaving(false);
    }
  };

  const handleReset = async () => {
    if (
      !window.confirm(
        'Khôi phục dữ liệu mẫu sẽ đặt lại toàn bộ dữ liệu trên máy chủ SQLite (pos.db). Bạn chắc chắn muốn tiếp tục?'
      )
    ) {
      return;
    }
    setResetting(true);
    try {
      await onResetDemo();
      onClose();
    } finally {
      setResetting(false);
    }
  };

  const handleTestAiLookup = async () => {
    setTestingAi(true);
    setAiFeedback(null);
    try {
      const res = await api.testAiBarcodeLookup({
        barcode: '8934563138165',
        ai_provider: form.ai_provider,
        ai_api_key: form.ai_api_key,
        ai_model: form.ai_model,
        ai_base_url: form.ai_base_url,
      });
      if (res.ok && res.result.found) {
        const priceNote = res.result.suggested_price
          ? ` — giá gợi ý ${res.result.suggested_price.toLocaleString('vi-VN')} ₫`
          : '';
        setAiFeedback({
          ok: true,
          message: `Kết nối thành công! Mã 8934563138165 → "${res.result.name}" (${res.result.category}, ${res.result.base_unit})${priceNote}.`,
        });
      } else {
        setAiFeedback({
          ok: false,
          message: res.error || 'AI không trả về thông tin sản phẩm.',
        });
      }
    } catch (err) {
      setAiFeedback({
        ok: false,
        message: err instanceof Error ? err.message : 'Lỗi kết nối thử AI API.',
      });
    } finally {
      setTestingAi(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 backdrop-blur-[2px] p-4">
      <div className="flex max-h-[92vh] w-full max-w-2xl flex-col overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-2xl">
        <div className="flex items-center justify-between border-b border-slate-200 px-6 py-4">
          <div>
            <h2 className="text-xl font-bold text-slate-900">Cài đặt cửa hàng &amp; VietQR</h2>
            <p className="text-xs text-slate-500">
              Dữ liệu được lưu an toàn bằng SQLite (pos.db) trên máy chủ và đồng bộ trực tiếp tới mọi thiết bị.
            </p>
          </div>
          <button
            onClick={onClose}
            className="rounded-lg p-1.5 text-slate-400 hover:bg-slate-100 hover:text-slate-700"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        <form onSubmit={handleSubmit} className="flex-1 overflow-y-auto p-6 space-y-5">
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <div>
              <label className="mb-1 block text-sm font-semibold text-slate-700">
                Tên cửa hàng
              </label>
              <input
                type="text"
                required
                value={form.store_name}
                onChange={(e) => setForm({ ...form, store_name: e.target.value })}
                className="w-full rounded-xl border border-slate-300 px-3.5 py-2.5 text-sm font-medium focus:border-emerald-600 focus:outline-none"
              />
            </div>
            <div>
              <label className="mb-1 block text-sm font-semibold text-slate-700">
                Số điện thoại
              </label>
              <input
                type="text"
                value={form.store_phone}
                onChange={(e) => setForm({ ...form, store_phone: e.target.value })}
                className="w-full rounded-xl border border-slate-300 px-3.5 py-2.5 text-sm font-medium focus:border-emerald-600 focus:outline-none"
              />
            </div>
            <div className="sm:col-span-2">
              <label className="mb-1 block text-sm font-semibold text-slate-700">
                Địa chỉ (in trên hóa đơn K58)
              </label>
              <input
                type="text"
                value={form.store_address}
                onChange={(e) => setForm({ ...form, store_address: e.target.value })}
                className="w-full rounded-xl border border-slate-300 px-3.5 py-2.5 text-sm font-medium focus:border-emerald-600 focus:outline-none"
              />
            </div>
            <div className="sm:col-span-2">
              <label className="mb-1 block text-sm font-semibold text-slate-700">
                Lời cảm ơn cuối hóa đơn
              </label>
              <input
                type="text"
                value={form.receipt_footer}
                onChange={(e) => setForm({ ...form, receipt_footer: e.target.value })}
                className="w-full rounded-xl border border-slate-300 px-3.5 py-2.5 text-sm font-medium focus:border-emerald-600 focus:outline-none"
              />
            </div>
          </div>

          <div className="rounded-xl border border-slate-200 p-4 space-y-3">
            <div>
              <h3 className="text-sm font-bold uppercase tracking-wide text-slate-700">
                Cỡ hiển thị giao diện <span className="normal-case font-semibold text-slate-500">(chỉ áp dụng riêng trên thiết bị này)</span>
              </h3>
              <p className="text-xs text-slate-500">
                Chọn kích thước chữ, nút bấm và khoảng cách ô phù hợp (mục Lớn giúp dễ nhìn và dễ bấm hơn).
              </p>
            </div>
            <div className="grid grid-cols-3 gap-2">
              {(
                [
                  { value: 'small', title: 'Nhỏ', desc: 'Gọn, nhiều món hơn' },
                  { value: 'medium', title: 'Vừa', desc: 'Mặc định cân đối' },
                  { value: 'large', title: 'Lớn', desc: 'Chữ & nút to, dễ đọc' },
                ] as const
              ).map((opt) => (
                <button
                  key={opt.value}
                  type="button"
                  onClick={() => setLocalUiScale(opt.value)}
                  className={`rounded-xl border-2 px-3 py-2.5 text-left transition ${
                    localUiScale === opt.value
                      ? 'border-blue-600 bg-blue-50 text-blue-900'
                      : 'border-slate-200 bg-white text-slate-700 hover:bg-slate-50'
                  }`}
                >
                  <div className="text-sm font-extrabold">{opt.title}</div>
                  <div className="text-xs text-slate-500">{opt.desc}</div>
                </button>
              ))}
            </div>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-slate-200 bg-slate-50 p-4">
            <div className="flex items-center gap-3 min-w-0">
              <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-blue-50 text-blue-600">
                <Server className="h-4 w-4" />
              </div>
              <div className="min-w-0">
                <div className="text-sm font-bold text-slate-900">Kết nối máy chủ</div>
                <div className="truncate font-mono text-xs font-semibold text-slate-600">
                  {serverUrl || 'Chưa cấu hình'}
                </div>
              </div>
            </div>
            <button
              type="button"
              onClick={() => {
                onClose();
                onOpenServerSwitch();
              }}
              className="rounded-xl border border-slate-300 bg-white px-3.5 py-2 text-xs font-extrabold text-slate-700 hover:bg-slate-100 transition"
            >
              Đổi máy chủ / Đăng xuất
            </button>
          </div>

          <label className="flex cursor-pointer items-center gap-3 rounded-xl border border-slate-200 bg-slate-50 p-3.5">
            <input
              type="checkbox"
              checked={form.auto_print_k58}
              onChange={(e) => setForm({ ...form, auto_print_k58: e.target.checked })}
              className="h-5 w-5 rounded accent-emerald-600"
            />
            <div>
              <div className="text-sm font-bold text-slate-900">
                Tự động mở hộp thoại in K58 ngay sau khi thanh toán
              </div>
              <div className="text-xs text-slate-500">
                Bật tùy chọn này nếu máy tính nối trực tiếp với máy in nhiệt 58mm.
              </div>
            </div>
          </label>

          <div className="rounded-xl border border-slate-200 p-4">
            <h3 className="mb-3 text-sm font-bold uppercase tracking-wide text-slate-700">
              Cấu hình tài khoản VietQR (Chuyển khoản)
            </h3>
            <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
              <div className="sm:col-span-2 space-y-3">
                <div>
                  <label className="mb-1 block text-xs font-semibold text-slate-600">
                    Ngân hàng
                  </label>
                  <select
                    value={form.bank_bin}
                    onChange={(e) => setForm({ ...form, bank_bin: e.target.value })}
                    className="w-full rounded-xl border border-slate-300 px-3 py-2.5 text-sm font-medium focus:border-emerald-600 focus:outline-none"
                  >
                    <option value="">-- Chọn ngân hàng --</option>
                    {VIETNAM_BANKS.map((b) => (
                      <option key={b.bin} value={b.bin}>
                        {b.shortName} - {b.name}
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="mb-1 block text-xs font-semibold text-slate-600">
                    Số tài khoản
                  </label>
                  <input
                    type="text"
                    value={form.bank_account_no}
                    onChange={(e) => setForm({ ...form, bank_account_no: e.target.value })}
                    placeholder="VD: 0909888666"
                    className="w-full rounded-xl border border-slate-300 px-3 py-2.5 text-sm font-medium focus:border-emerald-600 focus:outline-none"
                  />
                </div>
                <div>
                  <label className="mb-1 block text-xs font-semibold text-slate-600">
                    Tên chủ tài khoản (Không dấu)
                  </label>
                  <input
                    type="text"
                    value={form.bank_account_name}
                    onChange={(e) =>
                      setForm({ ...form, bank_account_name: e.target.value.toUpperCase() })
                    }
                    placeholder="NGUYEN MINH ANH"
                    className="w-full rounded-xl border border-slate-300 px-3 py-2.5 text-sm font-medium focus:border-emerald-600 focus:outline-none"
                  />
                </div>
              </div>
              <div className="flex flex-col items-center justify-center rounded-xl border border-dashed border-slate-300 bg-slate-50 p-3">
                {qrPreview ? (
                  <img src={qrPreview} alt="VietQR Preview" className="h-32 w-32" />
                ) : null}
                <span className="mt-1 text-center text-[0.6875rem] font-medium text-slate-500">
                  Xem trước mã QR (50.000 ₫)
                </span>
              </div>
            </div>
          </div>

          <div className="rounded-xl border border-slate-200 p-4 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <h3 className="flex items-center gap-1.5 text-sm font-bold uppercase tracking-wide text-slate-700">
                  <Sparkles className="h-4 w-4 text-emerald-600" />
                  Cấu hình Tra cứu Mã vạch (AI API Key)
                </h3>
                <p className="text-xs text-slate-500">
                  Dùng AI API Key (khuyên dùng Google Gemini có tìm kiếm Google trực tiếp) để tự điền tên tiếng Việt, danh mục, đơn vị và giá tham khảo cho cả hàng tạp hóa nội địa (<code>893...</code>).
                </p>
              </div>
              <button
                type="button"
                onClick={handleTestAiLookup}
                disabled={testingAi || !form.ai_api_key.trim()}
                className="flex items-center gap-1.5 rounded-xl bg-emerald-600 px-3.5 py-2 text-xs font-bold text-white hover:bg-emerald-700 disabled:opacity-50"
              >
                {testingAi ? (
                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                ) : (
                  <Sparkles className="h-3.5 w-3.5" />
                )}
                {testingAi ? 'Đang thử...' : 'Thử tra mã bằng AI'}
              </button>
            </div>

            <div>
              <label className="mb-1 block text-xs font-semibold text-slate-600">
                Nguồn ưu tiên khi bấm &quot;Tra mã&quot;
              </label>
              <select
                value={form.search_provider}
                onChange={(e) =>
                  setForm({
                    ...form,
                    search_provider: e.target.value as StoreSettings['search_provider'],
                  })
                }
                className="w-full rounded-xl border border-slate-300 px-3 py-2 text-sm font-medium focus:border-emerald-600 focus:outline-none"
              >
                <option value="auto">Tự động (AI API Key nếu có → Search API → Open Facts)</option>
                <option value="ai">Chỉ ưu tiên AI API Key (Gemini / OpenAI)</option>
                <option value="serper">Ưu tiên Serper.dev (Google Search)</option>
                <option value="google_cse">Ưu tiên Google Custom Search API</option>
                <option value="openfacts">Chỉ dùng nguồn mở miễn phí (Open Facts / UPCitemdb)</option>
              </select>
            </div>

            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <div className="sm:col-span-2">
                <label className="mb-1 block text-xs font-semibold text-slate-600">
                  Nhà cung cấp AI
                </label>
                <select
                  value={form.ai_provider}
                  onChange={(e) =>
                    setForm({
                      ...form,
                      ai_provider: e.target.value as StoreSettings['ai_provider'],
                    })
                  }
                  className="w-full rounded-xl border border-slate-300 px-3 py-2 text-sm font-medium focus:border-emerald-600 focus:outline-none"
                >
                  <option value="gemini">Google Gemini (Khuyên dùng — hỗ trợ Google Search trực tiếp, key miễn phí tại aistudio.google.com)</option>
                  <option value="openai_compatible">OpenAI / OpenRouter / Perplexity (tương thích chuẩn OpenAI)</option>
                </select>
              </div>

              <div>
                <label className="mb-1 block text-xs font-semibold text-slate-600">
                  AI API Key
                </label>
                <input
                  type="password"
                  value={form.ai_api_key}
                  onChange={(e) => setForm({ ...form, ai_api_key: e.target.value })}
                  placeholder={form.ai_provider === 'gemini' ? 'AIza... (aistudio.google.com/apikey)' : 'sk-...'}
                  className="w-full rounded-xl border border-slate-300 px-3.5 py-2 text-sm font-mono focus:border-emerald-600 focus:outline-none"
                />
              </div>

              <div>
                <label className="mb-1 block text-xs font-semibold text-slate-600">
                  Model AI (để trống dùng mặc định)
                </label>
                <input
                  type="text"
                  value={form.ai_model}
                  onChange={(e) => setForm({ ...form, ai_model: e.target.value })}
                  placeholder={form.ai_provider === 'gemini' ? 'Mặc định: gemini-4-hydrogen' : 'Mặc định: gpt-4o-mini'}
                  className="w-full rounded-xl border border-slate-300 px-3.5 py-2 text-sm font-mono focus:border-emerald-600 focus:outline-none"
                />
              </div>

              {form.ai_provider === 'openai_compatible' && (
                <div className="sm:col-span-2 space-y-1.5">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <label className="block text-xs font-semibold text-slate-600">
                      API Base URL (OpenAI-compatible endpoint)
                    </label>
                    <div className="flex items-center gap-1.5 text-[0.6875rem] font-bold">
                      <button
                        type="button"
                        onClick={() =>
                          setForm({ ...form, ai_base_url: 'https://api.openai.com/v1', ai_model: form.ai_model || 'gpt-4o-mini' })
                        }
                        className="rounded-md border border-slate-300 bg-slate-50 px-2 py-0.5 text-slate-700 hover:bg-slate-100"
                      >
                        OpenAI
                      </button>
                      <button
                        type="button"
                        onClick={() =>
                          setForm({ ...form, ai_base_url: 'https://openrouter.ai/api/v1', ai_model: form.ai_model || 'perplexity/sonar' })
                        }
                        className="rounded-md border border-slate-300 bg-slate-50 px-2 py-0.5 text-slate-700 hover:bg-slate-100"
                      >
                        OpenRouter
                      </button>
                      <button
                        type="button"
                        onClick={() =>
                          setForm({ ...form, ai_base_url: 'https://api.perplexity.ai', ai_model: form.ai_model || 'sonar' })
                        }
                        className="rounded-md border border-slate-300 bg-slate-50 px-2 py-0.5 text-slate-700 hover:bg-slate-100"
                      >
                        Perplexity
                      </button>
                    </div>
                  </div>
                  <input
                    type="text"
                    value={form.ai_base_url}
                    onChange={(e) => setForm({ ...form, ai_base_url: e.target.value })}
                    placeholder="https://api.openai.com/v1"
                    className="w-full rounded-xl border border-slate-300 px-3.5 py-2 text-sm font-mono focus:border-emerald-600 focus:outline-none"
                  />
                </div>
              )}
            </div>

            {aiFeedback && (
              <div
                className={`rounded-xl px-3.5 py-2 text-xs font-semibold ${
                  aiFeedback.ok
                    ? 'border border-emerald-200 bg-emerald-50 text-emerald-800'
                    : 'border border-rose-200 bg-rose-50 text-rose-700'
                }`}
              >
                {aiFeedback.message}
              </div>
            )}

            <details className="rounded-xl border border-slate-200 bg-slate-50/70 p-3">
              <summary className="cursor-pointer text-xs font-bold text-slate-700">
                Tùy chọn khác: Serper.dev / Google Custom Search API Key
              </summary>
              <div className="mt-3 grid grid-cols-1 gap-3 sm:grid-cols-2">
                <div className="sm:col-span-2">
                  <label className="mb-1 block text-xs font-semibold text-slate-600">
                    Serper.dev API Key
                  </label>
                  <input
                    type="password"
                    value={form.serper_api_key}
                    onChange={(e) => setForm({ ...form, serper_api_key: e.target.value })}
                    placeholder="Dán API Key từ serper.dev..."
                    className="w-full rounded-xl border border-slate-300 bg-white px-3.5 py-2 text-sm font-mono focus:border-emerald-600 focus:outline-none"
                  />
                </div>
                <div>
                  <label className="mb-1 block text-xs font-semibold text-slate-600">
                    Google Custom Search API Key
                  </label>
                  <input
                    type="password"
                    value={form.google_cse_api_key}
                    onChange={(e) => setForm({ ...form, google_cse_api_key: e.target.value })}
                    placeholder="AIza..."
                    className="w-full rounded-xl border border-slate-300 bg-white px-3.5 py-2 text-sm font-mono focus:border-emerald-600 focus:outline-none"
                  />
                </div>
                <div>
                  <label className="mb-1 block text-xs font-semibold text-slate-600">
                    Google Search Engine ID (cx)
                  </label>
                  <input
                    type="text"
                    value={form.google_cse_cx}
                    onChange={(e) => setForm({ ...form, google_cse_cx: e.target.value })}
                    placeholder="VD: 0123456789abcdef..."
                    className="w-full rounded-xl border border-slate-300 bg-white px-3.5 py-2 text-sm font-mono focus:border-emerald-600 focus:outline-none"
                  />
                </div>
              </div>
            </details>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-3 border-t border-slate-200 pt-4">
            <button
              type="button"
              onClick={handleReset}
              disabled={resetting}
              className="flex items-center gap-2 rounded-xl border border-rose-200 bg-rose-50 px-4 py-2.5 text-sm font-bold text-rose-700 hover:bg-rose-100 disabled:opacity-50"
            >
              <RotateCcw className="h-4 w-4" />
              {resetting ? 'Đang khôi phục...' : 'Khôi phục dữ liệu mẫu'}
            </button>

            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={onClose}
                className="rounded-xl border border-slate-300 px-4 py-2.5 text-sm font-bold text-slate-700 hover:bg-slate-100"
              >
                Hủy
              </button>
              <button
                type="submit"
                disabled={saving}
                className="flex items-center gap-2 rounded-xl bg-blue-600 px-5 py-2.5 text-sm font-extrabold text-white shadow-xs hover:bg-blue-700 disabled:opacity-50"
              >
                <Save className="h-4 w-4" />
                {saving ? 'Đang lưu...' : 'Lưu cài đặt'}
              </button>
            </div>
          </div>
        </form>
      </div>
    </div>
  );
}
