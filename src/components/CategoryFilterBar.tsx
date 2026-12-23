import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
  type JSX,
} from 'react';
import { createPortal } from 'react-dom';
import { Check, ChevronDown, Search, Tag, X, Zap } from 'lucide-react';
import { normalizeVi } from '../../shared/format.ts';
import { useMediaQuery } from '../lib/productSearch.ts';

export interface CategoryFilterOption {
  name: string;
  count: number;
}

export interface CategoryFilterBarProps {
  value: string;
  onChange: (next: string) => void;
  options: CategoryFilterOption[];
  totalCount: number;
  quickCount?: number;
  align?: 'left' | 'right';
  className?: string;
}

const VIEWPORT_MARGIN = 8;
const POPOVER_GAP = 6;

export function CategoryFilterBar({
  value,
  onChange,
  options,
  totalCount,
  quickCount,
  align = 'left',
  className = '',
}: CategoryFilterBarProps): JSX.Element {
  const isDesktop = useMediaQuery('(min-width: 640px)');
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState('');
  const [popoverStyle, setPopoverStyle] = useState<CSSProperties>({
    visibility: 'hidden',
    top: 0,
    left: 0,
  });

  const triggerWrapperRef = useRef<HTMLDivElement>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const popoverRef = useRef<HTMLDivElement>(null);
  const searchInputRef = useRef<HTMLInputElement>(null);

  const isCategoryActive = value !== 'ALL' && value !== 'QUICK';
  const activeOption = useMemo(
    () => (isCategoryActive ? options.find((opt) => opt.name === value) : undefined),
    [isCategoryActive, options, value]
  );

  const normQuery = useMemo(() => normalizeVi(query), [query]);

  const showAllOption =
    !normQuery || 'tat ca san pham'.includes(normQuery);

  const filteredOptions = useMemo(() => {
    if (!normQuery) return options;
    return options.filter((opt) => normalizeVi(opt.name).includes(normQuery));
  }, [options, normQuery]);

  const updatePopoverPosition = useCallback(() => {
    if (!isDesktop || !triggerWrapperRef.current) return;
    const rect = triggerWrapperRef.current.getBoundingClientRect();
    const vw = window.innerWidth;
    const vh = window.innerHeight;
    const rootFontSize =
      parseFloat(window.getComputedStyle(document.documentElement).fontSize) || 16;

    const maxPopoverWidth = Math.max(180, vw - VIEWPORT_MARGIN * 2);
    const desiredWidth = Math.min(22 * rootFontSize, maxPopoverWidth);
    const popoverWidth = popoverRef.current
      ? Math.min(popoverRef.current.offsetWidth || desiredWidth, maxPopoverWidth)
      : desiredWidth;

    const desiredMaxHeight = Math.min(28 * rootFontSize, vh - VIEWPORT_MARGIN * 2);
    const spaceBelow = vh - rect.bottom - POPOVER_GAP - VIEWPORT_MARGIN;
    const spaceAbove = rect.top - POPOVER_GAP - VIEWPORT_MARGIN;
    const measuredHeight = popoverRef.current?.offsetHeight || 0;
    const flipAbove =
      spaceBelow < Math.min(measuredHeight || desiredMaxHeight, 240) &&
      spaceAbove > spaceBelow;

    let left = align === 'right' ? rect.right - popoverWidth : rect.left;
    left = Math.max(
      VIEWPORT_MARGIN,
      Math.min(left, vw - popoverWidth - VIEWPORT_MARGIN)
    );

    if (flipAbove) {
      const maxHeight = Math.max(120, Math.min(desiredMaxHeight, spaceAbove));
      setPopoverStyle({
        visibility: 'visible',
        left,
        bottom: Math.max(VIEWPORT_MARGIN, vh - rect.top + POPOVER_GAP),
        maxHeight,
      });
    } else {
      const maxHeight = Math.max(120, Math.min(desiredMaxHeight, spaceBelow));
      setPopoverStyle({
        visibility: 'visible',
        left,
        top: Math.max(VIEWPORT_MARGIN, rect.bottom + POPOVER_GAP),
        maxHeight,
      });
    }
  }, [align, isDesktop]);

  useLayoutEffect(() => {
    if (!open || !isDesktop) return;
    updatePopoverPosition();
  }, [open, isDesktop, updatePopoverPosition, filteredOptions.length]);

  useEffect(() => {
    if (!open) {
      setQuery('');
      return;
    }

    if (isDesktop) {
      const rafId = window.requestAnimationFrame(() => {
        updatePopoverPosition();
        searchInputRef.current?.focus({ preventScroll: true });
      });

      const handleReposition = () => updatePopoverPosition();
      const handleOutsidePointer = (event: MouseEvent | TouchEvent) => {
        const target = event.target as Node | null;
        if (!target) return;
        if (triggerWrapperRef.current?.contains(target)) return;
        if (popoverRef.current?.contains(target)) return;
        setOpen(false);
      };
      const handleKeyDown = (event: KeyboardEvent) => {
        if (event.key === 'Escape') {
          event.preventDefault();
          setOpen(false);
          triggerRef.current?.focus({ preventScroll: true });
        }
      };

      window.addEventListener('resize', handleReposition);
      window.addEventListener('scroll', handleReposition, true);
      document.addEventListener('mousedown', handleOutsidePointer);
      document.addEventListener('touchstart', handleOutsidePointer);
      document.addEventListener('keydown', handleKeyDown);

      return () => {
        window.cancelAnimationFrame(rafId);
        window.removeEventListener('resize', handleReposition);
        window.removeEventListener('scroll', handleReposition, true);
        document.removeEventListener('mousedown', handleOutsidePointer);
        document.removeEventListener('touchstart', handleOutsidePointer);
        document.removeEventListener('keydown', handleKeyDown);
      };
    }

    // Mobile bottom sheet listeners
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';

    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.preventDefault();
        setOpen(false);
      }
    };
    document.addEventListener('keydown', handleKeyDown);

    return () => {
      document.body.style.overflow = prevOverflow;
      document.removeEventListener('keydown', handleKeyDown);
    };
  }, [open, isDesktop, updatePopoverPosition]);

  const handleSelect = (next: string) => {
    onChange(next);
    setOpen(false);
  };

  const pickerBody = (
    <>
      <div className="shrink-0 border-b border-slate-100 p-2.5">
        <div className="relative">
          <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
          <input
            ref={searchInputRef}
            type="text"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Tìm nhanh danh mục..."
            aria-label="Tìm nhanh danh mục"
            className="w-full rounded-xl border border-slate-200 bg-slate-50 py-2 pl-9 pr-8 text-xs sm:text-sm font-semibold text-slate-900 placeholder:text-slate-400 transition focus:border-blue-500 focus:bg-white focus:outline-none focus:ring-2 focus:ring-blue-500/15"
          />
          {query && (
            <button
              type="button"
              onClick={() => {
                setQuery('');
                searchInputRef.current?.focus({ preventScroll: true });
              }}
              aria-label="Xóa tìm kiếm danh mục"
              className="absolute right-2 top-1/2 -translate-y-1/2 rounded-md p-1 text-slate-400 hover:bg-slate-200 hover:text-slate-700"
            >
              <X className="h-3.5 w-3.5" />
            </button>
          )}
        </div>
      </div>

      <div className="pos-scroll flex-1 overflow-y-auto p-2.5 space-y-2">
        {showAllOption && (
          <button
            type="button"
            onClick={() => handleSelect('ALL')}
            className={`flex min-h-[42px] w-full items-center justify-between gap-2 rounded-xl border px-3 py-2 text-left text-xs font-extrabold transition ${
              value === 'ALL'
                ? 'border-blue-500 bg-blue-50 text-blue-800 ring-1 ring-blue-500/30'
                : 'border-slate-200 bg-white text-slate-800 hover:border-blue-300 hover:bg-slate-50'
            }`}
          >
            <span className="flex min-w-0 items-center gap-1.5">
              {value === 'ALL' && <Check className="h-3.5 w-3.5 shrink-0 text-blue-600" />}
              <span className="truncate">Tất cả sản phẩm</span>
            </span>
            <span
              className={`shrink-0 rounded-full px-2 py-0.5 text-[11px] font-extrabold tabular-nums leading-none ${
                value === 'ALL'
                  ? 'bg-blue-100 text-blue-800'
                  : 'bg-slate-100 text-slate-600'
              }`}
            >
              {totalCount}
            </span>
          </button>
        )}

        {filteredOptions.length > 0 ? (
          <div className="grid grid-cols-2 gap-1.5">
            {filteredOptions.map((opt) => {
              const isSelected = value === opt.name;
              const isEmpty = opt.count === 0;
              return (
                <button
                  key={opt.name}
                  type="button"
                  onClick={() => handleSelect(opt.name)}
                  title={opt.name}
                  className={`flex min-h-[42px] items-center justify-between gap-1.5 rounded-xl border px-2.5 py-2 text-left text-xs font-bold transition ${
                    isSelected
                      ? 'border-blue-500 bg-blue-50 text-blue-800 ring-1 ring-blue-500/30'
                      : isEmpty
                        ? 'border-slate-100 bg-slate-50/70 text-slate-400 hover:border-slate-200 hover:text-slate-600'
                        : 'border-slate-200 bg-white text-slate-800 hover:border-blue-300 hover:bg-slate-50'
                  }`}
                >
                  <span className="flex min-w-0 items-center gap-1">
                    {isSelected && <Check className="h-3.5 w-3.5 shrink-0 text-blue-600" />}
                    <span className="min-w-0 truncate">{opt.name}</span>
                  </span>
                  <span
                    className={`shrink-0 rounded-full px-1.5 py-0.5 text-[11px] font-extrabold tabular-nums leading-none ${
                      isSelected
                        ? 'bg-blue-100 text-blue-800'
                        : isEmpty
                          ? 'bg-slate-100 text-slate-400'
                          : 'bg-slate-100 text-slate-600'
                    }`}
                  >
                    {opt.count}
                  </span>
                </button>
              );
            })}
          </div>
        ) : (
          !showAllOption && (
            <div className="rounded-xl border border-dashed border-slate-200 bg-slate-50 px-3 py-6 text-center text-xs font-semibold text-slate-500">
              Không tìm thấy danh mục phù hợp.
            </div>
          )
        )}
      </div>
    </>
  );

  const portalContent =
    open && typeof document !== 'undefined'
      ? isDesktop
        ? createPortal(
            <div
              ref={popoverRef}
              role="dialog"
              aria-label="Chọn danh mục"
              style={popoverStyle}
              className="fixed z-[60] flex w-[22rem] max-w-[calc(100vw-16px)] max-h-[min(28rem,calc(100vh-16px))] flex-col overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-2xl"
            >
              {pickerBody}
            </div>,
            document.body
          )
        : createPortal(
            <div
              className="fixed inset-0 z-[60] flex items-end bg-slate-900/45 backdrop-blur-[1px]"
              onClick={(e) => {
                if (e.target === e.currentTarget) {
                  setOpen(false);
                }
              }}
            >
              <div
                role="dialog"
                aria-modal="true"
                aria-label="Chọn danh mục"
                className="flex max-h-[78dvh] w-full flex-col overflow-hidden rounded-t-2xl bg-white shadow-2xl pb-[env(safe-area-inset-bottom)]"
              >
                <div className="flex shrink-0 items-center justify-between gap-2 border-b border-slate-200 px-4 py-3">
                  <div className="flex items-center gap-2 min-w-0">
                    <Tag className="h-4 w-4 shrink-0 text-blue-600" />
                    <h3 className="text-sm font-extrabold text-slate-900">
                      Chọn danh mục
                    </h3>
                    <span className="shrink-0 rounded-full bg-slate-100 px-2 py-0.5 text-[11px] font-extrabold text-slate-600 tabular-nums">
                      {options.length}
                    </span>
                  </div>
                  <button
                    type="button"
                    onClick={() => setOpen(false)}
                    aria-label="Đóng"
                    className="rounded-lg p-1.5 text-slate-400 hover:bg-slate-100 hover:text-slate-700"
                  >
                    <X className="h-5 w-5" />
                  </button>
                </div>
                {pickerBody}
              </div>
            </div>,
            document.body
          )
      : null;

  return (
    <div className={`flex items-center gap-1.5 min-w-0 ${className}`.trim()}>
      <div
        ref={triggerWrapperRef}
        className={`flex min-h-[40px] flex-1 min-w-0 items-center rounded-xl border transition focus-within:ring-2 focus-within:ring-blue-500/20 ${
          isCategoryActive
            ? 'border-blue-500 bg-blue-50 text-blue-800'
            : 'border-slate-300 bg-white text-slate-800 hover:border-blue-400 hover:bg-slate-50 shadow-2xs'
        }`}
      >
        <button
          ref={triggerRef}
          type="button"
          onClick={() => setOpen((prev) => !prev)}
          aria-expanded={open}
          aria-haspopup="dialog"
          className="flex flex-1 min-w-0 items-center justify-between gap-2 rounded-xl px-3 py-2 text-xs sm:text-sm font-extrabold focus:outline-none"
        >
          <span className="flex min-w-0 items-center gap-1.5">
            <Tag
              className={`h-4 w-4 shrink-0 ${
                isCategoryActive ? 'text-blue-600' : 'text-slate-500'
              }`}
            />
            <span className="truncate">
              {isCategoryActive ? value : 'Tất cả'}
            </span>
          </span>
          <span className="flex shrink-0 items-center gap-1.5">
            <span
              className={`rounded-full px-1.5 py-0.5 text-[11px] font-extrabold tabular-nums leading-none ${
                isCategoryActive
                  ? 'bg-blue-100 text-blue-800'
                  : 'bg-slate-100 text-slate-600'
              }`}
            >
              {isCategoryActive ? (activeOption?.count ?? 0) : totalCount}
            </span>
            {!isCategoryActive && (
              <ChevronDown
                className={`h-4 w-4 shrink-0 text-slate-400 transition-transform duration-150 ${
                  open ? 'rotate-180' : ''
                }`}
              />
            )}
          </span>
        </button>

        {isCategoryActive && (
          <div className="flex shrink-0 items-center gap-0.5 pr-1.5">
            <button
              type="button"
              aria-label="Bỏ lọc danh mục"
              title="Bỏ lọc danh mục"
              onClick={(e) => {
                e.stopPropagation();
                onChange('ALL');
                setOpen(false);
              }}
              className="flex h-6 w-6 items-center justify-center rounded-md text-blue-600 transition hover:bg-blue-200/70 hover:text-blue-900"
            >
              <X className="h-3.5 w-3.5" />
            </button>
            <button
              type="button"
              tabIndex={-1}
              aria-label="Mở danh sách danh mục"
              onClick={() => setOpen((prev) => !prev)}
              className="flex h-6 w-5 items-center justify-center rounded-md text-blue-600 transition hover:bg-blue-200/70"
            >
              <ChevronDown
                className={`h-4 w-4 transition-transform duration-150 ${
                  open ? 'rotate-180' : ''
                }`}
              />
            </button>
          </div>
        )}
      </div>

      {quickCount !== undefined && (
        <button
          type="button"
          onClick={() => {
            setOpen(false);
            onChange(value === 'QUICK' ? 'ALL' : 'QUICK');
          }}
          aria-pressed={value === 'QUICK'}
          className={`flex shrink-0 min-h-[40px] items-center gap-1 whitespace-nowrap rounded-xl border px-2.5 sm:px-3 py-2 text-xs sm:text-sm font-extrabold transition ${
            value === 'QUICK'
              ? 'border-amber-500 bg-amber-500 text-white shadow-xs'
              : 'border-amber-200 bg-amber-50 text-amber-800 hover:bg-amber-100'
          }`}
        >
          <Zap className="h-3.5 w-3.5 sm:h-4 sm:w-4 shrink-0" />
          <span>Bán nhanh</span>
          {quickCount > 0 && (
            <span
              className={`rounded-full px-1.5 py-0.5 text-[11px] font-extrabold tabular-nums leading-none ${
                value === 'QUICK'
                  ? 'bg-white/25 text-white'
                  : 'bg-amber-200/70 text-amber-900'
              }`}
            >
              {quickCount}
            </span>
          )}
        </button>
      )}

      {portalContent}
    </div>
  );
}
