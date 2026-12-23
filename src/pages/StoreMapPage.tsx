import { forwardRef, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  Camera,
  DoorOpen,
  Edit3,
  Eye,
  Image as ImageIcon,
  Layers,
  LayoutGrid,
  Loader2,
  MapPin,
  Maximize2,
  Minus,
  Package,
  Plus,
  RotateCcw,
  Save,
  Search,
  Snowflake,
  Square,
  Store,
  Trash2,
  Warehouse,
  X,
  ZoomIn,
  type LucideIcon,
} from 'lucide-react';
import {
  daysUntilExpiry,
  formatQty,
  formatVND,
} from '../../shared/format.ts';
import {
  buildProductSearchFields,
  filterAndSortByProductSearch,
  type ProductSearchFields,
} from '../../shared/productSearch.ts';
import type {
  MapBlock,
  MapBlockColor,
  MapBlockType,
  ProductPlacement,
  ProductWithDetails,
  StoreMapData,
} from '../../shared/types.ts';
import { api, resolveAssetUrl } from '../api.ts';
import { CameraCaptureModal, canUseLiveCamera } from '../components/CameraCaptureModal.tsx';
import { ImageLightboxModal } from '../components/ImageLightboxModal.tsx';
import { compressImageFileToDataUrl } from '../lib/imageUpload.ts';

export interface ProductLocationInfo {
  blockId: string;
  blockCode: string;
  blockName: string;
  tier: number;
  slotNote: string;
}

interface StoreMapPageProps {
  storeMap: StoreMapData;
  products: ProductWithDetails[];
  highlightProductId?: string | null;
  onClearHighlight?: () => void;
  onMapUpdated: (next: StoreMapData) => void;
  onProductUpdated: (updated: ProductWithDetails) => void;
  onToast: (msg: string) => void;
}

interface BlockTypeMeta {
  type: MapBlockType;
  label: string;
  icon: LucideIcon;
  defaultW: number;
  defaultH: number;
  defaultTiers: number;
  defaultColor: MapBlockColor;
  codePrefix: string;
}

const BLOCK_TYPES: BlockTypeMeta[] = [
  {
    type: 'shelf',
    label: 'Kệ hàng',
    icon: Layers,
    defaultW: 4,
    defaultH: 2,
    defaultTiers: 3,
    defaultColor: 'blue',
    codePrefix: 'K',
  },
  {
    type: 'fridge',
    label: 'Tủ lạnh',
    icon: Snowflake,
    defaultW: 3,
    defaultH: 2,
    defaultTiers: 4,
    defaultColor: 'sky',
    codePrefix: 'TL',
  },
  {
    type: 'counter',
    label: 'Quầy thu ngân',
    icon: Store,
    defaultW: 4,
    defaultH: 2,
    defaultTiers: 1,
    defaultColor: 'emerald',
    codePrefix: 'Q',
  },
  {
    type: 'table',
    label: 'Bàn trưng bày',
    icon: LayoutGrid,
    defaultW: 3,
    defaultH: 2,
    defaultTiers: 2,
    defaultColor: 'amber',
    codePrefix: 'B',
  },
  {
    type: 'storage',
    label: 'Kho sau',
    icon: Warehouse,
    defaultW: 4,
    defaultH: 3,
    defaultTiers: 2,
    defaultColor: 'purple',
    codePrefix: 'KHO',
  },
  {
    type: 'entrance',
    label: 'Lối vào',
    icon: DoorOpen,
    defaultW: 3,
    defaultH: 1,
    defaultTiers: 0,
    defaultColor: 'rose',
    codePrefix: 'LV',
  },
  {
    type: 'wall',
    label: 'Vách ngăn',
    icon: Square,
    defaultW: 4,
    defaultH: 1,
    defaultTiers: 0,
    defaultColor: 'slate',
    codePrefix: 'VN',
  },
];

const BLOCK_TYPE_MAP = new Map<MapBlockType, BlockTypeMeta>(
  BLOCK_TYPES.map((t) => [t.type, t])
);

const BLOCK_COLORS: Record<
  MapBlockColor,
  {
    label: string;
    bg: string;
    border: string;
    text: string;
    badge: string;
    swatch: string;
  }
> = {
  blue: {
    label: 'Xanh dương',
    bg: 'bg-blue-50/90',
    border: 'border-blue-300',
    text: 'text-blue-950',
    badge: 'bg-blue-600 text-white',
    swatch: 'bg-blue-500',
  },
  emerald: {
    label: 'Xanh lá',
    bg: 'bg-emerald-50/90',
    border: 'border-emerald-300',
    text: 'text-emerald-950',
    badge: 'bg-emerald-600 text-white',
    swatch: 'bg-emerald-500',
  },
  amber: {
    label: 'Vàng cam',
    bg: 'bg-amber-50/90',
    border: 'border-amber-300',
    text: 'text-amber-950',
    badge: 'bg-amber-600 text-white',
    swatch: 'bg-amber-500',
  },
  sky: {
    label: 'Xanh trời',
    bg: 'bg-sky-50/90',
    border: 'border-sky-300',
    text: 'text-sky-950',
    badge: 'bg-sky-600 text-white',
    swatch: 'bg-sky-500',
  },
  purple: {
    label: 'Tím',
    bg: 'bg-purple-50/90',
    border: 'border-purple-300',
    text: 'text-purple-950',
    badge: 'bg-purple-600 text-white',
    swatch: 'bg-purple-500',
  },
  rose: {
    label: 'Đỏ hồng',
    bg: 'bg-rose-50/90',
    border: 'border-rose-300',
    text: 'text-rose-950',
    badge: 'bg-rose-600 text-white',
    swatch: 'bg-rose-500',
  },
  slate: {
    label: 'Xám',
    bg: 'bg-slate-200/80',
    border: 'border-slate-400',
    text: 'text-slate-800',
    badge: 'bg-slate-700 text-white',
    swatch: 'bg-slate-500',
  },
};

const COLOR_KEYS: MapBlockColor[] = [
  'blue',
  'emerald',
  'amber',
  'sky',
  'purple',
  'rose',
  'slate',
];

const GRID_PRESETS = [
  { cols: 20, rows: 14 },
  { cols: 24, rows: 16 },
  { cols: 30, rows: 20 },
];

const BASE_CELL = 36;
const MIN_ZOOM = 0.35;
const MAX_ZOOM = 1.6;
const ZOOM_STEP = 0.2;
const TAP_THRESHOLD_PX = 5;

interface DragState {
  blockId: string;
  kind: 'move' | 'resize';
  pointerId: number;
  startClientX: number;
  startClientY: number;
  origX: number;
  origY: number;
  origW: number;
  origH: number;
  curX: number;
  curY: number;
  curW: number;
  curH: number;
}

function clamp(val: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, val));
}

function generateNextCode(type: MapBlockType, blocks: MapBlock[]): string {
  const meta = BLOCK_TYPE_MAP.get(type);
  const prefix = meta?.codePrefix || 'K';
  const existing = new Set(blocks.map((b) => b.code.toUpperCase()));
  for (let i = 1; i <= 999; i += 1) {
    const candidate = `${prefix}${i}`;
    if (!existing.has(candidate)) return candidate;
  }
  return `${prefix}${blocks.length + 1}`;
}

