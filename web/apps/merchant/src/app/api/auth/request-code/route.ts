import { createSmsRequestHandler } from '@aiyundong/api-client/server';
import { CSRF_COOKIE } from '@/lib/cookies';

export const runtime = 'nodejs';

export const POST = createSmsRequestHandler({
  csrfCookie: CSRF_COOKIE,
  resolveBaseUrl: () => process.env.BACKEND_URL || 'http://localhost:8080',
});
