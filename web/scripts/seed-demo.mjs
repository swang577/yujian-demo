#!/usr/bin/env node
// Sample data for the LOCAL dev backend only. 仅用于本地开发后端的示例数据。
// Usage: node web/scripts/seed-demo.mjs   (Node 20+, no dependencies)
//   --clubs-only               only the club and venue directory
//   --fencing-only             coaches, classes and a package for the sample fencing club
//   --games-only               only the sample games and tournament (the clubs must already be published)
//   SEED_ADMIN_TOTP_SECRET     the local admin's authenticator secret; lets the script approve the two
//                              sample merchants. Without it they wait in the admin console.
import { createHmac, randomUUID } from 'node:crypto';
import { readFile, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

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

const MARK = '（示例）';
const VENUE_NAME = `静安羽毛球馆${MARK}`;
const OWNER_PHONE = '+8613900002222';
const SESSION_FILE = process.env.SEED_SESSION_FILE || join(tmpdir(), 'aiyundong-seed-demo-sessions.json');
import { setTimeout as sleep } from 'node:timers/promises';

const summary = { created: {}, existing: {}, ids: {}, problems: [] };
function record(kind, label, id, isNew) {
  const bucket = isNew ? summary.created : summary.existing;
  bucket[kind] = (bucket[kind] ?? 0) + 1;
  (summary.ids[kind] ??= {})[label] = id;
}

class ApiError extends Error {
  constructor(method, path, status, code) {
    super(`${method} ${path} -> ${status} ${code}`);
    this.status = status;
    this.code = code;
  }
}

async function api(method, path, { token, tenant, body, key } = {}) {
  for (let attempt = 0; ; attempt++) {
    // Its own client address, so seeding does not use up the hourly text-message allowance of the demo sign-in buttons.
    const headers = { 'x-forwarded-for': '198.51.100.20' };
    if (token) headers.authorization = `Bearer ${token}`;
    if (tenant) headers['x-tenant-id'] = tenant;
    if (key) headers['idempotency-key'] = key;
    if (body !== undefined) headers['content-type'] = 'application/json';
    const res = await fetch(API + path, { method, headers, redirect: 'error', body: body === undefined ? undefined : JSON.stringify(body) });
    const text = await res.text();
    const data = text ? JSON.parse(text) : null;
    if (res.ok) return data;
    if (res.status === 429 && attempt < 3) {
      await sleep(30_000);
      continue;
    }
    throw new ApiError(method, path, res.status, data?.error?.code ?? 'UNKNOWN');
  }
}

// --- sign-in with fake phones; refresh tokens are cached outside the repo ---
let cache = {};
try {
  cache = JSON.parse(await readFile(SESSION_FILE, 'utf8'));
} catch {
  cache = {};
}
const saveCache = () => writeFile(SESSION_FILE, JSON.stringify(cache), { mode: 0o600 });
const signedIn = new Map();

async function latestCode(phone, since) {
  const res = await fetch(`${MOCK}/sms/messages`, { redirect: 'error' });
  const { messages } = await res.json();
  return messages.filter((m) => m.phone === phone && Date.parse(m.createdAt) >= since).sort((a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt))[0]?.code;
}

async function login(phone) {
  if (signedIn.has(phone)) return signedIn.get(phone);
  const key = `${API} ${phone}`;
  let pair = null;
  if (cache[key]) {
    pair = await api('POST', '/v1/auth/token/refresh', { body: { refreshToken: cache[key] } }).catch(() => null);
  }
  for (let attempt = 0; !pair && attempt < 6; attempt++) {
    try {
      // The mock's clock can differ slightly from the host clock.
      const since = Date.now() - 5_000;
      await api('POST', '/v1/auth/sms/request', { body: { phone } });
      let code;
      for (let i = 0; i < 10 && !code; i++) {
        await sleep(500);
        code = await latestCode(phone, since);
      }
      if (!code) throw new Error('no SMS code in the mock');
      pair = await api('POST', '/v1/auth/sms/verify', { body: { phone, code, platform: 'web_merchant', deviceLabel: 'seed-demo' } });
    } catch (error) {
      if (['OTP_PHONE_DAILY_LIMIT', 'OTP_IP_HOURLY_LIMIT'].includes(error.code)) throw error;
      console.log(`  sign-in retry in 62 s (${error.code ?? error.message})`);
      await sleep(62_000);
    }
  }
  if (!pair) throw new Error('Could not sign in / 登录失败');
  cache[key] = pair.refreshToken;
  await saveCache();
  const session = { token: pair.accessToken, userId: pair.user.id };
  signedIn.set(phone, session);
  return session;
}

// --- content (names follow the demo artifact) ---
const COACHES = [
  { key: '陈斌', phone: '+8613900003101', years: 11, fen: 36000, district: '静安', credential: '前省队队员 · 双打战术', bio: '专注双打轮转、杀球与网前配合，适合业余 3 级以上球友。', rating: 4.9, days: [2, 4, 6], start: '18:00', end: '21:00' },
  { key: '许佳', phone: '+8613900003102', years: 6, fen: 24000, district: '浦东', credential: '青少年羽毛球 · 二级运动员', bio: '青少年启蒙与步法基础，提供儿童球拍。', rating: 4.8, days: [3, 6, 0], start: '10:00', end: '12:00' },
  { key: '马超', phone: '+8613900003103', years: 4, fen: 20000, district: '徐汇', credential: '成人入门 · 动作纠正', bio: '握拍、发球、高远球，从零开始打下正确动作。', rating: 4.7, days: [1, 5], start: '19:00', end: '21:00' },
];

const CLASSES = [
  { name: '羽毛球新手训练营', coach: '马超', day: 'SA', time: '14:00', minutes: 90, capacity: 8, level: '刚入门', description: '8 课时：握拍、发球、步法与高远球。' },
  { name: '青少年羽毛球基础班', coach: '许佳', day: 'SU', time: '10:00', minutes: 90, capacity: 10, level: '青少年 · 入门', description: '步法与动作基础，建议使用 5U 头轻拍。' },
  { name: '业余进阶双打战术课', coach: '陈斌', day: 'TU', time: '19:00', minutes: 120, capacity: 8, level: '业余中级', description: '双打轮转、杀球和网前实战。' },
];

const PACKAGES = [
  { name: '新手训练营 8 课时包', sessions: 8, fen: 96000, days: 90, template: '羽毛球新手训练营' },
  { name: '青少年基础班 12 课时包', sessions: 12, fen: 168000, days: 180, template: '青少年羽毛球基础班' },
  { name: '私教 10 次卡', sessions: 10, fen: 220000, days: 180, lessons: ['private'] },
];

const PLAYERS = [
  { key: '林先生', phone: '+8613900003201' },
  { key: '小周', phone: '+8613900003202' },
  { key: '刘妈妈', phone: '+8613900003203' },
  { key: '陈立', phone: '+8613900003204' },
];

const POSTS = [
  { author: '陈斌', sportId: 'badminton', type: 'guide', title: '磅数不是越高越好', body: '业余球友最常见的问题是磅数拉太高。3 级以下建议 24–26 磅，磅数高了不是更有力，而是更容易伤手腕。' },
  { author: '小周', sportId: 'badminton', type: 'showoff', title: '换了头轻一点的拍，轮转跟得上了', body: '做完选拍测试换了 Astrox 77 Pro，比之前的头重拍轻松很多，双打轮转跟得上了。' },
  { author: '刘妈妈', sportId: 'badminton', type: 'experience', title: '给孩子选拍别买成人进攻拍', body: '别给孩子买成人的 4U 进攻拍，太重。教练推荐了 5U 头轻拍，动作很快就标准了。' },
  { author: '陈立', sportId: 'fencing', type: 'guide', title: '比赛前一周做导电检测', body: '金属衣局部失效，击中也会判无效，检录时才发现就来不及了。' },
  { author: '林先生', sportId: 'badminton', type: 'question', title: '每周打三次，线多久换一次？', body: '现在用 BG80 拉 26 磅，打了 6 周左右感觉有点松，大家一般多久重新穿线？' },
];
const COMMENTS = [
  { post: '每周打三次，线多久换一次？', author: '陈斌', body: '每周三次的话，一般 1–2 个月重穿一次；手感明显变闷就可以换了。' },
  { post: '磅数不是越高越好', author: '小周', body: '从 27 磅降到 25 磅，手腕舒服多了。' },
];

const REVIEWS = [
  { author: '林先生', target: 'venue', rating: 5, level: 3, months: 14, label: '业余中级', title: '晚场灯光和地胶都不错', body: '周末晚场比较满，建议提前订；场馆能收拍穿线，很方便。' },
  { author: '小周', target: 'venue', rating: 4, level: 3, months: 8, label: '业余中级', title: '交通方便，晚高峰略挤', body: '场地维护得好，更衣区高峰期要排队。' },
  { author: '刘妈妈', target: 'venue', rating: 5, level: 1, months: 6, label: '刚入门', title: '带孩子来很放心', body: '有儿童球拍可借，前台很耐心。' },
  { author: '林先生', target: '陈斌', rating: 5, level: 3, months: 6, label: '业余中级', title: '双打轮转讲得清楚', body: '上了几节课，前后场分工清晰多了。' },
  { author: '刘妈妈', target: '许佳', rating: 5, level: 1, months: 5, label: '青少年入门', title: '很会带孩子', body: '步法练得有趣，孩子愿意坚持。' },
  { author: '小周', target: '马超', rating: 4, level: 2, months: 3, label: '能打回合', title: '动作纠正很细致', body: '高远球的发力顺序终于搞明白了。' },
];

const LOCKER = [
  { label: 'Yonex Astrox 88D Pro', size: '4U · 26磅 BG80', since: '2025-03-01', hours: 310, health: 72, notes: '主力拍，建议重新穿线' },
  { label: '李宁 雷霆 80', size: '4U · 25磅', since: '2023-08-01', hours: 420, health: 64, notes: '备用拍' },
  { label: 'Yonex Power Cushion 65Z3 球鞋', size: '42', since: '2025-01-01', hours: 400, health: 38, notes: '前掌磨平' },
  { label: 'McDavid 419 护膝', size: 'L', since: '2026-04-01', hours: 200, health: 80, notes: '跳杀时佩戴' },
];

async function attempt(label, task) {
  try {
    return await task();
  } catch (error) {
    summary.problems.push(`${label}: ${error.message}`);
    console.log(`  ! ${label}: ${error.message}`);
    return null;
  }
}

const today = () => new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Shanghai' }).format(new Date());
const plusDays = (day, count) => new Date(Date.parse(`${day}T00:00:00Z`) + count * 86_400_000).toISOString().slice(0, 10);

// --- club and venue directory: three clubs in three districts ---
const ADMIN_PHONE = '+8613900009999';
const CLUBS = [
  {
    owner: OWNER_PHONE,
    name: VENUE_NAME,
    address: '静安区示例路 1 号',
    districtCode: '310106',
    sports: ['badminton'],
    units: 12,
    intro: `静安寺旁的羽毛球馆，提供订场、约课和穿线服务。${MARK}`,
    note: `更衣室与淋浴开放到闭馆。${MARK}`,
  },
  {
    owner: '+8613900003301',
    name: `浦东击剑俱乐部${MARK}`,
    address: '浦东新区示例路 8 号',
    districtCode: '310115',
    sports: ['fencing'],
    units: 6,
    intro: `青少年与成人击剑训练，花剑为主。${MARK}`,
    note: `体验课提供公用装备。${MARK}`,
  },
  {
    owner: '+8613900003302',
    name: `徐汇飞羽俱乐部${MARK}`,
    address: '徐汇区示例路 6 号',
    districtCode: '310104',
    sports: ['badminton'],
    units: 8,
    intro: `业余球友俱乐部，工作日晚上有场。${MARK}`,
    note: `场地费现场结算。${MARK}`,
  },
];

// smallest valid PNG: stands in for the business licence of a sample merchant
const LICENCE = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==', 'base64');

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

/** One attempt only: repeated wrong codes lock the admin account. */
async function adminToken() {
  // seed-world.mjs signs in once and hands its session over
  if (process.env.SEED_ADMIN_TOKEN) return process.env.SEED_ADMIN_TOKEN;
  const secret = process.env.SEED_ADMIN_TOTP_SECRET?.trim();
  if (!secret) return null;
  const since = Date.now() - 5_000;
  await api('POST', '/v1/admin/auth/sms/request', { body: { phone: ADMIN_PHONE } });
  let code;
  for (let i = 0; i < 10 && !code; i++) {
    await sleep(500);
    code = await latestCode(ADMIN_PHONE, since);
  }
  const { challengeToken } = await api('POST', '/v1/admin/auth/sms/verify', { body: { phone: ADMIN_PHONE, code } });
  return (await api('POST', '/v1/admin/auth/totp/verify', { body: { challengeToken, totpCode: totp(secret) } })).accessToken;
}

/** Creates the sample merchant up to "submitted"; returns its tenant row. */
async function applyMerchant(club, token) {
  const mine = (await api('GET', '/v1/me/tenants', { token })).tenants;
  const found = mine.find((t) => t.displayName === club.name);
  if (found && found.status !== 'draft') return found;
  if (found) throw new Error('a half-created draft exists; finish or remove it in the merchant console');
  const entity = await api('POST', '/v1/legal-entities', { token, body: { legalName: club.name } });
  const intent = await api('POST', '/v1/media/upload-intents', { token, body: { purpose: 'id_document', contentType: 'image/png', byteSize: LICENCE.length } });
  localOnly(intent.uploadUrl);
  const put = await fetch(intent.uploadUrl, { method: 'PUT', headers: intent.uploadHeaders, body: LICENCE, redirect: 'error' });
  if (!put.ok) throw new Error(`upload failed ${put.status}`);
  await api('POST', `/v1/media/assets/${intent.assetId}/complete`, { token, body: { etag: put.headers.get('etag') ?? 'unknown' } });
  await sleep(2_000);
  await api('PATCH', `/v1/legal-entities/${entity.id}`, {
    token,
    body: { uscc: '91310000MA1FL00000', legalRepresentativeName: `示例法人${MARK}`, contactPhone: club.owner, bankAccountName: club.name, businessLicenseAssetId: intent.assetId },
  });
  const tenant = await api('POST', '/v1/tenants', { token, body: { type: 'club', displayName: club.name, legalEntityId: entity.id } });
  await api('POST', `/v1/tenants/${tenant.id}/locations`, {
    token,
    tenant: tenant.id,
    body: { name: club.name, addressLine: club.address, cityCode: '310100', districtCode: club.districtCode, isPrimary: true },
  });
  await api('POST', `/v1/tenants/${tenant.id}/onboarding/submit`, { token, tenant: tenant.id, body: {} });
  return { id: tenant.id, status: 'submitted', displayName: club.name };
}

/** Fills only what is missing, so edits and platform hides made by hand are left alone. */
async function publishClub(club, token, tenantId) {
  const auth = { token, tenant: tenantId };
  let mine = await api('GET', '/v1/clubs/me', auth);
  const isNew = !mine.profile;
  if (isNew) {
    await api('PUT', '/v1/clubs/me', { ...auth, body: { displayName: club.name, intro: club.intro, sports: club.sports, version: 0 } });
  }
  const location = mine.unpublishedLocations.find((l) => l.addressLine === club.address);
  if (location) {
    const venue = await api('PUT', `/v1/clubs/me/venues/${location.locationId}`, {
      ...auth,
      body: { cityCode: '310100', districtCode: club.districtCode, sports: club.sports, unitCount: club.units, note: club.note },
    });
    record('venues', club.name, venue.id, true);
  }
  mine = await api('GET', '/v1/clubs/me', auth);
  if (mine.profile.status === 'draft') await api('POST', '/v1/clubs/me/publish', auth);
  record('clubs', club.name, tenantId, isNew);
}

async function seedClubs() {
  console.log('clubs');
  const { modules } = await api('GET', '/v1/capabilities');
  if (!modules.some((m) => m.id === 'clubs')) {
    console.log('  this backend has no clubs module: skipped');
    return;
  }
  let admin;
  for (const club of CLUBS) {
    await attempt(`club ${club.name}`, async () => {
      const { token } = await login(club.owner);
      let tenant = await applyMerchant(club, token);
      if (tenant.status === 'submitted') {
        admin ??= adminToken();
        const bearer = await admin;
        if (!bearer) throw new Error('waiting for approval: approve it under 商户入驻 in the admin console, then run again');
        await api('POST', `/v1/admin/tenants/${tenant.id}/onboarding/decision`, { token: bearer, body: { decision: 'approve' } });
        // the merchant turns verified through an event, a moment after the decision
        for (let i = 0; i < 20 && tenant.status !== 'verified'; i++) {
          await sleep(500);
          tenant = (await api('GET', '/v1/me/tenants', { token })).tenants.find((t) => t.id === tenant.id);
        }
      }
      if (tenant.status !== 'verified') throw new Error(`merchant is ${tenant.status}`);
      await publishClub(club, token, tenant.id);
    });
  }
}

// --- casual games: published by the sample clubs, plus one hosted by a player ---
const GAMES = [
  { club: 0, title: '缺 1 人 · 自带比赛球', days: 1, start: '19:00', end: '21:00', discipline: 'doubles', capacity: 4, levels: [3, 4] },
  { club: 2, title: '新手友好 · 教练带打', days: 2, start: '20:00', end: '22:00', discipline: 'doubles', capacity: 4, levels: [1, 2] },
  { club: 0, title: '缺 1 位男生', days: 4, start: '18:30', end: '20:30', discipline: 'doubles', genderRule: 'mixed', capacity: 4, levels: [2, 3] },
  { club: 1, title: '周末花剑实战', days: 6, start: '14:00', end: '16:00', sport: 'fencing', discipline: 'singles', capacity: 12 },
  { player: '+8613900003201', club: 0, title: '午休单打', days: 3, start: '12:00', end: '13:30', discipline: 'singles', capacity: 2, levels: [2, 4] },
];

async function seedGames() {
  console.log('games');
  const { modules } = await api('GET', '/v1/capabilities');
  if (!modules.some((m) => m.id === 'events')) {
    console.log('  this backend has no events module: skipped');
    return;
  }
  for (const game of GAMES) {
    await attempt(`game ${game.title}`, async () => {
      const club = CLUBS[game.club];
      const { token } = await login(club.owner);
      const tenant = (await api('GET', '/v1/me/tenants', { token })).tenants.find((t) => t.displayName === club.name);
      if (!tenant) throw new Error('its sample club is missing; run without --games-only');
      const auth = { token, tenant: tenant.id };
      const venue = (await api('GET', '/v1/clubs/me', auth)).venues.find((v) => v.status === 'published');
      if (!venue) throw new Error('its sample venue is not published');
      const day = plusDays(today(), game.days);
      const body = {
        kind: 'game',
        venueId: venue.id,
        sportId: game.sport ?? 'badminton',
        title: game.title,
        description: `场地费现场结算。${MARK}`,
        rated: false,
        startsAt: new Date(`${day}T${game.start}:00+08:00`).toISOString(),
        endsAt: new Date(`${day}T${game.end}:00+08:00`).toISOString(),
        divisions: [{ name: '球局', discipline: game.discipline, genderRule: game.genderRule ?? 'open', levelMin: game.levels?.[0] ?? null, levelMax: game.levels?.[1] ?? null, capacity: game.capacity, feeFen: 0 }],
      };
      const listed = (await api('GET', `/v1/events?kind=game&venueId=${venue.id}&limit=50`)).items;
      let found = listed.find((g) => g.title === game.title);
      const isNew = !found;
      if (!found && game.player) {
        const player = await login(game.player);
        found = await api('POST', '/v1/events/games', { token: player.token, body, key: randomUUID() });
      } else if (!found) {
        const drafts = (await api('GET', '/v1/events/manage?status=draft', auth)).items;
        found = drafts.find((g) => g.title === game.title) ?? (await api('POST', '/v1/events/manage', { ...auth, body, key: randomUUID() }));
        await api('POST', `/v1/events/manage/${found.id}/publish`, { ...auth, body: {}, key: randomUUID() });
      }
      record('games', game.title, found.id, isNew);
    });
  }
}

// --- a free sample tournament with a singles, a pair and a youth division ---
const TOURNAMENT = {
  club: 0,
  title: `静安业余羽毛球公开赛${MARK}`,
  days: 21,
  divisions: [
    { name: '成人男单', discipline: 'singles', genderRule: 'men', entryUnit: 'person', capacity: 16, birthDateTo: '2008-12-31' },
    { name: '混合双打', discipline: 'doubles', genderRule: 'mixed', entryUnit: 'pair', capacity: 8 },
    { name: '青少年单打', discipline: 'singles', genderRule: 'open', entryUnit: 'person', capacity: 12, birthDateFrom: '2012-01-01' },
  ],
};

async function seedTournament() {
  console.log('tournament');
  const { modules } = await api('GET', '/v1/capabilities');
  if (!modules.some((m) => m.id === 'events')) return;
  await attempt(`tournament ${TOURNAMENT.title}`, async () => {
    const club = CLUBS[TOURNAMENT.club];
    const { token } = await login(club.owner);
    const tenant = (await api('GET', '/v1/me/tenants', { token })).tenants.find((t) => t.displayName === club.name);
    if (!tenant) throw new Error('its sample club is missing; run without --games-only');
    const auth = { token, tenant: tenant.id };
    const mine = (await api('GET', '/v1/events/manage', auth)).items.find((e) => e.title === TOURNAMENT.title && e.status !== 'cancelled' && Date.parse(e.startsAt) > Date.now());
    if (mine?.status === 'published') return record('tournaments', TOURNAMENT.title, mine.id, false);
    let found = mine;
    if (!found) {
      const venue = (await api('GET', '/v1/clubs/me', auth)).venues.find((v) => v.status === 'published');
      if (!venue) throw new Error('its sample venue is not published');
      const day = plusDays(today(), TOURNAMENT.days);
      const body = {
        kind: 'tournament',
        venueId: venue.id,
        sportId: 'badminton',
        title: TOURNAMENT.title,
        description: `免费报名，成绩计入积分。${MARK}`,
        rated: true,
        startsAt: new Date(`${day}T09:00:00+08:00`).toISOString(),
        endsAt: new Date(`${day}T18:00:00+08:00`).toISOString(),
        divisions: TOURNAMENT.divisions.map((d) => ({ ...d, feeFen: 0 })),
      };
      found = await api('POST', '/v1/events/manage', { ...auth, body, key: randomUUID() });
    }
    await api('POST', `/v1/events/manage/${found.id}/publish`, { ...auth, body: {}, key: randomUUID() });
    record('tournaments', TOURNAMENT.title, found.id, true);
  });
}

// --- a paid sample tournament (S4) and a started, free one with recorded results (S5, S6) ---
const PAID = {
  title: `静安羽毛球挑战赛${MARK}`,
  divisions: [
    { name: '公开单打', discipline: 'singles', genderRule: 'open', entryUnit: 'person', capacity: 16, feeFen: 5000 },
    { name: '公开双打', discipline: 'doubles', genderRule: 'open', entryUnit: 'pair', capacity: 8, feeFen: 8000 },
  ],
};
const RATED = {
  title: `静安积分邀请赛${MARK}`,
  divisions: [{ name: '公开单打', discipline: 'singles', genderRule: 'open', entryUnit: 'person', capacity: 8, feeFen: 0 }],
};
// [side A, side B, winner, scores]: a round robin, so every player has the three matches a board needs
const RESULTS = [
  [0, 1, 'a', [[21, 17], [21, 19]]],
  [2, 3, 'a', [[21, 15], [18, 21], [21, 16]]],
  [0, 2, 'a', [[21, 12], [21, 18]]],
  [1, 3, 'b', [[19, 21], [17, 21]]],
  [0, 3, 'b', [[21, 19], [16, 21], [20, 22]]],
  [1, 2, 'a', [[22, 20], [21, 14]]],
];

async function ownMember(person) {
  const { token } = await login(person.phone);
  const { households } = await api('GET', '/v1/profiles/households/mine', { token });
  let member = households.flatMap((h) => h.members ?? []).find((m) => m.who === 'self');
  if (!member) {
    const household = households[0] ?? (await api('POST', '/v1/profiles/households', { token, body: { name: `${person.key}家${MARK}` } }));
    member = await api('POST', `/v1/profiles/households/${household.id}/members`, { token, body: { who: 'self', name: `${person.key}${MARK}`, sex: 'male', dateOfBirth: '1990-03-15' } });
  }
  return { token, id: member.id };
}

/** Creates and publishes a tournament once; returns the managed event. */
async function clubTournament(auth, spec, times) {
  const listed = (await api('GET', '/v1/events/manage', auth)).items.find((e) => e.title === spec.title && e.status !== 'cancelled' && (!times.upcoming || Date.parse(e.startsAt) > Date.now()));
  const venue = (await api('GET', '/v1/clubs/me', auth)).venues.find((v) => v.status === 'published');
  if (!venue) throw new Error('its sample venue is not published');
  let event = listed;
  const isNew = !event;
  event ??= await api('POST', '/v1/events/manage', {
    ...auth,
    key: randomUUID(),
    body: { kind: 'tournament', venueId: venue.id, sportId: 'badminton', title: spec.title, description: `示例赛事。${MARK}`, rated: true, startsAt: times.startsAt, endsAt: times.endsAt, refundCutoffHours: 24, divisions: spec.divisions },
  });
  if (event.status === 'draft') await api('POST', `/v1/events/manage/${event.id}/publish`, { ...auth, body: {}, key: randomUUID() });
  record('tournaments', spec.title, event.id, isNew);
  return api('GET', `/v1/events/manage/${event.id}`, auth);
}

async function seedResults() {
  console.log('paid tournament and results');
  const { modules } = await api('GET', '/v1/capabilities');
  if (!modules.some((m) => m.id === 'events')) return;
  const club = CLUBS[0];
  let auth;
  await attempt('results club', async () => {
    const { token } = await login(club.owner);
    const tenant = (await api('GET', '/v1/me/tenants', { token })).tenants.find((t) => t.displayName === club.name);
    if (!tenant) throw new Error('its sample club is missing; run without --games-only');
    auth = { token, tenant: tenant.id };
  });
  if (!auth) return;
  await attempt(`tournament ${PAID.title}`, async () => {
    const day = plusDays(today(), 14);
    await clubTournament(auth, PAID, { upcoming: true, startsAt: new Date(`${day}T09:00:00+08:00`).toISOString(), endsAt: new Date(`${day}T18:00:00+08:00`).toISOString() });
  });
  if (!modules.some((m) => m.id === 'rankings')) return;
  await attempt(`results ${RATED.title}`, async () => {
    // Results need a started event and signup needs one that has not: it starts in a few minutes.
    const event = await clubTournament(auth, RATED, { startsAt: new Date(Date.now() + 20 * 60_000).toISOString(), endsAt: new Date(Date.now() + 5 * 3_600_000).toISOString() });
    const recorded = (await api('GET', `/v1/rankings/manage/events/${event.id}/matches`, auth)).items;
    if (recorded.length >= RESULTS.length) return;
    const division = event.divisions[0];
    const players = [];
    for (const person of PLAYERS) players.push(await ownMember(person));
    const roster = (await api('GET', `/v1/events/manage/${event.id}/roster`, auth)).items;
    const entered = new Set(roster.flatMap((r) => r.players.map((p) => p.memberId)));
    for (const player of players) {
      if (entered.has(player.id)) continue;
      await api('POST', `/v1/events/${event.id}/registrations`, { token: player.token, key: randomUUID(), body: { entries: [{ divisionId: division.id, memberId: player.id }] } });
    }
    for (const [index, [a, b, winner, scores]] of RESULTS.entries()) {
      if (index < recorded.length) continue;
      await api('POST', '/v1/rankings/manage/matches', {
        ...auth,
        // stable per match, so a repeat of the same run records nothing twice
        key: `seed-${event.id}-${index}`,
        body: { eventId: event.id, divisionId: division.id, discipline: 'singles', roundLabel: `小组赛第${index + 1}场${MARK}`, playedAt: new Date().toISOString(), sideA: [players[a].id], sideB: [players[b].id], outcome: 'played', winner, scores },
      });
      record('matches', `${RATED.title} #${index + 1}`, event.id, true);
    }
  });
}

// Add real variants from the local demo catalog. Do not overwrite existing prices or restock sold items.
async function seedShop() {
  const token = await adminToken();
  if (!token) throw new Error('Local admin setup is required');
  const reader = await login(OWNER_PHONE);
  const get = (path) => api('GET', '/v1/' + path, { token: path.startsWith('admin/') ? token : reader.token });
  const post = (path, body = {}) => api('POST', '/v1/admin/shop/' + path, { token, body, key: randomUUID() });
  const wanted = new Set(['bd22', 'bd1', 'bd5', 'bd23', 'lp_apex', 'uh_glove', 'as_glove', 'as_eco']);
  const variants = [];
  for (const category of ['shoe', 'racket', 'shuttle', 'accessory', 'jacket', 'glove']) {
    const page = await get('gear-catalog/products?limit=50&categoryCode=' + category);
    for (const item of page.items) {
      const product = item.variants?.[0]?.sku ? item : await get('gear-catalog/products/' + item.id);
      for (const variant of product.variants ?? []) {
        if (wanted.has(variant.sku) && variant.msrpFen > 0) variants.push(variant);
      }
    }
  }
  if (!variants.length) throw new Error('Import the local demo gear catalog first');
  const [places, clubs, sales] = await Promise.all([get('admin/shop/locations'),get('clubs'),get('admin/shop/listings?limit=50')]);
  const club = clubs.items.find(c => c.displayName === VENUE_NAME);
  if (!club) throw new Error('Sample club missing');
  const { locations } = await api('GET', `/v1/tenants/${club.tenantId}/locations`, { token: reader.token, tenant: club.tenantId });
  const venue = locations.find(l => l.isPrimary) ?? locations[0];
  if (!venue) throw new Error('Sample venue missing');
  const contact = { contactName: '店员（示例）', contactPhone: OWNER_PHONE };
  const warehouse = places.items.find(p => p.kind === 'warehouse' && p.active) ??
    await post('locations', { ...contact, kind:'warehouse', name:'上海仓（示例）', province:'上海市', city:'上海市', district:'静安区', addressLine:'示例路1号' });
  const pickup = places.items.find(p => p.tenantLocationId === venue.id && p.active) ??
    await post('locations', { ...contact, kind:'pickup', name:'静安自提点（示例）', tenantLocationId:venue.id });
  for (const item of variants) {
    const existing = sales.items.find(s => s.variantId === item.id);
    if (existing && existing.status !== 'published') continue;
    const listing = existing ?? await post('listings', { variantId:item.id, priceFen:item.msrpFen });
    const levels = await get('admin/shop/stock?variantId=' + item.id);
    for (const place of [warehouse,pickup]) {
      if (levels.items.some(l => l.locationId === place.id)) continue;
      await post('stock/receipts', { locationId:place.id, variantId:item.id, quantity:12, note:'本地试点示例库存' });
    }
    if (!existing) await post('listings/' + listing.id + '/publish');
    record('listings',item.sku,listing.id,!existing);
  }
}

// The pilot's main customer is a fencing club (mostly lessons): give the sample one coaches, classes and a package.
const FENCING_COACHES = [
  { key: '韩征', phone: '+8613900003111', years: 9, fen: 40000, credential: '花剑教练 · 青少年训练', bio: '花剑步法与实战，适合 7 岁以上。', weapons: ['foil'], days: [2, 4, 6] },
  { key: '苏岚', phone: '+8613900003112', years: 6, fen: 36000, credential: '重剑教练 · 成人与青少年', bio: '重剑基础与比赛准备。', weapons: ['epee'], days: [3, 6, 0] },
];
const FENCING_CLASSES = [
  { name: '花剑少儿启蒙班', coach: '韩征', weapon: 'foil', day: 'SA', time: '10:00', minutes: 90, capacity: 8, level: '少儿 · 零基础', description: '握剑、步法与基本进攻，公用装备。' },
  { name: '重剑进阶班', coach: '苏岚', weapon: 'epee', day: 'SU', time: '14:00', minutes: 90, capacity: 6, level: '进阶', description: '距离感、时机与实战对练。' },
];

async function seedFencing() {
  const owner = await login('+8613900003301');
  const club = (await api('GET', '/v1/me/tenants', { token: owner.token })).tenants.find((t) => t.displayName === `浦东击剑俱乐部${MARK}`);
  if (!club) throw new Error('Fencing club missing; run --clubs-only first / 请先生成俱乐部');
  const asOwner = { token: owner.token, tenant: club.id };
  const { locations } = await api('GET', `/v1/tenants/${club.id}/locations`, asOwner);
  const location = locations.find((l) => l.isPrimary) ?? locations[0];
  const existing = (await api('GET', `/v1/coaching/tenants/${club.id}/coaches`, asOwner)).coaches;
  const coachIds = {};
  for (const coach of FENCING_COACHES) {
    const user = await login(coach.phone);
    const credential = `${coach.key}${MARK} · ${coach.credential}`;
    let profile = existing.find((c) => c.credential === credential);
    if (!profile) {
      const mine = (await api('GET', '/v1/me/tenants', { token: user.token })).tenants.find((t) => t.id === club.id);
      if (!mine) {
        const invitation = await api('POST', `/v1/tenants/${club.id}/staff/invitations`, { ...asOwner, body: { phone: coach.phone, role: 'coach' } });
        await api('POST', `/v1/staff-invitations/${invitation.id}/accept`, { token: user.token });
      }
      const membership = await api('GET', `/v1/tenants/${club.id}/staff/me`, { token: user.token, tenant: club.id });
      profile = await api('POST', '/v1/coaching/coaches', {
        ...asOwner,
        body: { staffMembershipId: membership.id, sportId: 'fencing', credential, yearsExperience: coach.years, hourlyRateFen: coach.fen, districtLabel: '浦东', bio: `${coach.bio}${MARK}`, allowedSlotMultiples: [1, 2], weapons: coach.weapons },
      });
      await api('PUT', `/v1/coaching/coaches/${profile.id}/availability`, {
        ...asOwner,
        body: { locationId: location.id, slotMinutes: 60, rules: coach.days.map((dayOfWeek) => ({ dayOfWeek, startLocalTime: '16:00', endLocalTime: '19:00', effectiveFrom: today() })) },
      });
    }
    coachIds[coach.key] = profile.id;
  }
  const { templates } = await api('GET', `/v1/classes/tenants/${club.id}/templates`, asOwner);
  const templateIds = [];
  for (const item of FENCING_CLASSES) {
    const name = `${item.name}${MARK}`;
    const template =
      templates.find((t) => t.name === name) ??
      (await api('POST', '/v1/classes/templates', {
        ...asOwner,
        body: { name, sportId: 'fencing', weapon: item.weapon, coachProfileId: coachIds[item.coach], locationId: location.id, capacity: item.capacity, levelLabel: item.level, description: `${item.description}${MARK}`, rrule: `FREQ=WEEKLY;BYDAY=${item.day}`, startLocalTime: item.time, durationMinutes: item.minutes, effectiveFrom: today() },
      }));
    templateIds.push(template.id);
  }
  const { products } = await api('GET', `/v1/packages/tenants/${club.id}/products`, asOwner);
  const name = `花剑启蒙 10 课时包${MARK}`;
  if (!products.some((p) => p.name === name)) {
    await api('POST', '/v1/packages/products', { ...asOwner, body: { name, sessionCount: 10, priceFen: 180000, validityDays: 180, sportId: 'fencing', applicableTemplateIds: [templateIds[0]], applicableLessonTypes: null } });
  }
  console.log(`fencing sample ready for ${club.id}`);
}

async function main() {
  if (process.argv.includes('--fencing-only')) return seedFencing();
  if (process.argv.includes('--shop-only')) return seedShop();
  if (process.argv.includes('--clubs-only')) return seedClubs();
  if (process.argv.includes('--games-only')) return (await seedGames(), await seedTournament(), seedResults());
  console.log('owner');
  const owner = await login(OWNER_PHONE);
  const { tenants } = await api('GET', '/v1/me/tenants', { token: owner.token });
  const venue = tenants.find((t) => t.displayName === VENUE_NAME && t.role === 'owner');
  if (!venue) throw new Error(`Owner tenant ${VENUE_NAME} not found / 找不到示例场馆`);
  const asOwner = { token: owner.token, tenant: venue.id };
  const { locations } = await api('GET', `/v1/tenants/${venue.id}/locations`, asOwner);
  const location = locations.find((l) => l.isPrimary) ?? locations[0];
  if (!location) throw new Error('Venue has no location / 场馆没有地点');
  summary.ids.tenant = venue.id;
  summary.ids.location = location.id;

  console.log('coaches');
  const coachIds = {};
  const existingCoaches = (await api('GET', `/v1/coaching/tenants/${venue.id}/coaches`, { token: owner.token })).coaches;
  for (const coach of COACHES) {
    await attempt(`coach ${coach.key}`, async () => {
      const user = await login(coach.phone);
      const credential = `${coach.key}${MARK} · ${coach.credential}`;
      let profile = existingCoaches.find((c) => c.credential === credential);
      const isNew = !profile;
      if (!profile) {
        const mine = (await api('GET', '/v1/me/tenants', { token: user.token })).tenants.find((t) => t.id === venue.id);
        if (!mine) {
          const invitation = await api('POST', `/v1/tenants/${venue.id}/staff/invitations`, { ...asOwner, body: { phone: coach.phone, role: 'coach' } });
          cache[`invite ${API} ${coach.phone}`] = invitation.id;
          await saveCache();
          await api('POST', `/v1/staff-invitations/${invitation.id}/accept`, { token: user.token });
        }
        const membership = await api('GET', `/v1/tenants/${venue.id}/staff/me`, { token: user.token, tenant: venue.id });
        profile = await api('POST', '/v1/coaching/coaches', {
          ...asOwner,
          body: {
            staffMembershipId: membership.id,
            sportId: 'badminton',
            credential,
            yearsExperience: coach.years,
            hourlyRateFen: coach.fen,
            districtLabel: coach.district,
            bio: `${coach.bio}${MARK}`,
            ratingDisplay: coach.rating,
            allowedSlotMultiples: [1, 2],
          },
        });
      }
      coachIds[coach.key] = profile.id;
      record('coaches', coach.key, profile.id, isNew);
      const from = today();
      // 404 means the coach has no availability (no resource) yet.
      const { slots } = await api('GET', `/v1/coaching/coaches/${profile.id}/slots?from=${from}&to=${plusDays(from, 13)}`, { token: owner.token }).catch((error) => {
        if (error.status === 404) return { slots: [] };
        throw error;
      });
      if (slots.length === 0) {
        await api('PUT', `/v1/coaching/coaches/${profile.id}/availability`, {
          ...asOwner,
          body: {
            locationId: location.id,
            slotMinutes: 60,
            rules: coach.days.map((dayOfWeek) => ({ dayOfWeek, startLocalTime: coach.start, endLocalTime: coach.end, effectiveFrom: from })),
          },
        });
      }
    });
  }

  console.log('classes');
  const templateIds = {};
  const { templates } = await api('GET', `/v1/classes/tenants/${venue.id}/templates`, { token: owner.token });
  for (const item of CLASSES) {
    await attempt(`class ${item.name}`, async () => {
      const name = `${item.name}${MARK}`;
      let template = templates.find((t) => t.name === name);
      const isNew = !template;
      if (!template) {
        if (!coachIds[item.coach]) throw new Error('coach missing');
        template = await api('POST', '/v1/classes/templates', {
          ...asOwner,
          body: {
            name,
            sportId: 'badminton',
            coachProfileId: coachIds[item.coach],
            locationId: location.id,
            capacity: item.capacity,
            levelLabel: item.level,
            description: `${item.description}${MARK}`,
            rrule: `FREQ=WEEKLY;BYDAY=${item.day}`,
            startLocalTime: item.time,
            durationMinutes: item.minutes,
            effectiveFrom: today(),
          },
        });
      }
      templateIds[item.name] = template.id;
      record('classTemplates', item.name, template.id, isNew);
    });
  }

  console.log('packages');
  const { products } = await api('GET', `/v1/packages/tenants/${venue.id}/products`, { token: owner.token });
  for (const item of PACKAGES) {
    await attempt(`package ${item.name}`, async () => {
      const name = `${item.name}${MARK}`;
      let product = products.find((p) => p.name === name);
      const isNew = !product;
      if (!product) {
        if (item.template && !templateIds[item.template]) throw new Error('class template missing');
        product = await api('POST', '/v1/packages/products', {
          ...asOwner,
          body: {
            name,
            sessionCount: item.sessions,
            priceFen: item.fen,
            validityDays: item.days,
            sportId: 'badminton',
            applicableTemplateIds: item.template ? [templateIds[item.template]] : null,
            applicableLessonTypes: item.lessons ?? null,
          },
        });
      }
      record('packageProducts', item.name, product.id, isNew);
    });
  }

  console.log('players');
  const users = {};
  for (const person of [...PLAYERS, ...COACHES]) {
    await attempt(`sign in ${person.key}`, async () => {
      users[person.key] = await login(person.phone);
    });
  }

  console.log('community posts');
  const feed = [];
  let cursor = null;
  do {
    const page = await api('GET', `/v1/community/feed?limit=50${cursor ? `&cursor=${encodeURIComponent(cursor)}` : ''}`, { token: owner.token });
    feed.push(...page.items);
    cursor = page.nextCursor;
  } while (cursor);
  const postIds = {};
  for (const item of POSTS) {
    await attempt(`post ${item.title}`, async () => {
      const author = users[item.author];
      if (!author) throw new Error('author not signed in');
      const title = `${item.title}${MARK}`;
      const key = `post ${API} ${title}`;
      let post = feed.find((p) => p.title === title);
      // Posts held by moderation are not in the feed, so also check the remembered id.
      if (!post && cache[key]) post = await api('GET', `/v1/community/posts/${cache[key]}`, { token: author.token }).catch(() => null);
      const isNew = !post;
      post ??= await api('POST', '/v1/community/posts', { token: author.token, body: { type: item.type, sportId: item.sportId, title, body: `${item.body}${MARK}` } });
      cache[key] = post.id;
      await saveCache();
      postIds[item.title] = post.id;
      record('posts', item.title, post.id, isNew);
      if (post.status && post.status !== 'published') summary.problems.push(`post ${item.title}: status ${post.status}`);
    });
  }
  for (const item of COMMENTS) {
    await attempt(`comment on ${item.post}`, async () => {
      const postId = postIds[item.post];
      const author = users[item.author];
      if (!postId || !author) throw new Error('post or author missing');
      const body = `${item.body}${MARK}`;
      const detail = await api('GET', `/v1/community/posts/${postId}`, { token: author.token });
      let comment = detail.comments.find((c) => c.body === body);
      const isNew = !comment;
      comment ??= await api('POST', `/v1/community/posts/${postId}/comments`, { token: author.token, body: { body } });
      record('comments', item.post, comment.id, isNew);
    });
  }

  console.log('reviews');
  for (const item of REVIEWS) {
    const label = `${item.author} -> ${item.target}`;
    await attempt(`review ${label}`, async () => {
      const author = users[item.author];
      const targetType = item.target === 'venue' ? 'venue_location' : 'coach';
      const targetId = item.target === 'venue' ? location.id : coachIds[item.target];
      if (!author || !targetId) throw new Error('author or target missing');
      try {
        const review = await api('POST', '/v1/reviews', {
          token: author.token,
          body: {
            targetType,
            targetId,
            rating: item.rating,
            title: `${item.title}${MARK}`,
            body: `${item.body}${MARK}`,
            context: { sportId: 'badminton', levelLabel: item.label, level: item.level, usageDuration: { unit: 'months', value: item.months } },
          },
        });
        record('reviews', label, review.id, true);
        if (review.status !== 'published') summary.problems.push(`review ${label}: status ${review.status}`);
      } catch (error) {
        if (error.code !== 'REVIEW_ALREADY_EXISTS') throw error;
        const page = await api('GET', `/v1/reviews/targets/${targetType}/${targetId}?limit=50`, { token: author.token });
        const mine = page.items.find((r) => r.authorAccountId === author.userId);
        record('reviews', label, mine?.id ?? 'exists', false);
      }
    });
  }

  console.log('player gear and class enrolment');
  await attempt('player household', async () => {
    const player = users['林先生'];
    if (!player) throw new Error('player not signed in');
    const auth = { token: player.token };
    const householdName = `林家${MARK}`;
    const { households } = await api('GET', '/v1/profiles/households/mine', auth);
    let household = households.find((h) => h.name === householdName);
    const newHousehold = !household;
    household ??= { ...(await api('POST', '/v1/profiles/households', { ...auth, body: { name: householdName } })), members: [] };
    record('households', '林家', household.id, newHousehold);
    const memberName = `林先生${MARK}`;
    let member = household.members?.find((m) => m.name === memberName);
    const newMember = !member;
    member ??= await api('POST', `/v1/profiles/households/${household.id}/members`, { ...auth, body: { who: 'self', name: memberName, sex: 'male', dateOfBirth: '1984-05-20' } });
    record('members', '林先生', member.id, newMember);

    const locker = await api('GET', `/v1/gear-locker/members/${member.id}/items`, auth);
    for (const gear of LOCKER) {
      await attempt(`gear ${gear.label}`, async () => {
        const externalLabel = `${gear.label}${MARK}`;
        let item = locker.items.find((i) => i.externalLabel === externalLabel);
        const isNew = !item;
        item ??= await api('POST', `/v1/gear-locker/members/${member.id}/items`, {
          ...auth,
          body: { externalLabel, sportId: 'badminton', sizeLabel: gear.size, sinceDate: gear.since, usageHours: gear.hours, healthPercent: gear.health, notes: `${gear.notes}${MARK}` },
        });
        record('lockerItems', gear.label, item.id, isNew);
      });
    }

    // One free enrolment (classes are not charged at enrolment) so the player sees a class of their own.
    const templateId = templateIds['业余进阶双打战术课'];
    if (!templateId) return;
    const key = `enrol ${API} ${member.id} ${templateId}`;
    if (cache[key]) {
      record('enrollments', '业余进阶双打战术课', cache[key], false);
      return;
    }
    const from = plusDays(today(), 1);
    const { sessions } = await api('GET', `/v1/classes/sessions?tenantId=${venue.id}&from=${from}&to=${plusDays(from, 20)}`, auth);
    const session = sessions.find((s) => s.templateId === templateId);
    if (!session) throw new Error('no upcoming class session');
    const enrollment = await api('POST', `/v1/classes/sessions/${session.id}/enrollments`, { ...auth, body: { memberId: member.id, mode: 'single_session' } });
    cache[key] = enrollment.id;
    await saveCache();
    record('enrollments', '业余进阶双打战术课', enrollment.id, true);
  });

  await seedClubs();
  await seedGames();
  await seedTournament();
  await seedResults();
}

await main().catch((error) => {
  summary.problems.push(error.message);
  process.exitCode = 1;
});
console.log(JSON.stringify(summary, null, 2));
if (summary.problems.length) process.exitCode = 1;
