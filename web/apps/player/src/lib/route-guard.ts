import type { NextRequest, NextResponse } from 'next/server';
import { CSRF_COOKIE, CSRF_HEADER } from './cookies';
import { sameToken } from './csrf';
import { errorResponse } from './bff';

/** Returns an error response when the double-submit CSRF check fails, else null. */
export function csrfFailure(request: NextRequest): NextResponse | null {
  return sameToken(request.cookies.get(CSRF_COOKIE)?.value, request.headers.get(CSRF_HEADER))
    ? null
    : errorResponse(403, 'CSRF_MISMATCH');
}

export async function readJsonBody(request: NextRequest): Promise<Record<string, unknown> | null> {
  try {
    const text = await request.text();
    if (text.length > 4096) return null;
    const value: unknown = JSON.parse(text);
    return typeof value === 'object' && value !== null && !Array.isArray(value) ? (value as Record<string, unknown>) : null;
  } catch {
    return null;
  }
}