export function StoreMapPage({
  storeMap,
  products,
  highlightProductId = null,
  onClearHighlight,
  onMapUpdated,
  onProductUpdated,
  onToast,
}: StoreMapPageProps) {
  const [mode, setMode] = useState<'view' | 'edit'>('view');
  const [zoom, setZoom] = useState(1);
  const [selectedBlockId, setSelectedBlockId] = useState<string | null>(null);
  const [openBlockModal, setOpenBlockModal] = useState(false);
  const [modalTab, setModalTab] = useState<'products' | 'properties'>('products');
  const [unplacedModalOpen, setUnplacedModalOpen] = useState(false);
  const [lightbox, setLightbox] = useState<{
    url: string;
    title: string;
    subtitle?: string;
  } | null>(null);

  const [activeHighlightId, setActiveHighlightId] = useState<string | null>(
    highlightProductId
  );

  const [searchQuery, setSearchQuery] = useState('');
  const [searchOpen, setSearchOpen] = useState(false);
  const [unplacedSearch, setUnplacedSearch] = useState('');

  const [gridColsDraft, setGridColsDraft] = useState(String(storeMap.config.cols));
  const [gridRowsDraft, setGridRowsDraft] = useState(String(storeMap.config.rows));
  const [savingConfig, setSavingConfig] = useState(false);
  const [seeding, setSeeding] = useState(false);
  const [creatingBlock, setCreatingBlock] = useState(false);

  const [dragState, setDragState] = useState<DragState | null>(null);
  const dragRef = useRef<DragState | null>(null);
  const canvasContainerRef = useRef<HTMLDivElement>(null);
  const searchBoxRef = useRef<HTMLDivElement>(null);
  const highlightedCardRef = useRef<HTMLDivElement | null>(null);
  const lastHandledHighlightRef = useRef<string | null>(null);

  const cellPx = Math.round(BASE_CELL * zoom);

  const fitToScreen = useCallback(() => {
    const el = canvasContainerRef.current;
    if (!el) return;
    const w = el.clientWidth;
    const isNarrow = typeof window !== 'undefined' && window.innerWidth < 768;
    const parentH = el.parentElement?.clientHeight || 0;
    const h =
      isNarrow && parentH > 0
        ? Math.max(220, Math.round(parentH * 0.48))
        : el.clientHeight;
    if (w <= 0 || h <= 0) return;
    const pad = typeof window !== 'undefined' && window.innerWidth < 640 ? 20 : 36;
    const rawZoom = Math.min(
      (w - pad) / (storeMap.config.cols * BASE_CELL),
      (h - pad) / (storeMap.config.rows * BASE_CELL)
    );
    const nextZoom = Math.round(clamp(rawZoom, MIN_ZOOM, 1.0) * 100) / 100;
    setZoom(nextZoom);
  }, [storeMap.config.cols, storeMap.config.rows]);

  const hasBlocks = storeMap.blocks.length > 0;
  useEffect(() => {
    if (!hasBlocks) return;
    if (typeof window === 'undefined' || window.innerWidth >= 768) return;
    const raf = window.requestAnimationFrame(() => {
      fitToScreen();
    });
    return () => window.cancelAnimationFrame(raf);
  }, [hasBlocks, fitToScreen]);

  useEffect(() => {
    setGridColsDraft(String(storeMap.config.cols));
    setGridRowsDraft(String(storeMap.config.rows));
  }, [storeMap.config.cols, storeMap.config.rows]);

  useEffect(() => {
    const onDocMouseDown = (e: MouseEvent) => {
      if (searchBoxRef.current && !searchBoxRef.current.contains(e.target as Node)) {
        setSearchOpen(false);
      }
    };
    document.addEventListener('mousedown', onDocMouseDown);
    return () => document.removeEventListener('mousedown', onDocMouseDown);
  }, []);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      const target = e.target as HTMLElement | null;
      if (
        target &&
        (target.tagName === 'INPUT' ||
          target.tagName === 'TEXTAREA' ||
          target.tagName === 'SELECT')
      ) {
        return;
      }
      if (lightbox) {
        setLightbox(null);
        return;
      }
      if (openBlockModal) {
        setOpenBlockModal(false);
        return;
      }
      if (unplacedModalOpen) {
        setUnplacedModalOpen(false);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [lightbox, openBlockModal, unplacedModalOpen]);

  const productById = useMemo(() => {
    const map = new Map<string, ProductWithDetails>();
    for (const p of products) map.set(p.id, p);
    return map;
  }, [products]);

  const blockById = useMemo(() => {
    const map = new Map<string, MapBlock>();
    for (const b of storeMap.blocks) map.set(b.id, b);
    return map;
  }, [storeMap.blocks]);

  const shelfBlocks = useMemo(
    () => storeMap.blocks.filter((b) => b.tiers > 0),
    [storeMap.blocks]
  );

  const placementsByBlock = useMemo(() => {
    const map = new Map<string, ProductPlacement[]>();
    for (const pl of storeMap.placements) {
      const list = map.get(pl.block_id) || [];
      list.push(pl);
      map.set(pl.block_id, list);
    }
    for (const [k, list] of map) {
      list.sort(
        (a, b) => a.sort_order - b.sort_order || a.created_at.localeCompare(b.created_at)
      );
      map.set(k, list);
    }
    return map;
  }, [storeMap.placements]);

  const locationsByProduct = useMemo(() => {
    const map = new Map<string, ProductLocationInfo[]>();
    for (const pl of storeMap.placements) {
      const block = blockById.get(pl.block_id);
      if (!block) continue;
      const list = map.get(pl.product_id) || [];
      list.push({
        blockId: block.id,
        blockCode: block.code,
        blockName: block.name,
        tier: pl.tier,
        slotNote: pl.slot_note,
      });
      map.set(pl.product_id, list);
    }
    for (const [k, list] of map) {
      list.sort((a, b) => a.blockCode.localeCompare(b.blockCode) || a.tier - b.tier);
      map.set(k, list);
    }
    return map;
  }, [storeMap.placements, blockById]);

  const placedProductIds = useMemo(() => {
    const set = new Set<string>();
    for (const pl of storeMap.placements) {
      if (blockById.has(pl.block_id) && productById.has(pl.product_id)) {
        set.add(pl.product_id);
      }
    }
    return set;
  }, [storeMap.placements, blockById, productById]);

  const productSearchFieldsById = useMemo(() => {
    const map = new Map<string, ProductSearchFields>();
    for (const p of products) {
      map.set(p.id, buildProductSearchFields(p));
    }
    return map;
  }, [products]);

  const unplacedProducts = useMemo(() => {
    const unplaced = products.filter((p) => !placedProductIds.has(p.id));
    return filterAndSortByProductSearch(
      unplaced,
      (p) => productSearchFieldsById.get(p.id) ?? buildProductSearchFields(p),
      unplacedSearch
    );
  }, [products, productSearchFieldsById, placedProductIds, unplacedSearch]);

  const totalUnplacedCount = useMemo(
    () => products.filter((p) => !placedProductIds.has(p.id)).length,
    [products, placedProductIds]
  );

  useEffect(() => {
    if (selectedBlockId && !blockById.has(selectedBlockId)) {
      setSelectedBlockId(null);
      setOpenBlockModal(false);
    }
  }, [selectedBlockId, blockById]);

  useEffect(() => {
    if (!highlightProductId) {
      lastHandledHighlightRef.current = null;
      return;
    }
    if (lastHandledHighlightRef.current === highlightProductId) return;
    lastHandledHighlightRef.current = highlightProductId;

    setActiveHighlightId(highlightProductId);
    const locs = locationsByProduct.get(highlightProductId);
    if (locs && locs.length > 0) {
      setSelectedBlockId(locs[0].blockId);
      setModalTab('products');
      setOpenBlockModal(true);
    } else {
      setOpenBlockModal(false);
    }
  }, [highlightProductId, locationsByProduct]);

  useEffect(() => {
    if (!activeHighlightId || !openBlockModal || modalTab !== 'products') return;
    const t = window.setTimeout(() => {
      highlightedCardRef.current?.scrollIntoView({
        behavior: 'smooth',
        block: 'nearest',
      });
    }, 80);
    return () => window.clearTimeout(t);
  }, [activeHighlightId, selectedBlockId, openBlockModal, modalTab]);

  const searchResults = useMemo(() => {
    return filterAndSortByProductSearch(
      products,
      (p) => productSearchFieldsById.get(p.id) ?? buildProductSearchFields(p),
      searchQuery
    ).slice(0, 12);
  }, [products, productSearchFieldsById, searchQuery]);

  const highlightedProduct = activeHighlightId
    ? productById.get(activeHighlightId) || null
    : null;
  const highlightedLocations = activeHighlightId
    ? locationsByProduct.get(activeHighlightId) || []
    : [];

  const selectedBlock = selectedBlockId ? blockById.get(selectedBlockId) || null : null;

  const openBlock = (blockId: string, tab: 'products' | 'properties') => {
    setSelectedBlockId(blockId);
    setModalTab(tab);
    setOpenBlockModal(true);
  };

  const handleSelectSearchProduct = (product: ProductWithDetails) => {
    setActiveHighlightId(product.id);
    setSearchQuery(product.name);
    setSearchOpen(false);
    const locs = locationsByProduct.get(product.id);
    if (locs && locs.length > 0) {
      openBlock(locs[0].blockId, 'products');
    } else {
      setOpenBlockModal(false);
    }
  };

  const clearHighlight = () => {
    setActiveHighlightId(null);
    lastHandledHighlightRef.current = null;
    onClearHighlight?.();
  };

  const handleApplyGridSize = async (cols: number, rows: number) => {
    const safeCols = clamp(Math.round(cols) || storeMap.config.cols, 10, 60);
    const safeRows = clamp(Math.round(rows) || storeMap.config.rows, 8, 40);
    setSavingConfig(true);
    try {
      const updatedConfig = await api.updateMapConfig({ cols: safeCols, rows: safeRows });
      onMapUpdated({ ...storeMap, config: updatedConfig });
      onToast(`Đã cập nhật lưới sơ đồ ${updatedConfig.cols}×${updatedConfig.rows}.`);
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Không thể cập nhật kích thước lưới.');
    } finally {
      setSavingConfig(false);
    }
  };

  const handleSeedSample = async (force: boolean) => {
    if (
      force &&
      !window.confirm(
        'Tạo lại sơ đồ mẫu sẽ thay thế toàn bộ các kệ và vị trí xếp hàng hiện tại. Tiếp tục?'
      )
    ) {
      return;
    }
    setSeeding(true);
    try {
      const next = await api.seedSampleMap(force);
      onMapUpdated(next);
      setSelectedBlockId(null);
      setOpenBlockModal(false);
      onToast(force ? 'Đã tạo lại sơ đồ mẫu.' : 'Đã tạo sơ đồ cửa hàng mẫu.');
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Không thể tạo sơ đồ mẫu.');
    } finally {
      setSeeding(false);
    }
  };

  const handleAddBlock = async (type: MapBlockType) => {
    const meta = BLOCK_TYPE_MAP.get(type);
    if (!meta || creatingBlock) return;
    setCreatingBlock(true);
    try {
      const code = generateNextCode(type, storeMap.blocks);
      const count = storeMap.blocks.length;
      const w = Math.min(meta.defaultW, storeMap.config.cols);
      const h = Math.min(meta.defaultH, storeMap.config.rows);
      const x = clamp(
        (count * 2) % Math.max(1, storeMap.config.cols - w + 1),
        0,
        Math.max(0, storeMap.config.cols - w)
      );
      const y = clamp(
        Math.floor((count * 2) / Math.max(1, storeMap.config.cols)) * 2,
        0,
        Math.max(0, storeMap.config.rows - h)
      );

      const created = await api.createMapBlock({
        name: `${meta.label} ${code}`,
        code,
        type,
        x,
        y,
        w,
        h,
        tiers: meta.defaultTiers,
        color: meta.defaultColor,
        note: '',
      });
      onMapUpdated({
        ...storeMap,
        blocks: [...storeMap.blocks, created],
      });
      openBlock(created.id, 'properties');
      onToast(`Đã thêm ${created.name}.`);
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Không thể thêm khối mới.');
    } finally {
      setCreatingBlock(false);
    }
  };

  const handleBlockPointerDown = (
    e: React.PointerEvent<HTMLDivElement>,
    block: MapBlock
  ) => {
    if (e.button !== 0 && e.pointerType === 'mouse') return;
    setSelectedBlockId(block.id);

    if (mode !== 'edit') return;

    const targetEl = e.target as HTMLElement | null;
    const isResize = Boolean(targetEl?.closest('[data-resize-handle="true"]'));

    e.stopPropagation();
    const state: DragState = {
      blockId: block.id,
      kind: isResize ? 'resize' : 'move',
      pointerId: e.pointerId,
      startClientX: e.clientX,
      startClientY: e.clientY,
      origX: block.x,
      origY: block.y,
      origW: block.w,
      origH: block.h,
      curX: block.x,
      curY: block.y,
      curW: block.w,
      curH: block.h,
    };
    dragRef.current = state;
    setDragState(state);
    try {
      e.currentTarget.setPointerCapture(e.pointerId);
    } catch {
      // Ignore pointer capture errors
    }
  };

  const handleBlockPointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    const st = dragRef.current;
    if (!st || st.pointerId !== e.pointerId) return;

    const dxCells = Math.round((e.clientX - st.startClientX) / cellPx);
    const dyCells = Math.round((e.clientY - st.startClientY) / cellPx);

    let nextX = st.origX;
    let nextY = st.origY;
    let nextW = st.origW;
    let nextH = st.origH;

    if (st.kind === 'move') {
      nextX = clamp(st.origX + dxCells, 0, Math.max(0, storeMap.config.cols - st.origW));
      nextY = clamp(st.origY + dyCells, 0, Math.max(0, storeMap.config.rows - st.origH));
    } else {
      nextW = clamp(st.origW + dxCells, 1, Math.max(1, storeMap.config.cols - st.origX));
      nextH = clamp(st.origH + dyCells, 1, Math.max(1, storeMap.config.rows - st.origY));
    }

    if (
      nextX !== st.curX ||
      nextY !== st.curY ||
      nextW !== st.curW ||
      nextH !== st.curH
    ) {
      const updated: DragState = {
        ...st,
        curX: nextX,
        curY: nextY,
        curW: nextW,
        curH: nextH,
      };
      dragRef.current = updated;
      setDragState(updated);
    }
  };

  const handleBlockPointerCancel = (e: React.PointerEvent<HTMLDivElement>) => {
    const st = dragRef.current;
    if (!st || st.pointerId !== e.pointerId) return;
    dragRef.current = null;
    setDragState(null);
    try {
      e.currentTarget.releasePointerCapture(e.pointerId);
    } catch {
      // Already released
    }
  };

  const handleBlockPointerUp = async (e: React.PointerEvent<HTMLDivElement>) => {
    const st = dragRef.current;
    if (!st || st.pointerId !== e.pointerId) return;
    dragRef.current = null;
    setDragState(null);
    try {
      e.currentTarget.releasePointerCapture(e.pointerId);
    } catch {
      // Already released
    }

    const moveDist = Math.hypot(
      e.clientX - st.startClientX,
      e.clientY - st.startClientY
    );
    const changed =
      st.curX !== st.origX ||
      st.curY !== st.origY ||
      st.curW !== st.origW ||
      st.curH !== st.origH;

    if (!changed) {
      if (st.kind === 'move' && moveDist < TAP_THRESHOLD_PX) {
        openBlock(st.blockId, 'properties');
      }
      return;
    }

    const prevMap = storeMap;
    const patch =
      st.kind === 'move'
        ? { x: st.curX, y: st.curY }
        : { w: st.curW, h: st.curH };

    onMapUpdated({
      ...storeMap,
      blocks: storeMap.blocks.map((b) =>
        b.id === st.blockId ? { ...b, ...patch } : b
      ),
    });

    try {
      const saved = await api.updateMapBlock(st.blockId, patch);
      onMapUpdated({
        ...prevMap,
        blocks: prevMap.blocks.map((b) => (b.id === saved.id ? saved : b)),
      });
    } catch (err) {
      onMapUpdated(prevMap);
      onToast(err instanceof Error ? err.message : 'Không thể lưu vị trí khối.');
    }
  };

  const canvasWidth = storeMap.config.cols * cellPx;
  const canvasHeight = storeMap.config.rows * cellPx;

  return (
    <div className="flex flex-1 min-h-0 w-full flex-col gap-1.5 sm:gap-2.5">
      {/* Top Toolbar */}
      <div className="pos-card shrink-0 rounded-2xl p-2 sm:p-2.5 space-y-1.5 sm:space-y-2">
        <div className="flex flex-col gap-1.5 sm:gap-2 xl:flex-row xl:items-center xl:justify-between">
          {/* Row 1: Search Product + Unplaced */}
          <div className="flex items-center gap-1.5 sm:gap-2 min-w-0 xl:flex-1">
            <div ref={searchBoxRef} className="relative min-w-0 flex-1 sm:max-w-md">
              <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
              <input
                type="text"
                value={searchQuery}
                onFocus={() => setSearchOpen(true)}
                onChange={(e) => {
                  setSearchQuery(e.target.value);
                  setSearchOpen(true);
                }}
                placeholder="Tìm sản phẩm trên sơ đồ..."
                className="w-full rounded-xl border border-slate-300 bg-white py-1.5 sm:py-2 pl-9 pr-8 text-xs sm:text-sm font-semibold text-slate-900 focus:border-blue-600 focus:outline-none focus:ring-2 focus:ring-blue-600/15"
              />
              {searchQuery && (
                <button
                  type="button"
                  onClick={() => {
                    setSearchQuery('');
                    setSearchOpen(false);
                  }}
                  className="absolute right-2 top-1/2 -translate-y-1/2 rounded-md p-1 text-slate-400 hover:bg-slate-100 hover:text-slate-700"
                >
                  <X className="h-3.5 w-3.5" />
                </button>
              )}

              {searchOpen && (
                <div className="pos-scroll absolute left-0 right-0 top-full z-40 mt-1.5 max-h-80 overflow-y-auto rounded-xl border border-slate-200 bg-white p-1.5 shadow-xl">
                  {searchResults.length === 0 ? (
                    <div className="px-3 py-4 text-center text-xs font-semibold text-slate-500">
                      Không tìm thấy sản phẩm phù hợp
                    </div>
                  ) : (
                    searchResults.map((p) => {
                      const locs = locationsByProduct.get(p.id) || [];
                      const imgSrc = resolveAssetUrl(p.image_url);
                      return (
                        <button
                          key={p.id}
                          type="button"
                          onClick={() => handleSelectSearchProduct(p)}
                          className="flex w-full items-center gap-2.5 rounded-lg px-2.5 py-2 text-left transition hover:bg-blue-50"
                        >
                          {imgSrc ? (
                            <img
                              src={imgSrc}
                              alt={p.name}
                              title="Bấm để xem ảnh lớn"
                              onClick={(e) => {
                                e.stopPropagation();
                                setLightbox({
                                  url: imgSrc,
                                  title: p.name,
                                  subtitle: `${formatVND(p.sell_price)} / ${p.base_unit}`,
                                });
                              }}
                              className="h-9 w-9 shrink-0 cursor-zoom-in rounded-lg border border-slate-200 object-cover transition hover:ring-2 hover:ring-blue-400"
                              loading="lazy"
                            />
                          ) : (
                            <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg border border-slate-200 bg-slate-50 text-slate-400">
                              <Package className="h-4 w-4" />
                            </div>
                          )}
                          <div className="min-w-0 flex-1">
                            <div className="truncate text-sm font-bold text-slate-900">
                              {p.name}
                            </div>
                            <div className="text-xs font-bold text-blue-700 tabular-nums">
                              {formatVND(p.sell_price)}
                            </div>
                          </div>
                          {locs.length > 0 ? (
                            <span className="shrink-0 rounded-md bg-blue-100 px-2 py-0.5 text-[0.6875rem] font-extrabold text-blue-800">
                              {locs[0].blockCode} • T{locs[0].tier}
                              {locs.length > 1 ? ` +${locs.length - 1}` : ''}
                            </span>
                          ) : (
                            <span className="shrink-0 rounded-md bg-slate-100 px-2 py-0.5 text-[0.6875rem] font-bold text-slate-500">
                              Chưa xếp
                            </span>
                          )}
                        </button>
                      );
                    })
                  )}
                </div>
              )}
            </div>

            <button
              type="button"
              onClick={() => setUnplacedModalOpen(true)}
              title="Sản phẩm chưa xếp kệ"
              className={`shrink-0 flex items-center gap-1 sm:gap-1.5 rounded-xl border px-2.5 py-1.5 sm:px-3 sm:py-2 text-xs font-extrabold transition ${
                totalUnplacedCount > 0
                  ? 'border-amber-300 bg-amber-50 text-amber-900 hover:bg-amber-100'
                  : 'border-slate-200 bg-white text-slate-700 hover:bg-slate-50'
              }`}
            >
              <Package className="h-3.5 w-3.5" />
              <span className="hidden sm:inline">Chưa xếp</span>
              <span className="tabular-nums">({totalUnplacedCount})</span>
            </button>
          </div>

          {/* Row 2: Mode Toggle + Zoom Bar */}
          <div className="flex items-center justify-between gap-1.5 sm:gap-2 xl:shrink-0">
            <div className="flex rounded-xl border border-slate-200 bg-slate-100 p-0.5">
              <button
                type="button"
                onClick={() => setMode('view')}
                className={`flex items-center gap-1 sm:gap-1.5 rounded-lg px-2.5 sm:px-3 py-1.5 text-xs font-extrabold transition ${
                  mode === 'view'
                    ? 'bg-blue-600 text-white shadow-xs'
                    : 'text-slate-600 hover:bg-white hover:text-slate-900'
                }`}
              >
                <Eye className="h-3.5 w-3.5" />
                <span className="sm:hidden">Xem</span>
                <span className="hidden sm:inline">Xem &amp; Xếp hàng</span>
              </button>
              <button
                type="button"
                onClick={() => setMode('edit')}
                className={`flex items-center gap-1 sm:gap-1.5 rounded-lg px-2.5 sm:px-3 py-1.5 text-xs font-extrabold transition ${
                  mode === 'edit'
                    ? 'bg-blue-600 text-white shadow-xs'
                    : 'text-slate-600 hover:bg-white hover:text-slate-900'
                }`}
              >
                <Edit3 className="h-3.5 w-3.5" />
                <span className="sm:hidden">Sửa</span>
                <span className="hidden sm:inline">Sửa sơ đồ</span>
              </button>
            </div>

            <div className="flex items-center rounded-xl border border-slate-200 bg-white px-0.5 py-0.5">
              <button
                type="button"
                onClick={() =>
                  setZoom((z) =>
                    clamp(Math.round((z - ZOOM_STEP) * 100) / 100, MIN_ZOOM, MAX_ZOOM)
                  )
                }
                disabled={zoom <= MIN_ZOOM}
                title="Thu nhỏ"
                className="rounded-lg p-1.5 text-slate-600 hover:bg-slate-100 disabled:opacity-40"
              >
                <Minus className="h-3.5 w-3.5" />
              </button>
              <span className="min-w-[2.5rem] sm:min-w-[3rem] text-center text-xs font-extrabold text-slate-700 tabular-nums">
                {Math.round(zoom * 100)}%
              </span>
              <button
                type="button"
                onClick={() =>
                  setZoom((z) =>
                    clamp(Math.round((z + ZOOM_STEP) * 100) / 100, MIN_ZOOM, MAX_ZOOM)
                  )
                }
                disabled={zoom >= MAX_ZOOM}
                title="Phóng to"
                className="rounded-lg p-1.5 text-slate-600 hover:bg-slate-100 disabled:opacity-40"
              >
                <Plus className="h-3.5 w-3.5" />
              </button>
              <button
                type="button"
                onClick={fitToScreen}
                title="Vừa màn hình"
                aria-label="Vừa màn hình"
                className="ml-0.5 flex items-center gap-1 rounded-lg border-l border-slate-200 px-2 py-1.5 text-xs font-extrabold text-slate-600 hover:bg-slate-100 hover:text-blue-700"
              >
                <Maximize2 className="h-3.5 w-3.5" />
                <span className="hidden sm:inline">Vừa màn hình</span>
              </button>
            </div>
          </div>
        </div>

        {/* Edit Mode Bar */}
        {mode === 'edit' && (
          <div className="flex flex-wrap items-center justify-between gap-1.5 border-t border-slate-100 pt-1.5 sm:pt-2">
            <button
              type="button"
              disabled={creatingBlock}
              onClick={() => void handleAddBlock('shelf')}
              className="flex shrink-0 items-center gap-1 rounded-lg bg-blue-600 px-2.5 py-1.5 text-xs font-extrabold text-white shadow-xs transition hover:bg-blue-700 disabled:opacity-50"
            >
              {creatingBlock ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin" />
              ) : (
                <Plus className="h-3.5 w-3.5" />
              )}
              Thêm khối
            </button>

            <div className="flex items-center gap-1.5">
              <div className="flex items-center gap-1 rounded-lg border border-slate-200 bg-slate-50 px-1.5 py-1 text-xs sm:px-2">
                <span className="font-bold text-slate-500">Lưới:</span>
                <input
                  type="number"
                  min={10}
                  max={60}
                  value={gridColsDraft}
                  onChange={(e) => setGridColsDraft(e.target.value)}
                  className="w-10 rounded border border-slate-300 bg-white px-1 py-0.5 text-center font-bold tabular-nums sm:w-11"
                />
                <span className="text-slate-400">×</span>
                <input
                  type="number"
                  min={8}
                  max={40}
                  value={gridRowsDraft}
                  onChange={(e) => setGridRowsDraft(e.target.value)}
                  className="w-10 rounded border border-slate-300 bg-white px-1 py-0.5 text-center font-bold tabular-nums sm:w-11"
                />
                <button
                  type="button"
                  disabled={savingConfig}
                  onClick={() =>
                    void handleApplyGridSize(Number(gridColsDraft), Number(gridRowsDraft))
                  }
                  className="ml-0.5 rounded bg-slate-900 px-2 py-0.5 font-bold text-white hover:bg-slate-800 disabled:opacity-50"
                >
                  Lưu
                </button>
                <div className="ml-1 hidden sm:flex items-center gap-1 border-l border-slate-300 pl-1.5">
                  {GRID_PRESETS.map((preset) => (
                    <button
                      key={`${preset.cols}x${preset.rows}`}
                      type="button"
                      disabled={savingConfig}
                      onClick={() => void handleApplyGridSize(preset.cols, preset.rows)}
                      className={`rounded px-1.5 py-0.5 font-bold transition ${
                        storeMap.config.cols === preset.cols &&
                        storeMap.config.rows === preset.rows
                          ? 'bg-blue-600 text-white'
                          : 'text-slate-600 hover:bg-slate-200'
                      }`}
                    >
                      {preset.cols}×{preset.rows}
                    </button>
                  ))}
                </div>
              </div>

              <button
                type="button"
                disabled={seeding}
                onClick={() => void handleSeedSample(true)}
                className="flex shrink-0 items-center gap-1 rounded-lg border border-amber-300 bg-amber-50 px-2 py-1.5 text-xs font-extrabold text-amber-900 transition hover:bg-amber-100 disabled:opacity-50 sm:px-2.5"
              >
                <RotateCcw className="h-3.5 w-3.5" />
                <span className="sm:hidden">Mẫu</span>
                <span className="hidden sm:inline">Tạo lại mẫu</span>
              </button>
            </div>
          </div>
        )}
      </div>

      {/* Highlight Banner */}
      {highlightedProduct && (
        <div
          className={`flex shrink-0 flex-wrap items-center justify-between gap-2 rounded-xl border px-3.5 py-2 text-sm font-bold shadow-xs ${
            highlightedLocations.length > 0
              ? 'border-blue-300 bg-blue-50 text-blue-900'
              : 'border-amber-300 bg-amber-50 text-amber-900'
          }`}
        >
          <div className="flex flex-wrap items-center gap-2">
            <MapPin className="h-4 w-4 shrink-0" />
            <span>
              Đang tìm: <span className="font-extrabold">{highlightedProduct.name}</span>
            </span>
            {highlightedLocations.length > 0 ? (
              <div className="flex flex-wrap items-center gap-1.5">
                <span className="text-blue-500">—</span>
                {highlightedLocations.map((loc, idx) => (
                  <button
                    key={`${loc.blockId}-${loc.tier}-${idx}`}
                    type="button"
                    onClick={() => openBlock(loc.blockId, 'products')}
                    className="rounded-lg bg-blue-600 px-2 py-0.5 text-xs font-extrabold text-white hover:bg-blue-700"
                  >
                    {loc.blockCode} • Tầng {loc.tier}
                  </button>
                ))}
                <button
                  type="button"
                  onClick={() => openBlock(highlightedLocations[0].blockId, 'products')}
                  className="rounded-lg border border-blue-300 bg-white px-2.5 py-0.5 text-xs font-extrabold text-blue-700 hover:bg-blue-100"
                >
                  Mở kệ
                </button>
              </div>
            ) : (
              <span className="text-xs font-semibold text-amber-800">
                — Sản phẩm này chưa được xếp lên kệ nào — bấm vào một kệ hoặc nút &ldquo;Chưa xếp&rdquo; để xếp!
              </span>
            )}
          </div>
          <button
            type="button"
            onClick={clearHighlight}
            title="Bỏ đánh dấu"
            className="rounded-lg p-1 hover:bg-black/10"
          >
            <X className="h-4 w-4" />
          </button>
        </div>
      )}

      {/* Empty State or Full-UI 2D Floor Plan Canvas */}
      {storeMap.blocks.length === 0 ? (
        <div className="pos-card flex flex-1 min-h-0 flex-col items-center justify-center rounded-2xl p-8 text-center">
          <div className="mb-3 flex h-14 w-14 items-center justify-center rounded-2xl bg-blue-50 text-blue-600">
            <Layers className="h-7 w-7" />
          </div>
          <h3 className="text-lg font-extrabold text-slate-900">
            Chưa có sơ đồ cửa hàng
          </h3>
          <p className="mt-1 max-w-md text-sm text-slate-500">
            Tạo nhanh sơ đồ mẫu gồm các kệ hàng, tủ lạnh và quầy thu ngân để bắt đầu xếp sản phẩm, hoặc tự thêm từng khối.
          </p>
          <div className="mt-5 flex flex-wrap items-center justify-center gap-2.5">
            <button
              type="button"
              disabled={seeding}
              onClick={() => void handleSeedSample(false)}
              className="flex items-center gap-1.5 rounded-xl bg-blue-600 px-5 py-2.5 text-sm font-extrabold text-white shadow-sm hover:bg-blue-700 disabled:opacity-50"
            >
              {seeding ? (
                <Loader2 className="h-4 w-4 animate-spin" />
              ) : (
                <Layers className="h-4 w-4" />
              )}
              Tạo sơ đồ mẫu
            </button>
            <button
              type="button"
              disabled={creatingBlock}
              onClick={() => {
                setMode('edit');
                void handleAddBlock('shelf');
              }}
              className="flex items-center gap-1.5 rounded-xl border border-slate-300 bg-white px-5 py-2.5 text-sm font-extrabold text-slate-700 hover:bg-slate-50 disabled:opacity-50"
            >
              <Plus className="h-4 w-4" />
              Thêm khối đầu tiên
            </button>
          </div>
        </div>
      ) : (
        <div className="pos-card flex flex-1 min-h-0 w-full flex-col overflow-hidden rounded-2xl">
          <div className="flex shrink-0 items-center justify-between gap-2 border-b border-slate-200 bg-white px-2.5 py-1.5 sm:px-4 sm:py-2">
            <div className="flex min-w-0 items-center gap-1.5 sm:gap-2 truncate text-[0.6875rem] sm:text-xs font-bold text-slate-600">
              <span className="shrink-0 tabular-nums">
                <span className="hidden sm:inline">Mặt bằng (</span>
                {storeMap.config.cols}×{storeMap.config.rows}
                <span className="hidden sm:inline"> ô)</span>
              </span>
              <span className="shrink-0 text-slate-300">•</span>
              <span className="shrink-0">{storeMap.blocks.length} khối</span>
              <span className="shrink-0 text-slate-300">•</span>
              <span className="shrink-0">{storeMap.placements.length} lượt xếp</span>
              {mode === 'edit' ? (
                <span className="hidden sm:inline truncate rounded-md bg-blue-50 px-2 py-0.5 text-[0.6875rem] font-extrabold text-blue-700">
                  Kéo để di chuyển • Kéo góc dưới-phải để đổi kích thước • Bấm khối để sửa thuộc tính
                </span>
              ) : (
                <span className="hidden sm:inline truncate rounded-md bg-slate-100 px-2 py-0.5 text-[0.6875rem] font-semibold text-slate-600">
                  Bấm vào kệ hoặc tủ để xem ảnh &amp; sản phẩm theo tầng
                </span>
              )}
            </div>

            {selectedBlock && !openBlockModal && (
              <button
                type="button"
                onClick={() =>
                  openBlock(selectedBlock.id, mode === 'edit' ? 'properties' : 'products')
                }
                className="flex shrink-0 items-center gap-1 rounded-lg bg-blue-50 px-2.5 py-1 text-xs font-extrabold text-blue-700 hover:bg-blue-100"
              >
                <span>Mở {selectedBlock.code}</span>
              </button>
            )}
          </div>

          <div
            ref={canvasContainerRef}
            className="pos-scroll bg-[#e8edf5] p-2 sm:p-4 overflow-auto shrink-0 max-h-[52%] md:max-h-none md:flex-1 md:min-h-0"
            onClick={() => {
              setSelectedBlockId(null);
              setOpenBlockModal(false);
            }}
          >
            <div
              className="relative mx-auto rounded-xl border border-slate-300 bg-white shadow-sm select-none"
              style={{
                width: canvasWidth,
                height: canvasHeight,
                backgroundImage:
                  'linear-gradient(to right, rgba(148,163,184,0.22) 1px, transparent 1px), linear-gradient(to bottom, rgba(148,163,184,0.22) 1px, transparent 1px)',
                backgroundSize: `${cellPx}px ${cellPx}px`,
              }}
              onClick={(e) => {
                if (e.target === e.currentTarget) {
                  setSelectedBlockId(null);
                  setOpenBlockModal(false);
                }
              }}
            >
              {storeMap.blocks.map((block) => {
                const meta = BLOCK_TYPE_MAP.get(block.type) || BLOCK_TYPES[0];
                const Icon = meta.icon;
                const theme = BLOCK_COLORS[block.color] || BLOCK_COLORS.blue;
                const blockPlacements = placementsByBlock.get(block.id) || [];
                const isSelected = selectedBlockId === block.id;
                const isDragging = dragState?.blockId === block.id;

                const drawX = isDragging ? dragState.curX : block.x;
                const drawY = isDragging ? dragState.curY : block.y;
                const drawW = isDragging ? dragState.curW : block.w;
                const drawH = isDragging ? dragState.curH : block.h;

                const containsHighlight = Boolean(
                  activeHighlightId &&
                    blockPlacements.some((pl) => pl.product_id === activeHighlightId)
                );

                const hasAlert = blockPlacements.some((pl) => {
                  const p = productById.get(pl.product_id);
                  if (!p) return false;
                  const d = daysUntilExpiry(p.nearest_expiry_date);
                  return p.current_stock <= p.min_stock || (d !== null && d <= 30);
                });

                const blockImgSrc = resolveAssetUrl(block.image_url);
                const blockPxW = drawW * cellPx;
                const blockPxH = drawH * cellPx;
                const isTiny = zoom < 0.6 || blockPxH < 48 || blockPxW < 64;
                const isCompact = drawH <= 1 || drawW <= 1;

                return (
                  <div
                    key={block.id}
                    onPointerDown={(e) => handleBlockPointerDown(e, block)}
                    onPointerMove={handleBlockPointerMove}
                    onPointerUp={(e) => void handleBlockPointerUp(e)}
                    onPointerCancel={handleBlockPointerCancel}
                    onClick={(e) => {
                      e.stopPropagation();
                      if (mode === 'view') {
                        openBlock(block.id, 'products');
                      }
                    }}
                    style={{
                      left: drawX * cellPx,
                      top: drawY * cellPx,
                      width: blockPxW,
                      height: blockPxH,
                      touchAction: mode === 'edit' ? 'none' : 'auto',
                    }}
                    className={`group absolute flex flex-col overflow-hidden border-2 transition-shadow ${
                      isTiny
                        ? 'items-center justify-center rounded-lg p-0.5 text-center'
                        : 'justify-between rounded-xl p-1.5'
                    } ${
                      theme.bg
                    } ${theme.border} ${theme.text} ${
                      mode === 'edit' ? 'cursor-move' : 'cursor-pointer'
                    } ${
                      containsHighlight
                        ? 'ring-4 ring-blue-500/80 shadow-lg z-20 animate-pulse'
                        : isSelected
                          ? 'ring-2 ring-blue-600 shadow-md z-10'
                          : 'hover:shadow-md'
                    } ${isDragging ? 'opacity-90 shadow-xl z-30' : ''}`}
                  >
                    {blockImgSrc && (
                      <>
                        <img
                          src={blockImgSrc}
                          alt={block.name}
                          loading="lazy"
                          draggable={false}
                          className="pointer-events-none absolute inset-0 h-full w-full object-cover"
                        />
                        <div className="pointer-events-none absolute inset-0 bg-gradient-to-t from-slate-950/85 via-slate-900/35 to-slate-950/50" />
                      </>
                    )}

                    {isTiny ? (
                      <div className="relative z-10 flex flex-col items-center justify-center gap-0.5 min-w-0 max-w-full">
                        <span
                          className={`inline-flex max-w-full items-center gap-0.5 rounded px-1 py-0.5 text-[0.5625rem] font-extrabold leading-none ${theme.badge}`}
                        >
                          {block.code}
                          {hasAlert && (
                            <span className="h-1.5 w-1.5 shrink-0 rounded-full bg-rose-500 ring-1 ring-white" />
                          )}
                        </span>
                        {blockPlacements.length > 0 && blockPxH >= 38 && (
                          <span
                            className={`text-[0.5625rem] font-extrabold leading-none ${
                              blockImgSrc
                                ? 'rounded bg-slate-900/75 px-1 text-white'
                                : 'text-slate-700'
                            }`}
                          >
                            {blockPlacements.length} SP
                          </span>
                        )}
                      </div>
                    ) : (
                      <>
                    <div className="relative z-10 flex items-start justify-between gap-1 min-w-0">
                      <div className="flex items-center gap-1 min-w-0">
                        <span
                          className={`inline-flex shrink-0 items-center gap-0.5 rounded px-1.5 py-0.5 text-[0.625rem] font-extrabold leading-none ${theme.badge}`}
                        >
                          <Icon className="h-2.5 w-2.5" />
                          {block.code}
                        </span>
                        {hasAlert && (
                          <span
                            title="Có sản phẩm sắp hết hoặc sắp hết hạn"
                            className="h-2 w-2 shrink-0 rounded-full bg-rose-500 ring-2 ring-white"
                          />
                        )}
                      </div>
                      {containsHighlight && (
                        <span className="flex h-5 w-5 shrink-0 items-center justify-center rounded-full bg-blue-600 text-white shadow">
                          <MapPin className="h-3 w-3" />
                        </span>
                      )}
                    </div>

                    {!isCompact ? (
                      <div className="relative z-10 flex min-w-0 flex-1 items-end justify-between gap-1.5 pt-0.5">
                        <div className="flex min-w-0 flex-1 flex-col justify-end gap-1">
                          <div
                            className={`truncate text-xs font-extrabold leading-tight px-0.5 ${
                              blockImgSrc ? 'text-white drop-shadow-xs' : ''
                            }`}
                          >
                            {block.name}
                          </div>
                          <div className="flex flex-wrap items-center gap-1 text-[0.625rem] font-bold">
                            {block.tiers > 0 && (
                              <span
                                className={`rounded px-1.5 py-0.5 ${
                                  blockImgSrc
                                    ? 'bg-slate-900/65 text-white border border-white/25 backdrop-blur-[1px]'
                                    : 'bg-white/80 text-slate-700 border border-black/5'
                                }`}
                              >
                                {block.tiers} tầng
                              </span>
                            )}
                            {blockPlacements.length > 0 && (
                              <span
                                className={`rounded px-1.5 py-0.5 ${
                                  blockImgSrc
                                    ? 'bg-slate-900/65 text-white border border-white/25 backdrop-blur-[1px]'
                                    : 'bg-white/90 text-blue-700 border border-blue-200/70'
                                }`}
                              >
                                {blockPlacements.length} SP
                              </span>
                            )}
                          </div>
                        </div>
                      </div>
                    ) : (
                      <div
                        className={`relative z-10 truncate text-[0.625rem] font-bold leading-none px-0.5 ${
                          blockImgSrc ? 'text-white drop-shadow-xs' : ''
                        }`}
                      >
                        {block.name}
                      </div>
                    )}
                      </>
                    )}

                    {isDragging && (
                      <div className="pointer-events-none absolute right-1 top-1 z-20 rounded bg-slate-900/90 px-1.5 py-0.5 text-[0.625rem] font-bold text-white tabular-nums">
                        {drawX},{drawY} • {drawW}×{drawH}
                      </div>
                    )}

                    {mode === 'edit' && (
                      <div
                        data-resize-handle="true"
                        title="Kéo để đổi kích thước"
                        className="absolute bottom-0 right-0 z-20 flex h-4 w-4 cursor-nwse-resize items-end justify-end rounded-tl-md bg-white/70 p-0.5 text-slate-500 hover:bg-blue-600 hover:text-white"
                      >
                        <span className="block h-2 w-2 border-b-2 border-r-2 border-current" />
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          </div>

          {/* Mobile Quick Block Cards */}
          <div className="flex flex-1 min-h-0 flex-col border-t border-slate-200 bg-white md:hidden">
            <div className="flex shrink-0 items-center justify-between border-b border-slate-100 bg-slate-50/80 px-2.5 py-1.5">
              <span className="text-[0.6875rem] font-extrabold text-slate-600">
                Danh sách khối ({storeMap.blocks.length}) — chạm để mở
              </span>
            </div>
            <div className="pos-scroll grid flex-1 min-h-0 auto-rows-max grid-cols-2 gap-1.5 overflow-y-auto p-2 content-start">
              {storeMap.blocks.map((block) => {
                const meta = BLOCK_TYPE_MAP.get(block.type) || BLOCK_TYPES[0];
                const Icon = meta.icon;
                const theme = BLOCK_COLORS[block.color] || BLOCK_COLORS.blue;
                const blockPlacements = placementsByBlock.get(block.id) || [];
                const isSelected = selectedBlockId === block.id;
                const containsHighlight = Boolean(
                  activeHighlightId &&
                    blockPlacements.some((pl) => pl.product_id === activeHighlightId)
                );
                const hasAlert = blockPlacements.some((pl) => {
                  const p = productById.get(pl.product_id);
                  if (!p) return false;
                  const d = daysUntilExpiry(p.nearest_expiry_date);
                  return p.current_stock <= p.min_stock || (d !== null && d <= 30);
                });
                const blockImgSrc = resolveAssetUrl(block.image_url);

                return (
                  <button
                    key={block.id}
                    type="button"
                    onClick={() =>
                      openBlock(block.id, mode === 'edit' ? 'properties' : 'products')
                    }
                    className={`relative min-h-[4.75rem] shrink-0 overflow-hidden flex flex-col justify-between gap-1 rounded-xl border p-2 text-left transition active:scale-[0.99] ${
                      containsHighlight
                        ? `${theme.bg} border-blue-500 ring-2 ring-blue-500/40 shadow-xs`
                        : isSelected
                          ? `${theme.bg} ${theme.border} ring-1 ring-blue-500`
                          : 'border-slate-200 bg-white hover:border-slate-300'
                    }`}
                  >
                    {blockImgSrc && (
                      <>
                        <img
                          src={blockImgSrc}
                          alt={block.name}
                          loading="lazy"
                          draggable={false}
                          className="pointer-events-none absolute inset-0 h-full w-full object-cover"
                        />
                        <div className="pointer-events-none absolute inset-0 bg-gradient-to-t from-slate-950/85 via-slate-900/50 to-slate-950/45" />
                      </>
                    )}
                    <div className="relative z-10 flex items-center justify-between gap-1 min-w-0">
                      <div className="flex items-center gap-1 min-w-0">
                        <span
                          className={`inline-flex shrink-0 items-center gap-0.5 rounded px-1.5 py-0.5 text-[0.625rem] font-extrabold leading-none ${theme.badge}`}
                        >
                          <Icon className="h-2.5 w-2.5" />
                          {block.code}
                        </span>
                        {hasAlert && (
                          <span
                            title="Có sản phẩm sắp hết hoặc sắp hết hạn"
                            className="h-2 w-2 shrink-0 rounded-full bg-rose-500 ring-1 ring-white/80"
                          />
                        )}
                      </div>
                      {containsHighlight && (
                        <MapPin
                          className={`h-3.5 w-3.5 shrink-0 ${
                            blockImgSrc ? 'text-white drop-shadow-xs' : 'text-blue-600'
                          }`}
                        />
                      )}
                    </div>
                    <div
                      className={`relative z-10 truncate text-xs font-extrabold ${
                        blockImgSrc ? 'text-white drop-shadow-xs' : 'text-slate-900'
                      }`}
                    >
                      {block.name}
                    </div>
                    <div
                      className={`relative z-10 truncate text-[0.6875rem] font-semibold ${
                        blockImgSrc ? 'text-slate-200' : 'text-slate-500'
                      }`}
                    >
                      {block.tiers > 0
                        ? `${block.tiers} tầng • ${blockPlacements.length} SP`
                        : meta.label}
                    </div>
                  </button>
                );
              })}
            </div>
          </div>
        </div>
      )}

      {/* Floating Block Overlay Modal */}
      {openBlockModal && selectedBlock && (
        <div
          className="fixed inset-0 z-50 flex items-end justify-center bg-slate-900/45 backdrop-blur-[2px] p-0 sm:items-center sm:p-5"
          onClick={(e) => {
            if (e.target === e.currentTarget) {
              setOpenBlockModal(false);
            }
          }}
        >
          <div className="flex max-h-[92dvh] w-full max-w-3xl flex-col overflow-hidden rounded-t-2xl rounded-b-none border border-slate-200 bg-white shadow-2xl sm:max-h-[88vh] sm:rounded-2xl">
            <BlockOverlayModalContent
              block={selectedBlock}
              config={storeMap.config}
              modalTab={modalTab}
              onTabChange={setModalTab}
              onClose={() => setOpenBlockModal(false)}
              placements={placementsByBlock.get(selectedBlock.id) || []}
              products={products}
              productById={productById}
              productSearchFieldsById={productSearchFieldsById}
              storeMap={storeMap}
              activeHighlightId={activeHighlightId}
              highlightedCardRef={highlightedCardRef}
              onMapUpdated={onMapUpdated}
              onProductUpdated={onProductUpdated}
              onOpenLightbox={(url, title, subtitle) =>
                setLightbox({ url, title, subtitle })
              }
              onDeleted={() => {
                setSelectedBlockId(null);
                setOpenBlockModal(false);
              }}
              onToast={onToast}
            />
          </div>
        </div>
      )}

      {/* Floating Unplaced Products Modal */}
      {unplacedModalOpen && (
        <UnplacedProductsModal
          totalUnplacedCount={totalUnplacedCount}
          unplacedProducts={unplacedProducts}
          unplacedSearch={unplacedSearch}
          onUnplacedSearchChange={setUnplacedSearch}
          shelfBlocks={shelfBlocks}
          storeMap={storeMap}
          onMapUpdated={onMapUpdated}
          onOpenLightbox={(url, title, subtitle) =>
            setLightbox({ url, title, subtitle })
          }
          onClose={() => setUnplacedModalOpen(false)}
          onToast={onToast}
        />
      )}

      {/* Full-Screen Shelf / Product Photo Lightbox */}
      {lightbox && (
        <ImageLightboxModal
          imageUrl={lightbox.url}
          title={lightbox.title}
          subtitle={lightbox.subtitle}
          onClose={() => setLightbox(null)}
        />
      )}
    </div>
  );
}

function UnplacedProductsModal({
  totalUnplacedCount,
  unplacedProducts,
  unplacedSearch,
  onUnplacedSearchChange,
  shelfBlocks,
  storeMap,
  onMapUpdated,
  onOpenLightbox,
  onClose,
  onToast,
}: {
  totalUnplacedCount: number;
  unplacedProducts: ProductWithDetails[];
  unplacedSearch: string;
  onUnplacedSearchChange: (val: string) => void;
  shelfBlocks: MapBlock[];
  storeMap: StoreMapData;
  onMapUpdated: (next: StoreMapData) => void;
  onOpenLightbox: (url: string, title: string, subtitle?: string) => void;
  onClose: () => void;
  onToast: (msg: string) => void;
}) {
  const [targets, setTargets] = useState<Record<string, { blockId: string; tier: number }>>({});
  const [assigningId, setAssigningId] = useState<string | null>(null);

  const defaultBlock = shelfBlocks[0] || null;
  const shelfBlockById = useMemo(
    () => new Map(shelfBlocks.map((b) => [b.id, b])),
    [shelfBlocks]
  );

  const getTarget = (productId: string) => {
    const existing = targets[productId];
    if (existing && shelfBlockById.has(existing.blockId)) {
      const b = shelfBlockById.get(existing.blockId)!;
      return {
        blockId: b.id,
        tier: clamp(existing.tier, 1, b.tiers),
      };
    }
    return {
      blockId: defaultBlock?.id || '',
      tier: 1,
    };
  };

  const handleAssign = async (product: ProductWithDetails) => {
    const target = getTarget(product.id);
    if (!target.blockId || assigningId) return;
    const block = shelfBlockById.get(target.blockId);
    if (!block) return;

    setAssigningId(product.id);
    try {
      const created = await api.createPlacement({
        product_id: product.id,
        block_id: block.id,
        tier: target.tier,
        slot_note: '',
      });
      onMapUpdated({
        ...storeMap,
        placements: [...storeMap.placements, created],
      });
      onToast(`Đã xếp "${product.name}" vào ${block.code} • Tầng ${target.tier}.`);
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Không thể xếp sản phẩm.');
    } finally {
      setAssigningId(null);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-end justify-center bg-slate-900/45 backdrop-blur-[2px] p-0 sm:items-center sm:p-5"
      onClick={(e) => {
        if (e.target === e.currentTarget) {
          onClose();
        }
      }}
    >
      <div className="flex max-h-[92dvh] w-full max-w-2xl flex-col overflow-hidden rounded-t-2xl rounded-b-none border border-slate-200 bg-white shadow-2xl sm:max-h-[88vh] sm:rounded-2xl">
        <div className="flex items-center justify-between gap-2 border-b border-slate-200 bg-white px-4 py-3">
          <div>
            <h3 className="text-base font-extrabold text-slate-900">
              Sản phẩm chưa xếp kệ ({totalUnplacedCount})
            </h3>
            <p className="text-xs text-slate-500">
              Chọn kệ và tầng để xếp nhanh trực tiếp từ danh sách này.
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            title="Đóng"
            className="rounded-lg p-1.5 text-slate-400 hover:bg-slate-100 hover:text-slate-700"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        <div className="border-b border-slate-200 bg-slate-50/70 p-3">
          <div className="relative">
            <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
            <input
              type="text"
              autoFocus
              value={unplacedSearch}
              onChange={(e) => onUnplacedSearchChange(e.target.value)}
              placeholder="Tìm sản phẩm chưa xếp (tên, SKU, mã vạch)..."
              className="w-full rounded-xl border border-slate-300 bg-white py-2 pl-9 pr-8 text-sm font-semibold focus:border-blue-600 focus:outline-none"
            />
            {unplacedSearch && (
              <button
                type="button"
                onClick={() => onUnplacedSearchChange('')}
                className="absolute right-2 top-1/2 -translate-y-1/2 rounded-md p-1 text-slate-400 hover:bg-slate-100 hover:text-slate-700"
              >
                <X className="h-3.5 w-3.5" />
              </button>
            )}
          </div>
        </div>

        <div className="pos-scroll flex-1 overflow-y-auto p-3 space-y-2">
          {shelfBlocks.length === 0 && (
            <div className="rounded-xl border border-amber-200 bg-amber-50 px-3 py-2 text-xs font-semibold text-amber-900">
              Chưa có khối kệ có tầng nào trên sơ đồ. Hãy tạo kệ hàng trong chế độ &ldquo;Sửa sơ đồ&rdquo; trước khi xếp.
            </div>
          )}

          {unplacedProducts.length === 0 ? (
            <div className="rounded-xl border border-dashed border-slate-300 p-8 text-center text-sm font-semibold text-slate-500">
              {totalUnplacedCount === 0
                ? 'Tất cả sản phẩm đã được xếp lên sơ đồ!'
                : 'Không có sản phẩm phù hợp.'}
            </div>
          ) : (
            unplacedProducts.map((p) => {
              const imgSrc = resolveAssetUrl(p.image_url);
              const target = getTarget(p.id);
              const selectedTargetBlock = shelfBlockById.get(target.blockId) || null;
              const isBusy = assigningId === p.id;

              return (
                <div
                  key={p.id}
                  className="flex flex-wrap items-center gap-2.5 rounded-xl border border-slate-200 bg-white p-2.5 transition hover:border-blue-300"
                >
                  {imgSrc ? (
                    <img
                      src={imgSrc}
                      alt={p.name}
                      title="Bấm để xem ảnh lớn"
                      onClick={(e) => {
                        e.stopPropagation();
                        onOpenLightbox(
                          imgSrc,
                          p.name,
                          `${formatVND(p.sell_price)} / ${p.base_unit}`
                        );
                      }}
                      className="h-11 w-11 shrink-0 cursor-zoom-in rounded-lg border border-slate-200 object-cover transition hover:ring-2 hover:ring-blue-400"
                      loading="lazy"
                    />
                  ) : (
                    <div className="flex h-11 w-11 shrink-0 items-center justify-center rounded-lg border border-slate-200 bg-slate-50 text-slate-400">
                      <ImageIcon className="h-4 w-4" />
                    </div>
                  )}

                  <div className="min-w-[10rem] flex-1">
                    <div className="truncate text-sm font-bold text-slate-900">
                      {p.name}
                    </div>
                    <div className="flex flex-wrap items-center gap-2 text-xs">
                      <span className="font-extrabold text-blue-700 tabular-nums">
                        {formatVND(p.sell_price)}
                      </span>
                      <span className="text-slate-400">
                        Tồn: {formatQty(p.current_stock)} {p.base_unit}
                      </span>
                    </div>
                  </div>

                  {shelfBlocks.length > 0 && selectedTargetBlock && (
                    <div className="flex items-center gap-1.5">
                      <select
                        value={selectedTargetBlock.id}
                        onChange={(e) => {
                          const nextBlockId = e.target.value;
                          const nextBlock = shelfBlockById.get(nextBlockId);
                          setTargets((prev) => ({
                            ...prev,
                            [p.id]: {
                              blockId: nextBlockId,
                              tier: nextBlock
                                ? clamp(target.tier, 1, nextBlock.tiers)
                                : 1,
                            },
                          }));
                        }}
                        className="max-w-[9rem] rounded-lg border border-slate-300 bg-white px-2 py-1.5 text-xs font-bold text-slate-800 focus:border-blue-600 focus:outline-none"
                      >
                        {shelfBlocks.map((b) => (
                          <option key={b.id} value={b.id}>
                            {b.code} - {b.name}
                          </option>
                        ))}
                      </select>

                      <select
                        value={target.tier}
                        onChange={(e) =>
                          setTargets((prev) => ({
                            ...prev,
                            [p.id]: {
                              blockId: selectedTargetBlock.id,
                              tier: Number(e.target.value),
                            },
                          }))
                        }
                        className="rounded-lg border border-slate-300 bg-white px-2 py-1.5 text-xs font-extrabold text-slate-800 focus:border-blue-600 focus:outline-none"
                      >
                        {Array.from(
                          { length: selectedTargetBlock.tiers },
                          (_, i) => i + 1
                        ).map((t) => (
                          <option key={t} value={t}>
                            Tầng {t}
                          </option>
                        ))}
                      </select>

                      <button
                        type="button"
                        disabled={isBusy}
                        onClick={() => void handleAssign(p)}
                        className="flex items-center gap-1 rounded-lg bg-blue-600 px-3 py-1.5 text-xs font-extrabold text-white transition hover:bg-blue-700 disabled:opacity-50"
                      >
                        {isBusy && <Loader2 className="h-3 w-3 animate-spin" />}
                        Xếp
                      </button>
                    </div>
                  )}
                </div>
              );
            })
          )}
        </div>
      </div>
    </div>
  );
}

function BlockOverlayModalContent({
  block,
  config,
  modalTab,
  onTabChange,
  onClose,
  placements,
  products,
  productById,
  productSearchFieldsById,
  storeMap,
  activeHighlightId,
  highlightedCardRef,
  onMapUpdated,
  onProductUpdated,
  onOpenLightbox,
  onDeleted,
  onToast,
}: {
  block: MapBlock;
  config: { cols: number; rows: number };
  modalTab: 'products' | 'properties';
  onTabChange: (tab: 'products' | 'properties') => void;
  onClose: () => void;
  placements: ProductPlacement[];
  products: ProductWithDetails[];
  productById: Map<string, ProductWithDetails>;
  productSearchFieldsById: Map<string, ProductSearchFields>;
  storeMap: StoreMapData;
  activeHighlightId: string | null;
  highlightedCardRef: React.MutableRefObject<HTMLDivElement | null>;
  onMapUpdated: (next: StoreMapData) => void;
  onProductUpdated: (updated: ProductWithDetails) => void;
  onOpenLightbox: (url: string, title: string, subtitle?: string) => void;
  onDeleted: () => void;
  onToast: (msg: string) => void;
}) {
  const meta = BLOCK_TYPE_MAP.get(block.type) || BLOCK_TYPES[0];
  const Icon = meta.icon;
  const theme = BLOCK_COLORS[block.color] || BLOCK_COLORS.blue;
  const blockImgSrc = resolveAssetUrl(block.image_url);

  const [name, setName] = useState(block.name);
  const [code, setCode] = useState(block.code);
  const [type, setType] = useState<MapBlockType>(block.type);
  const [color, setColor] = useState<MapBlockColor>(block.color);
  const [tiers, setTiers] = useState(String(block.tiers));
  const [posX, setPosX] = useState(String(block.x));
  const [posY, setPosY] = useState(String(block.y));
  const [sizeW, setSizeW] = useState(String(block.w));
  const [sizeH, setSizeH] = useState(String(block.h));
  const [note, setNote] = useState(block.note);
  const [savingBlock, setSavingBlock] = useState(false);

  const [uploadingPhoto, setUploadingPhoto] = useState(false);
  const [deletingPhoto, setDeletingPhoto] = useState(false);
  const [cameraOpen, setCameraOpen] = useState(false);
  const blockPhotoInputRef = useRef<HTMLInputElement>(null);
  const blockCameraInputRef = useRef<HTMLInputElement>(null);

  const [pickerTier, setPickerTier] = useState<number | null>(null);
  const [pickerQuery, setPickerQuery] = useState('');
  const [pickerNote, setPickerNote] = useState('');
  const [addingPlacement, setAddingPlacement] = useState(false);

  useEffect(() => {
    setName(block.name);
    setCode(block.code);
    setType(block.type);
    setColor(block.color);
    setTiers(String(block.tiers));
    setPosX(String(block.x));
    setPosY(String(block.y));
    setSizeW(String(block.w));
    setSizeH(String(block.h));
    setNote(block.note);
    setPickerTier(null);
    setPickerQuery('');
    setPickerNote('');
  }, [
    block.id,
    block.name,
    block.code,
    block.type,
    block.color,
    block.tiers,
    block.x,
    block.y,
    block.w,
    block.h,
    block.note,
  ]);

  const uploadBlockPhotoDataUrl = async (dataUrl: string) => {
    setUploadingPhoto(true);
    try {
      const updated = await api.uploadMapBlockImage(block.id, dataUrl);
      onMapUpdated({
        ...storeMap,
        blocks: storeMap.blocks.map((b) => (b.id === updated.id ? updated : b)),
      });
      onToast(`Đã cập nhật ảnh kệ "${block.name}".`);
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Không thể tải ảnh kệ.');
    } finally {
      setUploadingPhoto(false);
    }
  };

  const handleBlockPhotoChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    setUploadingPhoto(true);
    try {
      const dataUrl = await compressImageFileToDataUrl(file, 960, 0.84);
      await uploadBlockPhotoDataUrl(dataUrl);
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Không thể tải ảnh kệ.');
      setUploadingPhoto(false);
    }
  };

  const handleOpenBlockCamera = () => {
    if (canUseLiveCamera()) {
      setCameraOpen(true);
    } else {
      blockCameraInputRef.current?.click();
    }
  };

  const handleDeleteBlockPhoto = async () => {
    if (deletingPhoto || !block.image_url) return;
    setDeletingPhoto(true);
    try {
      const updated = await api.deleteMapBlockImage(block.id);
      onMapUpdated({
        ...storeMap,
        blocks: storeMap.blocks.map((b) => (b.id === updated.id ? updated : b)),
      });
      onToast(`Đã xóa ảnh kệ "${block.name}".`);
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Không thể xóa ảnh kệ.');
    } finally {
      setDeletingPhoto(false);
    }
  };

  const handleSaveBlock = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!name.trim()) {
      onToast('Vui lòng nhập tên khối.');
      return;
    }
    setSavingBlock(true);
    try {
      const nextTiers = clamp(Math.round(Number(tiers) || 0), 0, 8);
      const nextW = clamp(Math.round(Number(sizeW) || 1), 1, config.cols);
      const nextH = clamp(Math.round(Number(sizeH) || 1), 1, config.rows);
      const nextX = clamp(Math.round(Number(posX) || 0), 0, Math.max(0, config.cols - nextW));
      const nextY = clamp(Math.round(Number(posY) || 0), 0, Math.max(0, config.rows - nextH));

      await api.updateMapBlock(block.id, {
        name: name.trim(),
        code: code.trim().toUpperCase() || block.code,
        type,
        color,
        tiers: nextTiers,
        x: nextX,
        y: nextY,
        w: nextW,
        h: nextH,
        note: note.trim(),
      });
      const refreshed = await api.getStoreMap();
      onMapUpdated(refreshed);
      onToast(`Đã lưu thông tin ${name.trim()}.`);
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Không thể lưu thông tin khối.');
    } finally {
      setSavingBlock(false);
    }
  };

  const handleDeleteBlock = async () => {
    const msg =
      placements.length > 0
        ? `Khối "${block.name}" đang có ${placements.length} sản phẩm được xếp. Xóa khối sẽ gỡ các vị trí xếp này (không xóa sản phẩm). Tiếp tục?`
        : `Xóa khối "${block.name}" khỏi sơ đồ?`;
    if (!window.confirm(msg)) return;
    try {
      await api.deleteMapBlock(block.id);
      onMapUpdated({
        ...storeMap,
        blocks: storeMap.blocks.filter((b) => b.id !== block.id),
        placements: storeMap.placements.filter((pl) => pl.block_id !== block.id),
      });
      onDeleted();
      onToast(`Đã xóa ${block.name}.`);
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Không thể xóa khối.');
    }
  };

  const handleAddPlacement = async (productId: string, tier: number) => {
    if (addingPlacement) return;
    setAddingPlacement(true);
    try {
      const created = await api.createPlacement({
        product_id: productId,
        block_id: block.id,
        tier,
        slot_note: pickerNote.trim(),
      });
      onMapUpdated({
        ...storeMap,
        placements: [...storeMap.placements, created],
      });
      setPickerNote('');
      onToast('Đã xếp sản phẩm vào tầng.');
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Không thể xếp sản phẩm.');
    } finally {
      setAddingPlacement(false);
    }
  };

  const handleUpdatePlacement = async (
    placementId: string,
    patch: { tier?: number; slot_note?: string }
  ) => {
    try {
      const updated = await api.updatePlacement(placementId, patch);
      onMapUpdated({
        ...storeMap,
        placements: storeMap.placements.map((pl) =>
          pl.id === updated.id ? updated : pl
        ),
      });
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Không thể cập nhật vị trí.');
    }
  };

  const handleDeletePlacement = async (placementId: string) => {
    try {
      await api.deletePlacement(placementId);
      onMapUpdated({
        ...storeMap,
        placements: storeMap.placements.filter((pl) => pl.id !== placementId),
      });
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Không thể gỡ sản phẩm khỏi kệ.');
    }
  };

  const tierNumbers = useMemo(() => {
    const arr: number[] = [];
    for (let t = block.tiers; t >= 1; t -= 1) arr.push(t);
    return arr;
  }, [block.tiers]);

  const placementsByTier = useMemo(() => {
    const map = new Map<number, ProductPlacement[]>();
    for (const pl of placements) {
      const list = map.get(pl.tier) || [];
      list.push(pl);
      map.set(pl.tier, list);
    }
    return map;
  }, [placements]);

  return (
    <>
      {/* Modal Header */}
      <div className="flex shrink-0 flex-col gap-2.5 border-b border-slate-200 bg-white px-4 py-3 sm:flex-row sm:items-center sm:justify-between sm:gap-3 sm:px-5">
        <div className="flex items-start justify-between gap-2 min-w-0 sm:flex-1">
          <div className="min-w-0 flex-1 space-y-1">
            <div className="flex items-center gap-2 min-w-0">
              <span
                className={`inline-flex shrink-0 items-center gap-1 rounded-md px-2 py-0.5 text-xs font-extrabold ${theme.badge}`}
              >
                <Icon className="h-3.5 w-3.5" />
                {block.code}
              </span>
              <h3 className="truncate text-base font-extrabold text-slate-900">
                {block.name}
              </h3>
            </div>
            <div className="flex flex-wrap items-center gap-1.5 text-[0.6875rem] font-bold">
              <span className="rounded-md bg-slate-100 px-2 py-0.5 text-slate-600">
                {meta.label}
              </span>
              {block.tiers > 0 && (
                <span className="rounded-md bg-blue-50 px-2 py-0.5 font-extrabold text-blue-700">
                  {block.tiers} tầng
                </span>
              )}
              <span className="text-xs font-semibold text-slate-400">
                • {placements.length} SP
              </span>
            </div>
          </div>

          <button
            type="button"
            onClick={onClose}
            title="Đóng"
            className="sm:hidden shrink-0 rounded-lg p-1.5 text-slate-400 hover:bg-slate-100 hover:text-slate-700"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        <div className="flex items-center gap-2">
          <div className="grid w-full grid-cols-2 rounded-xl border border-slate-200 bg-slate-100 p-0.5 sm:flex sm:w-auto">
            <button
              type="button"
              onClick={() => onTabChange('products')}
              className={`rounded-lg px-3 py-1.5 sm:py-1 text-xs font-extrabold transition ${
                modalTab === 'products'
                  ? 'bg-white text-blue-700 shadow-xs'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              Sản phẩm trên kệ
            </button>
            <button
              type="button"
              onClick={() => onTabChange('properties')}
              className={`rounded-lg px-3 py-1.5 sm:py-1 text-xs font-extrabold transition ${
                modalTab === 'properties'
                  ? 'bg-white text-blue-700 shadow-xs'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              Thuộc tính khối
            </button>
          </div>

          <button
            type="button"
            onClick={onClose}
            title="Đóng"
            className="hidden sm:inline-flex shrink-0 rounded-lg p-1.5 text-slate-400 hover:bg-slate-100 hover:text-slate-700"
          >
            <X className="h-5 w-5" />
          </button>
        </div>
      </div>

      {/* Modal Scrollable Body */}
      <div className="pos-scroll flex-1 overflow-y-auto bg-slate-50/60 p-4 sm:p-5 space-y-3.5">
        {modalTab === 'products' ? (
          <>
            {/* Shelf / Block Photo Section */}
            <div className="rounded-xl border border-slate-200 bg-white p-3 space-y-2.5 shadow-2xs">
              <input
                ref={blockPhotoInputRef}
                type="file"
                accept="image/*"
                className="hidden"
                onChange={(e) => void handleBlockPhotoChange(e)}
              />
              <input
                ref={blockCameraInputRef}
                type="file"
                accept="image/*"
                capture="environment"
                className="hidden"
                onChange={(e) => void handleBlockPhotoChange(e)}
              />

              {blockImgSrc ? (
                <div className="space-y-2">
                  <div className="group relative overflow-hidden rounded-xl border border-slate-200 bg-slate-50">
                    <img
                      src={blockImgSrc}
                      alt={`Ảnh kệ ${block.name}`}
                      title="Bấm để xem ảnh lớn"
                      onClick={() => onOpenLightbox(blockImgSrc, `${block.code} • ${block.name}`)}
                      className="max-h-56 w-full cursor-zoom-in rounded-xl border border-slate-200 object-cover bg-slate-50"
                    />
                    <button
                      type="button"
                      onClick={() => onOpenLightbox(blockImgSrc, `${block.code} • ${block.name}`)}
                      title="Phóng to ảnh kệ"
                      className="absolute right-2.5 top-2.5 inline-flex items-center gap-1 rounded-lg bg-slate-900/70 px-2 py-1 text-[0.6875rem] font-bold text-white opacity-90 transition hover:bg-slate-900"
                    >
                      <ZoomIn className="h-3.5 w-3.5" />
                      Xem lớn
                    </button>
                  </div>
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="text-xs font-semibold text-slate-500">
                      Bấm vào ảnh để phóng to toàn màn hình.
                    </span>
                    <div className="flex flex-wrap items-center gap-2">
                      <button
                        type="button"
                        disabled={uploadingPhoto || deletingPhoto}
                        onClick={handleOpenBlockCamera}
                        className="flex items-center gap-1.5 rounded-lg border border-blue-200 bg-blue-50 px-3 py-1.5 text-xs font-extrabold text-blue-700 transition hover:bg-blue-100 disabled:opacity-50"
                      >
                        {uploadingPhoto ? (
                          <Loader2 className="h-3.5 w-3.5 animate-spin" />
                        ) : (
                          <Camera className="h-3.5 w-3.5" />
                        )}
                        Chụp ảnh
                      </button>
                      <button
                        type="button"
                        disabled={uploadingPhoto || deletingPhoto}
                        onClick={() => blockPhotoInputRef.current?.click()}
                        className="flex items-center gap-1.5 rounded-lg border border-slate-200 bg-slate-50 px-3 py-1.5 text-xs font-extrabold text-slate-700 transition hover:bg-slate-100 disabled:opacity-50"
                      >
                        <ImageIcon className="h-3.5 w-3.5" />
                        Đổi ảnh
                      </button>
                      <button
                        type="button"
                        disabled={uploadingPhoto || deletingPhoto}
                        onClick={() => void handleDeleteBlockPhoto()}
                        className="flex items-center gap-1.5 rounded-lg border border-rose-200 bg-rose-50 px-3 py-1.5 text-xs font-extrabold text-rose-700 transition hover:bg-rose-100 disabled:opacity-50"
                      >
                        {deletingPhoto ? (
                          <Loader2 className="h-3.5 w-3.5 animate-spin" />
                        ) : (
                          <Trash2 className="h-3.5 w-3.5" />
                        )}
                        Xóa ảnh
                      </button>
                    </div>
                  </div>
                </div>
              ) : (
                <div className="grid grid-cols-2 gap-2">
                  <button
                    type="button"
                    disabled={uploadingPhoto}
                    onClick={handleOpenBlockCamera}
                    className="flex items-center justify-center gap-2 rounded-xl border-2 border-dashed border-blue-300 bg-blue-50/40 px-3 py-3.5 text-sm font-extrabold text-blue-700 transition hover:border-blue-500 hover:bg-blue-50 disabled:opacity-60"
                  >
                    {uploadingPhoto ? (
                      <Loader2 className="h-4 w-4 animate-spin" />
                    ) : (
                      <Camera className="h-4 w-4" />
                    )}
                    Chụp ảnh
                  </button>
                  <button
                    type="button"
                    disabled={uploadingPhoto}
                    onClick={() => blockPhotoInputRef.current?.click()}
                    className="flex items-center justify-center gap-2 rounded-xl border-2 border-dashed border-slate-300 bg-slate-50 px-3 py-3.5 text-sm font-extrabold text-slate-600 transition hover:border-blue-400 hover:bg-blue-50/50 hover:text-blue-700 disabled:opacity-60"
                  >
                    <ImageIcon className="h-4 w-4" />
                    Chọn ảnh
                  </button>
                </div>
              )}

              {cameraOpen && (
                <CameraCaptureModal
                  title={`Chụp ảnh kệ ${block.code}`}
                  maxDimension={960}
                  quality={0.84}
                  onPickFromGallery={() => blockPhotoInputRef.current?.click()}
                  onCaptured={(dataUrl) => {
                    setCameraOpen(false);
                    void uploadBlockPhotoDataUrl(dataUrl);
                  }}
                  onClose={() => setCameraOpen(false)}
                />
              )}
            </div>

            {block.note && (
              <div className="rounded-xl border border-slate-200 bg-white px-3.5 py-2 text-xs text-slate-600">
                <span className="font-bold text-slate-700">Ghi chú: </span>
                {block.note}
              </div>
            )}

            {/* Multi-tier Shelf View */}
            {block.tiers === 0 ? (
              <div className="rounded-xl border border-dashed border-slate-300 bg-white p-6 text-center text-xs font-semibold text-slate-500">
                Khối này là đánh dấu cấu trúc mặt bằng (lối đi, vách ngăn) nên không có tầng để xếp hàng.
              </div>
            ) : (
              tierNumbers.map((tier) => {
                const tierPlacements = placementsByTier.get(tier) || [];
                const tierHint =
                  block.tiers > 1
                    ? tier === block.tiers
                      ? 'Trên cùng'
                      : tier === 1
                        ? 'Dưới cùng'
                        : ''
                    : '';
                const isPickerOpen = pickerTier === tier;
                const placedInTier = new Set(tierPlacements.map((pl) => pl.product_id));
                const availableProducts = isPickerOpen
                  ? filterAndSortByProductSearch(
                      products.filter((p) => !placedInTier.has(p.id)),
                      (p) =>
                        productSearchFieldsById.get(p.id) ??
                        buildProductSearchFields(p),
                      pickerQuery
                    ).slice(0, 10)
                  : [];

                return (
                  <div
                    key={tier}
                    className="overflow-hidden rounded-xl border border-slate-200 bg-white shadow-2xs"
                  >
                    <div className="flex items-center justify-between border-b border-slate-100 bg-slate-50 px-3.5 py-2">
                      <div className="flex items-center gap-1.5">
                        <span className="rounded bg-slate-800 px-2 py-0.5 text-[0.6875rem] font-extrabold text-white">
                          Tầng {tier}
                        </span>
                        {tierHint && (
                          <span className="text-[0.6875rem] font-semibold text-slate-500">
                            ({tierHint})
                          </span>
                        )}
                        <span className="text-[0.6875rem] font-bold text-slate-400">
                          • {tierPlacements.length} SP
                        </span>
                      </div>
                      <button
                        type="button"
                        onClick={() => {
                          if (isPickerOpen) {
                            setPickerTier(null);
                          } else {
                            setPickerTier(tier);
                            setPickerQuery('');
                            setPickerNote('');
                          }
                        }}
                        className={`flex items-center gap-1 rounded-lg px-2.5 py-1 text-[0.6875rem] font-extrabold transition ${
                          isPickerOpen
                            ? 'bg-slate-200 text-slate-700'
                            : 'bg-blue-50 text-blue-700 hover:bg-blue-100'
                        }`}
                      >
                        {isPickerOpen ? <X className="h-3 w-3" /> : <Plus className="h-3 w-3" />}
                        {isPickerOpen ? 'Đóng' : 'Xếp SP'}
                      </button>
                    </div>

                    {/* Inline Product Picker */}
                    {isPickerOpen && (
                      <div className="border-b border-blue-100 bg-blue-50/40 p-3 space-y-2">
                        <input
                          type="text"
                          autoFocus
                          value={pickerQuery}
                          onChange={(e) => setPickerQuery(e.target.value)}
                          placeholder="Tìm sản phẩm để xếp vào tầng này..."
                          className="w-full rounded-lg border border-blue-300 bg-white px-2.5 py-1.5 text-xs font-semibold focus:border-blue-600 focus:outline-none"
                        />
                        <input
                          type="text"
                          value={pickerNote}
                          onChange={(e) => setPickerNote(e.target.value)}
                          placeholder="Ghi chú vị trí (VD: Bên trái, Ngăn mát...)"
                          className="w-full rounded-lg border border-slate-200 bg-white px-2.5 py-1 text-xs focus:border-blue-600 focus:outline-none"
                        />
                        <div className="pos-scroll max-h-44 overflow-y-auto space-y-1">
                          {availableProducts.length === 0 ? (
                            <div className="py-2 text-center text-xs text-slate-500">
                              Không còn sản phẩm phù hợp để xếp.
                            </div>
                          ) : (
                            availableProducts.map((p) => {
                              const imgSrc = resolveAssetUrl(p.image_url);
                              return (
                                <button
                                  key={p.id}
                                  type="button"
                                  disabled={addingPlacement}
                                  onClick={() => void handleAddPlacement(p.id, tier)}
                                  className="flex w-full items-center gap-2 rounded-lg border border-slate-200 bg-white px-2 py-1.5 text-left transition hover:border-blue-400 hover:bg-blue-50 disabled:opacity-50"
                                >
                                  {imgSrc ? (
                                    <img
                                      src={imgSrc}
                                      alt={p.name}
                                      className="h-7 w-7 shrink-0 rounded border border-slate-200 object-cover"
                                      loading="lazy"
                                    />
                                  ) : (
                                    <div className="flex h-7 w-7 shrink-0 items-center justify-center rounded border border-slate-200 bg-slate-50 text-slate-400">
                                      <Package className="h-3.5 w-3.5" />
                                    </div>
                                  )}
                                  <div className="min-w-0 flex-1">
                                    <div className="truncate text-xs font-bold text-slate-900">
                                      {p.name}
                                    </div>
                                    <div className="text-[0.6875rem] font-extrabold text-blue-700 tabular-nums">
                                      {formatVND(p.sell_price)}
                                    </div>
                                  </div>
                                  <span className="shrink-0 rounded bg-blue-600 px-1.5 py-0.5 text-[0.625rem] font-bold text-white">
                                    + Thêm
                                  </span>
                                </button>
                              );
                            })
                          )}
                        </div>
                      </div>
                    )}

                    {/* Placed Products */}
                    <div className="divide-y divide-slate-100">
                      {tierPlacements.length === 0 ? (
                        <div className="px-3 py-3 text-center text-xs text-slate-400">
                          Tầng trống — bấm &ldquo;+ Xếp SP&rdquo; để thêm hàng.
                        </div>
                      ) : (
                        tierPlacements.map((pl) => {
                          const product = productById.get(pl.product_id);
                          if (!product) return null;
                          const isHighlighted = activeHighlightId === product.id;

                          return (
                            <PlacementCard
                              key={pl.id}
                              ref={
                                isHighlighted
                                  ? (el) => {
                                      highlightedCardRef.current = el;
                                    }
                                  : undefined
                              }
                              placement={pl}
                              product={product}
                              tiers={block.tiers}
                              isHighlighted={isHighlighted}
                              onUpdate={(patch) => void handleUpdatePlacement(pl.id, patch)}
                              onRemove={() => void handleDeletePlacement(pl.id)}
                              onProductUpdated={onProductUpdated}
                              onOpenLightbox={onOpenLightbox}
                              onToast={onToast}
                            />
                          );
                        })
                      )}
                    </div>
                  </div>
                );
              })
            )}
          </>
        ) : (
          /* Properties Tab */
          <form
            onSubmit={handleSaveBlock}
            className="rounded-xl border border-slate-200 bg-white p-4 space-y-3 shadow-2xs"
          >
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
              <div className="sm:col-span-2">
                <label className="mb-1 block text-xs font-bold text-slate-600">
                  Tên khối
                </label>
                <input
                  type="text"
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm font-bold focus:border-blue-600 focus:outline-none"
                />
              </div>
              <div>
                <label className="mb-1 block text-xs font-bold text-slate-600">
                  Mã
                </label>
                <input
                  type="text"
                  value={code}
                  onChange={(e) => setCode(e.target.value)}
                  className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm font-bold uppercase focus:border-blue-600 focus:outline-none"
                />
              </div>
            </div>

            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <div>
                <label className="mb-1 block text-xs font-bold text-slate-600">
                  Loại khối
                </label>
                <select
                  value={type}
                  onChange={(e) => setType(e.target.value as MapBlockType)}
                  className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm font-semibold"
                >
                  {BLOCK_TYPES.map((bt) => (
                    <option key={bt.type} value={bt.type}>
                      {bt.label}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="mb-1 block text-xs font-bold text-slate-600">
                  Số tầng (0–8)
                </label>
                <input
                  type="number"
                  min={0}
                  max={8}
                  value={tiers}
                  onChange={(e) => setTiers(e.target.value)}
                  className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm font-bold tabular-nums"
                />
              </div>
            </div>

            <div>
              <label className="mb-1.5 block text-xs font-bold text-slate-600">
                Màu sắc
              </label>
              <div className="flex flex-wrap gap-2">
                {COLOR_KEYS.map((ck) => (
                  <button
                    key={ck}
                    type="button"
                    title={BLOCK_COLORS[ck].label}
                    onClick={() => setColor(ck)}
                    className={`h-7 w-7 rounded-full transition ${BLOCK_COLORS[ck].swatch} ${
                      color === ck
                        ? 'ring-2 ring-offset-2 ring-blue-600 scale-110'
                        : 'opacity-80 hover:opacity-100'
                    }`}
                  />
                ))}
              </div>
            </div>

            <div className="grid grid-cols-4 gap-2">
              <div>
                <label className="mb-1 block text-xs font-bold text-slate-600">X</label>
                <input
                  type="number"
                  min={0}
                  max={Math.max(0, config.cols - 1)}
                  value={posX}
                  onChange={(e) => setPosX(e.target.value)}
                  className="w-full rounded-lg border border-slate-300 px-2.5 py-1.5 text-sm font-bold tabular-nums"
                />
              </div>
              <div>
                <label className="mb-1 block text-xs font-bold text-slate-600">Y</label>
                <input
                  type="number"
                  min={0}
                  max={Math.max(0, config.rows - 1)}
                  value={posY}
                  onChange={(e) => setPosY(e.target.value)}
                  className="w-full rounded-lg border border-slate-300 px-2.5 py-1.5 text-sm font-bold tabular-nums"
                />
              </div>
              <div>
                <label className="mb-1 block text-xs font-bold text-slate-600">Rộng</label>
                <input
                  type="number"
                  min={1}
                  max={config.cols}
                  value={sizeW}
                  onChange={(e) => setSizeW(e.target.value)}
                  className="w-full rounded-lg border border-slate-300 px-2.5 py-1.5 text-sm font-bold tabular-nums"
                />
              </div>
              <div>
                <label className="mb-1 block text-xs font-bold text-slate-600">Cao</label>
                <input
                  type="number"
                  min={1}
                  max={config.rows}
                  value={sizeH}
                  onChange={(e) => setSizeH(e.target.value)}
                  className="w-full rounded-lg border border-slate-300 px-2.5 py-1.5 text-sm font-bold tabular-nums"
                />
              </div>
            </div>

            <div>
              <label className="mb-1 block text-xs font-bold text-slate-600">
                Ghi chú khối
              </label>
              <input
                type="text"
                value={note}
                onChange={(e) => setNote(e.target.value)}
                placeholder="VD: Gần cửa ra vào, ngăn mát..."
                className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm focus:border-blue-600 focus:outline-none"
              />
            </div>

            <div className="flex items-center justify-between gap-2 border-t border-slate-100 pt-3">
              <button
                type="button"
                onClick={() => void handleDeleteBlock()}
                className="flex items-center gap-1.5 rounded-lg border border-rose-200 bg-rose-50 px-3.5 py-2 text-xs font-extrabold text-rose-700 hover:bg-rose-100"
              >
                <Trash2 className="h-4 w-4" />
                Xóa khối
              </button>
              <button
                type="submit"
                disabled={savingBlock}
                className="flex items-center gap-1.5 rounded-lg bg-blue-600 px-4 py-2 text-xs font-extrabold text-white hover:bg-blue-700 disabled:opacity-50"
              >
                <Save className="h-4 w-4" />
                {savingBlock ? 'Đang lưu...' : 'Lưu thay đổi'}
              </button>
            </div>
          </form>
        )}
      </div>
    </>
  );
}

const PlacementCard = forwardRef<
  HTMLDivElement,
  {
    placement: ProductPlacement;
    product: ProductWithDetails;
    tiers: number;
    isHighlighted: boolean;
    onUpdate: (patch: { tier?: number; slot_note?: string }) => void;
    onRemove: () => void;
    onProductUpdated: (updated: ProductWithDetails) => void;
    onOpenLightbox: (url: string, title: string, subtitle?: string) => void;
    onToast: (msg: string) => void;
  }
>(function PlacementCard(
  {
    placement,
    product,
    tiers,
    isHighlighted,
    onUpdate,
    onRemove,
    onProductUpdated,
    onOpenLightbox,
    onToast,
  },
  ref
) {
  const [slotDraft, setSlotDraft] = useState(placement.slot_note);
  const [uploading, setUploading] = useState(false);
  const [cameraOpen, setCameraOpen] = useState(false);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const cameraInputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    setSlotDraft(placement.slot_note);
  }, [placement.slot_note]);

  const imgSrc = resolveAssetUrl(product.image_url);
  const expDays = daysUntilExpiry(product.nearest_expiry_date);
  const isExpiring = expDays !== null && expDays <= 30;
  const isLow = product.current_stock <= product.min_stock;
  const isOut = product.current_stock <= 0;

  const commitSlotNote = () => {
    const trimmed = slotDraft.trim();
    if (trimmed !== placement.slot_note) {
      onUpdate({ slot_note: trimmed });
    }
  };

  const uploadProductPhotoDataUrl = async (dataUrl: string) => {
    setUploading(true);
    try {
      const updated = await api.uploadProductImage(product.id, dataUrl);
      onProductUpdated(updated);
      onToast(`Đã cập nhật ảnh cho "${product.name}".`);
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Không thể tải ảnh sản phẩm.');
    } finally {
      setUploading(false);
    }
  };

  const handleFileChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    setUploading(true);
    try {
      const dataUrl = await compressImageFileToDataUrl(file);
      await uploadProductPhotoDataUrl(dataUrl);
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Không thể tải ảnh sản phẩm.');
      setUploading(false);
    }
  };

  const handleOpenCamera = () => {
    if (canUseLiveCamera()) {
      setCameraOpen(true);
    } else {
      cameraInputRef.current?.click();
    }
  };

  return (
    <div
      ref={ref}
      className={`p-2.5 sm:p-3 transition ${
        isHighlighted
          ? 'bg-blue-50/70 ring-2 ring-inset ring-blue-500'
          : 'hover:bg-slate-50/80'
      }`}
    >
      <div className="flex items-start gap-2.5">
        {/* Thumbnail with upload button */}
        <div className="relative h-11 w-11 shrink-0 group">
          {imgSrc ? (
            <img
              src={imgSrc}
              alt={product.name}
              title="Bấm để xem ảnh lớn"
              onClick={(e) => {
                e.stopPropagation();
                onOpenLightbox(
                  imgSrc,
                  product.name,
                  `${formatVND(product.sell_price)} / ${product.base_unit}`
                );
              }}
              className="h-11 w-11 cursor-zoom-in rounded-lg border border-slate-200 object-cover transition hover:ring-2 hover:ring-blue-400"
              loading="lazy"
            />
          ) : (
            <div className="flex h-11 w-11 items-center justify-center rounded-lg border border-slate-200 bg-slate-100 text-slate-400">
              <ImageIcon className="h-4.5 w-4.5" />
            </div>
          )}
          <input
            ref={fileInputRef}
            type="file"
            accept="image/*"
            className="hidden"
            onChange={(e) => void handleFileChange(e)}
          />
          <input
            ref={cameraInputRef}
            type="file"
            accept="image/*"
            capture="environment"
            className="hidden"
            onChange={(e) => void handleFileChange(e)}
          />
          <button
            type="button"
            disabled={uploading}
            onClick={handleOpenCamera}
            title="Chụp / đổi ảnh sản phẩm"
            className="absolute -bottom-1 -right-1 flex h-5 w-5 items-center justify-center rounded-full border border-white bg-slate-900/85 text-white shadow hover:bg-blue-600 disabled:opacity-60"
          >
            {uploading ? (
              <Loader2 className="h-2.5 w-2.5 animate-spin" />
            ) : (
              <Camera className="h-2.5 w-2.5" />
            )}
          </button>
        </div>

        {cameraOpen && (
          <CameraCaptureModal
            title={product.name}
            onPickFromGallery={() => fileInputRef.current?.click()}
            onCaptured={(dataUrl) => {
              setCameraOpen(false);
              void uploadProductPhotoDataUrl(dataUrl);
            }}
            onClose={() => setCameraOpen(false)}
          />
        )}

        {/* Info */}
        <div className="min-w-0 flex-1">
          <div className="flex items-start justify-between gap-1">
            <div className="min-w-0">
              <div className="truncate text-sm font-bold text-slate-900">
                {product.name}
              </div>
              <div className="text-[0.6875rem] text-slate-400">{product.sku}</div>
            </div>
            <button
              type="button"
              onClick={onRemove}
              title="Gỡ khỏi tầng này"
              className="shrink-0 rounded-md p-1 text-slate-400 hover:bg-rose-50 hover:text-rose-600"
            >
              <X className="h-3.5 w-3.5" />
            </button>
          </div>

          <div className="mt-1 flex flex-wrap items-center gap-1.5">
            <span className="text-sm font-extrabold text-blue-700 tabular-nums">
              {formatVND(product.sell_price)}
            </span>
            <span
              className={`rounded px-1.5 py-0.5 text-[0.625rem] font-extrabold tabular-nums ${
                isOut
                  ? 'bg-rose-100 text-rose-800'
                  : isLow
                    ? 'bg-amber-100 text-amber-800'
                    : 'bg-emerald-100 text-emerald-800'
              }`}
            >
              Tồn: {formatQty(product.current_stock)} {product.base_unit}
            </span>
            {isExpiring && expDays !== null && (
              <span className="inline-flex items-center gap-0.5 rounded bg-rose-100 px-1.5 py-0.5 text-[0.625rem] font-bold text-rose-700">
                <AlertTriangle className="h-2.5 w-2.5" />
                {expDays <= 0 ? 'Hết hạn' : `HSD ${expDays}n`}
              </span>
            )}
          </div>

          <div className="mt-1.5 flex items-center gap-1.5">
            <input
              type="text"
              value={slotDraft}
              onChange={(e) => setSlotDraft(e.target.value)}
              onBlur={commitSlotNote}
              onKeyDown={(e) => {
                if (e.key === 'Enter') {
                  e.preventDefault();
                  e.currentTarget.blur();
                } else if (e.key === 'Escape') {
                  setSlotDraft(placement.slot_note);
                  e.currentTarget.blur();
                }
              }}
              placeholder="Ghi chú (VD: Bên trái)"
              className="min-w-0 flex-1 rounded-md border border-slate-200 bg-slate-50 px-2 py-0.5 text-[0.6875rem] font-medium text-slate-700 focus:border-blue-500 focus:bg-white focus:outline-none"
            />
            {tiers > 1 && (
              <select
                value={placement.tier}
                onChange={(e) => onUpdate({ tier: Number(e.target.value) })}
                title="Chuyển tầng"
                className="rounded-md border border-slate-200 bg-white px-1.5 py-0.5 text-[0.6875rem] font-extrabold text-slate-700 focus:border-blue-500 focus:outline-none"
              >
                {Array.from({ length: tiers }, (_, idx) => idx + 1).map((t) => (
                  <option key={t} value={t}>
                    T{t}
                  </option>
                ))}
              </select>
            )}
          </div>
        </div>
      </div>
    </div>
  );
});
