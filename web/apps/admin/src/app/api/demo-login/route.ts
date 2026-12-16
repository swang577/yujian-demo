import { readFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { createHmac } from 'node:crypto';
import { demoLoginEnabled, obtainDemoCode } from '@aiyundong/api-client/server';
import { ADMIN_AUTH, backendUrl, upstream } from '@/lib/admin-api';
import { serializeCookie } from '@/lib/cookie-util';
import { ACCESS_COOKIE, ACCESS_MAX_AGE } from '@/lib/cookies';
import { errorResponse, guardJson, jsonResponse } from '@/lib/route-util';

export const runtime = 'nodejs';

/** The sample platform admin that the local setup creates. */
const PHONE = '13900009999';

function totp(secret: string): string {
  const alphabet = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';
  const bits = [...secret.toUpperCase().replace(/[^A-Z2-7]/g, '')]
    .map((c) => alphabet.indexOf(c).toString(2).padStart(5, '0'))
    .join('');
  const key = Buffer.from((bits.match(/.{8}/g) ?? []).map((b) => parseInt(b, 2)));
  const counter = Buffer.alloc(8);
  counter.writeBigUInt64BE(BigInt(Math.floor(Date.now() / 30_000)));
  const mac = createHmac('sha1', key).update(counter).digest();
  const at = mac[mac.length - 1]! & 0xf;
  return String((mac.readUInt32BE(at) & 0x7fffffff) % 1_000_000).padStart(6, '0');
}

async function signIn(): Promise<{ token: string } | { error: string }> {
  const file = process.env.DEMO_ADMIN_SECRET_FILE || resolve(process.cwd(), '../../../infra/demo/.run/admin-totp.secret');
  const secret = (await readFile(file, 'utf8').catch(() => '')).trim();
  if (!secret) return { error: 'UPSTREAM_UNAVAILABLE' };
  const got = await obtainDemoCode({ backendUrl: backendUrl(), requestPath: ADMIN_AUTH.smsRequest, phone: PHONE });
  if (!got.ok) return { error: 'RATE_LIMITED' };
  const sms = await upstream<{ challengeToken: string }>(ADMIN_AUTH.smsVerify, {
    method: 'POST',
    body: { phone: `+86${PHONE}`, code: got.code },
  });
  if (!sms.ok) return { error: sms.code };
  const done = await upstream<{ accessToken: string }>(ADMIN_AUTH.totpVerify, {
    method: 'POST',
    body: { challengeToken: sms.data.challengeToken, totpCode: totp(secret) },
  });
  return done.ok ? { token: done.data.accessToken } : { error: done.code };
}

/**
 * Local demo only (APP_ENV=local, DEMO_LOGIN=1, backend on this computer). Goes through the normal SMS and
 * authenticator checks, using the mock inbox and the secret the local sample-data setup saved.
 */
export async function POST(request: Request): Promise<Response> {
  if (!demoLoginEnabled()) return errorResponse(404, 'NOT_FOUND');
  const guarded = await guardJson(request);
  if (!guarded.ok) return guarded.response;
  const result = await signIn();
  if ('error' in result) return errorResponse(result.error === 'RATE_LIMITED' ? 429 : 502, result.error);
  return jsonResponse({ ok: true }, 200, [
    serializeCookie({ name: ACCESS_COOKIE, value: result.token, maxAge: ACCESS_MAX_AGE, httpOnly: true, sameSite: 'Lax', path: '/' }),
  ]);
}
