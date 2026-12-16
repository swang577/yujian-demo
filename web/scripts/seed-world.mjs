#!/usr/bin/env node
// Builds the whole sample world of the recorded demo on an EMPTY local database.
// 在全新的本地数据库上生成演示视频所用的整套示例数据。仅限本机。
//
// Usage: node web/scripts/seed-world.mjs   (Node 22+, no dependencies; normally run by infra/demo/demo.sh)
//
// Talks only to the local backend HTTP API and the local mock (SMS inbox + mock cashier), and runs
// seed-demo.mjs for the parts that script already covers. The first platform admin must exist first:
//   npm run admin:bootstrap -- --phone +8613900009999      (demo.sh runs the compiled copy in the container)
// This script enrols that admin's authenticator and keeps the secret in <state dir>/admin-totp.secret (0600).
// The secret and the codes are never printed.
//
//   SEED_API_URL    default http://localhost:8080   (refused unless local)
//   SEED_MOCK_URL   default http://localhost:4600   (refused unless local)
//   SEED_STATE_DIR  default <workspace>/infra/demo/.run
//
// Exit codes: 0 done, 1 failed (safe to run again), 3 the database already has an admin that this
// script did not set up (someone's existing data): nothing was changed.
import { spawn } from 'node:child_process';
import { createHmac, randomUUID } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';

const LOCAL_HOSTS = new Set(['localhost', '127.0.0.1', '[::1]']);
function localOnly(value) {
  const url = new URL(value);
  if (url.protocol !== 'http:' || !LOCAL_HOSTS.has(url.hostname) || url.username || url.password) {
    throw new Error(`Refusing non-local URL: ${url.host} / 拒绝非本地地址`);
  }
  return url.origin;
}
const API = localOnly(process.env.SEED_API_URL ?? 'http://localhost:8080');
const MOCK = localOnly(process.env.SEED_MOCK_URL ?? 'http://localhost:4600');

const here = dirname(fileURLToPath(import.meta.url));
const STATE = resolve(process.env.SEED_STATE_DIR ?? join(here, '..', '..', 'infra', 'demo', '.run'));
mkdirSync(STATE, { recursive: true });
const SECRET_FILE = join(STATE, 'admin-totp.secret');
const SESSION_FILE = join(STATE, 'seed-sessions.json');
const ADMIN_SESSION_FILE = join(STATE, 'seed-admin-session.json');

const MARK = '（示例）';
const VENUE_NAME = `静安羽毛球馆${MARK}`;
const FENCING_NAME = `浦东击剑俱乐部${MARK}`;
const phones = {
  admin: '+8613900009999',
  owner: '+8613900002222',
  fencingOwner: '+8613900003301',
  family: '+8613900003201',
  family2: '+8613900003202',
  buyer: '+8613900006341',
};
const VENUE_COACHES = [
  ['+8613900003101', `陈斌${MARK}`],
  ['+8613900003102', `许佳${MARK}`],
  ['+8613900003103', `马超${MARK}`],
];
const FENCING_COACHES = [
  ['+8613900003111', `韩征${MARK}`],
  ['+8613900003112', `苏岚${MARK}`],
];

const step = (text) => console.log(`\n== ${text}`);
const note = (text) => console.log(`  ${text}`);

class ApiError extends Error {
  constructor(method, path, status, code) {
    super(`${method} ${path} -> ${status} ${code}`);
    this.status = status;
    this.code = code;
  }
}

async function api(method, path, { token, tenant, body, key } = {}) {
  for (let attempt = 0; ; attempt++) {
    // Its own client address, so seeding does not use up the hourly text-message allowance of the sign-in buttons.
    const headers = { 'x-forwarded-for': '198.51.100.20' };
    if (token) headers.authorization = `Bearer ${token}`;
    if (tenant) headers['x-tenant-id'] = tenant;
    if (key) headers['idempotency-key'] = key;
    if (body !== undefined) headers['content-type'] = 'application/json';
    const res = await fetch(API + path, { method, headers, redirect: 'error', body: body === undefined ? undefined : JSON.stringify(body) });
    const text = await res.text();
    const data = text ? JSON.parse(text) : null;
    if (res.ok) return data;
    if (res.status === 429 && attempt < 3 && !path.startsWith('/v1/admin/auth/')) {
      await sleep(30_000);
      continue;
    }
    throw new ApiError(method, path, res.status, data?.error?.code ?? 'UNKNOWN');
  }
}

