'use client';

import { useState } from 'react';
import { ConfirmDialog } from '@/components/confirm-dialog';
import { ErrorNotice } from '@/components/error-notice';
import { LoadState } from '@/components/load-state';
import type { Locale } from '@/lib/i18n';
import { pick, shortId } from '@/lib/labels';
import { formatFen, parseYuanToFen } from '@/lib/money';
import { formatInstant } from '@/lib/shanghai';
import { useAction } from '@/lib/use-action';
import { useLoad } from '@/lib/use-load';
import { stringingApi, type Job, type Status, type Step } from '../lib/api';

export const STAGES: Record<Status, [string, string, string]> = {
  awaiting_payment: ['待付款', 'Awaiting payment', 'chip-mute'],
  paid: ['待送拍', 'Awaiting drop-off', 'chip-warn'],
  received: ['已收拍', 'Received', 'chip-plat'],
  stringing: ['穿线中', 'Stringing', 'chip-plat'],
  ready: ['待取拍', 'Ready', 'chip-ok'],
  collected: ['已取走', 'Collected', 'chip-mute'],
  abandoned: ['超期未取', 'Abandoned', 'chip-danger'],
  cancelling: ['退款中', 'Refunding', 'chip-warn'],
  cancelled: ['已取消', 'Cancelled', 'chip-mute'],
};

const NEXT: Partial<Record<Status, [Step, string, string]>> = {
  paid: ['receive', '收拍', 'Receive racket'],
  received: ['start', '开始穿线', 'Start'],
  stringing: ['ready', '穿好了', 'Mark ready'],
  ready: ['collect', '核对取拍码', 'Hand over'],
};

type Ask = { kind: 'collect' | 'cancel' | 'complaints' | 'abandon'; job: Job };

