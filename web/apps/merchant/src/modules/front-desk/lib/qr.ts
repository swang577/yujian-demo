/** Accepts the whole `aiyundong://checkin?token=...` text from a scanner, or the bare token. */
export function tokenFromQr(text: string): string | null {
  let value = text.trim();
  const at = value.indexOf('token=');
  if (at >= 0) {
    try {
      value = decodeURIComponent(value.slice(at + 6).split('&')[0]!);
    } catch {
      return null;
    }
  }
  return /^[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$/.test(value) && value.length <= 2000 ? value : null;
}

/** Which booking a check-in token is for, read from its (server-verified) claims. Court and lesson look alike. */
export function qrClaims(token: string): { kind: 'class' } | { kind: 'booking'; bookingId: string } | null {
  try {
    const claims = JSON.parse(atob(token.split('.')[0]!.replace(/-/g, '+').replace(/_/g, '/'))) as Record<string, unknown>;
    if (typeof claims.sessionId === 'string') return { kind: 'class' };
    return typeof claims.bookingId === 'string' && /^[0-9a-f-]{36}$/i.test(claims.bookingId) ? { kind: 'booking', bookingId: claims.bookingId } : null;
  } catch {
    return null;
  }
}