/** Polls until `read` returns something truthy: payments, refunds and slot generation settle a moment later. */
async function until(what, read, seconds = 90) {
  for (const end = Date.now() + seconds * 1000; Date.now() < end; await sleep(1_000)) {
    const value = await read();
    if (value) return value;
  }
  throw new Error(`timed out waiting for ${what}`);
}

async function smsCode(phone, since) {
  return until(
    'the code in the mock SMS inbox',
    async () => {
      const res = await fetch(`${MOCK}/sms/messages`, { redirect: 'error' });
      const { messages } = await res.json();
      return messages.filter((m) => m.phone === phone && m.code && Date.parse(m.createdAt) >= since).sort((a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt))[0]?.code;
    },
    15,
  );
}

// Refresh tokens rotate and are shared with seed-demo.mjs through SESSION_FILE, so the file is re-read every time.
const readCache = () => (existsSync(SESSION_FILE) ? JSON.parse(readFileSync(SESSION_FILE, 'utf8')) : {});
let signedIn = new Map();

async function login(phone) {
  if (signedIn.has(phone)) return signedIn.get(phone);
  const key = `${API} ${phone}`;
  const cached = readCache()[key];
  let pair = cached ? await api('POST', '/v1/auth/token/refresh', { body: { refreshToken: cached } }).catch(() => null) : null;
  for (let attempt = 0; !pair && attempt < 4; attempt++) {
    try {
      const since = Date.now() - 5_000;
      await api('POST', '/v1/auth/sms/request', { body: { phone } });
      const code = await smsCode(phone, since);
      pair = await api('POST', '/v1/auth/sms/verify', { body: { phone, code, platform: 'web_merchant', deviceLabel: 'seed-world' } });
    } catch (error) {
      if (['OTP_PHONE_DAILY_LIMIT', 'OTP_IP_HOURLY_LIMIT'].includes(error.code)) throw error;
      note(`sign-in retry in 62 s (${error.code ?? error.message})`);
      await sleep(62_000);
    }
  }
  if (!pair) throw new Error('Could not sign in / 登录失败');
  writeFileSync(SESSION_FILE, JSON.stringify({ ...readCache(), [key]: pair.refreshToken }), { mode: 0o600 });
  const session = { token: pair.accessToken, userId: pair.user.id };
  signedIn.set(phone, session);
  return session;
}

function totp(secret) {
  const alphabet = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';
  const bits = [...secret.toUpperCase().replace(/[^A-Z2-7]/g, '')].map((c) => alphabet.indexOf(c).toString(2).padStart(5, '0')).join('');
  const key = Buffer.from((bits.match(/.{8}/g) ?? []).map((b) => Number.parseInt(b, 2)));
  const counter = Buffer.alloc(8);
  counter.writeBigUInt64BE(BigInt(Math.floor(Date.now() / 30_000)));
  const mac = createHmac('sha1', key).update(counter).digest();
  const at = mac[mac.length - 1] & 15;
  return String((mac.readUInt32BE(at) & 0x7fffffff) % 1_000_000).padStart(6, '0');
}

class ForeignAdmin extends Error {}

