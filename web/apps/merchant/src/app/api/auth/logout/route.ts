import { createLogoutHandler } from '@aiyundong/api-client/server';
import { ACCESS_COOKIE, CSRF_COOKIE, REFRESH_COOKIE, TENANT_COOKIE } from '@/lib/cookies';

export const runtime = 'nodejs';

const base = createLogoutHandler({
  cookies: {
    access: ACCESS_COOKIE,
    refresh: REFRESH_COOKIE,
    csrf: CSRF_COOKIE,
  },
});

/** Shared logout plus clearing the selected-tenant cookie. */
export async function POST(request: Request): Promise<Response> {
  const res = await base(request);
  if (res.ok) {
    const secure = process.env.APP_ENV !== 'local' ? '; Secure' : '';
    res.headers.append('set-cookie', `${TENANT_COOKIE}=; Path=/; Max-Age=0; HttpOnly; SameSite=Lax${secure}`);
  }
  return res;
}
