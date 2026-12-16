'use client';

import { useState } from 'react';
import { ConfirmDialog } from '@/components/confirm-dialog';
import { ErrorNotice } from '@/components/error-notice';
import { LoadState } from '@/components/load-state';
import { ApiError, bff } from '@/lib/bff-client';
import type { Locale } from '@/lib/i18n';
import { pick } from '@/lib/labels';
import { formatFen, parseYuanToFen } from '@/lib/money';
import { formatInstant } from '@/lib/shanghai';
import { useAction } from '@/lib/use-action';
import { useLoad } from '@/lib/use-load';
import type { PackageProduct } from '@/modules/packages/lib/api';
import { frontDeskApi, type Channel } from '../lib/api';
import { ApprovalField, UUID } from './approval';

type Entry = { id: string; type: string; amountFen: number; balanceAfterFen: number; reason: string | null; createdAt: string };
type Account = { userId: string; balanceFen: number; entries: Entry[] };
type Member = { memberId: string; name: string; who: string; status: string };

export const customerApi = {
  lookup: frontDeskApi.lookup,
  account: (userId: string) => bff<Account>('GET', `member-card/accounts/${userId}`),
  topUp: (userId: string, body: { amountFen: number; note?: string }, key: string) => bff<unknown>('POST', `member-card/accounts/${userId}/top-ups`, { body, idempotencyKey: key }),
  adjust: (userId: string, body: { amountFen: number; reason: string }, key: string) => bff<unknown>('POST', `member-card/accounts/${userId}/adjustments`, { body, idempotencyKey: key }),
  members: (userId: string) => bff<{ members: Member[] }>('GET', `front-desk/customers/${userId}/members`),
  products: (tenantId: string) => bff<{ products: PackageProduct[] }>('GET', `packages/tenants/${tenantId}/products`),
  sell: (body: { memberId: string; productId: string }, key: string) => bff<{ orderId: string; payableFen: number }>('POST', 'front-desk/package-sales', { body, idempotencyKey: key }),
  pay: frontDeskApi.recordPayment,
};

const TYPES: Record<string, [string, string]> = {
  topup: ['充值', 'Top-up'],
  adjustment: ['调整', 'Adjustment'],
  charge: ['消费', 'Charge'],
  refund: ['退回', 'Refund'],
  settlement: ['改期差价', 'Reschedule difference'],
};

/** "+8613..." from what staff type; null until it is an 11-digit mainland mobile. */
export const e164 = (input: string) => (/^1\d{10}$/.test(input.trim()) ? `+86${input.trim()}` : null);

/** Signed yuan ("-20" takes money off) to fen. */
export function parseSignedYuan(input: string): number | null {
  const s = input.trim();
  const fen = parseYuanToFen(s.replace(/^-/, ''));
  return fen === null || fen === 0 ? null : s.startsWith('-') ? -fen : fen;
}

/** Find a customer by phone once, then work on their card and sell them a package. */
export function CustomerDesk({ locale, role, tenantId, cardOn, salesOn, api = customerApi }: { locale: Locale; role: string; tenantId: string; cardOn: boolean; salesOn: boolean; api?: typeof customerApi }) {
  const L = pick(locale);
  const [phone, setPhone] = useState('');
  const [userId, setUserId] = useState<string | null>(null);
  const find = useAction();
  const number = e164(phone);
  if (!['owner', 'manager', 'front_desk'].includes(role) || (!cardOn && !salesOn)) return null;

  async function lookup() {
    if (!number) return;
    setUserId(null);
    const res = await find.run(number, () => api.lookup(number));
    if (res) setUserId(res.value.userId);
  }

  return (
    <section className="panel" id="customer">
      <h2>{cardOn && salesOn ? L('会员卡与课包', 'Member card and packages') : cardOn ? L('会员卡', 'Member card') : L('前台售课包', 'Sell a package')}</h2>
      <p className="sub">{L('按手机号查找已注册的客户。', 'Find a registered customer by phone number.')}</p>
      <form onSubmit={(e) => { e.preventDefault(); void lookup(); }}>
        <div className="field-row">
          <label className="field"><span>{L('客户手机号', 'Customer mobile')}</span><input inputMode="numeric" maxLength={11} value={phone} onChange={(e) => { setPhone(e.target.value.replace(/\D/g, '')); setUserId(null); find.clear(); }} /></label>
        </div>
        <button type="submit" className="btn" disabled={!number || find.busy}>{L('查找', 'Find')}</button>
      </form>
      {find.error ? (
        find.error instanceof ApiError && find.error.code === 'CUSTOMER_NOT_FOUND'
          ? <p className="notice notice-warn" role="alert">{L('这个手机号还没有账户。请客户先在用户端用手机号登录一次。', 'No account for this number. Ask the customer to sign in to the player site once.')}</p>
          : <ErrorNotice error={find.error} locale={locale} />
      ) : null}
      {userId && cardOn ? <Card key={`c${userId}`} locale={locale} role={role} userId={userId} api={api} /> : null}
      {userId && salesOn ? <Sale key={`s${userId}`} locale={locale} tenantId={tenantId} userId={userId} api={api} /> : null}
    </section>
  );
}