// Kept between runs for ten of its fifteen minutes: the backend allows five admin codes per quarter hour.
let adminSession = existsSync(ADMIN_SESSION_FILE) ? JSON.parse(readFileSync(ADMIN_SESSION_FILE, 'utf8')) : null;
/** One authenticator attempt per sign-in, never a retry: ten wrong codes lock the admin. */
async function admin() {
  if (adminSession?.api === API && Date.now() - adminSession.at < 10 * 60_000) {
    const still = await fetch(`${API}/v1/admin/shop/locations`, { headers: { authorization: `Bearer ${adminSession.token}` }, redirect: 'error' });
    if (still.status !== 401) return adminSession.token;
  }
  const since = Date.now() - 5_000;
  try {
    await api('POST', '/v1/admin/auth/sms/request', { body: { phone: phones.admin } });
  } catch (error) {
    if (error.code === 'ADMIN_NOT_FOUND') {
      throw new ForeignAdmin('There is no platform admin with the demo number. On an empty database run ./demo/demo.sh setup, which creates it; if this database has its own admin, it is left alone.');
    }
    throw error;
  }
  const code = await smsCode(phones.admin, since);
  const { challengeToken } = await api('POST', '/v1/admin/auth/sms/verify', { body: { phone: phones.admin, code } });
  let secret = existsSync(SECRET_FILE) ? readFileSync(SECRET_FILE, 'utf8').trim() : '';
  if (!secret) {
    try {
      ({ secret } = await api('POST', '/v1/admin/auth/totp/enroll', { body: { challengeToken } }));
    } catch (error) {
      if (error.code === 'TOTP_ALREADY_ENROLLED') throw new ForeignAdmin(`The admin already has an authenticator and ${SECRET_FILE} does not exist, so this database was set up another way.`);
      throw error;
    }
    writeFileSync(SECRET_FILE, `${secret}\n`, { mode: 0o600 });
    note('enrolled the admin authenticator (secret kept in the untracked state folder)');
  }
  let session;
  try {
    session = await api('POST', '/v1/admin/auth/totp/verify', { body: { challengeToken, totpCode: totp(secret) } });
  } catch (error) {
    if (error.code !== 'TOTP_NOT_ENROLLED') throw error;
    // A secret file left over from an earlier database: enrol this one.
    ({ secret } = await api('POST', '/v1/admin/auth/totp/enroll', { body: { challengeToken } }));
    writeFileSync(SECRET_FILE, `${secret}\n`, { mode: 0o600 });
    session = await api('POST', '/v1/admin/auth/totp/verify', { body: { challengeToken, totpCode: totp(secret) } });
  }
  adminSession = { api: API, token: session.accessToken, at: Date.now() };
  writeFileSync(ADMIN_SESSION_FILE, JSON.stringify(adminSession), { mode: 0o600 });
  return adminSession.token;
}

async function seedDemo(...args) {
  const env = {
    ...process.env,
    SEED_API_URL: API,
    SEED_MOCK_URL: MOCK,
    SEED_SESSION_FILE: SESSION_FILE,
    SEED_ADMIN_TOKEN: await admin(),
  };
  return new Promise((done, fail) => {
    const child = spawn(process.execPath, [join(here, 'seed-demo.mjs'), ...args], { env, stdio: ['ignore', 'pipe', 'inherit'] });
    let out = '';
    child.stdout.on('data', (chunk) => (out += chunk));
    child.on('error', fail);
    child.on('close', (status) => {
      // The child rotated the refresh tokens it used: sign in again from the file when needed.
      signedIn = new Map();
      if (status === 0) return done();
      console.log(out);
      fail(new Error(`seed-demo.mjs ${args.join(' ')} failed (see above)`));
    });
  });
}

const today = () => new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Shanghai' }).format(new Date());
const plusDays = (day, count) => new Date(Date.parse(`${day}T00:00:00Z`) + count * 86_400_000).toISOString().slice(0, 10);

async function ownedTenant(phone, name) {
  const { token } = await login(phone);
  return (await api('GET', '/v1/me/tenants', { token })).tenants.find((t) => t.displayName === name);
}

async function asTenant(phone, tenantId) {
  const { token } = await login(phone);
  return { token, tenant: tenantId };
}

