'use client';

import Link from 'next/link';
import { useI18n } from '@/components/i18n-provider';
import { errorCopy } from '@/lib/errors';
import { formatDateTime } from '@/lib/time';
import { yuan } from '../lib/logic';
import type { BookingQuote, PayMethod } from '../lib/terms';

/** Pay methods of a quote, with what cancelling and missing the booking cost. */
export function PayChoice({ quote, method, onChange }: { quote: BookingQuote; method: PayMethod; onChange: (m: PayMethod) => void }) {
  const { t, locale } = useI18n();
  const blocked = quote.blockedReason ? errorCopy(quote.blockedReason, locale) : null;
  return (
    <div>
      <div className="chips" role="group" aria-label={t('bx.pay.title')}>
        {quote.payMethods.map((p) => (
          <button key={p.payMethod} type="button" className={p.payMethod === method ? 'on' : undefined} aria-pressed={p.payMethod === method} disabled={!p.available} onClick={() => onChange(p.payMethod)}>
            {t(`bx.pay.${p.payMethod}`)}
            {p.balanceFen !== undefined ? ` · ${yuan(p.balanceFen)}` : ''}
            {p.sessionsAvailable !== undefined ? ` · ${t('bx.sessions', { n: p.sessionsAvailable })}` : ''}
          </button>
        ))}
      </div>
      <p className="booking-note">
        {quote.freeCancelStillOpen
          ? t('bx.terms.open', { time: formatDateTime(quote.freeCancelUntil, locale) })
          : t('bx.terms.closed')}{' '}
        <Link href="/me/card">{t('bx.card.link')}</Link>
      </p>
      {blocked ? (
        <p className="booking-note" role="alert">
          <b>{blocked.message}</b> {blocked.hint}
        </p>
      ) : null}
    </div>
  );
}
