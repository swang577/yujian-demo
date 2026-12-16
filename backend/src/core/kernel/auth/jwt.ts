import { createHmac } from 'node:crypto';
import { ApiException } from '../http/api.exception';
import { safeEqualText } from '../security/hash';

export interface AccessClaims {
  sub: string;
  sid: string;
  roles: string[];
  realm?: 'admin' | 'consumer';
  purpose?: 'access' | 'admin_sms_challenge';
  mfaAt?: number;
}

function encode(value: string): string {
  return Buffer.from(value).toString('base64url');
}

function sign(secret: string, data: string): string {
  return createHmac('sha256', secret).update(data).digest('base64url');
}

export function signAccessToken(
  claims: AccessClaims,
  secret: string,
  ttlSeconds: number,
  nowSeconds = Math.floor(Date.now() / 1000),
): string {
  const header = encode(JSON.stringify({ alg: 'HS256', typ: 'JWT' }));
  const body = encode(JSON.stringify({ ...claims, iat: nowSeconds, exp: nowSeconds + ttlSeconds }));
  return `${header}.${body}.${sign(secret, `${header}.${body}`)}`;
}

export function verifyAccessToken(token: string, secret: string, nowSeconds = Math.floor(Date.now() / 1000)): AccessClaims {
  const parts = token.split('.');
  if (parts.length !== 3) throw new ApiException(401, 'UNAUTHORIZED');
  const header = parts[0] ?? '';
  const body = parts[1] ?? '';
  const signature = parts[2] ?? '';
  if (!safeEqualText(signature, sign(secret, `${header}.${body}`))) throw new ApiException(401, 'UNAUTHORIZED');
  let parsed: Partial<AccessClaims> & { exp?: number };
  try {
    parsed = JSON.parse(Buffer.from(body, 'base64url').toString('utf8')) as Partial<AccessClaims> & { exp?: number };
  } catch {
    throw new ApiException(401, 'UNAUTHORIZED');
  }
  if (typeof parsed.exp !== 'number' || parsed.exp <= nowSeconds) throw new ApiException(401, 'UNAUTHORIZED');
  if (typeof parsed.sub !== 'string' || typeof parsed.sid !== 'string' || !Array.isArray(parsed.roles)) {
    throw new ApiException(401, 'UNAUTHORIZED');
  }
  const realm = parsed.realm === 'admin' ? 'admin' : 'consumer';
  const purpose = parsed.purpose === 'admin_sms_challenge' ? 'admin_sms_challenge' : 'access';
  return {
    sub: parsed.sub,
    sid: parsed.sid,
    roles: parsed.roles.map(String),
    realm,
    purpose,
    ...(typeof parsed.mfaAt === 'number' ? { mfaAt: parsed.mfaAt } : {}),
  };
}