// --- 1. the badminton venue, entered by the platform admin as verified -------------------------------
async function venue() {
  step('badminton venue, courts, prices, stringing');
  let tenant = await ownedTenant(phones.owner, VENUE_NAME);
  if (!tenant) {
    const made = await api('POST', '/v1/admin/venues', {
      token: await admin(),
      body: {
        type: 'venue',
        displayName: VENUE_NAME,
        legalName: VENUE_NAME,
        ownerPhone: phones.owner,
        ownerName: `静安店主${MARK}`,
        location: { name: '静安店', addressLine: '静安区示例路 1 号', cityCode: '310100', districtCode: '310106' },
        uscc: '91310000MA1FL00000',
        legalRepresentativeName: `示例法人${MARK}`,
        contactPhone: phones.owner,
        bankAccountName: VENUE_NAME,
        offlineVerificationNote: '本地演示的虚构场馆，由示例数据脚本创建，无真实证照。',
      },
    });
    tenant = { id: made.tenantId, status: made.status };
  }
  tenant = await until('the venue to be verified', async () => {
    const row = await ownedTenant(phones.owner, VENUE_NAME);
    return row?.status === 'verified' ? row : null;
  }, 30);
  const auth = await asTenant(phones.owner, tenant.id);
  const { locations } = await api('GET', `/v1/tenants/${tenant.id}/locations`, auth);
  const location = locations.find((l) => l.isPrimary) ?? locations[0];
  if (!location) throw new Error('the sample venue has no location');

  const listed = await api('GET', `/v1/scheduling/resources?locationId=${location.id}&type=court`, auth);
  const courts = listed.items ?? listed.resources ?? listed;
  for (let n = 1; n <= 8; n++) {
    const name = `${n} 号场`;
    let court = courts.find((c) => c.name === name);
    if (!court) court = await api('POST', '/v1/scheduling/resources', { ...auth, body: { locationId: location.id, type: 'court', name, slotMinutes: 60, displayIndex: n, sportId: 'badminton' } });
    // Opening hours are set every time: it is the same rule set, and a court without them has no times to book.
    const from = today();
    const schedule = await api('GET', `/v1/scheduling/resources/${court.id}/schedule?from=${from}&to=${plusDays(from, 7)}`, auth);
    if (!(schedule.rules?.length || schedule.slots?.length)) {
      await api('PUT', `/v1/scheduling/resources/${court.id}/availability-rules`, {
        ...auth,
        body: { rules: [0, 1, 2, 3, 4, 5, 6].map((dayOfWeek) => ({ dayOfWeek, startLocalTime: '09:00', endLocalTime: '22:00', effectiveFrom: from })) },
      });
    }
  }
  // Prices and rules are only written on a venue that has none, so later edits by hand stay.
  const grid = await api('GET', `/v1/court-booking/venues/${location.id}/grid?date=${plusDays(today(), 1)}`, auth);
  const priced = grid.resources.some((r) => r.slots.some((s) => s.priceFen !== null));
  if (!priced) {
    await api('PUT', `/v1/court-booking/locations/${location.id}/pricing`, {
      ...auth,
      body: { basePriceFenPerHour: 8000, peakMultiplier: 1.5, weekdayPromoMultiplier: 0.8, weekdayPromoStartLocal: '09:00', weekdayPromoEndLocal: '17:00' },
    });
    await api('PUT', `/v1/scheduling/locations/${location.id}/booking-rules`, { ...auth, body: { advanceDays: 14, cancelCutoffHours: 24 } });
  }

  const current = await api('GET', `/v1/stringing/merchant/locations/${location.id}`, auth).catch((error) => {
    if (error.status === 404) return null;
    throw error;
  });
  if (!current?.enabled) {
    await api('PUT', `/v1/stringing/merchant/locations/${location.id}`, { ...auth, body: { enabled: true, labourFeeFen: 3000, turnaroundHours: 24 } });
  }
  const after = await api('GET', `/v1/stringing/merchant/locations/${location.id}`, auth);
  if (!(after.strings ?? []).some((s) => s.name === 'BG65')) {
    await api('POST', `/v1/stringing/merchant/locations/${location.id}/strings`, { ...auth, body: { brand: 'YONEX', name: 'BG65', priceFen: 5000, tensionMinLbs: 18, tensionMaxLbs: 30 } });
  }

  // Coaches are added by the admin first, because that is the API that sets their display names.
  for (const [phone, displayName] of VENUE_COACHES) {
    await api('POST', `/v1/admin/venues/${tenant.id}/staff`, { token: await admin(), body: { phone, displayName, role: 'coach' } });
  }
  note(`${VENUE_NAME}: 8 courts, open 09:00-22:00, ¥80/h, stringing on`);
  return { id: tenant.id, locationId: location.id };
}

// --- 2. the two families -----------------------------------------------------------------------------
async function household(phone, name, members) {
  const { token } = await login(phone);
  const { households } = await api('GET', '/v1/profiles/households/mine', { token });
  const home = households[0] ?? { ...(await api('POST', '/v1/profiles/households', { token, body: { name } })), members: [] };
  const ids = {};
  for (const member of members) {
    const found = (home.members ?? []).find((m) => (member.who === 'self' ? m.who === 'self' : (m.name ?? m.displayName) === member.name));
    ids[member.who] = found?.id ?? (await api('POST', `/v1/profiles/households/${home.id}/members`, { token, body: member })).id;
  }
  return ids;
}

