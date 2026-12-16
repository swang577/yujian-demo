import { EMPTY_CAPABILITIES, isModuleEnabled } from '@aiyundong/module-sdk';
import { NoVenue } from '@/components/no-venue';
import { loadVenue, readJson, todayLocal, type DaySheetRow, type Grid } from '@/lib/backend';
import { getCapabilities } from '@/lib/capabilities';
import { readLocale } from '@/lib/locale';

const yuan = (fen: number) => `¥${(fen / 100).toLocaleString('zh-CN')}`;

export default async function DashboardPage() {
  const locale = await readLocale();
  const en = locale === 'en';
  const loaded = await loadVenue();
  if (!loaded.ok) return <NoVenue locale={locale} reason={loaded.reason} />;
  const { venue } = loaded;
  const caps = await getCapabilities();
  const bookingOn = caps.ok && isModuleEnabled('court-booking', caps.ok ? caps.capabilities : EMPTY_CAPABILITIES);
  const date = todayLocal();
  const grid = bookingOn ? await readJson<Grid>(`/v1/court-booking/venues/${venue.locationId}/grid?date=${date}`, venue) : null;
  const sheet = bookingOn ? await readJson<{ rows: DaySheetRow[] }>(`/v1/front-desk/day-sheet?date=${date}`, venue) : null;

  const slots = grid?.resources.flatMap((r) => r.slots) ?? [];
  const taken = slots.filter((s) => s.status === 'booked' || s.status === 'held');
  const revenue = slots.filter((s) => s.status === 'booked').reduce((n, s) => n + s.priceFen, 0);
  const hours = [...new Set(slots.map((s) => s.displayLocal.start))].sort();
  const perHour = hours.map((h) => {
    const at = slots.filter((s) => s.displayLocal.start === h);
    return { h, used: at.filter((s) => s.status !== 'free').length, total: at.length };
  });
  const rate = slots.length ? Math.round((taken.length / slots.length) * 100) : 0;
  const hello = Number(new Intl.DateTimeFormat('en-GB', { timeZone: 'Asia/Shanghai', hour: '2-digit', hour12: false }).format(new Date()));
  const greet = en ? 'Today at the desk' : hello < 12 ? '早上好' : hello < 18 ? '下午好' : '晚上好';

  return (
    <>
      <div className="pagehead">
        <div>
          <h1>{greet}</h1>
          <p>{venue.tenantName} · {venue.locationName} · {date}</p>
        </div>
        <a className="btn btn-primary" href="/court-booking">{en ? 'New booking' : '到店订场'}</a>
      </div>

      {grid === null ? (
        <div className="sheet">
          <div className="empty">
            <b>{bookingOn ? (en ? "Couldn't load today's courts" : '今天的场地数据加载失败') : en ? 'Court booking is not enabled' : '订场模块尚未开通'}</b>
            {bookingOn ? (en ? 'Reload to try again.' : '请刷新页面重试。') : en ? 'Ask the platform to enable it.' : '请联系平台开通后使用。'}
          </div>
        </div>
      ) : (
        <>
          <div className="stats">
            <div className="stat"><span>{en ? 'Courts' : '场地'}</span><b className="num">{grid.resources.length}</b></div>
            <div className="stat"><span>{en ? 'Occupancy today' : '今日上座率'}</span><b className="num">{rate}%</b></div>
            <div className="stat"><span>{en ? 'Booked value' : '已订金额'}</span><b className="num">{yuan(revenue)}</b></div>
            <div className="stat"><span>{en ? 'Guests expected' : '待到场'}</span><b className="num">{sheet?.rows.filter((r) => r.checkInStatus === 'booked').length ?? 0}</b></div>
          </div>
          <section className="sheet chartcard">
            <h2>{en ? 'Courts in use, hour by hour' : '各时段场地使用'}</h2>
            <p style={{ margin: '0 0 16px', color: 'var(--ink-soft)', fontSize: 13 }}>
              {en ? 'Taller bars mean fewer free courts.' : '柱子越高，空场越少。'}
            </p>
            <div style={{ display: 'grid', gridTemplateColumns: `repeat(${perHour.length}, minmax(0, 1fr))`, gap: 6, alignItems: 'end', height: 150 }}>
              {perHour.map((p) => (
                <div key={p.h} style={{ display: 'flex', flexDirection: 'column', justifyContent: 'flex-end', height: '100%', alignItems: 'center', gap: 6 }}>
                  <span className="num" style={{ fontSize: 12, color: 'var(--ink-soft)' }}>{p.used}/{p.total}</span>
                  <div
                    style={{
                      width: '100%',
                      height: `${Math.max(4, (p.used / Math.max(1, p.total)) * 100)}%`,
                      borderRadius: 5,
                      background: p.used === 0 ? 'var(--line)' : p.used / p.total > 0.7 ? 'var(--peak)' : 'var(--court)',
                    }}
                  />
                </div>
              ))}
            </div>
            <div style={{ display: 'grid', gridTemplateColumns: `repeat(${perHour.length}, minmax(0, 1fr))`, gap: 6, marginTop: 6 }}>
              {perHour.map((p) => (
                <span key={p.h} className="num" style={{ fontSize: 12, textAlign: 'center', color: 'var(--ink-mute)' }}>{p.h.slice(0, 2)}</span>
              ))}
            </div>
          </section>
        </>
      )}
    </>
  );
}
