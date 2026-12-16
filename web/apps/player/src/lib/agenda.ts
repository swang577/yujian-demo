import { todayShanghai } from './time';
import { addDays } from './svc-types';

export type Activity = { at: string; label: string; detail: string; href: string; kind: 'court' | 'coach' | 'event' };

export function agendaWeek(start: string, items: Activity[]) {
  const sorted = items.filter(a => Number.isFinite(Date.parse(a.at))).sort((a,b) => Date.parse(a.at) - Date.parse(b.at));
  return Array.from({ length: 7 }, (_, i) => {
    const day = addDays(start, i);
    return { day, items: sorted.filter(a => todayShanghai(new Date(a.at)) === day) };
  });
}
