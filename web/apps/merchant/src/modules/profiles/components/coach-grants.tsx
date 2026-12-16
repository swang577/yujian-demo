'use client';

import { useState } from 'react';
import { Dialog } from '@/components/dialog';
import { LoadState } from '@/components/load-state';
import { bff } from '@/lib/bff-client';
import { common, type Locale } from '@/lib/i18n';
import { pick, shortId, sportName } from '@/lib/labels';
import { formatInstant } from '@/lib/shanghai';
import { useLoad } from '@/lib/use-load';

type Grant = { id: string; memberId: string; sportId: string; tenantId: string; expiresAt: string; state: string };
type Member = { name: string; age: number; body?: { h: number | null; wt: number | null; foot: string | null } };
type Item = { id: string; externalLabel: string | null; sizeLabel: string | null };

export const grantsApi = {
  grants: () => bff<{ grants: Grant[] }>('GET', 'profiles/grants/mine-as-coach'),
  member: (id: string) => bff<Member>('GET', `profiles/members/${id}`),
  locker: (id: string) => bff<{ items: Item[] }>('GET', `gear-locker/members/${id}/items`),
};

/** Members whose guardian granted the signed-in coach a view. Read only. */
export function CoachGrants({ locale, tenantId, lockerOn, api = grantsApi }: { locale: Locale; tenantId: string; lockerOn: boolean; api?: typeof grantsApi }) {
  const L = pick(locale);
  const grants = useLoad('grants', api.grants);
  const [open, setOpen] = useState<Grant | null>(null);
  const mine = (grants.data?.grants ?? []).filter((g) => g.tenantId === tenantId && g.state === 'active');
  return (
    <section className="panel">
      <h2>{L('授权给我的学员', 'Members who shared with me')}</h2>
      <p className="sub">{L('家长在用户端授权后，教练本人可查看学员档案和装备。', 'After a guardian grants access in the player app, the coach can view the member and their gear.')}</p>
      <LoadState locale={locale} loading={grants.loading} error={grants.error} onRetry={grants.reload} has={!!grants.data} />
      {grants.data && mine.length === 0 ? <p className="help-text">{L('当前账号没有有效的学员授权。', 'No active grants for this account.')}</p> : null}
      <ul className="lines">
        {mine.map((g) => (
          <li key={g.id} className="pkg">
            <span>{L('学员', 'Member')} · {shortId(g.memberId)} · {sportName(g.sportId, locale)}<small className="help">{L('有效至', 'Until')} {formatInstant(g.expiresAt, locale)}</small></span>
            <button type="button" className="btn btn-sm" onClick={() => setOpen(g)}>{L('查看', 'View')}</button>
          </li>
        ))}
      </ul>
      <Dialog open={open !== null} title={L('学员档案', 'Member')} closeLabel={common(locale).close} onClose={() => setOpen(null)}>
        {open ? <MemberDetail key={open.id} locale={locale} memberId={open.memberId} lockerOn={lockerOn} api={api} /> : null}
      </Dialog>
    </section>
  );
}

function MemberDetail({ locale, memberId, lockerOn, api }: { locale: Locale; memberId: string; lockerOn: boolean; api: typeof grantsApi }) {
  const L = pick(locale);
  const member = useLoad(memberId, () => api.member(memberId));
  const locker = useLoad(lockerOn ? `l|${memberId}` : null, () => api.locker(memberId));
  const m = member.data;
  return (
    <>
      <LoadState locale={locale} loading={member.loading} error={member.error} onRetry={member.reload} has={!!m} />
      {m ? (
        <dl className="kv">
          <dt>{L('称呼', 'Name')}</dt><dd>{m.name}</dd>
          <dt>{L('年龄', 'Age')}</dt><dd>{m.age}</dd>
          <dt>{L('身高 / 体重', 'Height / weight')}</dt><dd>{m.body?.h ?? '—'} cm / {m.body?.wt ?? '—'} kg</dd>
        </dl>
      ) : null}
      {lockerOn ? (
        <>
          <div className="step">{L('装备柜', 'Gear locker')}</div>
          <LoadState locale={locale} loading={locker.loading} error={locker.error} onRetry={locker.reload} has={!!locker.data} />
          {locker.data && locker.data.items.length === 0 ? <p className="help-text">{L('装备柜是空的', 'Empty')}</p> : null}
          <ul className="lines">{locker.data?.items.map((i) => <li key={i.id}><span>{i.externalLabel ?? `${L('装备', 'Item')} ${shortId(i.id)}`}</span><span>{i.sizeLabel}</span></li>)}</ul>
        </>
      ) : null}
    </>
  );
}
