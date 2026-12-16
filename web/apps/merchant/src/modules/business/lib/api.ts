import { ApiError, bff } from '@/lib/bff-client';
import { CSRF_COOKIE } from '@/lib/cookies';

export type LegalEntity = {
  id: string;
  legalName: string;
  usccPresent: boolean;
  businessLicenseAssetId: string | null;
  legalRepresentativeName: string | null;
  contactPhone: string | null;
  bankAccountName: string | null;
};
export type LegalPatch = Partial<{ legalName: string; uscc: string; legalRepresentativeName: string; contactPhone: string; bankAccountName: string; businessLicenseAssetId: string }>;
export type EntityMerchant = { id: string; type: string; displayName: string; status: string; role: string };

export const businessApi = {
  createEntity: (legalName: string, key: string) => bff<LegalEntity>('POST', 'legal-entities', { body: { legalName }, idempotencyKey: key }),
  patchEntity: (id: string, body: LegalPatch, key: string) => bff<LegalEntity>('PATCH', `legal-entities/${id}`, { body, idempotencyKey: key }),
  entityMerchants: (id: string) => bff<{ merchants: EntityMerchant[] }>('GET', `legal-entities/${id}/merchants`),
  createTenant: (body: { type: string; displayName: string; legalEntityId: string }, key: string) =>
    bff<{ id: string }>('POST', 'tenants', { body, idempotencyKey: key }),
  rename: (id: string, displayName: string, key: string) => bff<unknown>('PATCH', `tenants/${id}`, { body: { displayName }, idempotencyKey: key }),
  addLocation: (id: string, body: { name: string; addressLine: string; isPrimary: boolean }, key: string) =>
    bff<unknown>('POST', `tenants/${id}/locations`, { body, idempotencyKey: key }),
  submit: (id: string, key: string) => bff<unknown>('POST', `tenants/${id}/onboarding/submit`, { body: {}, idempotencyKey: key }),
};

/** Server-side upload (intent, storage PUT, complete); returns the asset id. */
export async function uploadImage(file: File, purpose: 'post' | 'id_document'): Promise<{ assetId: string; status: string }> {
  const form = new FormData();
  form.set('purpose', purpose);
  form.set('file', file);
  const csrf = document.cookie.split('; ').find((c) => c.startsWith(`${CSRF_COOKIE}=`))?.slice(CSRF_COOKIE.length + 1) ?? '';
  let res: Response;
  try {
    res = await fetch('/api/media/upload', { method: 'POST', body: form, headers: { 'x-csrf-token': decodeURIComponent(csrf) }, credentials: 'same-origin' });
  } catch {
    throw new ApiError('NETWORK', 0);
  }
  const data = (await res.json().catch(() => ({}))) as { assetId?: string; status?: string; error?: { code?: string; requestId?: string } };
  if (!res.ok || !data.assetId) throw new ApiError(data.error?.code ?? 'INTERNAL_ERROR', res.status, data.error?.requestId);
  return { assetId: data.assetId, status: data.status ?? 'processing' };
}
