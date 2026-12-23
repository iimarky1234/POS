import { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertCircle,
  ArrowLeft,
  Barcode,
  CheckCircle2,
  ClipboardPaste,
  Columns3,
  Copy,
  Loader2,
  Plus,
  RotateCcw,
  Save,
  Trash2,
} from 'lucide-react';
import { getBarcodeAutoSubmitDelayMs, isValidRetailBarcode } from '../../shared/barcode.ts';
import {
  computeMarkupSellPrice,
  DEFAULT_PRODUCT_CATEGORIES,
  normalizeCategoryList,
  parseBulkPasteText,
} from '../../shared/bulkProducts.ts';
import type { ProductWithDetails, UpsertProductInput } from '../../shared/types.ts';
import { api, isNetworkError } from '../api.ts';
import { VndInput } from './VndInput.tsx';

const BULK_DRAFT_STORAGE_KEY = 'pos_bulk_add_draft_v1';

interface BulkDraftDefaults {
  category: string;
  base_unit: string;
  min_stock: number;
  margin_percent: number;
  auto_markup: boolean;
  auto_lookup: boolean;
}

interface BulkDraftRow {
  row_id: string;
  barcode: string;
  name: string;
  category: string;
  base_unit: string;
  cost_price: number;
  sell_price: number;
  sell_price_auto: boolean;
  current_stock: string;
  min_stock: string;
  nearest_expiry_date: string;
  is_quick_access: boolean;
  allow_decimal: boolean;
  looking_up?: boolean;
  lookup_note?: string;
  server_error?: string;
}

interface BulkAddProductsViewProps {
  existingProducts: ProductWithDetails[];
  categories: string[];
  defaultCategory?: string;
  onAddCategory: (name: string) => Promise<string>;
  onSaved: (createdCount: number) => Promise<void>;
  onQueueOfflineProducts?: (items: UpsertProductInput[]) => Promise<void>;
  onBack: () => void;
}

function makeRowId(): string {
  return `row_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 7)}`;
}

function createEmptyRow(defaults: BulkDraftDefaults, overrides: Partial<BulkDraftRow> = {}): BulkDraftRow {
  return {
    row_id: makeRowId(),
    barcode: '',
    name: '',
    category: defaults.category || DEFAULT_PRODUCT_CATEGORIES[0],
    base_unit: defaults.base_unit || 'Cái',
    cost_price: 0,
    sell_price: 0,
    sell_price_auto: true,
    current_stock: '0',
    min_stock: String(defaults.min_stock ?? 5),
    nearest_expiry_date: '',
    is_quick_access: false,
    allow_decimal: false,
    ...overrides,
  };
}

function defaultSettings(defaultCategory?: string): BulkDraftDefaults {
  return {
    category: defaultCategory || DEFAULT_PRODUCT_CATEGORIES[0],
    base_unit: 'Cái',
    min_stock: 5,
    margin_percent: 20,
    auto_markup: true,
    auto_lookup: true,
  };
}

function isRowBlank(row: BulkDraftRow): boolean {
  return (
    !row.barcode.trim() &&
    !row.name.trim() &&
    row.cost_price <= 0 &&
    row.sell_price <= 0 &&
    (Number(row.current_stock) || 0) <= 0 &&
    !row.nearest_expiry_date
  );
}

function loadInitialDraft(defaultCategory?: string): { defaults: BulkDraftDefaults; rows: BulkDraftRow[] } {
  const fallbackDefaults = defaultSettings(defaultCategory);
  try {
    const raw = localStorage.getItem(BULK_DRAFT_STORAGE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw) as {
        defaults?: Partial<BulkDraftDefaults>;
        rows?: BulkDraftRow[];
      };
      const defaults: BulkDraftDefaults = {
        ...fallbackDefaults,
        ...(parsed.defaults || {}),
      };
      const rows = Array.isArray(parsed.rows) && parsed.rows.length > 0
        ? parsed.rows.map((r) => ({ ...r, looking_up: false }))
        : [createEmptyRow(defaults), createEmptyRow(defaults), createEmptyRow(defaults)];
      return { defaults, rows };
    }
  } catch {
    // Ignore corrupt local draft
  }
  return {
    defaults: fallbackDefaults,
    rows: [
      createEmptyRow(fallbackDefaults),
      createEmptyRow(fallbackDefaults),
      createEmptyRow(fallbackDefaults),
    ],
  };
}

