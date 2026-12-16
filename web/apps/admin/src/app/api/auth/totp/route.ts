import { SMS_CODE } from '@aiyundong/api-client/phone';
import { ADMIN_AUTH, upstream } from '@/lib/admin-api';
import { expireCookie, readCookie, serializeCookie } from '@/lib/cookie-util';
import {
  ACCESS_COOKIE,
  ACCESS_MAX_AGE,
  CHALLENGE_COOKIE,
  CHALLENGE_PATH,
  TOTP_MAX_TRIES,
  TOTP_TRIES_COOKIE,
  TOTP_TRIES_MAX_AGE,
} from '@/lib/cookies';
import { errorResponse, guardJson, jsonResponse } from '@/lib/route-util';

export const runtime = 'nodejs';

const clearChallenge = () => expireCookie(CHALLENGE_COOKIE, CHALLENGE_PATH, 'Strict');

const triesCookie = (count: number) =>
  serializeCookie({
    name: TOTP_TRIES_COOKIE,
    value: String(count),
    maxAge: count > 0 ? TOTP_TRIES_MAX_AGE : 0,
    httpOnly: true,
    sameSite: 'Strict',
    path: CHALLENGE_PATH,
  });

/**
 * Step B. Reads the challenge from its httpOnly cookie (never from the body), exchanges it with the TOTP
 * code for an access token and stores only that token (max 900 s). The backend refresh token is discarded.
 * After TOTP_MAX_TRIES wrong codes the challenge is dropped, so the admin starts again at the SMS step
 * well before the backend's 10-failure lockout. The count lasts an hour, so later rounds get one try each.
 */
export async function POST(request: Request): Promise<Response> {
  const guarded = await guardJson(request);
  if (!guarded.ok) {
    return guarded.response;
  }
  const totpCode = guarded.body.totpCode;
  if (typeof totpCode !== 'string' || !SMS_CODE.test(totpCode)) {
    return errorResponse(400, 'INVALID_INPUT');
  }
  const challenge = readCookie(request.headers.get('cookie'), CHALLENGE_COOKIE);
  if (!challenge) {
    return errorResponse(401, 'CHALLENGE_EXPIRED');
  }
  const result = await upstream<{ accessToken?: unknown; expiresIn?: unknown }>(ADMIN_AUTH.totpVerify, {
    method: 'POST',
    body: { challengeToken: challenge, totpCode },
  });
  if (!result.ok) {
    if (result.code === 'UNAUTHORIZED') {
      return errorResponse(401, 'CHALLENGE_EXPIRED', [clearChallenge()]);
    }
    if (result.code === 'INVALID_TOTP') {
      const previous = Number(readCookie(request.headers.get('cookie'), TOTP_TRIES_COOKIE));
      const tries = (Number.isInteger(previous) && previous > 0 ? Math.min(previous, 99) : 0) + 1;
      if (tries >= TOTP_MAX_TRIES) {
        return errorResponse(401, 'TOTP_TRIES_EXCEEDED', [clearChallenge(), triesCookie(tries)]);
      }
      return errorResponse(result.status, result.code, [triesCookie(tries)]);
    }
    return errorResponse(result.status, result.code);
  }
  const accessToken = result.data?.accessToken;
  if (typeof accessToken !== 'string' || accessToken.length === 0) {
    return errorResponse(502, 'UPSTREAM_UNAVAILABLE');
  }
  const expiresIn = result.data.expiresIn;
  const maxAge =
    typeof expiresIn === 'number' && Number.isInteger(expiresIn) && expiresIn > 0
      ? Math.min(expiresIn, ACCESS_MAX_AGE)
      : ACCESS_MAX_AGE;
  const access = serializeCookie({
    name: ACCESS_COOKIE,
    value: accessToken,
    maxAge,
    httpOnly: true,
    sameSite: 'Lax',
    path: '/',
  });
  return jsonResponse({ ok: true }, 200, [access, clearChallenge(), triesCookie(0)]);
}
