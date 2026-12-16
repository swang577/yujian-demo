import { safeNext } from './safe-next';

/** `/login?reason=...&next=...`; `next` is added only when the current path is a safe relative path. */
export function loginUrl(reason: 'expired' | 'session', current: string | null | undefined): string {
  const params = new URLSearchParams({ reason });
  const next = safeNext(current);
  if (current && next === current) {
    params.set('next', next);
  }
  return `/login?${params.toString()}`;
}
