'use client';

import { useState } from 'react';
import { ConfirmDialog } from '@/components/confirm-dialog';
import { LoadState } from '@/components/load-state';
import type { Locale } from '@/lib/i18n';
import { pick } from '@/lib/labels';
import { useAction } from '@/lib/use-action';
import { useLoad } from '@/lib/use-load';
import { recordsApi, type Student } from '../lib/api';

export function Students({ locale, api = recordsApi }: { locale: Locale; api?: Pick<typeof recordsApi, 'students' | 'reveal'> }) {
  const L = pick(locale);
  const [text, setText] = useState('');
  const [query, setQuery] = useState({ q: '', offset: 0 });
  const list = useLoad(`${query.offset}|${query.q}`, () => api.students(query.q, query.offset));
  const [target, setTarget] = useState<Student | null>(null);
  const [reason, setReason] = useState('');
  const [shown, setShown] = useState<Record<string, string>>({});
  const act = useAction();

  async function reveal() {
    if (!target) return;
    const res = await act.run(`${target.memberId}|${reason.trim()}`, () => api.reveal(target.memberId, reason.trim()));
    if (res) {
      setShown((s) => ({ ...s, [target.memberId]: res.value.guardianPhone ?? L('无号码', 'No number') }));
      setTarget(null);
    }
  }

  return (
    <section className="panel" aria-labelledby="st-h">
      <h2 id="st-h">{L('学员档案', 'Students')}</h2>
      <p className="sub">{L('在本馆有课包、班课报名或私教预约的成员。号码默认隐藏，查看需填原因并留存记录。', 'Members with a package, class or lesson here. Numbers are masked; revealing one needs a reason and is logged.')}</p>
      <form className="actions" onSubmit={(e) => { e.preventDefault(); setQuery({ q: text.trim(), offset: 0 }); }}>
        <label className="field"><span className="sr-only">{L('按姓名搜索', 'Search by name')}</span><input value={text} maxLength={40} placeholder={L('按姓名搜索', 'Search by name')} onChange={(e) => setText(e.target.value)} /></label>
        <button type="submit" className="btn">{L('搜索', 'Search')}</button>
      </form>
      <LoadState locale={locale} loading={list.loading} error={list.error} onRetry={list.reload} has={list.data !== null} />
      {list.data && list.data.students.length === 0 ? <div className="empty"><b>{L('没有找到学员', 'No students')}</b></div> : null}
      {list.data && list.data.students.length > 0 ? (
        <div className="sheet table-scroll">
          <table className="stack">
            <thead><tr><th>{L('学员', 'Student')}</th><th>{L('监护人 / 账户', 'Guardian / account')}</th><th>{L('联系电话', 'Phone')}</th></tr></thead>
            <tbody>
              {list.data.students.map((s) => (
                <tr key={s.memberId}>
                  <th scope="row" data-label={L('学员', 'Student')}>{s.name}<small className="help">{s.who === 'child' ? L('子女', 'Child') : L('本人', 'Self')}{s.status !== 'active' ? L(' · 待监护人同意', ' · awaiting consent') : ''}</small></th>
                  <td data-label={L('监护人 / 账户', 'Guardian / account')}>{s.guardianName ?? '—'}</td>
                  <td data-label={L('联系电话', 'Phone')} className="num">
                    {shown[s.memberId] ?? s.guardianPhoneMasked ?? '—'}{' '}
                    {!shown[s.memberId] ? <button type="button" className="btn btn-sm" aria-label={`${L('查看号码', 'Reveal number')} ${s.name}`} onClick={() => { act.clear(); setReason(''); setTarget(s); }}>{L('查看号码', 'Reveal')}</button> : null}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : null}
      <div className="actions">
        {query.offset > 0 ? <button type="button" className="btn btn-sm" onClick={() => setQuery({ ...query, offset: 0 })}>{L('回到第一页', 'First page')}</button> : null}
        {list.data?.nextOffset != null ? <button type="button" className="btn btn-sm" onClick={() => setQuery({ ...query, offset: list.data!.nextOffset! })}>{L('下一页', 'Next page')}</button> : null}
      </div>
      <ConfirmDialog locale={locale} open={target !== null} title={L('查看联系电话', 'Reveal the phone number')} confirmLabel={L('记录原因并查看', 'Log and reveal')} busy={act.busy} disabled={!reason.trim()} error={act.error} onConfirm={() => void reveal()} onClose={() => setTarget(null)}>
        <p>{target?.name}</p>
        <label className="field"><span>{L('查看原因（会留存记录）', 'Reason (kept on record)')}</span><input value={reason} maxLength={200} onChange={(e) => setReason(e.target.value)} /></label>
      </ConfirmDialog>
    </section>
  );
}