export function BulkAddProductsView({
  existingProducts,
  categories,
  defaultCategory,
  onAddCategory,
  onSaved,
  onQueueOfflineProducts,
  onBack,
}: BulkAddProductsViewProps) {
  const initial = useMemo(() => loadInitialDraft(defaultCategory), []);
  const [defaults, setDefaults] = useState<BulkDraftDefaults>(initial.defaults);
  const [rows, setRows] = useState<BulkDraftRow[]>(initial.rows);
  const [addingCategory, setAddingCategory] = useState(false);
  const [newCategoryName, setNewCategoryName] = useState('');
  const [savingCategory, setSavingCategory] = useState(false);
  const [categoryError, setCategoryError] = useState('');
  const [showExtended, setShowExtended] = useState(false);

  const effectiveDefaultCategory = categories.includes(defaults.category)
    ? defaults.category
    : categories[0] || DEFAULT_PRODUCT_CATEGORIES[0];

  const handleSaveDefaultCategory = async () => {
    setCategoryError('');
    setSavingCategory(true);
    try {
      const created = await onAddCategory(newCategoryName);
      setDefaults((d) => ({ ...d, category: created }));
      setNewCategoryName('');
      setAddingCategory(false);
    } catch (err) {
      setCategoryError(err instanceof Error ? err.message : 'Không thể thêm danh mục.');
    } finally {
      setSavingCategory(false);
    }
  };
  const [showPasteBox, setShowPasteBox] = useState(false);
  const [pasteText, setPasteText] = useState('');
  const [scanInput, setScanInput] = useState('');
  const [saving, setSaving] = useState(false);
  const [saveBanner, setSaveBanner] = useState<{ ok: boolean; text: string } | null>(null);

  const scannerRef = useRef<HTMLInputElement>(null);
  const autoScanTimerRef = useRef<number | null>(null);

  useEffect(() => {
    scannerRef.current?.focus();
  }, []);

  useEffect(() => {
    try {
      const cleanRows = rows.map(({ looking_up: _lu, ...rest }) => rest);
      localStorage.setItem(
        BULK_DRAFT_STORAGE_KEY,
        JSON.stringify({ defaults, rows: cleanRows })
      );
    } catch {
      // Ignore storage quota errors
    }
  }, [defaults, rows]);

  const existingBarcodes = useMemo(() => {
    const map = new Map<string, string>();
    for (const p of existingProducts) {
      if (p.barcode.trim()) map.set(p.barcode.trim(), p.name);
      for (const u of p.units) {
        if (u.barcode.trim()) map.set(u.barcode.trim(), p.name);
      }
    }
    return map;
  }, [existingProducts]);

  const tableBarcodeIndices = useMemo(() => {
    const map = new Map<string, number[]>();
    rows.forEach((r, idx) => {
      const clean = r.barcode.trim();
      if (!clean) return;
      const list = map.get(clean) || [];
      list.push(idx + 1);
      map.set(clean, list);
    });
    return map;
  }, [rows]);

  const rowEvaluations = useMemo(() => {
    return rows.map((row, idx) => {
      const blank = isRowBlank(row);
      const reasons: string[] = [];
      if (!blank) {
        const cleanBarcode = row.barcode.trim();
        if (cleanBarcode) {
          const existingOwner = existingBarcodes.get(cleanBarcode);
          if (existingOwner) {
            reasons.push(`Trùng mã trong kho: ${existingOwner}`);
          }
          const dupIndices = tableBarcodeIndices.get(cleanBarcode) || [];
          if (dupIndices.length > 1) {
            const others = dupIndices.filter((n) => n !== idx + 1).map((n) => `#${n}`);
            reasons.push(`Trùng mã dòng ${others.join(', ')}`);
          }
        }
        if (!row.name.trim()) reasons.push('Thiếu tên sản phẩm');
        if (!row.base_unit.trim()) reasons.push('Thiếu đơn vị');
        if (row.sell_price <= 0) reasons.push('Giá bán phải > 0');
        if (row.server_error) reasons.push(row.server_error);
      }
      return {
        blank,
        valid: !blank && reasons.length === 0,
        reasons,
      };
    });
  }, [rows, existingBarcodes, tableBarcodeIndices]);

  const validRowsCount = rowEvaluations.filter((e) => e.valid).length;
  const errorRowsCount = rowEvaluations.filter((e) => !e.blank && !e.valid).length;

  const updateRow = (rowId: string, updater: (r: BulkDraftRow) => BulkDraftRow) => {
    setRows((prev) => prev.map((r) => (r.row_id === rowId ? updater(r) : r)));
  };

  const runRowLookup = async (rowId: string, barcode: string) => {
    const clean = barcode.trim();
    if (!clean) return;
    if (existingBarcodes.has(clean)) return;

    updateRow(rowId, (r) => ({ ...r, looking_up: true, lookup_note: undefined }));
    try {
      const res = await api.lookupBarcode(clean);
      updateRow(rowId, (r) => {
        if (!res.found) {
          return { ...r, looking_up: false, lookup_note: 'Không thấy online — nhập tay' };
        }
        const suggestedSell =
          r.sell_price === 0 && res.suggested_price && res.suggested_price > 0
            ? res.suggested_price
            : r.sell_price;
        return {
          ...r,
          name: r.name.trim() ? r.name : res.name,
          category: res.category || r.category,
          base_unit: res.base_unit || r.base_unit,
          sell_price: suggestedSell,
          sell_price_auto: suggestedSell > 0 ? false : r.sell_price_auto,
          looking_up: false,
          lookup_note: 'Đã tự điền từ mã vạch',
        };
      });
    } catch {
      updateRow(rowId, (r) => ({
        ...r,
        looking_up: false,
        lookup_note: 'Lỗi tra cứu online',
      }));
    }
  };

  const commitScannedBarcode = (raw: string) => {
    const clean = raw.trim();
    if (!clean) return;
    setScanInput('');
    setSaveBanner(null);

    const existingBlank = rows.find((r) => isRowBlank(r));
    let targetRowId: string;
    if (existingBlank) {
      targetRowId = existingBlank.row_id;
      updateRow(targetRowId, (r) => ({
        ...r,
        barcode: clean,
        server_error: undefined,
        lookup_note: undefined,
      }));
    } else {
      const newRow = createEmptyRow(defaults, { barcode: clean });
      targetRowId = newRow.row_id;
      setRows((prev) => [...prev, newRow]);
    }

    if (defaults.auto_lookup && !existingBarcodes.has(clean)) {
      void runRowLookup(targetRowId, clean);
    }

    scannerRef.current?.focus();
  };

  const commitScannedBarcodeRef = useRef(commitScannedBarcode);
  commitScannedBarcodeRef.current = commitScannedBarcode;

  useEffect(() => {
    if (autoScanTimerRef.current !== null) {
      window.clearTimeout(autoScanTimerRef.current);
      autoScanTimerRef.current = null;
    }

    const clean = scanInput.trim();
    if (!isValidRetailBarcode(clean)) return;

    autoScanTimerRef.current = window.setTimeout(() => {
      autoScanTimerRef.current = null;
      commitScannedBarcodeRef.current(clean);
    }, getBarcodeAutoSubmitDelayMs(clean));

    return () => {
      if (autoScanTimerRef.current !== null) {
        window.clearTimeout(autoScanTimerRef.current);
        autoScanTimerRef.current = null;
      }
    };
  }, [scanInput]);

  const handleScanSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (autoScanTimerRef.current !== null) {
      window.clearTimeout(autoScanTimerRef.current);
      autoScanTimerRef.current = null;
    }
    commitScannedBarcode(scanInput);
  };

  const handleAppendRows = (count: number) => {
    setRows((prev) => [
      ...prev,
      ...Array.from({ length: count }, () => createEmptyRow(defaults)),
    ]);
  };

  const handleApplyPaste = () => {
    const parsed = parseBulkPasteText(pasteText, {
      category: defaults.category,
      base_unit: defaults.base_unit,
      min_stock: defaults.min_stock,
      margin_percent: defaults.auto_markup ? defaults.margin_percent : undefined,
    });
    if (parsed.length === 0) return;

    const newRows = parsed.map((p) =>
      createEmptyRow(defaults, {
        barcode: p.barcode,
        name: p.name,
        category: p.category,
        base_unit: p.base_unit,
        cost_price: p.cost_price,
        sell_price: p.sell_price,
        sell_price_auto: p.sell_price <= 0,
        current_stock: String(p.current_stock),
        min_stock: String(p.min_stock),
        nearest_expiry_date: p.nearest_expiry_date,
      })
    );

    setRows((prev) => {
      const nonBlank = prev.filter((r) => !isRowBlank(r));
      return [...nonBlank, ...newRows];
    });
    setPasteText('');
    setShowPasteBox(false);
    setSaveBanner({
      ok: true,
      text: `Đã thêm ${newRows.length} dòng từ dữ liệu dán. Kiểm tra và bấm Lưu các dòng hợp lệ.`,
    });
  };

  const handleApplyMarkupMissing = () => {
    setRows((prev) =>
      prev.map((r) => {
        if (isRowBlank(r) || r.cost_price <= 0 || r.sell_price > 0) return r;
        const nextSell = computeMarkupSellPrice(r.cost_price, defaults.margin_percent);
        return nextSell > 0 ? { ...r, sell_price: nextSell, sell_price_auto: true } : r;
      })
    );
  };

  const handleClearDraft = () => {
    const hasData = rows.some((r) => !isRowBlank(r));
    if (hasData && !window.confirm('Xóa toàn bộ các dòng đang nhập nháp trong bảng?')) {
      return;
    }
    setSaveBanner(null);
    setRows([createEmptyRow(defaults), createEmptyRow(defaults), createEmptyRow(defaults)]);
    scannerRef.current?.focus();
  };

  const handleSaveValid = async () => {
    if (saving || validRowsCount === 0) return;
    const validEntries = rows
      .map((row, idx) => ({ row, evalInfo: rowEvaluations[idx] }))
      .filter((x) => x.evalInfo.valid);

    if (validEntries.length === 0) return;

    const payload: UpsertProductInput[] = validEntries.map(({ row }) => ({
      barcode: row.barcode.trim(),
      name: row.name.trim(),
      category: row.category.trim() || defaults.category,
      base_unit: row.base_unit.trim() || defaults.base_unit,
      cost_price: row.cost_price,
      sell_price: row.sell_price,
      current_stock: Number(row.current_stock) || 0,
      min_stock: Math.max(0, Number(row.min_stock) || 0),
      nearest_expiry_date: row.nearest_expiry_date,
      is_quick_access: row.is_quick_access,
      allow_decimal: row.allow_decimal,
      units: [],
    }));

    setSaving(true);
    setSaveBanner(null);

    const queueAndClearValidRows = async () => {
      await onQueueOfflineProducts!(payload);
      const queuedIds = new Set(validEntries.map((entry) => entry.row.row_id));
      setRows((prev) => {
        const remaining = prev.filter((r) => !queuedIds.has(r.row_id) && !isRowBlank(r));
        return remaining.length > 0
          ? remaining
          : [createEmptyRow(defaults), createEmptyRow(defaults), createEmptyRow(defaults)];
      });
      setSaveBanner({
        ok: true,
        text: `Đang ngoại tuyến — đã đưa ${payload.length} sản phẩm vào hàng đợi tự đồng bộ khi có mạng.`,
      });
    };

    try {
      if (
        onQueueOfflineProducts &&
        typeof navigator !== 'undefined' &&
        navigator.onLine === false
      ) {
        await queueAndClearValidRows();
        return;
      }

      const res = await api.bulkCreateProducts(payload);
      const failedByValidIndex = new Map(res.errors.map((e) => [e.index, e.reason]));
      const succeededRowIds = new Set<string>();
      const failedRowReasons = new Map<string, string>();

      validEntries.forEach((entry, vIdx) => {
        const errReason = failedByValidIndex.get(vIdx);
        if (errReason) {
          failedRowReasons.set(entry.row.row_id, errReason);
        } else {
          succeededRowIds.add(entry.row.row_id);
        }
      });

      setRows((prev) => {
        const remaining = prev
          .filter((r) => !succeededRowIds.has(r.row_id) && !isRowBlank(r))
          .map((r) =>
            failedRowReasons.has(r.row_id)
              ? { ...r, server_error: failedRowReasons.get(r.row_id) }
              : r
          );
        return remaining.length > 0
          ? remaining
          : [createEmptyRow(defaults), createEmptyRow(defaults), createEmptyRow(defaults)];
      });

      if (res.created.length > 0) {
        await onSaved(res.created.length);
      }

      const keptCount = errorRowsCount + res.errors.length;
      setSaveBanner({
        ok: res.created.length > 0,
        text:
          keptCount > 0
            ? `Đã lưu ${res.created.length} sản phẩm mới! Còn lại ${keptCount} dòng cần kiểm tra hoặc sửa lỗi.`
            : `Đã lưu thành công tất cả ${res.created.length} sản phẩm mới vào kho!`,
      });
    } catch (err) {
      if (onQueueOfflineProducts && isNetworkError(err)) {
        await queueAndClearValidRows();
      } else {
        setSaveBanner({
          ok: false,
          text: err instanceof Error ? err.message : 'Lỗi khi lưu danh sách sản phẩm.',
        });
      }
    } finally {
      setSaving(false);
    }
  };

  const handleCloneRow = (idx: number, row: BulkDraftRow) => {
    const cloned = createEmptyRow(defaults, {
      name: row.name ? `${row.name}` : '',
      category: row.category,
      base_unit: row.base_unit,
      cost_price: row.cost_price,
      sell_price: row.sell_price,
      sell_price_auto: row.sell_price_auto,
      current_stock: row.current_stock,
      min_stock: row.min_stock,
      nearest_expiry_date: row.nearest_expiry_date,
      is_quick_access: row.is_quick_access,
      allow_decimal: row.allow_decimal,
    });
    setRows((prev) => {
      const next = [...prev];
      next.splice(idx + 1, 0, cloned);
      return next;
    });
  };

  const handleDeleteRow = (rowId: string) => {
    setRows((prev) => {
      const filtered = prev.filter((r) => r.row_id !== rowId);
      return filtered.length > 0 ? filtered : [createEmptyRow(defaults)];
    });
  };

  return (
    <div className="space-y-3 pb-24 md:space-y-4 md:pb-0">
      {/* Header Bar */}
      <div className="pos-card flex flex-col gap-2.5 rounded-2xl p-3 md:flex-row md:items-center md:justify-between md:p-4">
        <div className="flex flex-wrap items-center gap-2.5 md:gap-3">
          <button
            type="button"
            onClick={onBack}
            className="flex shrink-0 items-center gap-1.5 rounded-xl border border-slate-300 bg-white px-3 py-2 text-xs font-bold text-slate-700 hover:bg-slate-100 md:px-3.5 md:text-sm"
          >
            <ArrowLeft className="h-4 w-4 shrink-0" />
            <span className="md:hidden">Quay lại</span>
            <span className="hidden md:inline">Quay lại danh sách kho</span>
          </button>
          <div className="min-w-0 flex-1">
            <h2 className="truncate text-base font-extrabold text-slate-900 md:text-lg">
              Thêm nhanh nhiều sản phẩm
            </h2>
            <div className="mt-0.5 flex flex-wrap items-center gap-1.5 text-[0.6875rem] font-bold md:gap-2 md:text-xs">
              <span className="rounded-lg bg-emerald-100 px-2 py-0.5 text-emerald-800">
                Hợp lệ: {validRowsCount}
              </span>
              {errorRowsCount > 0 && (
                <span className="rounded-lg bg-rose-100 px-2 py-0.5 text-rose-700">
                  Lỗi: {errorRowsCount}
                </span>
              )}
              <span className="hidden text-slate-400 sm:inline">• Tự động lưu nháp trên máy</span>
            </div>
          </div>
        </div>

        <div className="grid grid-cols-3 gap-1.5 md:flex md:flex-wrap md:items-center md:gap-2">
          <button
            type="button"
            onClick={() => setShowExtended((v) => !v)}
            className={`flex min-h-9 items-center justify-center gap-1 rounded-xl border px-2 py-2 text-xs font-bold transition md:gap-1.5 md:px-3 ${
              showExtended
                ? 'border-blue-300 bg-blue-50 text-blue-800'
                : 'border-slate-300 bg-white text-slate-700 hover:bg-slate-100'
            }`}
          >
            <Columns3 className="h-3.5 w-3.5 shrink-0 md:h-4 md:w-4" />
            <span className="truncate md:hidden">{showExtended ? 'Thu gọn' : 'Mở rộng'}</span>
            <span className="hidden md:inline">
              {showExtended ? 'Ẩn cột mở rộng' : 'Hiện cột mở rộng'}
            </span>
          </button>

          <button
            type="button"
            onClick={() => setShowPasteBox((v) => !v)}
            className={`flex min-h-9 items-center justify-center gap-1 rounded-xl border px-2 py-2 text-xs font-bold transition md:gap-1.5 md:px-3 ${
              showPasteBox
                ? 'border-amber-300 bg-amber-50 text-amber-900'
                : 'border-slate-300 bg-white text-slate-700 hover:bg-slate-100'
            }`}
          >
            <ClipboardPaste className="h-3.5 w-3.5 shrink-0 md:h-4 md:w-4" />
            <span className="truncate md:hidden">Dán Excel</span>
            <span className="hidden md:inline">Dán từ Excel</span>
          </button>

          <button
            type="button"
            onClick={handleClearDraft}
            className="flex min-h-9 items-center justify-center gap-1 rounded-xl border border-slate-300 bg-white px-2 py-2 text-xs font-bold text-slate-600 hover:bg-rose-50 hover:text-rose-700 md:gap-1.5 md:px-3"
          >
            <RotateCcw className="h-3.5 w-3.5 shrink-0 md:h-4 md:w-4" />
            <span className="truncate">Xóa nháp</span>
          </button>

          <button
            type="button"
            disabled={validRowsCount === 0 || saving}
            onClick={handleSaveValid}
            className="hidden items-center gap-1.5 rounded-xl bg-blue-600 px-4 py-2 text-sm font-extrabold text-white shadow hover:bg-blue-700 disabled:opacity-50 md:flex"
          >
            {saving ? <Loader2 className="h-4 w-4 animate-spin" /> : <Save className="h-4 w-4" />}
            {saving ? 'Đang lưu...' : `Lưu các dòng hợp lệ (${validRowsCount})`}
          </button>
        </div>
      </div>

      {/* Continuous Barcode Scanner + Defaults Bar */}
      <div className="grid grid-cols-1 gap-3 lg:grid-cols-12">
        <form
          onSubmit={handleScanSubmit}
          className="flex flex-col justify-between gap-2.5 rounded-2xl border-2 border-blue-200 bg-blue-50/50 p-3 md:p-4 lg:col-span-5"
        >
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="flex items-center gap-1.5 text-sm font-extrabold text-blue-900">
              <Barcode className="h-4 w-4 shrink-0 text-blue-600" />
              Quét mã vạch liên tục
            </span>
            <label className="flex cursor-pointer items-center gap-1.5 text-xs font-bold text-slate-700">
              <input
                type="checkbox"
                checked={defaults.auto_lookup}
                onChange={(e) =>
                  setDefaults((d) => ({ ...d, auto_lookup: e.target.checked }))
                }
                className="h-4 w-4 accent-blue-600"
              />
              Tự tra tên
            </label>
          </div>
          <div className="flex gap-2">
            <input
              ref={scannerRef}
              type="text"
              value={scanInput}
              onChange={(e) => setScanInput(e.target.value)}
              placeholder="Quét mã vạch hoặc nhập tay..."
              className="min-w-0 flex-1 rounded-xl border border-blue-300 bg-white px-3 py-2 text-sm font-semibold focus:border-blue-600 focus:outline-none md:px-3.5"
            />
            <button
              type="submit"
              disabled={!scanInput.trim()}
              className="shrink-0 whitespace-nowrap rounded-xl bg-blue-600 px-3.5 py-2 text-xs font-bold text-white hover:bg-blue-700 disabled:opacity-50 md:px-4"
            >
              Thêm mã
            </button>
          </div>
        </form>

        <div className="flex flex-col gap-3 rounded-2xl border border-slate-200 bg-white p-3 md:p-4 lg:col-span-7">
          <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-3 md:flex md:flex-wrap md:items-end md:gap-3">
            <div className="col-span-2 min-w-0 sm:col-span-1">
              <label className="mb-1 block text-xs font-bold text-slate-600">
                Danh mục mặc định
              </label>
              <div className="flex items-center gap-1.5">
                <select
                  value={effectiveDefaultCategory}
                  onChange={(e) => setDefaults((d) => ({ ...d, category: e.target.value }))}
                  className="min-w-0 flex-1 rounded-xl border border-slate-300 bg-white px-3 py-2 text-xs font-bold"
                >
                  {categories.map((c) => (
                    <option key={c} value={c}>
                      {c}
                    </option>
                  ))}
                </select>
                <button
                  type="button"
                  title="Thêm danh mục mới"
                  onClick={() => {
                    setAddingCategory((v) => !v);
                    setCategoryError('');
                  }}
                  className="flex h-[2.125rem] w-[2.125rem] shrink-0 items-center justify-center rounded-xl border border-blue-200 bg-blue-50 text-blue-700 hover:bg-blue-100"
                >
                  <Plus className="h-3.5 w-3.5" />
                </button>
              </div>
              {addingCategory && (
                <div className="mt-1.5 space-y-1">
                  <div className="flex items-center gap-1.5">
                    <input
                      type="text"
                      autoFocus
                      value={newCategoryName}
                      onChange={(e) => {
                        setNewCategoryName(e.target.value);
                        if (categoryError) setCategoryError('');
                      }}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter') {
                          e.preventDefault();
                          e.stopPropagation();
                          void handleSaveDefaultCategory();
                        } else if (e.key === 'Escape') {
                          e.preventDefault();
                          e.stopPropagation();
                          setAddingCategory(false);
                          setNewCategoryName('');
                          setCategoryError('');
                        }
                      }}
                      placeholder="Tên danh mục..."
                      className="min-w-0 flex-1 rounded-lg border border-blue-300 bg-white px-2.5 py-1 text-xs font-semibold focus:border-blue-600 focus:outline-none md:w-36 md:flex-none"
                    />
                    <button
                      type="button"
                      disabled={savingCategory || !newCategoryName.trim()}
                      onClick={() => void handleSaveDefaultCategory()}
                      className="shrink-0 rounded-lg bg-blue-600 px-2.5 py-1 text-xs font-bold text-white hover:bg-blue-700 disabled:opacity-50"
                    >
                      {savingCategory ? '...' : 'Lưu'}
                    </button>
                  </div>
                  {categoryError && (
                    <div className="text-[0.6875rem] font-semibold text-rose-600">
                      {categoryError}
                    </div>
                  )}
                </div>
              )}
            </div>

            <div className="min-w-0">
              <label className="mb-1 block text-xs font-bold text-slate-600">Đơn vị mặc định</label>
              <input
                type="text"
                value={defaults.base_unit}
                onChange={(e) => setDefaults((d) => ({ ...d, base_unit: e.target.value }))}
                className="w-full rounded-xl border border-slate-300 px-3 py-2 text-xs font-bold md:w-24"
              />
            </div>

            <div className="min-w-0">
              <label className="mb-1 block text-xs font-bold text-slate-600">% Lời gợi ý</label>
              <div className="flex flex-wrap items-center gap-1.5">
                <input
                  type="number"
                  min="0"
                  max="300"
                  value={defaults.margin_percent}
                  onChange={(e) =>
                    setDefaults((d) => ({
                      ...d,
                      margin_percent: Math.max(0, Number(e.target.value) || 0),
                    }))
                  }
                  className="w-16 rounded-xl border border-slate-300 px-2.5 py-2 text-center text-xs font-bold tabular-nums"
                />
                <label className="flex cursor-pointer items-center gap-1 text-xs font-semibold text-slate-700 whitespace-nowrap">
                  <input
                    type="checkbox"
                    checked={defaults.auto_markup}
                    onChange={(e) =>
                      setDefaults((d) => ({ ...d, auto_markup: e.target.checked }))
                    }
                    className="h-4 w-4 accent-emerald-600"
                  />
                  Tự tính giá bán
                </label>
              </div>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-1.5 border-t border-slate-100 pt-2.5 md:border-0 md:pt-0">
            <button
              type="button"
              onClick={handleApplyMarkupMissing}
              title="Tính giá bán cho các dòng đã có giá vốn nhưng chưa nhập giá bán"
              className="flex-1 rounded-xl border border-slate-300 bg-slate-50 px-3 py-2 text-xs font-bold text-slate-700 hover:bg-slate-100 sm:flex-none"
            >
              Áp dụng giá gợi ý
            </button>
            <button
              type="button"
              onClick={() => handleAppendRows(1)}
              className="flex shrink-0 items-center gap-1 rounded-xl border border-slate-300 bg-white px-3 py-2 text-xs font-bold text-slate-800 hover:bg-slate-100"
            >
              <Plus className="h-3.5 w-3.5" />
              1 dòng
            </button>
            <button
              type="button"
              onClick={() => handleAppendRows(5)}
              className="flex shrink-0 items-center gap-1 rounded-xl bg-slate-900 px-3 py-2 text-xs font-bold text-white hover:bg-slate-800"
            >
              <Plus className="h-3.5 w-3.5" />
              5 dòng
            </button>
          </div>
        </div>
      </div>

      {/* Excel Paste Drawer */}
      {showPasteBox && (
        <div className="rounded-2xl border border-amber-200 bg-amber-50/70 p-4 space-y-2.5">
          <div className="text-xs font-bold text-amber-900">
            Dán trực tiếp từ Excel / Google Sheets (các cột cách nhau bằng Tab hoặc dấu phẩy):
            <span className="ml-1 font-normal text-amber-800">
              Mã vạch | Tên sản phẩm | Danh mục | Đơn vị | Giá vốn | Giá bán | Tồn đầu | HSD (hoặc dán gọn 3–4 cột: Tên | Giá vốn | Giá bán | Tồn)
            </span>
          </div>
          <textarea
            rows={4}
            value={pasteText}
            onChange={(e) => setPasteText(e.target.value)}
            placeholder="8934563138165	Mì tôm Hảo Hảo	Mì gói	Gói	3500	4500	24"
            className="w-full rounded-xl border border-amber-300 bg-white p-3 text-xs font-mono focus:border-emerald-600 focus:outline-none"
          />
          <div className="flex justify-end gap-2">
            <button
              type="button"
              onClick={() => setShowPasteBox(false)}
              className="rounded-xl border border-slate-300 bg-white px-3 py-1.5 text-xs font-bold text-slate-700"
            >
              Đóng
            </button>
            <button
              type="button"
              disabled={!pasteText.trim()}
              onClick={handleApplyPaste}
              className="rounded-xl bg-amber-600 px-4 py-1.5 text-xs font-bold text-white hover:bg-amber-700 disabled:opacity-50"
            >
              Thêm vào bảng
            </button>
          </div>
        </div>
      )}

      {saveBanner && (
        <div
          className={`flex items-center gap-2 rounded-2xl border px-4 py-3 text-sm font-bold ${
            saveBanner.ok
              ? 'border-emerald-200 bg-emerald-50 text-emerald-900'
              : 'border-rose-200 bg-rose-50 text-rose-800'
          }`}
        >
          {saveBanner.ok ? (
            <CheckCircle2 className="h-5 w-5 shrink-0 text-emerald-600" />
          ) : (
            <AlertCircle className="h-5 w-5 shrink-0 text-rose-600" />
          )}
          <span>{saveBanner.text}</span>
        </div>
      )}

      {/* Mobile Card List */}
      <div className="space-y-3 md:hidden">
        {rows.map((row, idx) => {
          const ev = rowEvaluations[idx];
          const hasError = !ev.blank && !ev.valid;

          return (
            <div
              key={row.row_id}
              className={`rounded-2xl border p-3 shadow-2xs transition ${
                hasError
                  ? 'border-rose-300 bg-rose-50/70'
                  : ev.valid
                    ? 'border-emerald-200 bg-emerald-50/30'
                    : 'border-slate-200 bg-white'
              }`}
            >
              {/* Card Header */}
              <div className="flex items-center justify-between gap-2 border-b border-slate-100 pb-2">
                <div className="flex items-center gap-2">
                  <span className="rounded-lg bg-slate-100 px-2 py-0.5 text-xs font-extrabold text-slate-700 tabular-nums">
                    #{idx + 1}
                  </span>
                  {ev.valid ? (
                    <span className="rounded-md bg-emerald-100 px-2 py-0.5 text-[0.6875rem] font-extrabold text-emerald-800">
                      Hợp lệ
                    </span>
                  ) : hasError ? (
                    <span className="rounded-md bg-rose-100 px-2 py-0.5 text-[0.6875rem] font-extrabold text-rose-700">
                      Lỗi
                    </span>
                  ) : (
                    <span className="rounded-md bg-slate-100 px-2 py-0.5 text-[0.6875rem] font-bold text-slate-500">
                      Trống
                    </span>
                  )}
                </div>

                <div className="flex items-center gap-1">
                  <button
                    type="button"
                    disabled={!row.barcode.trim() || Boolean(row.looking_up)}
                    onClick={() => void runRowLookup(row.row_id, row.barcode)}
                    title="Tra mã"
                    aria-label={`Tra mã dòng ${idx + 1}`}
                    className="flex h-8 w-8 items-center justify-center rounded-lg bg-slate-100 text-slate-700 active:bg-slate-200 disabled:opacity-40"
                  >
                    {row.looking_up ? (
                      <Loader2 className="h-3.5 w-3.5 animate-spin" />
                    ) : (
                      <Barcode className="h-3.5 w-3.5" />
                    )}
                  </button>
                  <button
                    type="button"
                    onClick={() => handleCloneRow(idx, row)}
                    title="Nhân bản"
                    aria-label={`Nhân bản dòng ${idx + 1}`}
                    className="flex h-8 w-8 items-center justify-center rounded-lg bg-slate-100 text-slate-700 active:bg-blue-100"
                  >
                    <Copy className="h-3.5 w-3.5" />
                  </button>
                  <button
                    type="button"
                    onClick={() => handleDeleteRow(row.row_id)}
                    title="Xóa"
                    aria-label={`Xóa dòng ${idx + 1}`}
                    className="flex h-8 w-8 items-center justify-center rounded-lg bg-slate-100 text-rose-600 active:bg-rose-100"
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                  </button>
                </div>
              </div>

              {/* Inline Error Banner */}
              {hasError && (
                <div className="mt-2 rounded-lg border border-rose-200 bg-rose-100/80 px-2.5 py-1.5 text-[0.6875rem] font-bold text-rose-800">
                  {ev.reasons.join(' • ')}
                </div>
              )}

              {/* Fields */}
              <div className="mt-2.5 space-y-2.5">
                {/* Barcode */}
                <div>
                  <label className="mb-1 block text-[0.6875rem] font-bold text-slate-500">
                    Mã vạch
                  </label>
                  <div className="flex gap-1.5">
                    <input
                      type="text"
                      value={row.barcode}
                      onChange={(e) =>
                        updateRow(row.row_id, (r) => ({
                          ...r,
                          barcode: e.target.value,
                          server_error: undefined,
                          lookup_note: undefined,
                        }))
                      }
                      onKeyDown={(e) => {
                        if (e.key === 'Enter') {
                          e.preventDefault();
                          void runRowLookup(row.row_id, row.barcode);
                        }
                      }}
                      placeholder="Nhập hoặc quét mã vạch..."
                      className={`min-w-0 flex-1 rounded-xl border px-3 py-2 font-mono text-xs font-semibold focus:outline-none ${
                        hasError && ev.reasons.some((s) => s.includes('Trùng mã'))
                          ? 'border-rose-400 bg-white focus:border-rose-600'
                          : 'border-slate-300 bg-white focus:border-emerald-600'
                      }`}
                    />
                    <button
                      type="button"
                      disabled={!row.barcode.trim() || Boolean(row.looking_up)}
                      onClick={() => void runRowLookup(row.row_id, row.barcode)}
                      className="flex shrink-0 items-center gap-1 whitespace-nowrap rounded-xl bg-slate-900 px-3 py-2 text-xs font-bold text-white disabled:opacity-40"
                    >
                      {row.looking_up ? (
                        <Loader2 className="h-3.5 w-3.5 animate-spin" />
                      ) : (
                        <Barcode className="h-3.5 w-3.5" />
                      )}
                      Tra mã
                    </button>
                  </div>
                  {row.looking_up && (
                    <div className="mt-1 flex items-center gap-1 text-[0.6875rem] font-semibold text-blue-700">
                      <Loader2 className="h-3 w-3 animate-spin" />
                      Đang tra mã...
                    </div>
                  )}
                  {!row.looking_up && row.lookup_note && (
                    <div className="mt-1 text-[0.6875rem] font-medium text-slate-500">
                      {row.lookup_note}
                    </div>
                  )}
                </div>

                {/* Product Name */}
                <div>
                  <label className="mb-1 block text-[0.6875rem] font-bold text-slate-500">
                    Tên sản phẩm *
                  </label>
                  <input
                    type="text"
                    value={row.name}
                    onChange={(e) =>
                      updateRow(row.row_id, (r) => ({
                        ...r,
                        name: e.target.value,
                        server_error: undefined,
                      }))
                    }
                    placeholder="VD: Nước ngọt Sting Dâu 330ml"
                    className="w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-sm font-semibold focus:border-emerald-600 focus:outline-none"
                  />
                </div>

                {/* Category + Unit */}
                <div className="grid grid-cols-2 gap-2">
                  <div className="min-w-0">
                    <label className="mb-1 block text-[0.6875rem] font-bold text-slate-500">
                      Danh mục
                    </label>
                    <select
                      value={row.category}
                      onChange={(e) =>
                        updateRow(row.row_id, (r) => ({ ...r, category: e.target.value }))
                      }
                      className="w-full rounded-xl border border-slate-300 bg-white px-2.5 py-2 text-xs font-semibold focus:border-emerald-600 focus:outline-none"
                    >
                      {normalizeCategoryList([...categories, row.category]).map((c) => (
                        <option key={c} value={c}>
                          {c}
                        </option>
                      ))}
                    </select>
                  </div>
                  <div className="min-w-0">
                    <label className="mb-1 block text-[0.6875rem] font-bold text-slate-500">
                      Đơn vị *
                    </label>
                    <input
                      type="text"
                      value={row.base_unit}
                      onChange={(e) =>
                        updateRow(row.row_id, (r) => ({ ...r, base_unit: e.target.value }))
                      }
                      placeholder="Cái/Lon"
                      className="w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-xs font-semibold focus:border-emerald-600 focus:outline-none"
                    />
                  </div>
                </div>

                {/* Cost + Sell Price */}
                <div className="grid grid-cols-2 gap-2">
                  <div className="min-w-0">
                    <label className="mb-1 block text-[0.6875rem] font-bold text-slate-500">
                      Giá vốn
                    </label>
                    <VndInput
                      value={row.cost_price}
                      onChange={(val) =>
                        updateRow(row.row_id, (r) => {
                          const nextSell =
                            defaults.auto_markup && r.sell_price_auto
                              ? computeMarkupSellPrice(val, defaults.margin_percent)
                              : r.sell_price;
                          return { ...r, cost_price: val, sell_price: nextSell };
                        })
                      }
                      wrapperClassName="min-w-0"
                      className="rounded-xl border border-slate-300 bg-white px-3 py-2 text-xs font-bold focus:border-emerald-600 focus:outline-none"
                    />
                  </div>
                  <div className="min-w-0">
                    <label className="mb-1 block text-[0.6875rem] font-bold text-slate-500">
                      Giá bán *
                    </label>
                    <VndInput
                      value={row.sell_price}
                      onChange={(val) =>
                        updateRow(row.row_id, (r) => ({
                          ...r,
                          sell_price: val,
                          sell_price_auto: val === 0,
                        }))
                      }
                      wrapperClassName="min-w-0"
                      className="rounded-xl border border-slate-300 bg-white px-3 py-2 text-xs font-bold text-emerald-700 focus:border-emerald-600 focus:outline-none"
                    />
                  </div>
                </div>

                {/* Stock (+ Extended Fields) */}
                <div className={showExtended ? 'grid grid-cols-2 gap-2' : ''}>
                  <div className="min-w-0">
                    <label className="mb-1 block text-[0.6875rem] font-bold text-slate-500">
                      Tồn đầu
                    </label>
                    <input
                      type="number"
                      step="any"
                      value={row.current_stock}
                      onChange={(e) =>
                        updateRow(row.row_id, (r) => ({ ...r, current_stock: e.target.value }))
                      }
                      className="w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-xs font-bold tabular-nums focus:border-emerald-600 focus:outline-none"
                    />
                  </div>

                  {showExtended && (
                    <div className="min-w-0">
                      <label className="mb-1 block text-[0.6875rem] font-bold text-slate-500">
                        Tồn min
                      </label>
                      <input
                        type="number"
                        min="0"
                        value={row.min_stock}
                        onChange={(e) =>
                          updateRow(row.row_id, (r) => ({ ...r, min_stock: e.target.value }))
                        }
                        className="w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-xs font-bold tabular-nums focus:border-emerald-600 focus:outline-none"
                      />
                    </div>
                  )}
                </div>

                {showExtended && (
                  <div className="space-y-2 rounded-xl border border-slate-200 bg-slate-50/70 p-2.5">
                    <div>
                      <label className="mb-1 block text-[0.6875rem] font-bold text-slate-500">
                        Hạn sử dụng (HSD)
                      </label>
                      <input
                        type="date"
                        value={row.nearest_expiry_date}
                        onChange={(e) =>
                          updateRow(row.row_id, (r) => ({
                            ...r,
                            nearest_expiry_date: e.target.value,
                          }))
                        }
                        className="w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-xs focus:border-emerald-600 focus:outline-none"
                      />
                    </div>
                    <div className="flex flex-wrap items-center gap-4 pt-0.5">
                      <label className="flex cursor-pointer items-center gap-2 text-xs font-semibold text-slate-700">
                        <input
                          type="checkbox"
                          checked={row.is_quick_access}
                          onChange={(e) =>
                            updateRow(row.row_id, (r) => ({
                              ...r,
                              is_quick_access: e.target.checked,
                            }))
                          }
                          className="h-4 w-4 accent-emerald-600"
                        />
                        Bán nhanh
                      </label>
                      <label className="flex cursor-pointer items-center gap-2 text-xs font-semibold text-slate-700">
                        <input
                          type="checkbox"
                          checked={row.allow_decimal}
                          onChange={(e) =>
                            updateRow(row.row_id, (r) => ({
                              ...r,
                              allow_decimal: e.target.checked,
                            }))
                          }
                          className="h-4 w-4 accent-emerald-600"
                        />
                        Số lẻ
                      </label>
                    </div>
                  </div>
                )}
              </div>
            </div>
          );
        })}
      </div>

      {/* Desktop Spreadsheet Entry Table */}
      <div className="hidden overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-sm md:block">
        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead className="bg-slate-50 font-bold uppercase text-slate-600">
              <tr>
                <th className="w-10 px-3 py-3 text-center">#</th>
                <th className="min-w-[155px] px-2.5 py-3">Mã vạch</th>
                <th className="min-w-[220px] px-2.5 py-3">Tên sản phẩm *</th>
                <th className="min-w-[140px] px-2.5 py-3">Danh mục</th>
                <th className="min-w-[95px] px-2.5 py-3">Đơn vị *</th>
                <th className="min-w-[120px] px-2.5 py-3">Giá vốn</th>
                <th className="min-w-[120px] px-2.5 py-3">Giá bán *</th>
                <th className="min-w-[85px] px-2.5 py-3">Tồn đầu</th>
                {showExtended && (
                  <>
                    <th className="min-w-[135px] px-2.5 py-3">HSD</th>
                    <th className="min-w-[80px] px-2.5 py-3">Tồn min</th>
                    <th className="px-2.5 py-3 text-center">Bán nhanh</th>
                    <th className="px-2.5 py-3 text-center">Số lẻ</th>
                  </>
                )}
                <th className="w-28 px-2.5 py-3 text-right">Thao tác</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {rows.map((row, idx) => {
                const ev = rowEvaluations[idx];
                const hasError = !ev.blank && !ev.valid;

                return (
                  <tr
                    key={row.row_id}
                    className={
                      hasError
                        ? 'bg-rose-50/70'
                        : ev.valid
                          ? 'bg-emerald-50/30'
                          : 'bg-white'
                    }
                  >
                    <td className="px-3 py-2 text-center font-bold text-slate-500">{idx + 1}</td>

                    <td className="px-2 py-2 align-top">
                      <input
                        type="text"
                        value={row.barcode}
                        onChange={(e) =>
                          updateRow(row.row_id, (r) => ({
                            ...r,
                            barcode: e.target.value,
                            server_error: undefined,
                            lookup_note: undefined,
                          }))
                        }
                        onKeyDown={(e) => {
                          if (e.key === 'Enter') {
                            e.preventDefault();
                            void runRowLookup(row.row_id, row.barcode);
                          }
                        }}
                        placeholder="Mã vạch..."
                        className={`w-full rounded-lg border px-2.5 py-1.5 text-xs font-mono font-semibold focus:outline-none ${
                          hasError && ev.reasons.some((s) => s.includes('Trùng mã'))
                            ? 'border-rose-400 bg-white focus:border-rose-600'
                            : 'border-slate-300 bg-white focus:border-emerald-600'
                        }`}
                      />
                      {row.looking_up && (
                        <div className="mt-1 flex items-center gap-1 text-[0.6875rem] font-semibold text-blue-700">
                          <Loader2 className="h-3 w-3 animate-spin" />
                          Đang tra mã...
                        </div>
                      )}
                      {!row.looking_up && row.lookup_note && (
                        <div className="mt-1 text-[0.6875rem] font-medium text-slate-500">
                          {row.lookup_note}
                        </div>
                      )}
                    </td>

                    <td className="px-2 py-2 align-top">
                      <input
                        type="text"
                        value={row.name}
                        onChange={(e) =>
                          updateRow(row.row_id, (r) => ({
                            ...r,
                            name: e.target.value,
                            server_error: undefined,
                          }))
                        }
                        placeholder="Tên sản phẩm..."
                        className="w-full rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs font-semibold focus:border-emerald-600 focus:outline-none"
                      />
                      {hasError && (
                        <div className="mt-1 text-[0.6875rem] font-bold text-rose-700">
                          {ev.reasons.join(' • ')}
                        </div>
                      )}
                    </td>

                    <td className="px-2 py-2 align-top">
                      <select
                        value={row.category}
                        onChange={(e) =>
                          updateRow(row.row_id, (r) => ({ ...r, category: e.target.value }))
                        }
                        className="w-full rounded-lg border border-slate-300 bg-white px-2 py-1.5 text-xs font-semibold focus:border-emerald-600 focus:outline-none"
                      >
                        {normalizeCategoryList([...categories, row.category]).map((c) => (
                          <option key={c} value={c}>
                            {c}
                          </option>
                        ))}
                      </select>
                    </td>

                    <td className="px-2 py-2 align-top">
                      <input
                        type="text"
                        value={row.base_unit}
                        onChange={(e) =>
                          updateRow(row.row_id, (r) => ({ ...r, base_unit: e.target.value }))
                        }
                        placeholder="Cái/Lon"
                        className="w-full rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs font-semibold focus:border-emerald-600 focus:outline-none"
                      />
                    </td>

                    <td className="px-2 py-2 align-top">
                      <VndInput
                        value={row.cost_price}
                        onChange={(val) =>
                          updateRow(row.row_id, (r) => {
                            const nextSell =
                              defaults.auto_markup && r.sell_price_auto
                                ? computeMarkupSellPrice(val, defaults.margin_percent)
                                : r.sell_price;
                            return { ...r, cost_price: val, sell_price: nextSell };
                          })
                        }
                        className="rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs font-bold focus:border-emerald-600 focus:outline-none"
                      />
                    </td>

                    <td className="px-2 py-2 align-top">
                      <VndInput
                        value={row.sell_price}
                        onChange={(val) =>
                          updateRow(row.row_id, (r) => ({
                            ...r,
                            sell_price: val,
                            sell_price_auto: val === 0,
                          }))
                        }
                        className="rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs font-bold text-emerald-700 focus:border-emerald-600 focus:outline-none"
                      />
                    </td>

                    <td className="px-2 py-2 align-top">
                      <input
                        type="number"
                        step="any"
                        value={row.current_stock}
                        onChange={(e) =>
                          updateRow(row.row_id, (r) => ({ ...r, current_stock: e.target.value }))
                        }
                        className="w-full rounded-lg border border-slate-300 bg-white px-2 py-1.5 text-xs font-bold tabular-nums focus:border-emerald-600 focus:outline-none"
                      />
                    </td>

                    {showExtended && (
                      <>
                        <td className="px-2 py-2 align-top">
                          <input
                            type="date"
                            value={row.nearest_expiry_date}
                            onChange={(e) =>
                              updateRow(row.row_id, (r) => ({
                                ...r,
                                nearest_expiry_date: e.target.value,
                              }))
                            }
                            className="w-full rounded-lg border border-slate-300 bg-white px-2 py-1.5 text-xs focus:border-emerald-600 focus:outline-none"
                          />
                        </td>
                        <td className="px-2 py-2 align-top">
                          <input
                            type="number"
                            min="0"
                            value={row.min_stock}
                            onChange={(e) =>
                              updateRow(row.row_id, (r) => ({ ...r, min_stock: e.target.value }))
                            }
                            className="w-full rounded-lg border border-slate-300 bg-white px-2 py-1.5 text-xs tabular-nums focus:border-emerald-600 focus:outline-none"
                          />
                        </td>
                        <td className="px-2 py-2 text-center align-middle">
                          <input
                            type="checkbox"
                            checked={row.is_quick_access}
                            onChange={(e) =>
                              updateRow(row.row_id, (r) => ({
                                ...r,
                                is_quick_access: e.target.checked,
                              }))
                            }
                            className="h-4 w-4 accent-emerald-600"
                          />
                        </td>
                        <td className="px-2 py-2 text-center align-middle">
                          <input
                            type="checkbox"
                            checked={row.allow_decimal}
                            onChange={(e) =>
                              updateRow(row.row_id, (r) => ({
                                ...r,
                                allow_decimal: e.target.checked,
                              }))
                            }
                            className="h-4 w-4 accent-emerald-600"
                          />
                        </td>
                      </>
                    )}

                    <td className="px-2 py-2 align-top">
                      <div className="flex items-center justify-end gap-1">
                        <button
                          type="button"
                          disabled={!row.barcode.trim() || Boolean(row.looking_up)}
                          onClick={() => void runRowLookup(row.row_id, row.barcode)}
                          title="Tra thông tin từ mã vạch"
                          className="rounded-lg bg-slate-100 p-1.5 text-slate-700 hover:bg-slate-200 disabled:opacity-40"
                        >
                          {row.looking_up ? (
                            <Loader2 className="h-3.5 w-3.5 animate-spin" />
                          ) : (
                            <Barcode className="h-3.5 w-3.5" />
                          )}
                        </button>
                        <button
                          type="button"
                          onClick={() => handleCloneRow(idx, row)}
                          title="Nhân bản dòng này (xóa mã vạch)"
                          className="rounded-lg bg-slate-100 p-1.5 text-slate-700 hover:bg-blue-100 hover:text-blue-700"
                        >
                          <Copy className="h-3.5 w-3.5" />
                        </button>
                        <button
                          type="button"
                          onClick={() => handleDeleteRow(row.row_id)}
                          title="Xóa dòng"
                          className="rounded-lg bg-slate-100 p-1.5 text-rose-600 hover:bg-rose-100"
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                        </button>
                      </div>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </div>

      {/* Sticky Mobile Footer */}
      <div className="sticky bottom-[calc(54px+env(safe-area-inset-bottom)+0.5rem)] z-30 flex items-center gap-2 rounded-2xl border border-slate-200 bg-white/95 px-3 py-2.5 shadow-[0_-4px_16px_rgba(15,23,42,0.12)] backdrop-blur-xs md:hidden">
        <button
          type="button"
          onClick={() => handleAppendRows(1)}
          className="flex min-h-11 shrink-0 items-center justify-center gap-1 rounded-xl border border-slate-300 bg-white px-3.5 text-xs font-extrabold text-slate-800 active:bg-slate-100"
        >
          <Plus className="h-4 w-4" />
          1 dòng
        </button>
        <button
          type="button"
          disabled={validRowsCount === 0 || saving}
          onClick={handleSaveValid}
          className="flex min-h-11 flex-1 items-center justify-center gap-1.5 rounded-xl bg-blue-600 px-4 text-sm font-extrabold text-white shadow-xs transition hover:bg-blue-700 disabled:opacity-50"
        >
          {saving ? <Loader2 className="h-4 w-4 animate-spin" /> : <Save className="h-4 w-4" />}
          {saving ? 'Đang lưu...' : `Lưu (${validRowsCount} SP)`}
        </button>
      </div>
    </div>
  );
}
