'use client';

import { useEffect, useRef, useState } from 'react';
import { Dialog } from '@/components/dialog';
import { ErrorNotice } from '@/components/error-notice';
import { ApiError } from '@/lib/bff-client';
import { common, type Locale } from '@/lib/i18n';
import { pick } from '@/lib/labels';
import { formatFen } from '@/lib/money';
import { addDays, formatDateLabel, hhmm } from '@/lib/shanghai';
import { useLoad } from '@/lib/use-load';
import { useAction } from '@/lib/use-action';
import { coachingApi } from '@/modules/coaching/lib/api';
import { coachName, type Coach } from '@/modules/coaching/lib/types';
import { normalizePhone } from '@/modules/tenancy/lib/staff';
import { frontDeskApi, type Channel, type DeskOrder } from '../lib/api';
import { toggleRun } from '../lib/slots';
import { ApprovalField, UUID } from './approval';

const CAP_FEN = 200_000;
type Found = { state: 'idle' } | { state: 'member'; userId: string } | { state: 'new' };

/** Walk-in lesson: pick coach and time, open the order (server price), then confirm the money received. */
export function LessonWalkIn({
  locale,
  open,
  coaches,
  today,
  role,
  onClose,
  onDone,
  api = frontDeskApi,
  slotsApi = coachingApi,
}: {
  locale: Locale;
  open: boolean;
  coaches: Coach[];
  today: string;
  role: string;
  onClose: () => void;
  onDone: () => void;
  api?: Pick<typeof frontDeskApi, 'lookup' | 'createGuest' | 'bookLesson' | 'recordPayment'>;
  slotsApi?: Pick<typeof coachingApi, 'slots'>;
}) {
  const L = pick(locale);
  const c = common(locale);
  const [coachId, setCoachId] = useState('');
  const [type, setType] = useState<'trial' | 'private'>('private');
  const [date, setDate] = useState(today);
  const [picked, setPicked] = useState<string[]>([]);
  const [phone, setPhone] = useState('');
  const [name, setName] = useState('');
  const [found, setFound] = useState<Found>({ state: 'idle' });
  const [order, setOrder] = useState<DeskOrder | null>(null);
  const [channel, setChannel] = useState<Channel>('cash');
  const [paid, setPaid] = useState(false);
  const [approval, setApproval] = useState('');
  const act = useAction();
  const coach = coaches.find((x) => x.id === coachId) ?? coaches[0];
  const parsed = normalizePhone(phone);
  const [round, setRound] = useState(0);
  const typed = useRef('');
  useEffect(() => { typed.current = parsed.ok ? parsed.e164 : ''; });
  const coachKey = coach?.id;

  const { data: slots, error: slotsError } = useLoad(
    open && coachKey ? `${coachKey}|${date}|${round}` : null,
    async () => (await slotsApi.slots(coachKey!, date)).slots,
  );

  function reloadSlots() {
    setPicked([]);
    setRound((n) => n + 1);
  }

  function close() {
    act.clear();
    setOrder(null);
    setPaid(false);
    setApproval('');
    setPhone('');
    setName('');
    setPicked([]);
    setFound({ state: 'idle' });
    onClose();
  }

  async function lookup() {
    if (!parsed.ok) return;
    const res = await act.run(`lookup|${parsed.e164}`, async () => {
      try {
        return { state: 'member' as const, userId: (await api.lookup(parsed.e164)).userId };
      } catch (e) {
        if (e instanceof ApiError && e.status === 404) return { state: 'new' as const };
        throw e;
      }
    });
    // drop an answer for a number that has been edited since
    if (res && typed.current === parsed.e164) setFound(res.value);
  }

  async function openOrder() {
    if (!coach || !parsed.ok) return;
    const res = await act.run(`${coach.id}|${type}|${picked.join(',')}|${parsed.e164}`, async (key) => {
      const who =
        found.state === 'member'
          ? { userId: found.userId }
          : { guestId: (await api.createGuest({ displayName: name.trim(), phone: parsed.e164 }, crypto.randomUUID())).id };
      return api.bookLesson({ coachProfileId: coach.id, lessonType: type, slotIds: picked, ...who }, key);
    });
    if (res) setOrder(res.value);
    else reloadSlots();
  }

  async function pay() {
    if (!order) return;
    const res = await act.run(`pay|${order.orderId}|${channel}`, (key) =>
      api.recordPayment(order.orderId, { channel, amountFen: order.payableFen }, key, overCap ? approval : undefined),
    );
    if (res) {
      setPaid(true);
      onDone();
    }
  }

  const chosen = (slots ?? []).filter((s) => picked.includes(s.id));
  const summary = chosen.length ? `${coach ? coachName(coach, locale) : ''} · ${formatDateLabel(date, locale)} ${hhmm(chosen[0]!.startAt)}–${hhmm(chosen[chosen.length - 1]!.endAt)}` : '';
  const overCap = order !== null && role === 'front_desk' && order.payableFen > CAP_FEN;
  const ready = Boolean(coach) && picked.length > 0 && parsed.ok && (found.state === 'member' || (found.state === 'new' && name.trim().length > 0));
  const channels: Array<[Channel, string]> = [
    ['cash', L('现金', 'Cash')],
    ['venue_pos', L('场馆 POS', 'POS')],
    ['external_wechat', L('微信转账', 'WeChat')],
  ];

  return (
    <Dialog
      open={open}
      size="lg"
      title={paid ? L('已约课并收款', 'Lesson booked and paid') : order ? L('确认收款', 'Confirm payment') : L('到店约课', 'Walk-in lesson')}
      closeLabel={c.close}
      onClose={close}
      footer={
        paid ? (
          <button type="button" className="btn btn-primary" data-autofocus onClick={close}>{c.close}</button>
        ) : order ? (
          <>
            <button type="button" className="btn" onClick={close}>{L('暂不收款', 'Not now')}</button>
            <button type="button" className="btn btn-primary" disabled={act.busy || (overCap && !UUID.test(approval))} onClick={() => void pay()}>
              {L('确认已收到', 'Confirm received')} {formatFen(order.payableFen)}
            </button>
          </>
        ) : (
          <>
            <button type="button" className="btn" onClick={close}>{c.cancel}</button>
            <button type="button" className="btn btn-primary" disabled={!ready || act.busy} onClick={() => void openOrder()}>
              {L('建立订单', 'Create order')}
            </button>
          </>
        )
      }
    >
      {coaches.length === 0 ? (
        <p>{L('还没有教练档案，请先到“教练”页面添加。', 'No coach profiles yet. Add one on the Coaching page first.')}</p>
      ) : paid || order ? (
        <>
          <p>{summary}</p>
          <div className="total"><span>{L('应收', 'Amount due')}</span><b className="num">{formatFen(order!.payableFen)}</b></div>
          {paid ? (
            <div className="notice notice-ok" role="status">{L('收款已记录。', 'Payment recorded.')}</div>
          ) : (
            <>
              <div className="step">{L('收款方式', 'Payment received by')}</div>
              <div className="seg" role="group">
                {channels.map(([v, label]) => (
                  <button key={v} type="button" aria-pressed={channel === v} onClick={() => setChannel(v)}>{label}</button>
                ))}
              </div>
              <p className="help-text">
                {L('只在钱确实到账后确认。时段已保留约 10 分钟，未收款会自动释放。', 'Confirm only once the money is received. The time is held for about 10 minutes and released if unpaid.')}
              </p>
              {overCap ? <ApprovalField locale={locale} orderId={order!.orderId} value={approval} onChange={setApproval} /> : null}
            </>
          )}
        </>
      ) : (
        <>
          <div className="field-row">
            <label className="field">
              <span>{L('教练', 'Coach')}</span>
              <select value={coach?.id ?? ''} onChange={(e) => { setPicked([]); setCoachId(e.target.value); }}>
                {coaches.map((x) => <option key={x.id} value={x.id}>{coachName(x, locale)}</option>)}
              </select>
            </label>
            <label className="field">
              <span>{L('课程类型', 'Lesson type')}</span>
              <select value={type} onChange={(e) => setType(e.target.value as 'trial' | 'private')}>
                <option value="private">{L('私教', 'Private')}</option>
                <option value="trial">{L('体验课', 'Trial')}</option>
              </select>
            </label>
            <label className="field">
              <span>{L('日期', 'Date')}</span>
              <input type="date" value={date} min={today} max={addDays(today, 13)} onChange={(e) => { if (e.target.value) { setPicked([]); setDate(e.target.value); } }} />
            </label>
          </div>
          <div className="step">{L('空闲时段（可连选）', 'Free times (pick consecutive)')}</div>
          {slotsError ? (
            <ErrorNotice error={slotsError} locale={locale} onRetry={reloadSlots} />
          ) : slots === null ? (
            <p className="help-text">{c.loading}…</p>
          ) : slots.length === 0 ? (
            <p className="help-text">{L('这一天没有空闲时段。请换一天，或在“教练”页面设置排班。', 'No free times that day. Pick another day or set the coach hours.')}</p>
          ) : (
            <div className="slotpick">
              {slots.map((s) => (
                <button key={s.id} type="button" className="slotbtn num" aria-pressed={picked.includes(s.id)} onClick={() => setPicked((cur) => toggleRun(slots, cur, s.id))}>
                  {hhmm(s.startAt)}
                </button>
              ))}
            </div>
          )}
          <div className="field-row">
            <label className="field">
              <span>{L('手机号', 'Mobile number')}</span>
              <input inputMode="tel" autoComplete="off" value={phone} onChange={(e) => { setPhone(e.target.value); setFound({ state: 'idle' }); }} onBlur={() => parsed.ok && found.state === 'idle' && void lookup()} />
            </label>
            {found.state === 'new' ? (
              <label className="field">
                <span>{L('称呼（到店客户）', 'Name (walk-in)')}</span>
                <input value={name} maxLength={20} onChange={(e) => setName(e.target.value)} />
              </label>
            ) : null}
          </div>
          {found.state === 'member' ? <p className="notice notice-ok">{L('已是平台会员，订单记在 TA 的账户下。', 'Existing member; the order goes to their account.')}</p> : null}
          {parsed.ok && found.state === 'idle' ? (
            <button type="button" className="btn btn-sm" disabled={act.busy} onClick={() => void lookup()}>{L('查找客户', 'Find customer')}</button>
          ) : null}
        </>
      )}
      {act.error ? <ErrorNotice error={act.error} locale={locale} /> : null}
    </Dialog>
  );
}
