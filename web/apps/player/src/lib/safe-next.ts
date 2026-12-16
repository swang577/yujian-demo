/**
 * Accept a post-login destination only if it is a same-origin path.
 * Rejects scheme-relative (//x), absolute URLs, backslashes, control characters and /login loops.
 */
export function safeNext(next: string | null | undefined, fallback = '/'): string {
  if (!next || typeof next !== 'string') return fallback;
  if (!next.startsWith('/') || next.startsWith('//')) return fallback;
  if (next.includes('\\') || /[\p{Cc}]/u.test(next)) return fallback;
  // Judge the path a browser would resolve: "/.//x" collapses to the scheme-relative "//x".
  const url = new URL(next, 'http://same.origin');
  const path = `${url.pathname}${url.search}${url.hash}`;
  if (path.startsWith('//')) return fallback;
  if (url.pathname === '/login' || url.pathname.startsWith('/login/') || url.pathname.startsWith('/api/')) return fallback;
  return path;
}
