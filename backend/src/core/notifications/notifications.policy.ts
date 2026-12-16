import type { ModuleManifest } from '../kernel/module-manifest';

export const CATEGORIES = [
  'critical',
  'security',
  'payment',
  'booking',
  'class',
  'attendance',
  'gear',
  'community',
  'marketing',
] as const;

export type NotificationCategory = (typeof CATEGORIES)[number];

export type NotificationLocale = 'zh-CN' | 'en';

export const PUSH_RETRY_DELAYS_MS = [30_000, 120_000, 600_000] as const;

export const MAX_PAYLOAD_BYTES = 8 * 1024;

const LOCKED = new Set<NotificationCategory>(['payment', 'security']);

const BLOCKED_PAYLOAD_KEYS = new Set([
  'phone',
  'phone_e164',
  'mobile',
  'token',
  'code',
  'password',
  'authorization',
]);

export function isCategory(value: string): value is NotificationCategory {
  return (CATEGORIES as readonly string[]).includes(value);
}

export function defaultPreference(category: NotificationCategory): { pushEnabled: boolean; smsEnabled: boolean } {
  if (category === 'marketing') return { pushEnabled: false, smsEnabled: false };
  if (category === 'payment' || category === 'security' || category === 'critical') {
    return { pushEnabled: true, smsEnabled: true };
  }
  return { pushEnabled: true, smsEnabled: false };
}

export function lockedDisable(category: NotificationCategory, pushEnabled: boolean, smsEnabled: boolean): boolean {
  return LOCKED.has(category) && (!pushEnabled || !smsEnabled);
}

export function eventIsCritical(category: NotificationCategory, requested: boolean | undefined, templateCritical: boolean): boolean {
  return category === 'critical' || requested === true || templateCritical;
}

export function pushAllowed(
  category: NotificationCategory,
  pushEnabled: boolean,
  channels: readonly string[] | undefined,
): boolean {
  if (channels && !channels.includes('push')) return false;
  if (LOCKED.has(category)) return true;
  return pushEnabled;
}

export function smsAllowed(input: {
  category: NotificationCategory;
  critical: boolean;
  smsEnabled: boolean;
  channels?: readonly string[];
  policy?: 'transactional' | 'default_on';
  /** Whether the user has saved a preference for the category. */
  stored?: boolean;
}): boolean {
  if (input.channels && !input.channels.includes('sms')) return false;
  if (input.policy === 'transactional') return true;
  if (input.policy === 'default_on') return input.stored ? input.smsEnabled : true;
  if (input.category === 'payment' || input.category === 'security') return input.critical;
  return input.smsEnabled;
}

/** Quiet hours, except that a message is never held past the moment it is about. */
export function deliveryTime(category: NotificationCategory, now: Date, deliverBy: Date | null): Date {
  const when = deliveryNotBefore(category, now);
  return deliverBy && when.getTime() >= deliverBy.getTime() ? now : when;
}

export function nextPushDelayMs(failedAttempt: number): number | null {
  if (failedAttempt < 1 || failedAttempt > PUSH_RETRY_DELAYS_MS.length) return null;
  return PUSH_RETRY_DELAYS_MS[failedAttempt - 1] ?? null;
}

export function nextPushRetryAt(category: NotificationCategory, asOf: Date, failedAttempt: number): Date | null {
  const delay = nextPushDelayMs(failedAttempt);
  if (delay === null) return null;
  return deliveryNotBefore(category, new Date(asOf.getTime() + delay));
}

export function shanghaiHour(now: Date): number {
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone: 'Asia/Shanghai',
    hour: '2-digit',
    hourCycle: 'h23',
  }).formatToParts(now);
  return Number(parts.find((part) => part.type === 'hour')?.value ?? '0');
}

export function isQuietHours(now: Date): boolean {
  const hour = shanghaiHour(now);
  return hour >= 22 || hour < 8;
}

export function nextQuietEnd(now: Date): Date {
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone: 'Asia/Shanghai',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    hourCycle: 'h23',
  }).formatToParts(now);
  const read = (type: Intl.DateTimeFormatPartTypes) => Number(parts.find((part) => part.type === type)?.value ?? '0');
  let year = read('year');
  let month = read('month');
  let day = read('day');
  if (read('hour') >= 8) {
    const next = new Date(Date.UTC(year, month - 1, day));
    next.setUTCDate(next.getUTCDate() + 1);
    year = next.getUTCFullYear();
    month = next.getUTCMonth() + 1;
    day = next.getUTCDate();
  }
  return new Date(Date.UTC(year, month - 1, day, 0, 0, 0, 0));
}

export function deliveryNotBefore(category: NotificationCategory, now: Date): Date {
  if (category === 'critical' || !isQuietHours(now)) return now;
  return nextQuietEnd(now);
}

export function localizedText(locale: NotificationLocale, zh: string, en: string): string {
  if (locale === 'en' && en.trim().length > 0) return en;
  return zh;
}

export function renderTemplate(template: string, params: Record<string, string>): string {
  return template.replace(/\{\{\s*([A-Za-z0-9_]+)\s*\}\}/g, (_match, key: string) => params[key] ?? '');
}

export function payloadRejected(payload: Record<string, unknown>, paramKeys: readonly string[]): boolean {
  if (Buffer.byteLength(JSON.stringify(payload), 'utf8') > MAX_PAYLOAD_BYTES) return true;
  const allowed = new Set(paramKeys);
  return Object.keys(payload).some((key) => BLOCKED_PAYLOAD_KEYS.has(key) || !allowed.has(key));
}

export function normalizePayload(
  payload: Record<string, string | number | boolean | null>,
  paramKeys: readonly string[],
): Record<string, string> | null {
  if (payloadRejected(payload, paramKeys)) return null;
  const normalized: Record<string, string> = {};
  for (const [key, value] of Object.entries(payload)) normalized[key] = value === null ? '' : String(value);
  return normalized;
}

export function encodeCursor(createdAt: Date, id: string): string {
  return Buffer.from(`${createdAt.toISOString()}|${id}`, 'utf8').toString('base64url');
}

export function decodeCursor(cursor: string): { at: string; id: string } | null {
  try {
    const text = Buffer.from(cursor, 'base64url').toString('utf8');
    const split = text.lastIndexOf('|');
    if (split <= 0) return null;
    const at = text.slice(0, split);
    const id = text.slice(split + 1);
    if (Number.isNaN(Date.parse(at))) return null;
    if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(id)) return null;
    return { at, id };
  } catch {
    return null;
  }
}

export function assertNotificationTemplates(
  modules: readonly { manifest: Pick<ModuleManifest, 'id' | 'provides'> }[],
  templates: readonly { templateKey: string; moduleId: string }[],
): void {
  const declared = new Map<string, string>();
  for (const mod of modules) {
    for (const key of mod.manifest.provides.notificationTemplates ?? []) {
      const owner = declared.get(key);
      if (owner) {
        throw new Error(`Duplicate notification template "${key}" declared by "${owner}" and "${mod.manifest.id}"`);
      }
      declared.set(key, mod.manifest.id);
    }
  }
  const seen = new Set<string>();
  for (const template of templates) {
    if (seen.has(template.templateKey)) throw new Error(`Duplicate notification template "${template.templateKey}"`);
    seen.add(template.templateKey);
    const owner = declared.get(template.templateKey);
    if (owner !== template.moduleId) {
      throw new Error(`Notification template "${template.templateKey}" is not declared by "${template.moduleId}"`);
    }
  }
  for (const [key, owner] of declared) {
    if (!seen.has(key)) throw new Error(`Notification template "${key}" declared by "${owner}" was not registered`);
  }
}