async function families() {
  step('two sample families and the buyer');
  const lin = await household(phones.family, `林家${MARK}`, [
    { who: 'self', name: `林先生${MARK}`, sex: 'male', dateOfBirth: '1984-05-20' },
    { who: 'child', name: `林小朵${MARK}`, sex: 'female', dateOfBirth: '2015-05-01' },
  ]);
  const zhou = await household(phones.family2, `周家${MARK}`, [{ who: 'self', name: `小周${MARK}`, sex: 'female', dateOfBirth: '1992-03-10' }]);
  await login(phones.buyer);
  return { lin, zhou };
}

// --- 3. clubs, fencing, and everything seed-demo.mjs already knows how to make ------------------------
async function clubsAndContent() {
  step('clubs: 浦东击剑 and 徐汇飞羽');
  // Entered as verified by the admin. seed-demo's own route uploads a licence image, and the upload address
  // of the local stack (http://localstack:4566) only resolves inside Docker.
  const clubs = [
    { owner: phones.fencingOwner, name: FENCING_NAME, addressLine: '浦东新区示例路 8 号', districtCode: '310115' },
    { owner: '+8613900003302', name: `徐汇飞羽俱乐部${MARK}`, addressLine: '徐汇区示例路 6 号', districtCode: '310104' },
  ];
  for (const club of clubs) {
    if (await ownedTenant(club.owner, club.name)) continue;
    await api('POST', '/v1/admin/venues', {
      token: await admin(),
      body: {
        type: 'club',
        displayName: club.name,
        legalName: club.name,
        ownerPhone: club.owner,
        location: { name: club.name, addressLine: club.addressLine, cityCode: '310100', districtCode: club.districtCode },
        uscc: '91310000MA1FL00000',
        legalRepresentativeName: `示例法人${MARK}`,
        contactPhone: club.owner,
        bankAccountName: club.name,
        offlineVerificationNote: '本地演示的虚构俱乐部，由示例数据脚本创建，无真实证照。',
      },
    });
  }
  await seedDemo('--clubs-only');
  const fencing = await ownedTenant(phones.fencingOwner, FENCING_NAME);
  if (fencing?.status !== 'verified') throw new Error(`${FENCING_NAME} is not verified`);
  for (const [phone, displayName] of FENCING_COACHES) {
    await api('POST', `/v1/admin/venues/${fencing.id}/staff`, { token: await admin(), body: { phone, displayName, role: 'coach' } });
  }
  step('fencing coaches, classes and the package');
  await seedDemo('--fencing-only');
  step('badminton coaches, classes, packages, posts, reviews, games, tournaments, rankings');
  await seedDemo();
  return { id: fencing.id };
}

// --- 4. gear catalogue and shop ----------------------------------------------------------------------
async function shopCatalogue() {
  step('gear catalogue, shop products and stock');
  const some = await api('GET', '/v1/gear-catalog/products?limit=1', { token: (await login(phones.owner)).token });
  if (!some.items.length) await api('POST', '/v1/gear-catalog/admin/import/demo', { token: await admin(), body: {} });
  const sale = await api('GET', '/v1/admin/shop/listings?limit=50', { token: await admin() });
  if (!sale.items.length) await api('PUT', '/v1/admin/shop/settings', { token: await admin(), body: { shippingFeeFen: 1200, freeShippingThresholdFen: 29900 } });
  await seedDemo('--shop-only');
  await api('POST', '/v1/gear-search/admin/reindex', { token: await admin(), body: {} }).catch((error) => note(`gear search index not rebuilt (${error.message})`));
}

// --- 5. paying through the mock cashier, as the checkout page does -----------------------------------
async function pay(token, orderId) {
  const intent = await api('POST', `/v1/orders/${orderId}/payments`, { token, key: orderId, body: { provider: 'mock', clientType: 'web' } });
  const prepay = /prepay_[0-9a-f-]+/.exec(JSON.stringify(intent))?.[0];
  if (!prepay) throw new Error('the payment intent has no mock checkout id');
  const res = await fetch(`${MOCK}/pay/checkout/${prepay}/pay`, { method: 'POST', redirect: 'manual' });
  if (res.status >= 400) throw new Error(`mock cashier answered ${res.status}`);
  await until('the payment to be recorded', async () => {
    const order = await api('GET', `/v1/orders/${orderId}`, { token });
    return ['paid', 'fulfilled', 'completed'].includes(order.status);
  });
}

async function freeSlots(read, count) {
  return until('bookable times to be generated', async () => {
    const slots = await read();
    return slots.length >= count ? slots : null;
  });
}

