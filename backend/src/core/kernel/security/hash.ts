import { createHash, createHmac, timingSafeEqual } from 'node:crypto';

export function sha256Hex(value: string): string {
  return createHash('sha256').update(value).digest('hex');
}

export function hmacSha256Hex(secret: string, value: string): string {
  return createHmac('sha256', secret).update(value).digest('hex');
}

export function shanghaiDay(now = new Date()): string {
  return shanghaiParts(now).day;
}

export function shanghaiHour(now = new Date()): string {
  return shanghaiParts(now).hour;
}

function shanghaiParts(now: Date): { day: string; hour: string } {
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone: 'Asia/Shanghai',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    hourCycle: 'h23',
  }).formatToParts(now);
  const read = (type: Intl.DateTimeFormatPartTypes) => parts.find((part) => part.type === type)?.value ?? '00';
  const day = `${read('year')}-${read('month')}-${read('day')}`;
  return { day, hour: `${day}T${read('hour').padStart(2, '0')}` };
}

export function auditIpHash(ip: string, salt: string, now = new Date()): string {
  return sha256Hex(`${ip}|${salt}|${shanghaiDay(now)}`);
}

export function safeEqualText(left: string, right: string): boolean {
  const a = Buffer.from(left);
  const b = Buffer.from(right);
  if (a.length !== b.length) return false;
  return timingSafeEqual(a, b);
}
