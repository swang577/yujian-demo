'use client';

import Link from 'next/link';
import { useState } from 'react';
import { agendaWeek, type Activity } from '@/lib/agenda';
import { IconCalendar, IconChevronRight, IconCourt, IconCup, IconClass } from './icons';
import { useI18n } from './i18n-provider';

export function HomeAgenda({ start, items, personal, incomplete, events=true, classes=true }: { events?: boolean; classes?: boolean; start: string; items: Activity[]; personal: boolean; incomplete: boolean }) {
  const { t, locale } = useI18n();
  const en = locale === 'en';
  const days = agendaWeek(start, items);
  const [selected, select] = useState<string>();
  const current = days.find(d => d.day === selected) ?? days.find(d => d.items.length) ?? days[0];
  const weekday = new Intl.DateTimeFormat(locale, { weekday: 'short', timeZone: 'Asia/Shanghai' });
  const clock = new Intl.DateTimeFormat('en-GB', {hour:'2-digit',minute:'2-digit',timeZone:'Asia/Shanghai'});
  return <section className="hy-agenda hy-box">
    <div className="hy-title"><h2><IconCalendar size={21}/>{personal ? (en ? 'Family schedule' : '家庭日程') : (en ? 'This week' : '本周活动')}</h2>
      <Link href={personal ? '/orders' : '/login'}>{personal ? t('tab.orders') : (en ? 'Sign in for my schedule' : '登录查看我的日程')} <IconChevronRight size={15}/></Link>
    </div>
    <div className="hy-week">{days.map(({day,items},i) =>
      <button key={day} type="button" onClick={() => select(day)} aria-label={day} aria-pressed={current.day === day} data-busy={items.length>0}>
        <small>{i === 0 ? (en ? 'Today' : '今天') : weekday.format(new Date(day)).replace('周','')}</small>
        <b>{day.slice(8)}</b>
      </button>)}</div>
    <div className="hy-agenda-list" aria-live="polite">
      {current.items.map(({at, label, detail, href, kind},i) => {
        const Icon = kind === 'event' ? IconCup : kind === 'coach' ? IconClass : IconCourt;
        return <Link key={i} href={href}>
          <i className={`hy-icon ${kind}`}><Icon size={22}/></i>
          <div><b>{clock.format(new Date(at))}&nbsp; {label}</b><small>{detail}</small></div><IconChevronRight size={17}/>
        </Link>;
      })}
      {!current.items.length && !incomplete && <p>{en ? 'Nothing scheduled for this date.' : '当天暂无安排'} {classes && <Link href="/services">{en ? 'Explore classes' : '看看课程'} →</Link>}</p>}
      {incomplete && <small role="status">{en ? 'Some activities could not be checked.' : '部分日程暂未能核实'}</small>}
    </div>
    <div className="hy-day-links">
      <span>{new Intl.DateTimeFormat(locale,{timeZone:'Asia/Shanghai',month:'short',day:'numeric'}).format(new Date(current.day))}</span>
      {(personal ? classes : events) && <Link href={personal ? '/me#classes' : `/meet?date=${current.day}`}>{personal ? t('p4.my.title') : en?'Find games on this date':'查找当天球局'} →</Link>}
    </div>
  </section>;
}
