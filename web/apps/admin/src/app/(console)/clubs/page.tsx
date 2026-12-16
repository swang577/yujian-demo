import { ActionForm } from '@/components/action-form';
import { Empty, LoadError, NoAccess, PageHead } from '@/components/page-parts';
import { HIDE_ACTIONS, hiddenFromAudit, RESTORE_ACTIONS, type ClubModerationQueue, type PublicClubList } from '@/lib/clubs';
import { formatShanghai } from '@/lib/format';
import { canDo } from '@/lib/roles';
import { openSection } from '@/lib/section-gate';
import type { AuditList } from '@/lib/views';

export const dynamic = 'force-dynamic';

const FIELD: Record<string, { 'zh-CN': string; en: string }> = {
  displayName: { 'zh-CN': '名称', en: 'Name' },
  intro: { 'zh-CN': '简介', en: 'About' },
  name: { 'zh-CN': '场馆名', en: 'Venue name' },
  addressLine: { 'zh-CN': '地址', en: 'Address' },
  note: { 'zh-CN': '说明', en: 'Notes' },
};

export default async function ClubsPage({ searchParams }: { searchParams: Promise<{ q?: string; cursor?: string }> }) {
  const { locale, en, title, allowed, roles, read } = await openSection('clubs');
  if (!allowed) return <NoAccess title={title} locale={locale} />;
  const canHide = canDo(roles, 'hideClub');
  const params = await searchParams;
  const q = params.q?.trim().slice(0, 50) ?? '';
  const query = new URLSearchParams({ limit: '20', ...(q ? { q } : {}), ...(params.cursor ? { cursor: params.cursor } : {}) });

  const [queue, list, ...audits] = await Promise.all([
    read<ClubModerationQueue>('/v1/admin/clubs/moderation-queue'),
    read<PublicClubList>(`/v1/clubs?${query}`),
    ...[...HIDE_ACTIONS, ...RESTORE_ACTIONS].map((action) => read<AuditList>(`/v1/admin/audit-log?action=${action}&limit=100`)),
  ]);
  const failedAudit = audits.find((a) => !a.ok);
  const hidden = hiddenFromAudit(audits.flatMap((a) => (a.ok ? a.data.entries : [])));
  // a hidden club has no public name; the merchant record has one (ops and super admin only)
  const names = new Map(
    await Promise.all(
      (canHide ? hidden.filter((h) => h.target === 'club') : []).map(async (h) => {
        const detail = await read<{ displayName?: string }>(`/v1/admin/tenants/${h.id}/onboarding`);
        return [h.id, detail.ok ? (detail.data.displayName ?? '') : ''] as const;
      }),
    ),
  );
  const form = (id: 'clubHide' | 'clubRestore', target: 'club' | 'venue', targetId: string, name: string) => (
    <details className="op">
      <summary>{id === 'clubHide' ? (en ? 'Hide' : '下架') : en ? 'Restore' : '恢复'}</summary>
      <ActionForm id={id} locale={locale} context={{ target, id: targetId, name }} />
    </details>
  );

  return (
    <>
      <PageHead title={title} sub={en ? 'The public directory: text waiting for review, listed venues and hidden ones' : '公开名录：待审文字、已发布与已下架的俱乐部和场馆'} />

      <section className="sec" aria-labelledby="queue-h">
        <div className="sh">
          <h2 id="queue-h">
            {en ? 'Waiting for review' : '待审核'} {queue.ok ? <span className="tag m num">{queue.data.items.length}</span> : null}
          </h2>
        </div>
        {!queue.ok ? (
          <LoadError code={queue.code} locale={locale} retry="/clubs" />
        ) : queue.data.items.length === 0 ? (
          <Empty title={en ? 'No text waiting' : '没有待审核的文字'} />
        ) : (
          <ul className="rows top">
            {queue.data.items.map((item) => (
              <li key={`${item.type} ${item.id}`}>
                <div>
                  <span className="tag">{item.type === 'profile' ? (en ? 'Club profile' : '俱乐部资料') : en ? 'Venue' : '场馆'}</span>
                  {Object.keys(FIELD)
                    .filter((key) => key in item.pending && item.pending[key] !== item.current[key])
                    .map((key) => (
                      <div key={key}>
                        <b>{FIELD[key]![locale]}</b>
                        <p className="quote">{item.pending[key]}</p>
                        <div className="sub">
                          {en ? 'Public now: ' : '现在公开：'}
                          {item.current[key] || (en ? 'nothing' : '无')}
                        </div>
                      </div>
                    ))}
                  <div className="sub">
                    <code>{item.id}</code>
                  </div>
                </div>
                <ActionForm
                  key={item.pending.submissionId}
                  id="clubDecision"
                  locale={locale}
                  context={{ type: item.type, id: item.id, submissionId: item.pending.submissionId ?? '' }}
                />
              </li>
            ))}
          </ul>
        )}
      </section>

      <section className="sec" aria-labelledby="listed-h">
        <div className="sh">
          <h2 id="listed-h">{en ? 'Listed clubs and venues' : '已发布的俱乐部与场馆'}</h2>
        </div>
        <form className="filters" action="/clubs" method="get" role="search">
          <div className="field">
            <label htmlFor="club-q">{en ? 'Club, venue or address' : '俱乐部、场馆或地址'}</label>
            <input id="club-q" name="q" type="search" maxLength={50} defaultValue={q} />
          </div>
          <button type="submit" className="btn sm">
            {en ? 'Search' : '搜索'}
          </button>
        </form>
        {!list.ok ? (
          <LoadError code={list.code} locale={locale} retry="/clubs" />
        ) : list.data.items.length === 0 ? (
          <Empty title={q ? (en ? 'Nothing matches' : '没有匹配的结果') : en ? 'No club is published' : '还没有已发布的俱乐部'} />
        ) : (
          <ul className="rows top">
            {list.data.items.map((club) => (
              <li key={club.tenantId}>
                <div>
                  <b>{club.displayName}</b>
                  <div className="sub">
                    <code>{club.tenantId}</code>
                  </div>
                  {canHide ? form('clubHide', 'club', club.tenantId, club.displayName) : null}
                  {club.venues.map((venue) => (
                    <div key={venue.id}>
                      <span className="tag">{en ? 'Venue' : '场馆'}</span> {venue.name}
                      <div className="sub">
                        {venue.cityName} {venue.districtName} · {venue.addressLine}
                      </div>
                      {canHide ? form('clubHide', 'venue', venue.id, venue.name) : null}
                    </div>
                  ))}
                </div>
              </li>
            ))}
          </ul>
        )}
        {list.ok && list.data.nextCursor ? (
          <p className="more">
            <a className="btn o sm" href={`/clubs?${new URLSearchParams({ ...(q ? { q } : {}), cursor: list.data.nextCursor })}`}>
              {en ? 'Next page' : '下一页'}
            </a>
          </p>
        ) : null}
      </section>

      <section className="sec" aria-labelledby="hidden-h">
        <div className="sh">
          <h2 id="hidden-h">{en ? 'Hidden by the platform' : '平台已下架'}</h2>
          <p className="sub">{en ? 'Taken from the last 100 audit entries of each action' : '根据审计记录整理（每类操作最近 100 条）'}</p>
        </div>
        {failedAudit && !failedAudit.ok ? (
          <LoadError code={failedAudit.code} locale={locale} retry="/clubs" />
        ) : hidden.length === 0 ? (
          <Empty title={en ? 'Nothing is hidden' : '没有被下架的内容'} />
        ) : (
          <ul className="rows top">
            {hidden.map((item) => {
              const name = names.get(item.id) ?? '';
              return (
                <li key={`${item.target} ${item.id}`}>
                  <div>
                    <span className="tag r">{item.target === 'club' ? (en ? 'Club' : '俱乐部') : en ? 'Venue' : '场馆'}</span> {name ? <b>{name}</b> : null}
                    <p className="quote">{item.bySystem ? (en ? 'Merchant suspended' : '商户被暂停') : item.reason}</p>
                    <div className="sub">
                      <span className="num">{formatShanghai(item.at)}</span> · <code>{item.id}</code>
                    </div>
                  </div>
                  {canHide ? form('clubRestore', item.target, item.id, name) : null}
                </li>
              );
            })}
          </ul>
        )}
      </section>
    </>
  );
}
