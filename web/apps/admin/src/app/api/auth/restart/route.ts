import { expireCookie } from '@/lib/cookie-util';
import { CHALLENGE_COOKIE, CHALLENGE_PATH } from '@/lib/cookies';
import { guardJson, jsonResponse } from '@/lib/route-util';

export const runtime = 'nodejs';

/** "Back" on step B: drop the challenge cookie so the SMS step starts clean. */
export async function POST(request: Request): Promise<Response> {
  const guarded = await guardJson(request);
  if (!guarded.ok) {
    return guarded.response;
  }
  return jsonResponse({ ok: true }, 200, [expireCookie(CHALLENGE_COOKIE, CHALLENGE_PATH, 'Strict')]);
}