async function familyBookings(venueInfo, fencing) {
  step('a paid court booking to share, one to hand over, and a paid fencing trial lesson');
  const { token } = await login(phones.family);
  const { token: viewer } = await login(phones.owner);
  const mine = async () => (await api('GET', '/v1/court-booking/bookings?limit=20', { token })).items.filter((b) => ['confirmed', 'checked_in'].includes(b.status));
  for (const court of ['1 号场', '2 号场']) {
    if ((await mine()).some((b) => b.pricingSnapshot.resourceName === court)) {
      note(`court booking on ${court} already there`);
      continue;
    }
    // An evening a few days out; a time still held by an interrupted earlier run is simply passed over.
    const [slot] = await freeSlots(async () => {
      for (let ahead = 3; ahead <= 10; ahead++) {
        const grid = await api('GET', `/v1/court-booking/venues/${venueInfo.locationId}/grid?date=${plusDays(today(), ahead)}`, { token: viewer });
        const free = (grid.resources.find((r) => r.name === court)?.slots ?? []).filter((s) => s.status === 'free' && s.priceFen !== null && s.displayLocal.start >= '18:00');
        if (free.length) return free;
      }
      return [];
    }, 1);
    const hold = await api('POST', '/v1/court-booking/holds', { token, body: { locationId: venueInfo.locationId, slotIds: [slot.id] } });
    const order = await api('POST', '/v1/orders', { token, key: hold.holdId, body: { lines: [{ type: 'court_booking', refId: hold.holdId, quantity: 1 }] } });
    await pay(token, order.id);
    const booking = await until('the court booking to be confirmed', async () => (await mine()).find((b) => b.orderId === order.id));
    if (court === '1 号场') {
      await api('POST', `/v1/court-booking/bookings/${booking.id}/sharing`, { token, key: randomUUID(), body: { partySize: 4, places: 2 } });
      note('林先生: 1 号场 booked and paid, two places open to share');
    } else {
      await api('POST', `/v1/court-booking/bookings/${booking.id}/listing`, { token, key: randomUUID(), body: { priceFen: booking.totalFen } });
      note('林先生: 2 号场 booked and paid, offered for transfer');
    }
  }

  const lessons = (await api('GET', '/v1/coaching/lesson-bookings?limit=20', { token })).items;
  if (lessons.length === 0) {
    const asOwner = await asTenant(phones.fencingOwner, fencing.id);
    const { coaches } = await api('GET', `/v1/coaching/tenants/${fencing.id}/coaches`, asOwner);
    const coach = coaches.find((c) => c.credential.startsWith(`韩征${MARK}`));
    if (!coach) throw new Error('coach 韩征 is missing');
    const from = plusDays(today(), 2);
    const slots = await freeSlots(async () => {
      const page = await api('GET', `/v1/coaching/coaches/${coach.id}/slots?from=${from}&to=${plusDays(from, 11)}`, { token });
      return page.slots.filter((s) => (s.status ?? 'free') === 'free');
    }, 1);
    const hold = await api('POST', '/v1/coaching/lesson-holds', { token, body: { coachProfileId: coach.id, lessonType: 'trial', slotIds: [slots[0].id], slotMultiple: 1 } });
    const order = await api('POST', '/v1/orders', { token, key: hold.holdId, body: { lines: [{ type: 'lesson', refId: hold.holdId, quantity: 1 }] } });
    await pay(token, order.id);
    await until('the lesson to be confirmed', async () => {
      const { items } = await api('GET', '/v1/coaching/lesson-bookings?limit=20', { token });
      return items.find((b) => b.orderId === order.id && b.status === 'confirmed');
    });
    note('林先生: paid 花剑 trial lesson with 韩征');
  } else note('lesson booking already there');
}

