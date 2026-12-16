import { MAINLAND_MOBILE } from '@aiyundong/api-client/phone';
import { ADMIN_AUTH, upstream } from '@/lib/admin-api';
import { errorResponse, guardJson, jsonResponse } from '@/lib/route-util';

export const runtime = 'nodejs';

export async function POST(request: Request): Promise<Response> {
  const guarded = await guardJson(request);
  if (!guarded.ok) {
    return guarded.response;
  }
  const phone = guarded.body.phone;
  if (typeof phone !== 'string' || !MAINLAND_MOBILE.test(phone)) {
    return errorResponse(400, 'INVALID_INPUT');
  }
  const result = await upstream(ADMIN_AUTH.smsRequest, { method: 'POST', body: { phone: `+86${phone}` } });
  if (!result.ok) {
    return errorResponse(result.status, result.code);
  }
  return jsonResponse({ ok: true });
}
