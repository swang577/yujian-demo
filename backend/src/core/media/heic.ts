import { createRequire } from 'node:module';
import { normalizeContentType } from './media.policy';

interface HeicConvert {
  (options: { buffer: Buffer; format: 'JPEG'; quality?: number }): Promise<ArrayBuffer>;
}

const convert = createRequire(__filename)('heic-convert') as HeicConvert;

export async function rasterize(bytes: Buffer, contentType: string): Promise<Buffer> {
  if (normalizeContentType(contentType) !== 'image/heic') return bytes;
  return Buffer.from(await convert({ buffer: bytes, format: 'JPEG', quality: 0.82 }));
}