async function classLeave(venueInfo, lin, zhou) {
  step('a class roster with one leave and its make-up lesson');
  const asOwner = await asTenant(phones.owner, venueInfo.id);
  const { token } = await login(phones.family2);
  const { templates } = await api('GET', `/v1/classes/tenants/${venueInfo.id}/templates`, asOwner);
  const template = templates.find((t) => t.name === `业余进阶双打战术课${MARK}`);
  if (!template) throw new Error('the sample class is missing');
  const enrolments = async () => (await api('GET', '/v1/classes/enrollments?limit=50', { token })).items.filter((e) => e.templateId === template.id);
  if ((await enrolments()).some((e) => e.makeup?.status === 'arranged')) return note('leave and make-up already there');
  const from = today();
  const sessions = (
    await freeSlots(async () => {
      const page = await api('GET', `/v1/classes/sessions?tenantId=${venueInfo.id}&from=${from}&to=${plusDays(from, 27)}`, { token });
      return page.sessions.filter((s) => s.templateId === template.id && Date.parse(s.startsAt) > Date.now() + 3_600_000);
    }, 2)
  ).sort((a, b) => Date.parse(a.startsAt) - Date.parse(b.startsAt));
  let first = (await enrolments()).find((e) => !e.makeupForEnrollmentId);
  if (!first) {
    await api('POST', `/v1/classes/sessions/${sessions[0].id}/enrollments`, { token, body: { memberId: zhou.self, mode: 'single_session' } });
    first = (await enrolments()).find((e) => e.sessionId === sessions[0].id);
  }
  if (!first) throw new Error('the enrolment did not appear');
  if (!first.leaveAt) {
    await api('POST', `/v1/classes/sessions/${first.sessionId}/leave`, { ...asOwner, body: { memberId: zhou.self, reason: `出差请假${MARK}` } });
  }
  const later = sessions.find((s) => Date.parse(s.startsAt) > Date.parse(first.startsAt));
  if (!later) throw new Error('no later session for the make-up');
  await api('POST', `/v1/classes/leaves/${first.enrollmentId}/make-up`, { ...asOwner, body: { sessionId: later.id } });
  note('小周: on leave from one session, make-up booked in a later one');
}

