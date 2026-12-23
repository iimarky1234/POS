const MAX_ENCODED_BYTES = 2 * 1024 * 1024;

function estimateDataUrlBytes(dataUrl: string): number {
  const commaIndex = dataUrl.indexOf(',');
  if (commaIndex === -1) return 0;
  const base64 = dataUrl.slice(commaIndex + 1);
  const padding = base64.endsWith('==') ? 2 : base64.endsWith('=') ? 1 : 0;
  return Math.max(0, Math.floor((base64.length * 3) / 4) - padding);
}

function loadImage(src: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error('Không thể đọc tệp hình ảnh. Vui lòng thử ảnh khác.'));
    img.src = src;
  });
}

function encodeDrawableToDataUrl(
  drawable: CanvasImageSource,
  naturalWidth: number,
  naturalHeight: number,
  maxDimension: number,
  quality: number
): string {
  if (!naturalWidth || !naturalHeight) {
    throw new Error('Ảnh không hợp lệ hoặc bị lỗi kích thước.');
  }

  const scale = Math.min(1, maxDimension / Math.max(naturalWidth, naturalHeight));
  const width = Math.max(1, Math.round(naturalWidth * scale));
  const height = Math.max(1, Math.round(naturalHeight * scale));

  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d');
  if (!ctx) {
    throw new Error('Trình duyệt không hỗ trợ xử lý ảnh.');
  }

  ctx.drawImage(drawable, 0, 0, width, height);
  let dataUrl = canvas.toDataURL('image/webp', quality);

  if (!dataUrl.startsWith('data:image/webp')) {
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, width, height);
    ctx.drawImage(drawable, 0, 0, width, height);
    dataUrl = canvas.toDataURL('image/jpeg', quality);
  }

  const bytes = estimateDataUrlBytes(dataUrl);
  if (bytes > MAX_ENCODED_BYTES) {
    throw new Error('Ảnh sau khi nén vẫn vượt quá 2 MB. Vui lòng chọn ảnh nhỏ hơn.');
  }

  return dataUrl;
}

export function compressCanvasToDataUrl(
  sourceCanvas: HTMLCanvasElement,
  maxDimension = 512,
  quality = 0.82
): string {
  return encodeDrawableToDataUrl(
    sourceCanvas,
    sourceCanvas.width,
    sourceCanvas.height,
    maxDimension,
    quality
  );
}

export async function compressImageFileToDataUrl(
  file: File,
  maxDimension = 512,
  quality = 0.82
): Promise<string> {
  if (!file || !file.type.startsWith('image/')) {
    throw new Error('Vui lòng chọn tệp hình ảnh hợp lệ (JPG, PNG, WebP...).');
  }

  const objectUrl = URL.createObjectURL(file);
  try {
    const img = await loadImage(objectUrl);
    return encodeDrawableToDataUrl(
      img,
      img.naturalWidth || img.width,
      img.naturalHeight || img.height,
      maxDimension,
      quality
    );
  } finally {
    URL.revokeObjectURL(objectUrl);
  }
}
