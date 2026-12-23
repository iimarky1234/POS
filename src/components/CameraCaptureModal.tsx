import { useCallback, useEffect, useRef, useState } from 'react';
import { Camera, Check, Image as ImageIcon, Loader2, RotateCcw, SwitchCamera, X } from 'lucide-react';
import { compressCanvasToDataUrl, compressImageFileToDataUrl } from '../lib/imageUpload.ts';

export function canUseLiveCamera(): boolean {
  return typeof navigator !== 'undefined' && Boolean(navigator.mediaDevices?.getUserMedia);
}

export interface CameraCaptureModalProps {
  title?: string;
  maxDimension?: number;
  quality?: number;
  onCaptured: (dataUrl: string) => void;
  onPickFromGallery?: () => void;
  onClose: () => void;
}

type FacingMode = 'environment' | 'user';

function formatCameraError(err: unknown): string {
  const name = err instanceof Error ? err.name : '';
  if (name === 'NotAllowedError' || name === 'PermissionDeniedError') {
    return 'Bạn chưa cấp quyền truy cập camera. Hãy cho phép quyền camera hoặc dùng cách chụp dự phòng bên dưới.';
  }
  if (name === 'NotFoundError' || name === 'DevicesNotFoundError') {
    return 'Không tìm thấy camera trên thiết bị này. Bạn có thể chụp hoặc chọn ảnh bằng nút bên dưới.';
  }
  if (name === 'NotReadableError' || name === 'TrackStartError') {
    return 'Camera đang được ứng dụng khác sử dụng. Hãy đóng ứng dụng đó rồi thử lại, hoặc dùng cách chụp dự phòng.';
  }
  return 'Không thể mở camera trực tiếp. Bạn có thể chụp ảnh bằng trình camera của thiết bị hoặc chọn từ thư viện.';
}

