import { cookies } from 'next/headers';
import { ACCESS_COOKIE } from '@/lib/cookies';
import { RELAY_PATH, relayEnabled, relayTarget } from '@/modules/booking/lib/mock-relay';
import { mockCashierOrigin } from '@/modules/booking/lib/venue';

type Context = { params: Promise<{ path: string[] }> };

async function relay(method: 'GET' | 'POST', context: Context): Promise<Response> {
  const origin = mockCashierOrigin();
  const target = relayTarget(method, (await context.params).path);
  if (!relayEnabled() || !origin || !target || !(await cookies()).get(ACCESS_COOKIE)?.value) return new Response('Not found', { status: 404 });
  const upstream = await fetch(`${origin}${target}`, { method, cache: 'no-store', redirect: 'manual' });
  const html = (await upstream.text()).replaceAll('action="/pay/', `action="${RELAY_PATH}/pay/`);
  return new Response(html, { status: upstream.status, headers: { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store' } });
}

export const GET = (_request: Request, context: Context) => relay('GET', context);
export const POST = (_request: Request, context: Context) => relay('POST', context);