function Card({ locale, role, userId, api }: { locale: Locale; role: string; userId: string; api: typeof customerApi }) {
  const L = pick(locale);
  const account = useLoad(userId, () => api.account(userId));
  const [ask, setAsk] = useState<'topup' | 'adjust' | null>(null);
  const [amount, setAmount] = useState('');
  const [note, setNote] = useState('');
  const [done, setDone] = useState('');
  const act = useAction();
  const fen = ask === 'adjust' ? parseSignedYuan(amount) : parseYuanToFen(amount);
  const valid = fen !== null && fen !== 0 && (ask === 'topup' || note.trim() !== '');

  async function submit() {
    if (!valid) return;
    const res = await act.run(`${ask}|${userId}|${fen}|${note.trim()}`, (key) =>
      ask === 'topup' ? api.topUp(userId, { amountFen: fen!, ...(note.trim() ? { note: note.trim() } : {}) }, key) : api.adjust(userId, { amountFen: fen!, reason: note.trim() }, key),
    );
    if (res) {
      setDone(`${ask === 'topup' ? L('已充值', 'Topped up') : L('已调整', 'Adjusted')} ${formatFen(fen!)}`);
      setAsk(null);
      setAmount('');
      setNote('');
      account.reload();
    }
  }
  const open = (kind: 'topup' | 'adjust') => { act.clear(); setDone(''); setAsk(kind); };

  return (
    <div style={{ marginTop: 14 }}>
      <LoadState locale={locale} loading={account.loading} error={account.error} onRetry={account.reload} has={account.data !== null} />
      {account.data ? (
        <>
          <div className="actions spread">
            <p>{L('会员卡余额', 'Card balance')} <b className="num">{formatFen(account.data.balanceFen)}</b></p>
            <span className="actions">
              <button type="button" className="btn btn-primary btn-sm" onClick={() => open('topup')}>{L('充值', 'Top up')}</button>
              {role !== 'front_desk' ? <button type="button" className="btn btn-sm" onClick={() => open('adjust')}>{L('调整余额', 'Adjust')}</button> : null}
            </span>
          </div>
          <div aria-live="polite">{done ? <p className="notice notice-ok">{done}</p> : null}</div>
          {account.data.entries.length > 0 ? (
            <ul className="lines">
              {account.data.entries.slice(0, 10).map((e) => (
                <li key={e.id} className="actions spread">
                  <span>{TYPES[e.type] ? L(...TYPES[e.type]!) : e.type}{e.reason ? ` · ${e.reason}` : ''} <small className="help">{formatInstant(e.createdAt, locale)}</small></span>
                  <span className="num">{e.amountFen > 0 ? '+' : ''}{formatFen(e.amountFen)} <small>{L('余 ', 'bal ')}{formatFen(e.balanceAfterFen)}</small></span>
                </li>
              ))}
            </ul>
          ) : <p className="help-text">{L('还没有流水。', 'No entries yet.')}</p>}
        </>
      ) : null}
      <ConfirmDialog locale={locale} open={ask !== null} title={ask === 'adjust' ? L('调整余额', 'Adjust the balance') : L('会员卡充值', 'Top up the card')} confirmLabel={ask === 'adjust' ? L('确认调整', 'Adjust') : L('确认已收款并充值', 'Money received, top up')} busy={act.busy} disabled={!valid} error={act.error} onConfirm={() => void submit()} onClose={() => setAsk(null)}>
        <p className="notice notice-warn">{ask === 'adjust' ? L('调整会写入流水且不能删除。负数表示扣减。', 'Adjustments are permanent ledger entries. A negative amount takes money off.') : L('请先在前台收到款项。充值记录不能删除，记错只能由经理调整。', 'Take the money first. A top-up cannot be deleted; a manager corrects mistakes with an adjustment.')}</p>
        <label className="field"><span>{L('金额（元）', 'Amount (CNY)')}</span><input inputMode="decimal" value={amount} onChange={(e) => setAmount(e.target.value)} /></label>
        <label className="field"><span>{ask === 'adjust' ? L('原因（必填）', 'Reason (required)') : L('备注（选填）', 'Note (optional)')}</span><input value={note} maxLength={200} onChange={(e) => setNote(e.target.value)} /></label>
        {fen ? <p>{L('本次金额', 'Amount')}: <b className="num">{formatFen(fen)}</b></p> : null}
      </ConfirmDialog>
    </div>
  );
}

