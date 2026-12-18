import { useMemo, useState } from 'react';
import { CheckCircle2, Download, FileSpreadsheet, Loader2, Upload, X } from 'lucide-react';
import type { CsvImportResult } from '../../shared/types.ts';
import { api } from '../api.ts';

interface ImportProductsModalProps {
  onImported: () => Promise<void>;
  onClose: () => void;
}

function parsePreviewRows(csvText: string): { headers: string[]; rows: string[][] } {
  const clean = csvText.replace(/^\uFEFF/, '');
  const lines = clean
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean);
  if (lines.length === 0) return { headers: [], rows: [] };

  const splitLine = (line: string) => {
    const out: string[] = [];
    let cur = '';
    let inQuotes = false;
    for (let i = 0; i < line.length; i++) {
      const ch = line[i];
      if (inQuotes) {
        if (ch === '"' && line[i + 1] === '"') {
          cur += '"';
          i++;
        } else if (ch === '"') {
          inQuotes = false;
        } else {
          cur += ch;
        }
      } else if (ch === '"') {
        inQuotes = true;
      } else if (ch === ',') {
        out.push(cur.trim());
        cur = '';
      } else {
        cur += ch;
      }
    }
    out.push(cur.trim());
    return out;
  };

  const headers = splitLine(lines[0]);
  const rows = lines.slice(1).map(splitLine);
  return { headers, rows };
}

