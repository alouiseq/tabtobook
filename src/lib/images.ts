/** Browser-only image normalization: everything becomes JPEG/PNG/GIF, at most 1600px wide. */
import { EPUB_SAFE_IMAGE_TYPES, sniffImageType } from '../core/util';

const MAX_W = 1600;
const PASSTHROUGH_BYTES = 1.5 * 1024 * 1024;

export interface NormalizedImage {
  mediaType: 'image/jpeg' | 'image/png' | 'image/gif';
  data: Uint8Array;
}

function loadImage(url: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error('decode failed'));
    img.src = url;
  });
}

export async function normalizeImage(bytes: Uint8Array, declared?: string | null): Promise<NormalizedImage | null> {
  const mime = sniffImageType(bytes) || declared || null;
  if (!mime) return null;
  if (EPUB_SAFE_IMAGE_TYPES.has(mime) && (bytes.length <= PASSTHROUGH_BYTES || mime === 'image/gif')) {
    return { mediaType: mime as NormalizedImage['mediaType'], data: bytes };
  }
  const url = URL.createObjectURL(new Blob([bytes as BlobPart], { type: mime }));
  try {
    const img = await loadImage(url);
    const w0 = img.naturalWidth || 800;
    const h0 = img.naturalHeight || 600;
    if (w0 < 2 || h0 < 2) return null;
    const scale = Math.min(1, MAX_W / w0);
    const w = Math.round(w0 * scale);
    const h = Math.round(h0 * scale);
    const canvas = document.createElement('canvas');
    canvas.width = w;
    canvas.height = h;
    const ctx = canvas.getContext('2d');
    if (!ctx) return null;
    const asPng = mime === 'image/png' || mime === 'image/svg+xml';
    if (!asPng) {
      ctx.fillStyle = '#fff';
      ctx.fillRect(0, 0, w, h);
    }
    ctx.drawImage(img, 0, 0, w, h);
    const type = asPng ? 'image/png' : 'image/jpeg';
    const blob: Blob | null = await new Promise((r) => canvas.toBlob(r, type, 0.85));
    if (!blob) return null;
    return { mediaType: type, data: new Uint8Array(await blob.arrayBuffer()) };
  } catch {
    return null;
  } finally {
    URL.revokeObjectURL(url);
  }
}

/** Second chance for images the page context could not read (works for the tab's own origin via activeTab). */
export async function refetch(url: string): Promise<Uint8Array | null> {
  try {
    const r = await fetch(url, { credentials: 'omit' });
    if (!r.ok) return null;
    const b = new Uint8Array(await r.arrayBuffer());
    return b.length ? b : null;
  } catch {
    return null;
  }
}
