import sharp, { type Sharp } from 'sharp';
import { ValidationError } from '../contracts/errors.js';

export interface SanitizedImageResult {
  sanitizedBuffer: Buffer;
  thumbnailBuffer: Buffer;
  mimeType: string;
  byteSize: number;
}
export const MAX_PHOTO_BYTES = 2 * 1024 * 1024;

/** Decode bounded pixels and encode new images; metadata and appended bytes never survive. */
export async function sanitizeAndStripExif(buffer: Buffer, declaredMimeType?: string): Promise<SanitizedImageResult> {
  if (!buffer?.length || buffer.length > MAX_PHOTO_BYTES) throw new ValidationError('La fotografía debe pesar entre 1 byte y 2 MB.');
  const mime = buffer[0] === 0xff && buffer[1] === 0xd8 ? 'image/jpeg'
    : buffer.subarray(0, 8).equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10])) ? 'image/png'
    : buffer.subarray(0, 4).toString() === 'RIFF' && buffer.subarray(8, 12).toString() === 'WEBP' ? 'image/webp' : null;
  if (!mime || declaredMimeType && declaredMimeType !== mime) throw new ValidationError('Solo se permiten fotografías JPEG, PNG o WebP con formato válido.');
  try {
    const decoder = sharp(buffer, { limitInputPixels: 20_000_000, failOn: 'warning', animated: false });
    const meta = await decoder.metadata();
    if ((meta.pages ?? 1) !== 1 || !meta.width || !meta.height) throw new Error('Unsupported image');
    const image = decoder.rotate().resize({ width: 1600, height: 1600, fit: 'inside', withoutEnlargement: true });
    // sharp strips all metadata unless explicitly asked to retain it.
    const encode = (pipeline: Sharp) => mime === 'image/jpeg' ? pipeline.jpeg({ quality: 85 })
      : mime === 'image/png' ? pipeline.png() : pipeline.webp({ quality: 85 });
    const sanitizedBuffer = await encode(image.clone()).toBuffer();
    const thumbnailBuffer = await encode(image.clone().resize({ width: 160, height: 160, fit: 'inside', withoutEnlargement: true })).toBuffer();
    if (sanitizedBuffer.length > MAX_PHOTO_BYTES) throw new Error('Output exceeds limit');
    return { sanitizedBuffer, thumbnailBuffer, mimeType: mime, byteSize: sanitizedBuffer.length };
  } catch { throw new ValidationError('La fotografía está dañada o excede los límites permitidos.'); }
}
