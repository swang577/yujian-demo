/**
 * `next` must be a same-origin relative path: `/x`, never `//x`, `/\x`, an absolute URL,
 * `/login` or anything under `/api`. Falls back to `/`.
 */
export function safeNext(value: string | null | undefined): string {
  if (typeof value !== 'string' || value.length === 0 || value.length > 512) {
    return '/';
  }
  if (!value.startsWith('/') || value.startsWith('//') || /[\\\p{Cc}]/u.test(value)) {
    return '/';
  }
  const path = value.split(/[?#]/)[0] ?? '';
  if (path === '/login' || path.startsWith('/login/') || path === '/api' || path.startsWith('/api/')) {
    return '/';
  }
  try {
    const parsed = new URL(value, 'http://console.invalid');
    if (parsed.origin !== 'http://console.invalid') {
      return '/';
    }
  } catch {
    return '/';
  }
  return value;
}
