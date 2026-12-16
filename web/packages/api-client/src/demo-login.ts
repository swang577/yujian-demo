/**
 * One-click sign-in for the local demo. It is NOT a bypass: the backend still sends a real code through its
 * normal SMS flow and verifies it. This helper only reads that code from the local mock SMS inbox, so a
 * tester does not have to open the inbox and copy it. Off unless APP_ENV=local, DEMO_LOGIN=1 and the
 * backend and mock inbox are on this machine. Only the fixed sample accounts below can be used.
 */

export type DemoAccount = {
  id: string;
  app: 'player' | 'merchant';
  /** 11-digit sample number, fake and local only. */
  phone: string;
  zh: string;
  en: string;
  zhNote: string;
  enNote: string;
};

export const DEMO_ACCOUNTS: readonly DemoAccount[] = [
  {
    id: 'family',
    app: 'player',
    phone: '13900003201',
    zh: '家庭球员',
    en: 'Family player',
    zhNote: '有孩子、课程和预约，适合看订场与约教练',
    enNote: 'Has a child, lessons and bookings. Best for courts and coaching.',
  },
  {
    id: 'family2',
    app: 'player',
    phone: '13900003202',
    zh: '第二个家庭',
    en: 'Second family',
    zhNote: '用来试分摊费用与转让预约',
    enNote: 'For trying shared fees and transferring a booking.',
  },
  {
    id: 'shopper',
    app: 'player',
    phone: '13900006341',
    zh: '商城买家',
    en: 'Shop buyer',
    zhNote: '有已完成的订单，可看自提、换货与退款',
    enNote: 'Has finished orders: pickup, exchange and refund.',
  },
  {
    id: 'owner',
    app: 'merchant',
    phone: '13900002222',
    zh: '场馆老板（静安羽毛球馆）',
    en: 'Venue owner (Jing’an badminton)',
    zhNote: '看场地、前台、课程和报表',
    enNote: 'Courts, front desk, classes and reports.',
  },
  {
    id: 'coach',
    app: 'merchant',
    phone: '13900003111',
    zh: '击剑教练 韩征',
    en: 'Fencing coach Han Zheng',
    zhNote: '只看自己的课表',
    enNote: 'Sees only their own schedule.',
  },
];

type Env = Record<string, string | undefined>;

const LOOPBACK = new Set(['127.0.0.1', 'localhost', '[::1]']);

function isLoopback(raw: string): boolean {
  try {
    const url = new URL(raw);
    return ['http:', 'https:'].includes(url.protocol) && LOOPBACK.has(url.hostname);
  } catch {
    return false;
  }
}

export function mockSmsOrigin(env: Env = process.env): string {
  return (env.CHINA_MOCK_URL?.trim() || 'http://127.0.0.1:4600').replace(/\/$/, '');
}

/** True only for a local run that opted in, with the backend and mock inbox on this machine. */
export function demoLoginEnabled(env: Env = process.env): boolean {
  if (env.APP_ENV !== 'local' || env.DEMO_LOGIN !== '1') return false;
  return isLoopback(env.BACKEND_URL?.trim() || 'http://localhost:8080') && isLoopback(mockSmsOrigin(env));
}

export function demoAccountsFor(app: DemoAccount['app'], env: Env = process.env): DemoAccount[] {
  return demoLoginEnabled(env) ? DEMO_ACCOUNTS.filter((a) => a.app === app) : [];
}

export function findDemoAccount(app: DemoAccount['app'], id: unknown): DemoAccount | null {
  return DEMO_ACCOUNTS.find((a) => a.app === app && a.id === id) ?? null;
}

type Sms = { id: string; template: string; code: string | null; createdAt: string };

async function inbox(origin: string, e164: string, fetchImpl: typeof fetch): Promise<Sms[]> {
  const res = await fetchImpl(`${origin}/sms/messages?phone=${encodeURIComponent(e164)}`, { cache: 'no-store' });
  if (!res.ok) return [];
  const body = (await res.json().catch(() => null)) as { messages?: Sms[] } | null;
  return (body?.messages ?? []).filter((m) => m.template === 'sms.verify' && typeof m.code === 'string');
}

export type DemoCode = { ok: true; code: string } | { ok: false; reason: 'disabled' | 'request_failed' | 'no_code' };

/** Asks the backend to text a sign-in code to a sample number and returns the code the mock inbox received. */
export async function obtainDemoCode(options: {
  backendUrl: string;
  requestPath: string;
  phone: string;
  env?: Env;
  fetchImpl?: typeof fetch;
  sleep?: (ms: number) => Promise<void>;
  now?: () => number;
}): Promise<DemoCode> {
  const env = options.env ?? process.env;
  if (!demoLoginEnabled(env)) return { ok: false, reason: 'disabled' };
  const fetchImpl = options.fetchImpl ?? fetch;
  const sleep = options.sleep ?? ((ms: number) => new Promise<void>((r) => setTimeout(r, ms)));
  const now = options.now ?? Date.now;
  const origin = mockSmsOrigin(env);
  const e164 = `+86${options.phone}`;
  try {
    const seen = new Set((await inbox(origin, e164, fetchImpl)).map((m) => m.id));
    const sent = await fetchImpl(`${options.backendUrl.replace(/\/$/, '')}${options.requestPath}`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', accept: 'application/json', 'idempotency-key': crypto.randomUUID() },
      body: JSON.stringify({ phone: e164 }),
      cache: 'no-store',
    });
    if (sent.ok) {
      for (let i = 0; i < 12; i += 1) {
        const fresh = (await inbox(origin, e164, fetchImpl)).filter((m) => !seen.has(m.id));
        const latest = fresh[fresh.length - 1];
        if (latest?.code) return { ok: true, code: latest.code };
        await sleep(400);
      }
      return { ok: false, reason: 'no_code' };
    }
    // Resend cooldown (60 s): the code from a moment ago is still valid, so use it instead of making the tester wait.
    if (sent.status === 429 || sent.status === 400) {
      const recent = (await inbox(origin, e164, fetchImpl)).filter((m) => now() - Date.parse(m.createdAt) < 4 * 60_000);
      const latest = recent[recent.length - 1];
      if (latest?.code) return { ok: true, code: latest.code };
    }
    return { ok: false, reason: 'request_failed' };
  } catch {
    return { ok: false, reason: 'request_failed' };
  }
}
