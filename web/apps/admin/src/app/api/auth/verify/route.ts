import { MAINLAND_MOBILE, SMS_CODE } from '@aiyundong/api-client/phone';
import { ADMIN_AUTH, upstream } from '@/lib/admin-api';
import { expireCookie, serializeCookie } from '@/lib/cookie-util';
import { CHALLENGE_COOKIE, CHALLENGE_MAX_AGE, CHALLENGE_PATH } from '@/lib/cookies';
import { errorResponse, guardJson, jsonResponse } from '@/lib/route-util';

export const runtime = 'nodejs';

const SECRET = /^[A-Z2-7]{16,64}$/;
const OTPAUTH_PREFIX = 'otpauth://totp/';

/**
 * Step A to B. Verifies the SMS code, parks the challenge token in an httpOnly cookie, then probes
 * `totp/enroll` because the backend does not say whether the admin is enrolled (gap B5):
 * 200 means first-time enrolment, 409 TOTP_ALREADY_ENROLLED means plain TOTP entry.
 * Never log bodies; the secret leaves this process only in this one response.
 */
export async function POST(request: Request): Promise<Response> {
  const guarded = await guardJson(request);
  if (!guarded.ok) {
    return guarded.response;
  }
  const { phone, code } = guarded.body;
  if (typeof phone !== 'string' || !MAINLAND_MOBILE.test(phone) || typeof code !== 'string' || !SMS_CODE.test(code)) {
    return errorResponse(400, 'INVALID_INPUT');
  }
  const verified = await upstream<{ challengeToken?: unknown }>(ADMIN_AUTH.smsVerify, {
    method: 'POST',
    body: { phone: `+86${phone}`, code },
  });
  // Any failure from here on also drops a challenge left over from an earlier attempt.
  const dropChallenge = [expireCookie(CHALLENGE_COOKIE, CHALLENGE_PATH, 'Strict')];
  if (!verified.ok) {
    return errorResponse(verified.status, verified.code, dropChallenge);
  }
  const challenge = verified.data?.challengeToken;
  if (typeof challenge !== 'string' || challenge.length === 0 || challenge.length > 4096) {
    return errorResponse(502, 'UPSTREAM_UNAVAILABLE', dropChallenge);
  }

  const cookie = serializeCookie({
    name: CHALLENGE_COOKIE,
    value: challenge,
    maxAge: CHALLENGE_MAX_AGE,
    httpOnly: true,
    sameSite: 'Strict',
    path: CHALLENGE_PATH,
  });

  const probe = await upstream<{ secret?: unknown; otpauthUri?: unknown }>(ADMIN_AUTH.totpEnroll, {
    method: 'POST',
    body: { challengeToken: challenge },
  });
  if (probe.ok) {
    const { secret, otpauthUri } = probe.data ?? {};
    if (
      typeof secret !== 'string' ||
      !SECRET.test(secret) ||
      typeof otpauthUri !== 'string' ||
      !otpauthUri.startsWith(OTPAUTH_PREFIX) ||
      otpauthUri.length > 1024
    ) {
      return errorResponse(502, 'UPSTREAM_UNAVAILABLE', dropChallenge);
    }
    return jsonResponse({ ok: true, step: 'enroll', secret, otpauthUri }, 200, [cookie]);
  }
  if (probe.status === 409 && probe.code === 'TOTP_ALREADY_ENROLLED') {
    return jsonResponse({ ok: true, step: 'totp' }, 200, [cookie]);
  }
  return errorResponse(probe.status, probe.code, dropChallenge);
}
