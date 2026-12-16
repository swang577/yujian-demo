/** Allow-list for the same-origin BFF proxy: admin-prefixed backend paths only, no traversal. */
const ALLOWED = [
  /^admin\//,
  /^gear-catalog\/admin\//,
  /^gear-ratings\/admin\//,
  /^gear-search\/admin\//,
  /^community\/admin\//,
  /^reviews\/admin\//,
  /^ai-advisor\/admin\//,
];
const SEGMENT = /^[A-Za-z0-9_.:-]+$/;

/**
 * Refused even under an allowed prefix. Sign-in routes return tokens and belong to the cookie-only
 * `/api/auth/*` handlers; a GET user or order search would put a phone number in URLs and access logs. Matched
 * without case because the backend router ignores it.
 */
function isDenied(target: string, method: string): boolean {
  const lower = target.toLowerCase();
  if (lower === 'admin/auth' || lower.startsWith('admin/auth/')) return true;
  return (method === 'GET' || method === 'HEAD') && (lower === 'admin/users' || lower === 'admin/orders');
}

export function isAllowedPath(segments: readonly string[], method = 'GET'): boolean {
  if (segments.length === 0) {
    return false;
  }
  if (segments.some((part) => part === '.' || part === '..' || !SEGMENT.test(part))) {
    return false;
  }
  const target = segments.join('/');
  return !isDenied(target, method) && ALLOWED.some((pattern) => pattern.test(target));
}
