import Link from 'next/link';
import { ServerError } from '@/components/server-error';
import { getI18n, pageTitle } from '@/lib/i18n/server';
import { serverGet } from '@/lib/server-fetch';
import { formatDateTime } from '@/lib/time';
import { renewOn401 } from '@/modules/booking/lib/data';
import { yuan } from '@/modules/booking/lib/logic';
import '@/modules/booking/components/booking.css';

export const generateMetadata = pageTitle('bx.card.title');

type Entry = { id: string; type: 'topup' | 'adjustment' | 'charge' | 'refund' | 'settlement'; amountFen: number; balanceAfterFen: number; refType: string | null; refId: string | null; createdAt: string };
type Cards = { cards: { tenantId: string; tenantName: string; balanceFen: number; entries: Entry[] }[] };
const isCards = (v: unknown): v is Cards => typeof v === 'object' && v !== null && Array.isArray((v as Cards).cards);
const KIND: Record<string, string> = { court_booking: 'court', lesson_booking: 'lesson' };

export default async function CardPage() {
  const { t, locale } = await getI18n();
  const result = renewOn401(await serverGet('member-card/me', isCards), '/me/card');
  return (
    <div className="wrap" style={{ paddingBottom: 56 }}>
      <div className="crumb">
        <Link href="/">{t('tab.home')}</Link> / <Link href="/me">{t('tab.me')}</Link> / {t('bx.card.title')}
      </div>
      <h1 className="booking-h">{t('bx.card.title')}</h1>
      <p className="booking-note">{t('bx.card.sub')}</p>
      {!result.ok ? (
        <ServerError error={result.error} />
      ) : result.data.cards.length === 0 ? (
        <p className="tip">{t('bx.card.empty')}</p>
      ) : (
        result.data.cards.map((card) => (
          <section className="sec" key={card.tenantId}>
            <div className="src">
              <b>{card.tenantName}</b>
              <span className="num" style={{ fontSize: 22, color: 'var(--brand)' }}>{yuan(card.balanceFen)}</span>
            </div>
            <h2 style={{ fontSize: 15 }}>{t('bx.card.history')}</h2>
            {card.entries.map((e) => {
              const label = `${t(`bx.card.type.${e.type}`)} · ${formatDateTime(e.createdAt, locale)}`;
              const kind = e.refType ? KIND[e.refType] : undefined;
              return (
                <div className="src" key={e.id}>
                  {kind && e.refId ? <Link href={`/bookings/${kind}/${e.refId}`}>{label}</Link> : label}
                  <span className="num" style={{ color: 'var(--ink)' }}>
                    {e.amountFen > 0 ? '+' : ''}
                    {yuan(e.amountFen)} · {t('bx.card.after', { price: yuan(e.balanceAfterFen) })}
                  </span>
                </div>
              );
            })}
          </section>
        ))
      )}
    </div>
  );
}
