import { MAX_CUSTOM_IMAGE_DATA_URI_LENGTH } from './catalogEditor';

const ALLOWED_MIME_TYPES = new Set([
  'image/png',
  'image/jpeg',
  'image/jpg',
  'image/webp',
  'image/gif',
]);

const MAX_RAW_FILE_BYTES = 15 * 1024 * 1024;

function loadImageFromFile(file: File): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const objectUrl = URL.createObjectURL(file);
    const img = new Image();
    img.onload = () => {
      URL.revokeObjectURL(objectUrl);
      resolve(img);
    };
    img.onerror = () => {
      URL.revokeObjectURL(objectUrl);
      reject(new Error('Gagal memproses file gambar yang dipilih.'));
    };
    img.src = objectUrl;
  });
}

function encodeCanvas(
  img: HTMLImageElement,
  maxDimension: number,
  mimeType: string,
  quality: number,
): string {
  const scale = Math.min(1, maxDimension / Math.max(img.naturalWidth || 1, img.naturalHeight || 1));
  const width = Math.max(1, Math.round((img.naturalWidth || maxDimension) * scale));
  const height = Math.max(1, Math.round((img.naturalHeight || maxDimension) * scale));

  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;

  const ctx = canvas.getContext('2d');
  if (!ctx) {
    throw new Error('Kompresi gambar kanvas tidak tersedia di browser ini.');
  }

  // Fill neutral studio background in case transparent PNG converts to JPEG
  ctx.fillStyle = '#EFEFED';
  ctx.fillRect(0, 0, width, height);
  ctx.drawImage(img, 0, 0, width, height);

  return canvas.toDataURL(mimeType, quality);
}

function hasAllowedImageMimeOrExtension(file: File): boolean {
  const mime = file.type.trim().toLowerCase();
  if (mime) {
    return ALLOWED_MIME_TYPES.has(mime);
  }
  return /\.(png|jpe?g|webp|gif)$/i.test(file.name);
}

export async function compressImageFileToDataUrl(
  file: File,
): Promise<{ dataUrl: string; approxBytes: number }> {
  if (!hasAllowedImageMimeOrExtension(file)) {
    throw new Error('Silakan unggah file gambar PNG, JPEG, WebP, atau GIF.');
  }

  if (file.size > MAX_RAW_FILE_BYTES) {
    throw new Error('Ukuran file gambar maksimal 15 MB.');
  }

  const img = await loadImageFromFile(file);

  const attempts: Array<{ maxDim: number; mime: string; quality: number }> = [
    { maxDim: 720, mime: 'image/webp', quality: 0.82 },
    { maxDim: 720, mime: 'image/webp', quality: 0.68 },
    { maxDim: 720, mime: 'image/jpeg', quality: 0.78 },
    { maxDim: 560, mime: 'image/jpeg', quality: 0.68 },
    { maxDim: 440, mime: 'image/jpeg', quality: 0.56 },
  ];

  for (const step of attempts) {
    const candidate = encodeCanvas(img, step.maxDim, step.mime, step.quality);
    if (candidate.length <= MAX_CUSTOM_IMAGE_DATA_URI_LENGTH) {
      return {
        dataUrl: candidate,
        approxBytes: Math.round((candidate.length * 3) / 4),
      };
    }
  }

  throw new Error(
    'Gambar terlalu detail untuk dikompresi di bawah 65 KB. Potong gambar atau gunakan URL Gambar.',
  );
}
