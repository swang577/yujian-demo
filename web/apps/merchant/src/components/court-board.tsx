'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { CSRF_COOKIE } from '@/lib/cookies';
import { pageTenantHeader } from '@/lib/bff-client';
import { describeError } from '@/lib/errors';
import type { DaySheetRow, Grid, Slot } from '@/lib/backend';
import { ApprovalField, UUID } from '@/modules/front-desk/components/approval';

type Locale = 'zh-CN' | 'en';
type Channel = 'cash' | 'venue_pos' | 'external_wechat';
type Customer =
  | { kind: 'none' }
  | { kind: 'user'; userId: string }
  | { kind: 'guest'; guestId: string; name: string };

const FRONT_DESK_CAP_FEN = 200_000;

function cookie(name: string): string {
  const hit = document.cookie.split('; ').find((c) => c.startsWith(`${name}=`));
  return hit ? decodeURIComponent(hit.slice(name.length + 1)) : '';
}

class ApiError extends Error {
  constructor(
    public code: string,
    message: string,
  ) {
    super(message);
  }
}

async function api<T>(method: 'GET' | 'POST', path: string, body?: unknown, idempotencyKey?: string, extra?: Record<string, string>): Promise<T> {
  const res = await fetch(`/api/bff/${path}`, {
    method,
    headers: {
      accept: 'application/json',
      ...pageTenantHeader(),
      ...extra,
      ...(method === 'POST'
        ? { 'content-type': 'application/json', 'x-csrf-token': cookie(CSRF_COOKIE), 'idempotency-key': idempotencyKey ?? crypto.randomUUID() }
        : {}),
    },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const text = await res.text();
  const data = text ? JSON.parse(text) : {};
  if (!res.ok) throw new ApiError(data?.error?.code ?? 'ERROR', data?.error?.message ?? `HTTP ${res.status}`);
  return data as T;
}

const yuan = (fen: number) => `¥${(fen / 100).toLocaleString('zh-CN', { maximumFractionDigits: 2 })}`;

function dayList(today: string, en: boolean, n = 14) {
  const base = new Date(`${today}T00:00:00+08:00`).getTime();
  const wk = en ? ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'] : ['周日', '周一', '周二', '周三', '周四', '周五', '周六'];
  return Array.from({ length: n }, (_, i) => {
    const d = new Date(base + i * 86_400_000);
    const iso = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Shanghai' }).format(d);
    const dow = new Date(`${iso}T12:00:00+08:00`).getUTCDay();
    return { iso, day: Number(iso.slice(8)), label: i === 0 ? (en ? 'Today' : '今天') : i === 1 ? (en ? 'Tmrw' : '明天') : wk[dow]!, weekend: dow === 0 || dow === 6 };
  });
}

const ERRORS: Record<string, string> = {
  SLOT_UNAVAILABLE: '这个时段刚被占用，已为你刷新场地。',
  SLOT_NOT_CONTIGUOUS: '请选择同一片场地上连续的时段。',
  APPROVAL_REQUIRED: '超过前台上限 ¥2,000，需要经理或业主审批。',
  ORDER_EXPIRED: '订单保留时间已过，没有收款。请重新点选时段下单。',
  ORDER_NOT_PAYABLE: '订单已无法收款：保留时间已过，或已经收过款。请先在场地表确认是否已订上，不要重复收钱。',
  VALIDATION_FAILED: '填写的信息不完整，请检查手机号和姓名。',
  CSRF_MISMATCH: '页面已过期，请刷新后重试。',
  UNAUTHORIZED: '登录已过期，请重新登录。',
};
const ERRORS_EN: Record<string, string> = {
  SLOT_UNAVAILABLE: 'This slot was just taken. The board has been refreshed.',
  SLOT_NOT_CONTIGUOUS: 'Pick consecutive hours on one court.',
  APPROVAL_REQUIRED: 'Above the ¥2,000 front-desk limit; a manager or owner must approve.',
  ORDER_EXPIRED: 'The hold expired and nothing was collected. Pick the slots again.',
  ORDER_NOT_PAYABLE: 'This order can no longer be paid: the hold expired or it is already paid. Check the board before collecting again.',
  VALIDATION_FAILED: 'Something is missing. Check the mobile number and name.',
  CSRF_MISMATCH: 'This page has expired. Reload and try again.',
  UNAUTHORIZED: 'Your session has ended. Sign in again.',
};

/** Mapped text only: the backend message is never shown. */
function errorText(code: string, locale: Locale): string {
  return (locale === 'en' ? ERRORS_EN : ERRORS)[code] ?? describeError(code, locale).message;
}

export function CourtBoard({
  locale,
  venue,
  initialDate,
  initialGrid,
  initialSheet,
}: {
  locale: Locale;
  venue: { locationId: string; locationName: string; role: string };
  initialDate: string;
  initialGrid: Grid | null;
  initialSheet: DaySheetRow[];
}) {
  const en = locale === 'en';
  const days = useMemo(() => dayList(initialDate, en), [initialDate, en]);
  const [date, setDate] = useState(initialDate);
  const [grid, setGrid] = useState<Grid | null>(initialGrid);
  const [sheet, setSheet] = useState<DaySheetRow[]>(initialSheet);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [picked, setPicked] = useState<string[]>([]);
  const [phone, setPhone] = useState('');
  const [name, setName] = useState('');
  const [customer, setCustomer] = useState<Customer>({ kind: 'none' });
  const [lookupState, setLookupState] = useState<'idle' | 'busy' | 'found' | 'new'>('idle');
  const [channel, setChannel] = useState<Channel>('cash');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [pending, setPending] = useState<{ orderId: string; payableFen: number } | null>(null);
  const [done, setDone] = useState<{ total: number; summary: string; customer: string } | null>(null);
  // the create key, and the order it produced so reselecting the same slots pays it instead of booking again
  const idem = useRef<{ key: string; sig: string; order?: { orderId: string; payableFen: number } } | null>(null);
  // one payment key per order, channel and approval, so a lost answer replays instead of paying twice
  const payKeys = useRef(new Map<string, string>());
  // the day on screen and the newest request, to drop answers that arrive late
  const dateRef = useRef(initialDate);
  const seq = useRef(0);
  const phoneRef = useRef('');

  const refresh = useCallback(
    async (d: string, quiet = false) => {
      if (d !== dateRef.current) return;
      const n = ++seq.current;
      const stale = () => n !== seq.current || d !== dateRef.current;
      if (!quiet) setLoading(true);
      try {
        const [g, s] = await Promise.all([
          api<Grid>('GET', `court-booking/venues/${venue.locationId}/grid?date=${d}`),
          api<{ rows: DaySheetRow[] }>('GET', `front-desk/day-sheet?date=${d}`),
        ]);
        if (stale()) return;
        setGrid(g);
        setSheet(s.rows);
        setLoadError(null);
      } catch (e) {
        if (!stale()) setLoadError(errorText(e instanceof ApiError ? e.code : 'NETWORK', locale));
      } finally {
        if (n === seq.current) setLoading(false);
      }
    },
    [venue.locationId, locale],
  );

  function chooseDate(d: string) {
    dateRef.current = d;
    setLoadError(null);
    setDate(d);
    setPicked([]);
    setDone(null);
    setError(null);
    setPending(null);
    void refresh(d);
  }

  // keep the board fresh while the front desk is open
  useEffect(() => {
    const t = setInterval(() => void refresh(date, true), 30_000);
    return () => clearInterval(t);
  }, [date, refresh]);

  const byId = useMemo(() => {
    const m = new Map<string, { slot: Slot; court: string }>();
    grid?.resources.forEach((r) => r.slots.forEach((s) => m.set(s.id, { slot: s, court: r.name })));
    return m;
  }, [grid]);
  const rowBySlot = useMemo(() => new Map(sheet.map((r) => [r.id, r])), [sheet]);

  const hours = useMemo(() => {
    const set = new Set<string>();
    grid?.resources.forEach((r) => r.slots.forEach((s) => set.add(s.displayLocal.start)));
    return [...set].sort();
  }, [grid]);
  const prices = useMemo(() => {
    const set = new Set<number>();
    grid?.resources.forEach((r) => r.slots.forEach((s) => set.add(s.priceFen)));
    return [...set].sort((a, b) => a - b);
  }, [grid]);
  const topTier = prices.length > 1 ? prices[prices.length - 1] : -1;
  // the price most cells share reads as "空"; only cells that differ show a number
  const usualPrice = useMemo(() => {
    const count = new Map<number, number>();
    grid?.resources.forEach((r) => r.slots.forEach((s) => count.set(s.priceFen, (count.get(s.priceFen) ?? 0) + 1)));
    return [...count.entries()].sort((a, b) => b[1] - a[1])[0]?.[0] ?? -1;
  }, [grid]);

  const selected = picked.map((id) => byId.get(id)).filter(Boolean) as Array<{ slot: Slot; court: string }>;
  selected.sort((a, b) => a.slot.startAt.localeCompare(b.slot.startAt));
  const total = selected.reduce((n, x) => n + x.slot.priceFen, 0);
  const court = selected[0]?.court;
  const [approval, setApproval] = useState('');
  const needsApproval = venue.role === 'front_desk' && total > FRONT_DESK_CAP_FEN;
  const phoneOk = /^1[3-9]\d{9}$/.test(phone);

  function toggle(id: string, courtName: string, slot: Slot) {
    setDone(null);
    setError(null);
    setPending(null);
    setPicked((cur) => {
      if (cur.includes(id)) {
        // only allow removing from either end so the run stays contiguous
        const items = cur.map((c) => byId.get(c)!).sort((a, b) => a.slot.startAt.localeCompare(b.slot.startAt));
        const ends = [items[0]?.slot.id, items[items.length - 1]?.slot.id];
        return ends.includes(id) ? cur.filter((c) => c !== id) : [id];
      }
      const items = cur.map((c) => byId.get(c)!).filter(Boolean);
      if (items.length && items[0]!.court === courtName) {
        const starts = items.map((x) => x.slot.startAt).sort();
        const first = starts[0]!;
        const last = items.find((x) => x.slot.startAt === starts[starts.length - 1])!.slot.endAt;
        if (slot.endAt === first || slot.startAt === last) return [...cur, id];
      }
      return [id];
    });
  }

  async function lookup() {
    if (!phoneOk) return;
    setLookupState('busy');
    setError(null);
    try {
      // POST so the number is never in a browser-visible URL
      const r = await api<{ userId?: string | null }>('POST', 'front-desk/customers/lookup', { phone: `+86${phone}` });
      if (phoneRef.current !== phone) return; // edited while waiting: this answer is for another number
      if (r.userId) {
        setCustomer({ kind: 'user', userId: r.userId });
        setLookupState('found');
      } else {
        setCustomer({ kind: 'none' });
        setLookupState('new');
      }
    } catch (e) {
      if (phoneRef.current !== phone) return;
      // 404 style answers mean "no account yet"
      if (e instanceof ApiError && /NOT_FOUND/.test(e.code)) {
        setCustomer({ kind: 'none' });
        setLookupState('new');
      } else {
        setError(errorText(e instanceof ApiError ? e.code : 'NETWORK', locale));
        setLookupState('idle');
      }
    }
  }

  /** The backend confirms bookings asynchronously: poll for a while, as long as that day stays on screen. */
  async function settle(d: string) {
    for (let i = 0; i < 8 && dateRef.current === d; i++) {
      await new Promise((r) => setTimeout(r, 1200));
      await refresh(d, true);
    }
  }

  async function confirm() {
    if (!selected.length || busy) return;
    setBusy(true);
    setError(null);
    try {
      let order = pending;
      if (!order) {
        let who = customer;
        if (who.kind === 'none') {
          const g = await api<{ id: string }>('POST', 'front-desk/guests', { displayName: name.trim(), phone: `+86${phone}` });
          who = { kind: 'guest', guestId: g.id, name: name.trim() };
          setCustomer(who);
        }
        const slotIds = selected.map((x) => x.slot.id);
        const sig = slotIds.join(',') + (who.kind === 'user' ? who.userId : who.kind === 'guest' ? who.guestId : '');
        if (!idem.current || idem.current.sig !== sig) idem.current = { key: crypto.randomUUID(), sig };
        const attempt = idem.current;
        if (!attempt.order) {
          const created = await api<{ orderId: string; payableFen: number }>(
            'POST',
            'front-desk/court-bookings',
            { locationId: venue.locationId, slotIds, ...(who.kind === 'user' ? { userId: who.userId } : { guestId: who.kind === 'guest' ? who.guestId : undefined }) },
            attempt.key,
          );
          attempt.order = { orderId: created.orderId, payableFen: created.payableFen };
        }
        order = attempt.order;
        setPending(order);
      }
      // over the desk limit: the order is open (and held) but a manager has to approve before money is recorded
      const over = venue.role === 'front_desk' && order.payableFen > FRONT_DESK_CAP_FEN;
      if (over && !UUID.test(approval)) return;
      const paySig = `${order.orderId}|${channel}|${over ? approval : ''}`;
      const payKey = payKeys.current.get(paySig) ?? crypto.randomUUID();
      payKeys.current.set(paySig, payKey);
      await api('POST', `front-desk/orders/${order.orderId}/offline-payment`, { channel, amountFen: order.payableFen }, payKey, over ? { 'x-manager-approval-id': approval } : undefined);
      payKeys.current.clear();
      setApproval('');
      const label = customer.kind === 'guest' ? customer.name : name || phone;
      setDone({
        total: order.payableFen,
        customer: label,
        summary: `${court} · ${selected[0]!.slot.displayLocal.start}–${selected[selected.length - 1]!.slot.displayLocal.end}`,
      });
      setPending(null);
      setPicked([]);
      idem.current = null;
      void settle(date);
    } catch (e) {
      const code = e instanceof ApiError ? e.code : '';
      setError(errorText(code || 'NETWORK', locale));
      const dead = code === 'ORDER_EXPIRED' || code === 'ORDER_NOT_PAYABLE';
      if (dead) {
        // this order can never be paid: forget it and its keys so the slots can be booked afresh
        idem.current = null;
        payKeys.current.clear();
        setApproval('');
      }
      if (dead || code === 'SLOT_UNAVAILABLE' || code === 'SLOT_NOT_CONTIGUOUS') {
        setPicked([]);
        setPending(null);
        void refresh(date, true);
      }
    } finally {
      setBusy(false);
    }
  }

  function resetCustomer() {
    phoneRef.current = '';
    setPhone('');
    setName('');
    setCustomer({ kind: 'none' });
    setLookupState('idle');
    setDone(null);
  }

  const nowIso = new Date().toISOString();
  const canConfirm =
    selected.length > 0 &&
    (!needsApproval || !pending || UUID.test(approval)) &&
    phoneOk &&
    (lookupState === 'found' || (lookupState === 'new' && name.trim().length > 0) || customer.kind === 'guest');

  function cellFor(r: { name: string; slots: Slot[] }, hour: string) {
    const s = r.slots.find((x) => x.displayLocal.start === hour);
    if (!s) return <div className="cell cell-block" aria-label="closed">—</div>;
    const past = s.endAt < nowIso;
    if (s.status === 'free') {
      const on = picked.includes(s.id);
      return (
        <button
          type="button"
          className={`cell cell-free num${s.priceFen === topTier ? ' peak' : ''}${s.priceFen === usualPrice ? ' usual' : ''}${on ? ' on' : ''}`}
          disabled={past || busy || grid?.date !== date}
          aria-pressed={on}
          aria-label={`${r.name} ${hour} ${yuan(s.priceFen)}`}
          onClick={() => toggle(s.id, r.name, s)}
        >
          {on ? '✓' : s.priceFen === usualPrice ? (en ? 'Free' : '空') : yuan(s.priceFen)}
        </button>
      );
    }
    if (s.status === 'held') return <div className="cell cell-held">{en ? 'Holding' : '占用中'}</div>;
    if (s.status === 'booked') {
      const row = rowBySlot.get(s.id);
      const cls = row?.source === 'front_desk' ? 'cell cell-front' : row ? 'cell cell-plat' : 'cell cell-booked';
      return (
        <div className={cls} title={row ? `${row.customerLabel}` : undefined}>
          <span>
            {row ? row.customerLabel : en ? 'Booked' : '已订'}
            <small>{row ? (row.source === 'front_desk' ? (en ? 'Desk' : '前台') : en ? 'App' : '平台') : ''}{row?.checkInStatus === 'checked_in' ? ' ✓' : ''}</small>
          </span>
        </div>
      );
    }
    return <div className="cell cell-block">{en ? 'Closed' : '停用'}</div>;
  }

  const freeCount = grid?.resources.reduce((n, r) => n + r.slots.filter((s) => s.status === 'free' && s.endAt >= nowIso).length, 0) ?? 0;

  return (
    <>
      <div className="days" role="group" aria-label={en ? 'Date' : '日期'}>
        {days.map((d) => (
          <button key={d.iso} type="button" className={`day${d.weekend ? ' weekend' : ''}`} aria-pressed={date === d.iso} disabled={busy} onClick={() => chooseDate(d.iso)}>
            <small>{d.label}</small>
            <b className="num">{d.day}</b>
          </button>
        ))}
      </div>

      <div className="workbench">
        <section className="board-wrap" aria-busy={loading}>
          <div className="legend">
            <span><i style={{ background: '#fff' }} />{en ? 'Free' : '空场'} <b className="num">{freeCount}</b></span>
            <span><i style={{ background: 'var(--court)', borderColor: 'var(--court)' }} />{en ? 'Selected' : '已选'}</span>
            <span><i style={{ background: 'var(--green-tint)' }} />{en ? 'Front desk' : '前台订'}</span>
            <span><i style={{ background: 'var(--plat-tint)' }} />{en ? 'App' : '平台订'}</span>
            <span><i style={{ background: 'repeating-linear-gradient(135deg,#f6e7ad 0 3px,#fbf2cc 3px 6px)' }} />{en ? 'Holding' : '占用中'}</span>
            {topTier > 0 ? <span className="hint"><b style={{ color: 'var(--peak)' }}>{en ? 'Amber' : '琥珀色'}</b> {en ? 'is peak price. Cells that read Free are at the usual rate.' : '为高峰价；标「空」的是常规价，点选后在右侧看价格。'}</span> : null}
          </div>
          {loadError ? (
            <div className="empty">
              <b>{en ? "Couldn't load the board" : '场地表加载失败'}</b>
              {loadError}
              <div><button type="button" className="btn" onClick={() => void refresh(date)}>{en ? 'Try again' : '重新加载'}</button></div>
            </div>
          ) : !grid || grid.resources.length === 0 ? (
            <div className="empty">
              <b>{en ? 'No courts open on this day' : '这一天没有开放的场地'}</b>
              {en ? 'Add courts or opening hours first.' : '请先在排期里添加场地和营业时间。'}
            </div>
          ) : (
            <div className="board-scroll">
              <table className="board">
                <thead>
                  <tr>
                    <th className="hour" />
                    {grid.resources.map((r) => (
                      <th key={r.id}>{r.name}</th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {hours.map((h) => (
                    <tr key={h}>
                      <th className="hour num">{h}</th>
                      {grid.resources.map((r) => (
                        <td key={r.id}>{cellFor(r, h)}</td>
                      ))}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </section>

        <aside className="ticket" aria-live="polite">
          {done ? (
            <div className="done">
              <div className="tick" aria-hidden>✓</div>
              <h2>{en ? 'Booked and paid' : '已订场并收款'}</h2>
              <p>
                {done.customer} · {done.summary}
                <br />
                <b className="num">{yuan(done.total)}</b>
              </p>
              <button type="button" className="btn btn-primary btn-lg" onClick={resetCustomer}>
                {en ? 'Book another' : '继续订场'}
              </button>
            </div>
          ) : selected.length === 0 ? (
            <>
              <div className="ticket-head">
                <h2>{en ? 'Walk-in booking' : '到店订场'}</h2>
                <p>{venue.locationName}</p>
              </div>
              <div className="ticket-empty">
                <b>{en ? 'Pick a free slot' : '先在左侧点选空场'}</b>
                {en ? 'Tap several hours in a row on the same court.' : '同一片场地可连续点选多个小时。'}
              </div>
              {error ? <p className="notice notice-err" role="alert">{error}</p> : null}
            </>
          ) : (
            <>
              <div className="ticket-head">
                <h2>{court}</h2>
                <p>{date}</p>
              </div>
              <div className="ticket-body">
                <ul className="lines">
                  {selected.map((x) => (
                    <li key={x.slot.id}>
                      <span className="num">{x.slot.displayLocal.start}–{x.slot.displayLocal.end}</span>
                      <span className="num">{yuan(x.slot.priceFen)}</span>
                    </li>
                  ))}
                </ul>
                <div className="total">
                  <span>{en ? 'Total' : '合计'}</span>
                  <b className="num">{yuan(total)}</b>
                </div>

                <div className="step">{en ? 'Customer' : '客户'}</div>
                <label className="field">
                  <span>{en ? 'Mobile number' : '手机号'}</span>
                  <input
                    inputMode="numeric"
                    maxLength={11}
                    value={phone}
                    placeholder="13800138000"
                    onChange={(e) => {
                      phoneRef.current = e.target.value.replace(/\D/g, '');
                      setPhone(phoneRef.current);
                      setLookupState('idle');
                      setCustomer({ kind: 'none' });
                    }}
                    onBlur={() => phoneOk && lookupState === 'idle' && void lookup()}
                    disabled={Boolean(pending)}
                  />
                </label>
                {lookupState === 'busy' ? <p className="notice notice-info">{en ? 'Checking…' : '正在查询…'}</p> : null}
                {lookupState === 'found' ? <p className="notice notice-ok">{en ? 'Existing member. The booking goes to their account.' : '已是平台会员，订单会记在 TA 的账户下。'}</p> : null}
                {lookupState === 'new' ? (
                  <label className="field">
                    <span>{en ? 'Name (no account yet)' : '称呼（还没有账户，将建立到店客户）'}</span>
                    <input value={name} maxLength={20} onChange={(e) => setName(e.target.value)} placeholder="王先生" />
                  </label>
                ) : null}
                {phoneOk && lookupState === 'idle' ? (
                  <button type="button" className="btn" style={{ width: '100%', marginBottom: 12 }} onClick={() => void lookup()}>
                    {en ? 'Find customer' : '查找客户'}
                  </button>
                ) : null}

                <div className="step">{en ? 'Payment received' : '收款方式'}</div>
                <div className="seg" role="group">
                  {(
                    [
                      ['cash', en ? 'Cash' : '现金'],
                      ['venue_pos', en ? 'POS' : '场馆 POS'],
                      ['external_wechat', en ? 'WeChat' : '微信转账'],
                    ] as Array<[Channel, string]>
                  ).map(([v, label]) => (
                    <button key={v} type="button" aria-pressed={channel === v} onClick={() => setChannel(v)}>
                      {label}
                    </button>
                  ))}
                </div>

                {needsApproval && pending ? <ApprovalField locale={locale} orderId={pending.orderId} value={approval} onChange={setApproval} /> : null}
                {needsApproval && !pending ? <p className="notice notice-warn">{errorText('APPROVAL_REQUIRED', locale)}</p> : null}
                {error ? <p className="notice notice-err" role="alert">{error}</p> : null}
                {pending && !error ? <p className="notice notice-info">{en ? 'Order is open. Record the payment to finish.' : '订单已建立，请完成收款。'}</p> : null}

                <button type="button" className="btn btn-primary btn-lg" style={{ marginTop: 14 }} disabled={!canConfirm || busy} onClick={() => void confirm()}>
                  {busy ? (en ? 'Working…' : '处理中…') : pending ? `${en ? 'Retry payment' : '重试收款'} ${yuan(pending.payableFen)}` : `${en ? 'Confirm and collect' : '确认并收款'} ${yuan(total)}`}
                </button>
                <p style={{ margin: '10px 0 0', fontSize: 12, color: 'var(--ink-mute)' }}>
                  {en ? 'Desk bookings cancelled by staff are refunded in full; hand back money taken here.' : '前台订场由工作人员取消时全额退款，线下收的款需当面退还。'}
                </p>
              </div>
            </>
          )}
        </aside>
      </div>
    </>
  );
}
