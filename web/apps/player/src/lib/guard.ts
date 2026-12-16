import 'server-only';
import { redirect } from 'next/navigation';
import type { ApiResult } from './api-result';

/** A 401 on a protected page sends the visitor through the single-flight renew route, then back. */
export function requireSession<T>(result: ApiResult<T>, path: string): void {
  if (!result.ok && result.status === 401) redirect(`/api/auth/renew?next=${encodeURIComponent(path)}`);
}