// --- 6. the buyer's history: one pickup order exchanged, one delivered order refunded ----------------
async function buyerOrders() {
  step('shop history for the buyer: pickup + exchange, delivery + refund');
  const { token } = await login(phones.buyer);
  const listings = (await api('GET', '/v1/shop/listings?limit=50', { token })).items;
  const listing = (sku) => {
    const found = listings.find((l) => l.sku === sku);
    if (!found) throw new Error(`shop listing ${sku} is missing`);
    return found;
  };
  const orders = async () => (await api('GET', '/v1/shop/orders?limit=50', { token })).items;
  const one = async (id) => (await orders()).find((o) => o.id === id);
  const adminDo = async (path, body = {}) => api('POST', `/v1/admin/shop/${path}`, { token: await admin(), body, key: randomUUID() });

  async function buy(sku, checkout) {
    let order = (await orders()).find((o) => o.kind === 'sale' && o.status !== 'cancelled' && o.status !== 'cancelling' && o.items.some((i) => i.variantId === listing(sku).variantId));
    if (!order) {
      const cart = await api('GET', '/v1/shop/cart', { token });
      if (cart.items.length) throw new Error("the sample buyer's cart is not empty");
      await api('PUT', `/v1/shop/cart/items/${listing(sku).id}`, { token, body: { quantity: 1 }, key: randomUUID() });
      const choice = await checkout();
      const preview = await api('POST', '/v1/shop/checkout/preview', { token, body: choice });
      const made = await api('POST', '/v1/shop/checkout', { token, key: randomUUID(), body: { ...choice, expectedTotalFen: preview.payableFen } });
      order = (await orders()).find((o) => o.id === (made.shopOrderId ?? made.id) || o.orderId === (made.orderId ?? made.id));
      if (!order) throw new Error('the new shop order did not appear');
    }
    if (order.status === 'awaiting_payment') {
      await pay(token, order.orderId);
      order = await until('the shop order to be paid', async () => {
        const row = await one(order.id);
        return row.status === 'awaiting_payment' ? null : row;
      });
    }
    return order;
  }

  async function collect(order) {
    let row = order;
    if (row.status === 'paid') {
      await adminDo(`orders/${row.id}/pick`);
      row = await one(row.id);
    }
    if (row.status === 'picking') {
      await adminDo(`orders/${row.id}/ready`);
      row = await one(row.id);
    }
    if (row.status === 'ready_for_pickup') {
      await adminDo(`orders/${row.id}/collect`, { pickupCode: row.pickupCode });
      row = await one(row.id);
    }
    if (row.status !== 'collected') throw new Error(`pickup order is ${row.status}`);
    return row;
  }

  async function afterSale(order, request, decision, finished) {
    const returns = async () => (await api('GET', '/v1/shop/returns?limit=50', { token })).items.filter((r) => r.shopOrderId === order.id);
    let row = (await returns()).find((r) => !['cancelled', 'rejected'].includes(r.status));
    if (!row) {
      await api('POST', `/v1/shop/orders/${order.id}/returns`, { token, key: randomUUID(), body: request });
      row = (await returns()).find((r) => !['cancelled', 'rejected'].includes(r.status));
    }
    if (row.status === 'requested') {
      await adminDo(`returns/${row.id}/receive`);
      row = (await returns()).find((r) => r.id === row.id);
    }
    if (row.status === 'received') {
      await adminDo(`returns/${row.id}/inspect`, decision);
    }
    return until(`the ${request.kind} to finish`, async () => (await returns()).find((r) => r.id === row.id && r.status === finished));
  }

  const pickupChoice = async () => {
    const points = await api('GET', '/v1/shop/pickup-points', { token });
    const point = (points.items ?? points).find((p) => p.name.includes('静安'));
    if (!point) throw new Error('the sample pickup point is missing');
    return { method: 'pickup', pickupLocationId: point.id };
  };
  const shippingChoice = async () => {
    const saved = await api('GET', '/v1/shop/addresses', { token });
    const address =
      (saved.items ?? saved)[0] ??
      (await api('POST', '/v1/shop/addresses', { token, key: randomUUID(), body: { recipientName: `买家${MARK}`, phone: phones.buyer, province: '上海市', city: '上海市', district: '静安区', detail: `示例路 1 号${MARK}` } }));
    return { method: 'shipping', addressId: address.id };
  };

  let exchanged = await collect(await buy('bd23', pickupChoice));
  const swap = await afterSale(exchanged, { kind: 'exchange', reason: `想换一件同款${MARK}`, items: [{ itemId: exchanged.items[0].id, quantity: 1, exchangeListingId: listing('bd23').id }] }, { outcome: 'accept', restock: true }, 'exchanged');
  const replacement = await one(swap.replacementShopOrderId);
  if (replacement) await collect(replacement);
  note(`${exchanged.orderNo}: collected, exchanged, replacement collected`);

  let delivered = await buy('bd5', shippingChoice);
  if (delivered.status === 'paid') {
    await adminDo(`orders/${delivered.id}/pick`);
    delivered = await one(delivered.id);
  }
  if (delivered.status === 'picking') {
    await adminDo(`orders/${delivered.id}/ship`, { carrier: '顺丰（示例）', trackingNo: 'SF0000000000' });
    delivered = await one(delivered.id);
  }
  if (delivered.status === 'shipped') {
    await adminDo(`orders/${delivered.id}/deliver`);
    delivered = await one(delivered.id);
  }
  if (delivered.status !== 'delivered') throw new Error(`shipped order is ${delivered.status}`);
  const refund = await afterSale(delivered, { kind: 'return', reason: `收到时外包装破损${MARK}`, items: [{ itemId: delivered.items[0].id, quantity: 1 }] }, { outcome: 'accept', restock: true, platformFault: true }, 'refunded');
  note(`${delivered.orderNo}: delivered, returned, refunded ¥${(refund.refundFen / 100).toFixed(0)}`);
}

async function main() {
  const health = await fetch(`${API}/health`).catch(() => null);
  if (!health?.ok) throw new Error(`The backend at ${API} is not answering. Start it first.`);
  step('platform admin');
  await admin();
  note('admin sign-in works');
  const venueInfo = await venue();
  const { lin, zhou } = await families();
  const fencing = await clubsAndContent();
  await shopCatalogue();
  await familyBookings(venueInfo, fencing);
  await classLeave(venueInfo, lin, zhou);
  await buyerOrders();
  // demo.sh copies these into the player site's .env: the ids of the venues it lists and sells courts for.
  const env = [
    `PLAYER_TENANT_IDS=${venueInfo.id},${fencing.id}`,
    `BOOKING_VENUE_TENANT_ID=${venueInfo.id}`,
    `BOOKING_VENUE_LOCATION_ID=${venueInfo.locationId}`,
  ].join('\n');
  writeFileSync(join(STATE, 'player.env'), `${env}\n`);
  console.log(`\nSample world ready.\n${env}`);
}

await main().catch((error) => {
  console.error(`\nSeed stopped: ${error.message}`);
  if (error instanceof ForeignAdmin) process.exitCode = 3;
  else {
    console.error('It is safe to run again; finished steps are skipped.');
    process.exitCode = 1;
  }
});
