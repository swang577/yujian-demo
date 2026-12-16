'use client';

import { useState } from 'react';
import { ConfirmDialog } from '@/components/confirm-dialog';
import { ErrorNotice } from '@/components/error-notice';
import { LoadState } from '@/components/load-state';
import { bff } from '@/lib/bff-client';
import type { Locale } from '@/lib/i18n';
import { pick, shortId } from '@/lib/labels';
import { formatInstant } from '@/lib/shanghai';
import { useAction } from '@/lib/use-action';
import { useLoad } from '@/lib/use-load';

export type BookingRules = { advanceDays: number; cancelCutoffHours: number; maxBookingsPerDay: number | null; noShowThreshold: number | null; suspensionDays: number };
export type NoShow = { id: string; userId: string; customerName?: string | null; phoneMasked?: string | null; refType: string; bookingId: string; endedAt: string; waivedAt: string | null; suspendedUntil: string | null };

export const rulesApi = {
  get: (locationId: string) => bff<BookingRules>('GET', `scheduling/locations/${locationId}/booking-rules`),
  save: (locationId: string, body: BookingRules, key: string) => bff<BookingRules>('PUT', `scheduling/locations/${locationId}/booking-rules`, { body, idempotencyKey: key }),
  noShows: () => bff<{ noShows: NoShow[] }>('GET', 'scheduling/no-shows'),
  waive: (id: string, reason: string, key: string) => bff<unknown>('POST', `scheduling/no-shows/${id}/waive`, { body: { reason }, idempotencyKey: key }),
};

const FIELDS: Array<{ key: keyof BookingRules; zh: string; en: string; min: number; max: number; blank?: [string, string] }> = [
  { key: 'advanceDays', zh: '最多提前预约（天）', en: 'Book ahead (days)', min: 1, max: 14 },
  { key: 'cancelCutoffHours', zh: '免费取消截止（开场前小时）', en: 'Free cancel until (hours before)', min: 0, max: 168 },
  { key: 'maxBookingsPerDay', zh: '每人每天上限（空为不限）', en: 'Per person per day (blank: no limit)', min: 1, max: 20, blank: ['不限', 'none'] },
  { key: 'noShowThreshold', zh: '爽约几次后暂停（空为关闭）', en: 'No-shows before suspension (blank: off)', min: 1, max: 10, blank: ['关闭', 'off'] },
  { key: 'suspensionDays', zh: '暂停天数', en: 'Suspension (days)', min: 1, max: 90 },
];

/** The rules as typed; null when a field is out of range. */
export function parseRules(draft: Record<keyof BookingRules, string>): BookingRules | null {
  const out: Record<string, number | null> = {};
  for (const f of FIELDS) {
    const raw = draft[f.key].trim();
    if (!raw && f.blank) out[f.key] = null;
    else {
      const n = Number(raw);
      if (!/^\d+$/.test(raw) || n < f.min || n > f.max) return null;
      out[f.key] = n;
    }
  }
  return out as BookingRules;
}

