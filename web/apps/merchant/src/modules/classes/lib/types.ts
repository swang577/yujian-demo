export type ClassTemplate = {
  id: string;
  name: string;
  sportId: string;
  coachProfileId: string;
  locationId: string | null;
  capacity: number;
  levelLabel: string;
  weapon?: string | null;
  description: string | null;
  rrule: string | null;
  startLocalTime: string | null;
  durationMinutes: number | null;
  status: 'active' | 'archived' | string;
};
export type ClassSession = { id: string; templateId: string; startsAt: string; endsAt: string; capacity: number; enrolledCount: number; status: string };
export type Leave = { enrollmentId: string; memberId: string; name: string; reason: string; leaveAt: string; makeupSessionId: string | null };
export type Roster = {
  leaves?: Leave[];
  sessionId: string;
  capacity: number;
  enrolledCount: number;
  members: Array<{ enrollmentId: string; memberId: string; name: string; status: string; checkedInAt: string | null }>;
};
export type MemberPackage = { id: string; name: string | null; sessionBalance: number; expiresAt: string; status: string };

const DAYS = ['MO', 'TU', 'WE', 'TH', 'FR', 'SA', 'SU'];
const ZH = ['周一', '周二', '周三', '周四', '周五', '周六', '周日'];
const EN = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];

/** "FREQ=WEEKLY;BYDAY=TU,SA" to "每周二、周六 19:00 · 90 分钟". Unknown rules show the time only. */
export function scheduleText(t: Pick<ClassTemplate, 'rrule' | 'startLocalTime' | 'durationMinutes'>, locale: 'zh-CN' | 'en'): string {
  if (!t.startLocalTime) return locale === 'en' ? 'No fixed time' : '未排课';
  const byDay = /BYDAY=([A-Z,]+)/.exec(t.rrule ?? '')?.[1]?.split(',') ?? [];
  const names = byDay.map((d) => (locale === 'en' ? EN : ZH)[DAYS.indexOf(d)]).filter(Boolean);
  const days = names.length ? (locale === 'en' ? names.join(', ') : `每${names.join('、')}`) : '';
  const length = t.durationMinutes ? (locale === 'en' ? ` · ${t.durationMinutes} min` : ` · ${t.durationMinutes} 分钟`) : '';
  return `${days} ${t.startLocalTime}${length}`.trim();
}

export const weeklyRule = (days: number[]) => `FREQ=WEEKLY;BYDAY=${[...days].sort().map((d) => DAYS[d]).join(',')}`;
