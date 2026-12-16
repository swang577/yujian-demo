export type Who = 'self' | 'child';
export type Sex = 'male' | 'female' | 'unspecified';
export type FactSource = 'store_measured' | 'guardian_entered' | 'device_sync' | 'coach_measured' | 'booking_history';

const WEAPONS: Record<string, string> = { foil: '花剑', epee: '重剑', sabre: '佩剑' };
const HANDS: Record<string, string> = { left: '左手', right: '右手' };
const GRIPS: Record<string, string> = { french: '法式', pistol: '枪式' };

export function trimNum(value: number): string {
  const rounded = Math.round(value * 100) / 100;
  return String(rounded);
}

export function bodyLabel(fact: 'height' | 'weight' | 'foot', value: number): string {
  const text = trimNum(value);
  if (fact === 'height') return `身高 ${text}cm`;
  if (fact === 'weight') return `体重 ${text}kg`;
  return `脚长 ${text}cm`;
}

export function sportFieldLabel(sportId: string, key: string, value: unknown, levelLabel: string | null): string | null {
  if (key === 'weapon' && typeof value === 'string' && WEAPONS[value]) return `剑种 ${WEAPONS[value]}`;
  if (key === 'hand' && typeof value === 'string' && HANDS[value]) {
    const title = sportId === 'badminton' ? '持拍手' : '持剑手';
    return `${title} ${HANDS[value]}`;
  }
  if (key === 'grip' && typeof value === 'string' && GRIPS[value]) return `握把 ${GRIPS[value]}`;
  if (key === 'lvl' && typeof value === 'string') return `参赛级别 ${value}`;
  if (key === 'level' && levelLabel) return `等级 ${levelLabel}`;
  if (key === 'style' && typeof value === 'string') return `打法 ${value}`;
  if (key === 'usualTension' && typeof value === 'string') return `常用磅数 ${value}`;
  if (key === 'mainRacket' && typeof value === 'string') return `主力拍 ${value}`;
  return null;
}

export function sportMods(sportId: string, fields: Record<string, unknown>, levelLabel: string | null): [string, string][] {
  const rows: [string, string][] = [];
  if (sportId === 'fencing') {
    if (typeof fields.weapon === 'string' && WEAPONS[fields.weapon]) rows.push(['剑种', WEAPONS[fields.weapon]]);
    if (typeof fields.hand === 'string' && HANDS[fields.hand]) rows.push(['持剑手', HANDS[fields.hand]]);
    if (typeof fields.grip === 'string' && GRIPS[fields.grip]) rows.push(['握把', GRIPS[fields.grip]]);
  }
  if (sportId === 'badminton') {
    if (levelLabel) rows.push(['业余等级', levelLabel]);
    if (typeof fields.style === 'string') rows.push(['打法', fields.style]);
    if (typeof fields.hand === 'string' && HANDS[fields.hand]) rows.push(['持拍手', HANDS[fields.hand]]);
    if (typeof fields.usualTension === 'string') rows.push(['常用磅数', fields.usualTension]);
    if (typeof fields.mainRacket === 'string') rows.push(['主力拍', fields.mainRacket]);
  }
  return rows;
}

export function periodOf(value: Date | string): string {
  const date = typeof value === 'string' ? new Date(value) : value;
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone: 'Asia/Shanghai',
    year: 'numeric',
    month: '2-digit',
  }).formatToParts(date);
  const read = (type: Intl.DateTimeFormatPartTypes) => parts.find((part) => part.type === type)?.value ?? '00';
  return `${read('year')}.${read('month')}`;
}

export function dateOnly(value: Date | string): string {
  if (typeof value === 'string') return value.slice(0, 10);
  const year = value.getFullYear();
  const month = String(value.getMonth() + 1).padStart(2, '0');
  const day = String(value.getDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
}

export function maskIdNumber(plain: string): string {
  const last = plain.slice(-4);
  const stars = '*'.repeat(Math.max(plain.length - 4, 0));
  return `${stars}${last}`;
}
