import { csrfMatches } from './cookie-util';

const SHORT_MESSAGES: Record<string, string> = {
  CSRF_MISMATCH: 'CSRF token mismatch',
  INVALID_BODY: 'Invalid request body',
  INVALID_INPUT: 'Invalid input',
  UPSTREAM_UNAVAILABLE: 'Backend unavailable',
  UNAUTHORIZED: 'Sign-in required',
  CHALLENGE_EXPIRED: 'SMS check expired',
  NOT_FOUND: 'Unknown route',
};

export function errorBody(code: string) {
  return { error: { code, message: SHORT_MESSAGES[code] ?? 'Request failed', requestId: crypto.randomUUID() } };
}

export function jsonResponse(body: unknown, status = 200, setCookies: string[] = []): Response {
  const headers = new Headers({
    'content-type': 'application/json; charset=utf-8',
    'cache-control': 'no-store',
  });
  for (const cookie of setCookies) {
    headers.append('set-cookie', cookie);
  }
  return new Response(JSON.stringify(body), { status, headers });
}

export function errorResponse(status: number, code: string, setCookies: string[] = []): Response {
  return jsonResponse(errorBody(code), status, setCookies);
}

/** CSRF gate then JSON parse. Returns a Response on failure so the handler can return it as is. */
export async function guardJson(request: Request): Promise<{ ok: true; body: Record<string, unknown> } | { ok: false; response: Response }> {
  if (!csrfMatches(request)) {
    return { ok: false, response: errorResponse(403, 'CSRF_MISMATCH') };
  }
  try {
    const value: unknown = await request.json();
    if (typeof value !== 'object' || value === null || Array.isArray(value)) {
      return { ok: false, response: errorResponse(400, 'INVALID_BODY') };
    }
    return { ok: true, body: value as Record<string, unknown> };
  } catch {
    return { ok: false, response: errorResponse(400, 'INVALID_BODY') };
  }
}
