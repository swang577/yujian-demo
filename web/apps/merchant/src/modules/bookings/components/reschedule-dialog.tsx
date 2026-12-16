'use client';

import { useState } from 'react';
import { ConfirmDialog } from '@/components/confirm-dialog';
import { LoadState } from '@/components/load-state';
import type { Grid } from '@/lib/backend';
import { bff } from '@/lib/bff-client';
import type { Locale } from '@/lib/i18n';
import { pick } from '@/lib/labels';
import { formatFen } from '@/lib/money';
import { hhmm, todayShanghai } from '@/lib/shanghai';
import { useAction } from '@/lib/use-action';
import { useLoad } from '@/lib/use-load';
import { toggleRun } from '@/modules/front-desk/lib/slots';
import { bookingsApi, type BookingType, type PayMethod } from '../lib/api';

export type RescheduleTarget = {
  type: BookingType;
  id: string;
  label: string;
  slotCount: number;
  payMethod?: PayMethod | null;
  totalFen?: number;
  /** Court bookings move within one location. */
  locationId?: string;
  /** Lessons move within one coach's free slots. */
  coachProfileId?: string;
};

type Pickable = { id: string; startAt: string; endAt: string; priceFen?: number };
type Group = { key: string; name: string; slots: Pickable[] };

export async function loadFreeSlots(target: RescheduleTarget, date: string): Promise<Group[]> {
  if (target.type === 'court_booking') {
    const grid = await bff<Grid>('GET', `court-booking/venues/${target.locationId}/grid?date=${date}`);
    return grid.resources.map((r) => ({ key: r.id, name: r.name, slots: r.slots.filter((s) => s.status === 'free' && Date.parse(s.endAt) > Date.now()) }));
  }
  const res = await bff<{ slots: Array<Pickable & { status?: string }> }>('GET', `coaching/coaches/${target.coachProfileId}/slots?from=${date}&to=${date}`);
  return [{ key: 'coach', name: '', slots: res.slots.filter((s) => (!s.status || s.status === 'free') && Date.parse(s.endAt) > Date.now()) }];
}

type Props = {
  locale: Locale;
  target: RescheduleTarget | null;
  onClose: () => void;
  onDone: () => void;
  load?: typeof loadFreeSlots;
  quoteMove?: typeof bookingsApi.quoteMove;
  reschedule?: typeof bookingsApi.reschedule;
};

export function RescheduleDialog(props: Props) {
  return props.target ? <Body key={props.target.id} {...props} target={props.target} /> : null;
}

function Body({ locale, target, onClose, onDone, load = loadFreeSlots, quoteMove = bookingsApi.quoteMove, reschedule = bookingsApi.reschedule }: Props & { target: RescheduleTarget }) {
  const L = pick(locale);
  const [date, setDate] = useState(() => todayShanghai());
  const [picked, setPicked] = useState<{ group: string; ids: string[] }>({ group: '', ids: [] });
  const act = useAction();
  const { data, error, loading, reload } = useLoad(date ? `${target.id}|${date}` : null, () => load(target, date));
  const slots = data?.find((g) => g.key === picked.group)?.slots.filter((s) => picked.ids.includes(s.id)) ?? [];
  const isCourt = target.type === 'court_booking';
  // lessons keep their length; a card-paid court booking may change it and settle the difference
  const needCount = !isCourt || target.payMethod !== 'member_card';
  const ready = slots.length > 0 && (!needCount || slots.length === target.slotCount);

  const slotIds = slots.map((s) => s.id);
  const quote = useLoad(ready ? JSON.stringify([target.type, target.id, slotIds]) : null, () => quoteMove(target.type, target.id, slotIds));
  const price = quote.loading || quote.error ? null : quote.data;

  async function confirm() {
    if (!price) return;
    const body = { slotIds, expectedTotalFen: price.totalFen };
    if (await act.run(`move|${target.id}|${JSON.stringify(body)}`, (key) => reschedule(target.type, target.id, body, key))) onDone();
    else { reload(); quote.reload(); }
  }

  return (
    <ConfirmDialog
      locale={locale}
      open
      title={L('改期', 'Reschedule')}
      confirmLabel={L('确认改期', 'Move the booking')}
      busy={act.busy}
      disabled={!ready || !price}
      error={act.error}
      onConfirm={() => void confirm()}
      onClose={onClose}
    >
      {target.label ? <p>{target.label}</p> : null}
      <label className="field"><span>{L('新日期', 'New date')}</span><input type="date" min={todayShanghai()} value={date} onChange={(e) => { setDate(e.target.value); setPicked({ group: '', ids: [] }); }} /></label>
      <p className="help-text">
        {needCount ? L(`请选 ${target.slotCount} 个连续时段。`, `Pick ${target.slotCount} consecutive slot(s).`) : L('请选连续时段，差价在会员卡上结算。', 'Pick consecutive slots; the card settles the difference.')}
      </p>
      <LoadState locale={locale} loading={loading} error={error} onRetry={reload} has={data !== null} />
      {data && data.every((g) => g.slots.length === 0) ? <p className="notice notice-info">{L('这一天没有空闲时段。', 'No free time that day.')}</p> : null}
      {data?.filter((g) => g.slots.length > 0).map((g) => (
        <fieldset key={g.key} className="slot-pick">
          <legend>{g.name || L('可选时段', 'Free times')}</legend>
          {g.slots.map((s) => {
            const on = picked.group === g.key && picked.ids.includes(s.id);
            return (
              <button key={s.id} type="button" className="btn btn-sm num" aria-pressed={on} aria-label={`${g.name} ${hhmm(s.startAt)}`} onClick={() => setPicked({ group: g.key, ids: toggleRun(g.slots, picked.group === g.key ? picked.ids : [], s.id) })}>
                {hhmm(s.startAt)}{s.priceFen !== undefined ? <small> {formatFen(s.priceFen)}</small> : null}
              </button>
            );
          })}
        </fieldset>
      ))}
      {ready && <LoadState locale={locale} loading={quote.loading} error={quote.error} onRetry={quote.reload} has={!!price} />}
      {price && (
        <p role="status" className="notice notice-info">
          {L('原价', 'Original')} {formatFen(price.originalTotalFen)} → {L('新价格', 'New price')} {formatFen(price.totalFen)}
          {price.differenceFen !== 0 && <> · {price.differenceFen > 0 ? L('补扣', 'Charge') : L('退回', 'Return')} {formatFen(Math.abs(price.differenceFen))}</>}
        </p>
      )}
    </ConfirmDialog>
  );
}