export function ImportProductsModal({ onImported, onClose }: ImportProductsModalProps) {
  const [fileName, setFileName] = useState('');
  const [csvContent, setCsvContent] = useState('');
  const [mode, setMode] = useState<'upsert' | 'skip_existing'>('upsert');
  const [importing, setImporting] = useState(false);
  const [error, setError] = useState('');
  const [result, setResult] = useState<CsvImportResult | null>(null);

  const preview = useMemo(() => parsePreviewRows(csvContent), [csvContent]);

  const handleFileChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setError('');
    setResult(null);
    setFileName(file.name);
    try {
      const text = await file.text();
      setCsvContent(text);
    } catch {
      setError('Không thể đọc file đã chọn.');
    }
  };

  const handleImport = async () => {
    if (!csvContent.trim()) {
      setError('Vui lòng chọn file CSV trước.');
      return;
    }
    setImporting(true);
    setError('');
    try {
      const res = await api.importProductsCsv(csvContent, mode);
      setResult(res);
      await onImported();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Lỗi khi nhập CSV.');
    } finally {
      setImporting(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 backdrop-blur-[2px] p-4">
      <div className="flex max-h-[92vh] w-full max-w-2xl flex-col overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-2xl">
        <div className="flex items-center justify-between border-b border-slate-200 px-6 py-4">
          <div className="flex items-center gap-2.5">
            <div className="flex h-9 w-9 items-center justify-center rounded-xl bg-blue-50 text-blue-600">
              <FileSpreadsheet className="h-5 w-5" />
            </div>
            <div>
              <h2 className="text-lg font-bold text-slate-900">Nhập hàng loạt từ Excel / CSV</h2>
              <p className="text-xs text-slate-500">
                Hỗ trợ file CSV lưu từ Excel (UTF-8), tự nhận diện cột tiếng Việt hoặc tiếng Anh.
              </p>
            </div>
          </div>
          <button onClick={onClose} className="rounded-lg p-1.5 text-slate-400 hover:bg-slate-100">
            <X className="h-5 w-5" />
          </button>
        </div>

        <div className="flex-1 overflow-y-auto p-6 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-slate-200 bg-slate-50 p-4">
            <div className="text-xs text-slate-700">
              <div className="font-bold text-slate-900">Bước 1: Chuẩn bị file danh mục</div>
              <div>Tải file mẫu để điền tên hàng, mã vạch, giá vốn, giá bán, tồn kho.</div>
            </div>
            <button
              type="button"
              onClick={() => {
                void api.downloadExport('products_template').catch((err) => {
                  setError(err instanceof Error ? err.message : 'Không thể tải file mẫu CSV.');
                });
              }}
              className="flex items-center gap-1.5 rounded-xl border border-emerald-300 bg-white px-3.5 py-2 text-xs font-bold text-emerald-700 hover:bg-emerald-50"
            >
              <Download className="h-4 w-4" />
              Tải file mẫu CSV (Excel)
            </button>
          </div>

          <div>
            <label className="mb-1.5 block text-sm font-bold text-slate-700">
              Bước 2: Chọn file `.csv` cần nhập
            </label>
            <label className="flex cursor-pointer items-center justify-center gap-2 rounded-2xl border-2 border-dashed border-slate-300 bg-slate-50/70 px-4 py-6 text-sm font-bold text-slate-700 hover:border-emerald-500 hover:bg-emerald-50/40">
              <Upload className="h-5 w-5 text-emerald-600" />
              <span>{fileName ? `Đã chọn: ${fileName}` : 'Bấm để chọn file .csv từ máy tính'}</span>
              <input
                type="file"
                accept=".csv,.txt,text/csv"
                onChange={handleFileChange}
                className="hidden"
              />
            </label>
          </div>

          <div>
            <label className="mb-1.5 block text-xs font-bold text-slate-600">
              Khi trùng Mã vạch hoặc Mã SKU:
            </label>
            <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
              <label className="flex cursor-pointer items-center gap-2 rounded-xl border border-slate-200 p-3 text-xs font-semibold text-slate-800">
                <input
                  type="radio"
                  name="import_mode"
                  checked={mode === 'upsert'}
                  onChange={() => setMode('upsert')}
                  className="accent-emerald-600"
                />
                Cập nhật tên, giá vốn, giá bán mới
              </label>
              <label className="flex cursor-pointer items-center gap-2 rounded-xl border border-slate-200 p-3 text-xs font-semibold text-slate-800">
                <input
                  type="radio"
                  name="import_mode"
                  checked={mode === 'skip_existing'}
                  onChange={() => setMode('skip_existing')}
                  className="accent-emerald-600"
                />
                Bỏ qua sản phẩm đã tồn tại
              </label>
            </div>
          </div>

          {preview.rows.length > 0 && (
            <div className="rounded-xl border border-slate-200 overflow-hidden">
              <div className="bg-slate-50 px-3.5 py-2 text-xs font-bold text-slate-700">
                Xem trước: phát hiện {preview.rows.length} dòng dữ liệu (hiển thị tối đa 5 dòng đầu)
              </div>
              <div className="overflow-x-auto">
                <table className="w-full text-left text-xs">
                  <thead className="bg-slate-100 text-slate-600">
                    <tr>
                      {preview.headers.slice(0, 7).map((h, i) => (
                        <th key={i} className="whitespace-nowrap px-3 py-2 font-bold">
                          {h}
                        </th>
                      ))}
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {preview.rows.slice(0, 5).map((r, rIdx) => (
                      <tr key={rIdx}>
                        {preview.headers.slice(0, 7).map((_, cIdx) => (
                          <td key={cIdx} className="whitespace-nowrap px-3 py-1.5 text-slate-700">
                            {r[cIdx] || '-'}
                          </td>
                        ))}
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          )}

          {error && (
            <div className="rounded-xl border border-rose-200 bg-rose-50 px-4 py-2.5 text-xs font-bold text-rose-700">
              {error}
            </div>
          )}

          {result && (
            <div className="rounded-xl border border-emerald-200 bg-emerald-50 p-4 space-y-2">
              <div className="flex items-center gap-2 text-sm font-bold text-emerald-900">
                <CheckCircle2 className="h-5 w-5 text-emerald-600" />
                Hoàn tất nhập CSV!
              </div>
              <div className="flex flex-wrap gap-3 text-xs font-bold">
                <span className="rounded-lg bg-white px-2.5 py-1 text-emerald-700">
                  Thêm mới: {result.created}
                </span>
                <span className="rounded-lg bg-white px-2.5 py-1 text-blue-700">
                  Cập nhật: {result.updated}
                </span>
                <span className="rounded-lg bg-white px-2.5 py-1 text-slate-600">
                  Bỏ qua: {result.skipped}
                </span>
              </div>
              {result.errors.length > 0 && (
                <div className="text-xs text-rose-700">
                  Lỗi ({result.errors.length} dòng):{' '}
                  {result.errors
                    .slice(0, 5)
                    .map((e) => `Dòng ${e.row}: ${e.reason}`)
                    .join('; ')}
                </div>
              )}
            </div>
          )}
        </div>

        <div className="flex items-center justify-end gap-2 border-t border-slate-200 px-6 py-4">
          <button
            type="button"
            onClick={onClose}
            className="rounded-xl border border-slate-300 px-4 py-2.5 text-sm font-bold text-slate-700 hover:bg-slate-100"
          >
            Đóng
          </button>
          <button
            type="button"
            disabled={importing || !csvContent.trim()}
            onClick={handleImport}
            className="flex items-center gap-2 rounded-xl bg-blue-600 px-5 py-2.5 text-sm font-extrabold text-white shadow-xs hover:bg-blue-700 disabled:opacity-50"
          >
            {importing ? <Loader2 className="h-4 w-4 animate-spin" /> : <Upload className="h-4 w-4" />}
            {importing ? 'Đang nhập...' : 'Nhập vào kho'}
          </button>
        </div>
      </div>
    </div>
  );
}
