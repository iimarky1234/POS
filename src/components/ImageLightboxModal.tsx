import { useEffect, useRef, useState } from 'react';
import { X, ZoomIn, ZoomOut } from 'lucide-react';

export interface ImageLightboxModalProps {
  imageUrl: string;
  title: string;
  subtitle?: string;
  onClose: () => void;
}

const ZOOM_SCALE = 1.8;

export function ImageLightboxModal({
  imageUrl,
  title,
  subtitle,
  onClose,
}: ImageLightboxModalProps) {
  const [zoomed, setZoomed] = useState(false);
  const [baseSize, setBaseSize] = useState<{ w: number; h: number } | null>(null);
  const imgRef = useRef<HTMLImageElement>(null);

  useEffect(() => {
    setZoomed(false);
    setBaseSize(null);
  }, [imageUrl]);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      e.preventDefault();
      e.stopPropagation();
      onClose();
    };
    window.addEventListener('keydown', onKeyDown, true);
    return () => window.removeEventListener('keydown', onKeyDown, true);
  }, [onClose]);

  const toggleZoom = () => {
    if (!zoomed) {
      const el = imgRef.current;
      if (el && el.clientWidth > 0 && el.clientHeight > 0) {
        setBaseSize({ w: el.clientWidth, h: el.clientHeight });
      } else {
        setBaseSize(null);
      }
      setZoomed(true);
    } else {
      setZoomed(false);
    }
  };

  const zoomedStyle =
    zoomed && baseSize
      ? {
          width: `${Math.round(baseSize.w * ZOOM_SCALE)}px`,
          height: `${Math.round(baseSize.h * ZOOM_SCALE)}px`,
        }
      : zoomed
        ? { width: '180%', height: 'auto' }
        : undefined;

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label={title}
      className="fixed inset-0 z-[70] flex flex-col bg-slate-950/90 backdrop-blur-xs"
      onClick={(e) => {
        if (e.target === e.currentTarget) {
          onClose();
        }
      }}
    >
      <div className="flex shrink-0 items-center justify-between gap-3 border-b border-white/10 bg-slate-950/60 px-4 py-3 pt-[calc(0.75rem+env(safe-area-inset-top))] text-white">
        <div className="min-w-0 flex-1">
          <div className="truncate text-sm font-extrabold sm:text-base">{title}</div>
          {subtitle && (
            <div className="truncate text-xs font-semibold text-slate-300">{subtitle}</div>
          )}
        </div>
        <div className="flex shrink-0 items-center gap-2">
          <button
            type="button"
            onClick={toggleZoom}
            title={zoomed ? 'Thu nhỏ (1x)' : 'Phóng to (1.8x)'}
            className="inline-flex h-10 items-center gap-1.5 rounded-full bg-white/15 px-3 text-xs font-bold text-white transition hover:bg-white/25"
          >
            {zoomed ? <ZoomOut className="h-4 w-4" /> : <ZoomIn className="h-4 w-4" />}
            <span className="hidden sm:inline tabular-nums">{zoomed ? '1x' : '1.8x'}</span>
          </button>
          <button
            type="button"
            onClick={onClose}
            title="Đóng xem ảnh"
            aria-label="Đóng xem ảnh"
            className="flex h-10 w-10 items-center justify-center rounded-full bg-white/15 text-white transition hover:bg-white/25"
          >
            <X className="h-5 w-5" />
          </button>
        </div>
      </div>

      <div
        className={`flex flex-1 min-h-0 p-4 ${
          zoomed ? 'overflow-auto' : 'items-center justify-center overflow-hidden'
        }`}
        onClick={(e) => {
          if (e.target === e.currentTarget) {
            onClose();
          }
        }}
      >
        <div
          className={zoomed ? 'm-auto shrink-0' : 'flex items-center justify-center'}
          onClick={(e) => {
            if (e.target === e.currentTarget) {
              onClose();
            }
          }}
        >
          <img
            ref={imgRef}
            src={imageUrl}
            alt={title}
            onClick={toggleZoom}
            style={zoomedStyle}
            draggable={false}
            className={`rounded-xl object-contain shadow-2xl transition-all duration-200 ${
              zoomed
                ? 'max-w-none max-h-none cursor-zoom-out'
                : 'max-h-[82dvh] max-w-[92vw] cursor-zoom-in'
            }`}
          />
        </div>
      </div>
    </div>
  );
}
