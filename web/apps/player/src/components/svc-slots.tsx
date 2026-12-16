import type { useI18n } from './i18n-provider';
import type { DictKey } from '@/lib/i18n';
import { addDays, monthDay, weekdayOf } from '@/lib/svc-types';

export function dayLabel(t: ReturnType<typeof useI18n>['t'], date: string, today: string): string {
  if (date === today) return t('svc.today');
  if (date === addDays(today, 1)) return t('svc.tomorrow');
  return `${t(`svc.week.${weekdayOf(date)}` as DictKey)} ${monthDay(date)}`;
}