export function RulesView({ locale, role, locationId, api = rulesApi }: { locale: Locale; role: string; locationId: string; api?: typeof rulesApi }) {
  const L = pick(locale);
  const canEdit = role === 'owner' || role === 'manager';
  const rules = useLoad(locationId, () => api.get(locationId));
  const noShows = useLoad('no-shows', () => api.noShows());
  const [target, setTarget] = useState<NoShow | null>(null);
  const [reason, setReason] = useState('');
  const act = useAction();

  async function waive() {
    if (!target) return;
    if (await act.run(`${target.id}|${reason.trim()}`, (key) => api.waive(target.id, reason.trim(), key))) {
      setTarget(null);
      setReason('');
      noShows.reload();
    }
  }

  return (
    <>
      <section className="panel" aria-labelledby="ru-h">
        <h2 id="ru-h">{L('预约规则', 'Booking rules')}</h2>
        <p className="sub">{L('只对客户自助预约生效；改动不影响已经下的预约。前台订场不受限。', 'Applies to self-service bookings only; existing bookings keep their terms. The desk is exempt.')}</p>
        <LoadState locale={locale} loading={rules.loading} error={rules.error} onRetry={rules.reload} has={rules.data !== null} />
        {rules.data ? <RulesForm key={locationId} locale={locale} canEdit={canEdit} initial={rules.data} save={(body, key) => api.save(locationId, body, key)} /> : null}
      </section>
      <section className="panel" aria-labelledby="ns-h">
        <h2 id="ns-h">{L('爽约记录', 'No-shows')}</h2>
        <p className="sub">{L('结束 15 分钟后仍未签到记为爽约。撤销后该次不再计数。', 'Recorded when nobody checked in by 15 minutes after the end. Waiving removes the strike.')}</p>
        <LoadState locale={locale} loading={noShows.loading} error={noShows.error} onRetry={noShows.reload} has={noShows.data !== null} />
        {noShows.data && noShows.data.noShows.length === 0 ? <div className="empty"><b>{L('没有爽约记录', 'No no-shows')}</b></div> : null}
        {noShows.data && noShows.data.noShows.length > 0 ? (
          <div className="sheet table-scroll">
            <table className="stack">
              <thead><tr><th>{L('结束时间', 'Ended')}</th><th>{L('客户', 'Customer')}</th><th>{L('类型', 'Type')}</th><th>{L('状态', 'Status')}</th><th>{L('操作', 'Action')}</th></tr></thead>
              <tbody>
                {noShows.data.noShows.map((n) => (
                  <tr key={n.id}>
                    <td className="num" data-label={L('结束时间', 'Ended')}>{formatInstant(n.endedAt, locale)}</td>
                    <td data-label={L('客户', 'Customer')}>
                      {n.customerName || n.phoneMasked ? [n.customerName, n.phoneMasked].filter(Boolean).join(' · ') : `${L('账户尾号', 'Account')} ${shortId(n.userId)}`}
                    </td>
                    <td data-label={L('类型', 'Type')}>{n.refType === 'lesson_booking' ? L('私教', 'Lesson') : L('订场', 'Court')}</td>
                    <td data-label={L('状态', 'Status')}>
                      {n.waivedAt ? <span className="chip chip-mute">{L('已撤销', 'Waived')}</span> : n.suspendedUntil ? <span className="chip chip-danger">{L('暂停至 ', 'Suspended to ')}{formatInstant(n.suspendedUntil, locale)}</span> : <span className="chip chip-warn">{L('计一次', 'Counted')}</span>}
                    </td>
                    <td data-label={L('操作', 'Action')}>{n.waivedAt ? '—' : <button type="button" className="btn btn-sm" onClick={() => { act.clear(); setTarget(n); }}>{L('撤销', 'Waive')}</button>}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : null}
      </section>
      <ConfirmDialog locale={locale} open={target !== null} title={L('撤销这次爽约？', 'Waive this no-show?')} confirmLabel={L('确认撤销', 'Waive')} busy={act.busy} disabled={!reason.trim()} error={act.error} onConfirm={() => void waive()} onClose={() => setTarget(null)}>
        <p>{L('撤销后不再计数，相应的暂停会解除。已扣的款项需在前台按预订单独免除。', 'The strike is removed and its suspension lifted. Forfeited money is waived per booking at the front desk.')}</p>
        <label className="field"><span>{L('原因（会留存记录）', 'Reason (kept on record)')}</span><input value={reason} maxLength={200} onChange={(e) => setReason(e.target.value)} /></label>
      </ConfirmDialog>
    </>
  );
}

function RulesForm({ locale, canEdit, initial, save }: { locale: Locale; canEdit: boolean; initial: BookingRules; save: (body: BookingRules, key: string) => Promise<unknown> }) {
  const L = pick(locale);
  const [draft, setDraft] = useState(() => Object.fromEntries(FIELDS.map((f) => [f.key, initial[f.key] === null ? '' : String(initial[f.key])])) as Record<keyof BookingRules, string>);
  const [saved, setSaved] = useState(false);
  const act = useAction();
  const body = parseRules(draft);

  return (
    <form onSubmit={(e) => { e.preventDefault(); if (body) void act.run(JSON.stringify(body), (key) => save(body, key)).then((r) => r && setSaved(true)); }}>
      <div className="field-row">
        {FIELDS.map((f) => (
          <label key={f.key} className="field">
            <span>{L(f.zh, f.en)}</span>
            <input inputMode="numeric" value={draft[f.key]} disabled={!canEdit} placeholder={f.blank ? L(...f.blank) : undefined} onChange={(e) => { setSaved(false); setDraft({ ...draft, [f.key]: e.target.value }); }} />
          </label>
        ))}
      </div>
      {!body ? <p className="notice notice-warn">{L('有数值超出范围。', 'A value is out of range.')}</p> : null}
      {act.error ? <ErrorNotice error={act.error} locale={locale} /> : null}
      <div aria-live="polite">{saved ? <p className="notice notice-ok">{L('规则已保存。', 'Rules saved.')}</p> : null}</div>
      {canEdit ? <button type="submit" className="btn btn-primary" disabled={!body || act.busy}>{L('保存规则', 'Save rules')}</button> : <small className="help">{L('只读：由业主或经理修改。', 'Read only: owners and managers edit.')}</small>}
    </form>
  );
}