export function CameraCaptureModal({
  title = 'Chụp ảnh sản phẩm',
  maxDimension = 512,
  quality = 0.82,
  onCaptured,
  onPickFromGallery,
  onClose,
}: CameraCaptureModalProps) {
  const [facingMode, setFacingMode] = useState<FacingMode>('environment');
  const [streamReady, setStreamReady] = useState(false);
  const [capturedDataUrl, setCapturedDataUrl] = useState<string | null>(null);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [processing, setProcessing] = useState(false);

  const videoRef = useRef<HTMLVideoElement>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const fallbackInputRef = useRef<HTMLInputElement>(null);

  const stopStream = useCallback(() => {
    const stream = streamRef.current;
    if (stream) {
      for (const track of stream.getTracks()) {
        track.stop();
      }
      streamRef.current = null;
    }
    if (videoRef.current) {
      videoRef.current.srcObject = null;
    }
    setStreamReady(false);
  }, []);

  const handleClose = useCallback(() => {
    stopStream();
    onClose();
  }, [stopStream, onClose]);

  const handlePickGallery = useCallback(() => {
    if (!onPickFromGallery) return;
    // Call synchronously within the user gesture so mobile browsers open the file picker.
    onPickFromGallery();
    stopStream();
    onClose();
  }, [onPickFromGallery, stopStream, onClose]);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      e.preventDefault();
      e.stopPropagation();
      handleClose();
    };
    window.addEventListener('keydown', onKeyDown, true);
    return () => window.removeEventListener('keydown', onKeyDown, true);
  }, [handleClose]);

  useEffect(() => {
    let cancelled = false;

    const startCamera = async () => {
      stopStream();
      setErrorMessage(null);
      setStreamReady(false);

      if (!canUseLiveCamera()) {
        setErrorMessage(
          'Thiết bị hoặc trình duyệt này không hỗ trợ mở camera trực tiếp. Bạn có thể chụp bằng nút dự phòng bên dưới.'
        );
        return;
      }

      try {
        const stream = await navigator.mediaDevices.getUserMedia({
          video: {
            facingMode: { ideal: facingMode },
            width: { ideal: 1280 },
            height: { ideal: 1280 },
          },
          audio: false,
        });

        if (cancelled) {
          for (const track of stream.getTracks()) {
            track.stop();
          }
          return;
        }

        streamRef.current = stream;
        const video = videoRef.current;
        if (video) {
          video.srcObject = stream;
          await video.play().catch(() => {});
          if (!cancelled) {
            setStreamReady(true);
          }
        }
      } catch (err) {
        if (!cancelled) {
          setErrorMessage(formatCameraError(err));
        }
      }
    };

    void startCamera();

    return () => {
      cancelled = true;
      stopStream();
    };
  }, [facingMode, stopStream]);

  const handleCapture = () => {
    const video = videoRef.current;
    if (!video || !streamReady || processing) return;
    const width = video.videoWidth;
    const height = video.videoHeight;
    if (!width || !height) {
      setErrorMessage('Camera chưa sẵn sàng. Vui lòng thử lại.');
      return;
    }

    setProcessing(true);
    try {
      const canvas = document.createElement('canvas');
      canvas.width = width;
      canvas.height = height;
      const ctx = canvas.getContext('2d');
      if (!ctx) {
        throw new Error('Trình duyệt không hỗ trợ xử lý ảnh.');
      }

      if (facingMode === 'user') {
        ctx.translate(width, 0);
        ctx.scale(-1, 1);
      }
      ctx.drawImage(video, 0, 0, width, height);
      const dataUrl = compressCanvasToDataUrl(canvas, maxDimension, quality);
      setCapturedDataUrl(dataUrl);
    } catch (err) {
      setErrorMessage(
        err instanceof Error ? err.message : 'Không thể chụp và nén ảnh. Vui lòng thử lại.'
      );
    } finally {
      setProcessing(false);
    }
  };

  const handleFallbackFileChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    setProcessing(true);
    try {
      const dataUrl = await compressImageFileToDataUrl(file, maxDimension, quality);
      stopStream();
      onCaptured(dataUrl);
    } catch (err) {
      setErrorMessage(err instanceof Error ? err.message : 'Không thể xử lý ảnh đã chọn.');
    } finally {
      setProcessing(false);
    }
  };

  const handleUsePhoto = () => {
    if (!capturedDataUrl) return;
    stopStream();
    onCaptured(capturedDataUrl);
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label={title}
      className="fixed inset-0 z-[70] flex flex-col bg-slate-950 text-white"
    >
      <input
        ref={fallbackInputRef}
        type="file"
        accept="image/*"
        capture="environment"
        className="hidden"
        onChange={(e) => void handleFallbackFileChange(e)}
      />

      {/* Top Bar */}
      <div className="flex shrink-0 items-center justify-between gap-2 border-b border-white/10 bg-slate-950/90 px-4 py-3 pt-[calc(0.75rem+env(safe-area-inset-top))]">
        <div className="min-w-0 flex-1 truncate text-sm font-extrabold sm:text-base">
          {title}
        </div>
        <div className="flex shrink-0 items-center gap-2">
          {!capturedDataUrl && !errorMessage && (
            <button
              type="button"
              onClick={() => setFacingMode((prev) => (prev === 'environment' ? 'user' : 'environment'))}
              title={facingMode === 'environment' ? 'Chuyển sang camera trước' : 'Chuyển sang camera sau'}
              aria-label="Đổi camera"
              className="inline-flex h-10 items-center gap-1.5 rounded-full bg-white/15 px-3 text-xs font-bold text-white transition hover:bg-white/25"
            >
              <SwitchCamera className="h-4 w-4" />
              <span className="hidden sm:inline">Đổi cam</span>
            </button>
          )}
          <button
            type="button"
            onClick={handleClose}
            title="Đóng camera"
            aria-label="Đóng camera"
            className="flex h-10 w-10 items-center justify-center rounded-full bg-white/15 text-white transition hover:bg-white/25"
          >
            <X className="h-5 w-5" />
          </button>
        </div>
      </div>

      {/* Viewport */}
      <div className="relative flex flex-1 min-h-0 items-center justify-center overflow-hidden bg-black">
        <video
          ref={videoRef}
          autoPlay
          playsInline
          muted
          className={`h-full w-full object-contain ${
            facingMode === 'user' ? 'scale-x-[-1]' : ''
          } ${capturedDataUrl || errorMessage ? 'hidden' : ''}`}
        />

        {capturedDataUrl && (
          <img
            src={capturedDataUrl}
            alt="Ảnh vừa chụp"
            className="h-full w-full object-contain"
          />
        )}

        {!capturedDataUrl && !errorMessage && !streamReady && (
          <div className="absolute inset-0 flex flex-col items-center justify-center gap-2 bg-slate-950/70 text-sm font-semibold text-slate-200">
            <Loader2 className="h-6 w-6 animate-spin text-blue-400" />
            <span>Đang mở camera...</span>
          </div>
        )}

        {errorMessage && !capturedDataUrl && (
          <div className="flex max-w-md flex-col items-center gap-4 px-6 text-center">
            <div className="flex h-14 w-14 items-center justify-center rounded-full bg-amber-500/20 text-amber-300">
              <Camera className="h-7 w-7" />
            </div>
            <p className="text-sm font-semibold leading-relaxed text-slate-100">
              {errorMessage}
            </p>
            <div className="flex flex-wrap items-center justify-center gap-2.5">
              <button
                type="button"
                disabled={processing}
                onClick={() => fallbackInputRef.current?.click()}
                className="inline-flex items-center gap-2 rounded-xl bg-blue-600 px-4 py-2.5 text-sm font-extrabold text-white transition hover:bg-blue-700 disabled:opacity-60"
              >
                {processing ? (
                  <Loader2 className="h-4 w-4 animate-spin" />
                ) : (
                  <Camera className="h-4 w-4" />
                )}
                Chụp bằng camera máy
              </button>
              {onPickFromGallery && (
                <button
                  type="button"
                  disabled={processing}
                  onClick={handlePickGallery}
                  className="inline-flex items-center gap-2 rounded-xl bg-white/15 px-4 py-2.5 text-sm font-bold text-white transition hover:bg-white/25 disabled:opacity-60"
                >
                  <ImageIcon className="h-4 w-4" />
                  Thư viện
                </button>
              )}
            </div>
          </div>
        )}
      </div>

      {/* Bottom Bar */}
      {capturedDataUrl ? (
        <div className="flex shrink-0 items-center justify-center gap-4 border-t border-white/10 bg-slate-950/90 px-4 py-5">
          <button
            type="button"
            onClick={() => setCapturedDataUrl(null)}
            className="inline-flex items-center gap-2 rounded-xl bg-white/15 px-5 py-3 text-sm font-extrabold text-white transition hover:bg-white/25"
          >
            <RotateCcw className="h-4 w-4" />
            Chụp lại
          </button>
          <button
            type="button"
            onClick={handleUsePhoto}
            className="inline-flex items-center gap-2 rounded-xl bg-emerald-600 px-6 py-3 text-sm font-extrabold text-white shadow-lg transition hover:bg-emerald-700"
          >
            <Check className="h-4 w-4" />
            Dùng ảnh này
          </button>
        </div>
      ) : (
        !errorMessage && (
          <div className="grid shrink-0 grid-cols-3 items-center border-t border-white/10 bg-slate-950/90 px-4 py-4">
            <div className="flex justify-start">
              {onPickFromGallery && (
                <button
                  type="button"
                  onClick={handlePickGallery}
                  className="inline-flex items-center gap-1.5 rounded-xl bg-white/15 px-3.5 py-2.5 text-xs font-bold text-white transition hover:bg-white/25 sm:text-sm"
                >
                  <ImageIcon className="h-4 w-4" />
                  Thư viện
                </button>
              )}
            </div>
            <div className="flex justify-center">
              <button
                type="button"
                disabled={!streamReady || processing}
                onClick={handleCapture}
                title="Chụp ảnh"
                aria-label="Chụp ảnh"
                className="flex h-16 w-16 items-center justify-center rounded-full border-4 border-white bg-white/20 transition active:scale-95 hover:bg-white/30 disabled:opacity-40"
              >
                {processing ? (
                  <Loader2 className="h-6 w-6 animate-spin text-white" />
                ) : (
                  <span className="h-12 w-12 rounded-full bg-white" />
                )}
              </button>
            </div>
            <div />
          </div>
        )
      )}
    </div>
  );
}
