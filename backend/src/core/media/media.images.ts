import sharp from 'sharp';
import { rasterize } from './heic';
import { plannedVariants, variantFile, type StoragePrefix, type VariantName } from './media.policy';

export interface EncodedVariant {
  variant: VariantName;
  key: string;
  body: Buffer | null;
  contentType: string;
  width: number | null;
  height: number | null;
  byteSize: number;
}

export async function encodeVariants(input: {
  bytes: Buffer;
  contentType: string;
  purpose: string;
  prefix: StoragePrefix;
  assetId: string;
  storageKey: string;
}): Promise<EncodedVariant[]> {
  const meta = await sharp(input.bytes, { failOn: 'none', animated: false, limitInputPixels: 40_000_000 }).metadata();
  const width = meta.width ?? null;
  const height = meta.height ?? null;
  const raster = await rasterize(input.bytes, input.contentType);
  const variants: EncodedVariant[] = [];
  for (const variant of plannedVariants(input.purpose, input.contentType)) {
    if (variant === 'original') {
      variants.push({
        variant,
        key: input.storageKey,
        body: null,
        contentType: input.contentType,
        width,
        height,
        byteSize: input.bytes.length,
      });
      continue;
    }
    const longSide = Math.max(width ?? 1, height ?? 1);
    const edge = variant === 'thumb' ? 200 : variant === 'medium' ? 800 : Math.min(longSide, 4096);
    const body = await sharp(raster, { failOn: 'none', animated: false, limitInputPixels: 40_000_000 })
      .rotate()
      .resize({ width: edge, height: edge, fit: 'inside', withoutEnlargement: true })
      .jpeg({ quality: 82 })
      .toBuffer();
    const out = await sharp(body).metadata();
    variants.push({
      variant,
      key: `${input.prefix}${input.purpose}/${input.assetId}/${variantFile(variant)}`,
      body,
      contentType: 'image/jpeg',
      width: out.width ?? null,
      height: out.height ?? null,
      byteSize: body.length,
    });
  }
  return variants;
}
