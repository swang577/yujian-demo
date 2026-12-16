export const ACCESS_COOKIE = 'ayd_player_access';
export const REFRESH_COOKIE = 'ayd_player_refresh';
export const CSRF_COOKIE = 'ayd_player_csrf';
export const LOCALE_COOKIE = 'ayd_player_locale';
/** Set briefly when renewal got no answer, so public pages render signed out instead of retrying. */
export const RENEW_WAIT_COOKIE = 'ayd_player_renew_wait';
export const RENEW_WAIT_MAX_AGE = 15;
/** Non-secret preference: the active member id. Always re-validated against the household list. */
export const MEMBER_COOKIE = 'ayd_player_member';
/** Request header set by middleware so server components can read a freshly minted CSRF token. */
export const CSRF_REQUEST_HEADER = 'x-ayd-csrf';
/** Header the browser sends on every write (double submit). */
export const CSRF_HEADER = 'x-csrf-token';

export const ACCESS_FALLBACK_MAX_AGE = 900;
export const REFRESH_MAX_AGE = 2_592_000;
export const CSRF_MAX_AGE = 43_200;
export const PREFERENCE_MAX_AGE = 31_536_000;

export function cookiesSecure(): boolean {
  return process.env.APP_ENV !== 'local';
}

export type CookieOptions = {
  httpOnly: boolean;
  secure: boolean;
  sameSite: 'lax';
  path: '/';
  maxAge: number;
};

export function sessionCookieOptions(maxAge: number): CookieOptions {
  return { httpOnly: true, secure: cookiesSecure(), sameSite: 'lax', path: '/', maxAge };
}

export function readableCookieOptions(maxAge: number): CookieOptions {
  return { httpOnly: false, secure: cookiesSecure(), sameSite: 'lax', path: '/', maxAge };
}

export function backendUrl(): string {
  return (process.env.BACKEND_URL || 'http://localhost:8080').replace(/\/$/, '');
}
