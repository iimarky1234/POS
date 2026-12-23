import { useState } from 'react';
import {
  AlertCircle,
  CheckCircle2,
  Eye,
  EyeOff,
  KeyRound,
  Loader2,
  Server,
  Wifi,
  X,
} from 'lucide-react';
import { api } from '../api.ts';
import {
  getDefaultServerUrl,
  getSavedServers,
  getTokenForServer,
  isStandaloneClientApp,
  normalizeServerUrl,
  removeSavedServer,
  saveConnection,
  type SavedServer,
} from '../lib/connection.ts';

interface ServerConnectScreenProps {
  mode: 'screen' | 'modal';
  initialUrl: string;
  initialMessage?: string;
  onConnected: (serverUrl: string, token: string) => Promise<void> | void;
  onClose?: () => void;
}

export function ServerConnectScreen({
  mode,
  initialUrl,
  initialMessage,
  onConnected,
  onClose,
}: ServerConnectScreenProps) {
  const defaultUrl = getDefaultServerUrl();
  const resolvedInitialUrl = normalizeServerUrl(initialUrl) || defaultUrl;
  const canCollapseUrl =
    mode === 'screen' &&
    !isStandaloneClientApp() &&
    Boolean(defaultUrl) &&
    resolvedInitialUrl === defaultUrl;

  const [url, setUrl] = useState(resolvedInitialUrl);
  const [editingUrl, setEditingUrl] = useState(!canCollapseUrl);
  const [token, setToken] = useState(() =>
    resolvedInitialUrl ? getTokenForServer(resolvedInitialUrl) : ''
  );
  const [showToken, setShowToken] = useState(false);
  const [savedServers, setSavedServers] = useState<SavedServer[]>(() => getSavedServers());

  const [checkingHealth, setCheckingHealth] = useState(false);
  const [healthStatus, setHealthStatus] = useState<{
    ok: boolean;
    message: string;
  } | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState(initialMessage || '');

  const handleSelectSaved = (server: SavedServer) => {
    setUrl(server.url);
    setEditingUrl(true);
    setToken(getTokenForServer(server.url));
    setHealthStatus(null);
    setError('');
  };

  const handleRemoveSaved = (e: React.MouseEvent, targetUrl: string) => {
    e.stopPropagation();
    setSavedServers(removeSavedServer(targetUrl));
  };

  const handleCheckHealth = async () => {
    const normUrl = normalizeServerUrl(url);
    if (!normUrl) {
      setHealthStatus({ ok: false, message: 'Vui lòng nhập địa chỉ máy chủ.' });
      return;
    }
    setCheckingHealth(true);
    setHealthStatus(null);
    setError('');
    try {
      const res = await api.checkHealth(normUrl);
      setUrl(normUrl);
      setHealthStatus({
        ok: true,
        message: `Đã kết nối • v${res.version}`,
      });
    } catch (err) {
      setHealthStatus({
        ok: false,
        message: err instanceof Error ? err.message : 'Không thể kết nối tới máy chủ.',
      });
    } finally {
      setCheckingHealth(false);
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const normUrl = normalizeServerUrl(url);
    const cleanToken = token.trim();

    if (!normUrl) {
      setError('Vui lòng nhập địa chỉ máy chủ POS.');
      return;
    }
    if (!cleanToken) {
      setError('Vui lòng nhập mã truy cập (POS_ACCESS_TOKEN).');
      return;
    }

    setSubmitting(true);
    setError('');
    try {
      await api.verifyToken(normUrl, cleanToken);
      saveConnection(normUrl, cleanToken);
      setSavedServers(getSavedServers());
      await onConnected(normUrl, cleanToken);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Đăng nhập thất bại.');
    } finally {
      setSubmitting(false);
    }
  };

  const card = (
    <div className="w-full max-w-lg overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-2xl">
      <div className="flex items-center justify-between border-b border-slate-200 bg-slate-900 px-6 py-4 text-white">
        <div className="flex items-center gap-3 min-w-0">
          <div className="flex h-10 w-10 shrink-0 items-center justify-center overflow-hidden rounded-xl bg-white shadow-sm">
            <img src="./icon.png" alt="Tạp Hóa POS" className="h-full w-full object-contain" />
          </div>
          <div className="min-w-0">
            <h2 className="truncate text-lg font-extrabold leading-tight">
              {mode === 'modal' ? 'Kết nối & Chuyển máy chủ POS' : 'Kết nối máy chủ Tạp Hóa POS'}
            </h2>
            <p className="truncate text-xs text-slate-300">
              {isStandaloneClientApp()
                ? 'Ứng dụng máy khách • Kết nối tới máy chủ POS qua mạng LAN'
                : 'Đăng nhập để đồng bộ bán hàng, kho và sổ nợ theo thời gian thực'}
            </p>
          </div>
        </div>
        {mode === 'modal' && onClose && (
          <button
            type="button"
            onClick={onClose}
            aria-label="Đóng"
            className="rounded-lg p-1.5 text-slate-300 hover:bg-slate-800 hover:text-white transition"
          >
            <X className="h-5 w-5" />
          </button>
        )}
      </div>

      <form onSubmit={handleSubmit} className="p-6 space-y-5">
        {/* Server URL Section */}
        <div className="space-y-2.5">
          {!editingUrl ? (
            <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-slate-200 bg-slate-50 px-4 py-3">
              <div className="flex items-center gap-2.5 min-w-0">
                <Server className="h-4 w-4 shrink-0 text-blue-600" />
                <div className="min-w-0">
                  <div className="text-[0.6875rem] font-bold uppercase tracking-wide text-slate-500">
                    Máy chủ hiện tại
                  </div>
                  <div className="truncate font-mono text-sm font-bold text-slate-900">{url}</div>
                </div>
              </div>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={handleCheckHealth}
                  disabled={checkingHealth}
                  className="flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs font-bold text-slate-700 hover:bg-slate-100 disabled:opacity-50"
                >
                  {checkingHealth ? (
                    <Loader2 className="h-3.5 w-3.5 animate-spin" />
                  ) : (
                    <Wifi className="h-3.5 w-3.5 text-blue-600" />
                  )}
                  Kiểm tra kết nối
                </button>
                <button
                  type="button"
                  onClick={() => setEditingUrl(true)}
                  className="rounded-lg px-2.5 py-1.5 text-xs font-bold text-blue-600 hover:bg-blue-50"
                >
                  Đổi địa chỉ máy chủ
                </button>
              </div>
            </div>
          ) : (
            <div>
              <div className="mb-1.5 flex items-center justify-between">
                <label className="text-sm font-bold text-slate-700">Địa chỉ máy chủ POS</label>
                {canCollapseUrl && (
                  <button
                    type="button"
                    onClick={() => {
                      setUrl(defaultUrl);
                      setEditingUrl(false);
                      setHealthStatus(null);
                    }}
                    className="text-xs font-bold text-blue-600 hover:underline"
                  >
                    Dùng máy chủ mặc định
                  </button>
                )}
              </div>
              <div className="flex gap-2">
                <div className="relative flex-1">
                  <Server className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
                  <input
                    type="text"
                    value={url}
                    onChange={(e) => {
                      setUrl(e.target.value);
                      setHealthStatus(null);
                      setError('');
                    }}
                    placeholder="http://192.168.1.100:3001"
                    className="w-full rounded-xl border border-slate-300 bg-white py-2.5 pl-10 pr-3.5 font-mono text-sm font-semibold text-slate-900 focus:border-blue-600 focus:outline-none focus:ring-2 focus:ring-blue-600/15"
                  />
                </div>
                <button
                  type="button"
                  onClick={handleCheckHealth}
                  disabled={checkingHealth || !url.trim()}
                  className="flex shrink-0 items-center gap-1.5 rounded-xl border border-slate-300 bg-slate-50 px-3.5 py-2.5 text-xs font-extrabold text-slate-700 hover:bg-slate-100 disabled:opacity-50 transition"
                >
                  {checkingHealth ? (
                    <Loader2 className="h-4 w-4 animate-spin text-blue-600" />
                  ) : (
                    <Wifi className="h-4 w-4 text-blue-600" />
                  )}
                  Kiểm tra kết nối
                </button>
              </div>
            </div>
          )}

          {healthStatus && (
            <div
              className={`flex items-center gap-2 rounded-xl px-3.5 py-2 text-xs font-bold ${
                healthStatus.ok
                  ? 'border border-emerald-200 bg-emerald-50 text-emerald-800'
                  : 'border border-rose-200 bg-rose-50 text-rose-700'
              }`}
            >
              {healthStatus.ok ? (
                <CheckCircle2 className="h-4 w-4 shrink-0 text-emerald-600" />
              ) : (
                <AlertCircle className="h-4 w-4 shrink-0 text-rose-600" />
              )}
              <span>{healthStatus.message}</span>
            </div>
          )}
        </div>

        {/* Saved Servers History */}
        {savedServers.length > 0 && (
          <div className="space-y-2">
            <div className="text-xs font-bold uppercase tracking-wide text-slate-500">
              Máy chủ đã kết nối gần đây
            </div>
            <div className="flex flex-wrap gap-2">
              {savedServers.map((s) => {
                const isSelected = normalizeServerUrl(url) === s.url;
                return (
                  <div
                    key={s.url}
                    onClick={() => handleSelectSaved(s)}
                    role="button"
                    tabIndex={0}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter' || e.key === ' ') {
                        e.preventDefault();
                        handleSelectSaved(s);
                      }
                    }}
                    className={`group flex cursor-pointer items-center gap-1.5 rounded-xl border px-3 py-1.5 text-xs font-bold transition ${
                      isSelected
                        ? 'border-blue-600 bg-blue-50 text-blue-800'
                        : 'border-slate-200 bg-slate-50 text-slate-700 hover:border-slate-300 hover:bg-white'
                    }`}
                  >
                    <span className="font-mono">{s.url}</span>
                    <button
                      type="button"
                      onClick={(e) => handleRemoveSaved(e, s.url)}
                      title="Xóa khỏi danh sách"
                      aria-label={`Xóa ${s.url}`}
                      className="rounded p-0.5 text-slate-400 hover:bg-rose-100 hover:text-rose-600"
                    >
                      <X className="h-3.5 w-3.5" />
                    </button>
                  </div>
                );
              })}
            </div>
          </div>
        )}

        {/* Store Passcode */}
        <div>
          <label className="mb-1.5 block text-sm font-bold text-slate-700">
            Mã truy cập cửa hàng
          </label>
          <div className="relative">
            <KeyRound className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
            <input
              type={showToken ? 'text' : 'password'}
              value={token}
              onChange={(e) => {
                setToken(e.target.value);
                setError('');
              }}
              placeholder="Nhập mã truy cập (POS_ACCESS_TOKEN)..."
              autoFocus
              className="w-full rounded-xl border border-slate-300 bg-white py-2.5 pl-10 pr-11 font-mono text-sm font-semibold text-slate-900 focus:border-blue-600 focus:outline-none focus:ring-2 focus:ring-blue-600/15"
            />
            <button
              type="button"
              onClick={() => setShowToken((prev) => !prev)}
              aria-label={showToken ? 'Ẩn mã truy cập' : 'Hiện mã truy cập'}
              className="absolute right-2.5 top-1/2 -translate-y-1/2 rounded-lg p-1.5 text-slate-400 hover:bg-slate-100 hover:text-slate-700"
            >
              {showToken ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
            </button>
          </div>
        </div>

        {error && (
          <div className="flex items-start gap-2 rounded-xl border border-rose-200 bg-rose-50 px-3.5 py-2.5 text-xs font-bold text-rose-700">
            <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-rose-600" />
            <span>{error}</span>
          </div>
        )}

        <div className="flex items-center justify-end gap-2 pt-1">
          {mode === 'modal' && onClose && (
            <button
              type="button"
              onClick={onClose}
              className="rounded-xl border border-slate-300 px-4 py-2.5 text-sm font-bold text-slate-700 hover:bg-slate-100 transition"
            >
              Hủy
            </button>
          )}
          <button
            type="submit"
            disabled={submitting}
            className="flex flex-1 items-center justify-center gap-2 rounded-xl bg-blue-600 px-5 py-3 text-sm font-extrabold text-white shadow-sm hover:bg-blue-700 disabled:opacity-60 transition"
          >
            {submitting && <Loader2 className="h-4 w-4 animate-spin" />}
            {submitting ? 'Đang xác thực...' : 'Kết nối & Đăng nhập'}
          </button>
        </div>
      </form>
    </div>
  );

  if (mode === 'modal') {
    return (
      <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 backdrop-blur-[2px] p-4 pt-[calc(1rem+env(safe-area-inset-top))]">
        {card}
      </div>
    );
  }

  return (
    <div className="flex min-h-screen items-center justify-center bg-[#f3f5f9] p-4 pt-[calc(1rem+env(safe-area-inset-top))]">
      {card}
    </div>
  );
}
