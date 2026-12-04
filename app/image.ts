/** Coin pictures: the only bytes we ever show are PNG, JPEG or WebP (checked from their first bytes), at most 8 KB. */

export const MAX_IMAGE_BYTES = 8192;
/** What the app aims for: on DogeOS every byte of a launch costs data fee, and it rises fast with size. */
export const PICTURE_SIZE = 64;
export const PICTURE_TARGET_BYTES = 2000;
export type ImageType = 'image/png' | 'image/jpeg' | 'image/webp';

/** The picture's type from its magic number, or null for anything else (SVG, GIF, HTML, empty, too big). */
export function sniffImage(b: Uint8Array): ImageType | null {
  return b.length > MAX_IMAGE_BYTES ? null : sniffMagic(b);
}

/** The type from the first bytes only, whatever the size. */
export function sniffMagic(b: Uint8Array): ImageType | null {
  if (b.length < 12) return null;
  if (b[0] === 0x89 && b[1] === 0x50 && b[2] === 0x4e && b[3] === 0x47 && b[4] === 0x0d && b[5] === 0x0a && b[6] === 0x1a && b[7] === 0x0a) return 'image/png';
  if (b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return 'image/jpeg';
  if (b[0] === 0x52 && b[1] === 0x49 && b[2] === 0x46 && b[3] === 0x46 && b[8] === 0x57 && b[9] === 0x45 && b[10] === 0x42 && b[11] === 0x50) return 'image/webp';
  return null;
}

/** Quality steps tried for lossy formats, best first. */
export const QUALITY_STEPS = [0.92, 0.85, 0.78, 0.7, 0.62, 0.55, 0.45, 0.35, 0.25];

export interface EncodeResult {
  bytes: Uint8Array;
  type: ImageType;
}

/**
 * Tries formats and qualities in order until one fits in `max` bytes: WebP (quality stepping down), then JPEG, then
 * PNG. `encode` turns (type, quality) into bytes, or null if the browser cannot make that type. Pure, so it is tested.
 */
export async function fitEncode(
  encode: (type: ImageType, quality: number) => Promise<Uint8Array | null>,
  max = MAX_IMAGE_BYTES,
): Promise<EncodeResult | null> {
  for (const type of ['image/webp', 'image/jpeg'] as const) {
    for (const q of QUALITY_STEPS) {
      const bytes = await encode(type, q);
      if (!bytes) break; // this browser does not make this type
      if (sniffMagic(bytes) !== type) break; // asked for WebP, got PNG (older Safari): try the next type
      if (bytes.length <= max) return { bytes, type };
    }
  }
  const png = await encode('image/png', 1);
  if (png && png.length <= max && sniffImage(png) === 'image/png') return { bytes: png, type: 'image/png' };
  return null;
}

/**
 * Makes a small square coin picture (64x64, at most about 2 KB) from a file the person picked: centre crop, then fitEncode. Runs only in the browser.
 * The file is read locally and never sent anywhere.
 */
export async function makeCoinPicture(file: Blob, size = PICTURE_SIZE, max = PICTURE_TARGET_BYTES): Promise<EncodeResult | null> {
  const bitmap = await createImageBitmap(file);
  try {
    const canvas = document.createElement('canvas');
    canvas.width = canvas.height = size;
    const ctx = canvas.getContext('2d');
    if (!ctx) return null;
    const side = Math.min(bitmap.width, bitmap.height);
    const sx = (bitmap.width - side) / 2;
    const sy = (bitmap.height - side) / 2;
    const draw = (opaque: boolean) => {
      ctx.clearRect(0, 0, size, size);
      if (opaque) {
        ctx.fillStyle = '#121935';
        ctx.fillRect(0, 0, size, size);
      }
      ctx.imageSmoothingQuality = 'high';
      ctx.drawImage(bitmap, sx, sy, side, side, 0, 0, size, size);
    };
    return await fitEncode(async (type, q) => {
      draw(type === 'image/jpeg');
      const blob = await new Promise<Blob | null>((res) => canvas.toBlob(res, type, q));
      return blob ? new Uint8Array(await blob.arrayBuffer()) : null;
    }, max);
  } finally {
    bitmap.close();
  }
}