function Sale({ locale, tenantId, userId, api }: { locale: Locale; tenantId: string; userId: string; api: typeof customerApi }) {
  const L = pick(locale);
  const members = useLoad(`m${userId}`, () => api.members(userId));
  const products = useLoad(`p${tenantId}`, () => api.products(tenantId));
  const [member, setMember] = useState('');
  const [product, setProduct] = useState('');
  const [channel, setChannel] = useState<Channel>('cash');
  const [order, setOrder] = useState<{ orderId: string; payableFen: number } | null>(null);
  const [approval, setApproval] = useState('');
  const [paid, setPaid] = useState(false);
  const open = useAction();
  const pay = useAction();
  const onSale = products.data?.products.filter((p) => p.status === 'active') ?? [];
  const needsApproval = pay.error instanceof ApiError && pay.error.code === 'APPROVAL_REQUIRED';
  const approvalId = UUID.test(approval) ? approval : undefined;

  async function createOrder() {
    setPaid(false);
    const res = await open.run(`${member}|${product}`, (key) => api.sell({ memberId: member, productId: product }, key));
    if (res) setOrder(res.value);
  }
  async function takeMoney() {
    if (!order) return;
    const res = await pay.run(`${order.orderId}|${channel}|${approvalId ?? ''}`, (key) => api.pay(order.orderId, { channel, amountFen: order.payableFen }, key, approvalId));
    if (res) {
      setOrder(null);
      setPaid(true);
    }
  }

  return (
    <div style={{ marginTop: 14 }}>
      <h3>{L('售课包', 'Sell a package')}</h3>
      <LoadState locale={locale} loading={members.loading} error={members.error} onRetry={members.reload} has={members.data !== null} />
      <LoadState locale={locale} loading={products.loading} error={products.error} onRetry={products.reload} has={products.data !== null} />
      {members.data && products.data ? (
        onSale.length === 0 ? <p className="help-text">{L('还没有在售课包，请先在“课包”页面添加。', 'No packages on sale; add one under Packages.')}</p> : (
          <>
            <div className="field-row">
              <label className="field"><span>{L('给哪位成员', 'For which member')}</span>
                <select value={member} disabled={order !== null} onChange={(e) => setMember(e.target.value)}>
                  <option value="">{L('请选择', 'Choose')}</option>
                  {members.data.members.map((m) => <option key={m.memberId} value={m.memberId} disabled={m.status !== 'active'}>{m.name}{m.status !== 'active' ? L('（待监护人同意）', ' (awaiting consent)') : ''}</option>)}
                </select>
              </label>
              <label className="field"><span>{L('课包', 'Package')}</span>
                <select value={product} disabled={order !== null} onChange={(e) => setProduct(e.target.value)}>
                  <option value="">{L('请选择', 'Choose')}</option>
                  {onSale.map((p) => <option key={p.id} value={p.id}>{p.name} · {p.sessionCount} {L('课时', 'sessions')} · {formatFen(p.priceFen)}</option>)}
                </select>
              </label>
            </div>
            {!order ? (
              <button type="button" className="btn btn-primary" disabled={!member || !product || open.busy} onClick={() => void createOrder()}>{L('开单', 'Open the order')}</button>
            ) : (
              <>
                <p>{L('订单应收', 'To collect')} <b className="num">{formatFen(order.payableFen)}</b></p>
                <div className="seg" role="group" aria-label={L('收款方式', 'Payment received by')}>
                  {([['cash', L('现金', 'Cash')], ['venue_pos', L('场馆 POS', 'POS')], ['external_wechat', L('微信转账', 'WeChat')]] as Array<[Channel, string]>).map(([v, label]) => (
                    <button key={v} type="button" aria-pressed={channel === v} onClick={() => setChannel(v)}>{label}</button>
                  ))}
                </div>
                {needsApproval ? <ApprovalField locale={locale} orderId={order.orderId} value={approval} onChange={setApproval} /> : null}
                <button type="button" className="btn btn-primary" disabled={pay.busy} onClick={() => void takeMoney()}>{L('确认已收款', 'Record the payment')}</button>
              </>
            )}
          </>
        )
      ) : null}
      <div aria-live="polite">{paid ? <p className="notice notice-ok">{L('已收款，课时已发到成员名下。', 'Payment recorded; the sessions are credited.')}</p> : null}</div>
      {open.error ? <ErrorNotice error={open.error} locale={locale} /> : null}
      {pay.error && !needsApproval ? <ErrorNotice error={pay.error} locale={locale} /> : null}
    </div>
  );
}