export function Queue({ locale, role, locationId, api = stringingApi }: { locale: Locale; role: string; locationId: string; api?: typeof stringingApi }) {
  const L = pick(locale);
  const manager = role === 'owner' || role === 'manager';
  const [filter, setFilter] = useState('');
  const [ask, setAsk] = useState<Ask | null>(null);
  const [code, setCode] = useState('');
  const [reason, setReason] = useState('');
  const [waive, setWaive] = useState(false);
  const [resolution, setResolution] = useState<'redo' | 'refund' | 'rejected'>('redo');
  const [amount, setAmount] = useState('');
  const [more, setMore] = useState<{ filter: string; items: Job[]; cursor: string | null } | null>(null);
  const act = useAction();
  const list = useLoad(`${locationId}|${filter}`, () => api.queue(locationId, filter));
  const extra = more?.filter === filter ? more : null;
  const jobs = [...(list.data?.items ?? []), ...(extra?.items ?? [])];
  const cursor = extra ? extra.cursor : (list.data?.nextCursor ?? null);

  const reload = () => { setMore(null); list.reload(); };
  const open = (kind: Ask['kind'], job: Job) => { act.clear(); setCode(''); setReason(''); setWaive(false); setAmount(''); setResolution('redo'); setAsk({ kind, job }); };

  async function run(job: Job, step: Step, body: object) {
    const res = await act.run(`${job.id}|${step}|${JSON.stringify(body)}`, (key) => api.step(job.id, step, body, key));
    if (res) {
      setAsk(null);
      reload();
    } else if (!ask) reload();
  }

  const fen = parseYuanToFen(amount);
  const valid =
    ask?.kind === 'collect' ? code.trim().length === 6
    : ask?.kind === 'cancel' ? reason.trim() !== ''
    : ask?.kind === 'complaints' ? reason.trim() !== '' && (resolution !== 'refund' || (fen !== null && fen > 0))
    : true;

  function confirm() {
    if (!ask) return;
    const body =
      ask.kind === 'collect' ? { pickupCode: code.trim().toUpperCase() }
      : ask.kind === 'cancel' ? { reason: reason.trim(), waive }
      : ask.kind === 'complaints' ? { resolution, reason: reason.trim(), ...(resolution === 'refund' ? { refundFen: fen! } : {}) }
      : {};
    void run(ask.job, ask.kind, body);
  }

  const TITLES = { collect: L('取拍核对', 'Hand over'), cancel: L('取消这笔穿线订单？', 'Cancel this order?'), complaints: L('处理售后', 'Handle a complaint'), abandon: L('记为超期未取？', 'Mark abandoned?') };

  return (
    <>
      <div className="seg" role="group" aria-label={L('筛选', 'Filter')}>
        {([['', L('进行中', 'In hand')], ['paid', L('待送拍', 'Drop-off')], ['ready', L('待取拍', 'Ready')], ['drop_off', L('逾期未送', 'Late drop-off')], ['collection', L('逾期未取', 'Late pickup')], ['collected', L('已取走', 'Collected')], ['cancelled', L('已取消', 'Cancelled')]] as const).map(([v, label]) => (
          <button key={v} type="button" aria-pressed={filter === v} onClick={() => { setFilter(v); setMore(null); }}>{label}</button>
        ))}
      </div>
      <LoadState locale={locale} loading={list.loading} error={list.error} onRetry={reload} has={list.data !== null} />
      {act.error && !ask ? <ErrorNotice error={act.error} locale={locale} /> : null}
      {list.data && jobs.length === 0 ? <div className="sheet"><div className="empty"><b>{L('这里没有订单', 'Nothing here')}</b>{L('客户在用户端下单付款后会出现。', 'Orders appear once customers pay in the player app.')}</div></div> : null}
      {jobs.length > 0 ? (
        <div className="sheet table-scroll">
          <table className="stack">
            <thead><tr><th>{L('订单', 'Order')}</th><th>{L('球线 / 磅数', 'String / tension')}</th><th>{L('金额', 'Amount')}</th><th>{L('进度', 'Stage')}</th><th>{L('操作', 'Actions')}</th></tr></thead>
            <tbody>
              {jobs.map((j) => {
                const next = NEXT[j.status];
                const [zh, en, chip] = STAGES[j.status];
                return (
                  <tr key={j.id}>
                    <th scope="row" data-label={L('订单', 'Order')}>{j.racketDescription}<small className="help">#{shortId(j.id)} · {formatInstant(j.createdAt, locale)}{j.note ? ` · ${j.note}` : ''}</small></th>
                    <td data-label={L('球线 / 磅数', 'String / tension')}>{j.stringName} · <span className="num">{j.tensionLbs} lbs</span></td>
                    <td data-label={L('金额', 'Amount')} className="num">{formatFen(j.totalFen)}{j.refundedFen ? <small className="help">{L('已退 ', 'refunded ')}{formatFen(j.refundedFen)}</small> : null}{j.refundPendingFen ? <small className="help">{L('退款中 ', 'pending ')}{formatFen(j.refundPendingFen)}</small> : null}</td>
                    <td data-label={L('进度', 'Stage')}>
                      <span className={`chip ${chip}`}>{L(zh, en)}</span>
                      {j.dropOffOverdue || j.collectionOverdue ? <span className="chip chip-danger tag">{L('逾期', 'Overdue')}</span> : null}
                      {j.redoCount ? <span className="chip chip-warn tag">{L('返工', 'Redo')}</span> : null}
                      {j.dueAt && (j.status === 'received' || j.status === 'stringing') ? <small className="help">{L('应完成 ', 'due ')}{formatInstant(j.dueAt, locale)}</small> : null}
                    </td>
                    <td data-label={L('操作', 'Actions')}>
                      <div className="actions">
                        {next ? <button type="button" className="btn btn-sm btn-primary" disabled={act.busy} onClick={() => (next[0] === 'collect' ? open('collect', j) : void run(j, next[0], {}))}>{L(next[1], next[2])}</button> : null}
                        {j.status === 'abandoned' ? <button type="button" className="btn btn-sm btn-primary" onClick={() => open('collect', j)}>{L('核对取拍码', 'Hand over')}</button> : null}
                        {j.status === 'ready' && j.collectionOverdue && manager ? <button type="button" className="btn btn-sm" onClick={() => open('abandon', j)}>{L('记超期', 'Abandon')}</button> : null}
                        {['paid', 'received', 'stringing', 'ready', 'cancelling', 'awaiting_payment'].includes(j.status) ? <button type="button" className="btn btn-sm" onClick={() => open('cancel', j)}>{j.status === 'cancelling' ? L('重试退款', 'Retry refund') : L('取消', 'Cancel')}</button> : null}
                        {manager && ['ready', 'collected', 'abandoned'].includes(j.status) ? <button type="button" className="btn btn-sm" onClick={() => open('complaints', j)}>{L('售后', 'Complaint')}</button> : null}
                      </div>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      ) : null}
      {cursor ? <button type="button" className="btn" onClick={() => void api.queue(locationId, filter, cursor).then((r) => setMore({ filter, items: [...(extra?.items ?? []), ...r.items], cursor: r.nextCursor }), () => reload())}>{L('加载更多', 'Load more')}</button> : null}
      <ConfirmDialog locale={locale} open={ask !== null} danger={ask?.kind === 'cancel' || ask?.kind === 'abandon'} title={ask ? TITLES[ask.kind] : ''} confirmLabel={L('确认', 'Confirm')} busy={act.busy} disabled={!valid} error={act.error} onConfirm={confirm} onClose={() => setAsk(null)}>
        {ask ? <p>{ask.job.racketDescription} · {ask.job.stringName} · #{shortId(ask.job.id)}</p> : null}
        {ask?.kind === 'collect' ? <label className="field"><span>{L('客户出示的 6 位取拍码', "Customer's 6-character pickup code")}</span><input autoComplete="off" className="num" value={code} maxLength={6} onChange={(e) => setCode(e.target.value.trim())} /></label> : null}
        {ask?.kind === 'abandon' ? <p className="notice notice-warn">{L('不退款；取拍码仍然有效。', 'No refund. The pickup code keeps working.')}</p> : null}
        {ask?.kind === 'cancel' ? (
          <>
            <p className="notice notice-warn">{ask.job.workStarted ? L('已开始穿线：默认不退款。', 'Work has started: no refund by default.') : L('全额退款，原路返回。', 'Refunded in full to where it was paid from.')}</p>
            {ask.job.workStarted && manager ? <label className="check"><input type="checkbox" checked={waive} onChange={(e) => setWaive(e.target.checked)} /> {L('仍然退还剩余全款', 'Refund the rest in full anyway')}</label> : null}
            <label className="field"><span>{L('原因（会留存记录）', 'Reason (kept on record)')}</span><input value={reason} maxLength={200} onChange={(e) => setReason(e.target.value)} /></label>
          </>
        ) : null}
        {ask?.kind === 'complaints' ? (
          <>
            <label className="field"><span>{L('处理方式', 'Resolution')}</span>
              <select value={resolution} onChange={(e) => setResolution(e.target.value as typeof resolution)}>
                <option value="redo">{L('返工重穿（不退款）', 'Redo (no refund)')}</option>
                <option value="refund">{L('退款', 'Refund')}</option>
                <option value="rejected">{L('不予处理', 'Reject')}</option>
              </select>
            </label>
            {resolution === 'refund' ? <label className="field"><span>{L(`退款金额（元，最多 ${formatFen(ask.job.totalFen - ask.job.refundedFen)}）`, `Refund (CNY, up to ${formatFen(ask.job.totalFen - ask.job.refundedFen)})`)}</span><input inputMode="decimal" value={amount} onChange={(e) => setAmount(e.target.value)} /></label> : null}
            <label className="field"><span>{L('原因（会留存记录）', 'Reason (kept on record)')}</span><input value={reason} maxLength={500} onChange={(e) => setReason(e.target.value)} /></label>
          </>
        ) : null}
      </ConfirmDialog>
    </>
  );
}
