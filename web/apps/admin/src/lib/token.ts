/**
 * Display-only decoding of the admin access JWT. The signature is NOT checked here (the secret is
 * backend-only); every backend call still authorises on its own. Never throws.
 */
export type AdminRole = 'super_admin' | 'ops' | 'support' | 'moderator';
export const ADMIN_ROLES: readonly AdminRole[] = ['super_admin', 'ops', 'support', 'moderator'];

export type AdminSession = {
  adminId: string;
  roles: AdminRole[];
  /** unix seconds */
  exp: number;
  mfaAt: number | null;
};

function base64UrlToString(input: string): string | null {
  try {
    const padded = input.replace(/-/g, '+').replace(/_/g, '/').padEnd(Math.ceil(input.length / 4) * 4, '=');
    const binary = atob(padded);
    const bytes = Uint8Array.from(binary, (char) => char.charCodeAt(0));
    return new TextDecoder().decode(bytes);
  } catch {
    return null;
  }
}

export function decodeClaims(token: string): Record<string, unknown> | null {
  const parts = token.split('.');
  if (parts.length !== 3 || !parts[1]) {
    return null;
  }
  const text = base64UrlToString(parts[1]);
  if (text === null) {
    return null;
  }
  try {
    const value: unknown = JSON.parse(text);
    return typeof value === 'object' && value !== null && !Array.isArray(value)
      ? (value as Record<string, unknown>)
      : null;
  } catch {
    return null;
  }
}

export type TokenState =
  | { state: 'valid'; session: AdminSession }
  | { state: 'expired' }
  | { state: 'invalid' };

/** `valid` only for realm admin + purpose access + exp in the future. */
export function inspectAccessToken(token: string | undefined | null, nowSeconds: number): TokenState {
  if (!token) {
    return { state: 'invalid' };
  }
  const claims = decodeClaims(token);
  if (!claims || claims.realm !== 'admin' || claims.purpose !== 'access') {
    return { state: 'invalid' };
  }
  if (typeof claims.exp !== 'number' || !Number.isFinite(claims.exp)) {
    return { state: 'invalid' };
  }
  if (claims.exp <= nowSeconds) {
    return { state: 'expired' };
  }
  if (typeof claims.sub !== 'string') {
    return { state: 'invalid' };
  }
  const roles = Array.isArray(claims.roles)
    ? ADMIN_ROLES.filter((role) => (claims.roles as unknown[]).includes(role))
    : [];
  return {
    state: 'valid',
    session: {
      adminId: claims.sub,
      roles,
      exp: claims.exp,
      mfaAt: typeof claims.mfaAt === 'number' ? claims.mfaAt : null,
    },
  };
}
