'use client';

import { useState } from 'react';
import { type Locale } from '@/lib/i18n';
import { addDays, dateRange, formatDateLabel } from '@/lib/shanghai';
import { HORIZON_DAYS, type ScheduleSlot } from '../lib/types';
import { st } from '../messages';

export function ScheduleList({ locale, today, slots }: { locale: Locale; today: string; slots: ScheduleSlot[] }) {
  const t = st(locale);
  const [open, setOpen] = useState<string | null>(null);
  const label = (s: string) => (s === 'free' ? t.schedFree : s === 'booked' ? t.schedBooked : s === 'held' ? t.schedHeld : s === 'blocked' ? t.schedBlocked : s);
  return (
    <div>
      {dateRange(today, HORIZON_DAYS).map((d) => {
        const day = slots.filter((s) => s.displayLocal.date === d).sort((a, b) => a.startAt.localeCompare(b.startAt));
        const n = (st: string) => day.filter((s) => s.status === st).length;
        const isOpen = open === d;
        return (
          <div key={d} className="sched-day">
            <button type="button" aria-expanded={isOpen} aria-controls={`day-${d}`} onClick={() => setOpen(isOpen ? null : d)}>
              <span className="date num">{formatDateLabel(d, locale)}</span>
              {day.length === 0 ? (
                <span className="chip chip-mute">{t.schedNone}</span>
              ) : (
                <>
                  <span className="chip chip-ok">{t.schedFree} {n('free')}</span>
                  {n('booked') ? <span className="chip chip-plat">{t.schedBooked} {n('booked')}</span> : null}
                  {n('held') ? <span className="chip chip-warn">{t.schedHeld} {n('held')}</span> : null}
                  {n('blocked') ? <span className="chip chip-mute">{t.schedBlocked} {n('blocked')}</span> : null}
                </>
              )}
            </button>
            {isOpen && day.length > 0 ? (
              <div id={`day-${d}`} className="slotchips">
                {day.map((s) => (
                  <span key={s.id} className={`slotchip s-${s.status}`}>
                    {s.displayLocal.start}–{s.displayLocal.end} · {label(s.status)}
                  </span>
                ))}
              </div>
            ) : null}
          </div>
        );
      })}
      <span hidden>{addDays(today, 0)}</span>
    </div>
  );
}
