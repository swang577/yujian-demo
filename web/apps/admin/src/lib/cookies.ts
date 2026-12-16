export const ACCESS_COOKIE = 'ayd_admin_access';
/** Never issued (the backend has no admin refresh). Only cleared on logout to purge an old value. */
export const REFRESH_COOKIE = 'ayd_admin_refresh';
export const CHALLENGE_COOKIE = 'ayd_admin_challenge';
export const CHALLENGE_PATH = '/api/auth';
export const CSRF_COOKIE = 'ayd_admin_csrf';
export const LOCALE_COOKIE = 'ayd_admin_locale';
export const CSRF_REQUEST_HEADER = 'x-ayd-csrf';
/** Header the browser echoes the CSRF cookie in. */
export const CSRF_HEADER = 'x-csrf-token';
/** Wrong authenticator codes so far (server-written, survives reload). */
export const TOTP_TRIES_COOKIE = 'ayd_admin_totp_tries';
export const TOTP_TRIES_MAX_AGE = 3600;
export const TOTP_MAX_TRIES = 5;
/** Request header the middleware sets to path + query, so server redirects can keep `next`. */
export const CURRENT_PATH_HEADER = 'x-ayd-path';
export const ACCESS_MAX_AGE = 900;
export const CHALLENGE_MAX_AGE = 600;
