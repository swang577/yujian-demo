export const PURPOSES = ['avatar', 'post', 'gear', 'venue', 'id_document'] as const;
export type Purpose = (typeof PURPOSES)[number];

export const CONTENT_TYPE_LIST = ['image/jpeg', 'image/png', 'image/webp', 'image/heic'] as const;
export type ContentType = (typeof CONTENT_TYPE_LIST)[number];

export const VARIANTS = ['original', 'thumb', 'medium', 'jpeg'] as const;
export type VariantName = (typeof VARIANTS)[number];

export const STATUSES = ['pending', 'processing', 'moderating', 'review', 'usable', 'rejected', 'deleted'] as const;
export type AssetStatus = (typeof STATUSES)[number];

export const MAX_BYTES = 10_485_760;
export const INTENT_TTL_MS = 15 * 60 * 1000;
export const READ_TTL_SECONDS = 10 * 60;
export const REJECT_RETENTION_MS = 7 * 24 * 60 * 60 * 1000;
export const DELETE_RETENTION_MS = 30 * 24 * 60 * 60 * 1000;
export const USER_INTENT_LIMIT = 30;
export const TENANT_INTENT_LIMIT = 100;
export const READ_LIMIT = 120;
export const HOUR_MS = 60 * 60 * 1000;
export const ADMIN_ROLES = ['platform_admin', 'ops'] as const;

const ALLOWED_CONTENT_TYPES = new Set<string>(CONTENT_TYPE_LIST);

export type StoragePrefix = 'public/' | 'restricted/';

export function normalizeContentType(value: string): string {
  return value.split(';')[0]?.trim().toLowerCase() ?? '';
}

export function uploadIssue(contentType: string, byteSize: number): 'UNSUPPORTED_MEDIA_TYPE' | 'PAYLOAD_TOO_LARGE' | null {
  if (!ALLOWED_CONTENT_TYPES.has(normalizeContentType(contentType))) return 'UNSUPPORTED_MEDIA_TYPE';
  if (byteSize > MAX_BYTES) return 'PAYLOAD_TOO_LARGE';
  return null;
}

export function storagePrefix(purpose: Purpose): StoragePrefix {
  return purpose === 'id_document' ? 'restricted/' : 'public/';
}

export function objectKey(prefix: StoragePrefix, purpose: string, assetId: string, name: string): string {
  return `${prefix}${purpose}/${assetId}/${name}`;
}

export function plannedVariants(purpose: string, contentType: string): VariantName[] {
  if (purpose === 'id_document') return ['original'];
  const names: VariantName[] = ['original', 'thumb', 'medium'];
  if (normalizeContentType(contentType) === 'image/heic') names.push('jpeg');
  return names;
}

export function variantFile(variant: VariantName): string {
  if (variant === 'thumb') return 'thumb.jpg';
  if (variant === 'medium') return 'medium.jpg';
  if (variant === 'jpeg') return 'jpeg.jpg';
  return 'original';
}

export function purgeAtFor(kind: 'rejected' | 'deleted', now: Date): Date {
  const wait = kind === 'rejected' ? REJECT_RETENTION_MS : DELETE_RETENTION_MS;
  return new Date(now.getTime() + wait);
}

export function canonicalEtag(value: string): string {
  return value.trim().replace(/^W\//i, '').replaceAll('"', '');
}

export function etagMatches(expected: string, actual: string): boolean {
  return canonicalEtag(expected) === canonicalEtag(actual);
}

export function checksumHex(encoded: string): string | null {
  const bytes = Buffer.from(encoded, 'base64');
  if (bytes.length !== 32) return null;
  return bytes.toString('hex');
}

export function isPurpose(value: string): value is Purpose {
  return (PURPOSES as readonly string[]).includes(value);
}

export function isAdminRole(roles: readonly string[]): boolean {
  return roles.some((role) => (ADMIN_ROLES as readonly string[]).includes(role));
}
