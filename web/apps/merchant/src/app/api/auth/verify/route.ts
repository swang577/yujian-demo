import { createVerifyHandler, MERCHANT_SMS_VERIFY_PATH } from '@aiyundong/api-client/server';
import { ACCESS_COOKIE, CSRF_COOKIE, REFRESH_COOKIE } from '@/lib/cookies';

export const runtime = 'nodejs';

export const POST = createVerifyHandler({
  cookies: {
    access: ACCESS_COOKIE,
    refresh: REFRESH_COOKIE,
    csrf: CSRF_COOKIE,
  },
  resolveBaseUrl: () => process.env.BACKEND_URL || 'http://localhost:8080',
  upstreamPath: MERCHANT_SMS_VERIFY_PATH,
});
