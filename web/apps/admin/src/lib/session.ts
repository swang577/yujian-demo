import { cookies } from 'next/headers';
import { ACCESS_COOKIE } from './cookies';
import { inspectAccessToken, type AdminSession } from './token';

export type { AdminSession } from './token';

/** Display-only session read for server components. Null when missing, malformed, wrong realm or expired. */
export async function readSession(now: number = Math.floor(Date.now() / 1000)): Promise<AdminSession | null> {
  const jar = await cookies();
  const state = inspectAccessToken(jar.get(ACCESS_COOKIE)?.value, now);
  return state.state === 'valid' ? state.session : null;
}

export async function readAccessToken(): Promise<string | null> {
  const jar = await cookies();
  return jar.get(ACCESS_COOKIE)?.value ?? null;
}
