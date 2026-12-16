'use client';

import type { Locale } from '@/lib/i18n';
import { pick } from '@/lib/labels';
import { formatFen } from '@/lib/money';
import type { CancellationQuote } from '../lib/api';

/** What a cancellation returns and keeps, from the server quote. The client never works it out. */
export function CancelSummary({ locale, quote }: { locale: Locale; quote: CancellationQuote }) {
  const L = pick(locale);
  const describe = (v: { fen: number; sessions: number }) =>
    v.sessions > 0 ? L(`${v.sessions} 课时`, `${v.sessions} session(s)`) : formatFen(v.fen);
  const to =
    quote.destination === 'member_card'
      ? L('退回会员卡余额', 'back to the member card')
      : quote.destination === 'package'
        ? L('退回课包', 'back to the package')
        : L('按原订单退款（线下收的款需当面退还）', 'refunded through the order (hand back money taken offline)');
  if (!quote.cancellable) {
    return (
      <p className="notice notice-err">
        {quote.blockedCode === 'BOOKING_HAS_JOINERS'
          ? L('有拼场球友已付款，现在不能按扣款方式取消。', 'Paid co-players hold places, so it cannot be cancelled with a forfeit now.')
          : L('这条预订现在不能取消。', 'This booking cannot be cancelled now.')}
      </p>
    );
  }
  const returns = quote.refund.fen > 0 || quote.refund.sessions > 0;
  const keeps = quote.forfeit.fen > 0 || quote.forfeit.sessions > 0;
  return (
    <div className="notice notice-warn">
      {L('时段会立即释放，取消不能撤销。', 'The time is released at once and this cannot be undone. ')}
      {returns ? <b>{L(`退款 ${describe(quote.refund)}，${to}。`, `Refund ${describe(quote.refund)}, ${to}.`)}</b> : null}
      {keeps ? <b>{L(`不退还 ${describe(quote.forfeit)}。`, `${describe(quote.forfeit)} is kept.`)}</b> : null}
      {!returns && !keeps ? L('没有需要退还的款项。', 'Nothing to refund.') : null}
    </div>
  );
}
